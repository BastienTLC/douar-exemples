// « Randonnée » : la page. Elle tient l'état et branche les morceaux, qui ne se connaissent pas entre eux (voir types.ts).
//
// Adresse : `?gpx=<adresse>` ouvre un fichier en ligne, `&etape=2` sa deuxième trace ; `#t=…` un parcours partagé ;
// `?lieu=lon,lat` un endroit ; `?mode=simple|eco|pro` ; `?simuler=4` remplace le GPS par une marche simulée, quatre fois plus vite.

import { UnsupportedError, resultView, toWgs84, type CameraOptions, type GeocodeResult } from '@parcelx/douar';
import { alertes, rang } from './alertes';
import { API, CLE } from './cle';
import { creerDonnees } from './donnees';
import { PANNES, annoncer, creerInterface, definirPalette, definirPentes, definirPictos, pleinJour } from './interface';
import { ECO } from './modes/eco';
import { PRO } from './modes/pro';
import { SIMPLE } from './modes/simple';
import { CameraRando } from './objets/camera';
import { PENTES, creerObjets, picto } from './objets';
import { chemin, creerOutils, creerTraceur } from './parcours';
import { DIN, din } from './parcours/mesurer';
import { Scene, VIGNEMALE } from './scene';
import { creerTerrain } from './terrain';
import type { Actions, Famille, Guidage, Habillage, Itineraire, Lieu, Massif, Mesure, Meteo, Mode, Objets, Parcours, Position, Rythme, Trouvaille, V2 } from './types';

const MODES: Record<Mode, Habillage> = { simple: SIMPLE, eco: ECO, pro: PRO };
const q = new URLSearchParams(location.search);
const memoire = { lire<T>(k: string, defaut: T): T { try { const v = localStorage.getItem('rando.' + k); return v ? (JSON.parse(v) as T) : defaut; } catch { return defaut; } }, ecrire(k: string, v: unknown) { try { localStorage.setItem('rando.' + k, JSON.stringify(v)); } catch { /* navigation privée */ } } };

// ---------------------------------------------------------------- l'état
let scene: Scene | null = null, objets: Objets | null = null, camera: CameraRando | null = null;
let mode: Mode = (() => { const m = q.get('mode') ?? memoire.lire<string>('mode', 'simple'); return m in MODES ? (m as Mode) : 'simple'; })();
let familles: Famille[] = memoire.lire('familles', ['refuge', 'abri', 'eau', 'sommet', 'col']), gr = memoire.lire('gr', true);
let rythme: Rythme = { ...DIN, ...memoire.lire<Partial<Rythme>>('rythme', {}) }, // mètres par heure
   instant = pleinJour(new Date());
let parcours: Parcours | null = null, mesure: Mesure | null = null, choisi: Lieu | null = null, ici: Position | null = null;
let suivi = false, guidage = false, trace = false, survol = false, tour = 0;

const hauteur = (x: number, y: number) => scene?.map.groundHeight(x, y) ?? null;
const donnees = creerDonnees(), outils = creerOutils({ hauteur }), terrain = creerTerrain({ hauteur, api: API, cle: CLE });
// Préparer un parcours lit aussi les refuges et l'eau de sa zone : le service worker garde les fichiers lus.
terrain.donneesDe = async (_e, p) => { await donnees.auLongDe(p.ligne, 1000, ['refuge', 'abri', 'eau', 'danger', 'camp', 'service', 'depart']); return []; };
const traceur = creerTraceur({ hauteur, api: API, cle: CLE, altitudes: (p) => outils.altitudes(p) });
const dire = (e: unknown, secours: string) => { console.error(e); ui.message(e instanceof Error && e.message && !/fetch|JSON|undefined/i.test(e.message) ? e.message : secours, 'erreur'); };

// ---------------------------------------------------------------- la vue
/** Le milieu de ce que l'interface laisse voir de la carte (px). */
const milieu = (): V2 => { const c = ui.couverture; return [(c.gauche + innerWidth - c.droite) / 2, (c.haut + innerHeight - c.bas) / 2]; };
/** Le point du sol visé, sous ce milieu, et le rayon utile autour. Le long du regard, jusqu'à passer sous le relief. */
function vise(): { centre: V2; rayon: number } {
  const c = scene!.map.camera, o = c.pos, [mx, my] = milieu(), d = c.ray((2 * mx) / innerWidth - 1, 1 - (2 * my) / innerHeight), sol = (scene!.map.controls as unknown as { groundZ?: number }).groundZ ?? 0;
  const haut = Math.max(20, o[2] - sol), loin = Math.min(haut / Math.max(0.12, -d[2]), 12_000 + haut), sous = (t: number) => { const z = hauteur(o[0] + d[0] * t, o[1] + d[1] * t); return z !== null && o[2] + d[2] * t < z; };
  let t = loin, a = 0; for (let k = 1; k <= 40; k++) { const b = loin * 1.4 * (k / 40) ** 1.6; if (sous(b)) { let [x, y] = [a, b]; for (let i = 0; i < 9; i++) { const m = (x + y) / 2; if (sous(m)) y = m; else x = m; } t = y; break; } a = b; }
  return { centre: [o[0] + d[0] * t, o[1] + d[1] * t], rayon: Math.min(60_000, Math.max(1500, t * 1.3)) };
}
let vu: { centre: V2; rayon: number } | null = null, lire = 0;
/** Les lieux et les itinéraires de la vue, relus quand elle a vraiment bougé. */
async function remplir(force = false) {
  if (!scene || !objets) return; const v = vise();
  if (!force && vu && Math.hypot(v.centre[0] - vu.centre[0], v.centre[1] - vu.centre[1]) < vu.rayon * 0.25 && v.rayon < vu.rayon * 1.3 && v.rayon > vu.rayon * 0.5) return;
  vu = v; const n = ++lire, r = v.rayon * 1.3, e: [number, number, number, number] = [v.centre[0] - r, v.centre[1] - r, v.centre[0] + r, v.centre[1] + r];
  try {
    const [l, g] = await Promise.all([familles.length ? donnees.dans(e, familles) : [], gr ? donnees.reseau(e) : []]);
    if (n !== lire) return; objets.lieux(l); objets.reseau(g);
  } catch (x) { vu = null; console.error(x); if (navigator.onLine) ui.message('Les refuges et les sentiers balisés n’ont pas pu être lus.', 'erreur'); }
}
let attente = 0;
const bouge = () => { clearTimeout(attente); attente = window.setTimeout(() => void remplir(), 250); };

/**
 * La carte en relief porte à une trentaine de kilomètres : d'un tracé plus long, on cadre le bout le plus proche de ce
 * qu'on regardait, ou son début si l'on était ailleurs.
 */
const PORTEE = 26_000;
function cadrer(L: Float64Array) {
  const n = L.length / 3; if (!n) return; const etendue = (a: number, b: number) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (let i = a; i <= b; i++) { x0 = Math.min(x0, L[3 * i]); x1 = Math.max(x1, L[3 * i]); y0 = Math.min(y0, L[3 * i + 1]); y1 = Math.max(y1, L[3 * i + 1]); } return { taille: Math.max(x1 - x0, y1 - y0), x: (x0 + x1) / 2, y: (y0 + y1) / 2 }; };
  let a = 0, b = n - 1, e = etendue(a, b);
  if (e.taille > PORTEE) {
    const c = vise().centre; let k = 0, m = 40_000; for (let i = 0; i < n; i++) { const d = Math.hypot(L[3 * i] - c[0], L[3 * i + 1] - c[1]); if (d < m) { m = d; k = i; } }
    const pres = (i: number) => Math.hypot(L[3 * i] - L[3 * k], L[3 * i + 1] - L[3 * k + 1]) < PORTEE * 0.3; a = b = k; while (a > 0 && pres(a - 1)) a--; while (b < n - 1 && pres(b + 1)) b++; e = etendue(a, b);
  }
  // Loin d'ici, le relief n'est pas chargé et un GR n'a pas d'altitudes : `flyTo` demande celle du point visé.
  const i = (a + b) >> 1; if (L[3 * i + 2] !== L[3 * i + 2] && hauteur(L[3 * i], L[3 * i + 1]) === null) { camera?.lacher(); void scene?.map.flyTo({ center: toWgs84(e.x, e.y), distance: Math.max(2500, e.taille * 1.5), pitch: -58 }); return; }
  camera?.cadrer(L.slice(3 * a, 3 * b + 3), ui.couverture);
}

function eclairer() {
  if (!scene) return; const [lon, lat] = toWgs84(...vise().centre), a = scene.aspect;
  a.soleil = terrain.astre(lon, lat, instant); a.nuit = Math.min(1, Math.max(0, (2 - a.soleil[1]) / 8)); scene.moteur.redessiner(); scene.map.invalidate();
}
const poserVol = () => { if (survol) { survol = false; ui.survol(false); objets?.curseur(null); } };
const lacher = () => { poserVol(); if (suivi) { suivi = false; ui.suivi(false); } camera?.lacher(); };

// ---------------------------------------------------------------- le parcours
async function montrer(p: Parcours | null, cadre = true) {
  const t = ++tour; if (guidage) guider(false); parcours = p; mesure = null; objets?.itineraire(null); ui.autour(null); objets?.etapes([]);
  if (!p) { objets?.parcours(null); ui.parcours(null, null); return; }
  mesure = outils.mesurer(p, rythme); objets?.parcours(p, mesure); ui.parcours(p, mesure); if (cadre) actions.cadrer();
  if (!mesure.complete) { try { await outils.altitudes(p); } catch (e) { console.error(e); } if (t !== tour) return; mesure = outils.mesurer(p, rythme); objets?.parcours(p, mesure); ui.parcours(p, mesure); }
  await entourer(t);
}
let cote: Awaited<ReturnType<typeof donnees.auLongDe>> = [];
/** Lieux, météo et alertes le long du parcours, pour l'heure de départ choisie. */
async function entourer(t = tour) {
  const p = parcours, m = mesure; if (!p || !m) return;
  try { const l = await donnees.auLongDe(p.ligne, 1000, ['refuge', 'abri', 'eau', 'danger', 'camp', 'service', 'depart']); cote = l.filter((c) => c.ecart < (['service', 'depart'].includes(c.lieu.famille) ? 150 : 1000)); } catch (e) { console.error(e); cote = []; }
  if (t !== tour) return; await horaires(t);
}
async function horaires(t = tour) {
  const p = parcours, m = mesure; if (!p || !m) return; const jour = ui.depart, depart = +jour, L = p.ligne, n = L.length / 3;
  let haut = 0; for (let i = 1; i < n; i++) if (L[3 * i + 2] > L[3 * haut + 2] || L[3 * haut + 2] !== L[3 * haut + 2]) haut = i;
  const ou = (i: number, titre: string): Meteo => ({ titre, altitude: L[3 * i + 2], passage: depart + m.temps[i] * 1000, heures: [] });
  const points = [[0, ou(0, 'Départ')], [haut, ou(haut, 'Point haut')], [n - 1, ou(n - 1, 'Arrivée')]] as [number, Meteo][];
  const meteo = (await Promise.all(points.filter(([i], k) => k !== 1 || (i > n * 0.02 && i < n * 0.98)).map(async ([i, v]) => { const [lon, lat] = toWgs84(L[3 * i], L[3 * i + 1]); v.heures = await terrain.meteo(lon, lat, v.altitude === v.altitude ? v.altitude : 0).catch(() => []); return v; }))).filter((v) => v.heures.length);
  if (t !== tour || +ui.depart !== depart) return; const [lon, lat] = toWgs84(L[3 * n - 3], L[3 * n - 2]);
  ui.autour({ lieux: cote, meteo, alertes: alertes(m, depart, terrain.soleil(lon, lat, jour), { lieux: cote, meteo }) });
}
function remesurer() { if (!parcours) return; mesure = outils.mesurer(parcours, rythme); objets?.parcours(parcours, mesure); ui.parcours(parcours, mesure); void horaires(); }
function pointA(a: number): [number, number, number] | null { if (!parcours || !mesure) return null; const i = rang(mesure.cum, a), L = parcours.ligne; return [L[3 * i], L[3 * i + 1], L[3 * i + 2]]; }
function guider(oui: boolean) {
  guidage = oui && !!parcours && !!mesure;
  if (guidage) { terrain.guider(parcours, mesure!, cote.filter((c) => c.ecart < 400 && ['refuge', 'abri', 'eau'].includes(c.lieu.famille)).map(({ lieu, abscisse }) => ({ lieu, abscisse }))); terrain.gps(true); terrain.eveil(true); actions.suivre(true); }
  else { terrain.guider(null); terrain.eveil(false); objets?.avance(null); ui.guidage(null); lacher(); }
}

// ---------------------------------------------------------------- ce que l'interface demande
const actions: Actions = {
  async mode(m) {
    mode = m; memoire.ecrire('mode', m); terrain.economie = m === 'eco' ? true : 'auto'; const h = MODES[m]; habillerPage(h); if (!scene) return;
    ui.chargement('Changement de carte'); try { await scene.habiller(h); retrouver(); objets?.palette(h.palette); ui.mode(m, scene.branche?.options ?? []); eclairer(); } catch (e) { dire(e, 'Cette carte ne s’est pas ouverte.'); } finally { ui.chargement(null); }
  },
  option(cle, valeur) { regler(cle, valeur); const o = memoire.lire<Record<string, Record<string, number | boolean | string>>>('options', {}); (o[mode] ??= {})[cle] = valeur; memoire.ecrire('options', o); },
  instant(d) { instant = d; eclairer(); clearTimeout(attenteHeure); attenteHeure = window.setTimeout(() => void horaires(), 300); },
  async chercher(texte) {
    const pres = scene ? vise().centre : undefined, m = texte.trim().match(/^(-?\d+[.,]\d+)[\s,;]+(-?\d+[.,]\d+)$/);
    if (m) { const lat = Number(m[1].replace(',', '.')), lon = Number(m[2].replace(',', '.')); if (lat > 41 && lat < 52 && lon > -6 && lon < 10) return [{ titre: `${lat}, ${lon}`, detail: 'Coordonnées', famille: 'commune', quoi: { vue: { center: [lon, lat], distance: 3000, pitch: -45 } } }]; }
    const [a, b] = await Promise.all([donnees.chercher(texte, pres).catch(() => []), navigator.onLine && texte.trim().length > 2 ? (scene?.map.geocode(texte, { limit: 4 }) ?? Promise.resolve([])).catch(() => []) : []]);
    const ici: Trouvaille[] = a.map((r) => r.sorte === 'lieu' ? { titre: r.lieu.nom, detail: r.lieu.z === r.lieu.z ? `${Math.round(r.lieu.z)} m` : '', famille: r.lieu.famille, quoi: r } : r.sorte === 'itineraire' ? { titre: r.itineraire.ref || r.itineraire.nom, detail: r.itineraire.ref ? r.itineraire.nom : '', famille: 'itineraire', quoi: r } : { titre: r.massif.nom, detail: `${r.massif.abris} refuges et abris`, famille: 'massif', quoi: r });
    return [...ici, ...(b as GeocodeResult[]).map((r): Trouvaille => ({ titre: r.label, detail: '', famille: 'commune', quoi: { commune: r } }))];
  },
  async aller(t) {
    lacher(); const v = t.quoi as { sorte?: string; lieu?: Lieu; itineraire?: Itineraire; massif?: Massif; commune?: GeocodeResult; vue?: CameraOptions };
    if (v.lieu) actions.choisirLieu(v.lieu);
    else if (v.itineraire) { try { const i = await donnees.itineraire(v.itineraire.id); objets?.itineraire(i); ui.itineraire(v.itineraire); cadrer(Float64Array.from(i.morceaux.flatMap((m) => [...m]))); } catch (e) { dire(e, 'Cet itinéraire n’a pas pu être lu.'); } }
    else if (v.massif) await scene?.map.flyTo({ center: toWgs84(...v.massif.centre), distance: 15_000, pitch: -48 });
    else if (v.commune) await scene?.map.flyTo({ ...resultView(v.commune), pitch: -45 }); else if (v.vue) await scene?.map.flyTo(v.vue);
  },
  familles(f) { familles = f; memoire.ecrire('familles', f); sansDoublon(); void remplir(true); },
  gr(oui) { gr = oui; memoire.ecrire('gr', oui); void remplir(true); },
  choisirLieu(l) { choisi = l; objets?.choisir(l); ui.lieu(l); if (l) { lacher(); camera?.versLieu(l); } },
  fiche: (l) => donnees.fiche(l),
  async abrisProches(suite) {
    const p = ici?.point ?? vise().centre, z0 = hauteur(...p), l = (await donnees.proches(p, ['refuge', 'abri'], 16, 20_000)).filter((x) => x.etat !== 'detruit' && x.etat !== 'ferme');
    const vol = (x: Lieu) => { const d = Math.hypot(x.x - p[0], x.y - p[1]) * 1.4, dz = z0 !== null && x.z === x.z ? x.z - z0 : 0; return { lieu: x, distance: d, duree: din(d, Math.max(0, dz), Math.max(0, -dz), rythme), parChemin: false }; };
    // Les dix plus proches par les chemins, dans le temps qu'on a : à défaut, une estimation à vol d'oiseau, dite comme telle.
    const r = l.map(vol).sort((a, b) => a.duree - b.duree), stop = AbortSignal.timeout(25_000), trier = () => [...r].sort((a, b) => Number(b.parChemin) - Number(a.parChemin) || a.duree - b.duree).slice(0, 8), file = r.slice(0, 10).filter((e) => e.distance < 9000 && navigator.onLine);
    suite?.(trier());
    await Promise.all([0, 1, 2].map(async () => { for (let e = file.shift(); e && !stop.aborted; e = file.shift()) { const c = await chemin(p, [e.lieu.x, e.lieu.y], stop).catch(() => null); if (c) { const m = outils.mesurer(c, rythme); Object.assign(e, { distance: m.longueur, duree: m.duree, parChemin: true }); suite?.(trier()); } } }));
    // Un chemin connu passe avant une estimation : à vol d'oiseau, une falaise paraît toute proche.
    return trier();
  },
  async yAller(l) {
    ui.chargement(`Chemin vers ${l.nom}`);
    try { const c = await chemin(ici?.point ?? vise().centre, [l.x, l.y], AbortSignal.timeout(60_000)); if (!c) throw new Error('Aucun chemin connu n’y mène d’ici.'); c.nom = l.nom; ui.lieu(null); await montrer(c); } catch (e) { dire(e, 'Le chemin n’a pas pu être calculé.'); } finally { ui.chargement(null); }
  },
  async ouvrirFichier(f) { ui.chargement('Lecture du fichier'); try { await ouvrirTexte(await f.text(), f.name); } catch (e) { dire(e, 'Ce fichier n’a pas pu être lu.'); } finally { ui.chargement(null); } },
  async ouvrirItineraire(i, portion) {
    ui.chargement(i.ref || i.nom);
    try {
      const t = await donnees.itineraire(i.id), pts: number[] = []; for (const m of t.morceaux) for (const v of m) pts.push(v);
      let L = Float64Array.from(pts);
      if (portion) { let a = 0, s = 0, e = L.length / 3 - 1; for (let k = 1, d = false; k < L.length / 3; k++) { a += Math.hypot(L[3 * k] - L[3 * k - 3], L[3 * k + 1] - L[3 * k - 2]); if (!d && a >= portion[0]) { s = k - 1; d = true; } if (a >= portion[1]) { e = k; break; } } L = L.slice(3 * s, 3 * e + 3); }
      ui.itineraire(null); await montrer({ id: crypto.randomUUID(), nom: [...new Set([i.ref, i.nom])].filter(Boolean).join(' · '), ligne: L, reperes: [], origine: 'itineraire', creeLe: Date.now() });
      if (t.trous) ui.message(`Le tracé connu a ${t.trous} interruption${t.trous > 1 ? 's' : ''}, reliée${t.trous > 1 ? 's' : ''} en ligne droite.`);
    } catch (e) { dire(e, 'Cet itinéraire n’a pas pu être lu.'); } finally { ui.chargement(null); }
  },
  async ouvrirGarde(id) { try { const p = await outils.ouvrir(id); if (!p) throw new Error('Ce parcours n’est plus sur l’appareil.'); await montrer(p); } catch (e) { dire(e, 'Ce parcours n’a pas pu être ouvert.'); } },
  fermerParcours: () => { cote = []; void montrer(null); if (location.hash) history.replaceState(history.state, '', location.pathname + location.search); },
  renommer(nom) { if (parcours && nom.trim()) { parcours.nom = nom.trim(); ui.parcours(parcours, mesure); } },
  inverser() { if (parcours) void montrer(outils.inverser(parcours), false); },
  rythme(r) { rythme = r; memoire.ecrire('rythme', r); remesurer(); },
  async exporter() { if (!parcours) return; try { await outils.exporter(parcours, mesure ?? undefined); } catch (e) { if ((e as Error).name !== 'AbortError') dire(e, 'Le fichier n’a pas pu être écrit.'); } },
  async garder() { if (!parcours) return; try { await outils.garder(parcours); ui.message('Gardé sur cet appareil.'); } catch (e) { dire(e, 'Cet appareil refuse de garder le parcours.'); } },
  async partager() {
    if (!parcours) return; const url = outils.lien(parcours); if (!url) { ui.message('Trop long pour un lien : le fichier GPX part à la place.'); await actions.exporter(); return; }
    try { if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: parcours.nom, url }); else { await navigator.clipboard.writeText(url); ui.message('Lien copié. Il contient tout le tracé.'); } } catch (e) { if ((e as Error).name !== 'AbortError') dire(e, 'Le lien n’a pas pu être copié.'); }
  },
  async etapes(heures) { if (!parcours || !mesure) return []; const e = outils.etapes(parcours, mesure, heures, cote.filter((c) => ['refuge', 'abri', 'camp'].includes(c.lieu.famille) && c.lieu.etat === '')); objets?.etapes(e); return e; },
  tracer(oui, garder = false) {
    if (oui === trace) return; trace = oui; lacher();
    if (oui) { const p = avant = parcours; void montrer(null, false); traceur.commencer(p ?? undefined); ui.traceur(traceur); suivreTraceur(); }
    else { const fini = traceur.finir(), p = garder ? fini : avant; avant = null; objets?.brouillon(null, []); ui.traceur(null); if (p) void montrer(p, garder); }
  },
  survoler(oui) {
    if (!oui) { camera?.lacher(); poserVol(); return; } if (!parcours || !mesure || !camera) return;
    suivi = false; ui.suivi(false); survol = true; ui.survol(true, 0); camera.survoler(parcours.ligne, mesure.cum, (a) => { objets?.curseur(pointA(a)); ui.survol(true, a); });
  },
  curseur(a) { objets?.curseur(a === null ? null : pointA(a)); },
  cadrer() { if (parcours) { lacher(); cadrer(parcours.ligne); } },
  boussole() { if (suivi) { suivi = false; ui.suivi(false); } camera?.boussole(); },
  gps(oui) { terrain.gps(oui); if (!oui) lacher(); },
  suivre(oui) { if (!oui) { lacher(); return; } suivi = true; ui.suivi(true); terrain.gps(true); if (ici) camera?.suivre(ici.point, ici.cap); },
  guider,
  async preparer() {
    if (!parcours) return; ui.chargement('Préparation hors ligne', 0);
    try { await outils.garder(parcours); const r = await terrain.preparer(parcours, (p) => ui.chargement('Préparation hors ligne', p)); ui.message(`Prêt sans réseau : ${(r.octets / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo gardés.`); } catch (e) { dire(e, 'La préparation s’est arrêtée. Réessayez avec du réseau.'); } finally { ui.chargement(null); }
  },
};
let attenteHeure = 0, avant: Parcours | null = null;
async function ouvrirTexte(texte: string, nom: string, etape = 0) { const l = outils.lire(texte, nom); await montrer(l[Math.min(l.length - 1, Math.max(0, etape))]); if (l.length > 1) { ui.message(`${l.length} traces dans ce fichier : elles sont dans vos parcours.`); for (const p of l) await outils.garder(p).catch(() => {}); } }
function suivreTraceur() { traceur.surChange = () => { if (!trace) return; objets?.brouillon(traceur.parcours, traceur.points); ui.traceur(traceur); }; }
/** Un réglage du mode peut changer ses couleurs (la nuit rouge) : la page et les repères suivent. */
function regler(cle: string, valeur: number | boolean | string) {
  const b = scene?.branche, h = MODES[mode]; if (!b) return; b.regler(cle, valeur); const o = b.options.find((x) => x.cle === cle); if (o) (o as { valeur: unknown }).valeur = valeur;
  if (cle === 'teinte') document.documentElement.dataset.teinte = String(valeur); habillerPage(h); objets?.palette(h.palette); scene?.moteur.redessiner();
}
/** Un sommet, un lac n'est nommé qu'une fois : par nos repères s'ils sont affichés, sinon par la carte. */
const sansDoublon = () => { if (mode === 'simple') scene?.branche?.regler('sommets', !familles.includes('sommet')); };
/** Les réglages gardés de ce mode, s'ils existent encore. */
function retrouver() { delete document.documentElement.dataset.teinte; const o = memoire.lire<Record<string, Record<string, number | boolean | string>>>('options', {})[mode] ?? {}; for (const [k, v] of Object.entries(o)) if (scene?.branche?.options.some((x) => x.cle === k && typeof x.valeur === typeof v)) regler(k, v); sansDoublon(); }
function habillerPage(h: Habillage) { const r = document.documentElement; r.dataset.mode = h.id; r.dataset.theme = h.theme; definirPalette(h.palette); }

// ---------------------------------------------------------------- ce que dit le terrain
terrain.surPosition = (p, e) => { ici = p; objets?.position(p); ui.position(p, e); if (p && suivi) camera?.suivre(p.point, p.cap); };
terrain.surGuidage = (g: Guidage | null) => { objets?.avance(g?.abscisse ?? null); ui.guidage(g); };
terrain.surSortie = (s) => ui.sortie(s);
terrain.surReseau = (oui) => ui.reseau(oui);

// ---------------------------------------------------------------- les gestes sur la carte
let garde = false;
function brancher(s: Scene) {
  let la: { x: number; y: number; t: number; id: number } | null = null, prise = -1; const c = s.map.canvas, dans = (e: PointerEvent): V2 => { const b = c.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  // En traçant, un point posé se prend et se glisse : la carte ne doit pas bouger dessous. On le sait avant de lui rendre la main.
  const proche = (x: number, y: number) => { let k = -1, m = 26; traceur.points.forEach((p, i) => { const e = s.map.project(p); if (e) { const d = Math.hypot(e[0] - x, e[1] - y); if (d < m) { m = d; k = i; } } }); return k; };
  c.addEventListener('pointerdown', (e) => { la = e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY, t: e.timeStamp, id: e.pointerId } : null; prise = trace && la ? proche(...dans(e)) : -1; if (prise >= 0) { e.stopImmediatePropagation(); c.setPointerCapture(e.pointerId); } }, { capture: true });
  c.addEventListener('pointermove', (e) => { if (prise >= 0) e.stopImmediatePropagation(); }, { capture: true });
  c.addEventListener('pointercancel', () => { la = null; prise = -1; });
  c.addEventListener('pointerup', (e) => {
    const d = la, i = prise; la = null; prise = -1; if (!d || e.pointerId !== d.id) return; const [x, y] = dans(e), glisse = Math.hypot(e.clientX - d.x, e.clientY - d.y) > 9;
    if (i >= 0) { e.stopImmediatePropagation(); if (glisse) void s.map.pick(x, y).then((h) => h && traceur.deplacer(i, h.pos[0], h.pos[1])); else void traceur.retirer(i); return; }
    if (glisse || e.timeStamp - d.t > 500) return;
    void objets?.cibler(x, y).then((o) => {
      if (trace) { if (o?.sorte === 'lieu') void traceur.poser(o.lieu.x, o.lieu.y); else if (o?.sorte === 'sol') void traceur.poser(o.x, o.y); else void s.map.pick(x, y).then((h) => h && traceur.poser(h.pos[0], h.pos[1])); return; }
      if (o?.sorte === 'lieu') { choisi = o.lieu; objets?.choisir(o.lieu); ui.lieu(o.lieu); }
      else if (o?.sorte === 'itineraire') { void donnees.itineraire(o.itineraire.id).then((t) => objets?.itineraire(t)).catch(() => {}); ui.itineraire(o.itineraire); }
      else if (o?.sorte === 'trace') { ui.curseur(o.abscisse); objets?.curseur(pointA(o.abscisse)); }
      else if (choisi) { choisi = null; objets?.choisir(null); ui.lieu(null); } else { ui.itineraire(null); objets?.itineraire(null); }
    });
  }, { capture: true });
  let cap = NaN, cx = 0, cy = 0;
  s.moteur.surImage = () => { const k = (s.map.camera.heading * 180) / Math.PI, { centre } = vise(); if (Math.abs(k - cap) < 0.2 && Math.abs(centre[0] - cx) + Math.abs(centre[1] - cy) < 1) return; cap = k; [cx, cy] = centre; ui.vue(((k % 360) + 360) % 360, centre, s.branche?.lire?.(...centre) ?? null); };
  s.map.on('move', bouge); s.map.on('idle', () => { bouge(); if (!garde) { garde = true; void terrain.garderPage(); } });
  s.map.on('caching', (oui) => { if (oui) ui.message('Première visite ici : le relief fin arrive de l’IGN.'); });
  s.map.on('error', () => ui.panne(...PANNES.cle)); s.map.on('lost', reprendre);
}
/** Le téléphone a repris la carte graphique : on recharge, une fois par minute au plus. */
function reprendre() {
  if (document.hidden) { document.addEventListener('visibilitychange', reprendre, { once: true }); return; }
  const t = Number(sessionStorage.getItem('rando.perdue') ?? 0); if (Date.now() - t < 60e3) { ui.panne(...PANNES.webgpu); return; }
  sessionStorage.setItem('rando.perdue', String(Date.now())); location.reload();
}

// ---------------------------------------------------------------- départ
definirPictos(picto); definirPentes(PENTES); habillerPage(MODES[mode]);
const ui = creerInterface(actions, { donnees, parcours: outils, terrain });
if (!navigator.gpu) { ui.panne(...PANNES.webgpu); annoncer('erreur'); }
else {
  ui.chargement('Ouverture de la carte');
  try {
    await terrain.installer().catch((e) => console.warn('hors-ligne indisponible', e)); // dans un cadre cloisonné, le navigateur le refuse
    const l = q.get('lieu')?.split(',').map(Number), derniere = memoire.lire<CameraOptions | null>('vue', null);
    const lieu = l?.length === 2 && l.every(Number.isFinite) ? { center: [l[0], l[1]] as [number, number], distance: 4000, pitch: -42 } : null, vue: CameraOptions = lieu ?? derniere ?? VIGNEMALE;
    scene = await Scene.ouvrir('carte', MODES[mode], vue); objets = await creerObjets(scene.moteur); objets.palette(MODES[mode].palette); camera = new CameraRando(scene.map, () => scene!.aspect.sobre);
    terrain.economie = mode === 'eco' ? true : 'auto';
    camera.surGeste = () => { if (suivi) { suivi = false; ui.suivi(false); } poserVol(); };
    const marges = () => { if (objets) { objets.marges = { ...ui.couverture }; if (camera) camera.marges = { ...ui.couverture }; const [mx, my] = milieu(); if (scene) scene.aspect.milieu = [(2 * mx) / innerWidth - 1, 1 - (2 * my) / innerHeight]; document.documentElement.style.setProperty('--mire-x', `${mx}px`); document.documentElement.style.setProperty('--mire-y', `${my}px`); scene?.moteur.redessiner(); } }; ui.surCouverture = marges; marges();
    // Avant que le relief soit là, une vue ouverte sur un lieu viserait le niveau de la mer : on demande l'altitude, une fois.
    if (lieu) void scene.map.queryElevation(...lieu.center).then((z) => { if (z === z) scene!.map.jumpTo({ ...lieu, elevation: z }); }).catch(() => {});
    brancher(scene); retrouver(); ui.mode(mode, scene.branche?.options ?? []); eclairer(); void remplir(true); annoncer('pret');
    addEventListener('pagehide', () => { const { centre, rayon } = vise(), c = scene!.map.camera; memoire.ecrire('vue', { center: toWgs84(...centre), elevation: hauteur(...centre) ?? undefined, distance: rayon / 1.3, bearing: (c.heading * 180) / Math.PI, pitch: (c.pitch * 180) / Math.PI }); });
    const partage = location.hash.startsWith('#t=') ? outils.depuisLien(location.href) : null, gpx = q.get('gpx');
    if (partage) await montrer(partage);
    else if (location.hash.startsWith('#t=')) ui.message('Ce lien est abîmé : le parcours n’a pas pu être relu.', 'erreur');
    else if (gpx) { const u = new URL(gpx, document.baseURI); if (!/^https?:$/.test(u.protocol)) throw new Error('Cette adresse de fichier n’est pas valable.'); const r = await fetch(u); if (!r.ok) throw new Error('Ce fichier n’a pas pu être téléchargé.'); await ouvrirTexte(await r.text(), u.pathname, Number(q.get('etape') ?? 1) - 1); }
  } catch (e) { if (e instanceof UnsupportedError) { ui.panne(...PANNES.webgpu); annoncer('erreur'); } else dire(e, navigator.onLine ? 'La carte ne s’est pas ouverte.' : 'Pas de réseau : la carte n’a pas pu s’ouvrir.'); } finally { ui.chargement(null); }
  if (import.meta.env.DEV) Object.assign(window, { rando: { actions, ui, donnees, outils, terrain, traceur, get scene() { return scene; }, get objets() { return objets; }, get camera() { return camera; }, get parcours() { return parcours; }, get mesure() { return mesure; } }, pret: true });
}
