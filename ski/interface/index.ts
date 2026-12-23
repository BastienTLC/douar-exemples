// L'interface de « Ski » : la carte est l'application, l'interface tient au bord. En haut la recherche (ou la consigne
// quand on est guidé), à droite trois gros boutons, en bas une feuille que le pouce tire. Un seul écran à la fois dans la
// feuille ; `pile` dit d'où l'on vient. DOM direct : la page appelle `cap`, `position` et `survol` à chaque image.
import type { Actions, Aspect, Interface, Objet, Trajet } from '../types';

import type { Contexte, Ecran, Etat, Vue } from './contexte';
import { Attente, Compteur, Consigne, Messages } from './direct';
import { distance, duree, h, metres, picto, texte } from './dom';
import { Feuille, large, type Cran } from './feuille';
import { creerInstallation } from './installation';
import { Recherche } from './recherche';
import { accueil, listeRecentes, retenir } from './vues/accueil';
import { calques, type Vus } from './vues/calques';
import { installer } from './vues/installer';
import { objet } from './vues/objet';
import { gps, sortie } from './vues/sortie';
import { creerRetour } from './retour';
import { sources } from './vues/sources';
import { station } from './vues/station';
import { choisir, designer, guide, trajet } from './vues/trajet';

/** Dit au site Douar, quand il affiche l'exemple dans sa page, que l'application est là ou ne démarrera pas. */
export function annoncer(etat: 'pret' | 'erreur', message?: string) { if (window.parent !== window) window.parent.postMessage({ source: 'douar-exemple', exemple: 'ski', etat, message }, '*'); }

/** Les pannes prévues, à passer à `panne(...)`. */
export const PANNES = {
  webgpu: ['Ce navigateur ne sait pas dessiner la carte', 'La montagne est calculée par la carte graphique avec WebGPU. Il faut Chrome ou Edge à jour (ordinateur, Android 12 et plus), ou Safari 26 sur iPhone, iPad et Mac.'],
  cle: ['La carte est refusée', 'La clé d’accès à Douar manque, a expiré ou n’est pas prévue pour cette adresse. Rechargez la page ; si cela dure, le problème vient de nous.'],
  reseau: ['Pas de réseau', 'La montagne se télécharge à la première visite. Cherchez du réseau, puis réessayez.'],
} as const satisfies Record<string, readonly [string, string]>;

/**
 * `aspect` (facultatif) : l'objet partagé avec les shaders. L'interface y lit l'état de départ des calques et la nuit ;
 * elle ne l'écrit jamais. Sans lui : tout affiché, et le thème du système.
 */
export function creerInterface(actions: Actions, aspect?: Aspect): Interface {
  const racine = document.getElementById('interface') ?? document.body.appendChild(h('div', { id: 'interface' }));
  const etat: Etat = { station: null, choix: null, trajet: null, depart: null, arrivee: null, reglages: { couleurMax: 2, sansTeleski: false }, guidage: null, gps: 'eteint', suivi: false, position: null, sortie: null, survol: { actif: false, vitesse: 0, altitude: 0, avance: 0, nom: '' } };
  const vus: Vus = { couleurs: aspect?.couleurs ?? 63, usages: aspect?.usages ?? 255, neige: aspect?.neige ?? 0, pentes: aspect?.pentes ?? false, sobre: aspect?.sobre ?? false, heure: 14 };
  let pile: Ecran[] = ['accueil'], attendue = '', demande = false, interne = false;

  // ---------------------------------------------------------------- les boutons sur la carte
  const aiguille = h('span.aiguille', { 'aria-hidden': 'true' });
  const bCalques = h('button.outil', { 'aria-label': 'Affichage de la carte', onclick: () => (sommet() === 'calques' ? c.retour() : c.aller('calques')) }, picto('calques'));
  const bBoussole = h('button.outil', { 'aria-label': 'Boussole : nord en haut, puis vue de dessus', onclick: () => actions.boussole() }, aiguille);
  const bGps = h('button.outil.outil--gps', { onclick: () => {
    if (etat.gps === 'eteint') c.allumerGps(); else if (etat.gps === 'actif') actions.suivre(!etat.suivi); else if (etat.gps !== 'cherche') c.aller('gps'); else { actions.suivre(false); actions.gps(false); }
  } }, picto('ici'));
  const colonne = h('div.colonne', { role: 'group', 'aria-label': 'Carte' }, bCalques, bBoussole, bGps), compteur = new Compteur(() => c.aller('sortie')), avance = h('i');
  const pied = h('div.pied', null, compteur.racine, h('button.credit', { 'aria-label': 'Sources : IGN, contributeurs OpenStreetMap, OpenSkiMap', onclick: () => c.aller('sources', 2) }, 'IGN, © OpenStreetMap, OpenSkiMap')), consigne = new Consigne(), messages = new Messages(), attente = new Attente();
  const feuille = new Feuille([colonne, pied]);
  feuille.surPose = () => window.dispatchEvent(new CustomEvent('couverture', { detail: couverture() }));
  const recherche = new Recherche({ actions, station: () => etat.station, ouvrir: (f) => c.ouvrirStation(f), choisir: (o) => c.choisir(o) }, () => { const l = listeRecentes((f) => { recherche.fermer(); c.ouvrirStation(f); }); return l.length ? l : [h('p.vide', null, 'Exemples : Flaine, Tignes, Les 3 Vallées, La Clusaz.')]; });
  const fond = h('canvas.decor', { 'aria-hidden': 'true' });
  racine.replaceChildren(fond, h('div.dessus', null, recherche.racine, consigne.racine, messages.racine), pied, colonne, attente.racine, feuille.racine);
  document.getElementById('amorce')?.remove();

  // ---------------------------------------------------------------- la feuille
  const titre = h('h1', { tabindex: -1 }), sous = h('p'), tete = h('div.feuille__titres', null, titre, sous);
  feuille.entete.addEventListener('click', (e) => { if (feuille.cran === 0 && !(e.target as Element).closest('button')) feuille.aller(1); });
  const sommet = () => pile[pile.length - 1];
  const vue = (e: Ecran): Vue => {
    switch (e) {
      case 'station': return station(c); case 'objet': return objet(c); case 'trajet': return trajet(c); case 'choisir': return choisir(c); case 'guide': return guide(c);
      case 'calques': return calques(c, vus); case 'sortie': return sortie(c); case 'gps': return gps(c); case 'sources': return sources(); case 'installer': return installer();
      case 'survol': return { titre: 'Descente', cran: 0, outils: [h('button.bouton', { onclick: () => actions.survoler(false) }, picto('arret'), 'Arrêter')], corps: [] };
      default: return accueil(c);
    }
  };
  function peindre(cran?: Cran) {
    const e = sommet(), v = vue(e), garde = feuille.racine.contains(document.activeElement), pris = c.refaisant; texte(titre, v.titre); texte(sous, v.sous ?? ''); sous.hidden = !v.sous && e !== 'survol';
    const quitter = pile.length > 1 && e !== 'guide' && e !== 'survol' ? h('button.rond', { 'aria-label': e === 'objet' ? 'Fermer la fiche' : 'Retour', onclick: () => c.retour() }, picto(e === 'objet' || e === 'calques' ? 'fermer' : 'retour')) : null;
    feuille.entete.replaceChildren(...[quitter, v.insigne, tete, ...(v.outils ?? [])].filter((x): x is HTMLElement => !!x), ...(e === 'survol' ? [h('span.avance', { 'aria-hidden': 'true' }, avance)] : []));
    feuille.racine.dataset.ecran = document.body.dataset.ecran = e; const place = feuille.corps.scrollTop; feuille.remplir(...v.corps);
    if (pris) feuille.corps.scrollTop = place; else { feuille.aller(cran ?? v.cran ?? 1); if (garde) titre.focus({ preventScroll: true }); }
  }
  /** Ouvrir ou fermer une fiche se dit à la page une seule fois, même si c'est elle qui l'a demandé. */
  const lacher = () => { if (!etat.choix) return; etat.choix = null; interne = true; actions.choisir(null); interne = false; };
  const c: Contexte & { refaisant: boolean } = {
    actions, etat, refaisant: false, installation: creerInstallation(() => c.aller('installer')),
    aller(e, cran) { if (sommet() !== e) pile = [...pile.filter((x) => x !== e), e]; peindre(cran); },
    retour() { const e = pile.length > 1 ? pile.pop() : undefined; if (e === 'objet') lacher(); if (e === 'trajet' && etat.trajet) { etat.trajet = null; actions.arreterTrajet(); } peindre(); },
    base(cran) { pile = [etat.station ? 'station' : 'accueil']; lacher(); peindre(cran); },
    refaire() {
      // Au clavier, le réglage qu'on vient de toucher garde le focus : même rang dans l'écran reconstruit.
      const l = () => [...feuille.corps.querySelectorAll<HTMLElement>('button,input,select,a,canvas')], i = l().indexOf(document.activeElement as HTMLElement);
      c.refaisant = true; peindre(); c.refaisant = false; if (i >= 0) l()[i]?.focus({ preventScroll: true });
    },
    ouvrirStation(f) {
      attendue = f.nom; c.base(0); attente.montrer(f.nom, f.nom);
      actions.ouvrir(f.slug).catch((x) => { console.error(x); messages.dire(navigator.onLine ? `${f.nom} ne s’est pas ouverte. Réessayez.` : `Pas de réseau : ${f.nom} n’a pas pu être chargée.`, 'erreur'); feuille.aller(1); }).finally(() => { attendue = ''; attente.montrer('', null); });
    },
    choisir(o) { const bout = sommet() === 'choisir'; ouvrirFiche(o); if (bout) return; interne = true; actions.choisir(o); interne = false; },
    allumerGps() { demande = true; actions.gps(true); actions.suivre(true); },
    survoler(quoi: Objet | Trajet, nom) { etat.survol.nom = nom; actions.survoler(quoi); },
    heure(x) { actions.heure(x); if (!aspect) nuit(x < 7 || x > 18.5); },
  };
  function ouvrirFiche(o: Objet) {
    if (sommet() === 'choisir') { designer(c, o); pile.pop(); peindre(); return; }
    etat.choix = o; pile = [etat.station ? 'station' : 'accueil', 'objet']; peindre(feuille.cran === 2 ? 1 : undefined);
  }
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && pile.length > 1 && !etat.guidage) { if (etat.survol.actif) actions.survoler(false); else c.retour(); } });

  // Le Retour d'Android : la recherche, puis le survol, puis le guidage, puis la fiche ; à la station, il quitte.
  const retour = creerRetour(() => 'cherche' in document.body.dataset || pile.length > 1, () => {
    if ('cherche' in document.body.dataset) recherche.fermer(); else if (etat.survol.actif) actions.survoler(false); else if (etat.guidage) actions.arreterTrajet(); else c.retour();
  });
  new MutationObserver(retour.suivre).observe(document.body, { attributes: true, attributeFilter: ['data-ecran', 'data-cherche'] }); retour.suivre();

  // ---------------------------------------------------------------- jour et nuit
  const systeme = matchMedia('(prefers-color-scheme: dark)'); let sombre: boolean | null = null, voulue = false;
  function nuit(oui = voulue) {
    voulue = oui; const n = oui || systeme.matches; if (n === sombre) return; sombre = n; document.documentElement.dataset.theme = n ? 'nuit' : 'jour';
    for (const m of document.querySelectorAll('meta[name=theme-color]')) m.setAttribute('content', n ? '#0a1322' : '#dceaf5'); planter();
    if (sommet() === 'objet') c.refaire();
  }
  /** Le massif dessiné tient la place de la carte tant qu'aucune station n'est là. */
  async function planter() { if (!fond.isConnected) return; const { decor } = await import('./decor'); requestAnimationFrame(() => fond.isConnected && decor(fond, !!sombre)); }
  systeme.addEventListener('change', () => nuit());

  // ---------------------------------------------------------------- le GPS
  let dernierGps = '';
  function boutonGps() {
    const cle = `${etat.gps}|${etat.suivi}`; if (cle === dernierGps) return; dernierGps = cle; bGps.dataset.etat = etat.gps; bGps.dataset.suivi = String(etat.suivi && etat.gps === 'actif');
    bGps.replaceChildren(picto(etat.gps === 'refuse' || etat.gps === 'absent' ? 'interdit' : etat.suivi && etat.gps === 'actif' ? 'suivi' : 'ici'));
    bGps.setAttribute('aria-pressed', String(etat.suivi && etat.gps === 'actif'));
    bGps.setAttribute('aria-label', { eteint: 'Me situer', cherche: 'Recherche de la position. Toucher pour arrêter', actif: etat.suivi ? 'Ne plus me suivre' : 'Me suivre', refuse: 'Position refusée : que faire', absent: 'Pas de signal : que faire', loin: 'Vous êtes loin de la station' }[etat.gps]);
  }
  boutonGps(); nuit(); peindre();

  // ---------------------------------------------------------------- le bandeau de Douar
  const bandeau = document.getElementById('bandeau');
  document.getElementById('bandeau-fermer')?.addEventListener('click', () => { if (bandeau) bandeau.hidden = true; dispatchEvent(new Event('resize')); });

  let cap = NaN, survolDit = '';
  return {
    chargement(quoi, part) { attente.montrer(attendue, quoi, part); },
    station(s) {
      etat.station = s; etat.choix = null; etat.trajet = null; etat.depart = null; etat.arrivee = null; recherche.situer();
      document.body.toggleAttribute('data-station', !!s); if (s) { retenir(s); fond.remove(); document.title = `${s.nom} · Ski · exemple Douar`; }
      pile = [s ? 'station' : 'accueil']; peindre(1);
    },
    choix(o) { if (interne || o === etat.choix) return; if (o) ouvrirFiche(o); else { etat.choix = null; if (sommet() === 'objet') { pile.pop(); peindre(feuille.cran === 0 ? 0 : undefined); } } },
    position(p, g) {
      const change = g !== etat.gps; etat.position = p; etat.gps = g; boutonGps(); if (!etat.survol.actif) compteur.montrer(g === 'actif' ? p : null); if (!change) return;
      // L'explication ne s'ouvre que si l'on vient de demander sa position : jamais toute seule au milieu d'autre chose.
      const e = sommet(); if (demande && (g === 'refuse' || g === 'absent' || g === 'loin') && e !== 'trajet' && e !== 'sortie') c.aller('gps'); else if (e === 'gps' && g === 'actif') c.retour(); else if (e === 'gps' || e === 'trajet' || e === 'sortie') c.refaire();
      if (g !== 'cherche') demande = false;
    },
    suivi(actif) { if (actif === etat.suivi) return; etat.suivi = actif; document.body.toggleAttribute('data-suivi', actif); boutonGps(); },
    trajet(t) { etat.trajet = t; if (!t && sommet() === 'guide') { pile = ['station']; peindre(); } },
    guidage(g) {
      const debut = !!g !== !!etat.guidage; etat.guidage = g; document.body.toggleAttribute('data-guide', !!g); consigne.montrer(g, etat.station);
      if (debut && g && sommet() !== 'guide') { recherche.fermer(); c.aller('guide', 0); } if (debut && !g && sommet() === 'guide') c.base(1);
      if (g && sommet() === 'guide') { if (g.arrive) texte(feuille.entete.querySelector('.bouton')!, 'Terminer'); texte(titre, g.arrive ? 'Arrivé' : `${duree(g.dureeReste)} · ${distance(g.resteTotal)}`); }
    },
    sortie(s) { const avant = etat.sortie; etat.sortie = s; if (sommet() === 'sortie' && (!s || !avant || s.fin !== avant.fin || Math.abs(s.distance - avant.distance) >= 10 || s.debut !== avant.debut)) c.refaire(); },
    survol(actif, vitesse = 0, altitude = 0, part = 0) {
      const s = etat.survol; Object.assign(s, { vitesse, altitude, avance: part });
      if (actif !== s.actif) { s.actif = actif; survolDit = ''; document.body.toggleAttribute('data-survol', actif); if (actif) c.aller('survol', 0); else { if (sommet() === 'survol') pile.pop(); peindre(1); } }
      if (!actif) return; avance.style.transform = `scaleX(${part.toFixed(3)})`;
      const dit = metres(altitude); if (dit !== survolDit) { survolDit = dit; texte(titre, dit); texte(sous, s.nom); }
    },
    cap(g) {
      if (aspect && aspect.nuit > 0.5 !== voulue) nuit(aspect.nuit > 0.5);
      const v = Math.round(g * 2) / 2; if (v === cap) return; cap = v; aiguille.style.transform = `rotate(${-v}deg)`;
    },
    message(t, sorte) { messages.dire(t, sorte); },
    panne(t, x) {
      annoncer('erreur', t); attente.montrer('', null); document.body.dataset.panne = ''; racine.replaceChildren(fond, h('section.panne', { role: 'alert' }, h('h1', { tabindex: -1 }, t), h('p', null, x), h('button.bouton.fort', { onclick: () => location.reload() }, 'Réessayer'), h('a.lien', { href: 'https://caniuse.com/webgpu', target: '_blank', rel: 'noopener', hidden: !/WebGPU/.test(x) }, 'Navigateurs compatibles')));
      void planter(); racine.querySelector('h1')!.focus();
    },
  };
  function couverture(): Couverture {
    const b = feuille.racine.getBoundingClientRect(), occupes = [colonne, pied, ...(large.matches ? [recherche.racine, feuille.racine] : [])].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => [r.left, r.top, r.right, r.bottom]);
    return large.matches ? { occupes, haut: 0, bas: 0, gauche: Math.round(b.right) } : { occupes, haut: Math.round(recherche.racine.getBoundingClientRect().bottom), bas: Math.round(feuille.couvert), gauche: 0 };
  }
}
/** Pixels CSS de carte cachés par l'interface. Envoyé par l'événement `couverture` de `window`, quand la feuille se pose. */
export interface Couverture { haut: number; bas: number; gauche: number; /** Boutons et panneaux : [x0, y0, x1, y1] */ occupes: number[][] }
