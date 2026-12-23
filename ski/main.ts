// « Ski » : la page. Elle tient l'état et branche les morceaux, qui ne se connaissent pas entre eux :
//   interface/   ce qu'on touche          rendu/, objets/   ce qu'on voit
//   navigation/  où l'on est, où l'on va  donnees/          stations
//
// Adresse : `?station=courchevel` ouvre une station ; `&simuler=8` remplace le GPS par une descente du trajet demandé,
// huit fois plus vite que nature : de quoi tout essayer loin des pistes.

import { UnsupportedError } from '@parcelx/douar';
import { CameraSki } from './camera';
import { chercher, lireIndex, lireStation } from './donnees/station';
import { large } from './interface/feuille';
import { annoncer, creerInterface, PANNES, type Couverture } from './interface';
import { raison as pourquoi, trajet as calculer } from './navigation/graphe';
import { Gps, simuler, simulerTrajet } from './navigation/gps';
import { Guide } from './navigation/guidage';
import { garder, installer, surReseau } from './navigation/horsligne';
import { cumuler } from './navigation/ligne';
import { Enregistreur } from './navigation/sortie';
import { cibler, poserObjets, type Objets } from './objets';
import { creerPistes, type Pistes } from './rendu/pistes';
import { HIVER, reglages } from './rendu/theme';
import { ASPECT, niveauAppareil, ouvrir as ouvrirCarte, soleilA, vueStation } from './scene';
import type { Actions, Objet, Position, ReglagesTrajet, Station, Trajet } from './types';

const q = new URLSearchParams(location.search), simulation = q.has('simuler') ? Math.min(30, Math.max(1, Number(q.get('simuler')) || 1)) : 0;
const calme = matchMedia('(prefers-reduced-motion: reduce)').matches;
const aspect = { ...ASPECT, sobre: calme };

/** Une fois la première station demandée : la carte et ce qui se dessine dessus. Elles resservent aux suivantes. */
interface Carte { map: Awaited<ReturnType<typeof ouvrirCarte>>['map']; moteur: Awaited<ReturnType<typeof ouvrirCarte>>['moteur']; pistes: Pistes; objets: Objets }
let carte: Carte | null = null, camera: CameraSki | null = null, station: Station | null = null, demande: AbortController | null = null;
let choisi: Objet | null = null, heure = 14, cache = 0.45;
let trajet: Trajet | null = null, plan: { arrivee: Objet; r: ReglagesTrajet; deMoi: boolean } | null = null, guide: Guide | null = null, refait = 0;
/** Bords cachés par l'interface, en pixels : aucun nom n'y est posé. */
const marges = { haut: 120, bas: 8 }; let occupes: number[][] = [];
let suivi = false, sortie: Enregistreur | null = null;

const degager = (o: Objets) => { o.etiquettes.marges = { ...marges }; o.etiquettes.occupes = occupes; };
const plat = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** La feuille s'ouvrira à mi-hauteur sur un téléphone ; sur un grand écran elle est à gauche. */
const feuille = () => (large.matches ? 0 : 0.5);
const redessiner = () => carte?.moteur.redessiner();

// ---------------------------------------------------------------- ouvrir une station
async function ouvrir(slug: string) {
  demande?.abort(); const { signal } = (demande = new AbortController());
  ui.chargement('Pistes et remontées', 0.05);
  const s = await lireStation(slug, signal);
  if (!carte) {
    ui.chargement('Carte', 0.15);
    placerSoleil(s);
    try {
      const v = await ouvrirCarte('carte', s, reglages(niveauAppareil()), HIVER, aspect);
      v.map.on('lost', reprendreCarte); v.map.on('error', () => ui.panne(...PANNES.cle));
      // Les noms de la carte s'écrivent avec la police de la page : elle doit être là avant eux.
      await Promise.race([document.fonts.load('600 14px Geologica'), new Promise((r) => setTimeout(r, 1500))]);
      const [pistes, objets] = await Promise.all([creerPistes(v.moteur), (v.moteur.station = null, poserObjets(v.moteur))]);
      // La neige est opaque : elle se dessine avant tout ce que `poserObjets` vient d'ajouter.
      v.moteur.ajouterDessous('pistes', pistes);
      degager(objets); carte = { map: v.map, moteur: v.moteur, pistes, objets }; brancher(carte);
    } catch (e) { if (e instanceof UnsupportedError) ui.panne(...PANNES.webgpu); throw e; }
  }
  signal.throwIfAborted();
  // Lâcher l'ancienne station avant de charger : rien d'elle ne doit rester à l'écran ni sous le doigt.
  const { map, moteur, pistes, objets } = carte;
  lacherTout(); camera?.detruire(); camera = null; objets.station(null); station = null; moteur.station = s;
  map.jumpTo(vueStation(s, feuille())); placerSoleil(s);
  await pistes.charger(s, { signal, avance: (p) => ui.chargement('Relief et forêts', 0.25 + 0.75 * p) });
  signal.throwIfAborted();
  station = s; objets.station(s);
  camera = new CameraSki(map, s, innerHeight > innerWidth ? 1 : 0.8, moteur.niveau < 2);
  camera.surGeste = () => { suivi = false; ui.suivi(false); };
  camera.surSurvol = (v) => { objets.trajet.avancer(v.metres); ui.survol(true, v.vitesse, v.point[2], v.avance); };
  camera.surFinSurvol = finirSurvol;
  ui.station(s); gps.ouvrir(s);
  const u = new URL(location.href); u.searchParams.set('station', slug); history.replaceState(history.state, '', u);
  sortie = Enregistreur.reprendre(s);
  if (sortie) { ui.sortie(sortie.sortie); ui.message('Votre sortie reprend là où elle s’était arrêtée.'); allumer(); }
}

/** Ce qui ne se branche qu'une fois, à la naissance de la carte. */
function brancher({ map, moteur, objets }: Carte) {
  // Un doigt posé puis levé au même endroit : on désigne. Un glissement ou un deuxième doigt : on se déplace.
  let ici: { x: number; y: number; t: number; id: number } | null = null; const c = map.canvas;
  c.addEventListener('pointerdown', (e) => { ici = e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY, t: e.timeStamp, id: e.pointerId } : null; });
  c.addEventListener('pointerup', (e) => {
    const d = ici; ici = null; if (!d || e.pointerId !== d.id || e.timeStamp - d.t > 500 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 9 || !station) return;
    const s = station, b = c.getBoundingClientRect();
    void cibler({ map, station: s, aspect, niveau: moteur.niveau }, e.clientX - b.left, e.clientY - b.top).then((o) => { if (s !== station) return; designer(o); ui.choix(o); });
  });
  c.addEventListener('pointercancel', () => { ici = null; });
  moteur.surImage = () => {
    ui.cap((map.camera.heading * 180) / Math.PI);
    // La caméra et le skieur bougent ensemble : elle vise où il est dessiné, pas où il a été mesuré.
    if (suivi && camera && gps.position) { const e = objets.skieur.etat(); if (e) camera.suivre([e.x, e.y, e.z], e.cap, gps.position.vitesse); }
  };
  map.on('caching', (attend) => { if (attend) ui.message('Première visite ici : le relief fin arrive de l’IGN, il se précisera.'); });
  map.on('idle', () => garder());
}
/** Le téléphone a repris la carte graphique (application en arrière-plan) : on recharge, une fois par minute au plus. */
function reprendreCarte() {
  const recharger = () => {
    if (document.hidden) { document.addEventListener('visibilitychange', recharger, { once: true }); return; }
    const t = Number(sessionStorage.getItem('ski.perdue') ?? 0); if (Date.now() - t < 60e3) { ui.panne(...PANNES.webgpu); return; }
    sessionStorage.setItem('ski.perdue', String(Date.now())); sortie?.garder(); location.reload();
  };
  recharger();
}
function placerSoleil(s: Pick<Station, 'centre'>) {
  aspect.soleil = soleilA(heure, ...s.centre); aspect.nuit = Math.min(1, Math.max(0, (1 - aspect.soleil[1]) / 6)); redessiner();
}

// ---------------------------------------------------------------- choisir
function designer(o: Objet | null) {
  choisi = o; aspect.piste = o?.sorte === 'piste' ? o.i : -1; aspect.remontee = o?.sorte === 'remontee' ? o.i : -1; redessiner();
}
function lacherTout() { designer(null); arreterTrajet(); camera?.lacher(); }
function arreterTrajet() { trajet = plan = guide = null; carte?.objets.trajet.montrer(null); ui.guidage(null); ui.trajet(null); }

// ---------------------------------------------------------------- se situer
const gps = new Gps((p, etat) => {
  const o = carte?.objets, la = etat === 'actif' || etat === 'cherche' ? p : null;
  o?.skieur.mettre(la); ui.position(p, etat);
  if (!la || etat !== 'actif') return;
  if (sortie && sortie.sortie.fin === null) ui.sortie(sortie.ajouter(la));
  if (guide) guider(la);
  if (suivi) { ui.suivi(true); camera?.suivre([...la.point, la.z ?? 0], la.cap, la.vitesse); }
}, (x, y) => carte?.map.groundHeight(x, y) ?? null);

function allumer() {
  if (!simulation) { gps.demarrer(); return; }
  // Sans trajet, le skieur simulé descend la plus longue piste bleue.
  const p = station?.pistes.filter((x) => x.usage === 0 && x.couleur === 1).sort((a, b) => b.longueur - a.longueur)[0] ?? station?.pistes[0];
  if (trajet) gps.demarrer(simulerTrajet(trajet, { bruit: 4, acceleration: simulation })); else if (p) gps.demarrer(simuler(p.ligne, 9, { bruit: 4, acceleration: simulation }));
}
function guider(p: Position) {
  if (!guide || !station) return;
  let g = guide.avancer(p); const t = Date.now();
  // Écarté du trajet : on en cherche un autre d'ici, au plus toutes les 20 s.
  if (g.horsTrajet && plan && t - refait > 20e3) {
    refait = t; const n = calculer(station, p, plan.arrivee, plan.r);
    if (n?.troncons.length) { trajet = n; guide = new Guide(n); g = guide.avancer(p); carte?.objets.trajet.montrer(n); ui.trajet(n); ui.message('Itinéraire recalculé.'); }
  }
  carte?.objets.trajet.avancer(guide.abscisse); ui.guidage(g);
}

// ---------------------------------------------------------------- survoler
let vole = false;
function finirSurvol() {
  if (!vole) return; vole = false; ui.survol(false); const t = carte?.objets.trajet; t?.montrer(trajet); if (choisi && !trajet) camera?.cadrer(choisi, cache);
}

// ---------------------------------------------------------------- ce que l'interface demande
const actions: Actions = {
  chercher: async (texte) => chercher(await lireIndex(), texte),
  ouvrir,
  choisir(o) { designer(o); if (o) { suivi = false; ui.suivi(false); void camera?.cadrer(o, cache); } },
  chercherObjet(texte) {
    const m = plat(texte).trim().split(/\s+/); if (!station || !m[0]) return [];
    const note = (o: Objet) => { const n = plat(o.nom); if (!o.nomme || !m.every((x) => n.includes(x))) return 0; return n === m.join(' ') ? 3 : n.startsWith(m[0]) ? 2 : 1; };
    return [...station.pistes, ...station.remontees].map((o) => [o, note(o)] as const).filter((x) => x[1]).sort((a, b) => b[1] - a[1] || b[0].longueur - a[0].longueur).slice(0, 60).map((x) => x[0]);
  },
  vueEnsemble: () => { suivi = false; ui.suivi(false); void camera?.ensemble(cache); },
  boussole: () => { suivi = false; ui.suivi(false); void camera?.boussole(); },
  gps(oui) { if (oui) allumer(); else { suivi = false; ui.suivi(false); camera?.lacher(); gps.arreter(); } },
  suivre(oui) {
    suivi = oui; ui.suivi(oui && gps.etat === 'actif'); if (!oui) { camera?.lacher(); return; }
    // Un trajet part de moi : le suivre, c'est se faire guider.
    if (trajet && plan?.deMoi && !guide) {
      const t = trajet, p = plan; refait = Date.now();
      // Relancer le GPS simulé sur ce trajet fait recalculer l'itinéraire affiché : on garde celui qu'on vient d'accepter.
      if (simulation) { allumer(); trajet = t; plan = p; carte?.objets.trajet.montrer(t); ui.trajet(t); }
      guide = new Guide(t);
    }
    if (gps.etat === 'actif' && gps.position) { const p = gps.position; if (guide) guider(p); camera?.suivre([...p.point, p.z ?? 0], p.cap, p.vitesse); }
  },
  itineraire(depart, arrivee, r) {
    guide = null; const d = depart === 'moi' ? gps.position : depart; plan = { arrivee, r: { ...r }, deMoi: depart === 'moi' };
    trajet = station && d ? calculer(station, d, arrivee, r) : null; if (trajet && !trajet.troncons.length) trajet = null;
    carte?.objets.trajet.montrer(trajet); return trajet;
  },
  raison(depart, arrivee, r) { const d = depart === 'moi' ? gps.position : depart; return station && d ? pourquoi(station, d, arrivee, r) : ''; },
  arreterTrajet,
  survoler(quoi) {
    if (!quoi) { camera?.lacher(); return; }
    suivi = false; ui.suivi(false); vole = true; carte?.objets.trajet.montrer(quoi); ui.survol(true, 0, quoi.ligne[2], 0); camera?.survoler('cum' in quoi ? quoi : { ligne: quoi.ligne, cum: cumuler(quoi.ligne) });
  },
  sortie(marche) {
    if (marche && station) { sortie = Enregistreur.commencer(station); gps.enregistre = true; ui.sortie(sortie.sortie); if (gps.etat === 'eteint') allumer(); } else if (sortie) { gps.enregistre = false; ui.sortie(sortie.finir()); }
  },
  exporterSortie: () => { void sortie?.exporter(); },
  aspect(a) { Object.assign(aspect, a); redessiner(); },
  heure(h) { heure = h; if (station) placerSoleil(station); },
};

// ---------------------------------------------------------------- départ
const ui = creerInterface(actions, aspect);
addEventListener('couverture', (e) => { const c = (e as CustomEvent<Couverture>).detail; cache = Math.min(0.7, c.bas / innerHeight); marges.haut = c.haut + 6; marges.bas = c.bas + 6; occupes = c.occupes; if (carte) degager(carte.objets); redessiner(); });
addEventListener('pagehide', () => sortie?.garder());
surReseau((oui) => { if (!oui) ui.message('Pas de réseau : la carte garde ce que vous avez déjà vu.'); });
if (import.meta.env.DEV) Object.assign(window, { ski: { aspect, gps, actions, ui, get carte() { return carte; }, get camera() { return camera; }, get station() { return station; }, get trajet() { return trajet; } } });

if (!navigator.gpu) ui.panne(...PANNES.webgpu);
else {
  annoncer('pret');
  void installer();
  const slug = q.get('station');
  if (slug && /^[a-z0-9-]+$/.test(slug)) {
    const f = (await lireIndex().catch(() => [])).find((x) => x.slug === slug);
    ui.chargement(f?.nom ?? 'Ouverture', 0);
    ouvrir(slug).catch((e) => { if ((e as Error).name === 'AbortError') return; console.error(e); ui.message(navigator.onLine ? 'Cette station ne s’est pas ouverte. Cherchez-en une autre.' : 'Pas de réseau : cette station n’a pas pu être chargée.', 'erreur'); }).finally(() => ui.chargement(null));
  }
}
