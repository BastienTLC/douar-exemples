// De la trajectoire calculée à une mission de points de passage, la même pour tous les autopilotes :
// décollage vertical, étapes, atterrissage, avec des hauteurs RELATIVES AU DÉCOLLAGE. C'est la référence la
// plus sûre : le zéro est mesuré par l'appareil lui-même au moment de partir, et non par une carte ou un GPS.

import type { FicheDrone, PointPassage, Trajectoire, V2, V3 } from '../types';
import { toWgs84 } from '@parcelx/douar';
import { fr } from './texte';

export interface Meta { nom: string; solDepart: number; vitesse: number }

export interface Etape {
  p: V3;
  lon: number; lat: number;
  /** Hauteur au-dessus du point de décollage (m). */
  h: number;
  /** Vitesse pour venir jusqu'ici (m/s) ; dans `PointPassage`, elle vaut pour le trajet qui part du point. */
  v: number;
  cap: number;
  /** Vrai si le nez ne regarde pas simplement la route : l'autopilote doit recevoir le cap. */
  capImpose: boolean;
  nacelle: number;
  attente: number;
  photo: boolean;
  /** Une photo tous les `pas` mètres d'ici à l'étape suivante (la suite continue si elle a le même pas) ; 0 = aucune. */
  pas: number;
}

export interface MissionVol {
  depart: { lon: number; lat: number; p: V2 };
  /** Hauteur de la montée verticale au départ (m). */
  montee: number;
  etapes: Etape[];
  /** Où se poser, et à quelle hauteur par rapport au décollage ; null si la trajectoire ne le dit pas. */
  pose: { lon: number; lat: number; h: number; auDepart: boolean } | null;
  photos: { nombre: number; aLaDistance: boolean };
  notes: string[];
}

const ecart = (a: V3 | V2, b: V3 | V2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const ecart3 = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const route = (a: V3 | V2, b: V3 | V2) => ((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI + 360) % 360;
export const ecartCap = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);
/** Nez dans l'axe de la route à 10° près : rien à imposer. */
const LIBRE = 10;

/** Sans points de passage, on réduit la trajectoire fine à 0,5 m près (Douglas-Peucker, en 3D). */
function reduire(t: Trajectoire): PointPassage[] {
  const p = t.points, garde = new Uint8Array(p.length), pile: [number, number][] = [[0, p.length - 1]];
  garde[0] = garde[p.length - 1] = 1;
  while (pile.length) {
    const [a, b] = pile.pop()!, A = p[a].p, B = p[b].p, u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], uu = u[0] ** 2 + u[1] ** 2 + u[2] ** 2;
    let pire = 0.5, ou = -1;
    for (let i = a + 1; i < b; i++) {
      const w = p[i].p, k = uu ? Math.min(1, Math.max(0, ((w[0] - A[0]) * u[0] + (w[1] - A[1]) * u[1] + (w[2] - A[2]) * u[2]) / uu)) : 0;
      const d = Math.hypot(w[0] - A[0] - k * u[0], w[1] - A[1] - k * u[1], w[2] - A[2] - k * u[2]);
      if (d > pire) { pire = d; ou = i; }
    }
    if (ou > 0) { garde[ou] = 1; pile.push([a, ou], [ou, b]); }
  }
  return p.filter((_, i) => garde[i]).map((q, i, l) => ({
    p: q.p, vitesse: q.v, cap: q.cap, nacelle: q.nacelle,
    action: i === 0 ? 'decollage' as const : i === l.length - 1 && q.phase === 'atterrissage' ? 'atterrissage' as const : 'passage' as const,
  }));
}

/** Au moins 60 % des photos se suivent-elles en ligne et à pas constant ? */
function regulieres(p: Trajectoire['photos']): boolean {
  if (p.length < 4) return false;
  let n = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const a = ecart3(p[i - 1].p, p[i].p), b = ecart3(p[i].p, p[i + 1].p);
    if (Math.abs(a - b) < 0.2 * a && ecart3(p[i - 1].p, p[i + 1].p) > 0.98 * (a + b)) n++;
  }
  return n > 0.6 * (p.length - 2);
}

/**
 * Range les photos le long des étapes, en suites à pas constant : on n'ajoute un point qu'au début et à la fin
 * de chaque suite, et la caméra se déclenche seule entre les deux, même si le chemin tourne un peu.
 */
function declencher(e: Etape[], photos: Trajectoire['photos'], situer: (p: V3) => Pick<Etape, 'p' | 'lon' | 'lat' | 'h'>): { etapes: Etape[]; posees: number } {
  const S = [0];
  for (let i = 1; i < e.length; i++) S.push(S[i - 1] + ecart3(e[i - 1].p, e[i].p));
  const sur: { s: number; f: Trajectoire['photos'][number] }[] = [];
  let jambe = 0, avant = 0;
  for (const f of photos) {
    let mieux = 2.5, ou = -1, oui = 0;
    // On cherche vers l'avant seulement : deux lignes de vol voisines ne doivent pas s'échanger leurs photos.
    for (let i = jambe; i < e.length - 1 && S[i] < avant + 400; i++) {
      const a = e[i].p, b = e[i + 1].p, L2 = (S[i + 1] - S[i]) ** 2, k = L2 ? Math.min(1, Math.max(0, a.reduce((x, v, c) => x + (f.p[c] - v) * (b[c] - v), 0) / L2)) : 0, s = S[i] + k * Math.sqrt(L2);
      const d = Math.hypot(...a.map((v, c) => f.p[c] - v - k * (b[c] - v)));
      if (s >= avant - 0.5 && d < mieux - 0.2) { mieux = d; ou = i; oui = s; } else if (ou >= 0 && d > mieux + 5) break;
    }
    if (ou >= 0) { sur.push({ s: Math.max(avant, oui), f }); jambe = ou; avant = Math.max(avant, oui); }
  }
  // Les suites : même pas, même cap, même inclinaison. Un obstacle qui fait sauter des photos en ouvre une autre.
  const suites: { de: number; a: number; pas: number; f: Trajectoire['photos'][number] }[] = [];
  for (let m = 0; m < sur.length;) {
    let j = m + 1;
    const g = j < sur.length ? sur[j].s - sur[m].s : 0;
    while (j < sur.length && g > 0.5 && Math.abs(sur[j].s - sur[j - 1].s - g) < 0.25 * g && ecartCap(sur[j].f.cap, sur[j - 1].f.cap) < 30 && Math.abs(sur[j].f.nacelle - sur[m].f.nacelle) < 3) j++;
    const pas = j - m > 1 ? (sur[j - 1].s - sur[m].s) / (j - 1 - m) : 0;
    // Le déclenchement part à la première photo et s'arrête un peu après la dernière.
    suites.push({ de: sur[m].s, a: pas ? Math.min(S[S.length - 1], sur[j - 1].s + 0.3 * pas) : sur[m].s, pas, f: sur[m].f });
    m = j;
  }
  const lies = e.map((q, i) => ({ s: S[i], q }));
  const poser = (s: number, f: Trajectoire['photos'][number]) => {
    const pres = lies.find((x) => Math.abs(x.s - s) < 1);
    if (pres) return pres;
    const i = lies.findIndex((x) => x.s > s), a = lies[i - 1], b = lies[i], k = (s - a.s) / (b.s - a.s);
    const x = { s, q: { ...b.q, ...situer(a.q.p.map((v, c) => v + k * (b.q.p[c] - v)) as V3), cap: f.cap, nacelle: f.nacelle, photo: false, attente: 0, pas: 0 } };
    lies.splice(i, 0, x);
    return x;
  };
  for (const u of suites) {
    const x = poser(u.de, u.f);
    x.q.nacelle = u.f.nacelle; x.q.cap = u.f.cap;
    if (!u.pas) { x.q.photo = true; continue; }
    const y = poser(u.a, u.f);
    for (const z of lies) if (z.s >= x.s && z.s < y.s) z.q.pas = u.pas;
  }
  return { etapes: lies.map((x) => x.q), posees: sur.length };
}

export function preparer(t: Trajectoire, f: FicheDrone, meta: Meta): MissionVol {
  const notes: string[] = [], bruts = (t.passages.length > 1 ? t.passages : t.points.length > 1 ? reduire(t) : []).slice();
  if (bruts.length < 2) throw new Error('Rien à exporter : la trajectoire est vide.');
  const premier = bruts[0].action === 'decollage' ? bruts.shift()! : { ...bruts[0], p: t.points[0]?.p ?? bruts[0].p };
  const base = premier.p, ll = (p: V3 | V2) => { const [lon, lat] = toWgs84(p[0], p[1]); return { lon, lat }; };
  const fin = bruts[bruts.length - 1].action === 'atterrissage' ? bruts.pop()! : null;
  // Une aile commandée sous sa vitesse de décrochage tombe : on garde 15 % de marge.
  const vMax = f.vitesseMax || Infinity, vMin = f.famille === 'vtol' ? 1.15 * f.vitesseMin : 0, borner = (v: number) => Math.min(vMax, Math.max(vMin, v > 0.3 ? v : meta.vitesse || f.vitesseCroisiere)), etape = (q: PointPassage, i: number): Etape => ({
    p: q.p, ...ll(q.p), h: q.p[2] - meta.solDepart, v: borner((i ? bruts[i - 1] : premier).vitesse),
    cap: ((q.cap % 360) + 360) % 360, capImpose: false, nacelle: Math.min(30, Math.max(-90, q.nacelle || 0)),
    attente: q.attente ?? (q.action === 'stationnaire' ? 2 : 0), photo: q.action === 'photo', pas: 0,
  });

  // Les points confondus (moins de 0,5 m) bloquent plusieurs autopilotes : on les fond en un seul.
  let e: Etape[] = [];
  for (const q of bruts.map(etape)) {
    const d = e[e.length - 1];
    if (d && ecart3(d.p, q.p) < 0.5) { d.photo ||= q.photo; d.attente = Math.max(d.attente, q.attente); d.nacelle = q.nacelle; d.cap = q.cap; } else e.push(q);
  }

  // La montée : à la verticale du départ, jusqu'où la trajectoire y monte vraiment.
  let montee = base[2] - meta.solDepart;
  for (const q of t.points) { if (q.phase !== 'decollage' || ecart(q.p, base) > 1) break; montee = Math.max(montee, q.p[2] - meta.solDepart); }
  while (e.length && ecart(e[0].p, base) < 1) {
    montee = Math.max(montee, e[0].h);
    // L'étape à la verticale du départ fait double emploi avec le décollage, sauf si l'on y fait quelque chose.
    if (e[0].photo || e[0].attente || e.length === 1) break;
    e.shift();
  }
  // La descente finale revient à l'ordre d'atterrissage : jamais de point de passage posé au ras du sol.
  if (fin) while (e.length > 1 && ecart(e[e.length - 1].p, fin.p) < 1 && !e[e.length - 1].photo && (ecart(e[e.length - 2].p, fin.p) < 1 || e[e.length - 1].p[2] - fin.p[2] < 2)) e.pop();
  if (!e.length) throw new Error('Rien à exporter : la trajectoire ne quitte pas le point de décollage.');
  if (montee < 2) montee = Math.max(2, e[0].h);

  // Les photos : au vol, tous les n mètres, quand elles se suivent à pas régulier ; sinon une étape chacune.
  const aLaDistance = regulieres(t.photos) || (t.photos.length >= 4 && e.filter((q) => q.photo).length < t.photos.length / 2);
  let posees = e.filter((q) => q.photo).length;
  if (aLaDistance) {
    const n = e.length;
    e = e.filter((q, i) => !q.photo || q.attente > 0 || i === 0 || i === n - 1);
    for (const q of e) q.photo = false;
    ({ etapes: e, posees } = declencher(e, t.photos, (p) => ({ p, ...ll(p), h: p[2] - meta.solDepart })));
  }
  if (posees < t.photos.length) notes.push(`${t.photos.length - posees} photo${t.photos.length - posees > 1 ? 's' : ''} sur ${t.photos.length} ne tombent pas sur le chemin de la mission : elles ne sont pas dans le fichier.`);

  e.forEach((q, i) => {
    const avant = i ? e[i - 1].p : base, routes = [ecart(avant, q.p) > 1 ? route(avant, q.p) : null, e[i + 1] && ecart(q.p, e[i + 1].p) > 1 ? route(q.p, e[i + 1].p) : null];
    q.capImpose = f.famille !== 'vtol' && routes.some((r) => r !== null) && !routes.some((r) => r !== null && ecartCap(r, q.cap) < LIBRE);
    if (routes[0] === null && routes[1] === null) q.capImpose = f.famille !== 'vtol' && (q.photo || q.pas > 0);
  });

  let pose: MissionVol['pose'] = null;
  if (fin) {
    const auDepart = ecart(fin.p, base) < 3, h = Math.min(...t.points.slice(-1).map((q) => q.p[2] - meta.solDepart), fin.p[2] - meta.solDepart);
    pose = { ...ll(fin.p), h: auDepart ? 0 : h, auDepart };
    if (ecart(e[e.length - 1].p, fin.p) > 1) {
      const d = e[e.length - 1], p: V3 = [fin.p[0], fin.p[1], d.p[2]];
      e.push({ ...d, p, ...ll(p), photo: false, attente: 0, pas: 0, cap: route(d.p, p), capImpose: false, v: borner(meta.vitesse || d.v) });
    }
  }
  if (vMin && bruts.some((q) => q.vitesse < vMin)) notes.push(`Vitesses relevées à ${fr(vMin)} m/s au moins : plus lente, l’aile décrocherait.`);
  const bas = e.filter((q) => q.h < -0.5).length;
  if (bas) notes.push(`${bas} point${bas > 1 ? 's sont' : ' est'} plus bas que le décollage (jusqu’à ${fr(Math.min(...e.map((q) => q.h)))} m) : c’est normal en relief, mais certaines applications refusent les hauteurs négatives.`);
  return { depart: { ...ll(base), p: [base[0], base[1]] }, montee, etapes: e, pose, photos: { nombre: posees, aLaDistance }, notes };
}

/** La mise en garde commune aux trois formats de mission. */
export const NOTE_RELATIF = (sol: number) =>
  `Hauteurs relatives au point de décollage : partez exactement du point prévu (sol à ${fr(sol)} m IGN69). Un mètre d’écart au départ décale tout le vol d’un mètre.`;
