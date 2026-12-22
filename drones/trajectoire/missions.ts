// De la mission à la trajectoire : chaque mission donne des morceaux de chemin, la recherche les relie, puis
// lissage, cadence, photos, points de passage et alertes. Fonctions pures : le fil les appelle, les tests aussi.

import type { Contraintes, FicheDrone, Mission, PointVol, Trajectoire, V2, V3 } from '../types';
import { RESERVE, ventA } from '../vol/energie';
import { Chercheur, type Bout, type Cible } from './astar';
import { douce, esquiver } from './esquive';
import { cadencer } from './cadence';
import { COUSSIN, type Champ } from './champ';
import { contours, distancePlan, type PointContour } from './contour';
import { arrondir, optimiser, reglage, type Reglage, type Sommet } from './lissage';
import { chercher, simplifier } from './passages';
import { couverture, dansPolygone, emprise, type Couverture } from './photos';
import { raccord } from './dubins';
import { arquer, profiler, type PointPlan } from './profil';
import { hauteurPour, lignes, meilleurAngle, resolutionA, type PlanReleve } from './releve';

/** Une trajectoire, avec ce que le module sait dire en plus. */
export interface TrajectoireDetaillee extends Trajectoire {
  /** Quand les photos sont trop nombreuses pour être des points de passage : déclencher à la distance. */
  declenchement?: { distance: number; intervalle: number; troncons: { debut: number; fin: number }[]; consigne: string };
  releve?: {
    hauteur: number; resolution: number; angle: number; lignes: number; entraxe: number; espacement: number;
    /** Recouvrements mesurés d'après la hauteur vraie au-dessus du dessus de tout : moyenne et 5 % les plus bas. */
    avant: { moyen: number; bas: number }; lateral: { moyen: number; bas: number };
    couverture: Couverture;
  };
  /** Tronçons recalculés d'une trace réparée ou reprise en vol : abscisses dans la nouvelle trajectoire. */
  reprises?: { debut: number; fin: number }[];
  /** Part du tour d'un bâtiment vraiment volée, 0 à 1. */
  facades?: number;
}

const f1 = (v: number) => (Math.round(v * 10) / 10).toString().replace('.', ',');
const ecart2 = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const LIBRE = { cap: null, nacelle: -15, ligne: -1, vmax: Infinity, fige: false } as const;
type Avance = { part: number };

interface Atelier { ch: Champ; q: Chercheur; c: Contraintes; f: FicheDrone; r: Reglage; alertes: string[]; mp: number; reprises: number }
interface Puits { x: number; y: number; sol: number; haut: number }

function atelier(ch: Champ, q: Chercheur, c: Contraintes, f: FicheDrone): Atelier {
  ch.preparer(c, f); q.explores = 0;
  return { ch, q, c, f, r: reglage(ch, f), alertes: [], mp: c.marge + COUSSIN, reprises: 0 };
}

/** Où décoller ou se poser près de (x, y) : une colonne dégagée, et la hauteur où la marge est enfin tenue. */
function puits(a: Atelier, x: number, y: number, quoi: string): Puits | null {
  const { ch } = a, pz = ch.m.grille.pasZ, corps = a.f.envergure / 2 + 0.5;
  const voir = (x: number, y: number): (Puits & { serre: number }) | null => {
    const b = ch.bord + 1; if (x < b || y < b || x > ch.X - b || y > ch.Y - b) return null;
    const sol = ch.sol(x, y); if (ch.dessus(x, y) - sol > 1.5) return null;
    const haut = ch.auDessus(x, y, sol, a.mp); if (haut === null) return null;
    let serre = Infinity;
    // Le sol compte comme un obstacle : à la hauteur h, seule une distance plus courte que h trahit autre chose.
    for (let z = sol + 1.5 * pz; z < haut; z += 0.5) { const d = ch.d(x, y, z), h = z - sol - 1.5 * pz; if (d < Math.min(h, a.c.marge)) { if (d < corps) return null; serre = Math.min(serre, d); } }
    return { x, y, sol, haut, serre };
  };
  const ici = voir(x, y); let bon = ici, loin = 0;
  for (let r = 2; !bon && r <= 60; r += 2) { let m = -1; for (let q = 0, n = Math.ceil(r * 1.6); q < n; q++) { const t = (2 * Math.PI * q) / n, p = voir(x + r * Math.cos(t), y + r * Math.sin(t)); if (p && Math.min(20, p.serre) > m) { m = Math.min(20, p.serre); bon = p; loin = r; } } }
  if (!bon) return null;
  if (loin) a.alertes.push(`${quoi} : l'endroit choisi est encombré ou interdit, décalage de ${loin} m.`);
  else if (bon.serre < a.c.marge * 0.8) a.alertes.push(`${quoi} à ${f1(bon.serre)} m d'un obstacle, moins que la marge de ${f1(a.c.marge)} m.`);
  return bon;
}

/** Cherche un chemin et rend ses sommets (premier exclu). Échec : le bout le plus proche du but, et une alerte. */
function relier(a: Atelier, de: Bout, vers: Cible, phase: PointVol['phase'], nom: string, vite = false): { s: Sommet[]; atteint: boolean; debut: V3 } {
  const c = a.q.relier(a.ch, de, vers, { vite });
  if (!c.atteint) {
    const m = a.ch.marge; let dit = '';
    if (!vite) for (const k of [0.6, 0.3]) { a.ch.marge = m * k; const e = a.q.relier(a.ch, de, vers, { vite: true }); if (e.atteint) { dit = ` Une marge de ${f1(m * k)} m passerait.`; break; } }
    a.ch.marge = m;
    a.alertes.push(`Pas de passage sûr vers ${nom} avec ${f1(m)} m de marge : arrêt à ${Math.round(c.reste)} m.${dit}`);
  }
  return { s: c.points.slice(1).map((p) => ({ ...LIBRE, p, phase })), atteint: c.atteint, debut: c.points[0] };
}

const attributs = (s: Sommet): Omit<Sommet, 'p'> => { const { p: _, ...r } = s; return r; };
const bout = (s: Sommet): Bout => ({ x: s.p[0], y: s.p[1], z: s.p[2] });

/** Commence au sol, à la verticale : rend le puits et pose le premier sommet. */
function decoller(a: Atelier, S: Sommet[]): Puits | null {
  const d = a.ch.vers([a.c.depart[0], a.c.depart[1], 0]), p = puits(a, d[0], d[1], 'Départ');
  if (!p) { a.alertes.push('Aucun décollage possible autour du départ : tout est encombré, interdit ou hors de la carte.'); return null; }
  S.push({ ...LIBRE, p: [p.x, p.y, p.sol], phase: 'decollage', nacelle: 0, fige: true, hors: true });
  return p;
}
/** Ajoute la suite d'une liaison ; au premier appel, règle le haut du décollage. */
function enchainer(S: Sommet[], l: { s: Sommet[]; debut: V3 }, p: Puits | null, phase: PointVol['phase']): void {
  if (S.length === 1 && p) S.push({ ...LIBRE, p: l.debut, phase, pied: p.haut });
  else if (S.length) Object.assign(S[S.length - 1], { phase, ligne: -1, cap: S[S.length - 1].cap, vmax: Infinity });
  S.push(...l.s);
}

/** Revenir au départ, ou se poser là où l'on est. */
function finir(a: Atelier, S: Sommet[], p: Puits | null, but?: Puits): void {
  const ici = S[S.length - 1], q = but ?? (a.c.retour ? p : puits(a, ici.p[0], ici.p[1], 'Atterrissage')) ?? p;
  if (!q) return;
  const phase = q === p ? 'retour' : but ? 'mission' : 'transit';
  if (!but) {
    ici.cap = null;
    if (!a.ch.libre(...ici.p, a.mp)) { // la mission finit trop près d'un obstacle : s'en écarter d'abord
      const h = echapper(a.ch, ici.p, a.mp);
      if (h) { Object.assign(ici, { hors: true, phase, ligne: -1 }); S.push({ ...LIBRE, p: h, phase }); return finir(a, S, p); }
    }
    const l = relier(a, bout(ici), { x: q.x, y: q.y, zbas: q.haut }, phase, q === p ? 'le départ' : "le point d'atterrissage");
    if (!l.atteint) { S.push(...l.s); return; }
    enchainer(S, l, null, phase);
  }
  const h = S[S.length - 1];
  // Déjà à la verticale du point : il n'y a qu'à descendre.
  Object.assign(h, { phase: 'atterrissage', hors: true, pied: q.haut, cap: null, nacelle: -90, ligne: -1, fige: false });
  S.push({ ...LIBRE, p: [q.x, q.y, q.sol], phase: 'atterrissage', nacelle: -90, fige: true });
}

// ---------------------------------------------------------------- l'assemblage

interface Extra { photos?: { x: number; y: number; z?: number; ligne: number }[]; fixes?: { photo: Trajectoire['photos'][number]; s: number }[]; v0?: number; dejaWh?: number; recul?: number }

function assembler(a: Atelier, S: Sommet[], t0: number, x: Extra = {}): TrajectoireDetaillee {
  const { ch, c, f } = a, g = ch.m.grille;
  if (S.length < 2) { // rien à voler : posé au départ, avec l'alerte qui dit pourquoi
    const p = S[0]?.p ?? ((d) => [d[0], d[1], ch.sol(d[0], d[1])] as V3)(ch.vers([c.depart[0], c.depart[1], 0])), w = ch.monde(p);
    const pt: PointVol = { p: w, t: 0, s: 0, v: 0, cap: 0, nacelle: 0, sol: ch.sol(p[0], p[1]) + g.z0, degagement: ch.d(...p), phase: 'decollage', wh: 0 };
    return { points: [pt, { ...pt, t: 0.1 }], passages: [], photos: [], longueur: 0, duree: 0, energie: 0, degagementMin: pt.degagement, hauteurMax: 0, alertes: a.alertes, calcul: { noeuds: a.q.explores, ms: performance.now() - t0 } };
  }
  const s = souder(optimiser(ch, souder(S), a.r, 0.15)), k = arrondir(ch, s, a.r), vol = cadencer(ch, k, s, c, f, x.v0 ?? 0), pts = vol.points, n = pts.length;

  // Les photos se posent sur la courbe volée, au plus près de l'endroit prévu.
  const photos: Trajectoire['photos'] = [], sPhotos: number[] = [], lignesPhotos: number[] = [];
  let perdues = 0;
  if (f.camera && x.photos?.length) {
    const debut = new Map<number, number>(), fin = new Map<number, number>();
    for (let i = 0; i < n; i++) { const l = vol.lignes[i]; if (l < 0) continue; if (!debut.has(l)) debut.set(l, i); fin.set(l, i); }
    for (const v of x.photos) {
      const i0 = debut.get(v.ligne), i1 = fin.get(v.ligne); let bon = 9, r: { p: V3; s: number; cap: number; nac: number } | null = null;
      if (i0 !== undefined) for (let i = Math.max(1, i0); i <= Math.min(n - 1, i1! + 1); i++) {
        const A = ch.vers(pts[i - 1].p), B = ch.vers(pts[i].p), dx = B[0] - A[0], dy = B[1] - A[1], l2 = dx * dx + dy * dy;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((v.x - A[0]) * dx + (v.y - A[1]) * dy) / l2)) : 0, p: V3 = [A[0] + dx * t, A[1] + dy * t, A[2] + (B[2] - A[2]) * t];
        const e = (p[0] - v.x) ** 2 + (p[1] - v.y) ** 2 + (v.z === undefined ? 0 : (p[2] - v.z) ** 2);
        if (e < bon) { bon = e; const j = t < 0.5 ? i - 1 : i; r = { p, s: pts[i - 1].s + (pts[i].s - pts[i - 1].s) * t, cap: pts[j].cap, nac: pts[j].nacelle }; }
      }
      if (!r) { perdues++; continue; }
      const w = ch.monde(r.p); photos.push({ p: w, cap: r.cap, nacelle: r.nac, emprise: emprise(ch, w, r.cap, r.nac, f.camera, x.recul ?? 30) }); sPhotos.push(r.s); lignesPhotos.push(v.ligne);
    }
    if (perdues) a.alertes.push(`Sur ${x.photos.length} photos prévues, ${perdues} impossible${perdues > 1 ? 's' : ''} : un obstacle ou une limite occupe la place.`);
  }
  if (x.fixes?.length) {
    // Dans l'ordre du vol, et pas plus loin que prévu : une photo perdue ne doit pas se raccrocher à un passage plus tard.
    let i = 1, sa = 0, sn = 0;
    for (const { photo: v, s: so } of x.fixes) {
      let bon = 2.25, r = -1, ss = 0;
      for (let j = i; j < n && pts[j - 1].s < sn + so - sa + 120; j++) {
        const A = pts[j - 1].p, B = pts[j].p, d: V3 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], l2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2, t = l2 > 0 ? Math.max(0, Math.min(1, ((v.p[0] - A[0]) * d[0] + (v.p[1] - A[1]) * d[1] + (v.p[2] - A[2]) * d[2]) / l2)) : 0;
        const e = (A[0] + d[0] * t - v.p[0]) ** 2 + (A[1] + d[1] * t - v.p[1]) ** 2 + (A[2] + d[2] * t - v.p[2]) ** 2;
        if (e < bon && Math.abs((((pts[j].cap - v.cap) % 360) + 540) % 360 - 180) < 30) { bon = e; r = j; ss = pts[j - 1].s + (pts[j].s - pts[j - 1].s) * t; } else if (r > 0 && j > r + 20) break;
      }
      if (r < 0) { perdues++; continue; }
      i = r; sa = so; sn = ss; photos.push(v); sPhotos.push(ss); lignesPhotos.push(0);
    }
    if (perdues) a.alertes.push(`${perdues} photo${perdues > 1 ? 's' : ''} perdue${perdues > 1 ? 's' : ''} dans le contournement.`);
  }

  let dMin = Infinity, hMax = 0, vMax = 0;
  for (const p of pts) { hMax = Math.max(hMax, p.p[2] - p.sol); vMax = Math.max(vMax, ventA(c.vent.vitesse, p.p[2] - p.sol)); if (p.phase !== 'decollage' && p.phase !== 'atterrissage') dMin = Math.min(dMin, p.degagement); }
  if (dMin === Infinity) dMin = Math.min(...pts.map((p) => p.degagement));
  const dernier = pts[n - 1], garde = f.batterie * (1 - RESERVE), total = vol.energie + (x.dejaWh ?? 0);
  if (dMin < c.marge - 0.05) { const m = Math.floor(dMin * 10) / 10; a.alertes.push(m <= 0.5 ? 'La trajectoire touche un obstacle.' : `La trajectoire passe à ${f1(m)} m d'un obstacle, moins que la marge de ${f1(c.marge)} m.`); }
  if (hMax > c.plafond + 0.5) a.alertes.push(`Plafond dépassé : ${Math.round(hMax)} m au-dessus du sol, pour ${Math.round(c.plafond)} m permis.`);
  if (c.vent.vitesse > 0 && vMax > f.ventMax) a.alertes.push(`Vent trop fort : ${f1(vMax)} m/s à la hauteur de vol, l'appareil tient ${f1(f.ventMax)} m/s.`);
  if (vol.ventContraire) a.alertes.push("Par endroits, l'appareil n'avance presque plus contre le vent.");
  if (total > garde) a.alertes.push(`Batterie insuffisante : ${Math.round(total)} Wh pour ${Math.round(garde)} Wh utilisables (réserve de ${Math.round(RESERVE * 100)} %). Il faut ${Math.ceil(total / garde)} batteries.`);
  if (k.serres && f.famille === 'vtol') a.alertes.push(`${k.serres} virage${k.serres > 1 ? 's' : ''} trop serré${k.serres > 1 ? 's' : ''} pour l'aile : passage lent, sur les rotors.`);

  const { passages, photosIncluses } = simplifier(ch, pts, photos, sPhotos);
  const T: TrajectoireDetaillee = { points: pts, passages, photos, longueur: dernier.s, duree: dernier.t, energie: vol.energie, degagementMin: dMin, hauteurMax: hMax, alertes: [...new Set(a.alertes)], calcul: { noeuds: a.q.explores, ms: 0 } };
  if (photos.length > 1 && !photosIncluses) {
    const tr: { debut: number; fin: number }[] = []; let d = 0, m = 0; const tt: number[] = [];
    for (let i = 0; i < photos.length; i++) {
      const l = tr[tr.length - 1];
      if (i && lignesPhotos[i] === lignesPhotos[i - 1] && l) { const e = sPhotos[i] - sPhotos[i - 1]; d += e; m++; l.fin = sPhotos[i]; tt.push(e / Math.max(0.5, pts[chercher(pts, sPhotos[i])].v)); } else tr.push({ debut: sPhotos[i], fin: sPhotos[i] });
    }
    const distance = Math.round((d / Math.max(1, m)) * 10) / 10, intervalle = Math.round((tt.length ? Math.min(...tt) : 1) * 10) / 10;
    T.declenchement = { distance, intervalle, troncons: tr, consigne: `${photos.length} photos : trop pour des points de passage. Régler l'appareil sur une photo tous les ${f1(distance)} m (au plus vite, une toutes les ${f1(intervalle)} s).` };
  }
  if (a.reprises) {
    const l: { debut: number; fin: number }[] = [];
    for (let i = 0, d = -1; i < n; i++) { const r = vol.reprises[i]; if (r >= 0 && r === d) l[l.length - 1].fin = pts[i].s; else if (r >= 0) l.push({ debut: pts[Math.max(0, i - 1)].s, fin: pts[i].s }); d = r; }
    T.reprises = l;
  }
  T.calcul.ms = performance.now() - t0;
  return T;
}

/** Deux sommets au même endroit n'en font qu'un : un segment nul cacherait un angle. */
function souder(S: Sommet[]): Sommet[] {
  const r: Sommet[] = [];
  for (const s of S) {
    const d = r[r.length - 1];
    if (!d || Math.abs(d.p[0] - s.p[0]) + Math.abs(d.p[1] - s.p[1]) + Math.abs(d.p[2] - s.p[2]) > 0.02) { r.push(s); continue; }
    r[r.length - 1] = { ...s, fige: s.fige || d.fige, pied: d.pied === undefined ? s.pied : s.pied === undefined ? d.pied : Math.max(s.pied, d.pied) };
  }
  return r;
}

/** Raccourcit une suite de `d` mètres au début ou à la fin : de quoi contourner sans virage sec. */
function rogner(s: Sommet[], d: number, fin: boolean): Sommet[] {
  const l = fin ? s.slice().reverse() : s.slice();
  while (l.length > 2) { const e = Math.hypot(l[1].p[0] - l[0].p[0], l[1].p[1] - l[0].p[1]); if (e > d) break; d -= e; l.shift(); }
  const a = l[0].p, b = l[1].p, e = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.min(0.8, d / Math.max(0.1, e));
  l[0] = { ...l[0], p: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k] };
  return fin ? l.reverse() : l;
}

/** Le premier sommet d'une suite doit être un but possible : relevé d'un rien s'il le faut, sinon sauté. */
function asseoir(a: Atelier, s: Sommet[]): Sommet[] {
  const l = s.slice(), m = a.c.marge + 0.2;
  while (l.length > 2 && !a.ch.libre(...l[0].p, m)) {
    const [x, y, z] = l[0].p, h = a.ch.auDessus(x, y, z, m);
    if (h !== null && h - z < 2) l[0] = { ...l[0], p: [x, y, h] }; else l.shift();
  }
  return l;
}

/** Relie des suites de sommets déjà sûres (lignes de relevé, étages, suivi). */
function coudre(a: Atelier, S: Sommet[], p: Puits, suites: Sommet[][], nom: string, jeu = 0): void {
  suites.forEach((u, i) => {
    if (jeu && i) u = rogner(u, jeu, false); if (jeu && i < suites.length - 1) u = rogner(u, jeu, true);
    u = asseoir(a, asseoir(a, u).reverse()).reverse();
    const l = relier(a, i ? bout(S[S.length - 1]) : { x: p.x, y: p.y, z: p.haut, puits: true }, { x: u[0].p[0], y: u[0].p[1], z: u[0].p[2] }, i ? 'mission' : 'transit', nom, i > 0);
    if (!l.atteint) { if (S.length === 1) enchainer(S, l, p, 'transit'); return; }
    enchainer(S, l, p, i ? 'mission' : 'transit');
    S.pop(); // le but de la liaison est le premier sommet de la suite
    S.push(...u);
  });
}

// ---------------------------------------------------------------- les missions

/** Ramène un point dans la carte ; le dit s'il a fallu. */
function borner(a: Atelier, x: number, y: number, nom: string): V2 {
  const b = a.ch.bord + 2, q: V2 = [Math.max(b, Math.min(a.ch.X - b, x)), Math.max(b, Math.min(a.ch.Y - b, y))], e = Math.hypot(q[0] - x, q[1] - y);
  if (e > 1) a.alertes.push(`${nom} hors de la zone chargée : ramené de ${Math.round(e)} m au bord.`);
  return q;
}

function* trajet(a: Atelier, m: Extract<Mission, { type: 'trajet' }>, t0: number): Generator<Avance, TrajectoireDetaillee> {
  const S: Sommet[] = [], { ch } = a, p = decoller(a, S);
  if (!p) return assembler(a, S, t0);
  const nb = m.points.length, etapes: { p: V3; i: number }[] = []; let but: Puits | undefined;
  for (let i = 0; i < nb; i++) {
    const w = m.points[i], fin = i === nb - 1, nom = fin ? "l'arrivée" : `le point ${i + 1}`, l0 = ch.vers([w.x, w.y, w.z ?? 0]), [x, y] = borner(a, l0[0], l0[1], fin ? 'Arrivée' : `Point ${i + 1}`);
    const de: Bout = S.length === 1 ? { x: p.x, y: p.y, z: p.haut, puits: true } : bout(S[S.length - 1]);
    if (S.length === 1 && nb > 1 && i === 0 && Math.hypot(x - p.x, y - p.y) < 2 && w.z === undefined) continue; // le premier point est le départ
    let vers: Cible;
    if (fin && !a.c.retour) {
      const q = puits(a, x, y, 'Arrivée');
      if (!q) { a.alertes.push("Aucun endroit où se poser autour de l'arrivée : retour au départ."); break; }
      but = q; vers = { x: q.x, y: q.y, zbas: q.haut };
    } else {
      const z = w.z === undefined ? null : l0[2];
      if (z !== null && ch.libre(x, y, z, a.mp)) vers = { x, y, z };
      else {
        // Altitude impossible, ou rien de libre dans la colonne : le point libre le plus proche.
        const h = ch.auDessus(x, y, z ?? ch.bas(x, y), a.mp);
        if (h !== null) { vers = z === null ? { x, y } : { x, y, z: h }; if (z !== null) a.alertes.push(`Point ${i + 1} relevé de ${f1(h - z)} m pour garder la marge.`); }
        else {
          let r: V2 | null = null, loin = 0; for (let d = 2; !r && d <= 80; d += 2) for (let q = 0; q < d * 2 && !r; q++) { const t = (Math.PI * q) / d, X = x + d * Math.cos(t), Y = y + d * Math.sin(t); if (ch.auDessus(X, Y, ch.bas(X, Y), a.mp) !== null) { r = [X, Y]; loin = d; } }
          if (!r) { a.alertes.push(`Point ${i + 1} inaccessible : aucun espace permis à moins de 80 m.`); continue; }
          a.alertes.push(`Point ${i + 1} déplacé de ${loin} m : l'endroit choisi est encombré ou interdit.`); vers = { x: r[0], y: r[1] };
        }
      }
    }
    const l = relier(a, de, vers, 'mission', nom);
    // Le point demandé reste un point du vol : le lissage ne règle que sa hauteur, quand elle est libre.
    if (l.atteint && !but) { const u = l.s[l.s.length - 1]; 
      if (a.r.rayonMini) { u.etape = { p: [...u.p], r: a.f.rayonVirage * 0.5, rz: vers.z === undefined ? 200 : 3 }; etapes.push({ p: u.p, i }); } // une aile passe au large du point plutôt que de s'y arrêter
      else { u.tol = 2; if (vers.z === undefined) u.pied = ch.bas(vers.x, vers.y); else u.fige = true; }
    }
    enchainer(S, l, p, 'mission');
    if (!l.atteint) but = undefined;
    yield { part: ((i + 1) / (nb + 1)) * 0.8 };
  }
  if (S.length > 1) finir(a, S, p, but);
  if (a.r.rayonMini) for (const e of etapes) boucler(a, S, S.findIndex((s) => s.etape?.p[0] === e.p[0] && s.etape.p[1] === e.p[1]));
  yield { part: 0.85 };
  const T = assembler(a, S, t0);
  for (const { p: e, i } of etapes) { const d = Math.min(...T.points.map((q) => { const w = ch.vers(q.p); return Math.hypot(w[0] - e[0], w[1] - e[1]); })); if (d > 8) T.alertes.push(`L'aile passe à ${Math.round(d)} m du point ${i + 1} : elle ne vire pas plus court.`); }
  return T;
}

/** Une aile qui repart en arrière après l'étape `i` : une boucle à son rayon, à la hauteur où elle tient, au lieu d'un arrêt. */
function boucler(a: Atelier, S: Sommet[], i: number): void {
  if (i < 1 || i > S.length - 3) return;
  const { ch } = a, w = S[i].p, R = a.r.rayonMini * 1.05, plat = (p: V3, q: V3) => Math.hypot(q[0] - p[0], q[1] - p[1]), rz = S[i].etape!.rz;
  // Un sommet juste avant l'étape ne laisserait pas la place de monter.
  while (i > 1 && plat(S[i - 1].p, w) < 80 && !S[i - 1].fige && !S[i - 1].etape && S[i - 1].pied === undefined && ch.voit(S[i - 2].p, w, a.mp)) S.splice(--i, 1);
  const o = S[i - 1].p, u = Math.atan2(w[1] - o[1], w[0] - o[0]), passe = (p: V3, q: V3) => ch.voit(p, q, a.mp) && Math.abs(q[2] - p[2]) <= plat(p, q) * pente(a) * 1.55; // l'aile ralentit un peu, sans décrocher
  let j0 = i + 1; while (j0 < S.length - 2 && plat(S[j0].p, w) < 3 * R) j0++;
  if (Math.cos(Math.atan2(S[j0].p[1] - w[1], S[j0].p[0] - w[0]) - u) > 0.35) return;
  for (let j = j0; j < Math.min(j0 + 5, S.length - 1); j++) {
    const q = S[j].p, arc = raccord([q[0], q[1]], [w[0], w[1]], u + Math.PI, R).reverse();
    for (let k = 0, h = 0; Math.abs(h) <= Math.min(40, rz); k++, h = (k % 2 ? 5 : -5) * Math.ceil(k / 2)) {
      const l: V3[] = [[w[0], w[1], w[2] + h], ...arc.map(([x, y]) => [x, y, Math.min(w[2] + h, ch.haut(x, y) - 8)] as V3), q];
      if (![o, ...l].every((p, k, t) => !k || passe(t[k - 1], p))) continue;
      const m = { ...attributs(S[i]), etape: undefined, fige: true };
      S.splice(i, j - i, ...l.slice(0, -1).map((p) => ({ ...m, p })));
      return;
    }
  }
}

const pente = (a: Atelier) => (0.75 * Math.min(a.f.monteeMax, a.f.descenteMax)) / a.ch.vitesse;

function* releve(a: Atelier, m: Extract<Mission, { type: 'releve' }>, t0: number, repris = false): Generator<Avance, TrajectoireDetaillee> {
  const { ch, c, f } = a, S: Sommet[] = [], k = f.camera;
  if (!k) { a.alertes.push("Cet appareil n'a pas de caméra : pas de relevé photo."); return assembler(a, S, t0); }
  if (m.zone.length < 3) { a.alertes.push('La zone du relevé a besoin d\'au moins trois points.'); return assembler(a, S, t0); }
  const p = decoller(a, S); if (!p) return assembler(a, S, t0);
  const zone = m.zone.map(([x, y]) => { const q = ch.vers([x, y, 0]); return [q[0], q[1]] as V2; });
  let h = hauteurPour(k, m.resolution);
  if (h > c.plafond - 3) { const v = c.plafond - 3; a.alertes.push(`Une résolution de ${f1(m.resolution)} cm demande ${Math.round(h)} m de hauteur : vol à ${Math.round(v)} m, soit ${f1(resolutionA(k, v))} cm.`); h = v; }
  if (h < Math.max(c.plancher, a.mp + 1)) { const v = Math.max(c.plancher, a.mp + 1); a.alertes.push(`Une résolution de ${f1(m.resolution)} cm demande de voler à ${Math.round(h)} m : hauteur mini ${Math.round(v)} m, soit ${f1(resolutionA(k, v))} cm.`); h = v; }
  const largeur = (h * k.capteurL) / k.focale, haut = (h * k.capteurH) / k.focale, entraxe = largeur * (1 - Math.min(0.95, m.lateral)), espace = haut * (1 - Math.min(0.95, m.avant)), aile = f.famille === 'vtol';
  // Déborder d'une demi-image moins un pas : les bords sont vus autant de fois que le milieu, à une photo près.
  const debord = Math.max(0, haut * 0.5 - espace), rayon = aile ? f.rayonVirage * 1.1 : Math.max(3, (1.15 * ch.vitesse ** 2) / a.r.lateral), tour = aile ? 0 : ch.vitesse * 6;
  // Dans la pente, mieux vaut voler le long des courbes de niveau : ce que chaque angle ferait monter au-delà du confortable.
  const pt: V2[] = [], X0 = Math.min(...zone.map((q) => q[0])), X1 = Math.max(...zone.map((q) => q[0])), Y0 = Math.min(...zone.map((q) => q[1])), Y1 = Math.max(...zone.map((q) => q[1]));
  for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) { const q: V2 = [X0 + ((X1 - X0) * (i + 0.5)) / 12, Y0 + ((Y1 - Y0) * (j + 0.5)) / 12]; if (dansPolygone(zone, ...q)) pt.push(q); }
  const relief = (k: number) => { const u = Math.sin((k * Math.PI) / 180) * 30, v = Math.cos((k * Math.PI) / 180) * 30; let t = 0; for (const [x, y] of pt) t += Math.max(0, Math.abs(ch.sol(x + u, y + v) - ch.sol(x - u, y - v)) / 60 - pente(a) * 0.6); return pt.length ? (3 * t) / pt.length / pente(a) : 0; };
  const angle = m.angle === 'auto' ? meilleurAngle(zone, entraxe, espace, debord, rayon, aile, tour, relief) : m.angle;
  const plans: PlanReleve[] = [];
  for (let q = 0, id = 0; q < (m.croise ? 2 : 1); q++) {
    let pl = lignes(zone, angle + 90 * q, entraxe, espace, debord, rayon, aile, id, ch);
    // Quatre façons de parcourir le plan : on commence par le bout le plus proche de là où l'on est.
    const ici = plans.length ? plans[0].chemin[plans[0].chemin.length - 1] : p, essais = [pl];
    essais.push(lignes(zone, angle + 90 * q + 180, entraxe, espace, debord, rayon, aile, id, ch));
    pl = essais.reduce((x, y) => (ecart2(y.chemin[0], ici) < ecart2(x.chemin[0], ici) ? y : x));
    plans.push(pl); id += pl.lignes;
  }
  const total = plans.reduce((x, q) => x + q.longueur, 0), nbPhotos = plans.reduce((x, q) => x + q.photos.length, 0);
  if (total > 80000 || nbPhotos > 8000) { a.alertes.push(`Zone trop grande pour un seul plan : ${Math.round(total / 1000)} km de lignes et ${nbPhotos} photos. Réduire la zone ou la résolution.`); S.length = 1; return assembler(a, S, t0); }
  yield { part: 0.15 };

  if (aile) { // entrer sur la première ligne et quitter la dernière dans l'axe, au rayon de l'aile
    const l0 = plans[0].chemin, l1 = plans[plans.length - 1].chemin, A = l0[0], Z = l1[l1.length - 1], rad = (k: number) => ((90 - k) * Math.PI) / 180, but = c.retour ? p : null;
    l0.unshift(...raccord([p.x, p.y], [A.x, A.y], rad(A.cap), rayon).map(([x, y]) => ({ x, y, ligne: -1, cap: A.cap, arc: true })));
    if (but) { Z.arc = true; l1.push(...raccord([but.x, but.y], [Z.x, Z.y], rad(Z.cap + 180), rayon).reverse().map(([x, y]) => ({ x, y, ligne: -1, cap: Z.cap, arc: true }))); }
  }
  const tenue = f.vitesseMin * 1.05, vite = aile && espace / 0.7 < tenue, vmax = vite ? tenue : Math.max(1, espace / 0.7);
  if (vite) a.alertes.push(`L'aile ne vole pas à moins de ${f1(tenue)} m/s : il faut une photo toutes les ${f1(espace / tenue)} s. Voler plus haut ou réduire le recouvrement avant si la caméra ne suit pas.`);
  else if (vmax < ch.vitesse - 0.05) a.alertes.push(`Vitesse ramenée à ${f1(vmax)} m/s sur les lignes : la caméra ne prend pas plus d'une photo toutes les 0,7 s.`);
  const plan: PointPlan[] = plans.flatMap((q) => q.chemin.map((e) => ({ x: e.x, y: e.y, phase: 'mission' as const, cap: aile ? null : e.cap, nacelle: -90, ligne: e.ligne, vmax: e.ligne >= 0 ? vmax : Infinity, fige: true, entier: e.arc })));
  // Hors de la carte, on ne sait rien : le plan est ramené au bord.
  const b = ch.bord + 0.5; let rogne = false;
  for (const e of plan) { const x = Math.max(b, Math.min(ch.X - b, e.x)), y = Math.max(b, Math.min(ch.Y - b, e.y)); if (Math.hypot(x - e.x, y - e.y) > 1) rogne = true; e.x = x; e.y = y; }
  if (rogne) a.alertes.push('Le relevé touche le bord de la zone chargée : ses lignes y sont raccourcies.');
  // Une aile ne suit pas chaque bosse : profil plus long. Et si le plafond la force à plonger avec le terrain, elle
  // vole plus bas partout.
  let hv = h, suites: Sommet[][] = [];
  for (let q = 0; q < 6; q++) {
    const bilan = { rabattu: 0 };
    suites = profiler(ch, plan, (x, y) => ch.sol(x, y) + hv, { marge: a.mp, pente: pente(a), lisser: aile ? 110 : Math.max(12, ch.vitesse * 1.5), lisserBase: aile ? 60 : 25, bilan });
    if (!aile || bilan.rabattu < 0.03 || hv * 0.88 < Math.max(c.plancher, a.mp + 5)) break;
    hv *= 0.88;
  }
  if (hv < h * 0.95 && !repris) { // plus bas, l'image est plus petite : le plan est refait à cette hauteur, pour garder les recouvrements
    a.alertes = [`Relief trop fort pour l'aile sous le plafond : vol à ${Math.round(hv)} m au lieu de ${Math.round(h)} m, avec des lignes plus serrées.`];
    return yield* releve(a, { ...m, resolution: resolutionA(k, hv) }, t0, true);
  }
  if (!suites.length) { a.alertes.push('Aucune hauteur permise au-dessus de la zone du relevé.'); return assembler(a, S.slice(0, 1), t0); }
  coudre(a, S, p, suites, 'la suite du relevé', aile ? f.rayonVirage * 1.6 : 5); finir(a, S, p);
  yield { part: 0.6 };
  const photos = plans.flatMap((q) => q.photos).filter((e) => e.x >= b - 1 && e.y >= b - 1 && e.x <= ch.X - b + 1 && e.y <= ch.Y - b + 1);
  const T = assembler(a, S, t0, { photos });
  yield { part: 0.9 };
  // Ce que le relevé donne vraiment : la hauteur vraie change l'emprise, donc le recouvrement.
  const av: number[] = [], la: number[] = [], res: number[] = [], w = plans[0].lignes > 1 ? largeurEntre(plans[0]) : entraxe;
  for (let i = 0; i < T.photos.length; i++) {
    const q = ch.vers(T.photos[i].p), hv = Math.max(1, q[2] - ch.dessus(q[0], q[1])); res.push(resolutionA(k, q[2] - ch.sol(q[0], q[1])));
    la.push(1 - w / ((hv * k.capteurL) / k.focale));
    if (i) { const o = T.photos[i - 1].p, e = Math.hypot(o[0] - T.photos[i].p[0], o[1] - T.photos[i].p[1]); if (e < espace * 1.3) av.push(1 - e / ((hv * k.capteurH) / k.focale)); }
  }
  const stat = (l: number[]) => { if (!l.length) return { moyen: 0, bas: 0 }; const t = l.slice().sort((x, y) => x - y); return { moyen: t.reduce((x, y) => x + y, 0) / t.length, bas: t[Math.floor(t.length * 0.05)] }; };
  const cv = couverture(T.photos, m.zone), la2 = stat(la);
  T.releve = { hauteur: hv, resolution: res.length ? res.reduce((x, y) => x + y, 0) / res.length : 0, angle: ((plans[0].angle % 360) + 360) % 360, lignes: plans.reduce((x, q) => x + q.lignes, 0), entraxe: w, espacement: espace, avant: stat(av), lateral: la2, couverture: cv };
  if (la2.bas < m.lateral - 0.15) T.alertes.push(`Au-dessus des points hauts, le recouvrement latéral tombe à ${Math.max(0, Math.round(la2.bas * 100))} %.`);
  if (cv.trois < 0.97) T.alertes.push(`${Math.round((1 - cv.trois) * 100)} % de la zone est vue par moins de trois photos.`);
  T.calcul.ms = performance.now() - t0;
  return T;
}
function largeurEntre(p: PlanReleve): number {
  const s = Math.sin((p.angle * Math.PI) / 180), c = Math.cos((p.angle * Math.PI) / 180), w = [...new Set(p.photos.map((q) => q.ligne))].map((l) => { const q = p.photos.find((e) => e.ligne === l)!; return q.x * c - q.y * s; }).sort((a, b) => a - b);
  let e = Infinity; for (let i = 1; i < w.length; i++) if (w[i] - w[i - 1] > 0.1) e = Math.min(e, w[i] - w[i - 1]); return e;
}

function* inspection(a: Atelier, m: Extract<Mission, { type: 'inspection' }>, t0: number): Generator<Avance, TrajectoireDetaillee> {
  const { ch, c, f } = a, S: Sommet[] = [], g = ch.m.grille, p = decoller(a, S); if (!p) return assembler(a, S, t0);
  const bat = { id: m.batiment.id, polygones: m.batiment.polygones.map((q) => ({ anneau: q.anneau.map(([x, y]) => [x - g.x0, y - g.y0] as V2), sol: q.sol - g.z0, toit: q.toit - g.z0 })) };
  // La grille met la façade jusqu'à un demi-voxel plus près : le recul en tient compte.
  const mini = a.mp + g.pas * 0.6, recul = Math.max(m.recul, mini);
  if (recul > m.recul + 0.05) a.alertes.push(`Recul porté à ${f1(recul)} m : la marge de sécurité ne permet pas ${f1(m.recul)} m.`);
  const tour = contours(bat, recul)[0];
  if (!tour) { a.alertes.push('Le contour de ce bâtiment est vide ou trop petit.'); return assembler(a, S, t0); }
  const n = tour.length, sol = Math.min(...bat.polygones.map((q) => q.sol)), toit = Math.max(...bat.polygones.map((q) => q.toit));
  // Étages : du plus bas possible jusqu'au haut des murs, puis un tour au-dessus, caméra plongeante.
  const etages: { z: number; nacelle: number }[] = [], premier = sol + Math.max(c.plancher, a.mp + 0.5, Math.min(m.pasVertical / 2, (toit - sol) / 2)), pasV = Math.max(1, m.pasVertical);
  for (let z = premier; z < toit - 0.3 * pasV; z += pasV) etages.push({ z, nacelle: 0 });
  etages.push({ z: Math.max(premier, toit + Math.min(8, recul * 0.5)), nacelle: -35 });
  const ecarts: number[] = []; for (let r = mini; r < recul - 0.5; r += 1) ecarts.push(r - recul); ecarts.push(0); for (let r = 1; r <= Math.max(6, recul * 0.6); r++) ecarts.push(r);
  const suites: Sommet[][] = [], photos: NonNullable<Extra['photos']> = []; let vus = 0, ligne = 0, depart = -1;
  const espace = f.camera ? Math.max(1.5, ((recul * f.camera.capteurL) / f.camera.focale) * 0.3) : Infinity;
  const ou = (q: PointContour, e: number, z: number): V3 => { const x = q.x + q.nx * e, y = q.y + q.ny * e; return [x, y, Math.max(z, ch.bas(x, y) + 0.2)]; };
  const E = ecarts.length;
  for (const et of etages) {
    // Pour chaque point du tour, l'écart au recul voulu qui reste libre, en changeant le moins possible d'un point à l'autre.
    const ok: boolean[][] = tour.map((q) => ecarts.map((e) => { const [x, y, z] = ou(q, e, et.z); return z < et.z + pasV * 0.7 && ch.libre(x, y, z, a.mp - 0.2) && distancePlan(bat, x, y) >= Math.min(mini, recul + e) - 0.3; }));
    const trous = ok.map((l) => !l.some(Boolean));
    if (depart < 0) { let b = Infinity; tour.forEach((q, i) => { const d = Math.hypot(q.x - p.x, q.y - p.y); if (!trous[i] && d < b) { b = d; depart = i; } }); if (depart < 0) depart = 0; }
    // Commencer juste après un trou, s'il y en a : l'arc est d'un seul tenant.
    const plein = !trous.some(Boolean); let d0 = depart; if (!plein) { for (let q = 0; q < n; q++) if (trous[(depart + q) % n]) { d0 = (depart + q) % n; break; } }
    const N = plein ? n + 1 : n, cout = new Float64Array(N * E).fill(Infinity), de = new Int16Array(N * E).fill(-1);
    for (let i = 0; i < N; i++) for (let e = 0; e < E; e++) {
      if (!ok[(d0 + i) % n][e]) continue;
      const base = Math.abs(ecarts[e]); let b = i && !trous[(d0 + i - 1) % n] ? Infinity : 0, k = -1;
      if (b) for (let v = 0; v < E; v++) { const x = cout[(i - 1) * E + v] + Math.abs(ecarts[v] - ecarts[e]) * 3; if (Math.abs(ecarts[v] - ecarts[e]) <= 3 && x < b) { b = x; k = v; } }
      if (b === Infinity) b = 1e4; // pas de raccord en pente douce : l'arc sera coupé ici
      cout[i * E + e] = b + base; de[i * E + e] = k;
    }
    let arc: Sommet[] = []; const arcs: Sommet[][] = [];
    for (let i = N - 1, e = -1; i >= 0; i--) {
      const q = tour[(d0 + i) % n];
      if (trous[(d0 + i) % n]) { if (arc.length > 1) arcs.push(arc.reverse()); arc = []; e = -1; continue; }
      if (e < 0) { let b = Infinity; for (let v = 0; v < E; v++) if (cout[i * E + v] < b) { b = cout[i * E + v]; e = v; } }
      const cap = ((Math.atan2(-q.nx, -q.ny) * 180) / Math.PI + 360) % 360;
      arc.push({ p: ou(q, ecarts[e], et.z), phase: 'mission', cap, nacelle: et.nacelle, ligne: 0, vmax: f.camera ? espace / 0.7 : 4, fige: true });
      e = de[i * E + e]; if (e < 0 && i > 0) { if (arc.length > 1) arcs.push(arc.reverse()); arc = []; }
    }
    if (arc.length > 1) arcs.push(arc.reverse());
    arcs.reverse();
    for (const l of arcs) {
      // Couper là où la ligne droite entre deux points frôle quelque chose.
      let u: Sommet[] = [];
      const clore = () => {
        if (u.length > 5) { // moins de dix mètres : le détour coûterait plus que la photo
          const id = ligne++; let s = 0, but = 0;
          for (let i = 0; i < u.length; i++) { u[i].ligne = id; if (i) s += Math.hypot(u[i].p[0] - u[i - 1].p[0], u[i].p[1] - u[i - 1].p[1]); if (s >= but && Number.isFinite(espace)) { photos.push({ x: u[i].p[0], y: u[i].p[1], z: u[i].p[2], ligne: id }); but = s + espace - 1; } }
          vus += u.length; suites.push(alleger(ch, u, a.mp - 0.35));
        }
        u = [];
      };
      for (const s of l) { if (u.length && !ch.voit(u[u.length - 1].p, s.p, a.mp - 0.35)) clore(); u.push(s); }
      clore();
    }
  }
  yield { part: 0.3 };
  const part = Math.min(1, vus / (etages.length * n));
  if (!suites.length) { a.alertes.push('Aucun tour possible autour de ce bâtiment avec cette marge : trop encastré.'); return assembler(a, S.slice(0, 1), t0); }
  if (part < 0.97) a.alertes.push(`${Math.round((1 - part) * 100)} % du tour est inaccessible : voisins, arbres ou sol trop près.`);
  coudre(a, S, p, suites, 'la suite du tour'); finir(a, S, p);
  yield { part: 0.6 };
  const T = assembler(a, S, t0, { photos, recul });
  T.facades = part;
  return T;
}

/** Retire les sommets d'un arc qui ne servent à rien : la ligne reste à moins de 0,25 m et garde la marge. */
function alleger(ch: Champ, s: Sommet[], marge: number): Sommet[] {
  const g = new Uint8Array(s.length); g[0] = g[s.length - 1] = 1; const pile: [number, number][] = [[0, s.length - 1]];
  while (pile.length) {
    const [a, b] = pile.pop()!; if (b - a < 2) continue;
    const A = s[a].p, B = s[b].p, d: V3 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], l2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2; let pire = -1, k = (a + b) >> 1;
    for (let i = a + 1; i < b; i++) { const q = s[i].p, t = l2 ? Math.max(0, Math.min(1, ((q[0] - A[0]) * d[0] + (q[1] - A[1]) * d[1] + (q[2] - A[2]) * d[2]) / l2)) : 0, e = (q[0] - A[0] - d[0] * t) ** 2 + (q[1] - A[1] - d[1] * t) ** 2 + (q[2] - A[2] - d[2] * t) ** 2; if (e > pire) { pire = e; k = i; } }
    if (pire > 0.0625 || !ch.voit(A, B, marge)) { g[k] = 1; pile.push([a, k], [k, b]); }
  }
  return s.filter((_, i) => g[i]);
}

function* suivi(a: Atelier, m: Extract<Mission, { type: 'suivi' }>, t0: number): Generator<Avance, TrajectoireDetaillee> {
  const { ch } = a, S: Sommet[] = [], p = decoller(a, S); if (!p) return assembler(a, S, t0);
  // La ligne simplifiée (une trace GPS tremble), puis décalée : positif à droite du sens de marche.
  let l = m.ligne.map(([x, y]) => { const q = ch.vers([x, y, 0]); return [q[0], q[1]] as V2; }).filter((q, i, t) => !i || Math.hypot(q[0] - t[i - 1][0], q[1] - t[i - 1][1]) > 0.5);
  if (l.length < 2) { a.alertes.push('La ligne à suivre a besoin de deux points.'); return assembler(a, S, t0); }
  l = simplifierPlan(l, 1);
  const n = l.length, dir = (i: number): V2 => { const d: V2 = [l[i + 1][0] - l[i][0], l[i + 1][1] - l[i][1]], k = Math.hypot(...d) || 1; return [d[0] / k, d[1] / k]; };
  const haut = m.hauteur, nacelle = Math.abs(m.decalage) < 1 ? -90 : -Math.max(15, (Math.atan2(haut, Math.abs(m.decalage)) * 180) / Math.PI), plan: PointPlan[] = [];
  for (let i = 0; i < n; i++) {
    const u = dir(Math.max(0, i - 1)), v = dir(Math.min(n - 2, i)), k = 1 + u[0] * v[0] + u[1] * v[1], q = m.decalage / Math.max(0.5, k), x = l[i][0] + (u[1] + v[1]) * q, y = l[i][1] - (u[0] + v[0]) * q;
    // Décalé, l'appareil regarde la ligne ; au-dessus, il regarde devant et la caméra pointe en bas.
    const cap = Math.abs(m.decalage) < 1 ? null : (Math.atan2(l[i][0] - x, l[i][1] - y) * 180) / Math.PI;
    plan.push({ x, y, phase: 'mission', cap, nacelle, ligne: 0, vmax: Infinity, fige: true });
  }
  const b = ch.bord + 0.5; let rogne = 0; for (const e of plan) { const x = Math.max(b, Math.min(ch.X - b, e.x)), y = Math.max(b, Math.min(ch.Y - b, e.y)); rogne = Math.max(rogne, Math.hypot(x - e.x, y - e.y)); e.x = x; e.y = y; }
  if (rogne > 1) a.alertes.push('La ligne sort de la zone chargée : elle est suivie au bord.');
  // « Au-dessus du dessus de tout » : sous l'appareil et sous la ligne suivie.
  const base = (x: number, y: number) => {
    let z = ch.dessus(x, y, 1.5);
    if (Math.abs(m.decalage) >= 1) { let d = Infinity, qx = x, qy = y; for (let i = 1; i < n; i++) { const A = l[i - 1], B = l[i], dx = B[0] - A[0], dy = B[1] - A[1], t = Math.max(0, Math.min(1, ((x - A[0]) * dx + (y - A[1]) * dy) / (dx * dx + dy * dy || 1))), e = (A[0] + dx * t - x) ** 2 + (A[1] + dy * t - y) ** 2; if (e < d) { d = e; qx = A[0] + dx * t; qy = A[1] + dy * t; } } z = Math.max(z, ch.dessus(qx, qy, 1.5)); }
    return Math.min(ch.haut(x, y), z + haut);
  };
  const suites = profiler(ch, a.r.rayonMini ? arquer(plan, a.r.rayonMini * 1.05) : plan, base, { marge: a.mp, pente: pente(a), lisser: a.r.rayonMini ? 110 : Math.max(15, ch.vitesse * 2), lisserBase: 0 });
  if (!suites.length) { a.alertes.push('Aucune hauteur permise le long de cette ligne.'); return assembler(a, S.slice(0, 1), t0); }
  if (suites.length > 1) a.alertes.push(`La ligne est contournée à ${suites.length - 1} endroit${suites.length > 2 ? 's' : ''} : rien ne passe au-dessus sous le plafond.`);
  coudre(a, S, p, suites, 'la suite de la ligne', a.r.rayonMini || 5); finir(a, S, p);
  yield { part: 0.6 };
  return assembler(a, S, t0);
}
function simplifierPlan(l: V2[], tol: number): V2[] {
  const g = new Uint8Array(l.length); g[0] = g[l.length - 1] = 1; const pile: [number, number][] = [[0, l.length - 1]];
  while (pile.length) {
    const [a, b] = pile.pop()!, dx = l[b][0] - l[a][0], dy = l[b][1] - l[a][1], l2 = dx * dx + dy * dy; let pire = tol * tol, k = -1;
    for (let i = a + 1; i < b; i++) { const t = l2 ? Math.max(0, Math.min(1, ((l[i][0] - l[a][0]) * dx + (l[i][1] - l[a][1]) * dy) / l2)) : 0, e = (l[i][0] - l[a][0] - dx * t) ** 2 + (l[i][1] - l[a][1] - dy * t) ** 2; if (e > pire) { pire = e; k = i; } }
    if (k > 0) { g[k] = 1; pile.push([a, k], [k, b]); }
  }
  return l.filter((_, i) => g[i]);
}

// ---------------------------------------------------------------- réparer, rejoindre

/**
 * Remplace les tronçons trop proches d'un obstacle ; le reste n'est pas touché. `mini` : abscisse avant laquelle
 * rien ne bouge (l'élan en cours). `elan` : de combien s'y prendre à l'avance. `tete` : garder le premier point,
 * même mauvais (on y est) ; sinon la trace commence au point libre le plus proche. `vol` : vitesse en cours, pour essayer
 * d'abord une esquive lisse ; null si la toute première ne passe pas et que `tete` est faux.
 */
function reparer(a: Atelier, S: Sommet[], mini: number, elan: number, vite: boolean, tete = true, vol = 0): Sommet[] | null {
  const { ch } = a, marge = a.c.marge, sur = marge + 0.4;
  const cum = [0]; for (let i = 1; i < S.length; i++) cum.push(cum[i - 1] + Math.hypot(S[i].p[0] - S[i - 1].p[0], S[i].p[1] - S[i - 1].p[1], S[i].p[2] - S[i - 1].p[2]));
  const fin = cum[cum.length - 1];
  const e: { s: number; i: number; p: V3; mal: boolean; bon: boolean; hors: boolean }[] = [];
  for (let i = 0; i < S.length - 1; i++) {
    const A = S[i].p, B = S[i + 1].p, L = cum[i + 1] - cum[i], m = Math.max(1, Math.ceil(L));
    for (let q = i ? 1 : 0; q <= m; q++) { const t = q / m, p: V3 = [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t], d = ch.d(...p), ok = ch.permis(...p), hors = !!S[i].hors; e.push({ s: cum[i] + L * t, i, p, mal: !hors && (d < marge || !ok), bon: d >= sur && ok && !hors, hors }); }
  }
  // Les zones à refaire, regroupées si elles se touchent presque.
  const z: [number, number][] = [];
  for (let i = 0; i < e.length; i++) if (e[i].mal && e[i].s >= mini - 1e-6) { const d = z[z.length - 1]; if (d && e[i].s - e[d[1]].s < 2 * elan) d[1] = i; else z.push([i, i]); }
  if (!z.length) return S;
  const r: Sommet[] = []; let pris = 0; // index du prochain sommet d'origine à recopier
  let garde = 0;
  for (let q = 0; q < z.length; q++) {
    if (vol) {
      const g0 = garde ? e[garde].s : mini, s1 = q + 1 < z.length ? e[z[q + 1][0]].s - 2 : (e.find((x) => x.hors && x.s > e[z[q][1]].s)?.s ?? fin), V0 = garde ? Math.min(ch.vitesse, vol) : vol;
      let b = null; for (const k of a.r.rayonMini && (garde || !tete) ? [0.15, -0.3 * marge, -0.5 * marge] : [0.15]) if (!b) b = esquiver(ch, a.f, a.r, S.map((x) => x.p), cum, g0, e[z[q][0]].s, e[z[q][1]].s, s1, V0, marge + k);
      if (b) {
        while (pris < S.length && cum[pris] < b.debut - 0.5) r.push(S[pris++]);
        const m = attributs(S[Math.max(0, pris - 1)]), id = a.reprises++;
        for (const p of b.points) r.push({ ...m, p, ligne: -1, reprise: id, lisse: true, hors: false, pied: undefined });
        r[r.length - 1].reprise = undefined;
        while (pris < S.length && cum[pris] <= b.fin + 0.5) pris++;
        while (garde < e.length - 1 && e[garde].s < b.fin) garde++;
        continue;
      }
      if (!garde && !tete) return null;
    }
    let [u, v] = z[q]; const su = e[u].s, sv = e[v].s;
    while (u > garde && e[u - 1].s >= mini - 1e-6 && (su - e[u].s < elan || !e[u].bon) && !e[u - 1].hors) u--;
    while (v < e.length - 1 && (e[v].s - sv < elan || !e[v].bon) && !e[v + 1].hors) v++;
    // Un tronçon qui déborde sur le suivant l'absorbe.
    while (q + 1 < z.length && e[v].s + elan >= e[z[q + 1][0]].s) { q++; v = z[q][1]; const s2 = e[v].s; while (v < e.length - 1 && (e[v].s - s2 < elan || !e[v].bon) && !e[v + 1].hors) v++; }
    while (pris < S.length && cum[pris] <= e[u].s + 1e-6) r.push(S[pris++]);
    const A = e[u].p, att = S[e[u].i];
    if (!r.length || Math.hypot(r[r.length - 1].p[0] - A[0], r[r.length - 1].p[1] - A[1], r[r.length - 1].p[2] - A[2]) > 0.05) r.push({ ...attributs(att), p: A });
    r[r.length - 1] = { ...r[r.length - 1], lisse: false };
    let de = r[r.length - 1];
    if (!ch.libre(...A, a.mp)) { const h = echapper(ch, A, a.mp); if (h && !tete && r.length === 1) r.pop(); if (h) { Object.assign(de, { hors: true, ligne: -1 }); de = { ...LIBRE, p: h, phase: att.phase, fige: true }; r.push(de); } }
    const B = e[v].p, dehors = !ch.libre(...B, a.mp) ? echapper(ch, B, a.mp) : null, but = dehors ?? B;
    const n0 = a.alertes.length, aller = (v: boolean) => relier(a, bout(de), { x: but[0], y: but[1], z: but[2] }, att.phase === 'decollage' ? 'mission' : att.phase, 'la reprise de la trace', v);
    let l = aller(vite);
    if (vite && !l.atteint) { a.alertes.length = n0; l = aller(false); } // plutôt un temps de calcul que rester bloqué
    const reprise = a.reprises++;
    Object.assign(de, { ligne: -1, cap: null, vmax: Infinity, nacelle: -15, reprise });
    for (const x of l.s) x.reprise = reprise;
    r.push(...l.s);
    if (!l.atteint) return r; // on s'arrête au plus près, l'alerte est posée
    if (dehors && e[v].s >= fin - 1e-6) return r; // la trace finit trop près : on s'arrête juste avant
    if (dehors) Object.assign(r[r.length - 1], { hors: true });
    while (pris < S.length && cum[pris] <= e[v].s + 1e-6) pris++;
    if (dehors) r.push({ ...attributs(S[e[v].i]), p: B, fige: true }); else Object.assign(r[r.length - 1], attributs(S[Math.min(S.length - 1, e[v].i)]), { fige: true });
    r[r.length - 1].reprise = undefined; r[r.length - 1].lisse = false; if (pris < S.length) S[pris] = { ...S[pris], lisse: false };
    garde = v;
    if (e[v].s >= fin - 1e-6) pris = S.length;
  }
  while (pris < S.length) r.push(S[pris++]);
  return r;
}

/** Le point libre le plus proche, atteint en ligne droite sans se rapprocher davantage. */
function echapper(ch: Champ, p: V3, marge: number): V3 | null {
  const d0 = ch.d(...p); let bon: V3 | null = null, mieux = -Infinity;
  for (let r = 1; r <= 45 && !bon; r += r < 10 ? 1 : 3) for (let i = 0; i < 90; i++) {
    const z = 1 - (2 * (i + 0.5)) / 90, h = Math.sqrt(1 - z * z), t = i * 2.399963, u: V3 = [h * Math.cos(t), h * Math.sin(t), z], q: V3 = [p[0] + u[0] * r, p[1] + u[1] * r, p[2] + u[2] * r];
    if (!ch.libre(...q, marge)) continue;
    let ok = true; for (let s = 0.5; s < r && ok; s += 0.5) if (ch.d(p[0] + u[0] * s, p[1] + u[1] * s, p[2] + u[2] * s) < Math.min(d0, marge) - 0.6) ok = false;
    const n = ch.d(...q) + u[2]; if (ok && n > mieux) { mieux = n; bon = q; }
  }
  return bon;
}

function* importee(a: Atelier, m: Extract<Mission, { type: 'importee' }>, t0: number): Generator<Avance, TrajectoireDetaillee> {
  const { ch, c, f } = a, tr = m.points.map((p) => ch.vers(p)).filter((p, i, t) => !i || Math.hypot(p[0] - t[i - 1][0], p[1] - t[i - 1][1], p[2] - t[i - 1][2]) > 0.05), S: Sommet[] = [];
  if (tr.length < 2) { a.alertes.push('La trace importée a besoin de deux points.'); return assembler(a, S, t0); }
  const loin = tr.filter((p) => p[0] < 0 || p[1] < 0 || p[0] > ch.X || p[1] > ch.Y).length;
  if (loin === tr.length) { a.alertes.push('La trace importée est hors de la zone chargée.'); return assembler(a, S, t0); }
  if (loin) a.alertes.push(`${loin} points de la trace sont hors de la zone chargée : leurs obstacles sont inconnus.`);
  const h = (p: V3) => p[2] - ch.sol(p[0], p[1]), A = tr[0], Z = tr[tr.length - 1], pose0 = h(A) < 3, pose1 = h(Z) < 3;
  let p: Puits | null = null, corps: Sommet[] = tr.map((q) => ({ ...LIBRE, p: q, phase: 'mission' as const, fige: true, tol: 0.5 }));
  // Une trace qui part ou finit au sol : la marge n'y est pas exigée tant qu'elle n'est pas en l'air.
  const enAir = (q: V3) => ch.d(...q) >= Math.min(c.marge, h(q) - 1.5 * ch.m.grille.pasZ) && h(q) >= c.marge + 1.5 * ch.m.grille.pasZ;
  const couperA = (l: Sommet[], phase: 'decollage' | 'atterrissage') => { // l commence au sol ; insère le sommet où la marge est tenue
    for (let i = 0; i < l.length - 1; i++) {
      const u = l[i].p, v = l[i + 1].p, L = Math.hypot(v[0] - u[0], v[1] - u[1], v[2] - u[2]), n = Math.max(1, Math.ceil(L * 2));
      for (let q = 0; q <= n; q++) { const t = q / n, w: V3 = [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t, u[2] + (v[2] - u[2]) * t]; if (!enAir(w)) continue; if (t > 0.01 && t < 0.99) { l.splice(i + 1, 0, { ...l[i], p: w }); i++; } else if (t >= 0.99) i++; for (let e = 0; e < i; e++) Object.assign(l[e], { hors: true, phase }); return i; }
      if (h(v) > 60) break;
    }
    return 0;
  };
  if (pose0) couperA(corps, 'decollage');
  if (pose1) { const e = corps.slice().reverse().map((s) => ({ ...s })), k = couperA(e, 'atterrissage'); corps = e.reverse(); for (let i = corps.length - 1 - k; i < corps.length; i++) if (i >= 0) Object.assign(corps[i], { phase: 'atterrissage', hors: i < corps.length - 1 && k > 0 }); if (corps.length - 2 - k >= 0) corps[corps.length - 2 - k].hors = corps[corps.length - 2 - k].phase === 'decollage'; }
  yield { part: 0.2 };
  if (m.reparer) {
    // Seule la distance aux obstacles (et les zones, et la carte) fait refaire un tronçon : pas le plafond ni le plancher.
    const hm = Math.max(c.plafond, ...tr.map(h)) + 2;
    ch.preparer({ ...c, plafond: hm, plancher: Math.min(c.plancher, c.marge) }, f);
    corps = reparer(a, corps, 0, Math.max(8, Math.min(25, ch.vitesse * 1.5)), false, false) ?? corps;
    if (a.reprises) a.alertes.push(`${a.reprises} tronçon${a.reprises > 1 ? 's' : ''} recalculé${a.reprises > 1 ? 's' : ''} : trop près d'un obstacle ou en zone interdite.`);
  } else if (c.zones && tr.some((q) => { const g = ch.m.grille, z = c.zones![Math.min(g.ny - 1, Math.max(0, Math.floor(q[1] / g.pas))) * g.nx + Math.min(g.nx - 1, Math.max(0, Math.floor(q[0] / g.pas)))]; return z > 0 && h(q) > z; })) a.alertes.push('La trace traverse une zone interdite ou limitée en hauteur.');
  yield { part: 0.5 };
  if (pose0) S.push(...corps);
  else {
    p = decoller(a, S); if (!p) return assembler(a, S, t0);
    // Un début trop près d'un obstacle se rejoint depuis le point libre le plus proche.
    const D = corps[0], h0 = ch.libre(...D.p, a.mp) ? null : echapper(ch, D.p, a.mp), B = h0 ?? D.p, l = relier(a, { x: p.x, y: p.y, z: p.haut, puits: true }, { x: B[0], y: B[1], z: B[2] }, 'transit', 'le début de la trace');
    enchainer(S, l, p, 'transit');
    if (l.atteint && h0) { S[S.length - 1].hors = true; S.push(...corps); }
    else if (l.atteint) { S.pop(); S.push(...corps); } else if (!m.reparer) S.push({ ...D, hors: true }, ...corps.slice(1));
  }
  if (!pose1) {
    if (pose0 && c.retour) { // la trace part du sol : c'est là que l'on revient
      const e = a.alertes.length; p = puits(a, S[0].p[0], S[0].p[1], 'Retour'); if (!p) a.alertes.length = e;
    }
    finir(a, S, p);
  }
  return assembler(a, S, t0);
}

/** Le calcul complet, par étapes : entre deux `yield`, le fil peut répondre à autre chose ou abandonner. */
export function* planifier(ch: Champ, q: Chercheur, m: Mission, c: Contraintes, f: FicheDrone): Generator<Avance, TrajectoireDetaillee> {
  const t0 = performance.now(), a = atelier(ch, q, c, f);
  yield { part: 0.02 };
  switch (m.type) {
    case 'trajet': return yield* trajet(a, m, t0);
    case 'releve': return yield* releve(a, m, t0);
    case 'inspection': return yield* inspection(a, m, t0);
    case 'suivi': return yield* suivi(a, m, t0);
    case 'importee': return yield* importee(a, m, t0);
  }
}

/** Le même calcul d'une traite (tests, ou page sans fil). */
export function planifierDunTrait(ch: Champ, q: Chercheur, m: Mission, c: Contraintes, f: FicheDrone): TrajectoireDetaillee {
  const g = planifier(ch, q, m, c, f); for (;;) { const r = g.next(); if (r.done) return r.value; }
}

/**
 * En vol : de (p, v) vers la suite de `reste` après `s`, en contournant ce que la grille connaît maintenant. t, s
 * et wh repartent de zéro au point `p` ; l'alerte de batterie compte aussi ce qui a déjà été consommé.
 */
export function rejoindre(ch: Champ, q: Chercheur, p: V3, v: V3, reste: Trajectoire, s: number, c: Contraintes, f: FicheDrone): TrajectoireDetaillee {
  const t0 = performance.now(), a = atelier(ch, q, c, f), P = ch.vers(p), V = Math.hypot(...v), pts = reste.points, S: Sommet[] = [];
  const att = (e: PointVol): Omit<Sommet, 'p'> => ({ phase: e.phase, cap: e.phase === 'mission' ? e.cap : null, nacelle: e.nacelle, ligne: e.phase === 'mission' ? 0 : -1, vmax: Infinity, fige: true, hors: e.phase === 'decollage' || e.phase === 'atterrissage', tol: 0.6, lisse: true });
  const i0 = chercher(pts, s), deja = pts[i0].wh;
  const sol = pts.findIndex((e, i) => i >= i0 && e.phase === 'atterrissage'), i1 = Math.min(pts.length - 1, i0 + 1), D = pts[i0].p, E = pts[i1].p, dl = Math.hypot(E[0] - D[0], E[1] - D[1], E[2] - D[2]) || 1;
  const fixes = suitePhotos(reste, s), fin = pts[pts.length - 1].p, place = sol < 0 || libreEnBas(ch, ch.vers(fin), a.f.envergure);
  // Sur la route et dans son sens : on la garde telle quelle, et l'esquive n'y ajoute qu'une bosse.
  const sens = V < 0.5 ? 1 : ((E[0] - D[0]) * v[0] + (E[1] - D[1]) * v[1] + (E[2] - D[2]) * v[2]) / dl / V;
  if (sens > 0.94 && Math.hypot(D[0] - p[0], D[1] - p[1], D[2] - p[2]) < 8 && place && pts[i0].phase !== 'atterrissage') {
    const t = Math.max(0, Math.min(1, (s - pts[i0].s) / Math.max(1e-6, pts[i1].s - pts[i0].s))), e0: V3 = [p[0] - D[0] - (E[0] - D[0]) * t, p[1] - D[1] - (E[1] - D[1]) * t, p[2] - D[2] - (E[2] - D[2]) * t],
      e1: V3 = V < 0.5 ? [0, 0, 0] : [v[0] / V - (E[0] - D[0]) / dl, v[1] / V - (E[1] - D[1]) / dl, v[2] / V - (E[2] - D[2]) / dl], L = Math.max(25, V * 3, V * Math.sqrt((5.8 * (Math.hypot(...e0) + Math.hypot(...e1) * V)) / (0.6 * a.r.lateral)));
    const R0: Sommet[] = [{ ...att(pts[i0]), p: P, lisse: false }];
    for (let i = i1; i < pts.length; i++) {
      const ds = pts[i].s - s; if (ds < 0.8 && i < pts.length - 1) continue;
      const w = ds < L && !att(pts[i]).hors ? 1 - douce(ds / L) : 0, q = ch.vers(pts[i].p); // l'écart de place et de direction se résorbe en douceur
      R0.push({ ...att(pts[i]), p: [q[0] + (e0[0] + e1[0] * ds) * w, q[1] + (e0[1] + e1[1] * ds) * w, q[2] + (e0[2] + e1[2] * ds) * w] });
    }
    const R = R0.length > 1 ? reparer(a, R0, 0, Math.max(8, Math.min(30, V * 1.5)), true, false, Math.max(1, V)) : null;
    if (R) return assembler(a, R, t0, { v0: V, dejaWh: deja, fixes });
    a.reprises = 0; a.alertes.length = 0;
  }
  // Garder l'élan : le début file droit sur la distance de freinage, tant que la voie est libre.
  const frein = (V * V) / (2 * a.r.freinage) + 0.5, dur = (V * V) / (1.8 * ch.accel) + 0.3; let elan = 0, urgence = false;
  if (V > 0.5) {
    const u: V3 = [v[0] / V, v[1] / V, v[2] / V], d = (s: number) => ch.d(P[0] + u[0] * s, P[1] + u[1] * s, P[2] + u[2] * s), d0 = Math.min(ch.d(...P), c.marge) - 0.05;
    while (elan < frein && d(elan + 0.5) >= Math.max(0.75, d0)) elan += 0.5;
    // Trop court pour s'arrêter en douceur : freiner à fond, quitte à entamer la marge. Un virage sec serait un mensonge.
    if (elan < Math.min(frein, dur)) { urgence = true; const m = Math.min(1, d(0) * 0.6); while (elan < dur && d(elan + 0.5) > m) elan += 0.5; }
    elan = Math.min(elan, frein);
  }
  // Sur la trajectoire et dans son sens, l'élan se confond avec elle : on la garde telle quelle.
  const surLigne = Math.hypot(pts[i0].p[0] - p[0], pts[i0].p[1] - p[1], pts[i0].p[2] - p[2]) < 3.2 && (() => { const n = pts[Math.min(pts.length - 1, i0 + 1)].p, d = Math.hypot(n[0] - pts[i0].p[0], n[1] - pts[i0].p[1], n[2] - pts[i0].p[2]) || 1; return V < 0.5 || ((n[0] - pts[i0].p[0]) * v[0] + (n[1] - pts[i0].p[1]) * v[1] + (n[2] - pts[i0].p[2]) * v[2]) / d / V > 0.985; })();
  const dep = att(pts[i0]); if (dep.phase === 'decollage' || dep.phase === 'atterrissage') { dep.phase = 'mission'; }
  dep.lisse = false;
  S.push({ ...dep, p: P, hors: urgence || ch.d(...P) < c.marge });
  if (elan > 0.6) { S.push({ ...dep, p: [P[0] + (v[0] / V) * elan, P[1] + (v[1] / V) * elan, P[2] + (v[2] / V) * elan], hors: false }); }
  if (urgence) a.alertes.push("Freinage d'urgence : l'obstacle est plus près que la distance d'arrêt.");
  let j = chercher(pts, s + elan + (surLigne ? 1 : Math.max(4, V * 1.5))) + 1;
  // Reprendre là où la suite est de nouveau libre (l'atterrissage reste à la verticale de son point).
  const dernier = sol < 0 ? pts.length - 1 : sol;
  j = Math.min(j, dernier);
  for (let i = j; i < pts.length; i++) S.push({ ...att(pts[i]), p: ch.vers(pts[i].p) });
  // Le raccord entre l'élan et la suite est un vrai angle.
  const r0 = S.find((e) => e.lisse); if (r0) r0.lisse = false;
  if (S.length < 2) S.push({ ...att(pts[pts.length - 1]), p: ch.vers(pts[pts.length - 1].p) });
  // L'aire d'atterrissage a pu se remplir : on se pose à côté.
  if (sol >= 0) {
    const b = ch.vers(pts[pts.length - 1].p), n0 = a.alertes.length, r = puits(a, b[0], b[1], 'Atterrissage');
    if (r && Math.hypot(r.x - b[0], r.y - b[1]) > 1) { while (S.length > 2 && S[S.length - 1].hors) S.pop(); const g = S[S.length - 1]; g.hors = false; if (!ch.libre(...g.p, a.mp)) { const h = echapper(ch, g.p, a.mp); if (h) g.p = h; } a.c = { ...c, retour: false }; const R = reparer(a, S, elan, 12, true) ?? S; finirA(a, R, r); return assembler(a, R, t0, { v0: V, dejaWh: deja, fixes }); }
    a.alertes.length = n0;
  }
  const R = reparer(a, S, elan > 0.6 ? elan : 0, a.r.rayonMini ? 2 * a.r.rayonMini : Math.max(8, Math.min(30, V * 1.5)), true, true, ch.vitesse) ?? S;
  return assembler(a, R, t0, { v0: V, dejaWh: deja, fixes });
}
/** La descente verticale au point `p` (posé au sol) est-elle encore dégagée ? */
function libreEnBas(ch: Champ, p: V3, envergure: number): boolean {
  const s = ch.sol(p[0], p[1]), z1 = 1.5 * ch.m.grille.pasZ;
  for (let h = z1; h < 30; h += 1) if (ch.d(p[0], p[1], s + h) < Math.min(h - z1, envergure / 2 + 0.5)) return false;
  return true;
}
function finirA(a: Atelier, S: Sommet[], q: Puits): void {
  const l = relier(a, bout(S[S.length - 1]), { x: q.x, y: q.y, zbas: q.haut }, 'retour', "le point d'atterrissage", true);
  S[S.length - 1].cap = null; S.push(...l.s); if (!l.atteint) return;
  Object.assign(S[S.length - 1], { phase: 'atterrissage', hors: true, pied: q.haut, nacelle: -90 }); S.push({ ...LIBRE, p: [q.x, q.y, q.sol], phase: 'atterrissage', nacelle: -90, fige: true });
}
/** Les photos qui restent à prendre après `s`, et leur abscisse comptée depuis `s`. */
function suitePhotos(r: Trajectoire, s: number): NonNullable<Extra['fixes']> {
  const pts = r.points, l: NonNullable<Extra['fixes']> = []; let i = 1;
  // Elles sont dans l'ordre du vol : la recherche avance avec elles.
  for (const photo of r.photos) {
    let b = Infinity, bi = i;
    for (let j = i; j < pts.length; j++) { const p = pts[j].p, e = (p[0] - photo.p[0]) ** 2 + (p[1] - photo.p[1]) ** 2 + (p[2] - photo.p[2]) ** 2; if (e < b) { b = e; bi = j; } else if (b < 9 && j > bi + 20) break; }
    i = bi; if (pts[bi].s > s) l.push({ photo, s: pts[bi].s - s });
  }
  return l;
}
