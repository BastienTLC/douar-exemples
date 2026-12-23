// L'interface sans la carte : vraie station, fausses actions. `?station=0` reste à l'accueil ; `?pire` remplit de cas
// extrêmes ; `window.atelier` expose l'interface et l'état pour les essais. Une image tient la place de la carte.
import { chercher, lireIndex, lireStation } from '../donnees/station';
import { creerInterface, PANNES } from '../interface';
import type { Actions, Aspect, Guidage, Objet, Position, Sortie, Station, Trajet, Troncon } from '../types';

const q = new URLSearchParams(location.search), pire = q.has('pire'), carte = document.getElementById('carte')!;
// Le bandeau vit dans index.html : on le reprend tel quel.
const page = new DOMParser().parseFromString(await (await fetch('./index.html')).text(), 'text/html'), bandeau = page.getElementById('bandeau');
if (bandeau && !q.has('nu')) document.body.prepend(document.adoptNode(bandeau));
const aspect: Aspect = { nuit: q.has('nuit') ? 1 : 0, neige: 0, vent: [2, -1], soleil: [225, 28], pentes: false, couleurs: 63, usages: 127, piste: -1, remontee: -1, sobre: false };

let s: Station | null = null, cap = 30;
const plat = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const troncon = (o: Objet): Troncon => ({ sorte: o.sorte, i: o.i, nom: o.nom, couleur: o.sorte === 'piste' ? o.couleur : -1, ligne: o.ligne, longueur: o.longueur, denivele: o.sorte === 'piste' ? o.bas - o.haut : o.haut - o.bas, duree: o.sorte === 'piste' ? o.longueur / 6 : o.longueur / 4 + 180 });
function faireTrajet(d: 'moi' | Objet, a: Objet, max: number): Trajet | null {
  if (!s || (a.sorte === 'piste' && a.couleur > max)) return null;
  const milieu = [s.remontees.find((r) => r.nomme && r.type === 0)!, s.pistes.find((p) => p.nomme && p.couleur === 1 && p.usage === 0)!], l: Troncon[] = [...(d === 'moi' ? [] : [d]), ...milieu, a].map(troncon);
  l.splice(1, 0, { sorte: 'liaison', i: -1, nom: 'À skis vers le départ', couleur: -1, ligne: new Float64Array(6), longueur: 120, denivele: -4, duree: 60 });
  const S = (f: (t: Troncon) => number) => l.reduce((n, t) => n + f(t), 0);
  return { ligne: new Float64Array(0), troncons: l, longueur: S((t) => t.longueur), descente: S((t) => Math.max(0, -t.denivele)), montee: S((t) => Math.max(0, t.denivele)), duree: S((t) => t.duree), couleurMax: 2 };
}
const actions: Actions = {
  chercher: async (t) => chercher(await lireIndex(), t),
  ouvrir: async (slug) => { i.chargement('Relief et forêts', 0.3); await new Promise((r) => setTimeout(r, 500)); await ouvrir(slug); },
  choisir: () => {}, vueEnsemble: () => i.message('Vue d’ensemble'), boussole: () => { cap = cap ? 0 : 30; i.cap(cap); },
  chercherObjet: (t) => (s ? [...s.pistes, ...s.remontees].filter((o) => plat(o.nom).includes(plat(t))) : []),
  gps: (oui) => { const etat = q.get('gps'); i.position(null, oui ? 'cherche' : 'eteint'); if (oui) setTimeout(() => (etat ? i.position(etat === 'loin' ? { ...position(0), brute: [652000, 6862000] } : null, etat as 'loin') : i.position(position(12.4), 'actif')), 400); },
  suivre: (oui) => i.suivi(oui), itineraire: (d, a, r) => faireTrajet(d, a, r.couleurMax), raison: () => 'Aucun chemin trouvé avec ces limites. Essayez une couleur plus difficile.', arreterTrajet: () => { i.guidage(null); i.trajet(null); },
  survoler: (quoi) => { if (!quoi) { i.survol(false); return; } i.survol(true, 16, 2310, 0.35); },
  sortie: (oui) => { i.sortie({ ...journee, fin: oui ? null : Date.now() }); }, exporterSortie: () => i.message('Fichier GPX enregistré.'),
  aspect: (a) => { Object.assign(aspect, a); }, heure: (h) => { aspect.nuit = h < 7 || h > 18.5 ? 1 : 0; i.cap(cap); },
};
const position = (vitesse: number): Position => ({ brute: [s!.x0 + 5000, s!.y0 + 5000], point: [s!.x0 + 5000, s!.y0 + 5000], z: 2147, precision: 6, cap: 200, vitesse, sur: null, instant: Date.now(), simulee: true });
const journee: Sortie = pire ? { debut: Date.now() - 4e7, fin: null, distance: 128430, denivele: 24870, vitesseMax: 38.9, descentes: 147, tempsSki: 35000, tempsRemontee: 41000, parCouleur: [10, 90000, 32000, 6000, 420] } : { debut: Date.now() - 9e6, fin: null, distance: 18430, denivele: 4870, vitesseMax: 17.9, descentes: 9, tempsSki: 4200, tempsRemontee: 3900, parCouleur: [2000, 9000, 6000, 1430, 0] };

const i = creerInterface(actions, aspect);
async function ouvrir(slug: string) {
  s = await lireStation(slug); carte.style.background = 'linear-gradient(#a9cce6, #eef5fa 45%, #fff)'; fondCarte();
  if (pire) { s.nom = 'Domaine Nordique et Alpin de Saint-François-Longchamp-Montgellafrey-en-Maurienne'; s.pistes[0].nom = 'Méribel Altiport - Courchevel 1850, Le Bouc Blanc, Courchevel 1850 - La Tania, Plantrey'; s.pistes[0].nomme = true; s.remontees.find((r) => r.type === 0)!.nom = 'Télécabine des Rhododendrons-et-du-Vallon-des-Encombres'; s.fond = 1284; s.rm = 169; s.site = 'pas une adresse'; s.couleurs = [1, 144, 0, 1]; }
  i.station(s);
}
/** Des traits de pistes sur la neige, vus de dessus : de quoi juger la lisibilité posée sur du blanc. */
function fondCarte() {
  if (!s) return; const c = document.createElement('canvas'); c.width = carte.clientWidth * 2; c.height = carte.clientHeight * 2; const g = c.getContext('2d')!, k = Math.max(c.width / s.largeur, c.height / s.hauteur), T = ['#00803a', '#0a5cc4', '#d0011b', '#14171c', '#ffb400'];
  g.lineWidth = 6; for (const p of s.pistes) { g.strokeStyle = T[p.couleur] ?? '#8a97a8'; g.beginPath(); for (let n = 0; n < p.ligne.length; n += 3) g.lineTo((p.ligne[n] - s.x0) * k - (s.largeur * k - c.width) / 2, c.height - (p.ligne[n + 1] - s.y0) * k + (s.hauteur * k - c.height) / 2); g.stroke(); }
  carte.replaceChildren(c);
}
const guidage = (n = 0): Guidage => { const t = faireTrajet(s!.pistes[0], s!.pistes.find((p) => p.nom === 'Creux') ?? s!.pistes.find((p) => p.nomme && p.couleur === 2)!, 3)!, g = t.troncons; return { troncon: g[n], suivant: g[n + 1] ?? null, reste: 450, resteTotal: t.longueur, dureeReste: t.duree, horsTrajet: false, arrive: false }; };
Object.assign(window, { atelier: { i, actions, aspect, guidage, position, journee, PANNES, get s() { return s; } } });
if (q.get('station') !== '0') await ouvrir(q.get('station') ?? 'courchevel');
i.cap(cap); Object.assign(window, { pret: true });
