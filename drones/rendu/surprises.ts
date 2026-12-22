// Les obstacles que la carte ignore, posés par l'utilisateur : une grue à tour, une nacelle élévatrice, un câble
// entre deux mâts, un ballon captif. Le LiDAR embarqué du drone est le seul à les voir.
//
// Chaque objet a deux descriptions tirées du même plan : ses `capsules`, au plus 48, que les rayons du LiDAR
// interrogent, et ses pièces dessinées, plus fines (tout le treillis d'une grue). Les pièces se retrouvent à
// partir des capsules seules : un obstacle relu d'un fichier ou venu d'un autre fil se dessine pareil.
//
// Le dessin : une boîte par pièce, et dans le fragment l'intersection exacte du rayon avec la capsule (ou la
// boîte). Calcul par échantillon : les silhouettes ont l'anticrénelage du moteur. Une pièce plus fine qu'un
// pixel garde un pixel et devient translucide : un câble ne clignote pas au loin.

import type { Cadre, ObstacleSurprise, Passe, V3 } from '../types';
import { ECHANTILLONS, VUE_WGSL, type Moteur } from './moteur';

type Sorte = ObstacleSurprise['sorte'];
/** Altitude du sol en un point (Lambert 93), null si inconnue. */
export type Sol = (x: number, y: number) => number | null;

interface Piece {
  a: V3; b: V3; r: number;
  couleur: string;
  /** Seconde couleur, en bandes de `pas` mètres le long de l'axe (autour de l'axe pour un ballon). */
  bande?: string; pas?: number;
  /** Boîte à arêtes vives : demi-largeur `r`, demi-hauteur `h`, longueur a → b. */
  h?: number;
  /** Cylindre à bouts plats. */
  plat?: boolean;
  /** Rayon à l'extrémité b, s'il diffère de `r` : un cône à bouts ronds. */
  r2?: number;
  /** Pour le LiDAR seulement : une pièce mieux dessinée la remplace à l'écran. */
  cache?: boolean;
  /** Fuseaux de couleur autour de l'axe. */
  fuseaux?: number;
  /** Lumière propre. */
  feu?: number;
  brillant?: number;
  /** Vue par le LiDAR : une capsule de l'obstacle. */
  lidar?: boolean;
}

const JAUNE = '#d99a1c', ROUGE = '#c8261c', BLANC = '#e9e7e1', ACIER = '#6d757a', SOMBRE = '#23282b', BETON = '#9a9890', VERRE = '#1b2a33', ORANGE = '#e2661a';
export const NOMS: Record<Sorte, string> = { grue: 'Grue à tour', nacelle: 'Nacelle élévatrice', cable: 'Câble tendu', ballon: 'Ballon captif' };

/** Repère d'un objet : x à droite, y vers l'avant (le cap), z en haut, origine au pied. */
function plan(p: V3, cap: number) {
  const c = Math.cos((cap * Math.PI) / 180), s = Math.sin((cap * Math.PI) / 180);
  return (x: number, y: number, z: number): V3 => [p[0] + x * c + y * s, p[1] - x * s + y * c, p[2] + z];
}

// Hauteurs de la première capsule au-dessus du pied : ce qui permet de retrouver le pied (voir `pied`).
const H_GRUE = 42, MAT = 0.85, FLECHE = 46, CONTRE = 14;
const Z0: Record<Sorte, number> = { grue: H_GRUE, nacelle: 0.95, cable: -20, ballon: 0.6 };

/** Le treillis d'une poutre à quatre membrures : diagonales alternées sur chaque face, un cadre par panneau. */
function treillis(M: (x: number, y: number, z: number) => V3, z0: number, z1: number, d: number, pas: number, r: number, couleur: (z: number) => string): Piece[] {
  const out: Piece[] = [], n = Math.round((z1 - z0) / pas), h = (z1 - z0) / n, c = [[-d, -d], [d, -d], [d, d], [-d, d]];
  for (let k = 0; k < n; k++) for (let f = 0; f < 4; f++) {
    const z = z0 + k * h, P = c[f], Q = c[(f + 1) % 4], [u, v] = k & 1 ? [Q, P] : [P, Q];
    out.push({ a: M(u[0], u[1], z), b: M(v[0], v[1], z + h), r, couleur: couleur(z) });
    if (k % 2 === 0) out.push({ a: M(P[0], P[1], z), b: M(Q[0], Q[1], z), r: r * 0.9, couleur: couleur(z) });
  }
  return out;
}

function grue(p: V3, cap: number): Piece[] {
  const M = plan(p, cap), out: Piece[] = [], T = H_GRUE + 1.2, L = true;
  // 0 et 1 : le pivot et la membrure haute de la flèche. L'ordre compte (voir `pied`).
  out.push({ a: M(0, 0, H_GRUE), b: M(0, 0, H_GRUE + 1.1), r: 1.2, plat: true, couleur: SOMBRE, lidar: L });
  const bout = FLECHE, hf = 1.5;
  out.push({ a: M(0, 1.2, T + hf), b: M(0, bout - 1.5, T + hf), r: 0.1, couleur: ROUGE, bande: BLANC, pas: 5, lidar: L });
  for (const x of [-0.62, 0.62]) out.push({ a: M(x, 1, T), b: M(x, bout, T), r: 0.09, couleur: ROUGE, bande: BLANC, pas: 5, lidar: L });
  // Mât : quatre membrures, puis le treillis ; le LiDAR en garde une diagonale sur quatre mètres.
  for (const [x, y] of [[-MAT, -MAT], [MAT, -MAT], [MAT, MAT], [-MAT, MAT]]) out.push({ a: M(x, y, 0.4), b: M(x, y, H_GRUE), r: 0.1, couleur: JAUNE, lidar: L });
  out.push(...treillis(M, 0.8, H_GRUE - 0.2, MAT, 1.72, 0.045, () => JAUNE).map((q, i) => ({ ...q, lidar: i % 12 === 1 })));
  // Diagonales de la flèche, en pyramides.
  const n = 22, h = (bout - 2.5) / n;
  for (let k = 0; k < n; k++) {
    const y = 1.2 + k * h, c = Math.floor((y + h / 2) / 5) % 2 ? BLANC : ROUGE;
    for (const x of [-0.62, 0.62]) {
      out.push({ a: M(x, y, T), b: M(0, y + h / 2, T + hf), r: 0.04, couleur: c, lidar: k % 5 === 2 && x > 0 });
      out.push({ a: M(0, y + h / 2, T + hf), b: M(x, y + h, T), r: 0.04, couleur: c });
    }
    out.push({ a: M(-0.62, y, T), b: M(0.62, y, T), r: 0.035, couleur: c });
  }
  // Contre-flèche, lest, porte-flèche et haubans.
  for (const x of [-0.7, 0.7]) out.push({ a: M(x, -1, T), b: M(x, -CONTRE, T), r: 0.12, couleur: JAUNE, lidar: L });
  for (let k = 0; k < 7; k++) out.push({ a: M(-0.7, -1.6 - k * 1.8, T), b: M(0.7, -2.5 - k * 1.8, T), r: 0.045, couleur: JAUNE });
  for (const y of [-10.6, -11.9, -13.2]) out.push({ a: M(-0.95, y, T - 0.9), b: M(0.95, y, T - 0.9), r: 0.52, h: 1.35, couleur: BETON, lidar: y !== -11.9 });
  out.push({ a: M(-0.5, -7.6, T + 0.75), b: M(0.5, -7.6, T + 0.75), r: 0.8, h: 0.6, couleur: ACIER, lidar: L });   // treuil
  const haut = T + 7.5;
  for (const x of [-0.6, 0.6]) for (const y of [0.8, -0.8]) out.push({ a: M(x, y, T), b: M(0, 0, haut), r: 0.08, couleur: JAUNE, lidar: x * y > 0 });
  for (const z of [2.2, 4.4]) { const k = 1 - z / 7.5; for (const [x, y, u, v] of [[-0.6, 0.8, 0.6, 0.8], [0.6, 0.8, 0.6, -0.8], [0.6, -0.8, -0.6, -0.8], [-0.6, -0.8, -0.6, 0.8]]) out.push({ a: M(x * k, y * k, T + z), b: M(u * k, v * k, T + z), r: 0.045, couleur: JAUNE }); }
  out.push({ a: M(0, 0, haut), b: M(0, bout * 0.62, T + hf), r: 0.045, couleur: ACIER, lidar: L });
  out.push({ a: M(0, 0, haut), b: M(0, bout * 0.3, T + hf), r: 0.045, couleur: ACIER });
  for (const x of [-0.7, 0.7]) out.push({ a: M(0, 0, haut), b: M(x, -CONTRE + 2.2, T), r: 0.045, couleur: ACIER, lidar: x > 0 });
  // Cabine, chariot, câble, moufle et la charge : des banches.
  out.push({ a: M(1.75, 0.3, T - 0.75), b: M(1.75, 2.1, T - 0.75), r: 0.72, h: 0.98, couleur: BLANC, lidar: L });
  out.push({ a: M(1.75, 2.02, T - 0.5), b: M(1.75, 2.16, T - 0.5), r: 0.64, h: 0.66, couleur: VERRE, brillant: 1 });
  out.push({ a: M(2.4, 0.7, T - 0.45), b: M(2.4, 1.9, T - 0.45), r: 0.1, h: 0.5, couleur: VERRE, brillant: 1 });
  const y = bout * 0.66, zc = 15;
  out.push({ a: M(0, y - 0.8, T - 0.25), b: M(0, y + 0.8, T - 0.25), r: 0.62, h: 0.16, couleur: SOMBRE });
  for (const s of [-0.14, 0.14]) out.push({ a: M(s, y, T - 0.3), b: M(s, y, zc + 1.2), r: 0.022, couleur: SOMBRE, lidar: s > 0 });
  out.push({ a: M(0, y, zc + 1.2), b: M(0, y, zc + 0.5), r: 0.32, couleur: ROUGE, bande: JAUNE, pas: 0.25, lidar: L });
  for (const s of [-1.3, 1.3]) out.push({ a: M(0, y, zc + 0.3), b: M(s, y, zc - 1.6), r: 0.02, couleur: SOMBRE });
  out.push({ a: M(-1.5, y, zc - 2.9), b: M(1.5, y, zc - 2.9), r: 0.16, h: 1.3, couleur: ORANGE, lidar: L });
  // Embase en croix et son lest.
  for (const s of [-1, 1]) {
    out.push({ a: M(-2.6, -2.6 * s, 0.35), b: M(2.6, 2.6 * s, 0.35), r: 0.24, h: 0.24, couleur: JAUNE, lidar: L });
    out.push({ a: M(-2.3, 1.75 * s, 1.05), b: M(2.3, 1.75 * s, 1.05), r: 0.62, h: 0.62, couleur: BETON, lidar: L });
  }
  // Feux d'obstacle : fixes, comme les vrais feux basse intensité.
  for (const q of [M(0, 0, haut + 0.35), M(0, bout + 0.1, T + 0.35), M(0, -CONTRE, T + 0.5)]) out.push({ a: q, b: [q[0], q[1], q[2] + 0.12], r: 0.15, couleur: '#ff2a18', feu: 1 });
  return out;
}

function nacelle(p: V3, cap: number): Piece[] {
  const M = plan(p, cap), out: Piece[] = [], L = true;
  // 0 et 1 : la tourelle et le châssis.
  out.push({ a: M(0, 0, 0.95), b: M(0, 0, 1.5), r: 0.85, plat: true, couleur: SOMBRE, lidar: L });
  out.push({ a: M(0, -1.9, 0.8), b: M(0, 1.9, 0.8), r: 0.95, h: 0.26, couleur: ORANGE, lidar: L });
  for (const x of [-1.08, 1.08]) for (const y of [-1.35, 1.35]) {
    out.push({ a: M(x - 0.14, y, 0.5), b: M(x + 0.14, y, 0.5), r: 0.5, plat: true, couleur: '#15181a', lidar: L });
    out.push({ a: M(x * 1.32 - 0.06, y, 0.5), b: M(x * 1.32 + 0.06, y, 0.5), r: 0.22, plat: true, couleur: BLANC });
  }
  out.push({ a: M(0, -2.3, 1.95), b: M(0, 0.7, 1.95), r: 0.95, h: 0.5, couleur: ORANGE, lidar: L });          // capot
  out.push({ a: M(0, -2.55, 1.9), b: M(0, -2.2, 1.9), r: 0.97, h: 0.52, couleur: SOMBRE });                    // contrepoids
  out.push({ a: M(0.97, -1.7, 1.95), b: M(0.97, -0.4, 1.95), r: 0.02, h: 0.24, couleur: SOMBRE });
  // Flèche télescopique à trois éléments, puis le pendulaire.
  const E: [number, number] = [-1.7, 2.6], an = (62 * Math.PI) / 180, q = (d: number, e = 0): V3 => M(0, E[0] + d * Math.cos(an) - e * Math.sin(an), E[1] + d * Math.sin(an) + e * Math.cos(an));
  out.push({ a: q(0), b: q(8.4), r: 0.27, h: 0.31, couleur: BLANC, lidar: L }, { a: q(8.2), b: q(14.6), r: 0.2, h: 0.24, couleur: BLANC, bande: ROUGE, pas: 1.6, lidar: L }, { a: q(14.4), b: q(19.6), r: 0.14, h: 0.17, couleur: ACIER, lidar: L });
  out.push({ a: M(0, 0.5, 2.3), b: q(4.6, -0.3), r: 0.11, couleur: ACIER, brillant: 1, lidar: L });           // vérin
  out.push({ a: M(-0.2, E[0], E[1]), b: M(0.2, E[0], E[1]), r: 0.36, plat: true, couleur: SOMBRE });
  const t = E[0] + 19.6 * Math.cos(an), z = E[1] + 19.6 * Math.sin(an), f = t + 2.5, zf = z + 0.55;
  out.push({ a: M(0, t, z), b: M(0, f, zf), r: 0.11, h: 0.13, couleur: ORANGE, lidar: L });
  out.push({ a: M(-0.22, t, z), b: M(0.22, t, z), r: 0.21, plat: true, couleur: SOMBRE });
  // Panier : plancher, lisses et montants ; deux compagnons au travail.
  const y0 = f + 0.1, y1 = f + 1.05, X = 1.15;
  out.push({ a: M(-X, (y0 + y1) / 2, zf - 0.35), b: M(X, (y0 + y1) / 2, zf - 0.35), r: 0.48, h: 0.05, couleur: ACIER, lidar: L });
  for (const h of [0.22, 0.75]) {
    out.push({ a: M(-X, y0, zf + h), b: M(X, y0, zf + h), r: 0.028, couleur: ORANGE, lidar: h > 0.5 }, { a: M(-X, y1, zf + h), b: M(X, y1, zf + h), r: 0.028, couleur: ORANGE, lidar: h > 0.5 });
    for (const x of [-X, X]) out.push({ a: M(x, y0, zf + h), b: M(x, y1, zf + h), r: 0.028, couleur: ORANGE, lidar: h > 0.5 });
  }
  for (const x of [-X, 0, X]) for (const yy of [y0, y1]) out.push({ a: M(x, yy, zf - 0.32), b: M(x, yy, zf + 0.75), r: 0.026, couleur: ORANGE });
  for (const [x, c] of [[-0.5, '#d8e23a'], [0.45, ORANGE]] as [number, string][]) {
    const ym = (y0 + y1) / 2;
    for (const s of [-0.1, 0.1]) out.push({ a: M(x + s, ym, zf - 0.25), b: M(x + s, ym, zf + 0.45), r: 0.085, couleur: '#27313d' });
    out.push({ a: M(x, ym, zf + 0.62), b: M(x, ym + 0.03, zf + 0.98), r: 0.19, couleur: c, bande: '#eef0ea', pas: 0.16, lidar: L });
    out.push({ a: M(x, ym + 0.03, zf + 1.34), b: M(x, ym + 0.03, zf + 1.38), r: 0.13, couleur: BLANC });
    for (const s of [-0.25, 0.25]) out.push({ a: M(x + s, ym, zf + 1.0), b: M(x + s * 1.1, ym + 0.38, zf + 0.78), r: 0.06, couleur: c });
  }
  const g = M(0, -2.2, 2.62); out.push({ a: g, b: [g[0], g[1], g[2] + 0.1], r: 0.1, couleur: '#ffa21a', feu: 1 });
  return out;
}

const PORTEE_CABLE = 70, H_MAT = 19;
function cable(p: V3, cap: number, sol?: Sol): Piece[] {
  const M = plan(p, cap), out: Piece[] = [], L = true, q = M(0, PORTEE_CABLE, 0), dz = Math.max(-18, Math.min(18, (sol?.(q[0], q[1]) ?? p[2]) - p[2]));
  // 0 : le premier mât, planté 20 m sous le sol (le pied du second n'est pas toujours connu). 1 : le câble.
  const mat = (y: number, z: number, prof: number): Piece => ({ a: M(0, y, z - prof), b: M(0, y, z + H_MAT), r: 0.2, plat: true, couleur: BLANC, bande: ROUGE, pas: 3.2, lidar: L });
  out.push(mat(0, 0, 20));
  const fil = (x: number, y: number, r: number, lidar: boolean) => {
    const n = 14, c: V3[] = [];
    for (let i = 0; i <= n; i++) { const t = i / n; c.push(M(x, t * PORTEE_CABLE, H_MAT + y + dz * t - 4 * 2.6 * t * (1 - t))); }
    for (let i = 0; i < n; i++) out.push({ a: c[i], b: c[i + 1], r, couleur: '#14181b', lidar });
    return c;
  };
  const c = fil(0, -0.1, 0.028, true);
  out.push(mat(PORTEE_CABLE, dz, 40));
  for (const x of [-0.85, 0.85]) fil(x, -0.95, 0.02, x > 0);
  for (const y of [0, PORTEE_CABLE]) {
    const z = H_MAT - 0.95 + (y ? dz : 0);
    out.push({ a: M(-1, y, z), b: M(1, y, z), r: 0.07, h: 0.09, couleur: ACIER, lidar: L });
    for (const x of [-0.85, 0.85]) out.push({ a: M(x, y, z), b: M(x, y, z + 0.16), r: 0.08, couleur: '#5b2f22' });
    // Haubans, du côté opposé à la portée.
    const s = y ? 1 : -1;
    for (const x of [-4, 4]) out.push({ a: M(0, y, z - 0.6), b: M(x, y + s * 7, (y ? dz : 0) - 0.5), r: 0.018, couleur: ACIER, lidar: x > 0 });
    const f = M(0, y, H_MAT + 0.28 + (y ? dz : 0)); out.push({ a: f, b: [f[0], f[1], f[2] + 0.1], r: 0.13, couleur: '#ff2a18', feu: 1 });
  }
  // Balises sphériques sur le fil du haut, comme près d'une hélistation.
  for (const i of [3, 5, 7, 9, 11]) out.push({ a: [c[i][0], c[i][1], c[i][2] - 0.01], b: [c[i][0], c[i][1], c[i][2] + 0.01], r: 0.32, couleur: i % 4 === 3 ? ROUGE : BLANC, lidar: L });
  return out;
}

const H_BALLON = 58;
function ballon(p: V3, cap: number): Piece[] {
  const M = plan(p, cap), out: Piece[] = [], L = true;
  // Le vent pousse le ballon vers l'avant : le câble penche et se creuse.
  const fil = (t: number): V3 => M(0, 15 * t ** 1.7, 0.7 + (H_BALLON - 0.7) * t), top = fil(1);
  out.push({ a: M(0, 0, 0.6), b: M(0, 0, 0.95), r: 0.42, couleur: ACIER, lidar: L });                          // treuil
  out.push({ a: M(0, -1.9, 0.62), b: M(0, 1.5, 0.62), r: 0.8, h: 0.12, couleur: SOMBRE, lidar: L });           // remorque
  for (const x of [-0.92, 0.92]) out.push({ a: M(x - 0.08, 0, 0.36), b: M(x + 0.08, 0, 0.36), r: 0.34, plat: true, couleur: '#15181a' });
  out.push({ a: M(0, -3.2, 0.5), b: M(0, -1.8, 0.6), r: 0.05, couleur: SOMBRE });
  const n = 12;
  for (let i = 0; i < n; i++) out.push({ a: fil(i / n), b: fil((i + 1) / n), r: 0.02, couleur: '#1a1e20', lidar: L });
  // Fanions rouges et blancs sur le câble.
  for (let i = 2; i < 12; i++) { const a = fil(i / 12); out.push({ a, b: [a[0], a[1], a[2] - 0.5], r: 0.02, h: 0.22, couleur: i & 1 ? BLANC : ROUGE }); }
  const z = H_BALLON + 5.4, y = 15, B = (dx: number, dy: number, dz: number) => M(dx, y + dy, z + dz);
  // L'enveloppe : une goutte à fuseaux, que le LiDAR touche par trois capsules emboîtées.
  for (const [z0, z1, r] of [[-0.1, 0.5, 3.1], [-1.7, -0.9, 2.3], [-3.2, -2.4, 1.35]]) out.push({ a: B(0, 0, z0), b: B(0, 0, z1), r, couleur: ROUGE, lidar: L, cache: true });
  out.push({ a: B(0, 0, -3.4), b: B(0, 0, 0.5), r: 0.85, r2: 3.1, couleur: ROUGE, bande: BLANC, fuseaux: 12, brillant: 0.45 });
  out.push({ a: B(0, 0, -4.35), b: B(0, 0, -3.9), r: 0.42, plat: true, couleur: SOMBRE });
  for (let k = 0; k < 6; k++) { const a = (k * Math.PI) / 3; out.push({ a: B(0.4 * Math.cos(a), 0.4 * Math.sin(a), -4.3), b: top, r: 0.014, couleur: SOMBRE }); }
  out.push({ a: [top[0], top[1], top[2] - 0.1], b: [top[0], top[1], top[2] - 0.6], r: 0.2, couleur: SOMBRE });
  out.push({ a: [top[0], top[1], top[2] - 0.85], b: [top[0], top[1], top[2] - 0.92], r: 0.13, couleur: '#ff2a18', feu: 1 });
  return out;
}

function pieces(sorte: Sorte, p: V3, cap: number, sol?: Sol): Piece[] {
  return sorte === 'grue' ? grue(p, cap) : sorte === 'nacelle' ? nacelle(p, cap) : sorte === 'cable' ? cable(p, cap, sol) : ballon(p, cap);
}

/**
 * Un obstacle prêt à poser : `p` est son pied (Lambert 93, IGN69), `cap` la direction de sa flèche, de son câble
 * ou de son vent (degrés). `sol` sert au second mât d'un câble, 70 m plus loin.
 */
export function fabriquer(sorte: Sorte, p: V3, cap: number, id: string, sol?: Sol): ObstacleSurprise {
  return { id, sorte, nom: NOMS[sorte], capsules: pieces(sorte, p, cap, sol).filter((q) => q.lidar).map((q) => ({ a: q.a, b: q.b, r: q.h ? Math.max(0.03, Math.min(q.r, q.h)) : q.plat ? Math.min(q.r, Math.max(0.2, Math.hypot(q.b[0] - q.a[0], q.b[1] - q.a[1], q.b[2] - q.a[2]))) : q.r })) };
}

/** Le pied et le cap d'un obstacle, relus dans ses deux premières capsules. */
export function pied(o: ObstacleSurprise): { p: V3; cap: number } | null {
  const [m, d] = o.capsules;
  if (!m || !d) return null;
  return { p: [m.a[0], m.a[1], m.a[2] - Z0[o.sorte]], cap: (Math.atan2(d.b[0] - d.a[0], d.b[1] - d.a[1]) * 180) / Math.PI };
}

/** Ce qu'on dessine : les pièces du plan si l'obstacle en vient, sinon ses capsules, balisées. */
function habiller(o: ObstacleSurprise): Piece[] {
  const r = pied(o), k = o.capsules;
  if (r) {
    // Le second mât d'un câble donne le dénivelé : le même plan que celui des capsules.
    const q = pieces(o.sorte, r.p, r.cap, o.sorte === 'cable' && k[15] ? () => k[15].b[2] - H_MAT : undefined);
    if (q.filter((x) => x.lidar).length === k.length) return q.filter((x) => !x.cache);
  }
  return k.map((c) => ({ ...c, couleur: ROUGE, bande: BLANC, pas: 2 }));
}

// ---------------------------------------------------------------- shaders
const MOTS = 24;   // f32 par pièce
const CODE = /* wgsl */ `${VUE_WGSL}
struct Piece {
  a: vec4f,        // extrémité (depuis l'origine), rayon
  b: vec4f,        // extrémité, demi-hauteur (boîte) ou 0 (capsule)
  c1: vec4f,       // couleur linéaire, lumière propre
  c2: vec4f,       // seconde couleur, brillant
  p: vec4f,        // pas des bandes, fuseaux, 1 = découvert par le LiDAR, altitude du pied
  f: vec4f,        // forme (0 capsule, 1 boîte, 2 cylindre, 3 cône à bouts ronds), rayon en b
};
struct Lieu { o: vec4f, trace: vec4f };   // origine - caméra | couleur de la surbrillance
@group(1) @binding(0) var<uniform> L: Lieu;
@group(1) @binding(1) var<storage, read> pieces: array<Piece>;

// Les 36 sommets d'un cube, par faces.
fn coin(vi: u32) -> vec3f {
  let f = vi / 6u; let q = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1))[vi % 6u];
  let s = select(-1.0, 1.0, (f & 1u) == 1u);
  let u = vec2f(q.x * s, q.y);
  switch f / 2u { case 0u: { return vec3f(s, u); } case 1u: { return vec3f(u.y, s, u.x); } default: { return vec3f(u, s); } }
}
/** Repère d'une pièce : x en travers (horizontal), y le long de l'axe, z le reste. */
fn repere(ab: vec3f) -> mat3x3f {
  let y = normalize(ab);
  let x = normalize(select(vec3f(y.y, -y.x, 0.0), vec3f(1.0, 0.0, 0.0), abs(y.z) > 0.999));
  return mat3x3f(x, y, cross(x, y));
}
fn metresParPixel(w: f32) -> f32 { return w * 2.0 * V.haut.w / V.ecran.y; }

struct S {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(perspective, sample) p: vec3f,
  @location(1) @interpolate(flat) i: u32,
  @location(2) @interpolate(flat) r: vec2f,    // rayon dessiné, opacité
};
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> S {
  let k = pieces[ii]; let a = k.a.xyz + L.o.xyz; let b = k.b.xyz + L.o.xyz; let ab = b - a;
  // La distance au plus près : le rayon mini doit valoir un pixel partout le long de la pièce.
  let t = clamp(-dot(a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
  let w = max(length(a + ab * t), 0.3);
  let mini = metresParPixel(w) * 0.62 * V.ecran.z;
  let r = max(max(k.a.w, k.f.y), mini);
  let h = select(r, max(k.b.w, mini), k.f.x == 1.0);
  let bout = select(r, 0.0, k.f.x == 1.0 || k.f.x == 2.0) + 0.01;
  let q = coin(vi);
  var o: S;
  o.p = (a + b) * 0.5 + repere(ab) * (q * vec3f(r + 0.01, length(ab) * 0.5 + bout, h + 0.01));
  o.clip = V.vp * vec4f(o.p, 1.0); o.i = ii;
  o.r = vec2f(max(k.a.w, mini), clamp(k.a.w / mini, 0.42, 1.0));
  return o;
}

fn ciel(n: vec3f) -> vec3f {
  let j = mix(vec3f(0.24, 0.23, 0.21), vec3f(0.62, 0.74, 0.90), smoothstep(-0.6, 0.7, n.z));
  let s = mix(vec3f(0.050, 0.062, 0.070), vec3f(0.150, 0.195, 0.235), smoothstep(-0.6, 0.7, n.z));
  return mix(j, s, V.soleil.w);
}
struct F { @location(0) c: vec4f, @builtin(frag_depth) z: f32 };
@fragment fn fs(i: S) -> F {
  let k = pieces[i.i]; let a = k.a.xyz + L.o.xyz; let ab = k.b.xyz - k.a.xyz; let l = length(ab); let r = i.r.x;
  // Rayon normé à 1 m le long du regard : t est la distance que la carte écrit.
  let rd = i.p / dot(i.p, V.avant.xyz);
  let R = repere(ab);
  var t = -1.0; var n = vec3f(0.0); var along = 0.0; var tour = 0.0;
  if (k.f.x == 1.0) {
    let c = a + ab * 0.5; let ro = -c * R; let d = rd * R; let e = vec3f(r, l * 0.5, max(k.b.w, metresParPixel(dot(c, V.avant.xyz)) * 0.6));
    let m = 1.0 / (d + select(vec3f(0.0), vec3f(1e-7), abs(d) < vec3f(1e-7))); let g = -m * ro; let q = abs(m) * e;
    let t1 = g - q; let t2 = g + q; let tn = max(max(t1.x, t1.y), t1.z); let tf = min(min(t2.x, t2.y), t2.z);
    if (tn > tf || tf < 0.0) { discard; }
    t = tn;
    n = R * (-sign(d) * step(t1.yzx, t1) * step(t1.zxy, t1));
    along = ro.y + d.y * t + l * 0.5;
  } else if (k.f.x == 3.0) {
    // Cône à bouts ronds : le flanc, tangent aux deux sphères, puis la sphère la plus proche.
    let y = R[1]; let ra = r; let rb = k.f.y; let oa = -a; let ob = -a - ab; let rr = ra - rb;
    let m0 = l * l; let m1 = dot(ab, oa); let m2 = dot(ab, rd); let m3 = dot(rd, oa); let m5 = dot(oa, oa); let m6 = dot(rd, rd);
    let d2 = m0 - rr * rr;
    let k2 = d2 * m6 - m2 * m2; let k1 = d2 * m3 - m1 * m2 + m2 * rr * ra; let k0 = d2 * m5 - m1 * m1 + m1 * rr * ra * 2.0 - m0 * ra * ra;
    let h = k1 * k1 - k0 * k2;
    var touche = false;
    if (h >= 0.0) {
      let tt = (-sqrt(h) - k1) / k2; let yy = m1 - ra * rr + tt * m2;
      if (yy > 0.0 && yy < d2) { touche = true; t = tt; n = normalize(d2 * (oa + tt * rd) - ab * yy); }
    }
    if (!touche) {
      let b1 = m3; let h1 = b1 * b1 - m6 * (m5 - ra * ra); let b2 = dot(rd, ob); let h2 = b2 * b2 - m6 * (dot(ob, ob) - rb * rb);
      var best = 1e9;
      if (h1 > 0.0) { best = (-b1 - sqrt(h1)) / m6; n = (oa + best * rd) / ra; }
      if (h2 > 0.0) { let tb = (-b2 - sqrt(h2)) / m6; if (tb < best) { best = tb; n = (ob + tb * rd) / rb; } }
      if (best > 1e8) { discard; }
      t = best;
    }
    let q = rd * t - a; along = dot(q, y);
    tour = atan2(dot(q, R[2]), dot(q, R[0])) / 6.2831853;
  } else if (k.f.x == 2.0) {
    // Cylindre à bouts plats.
    let y = R[1]; let oa = -a; let bd = dot(y, rd); let bo = dot(y, oa);
    let A = dot(rd, rd) - bd * bd; let B = dot(rd, oa) - bo * bd; let h = B * B - A * (dot(oa, oa) - bo * bo - r * r);
    if (h < 0.0) { discard; }
    t = (-B - sqrt(h)) / max(A, 1e-9); along = bo + t * bd;
    if (along >= 0.0 && along <= l) { n = normalize(rd * t - a - y * along); }
    else {
      let e = select(l, 0.0, along < 0.0);
      t = (e - bo) / select(bd, 1e-7, abs(bd) < 1e-7);
      let q = oa + rd * t;
      if (dot(q, q) - e * e > r * r || bd * (e - l * 0.5) > 0.0) { discard; }
      n = -y * sign(bd); along = e;
    }
  } else {
    // Capsule : le cylindre d'abord, sinon la sphère du bout.
    let y = R[1]; let oa = -a;
    let bd = dot(y, rd); let bo = dot(y, oa);
    let A = dot(rd, rd) - bd * bd; let B = dot(rd, oa) - bo * bd; let C = dot(oa, oa) - bo * bo - r * r;
    let h = B * B - A * C;
    if (h < 0.0) { discard; }
    t = (-B - sqrt(h)) / max(A, 1e-9);
    along = bo + t * bd;
    if (along < 0.0 || along > l) {
      let oc = select(oa, oa - ab, along > l);
      let bb = dot(rd, oc); let rr = dot(rd, rd); let hh = bb * bb - rr * (dot(oc, oc) - r * r);
      if (hh < 0.0) { discard; }
      t = (-bb - sqrt(hh)) / rr;
      along = bo + t * bd;
    }
    let q = rd * t - a;
    n = normalize(q - y * clamp(along, 0.0, l));
    tour = atan2(dot(q, R[2]), dot(q, R[0])) / 6.2831853;
  }
  if (t <= 0.05) { discard; }
  let vis = visibilite(i.clip.xy, t);
  if (vis <= 0.0) { discard; }
  var o: F;
  let P = rd * t; let kk = V.vp * vec4f(P, 1.0); o.z = kk.z / kk.w;

  let v = normalize(-rd); let nuit = V.soleil.w; let px = metresParPixel(t);
  var base = k.c1.rgb;
  if (k.p.x > 0.0) {
    let u = along / k.p.x * 0.5; let w = clamp(px / k.p.x * 0.5 / max(sqrt(1.0 - pow(dot(v, R[1]), 2.0)), 0.15), 1e-4, 0.25);
    let f = abs(fract(u) - 0.5);
    base = mix(k.c1.rgb, k.c2.rgb, smoothstep(0.25 - w, 0.25 + w, f));
  }
  if (k.p.y > 0.0) {
    let f = abs(fract(tour * k.p.y * 0.5) - 0.5); let w = clamp(px / max(r, k.f.y) * k.p.y * 0.16, 0.002, 0.2);
    base = mix(k.c1.rgb, k.c2.rgb, smoothstep(0.25 - w, 0.25 + w, f));
  }
  let s = normalize(V.soleil.xyz); let h = normalize(s + v); let nl = max(dot(n, s), 0.0);
  let force = mix(vec3f(2.1, 1.98, 1.80), vec3f(0.42, 0.50, 0.56), nuit);
  let dur = mix(28.0, 160.0, k.c2.a);
  let f0 = 0.04 + 0.96 * pow(1.0 - max(dot(h, v), 0.0), 5.0);
  var c = base * (nl * force + ciel(n)) * (0.75 + 0.25 * smoothstep(-1.0, 0.2, n.z));
  c += force * nl * f0 * pow(max(dot(n, h), 0.0), dur) * dur * 0.05;
  c += ciel(reflect(-v, n)) * (0.03 + 0.5 * pow(1.0 - max(dot(n, v), 0.0), 5.0)) * (0.3 + 0.7 * k.c2.a);
  c += k.c1.rgb * k.c1.a * 3.0;
  // Découvert : le contour prend la couleur du LiDAR, l'objet reste lisible.
  let bord = pow(1.0 - max(dot(n, v), 0.0), 2.0);
  c = mix(c, c * 0.7 + L.trace.rgb * (0.10 + 0.9 * bord) * mix(1.0, 0.7, nuit), k.p.z);
  c = c / (c + 0.72) * 1.42;
  let al = vis * i.r.y;
  o.c = vec4f(pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.2)) * al, al);
  return o;
}

// ------------------------------------------------ ombre portée sur la carte
struct O { @builtin(position) clip: vec4f, @location(0) @interpolate(flat) i: u32 };
@vertex fn vsOmbre(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> O {
  let k = pieces[ii]; let a = k.a.xyz + L.o.xyz; let ab = k.b.xyz - k.a.xyz; let y = normalize(ab); let s = normalize(V.soleil.xyz);
  // Le volume balayé par la pièce, du soleil jusqu'à 25 m sous le pied.
  let long = (max(k.a.z, k.b.z) - k.p.w + 25.0) / max(s.z, 0.2);
  let x = normalize(cross(y, s) + vec3f(1e-5, 0.0, 0.0)); let q = coin(vi);
  let r = max(max(k.a.w, k.b.w), k.f.y) + 0.012 * long + 0.05;
  let p = a + ab * (q.y * 0.5 + 0.5) + y * q.y * r + x * q.x * r - s * long * (0.5 + 0.5 * q.z);
  var o: O; o.clip = V.vp * vec4f(p, 1.0); o.i = ii; return o;
}
@fragment fn fsOmbre(i: O) -> @location(0) vec4f {
  let d = profondeur(i.clip.xy);
  if (d > 1e8) { discard; }
  let k = pieces[i.i]; let a = k.a.xyz + L.o.xyz; let ab = k.b.xyz - k.a.xyz; let s = normalize(V.soleil.xyz);
  let P = rayon(i.clip.xy) * d - a;
  // Distance la plus courte entre le rayon vers le soleil et l'axe de la pièce.
  let bs = dot(ab, s); let bb = dot(ab, ab); let den = max(bb - bs * bs, 1e-6);
  let u = clamp((dot(P, ab) - dot(P, s) * bs) / den, 0.0, 1.0);
  let v = dot(ab * u - P, s);
  if (v < 0.3) { discard; }
  let e = length(P + s * v - ab * u);
  // Pénombre du disque solaire, au moins un pixel ; une pièce plus fine qu'elle ne fait qu'une ombre pâle.
  let pen = max(v * 0.0047, metresParPixel(d) * 0.8); let r = select(mix(k.a.w, max(k.a.w, k.f.y), u), max(k.a.w, k.b.w) * 0.85, k.f.x == 1.0);
  let al = (1.0 - smoothstep(max(r - pen, 0.0), r + pen, e)) * min(1.0, 1.5 * r / pen) * mix(0.52, 0.42, V.soleil.w);
  // Estompée au loin dans la brume de la carte.
  return vec4f(0.0, 0.0, 0.0, al * (1.0 - smoothstep(1500.0, 3500.0, d)));
}

// ------------------------------------------------ halo des feux
struct H { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) w: f32, @location(2) @interpolate(flat) c: vec3f };
@vertex fn vsHalo(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> H {
  let k = pieces[ii]; let c = (k.a.xyz + k.b.xyz) * 0.5 + L.o.xyz; let w = dot(c, V.avant.xyz);
  let q = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1))[vi];
  let r = max(k.a.w * 6.0, metresParPixel(w) * 8.0 * V.ecran.z) * step(0.5, k.c1.a);
  var o: H; o.clip = V.vp * vec4f(c + (V.droite.xyz * q.x + V.haut.xyz * q.y) * r, 1.0); o.uv = q; o.w = w - k.a.w * 1.5; o.c = k.c1.rgb; return o;
}
@fragment fn fsHalo(i: H) -> @location(0) vec4f {
  let r2 = dot(i.uv, i.uv);
  let g = (exp(-r2 * 6.0) - 0.0025) * step(r2, 1.0) * mix(0.35, 0.8, V.soleil.w) + exp(-r2 * 70.0) * 0.9;
  return vec4f(pow(i.c, vec3f(0.6)) * max(g, 0.0) * visibilite(i.clip.xy, i.w), 0.0);
}
`;

const lin = (hex: string) => [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });

/**
 * La passe du moteur. À ajouter avant les drones et les couches translucides : elle écrit la profondeur, et ses
 * ombres se posent sur la carte seule.
 */
export class PasseSurprises implements Passe {
  visible = true;
  anime = false;
  /** Les obstacles que le LiDAR a découverts, surlignés. On peut y ajouter un id à tout moment. */
  vus = new Set<string>();
  /** Couleur de la surbrillance. */
  trace = '#bcf053';
  private pl: Record<'corps' | 'ombre' | 'halo', GPURenderPipeline>;
  private g1: GPUBindGroupLayout;
  private lieu: GPUBuffer;
  private tampon: GPUBuffer | null = null;
  private groupe: GPUBindGroup | null = null;
  private objets: { id: string; debut: number; nombre: number }[] = [];
  private donnees = new Float32Array(0);
  private origine: V3 = [0, 0, 0];
  private n = 0;
  private cle = '';

  constructor(private moteur: Moteur) {
    const d = moteur.device, module = d.createShaderModule({ label: 'surprises', code: CODE }), vf = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    this.g1 = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: vf, buffer: { type: 'uniform' } }, { binding: 1, visibility: vf, buffer: { type: 'read-only-storage' } }] });
    const layout = d.createPipelineLayout({ bindGroupLayouts: [moteur.disposition, this.g1] });
    const over: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
    // Les ombres ne s'additionnent pas : la plus forte l'emporte, sinon un treillis ferait des nœuds noirs.
    const fort: GPUBlendComponent = { operation: 'max', srcFactor: 'one', dstFactor: 'one' };
    const pipe = (vs: string, fs: string, blend: GPUBlendComponent, ecrit: boolean, test: GPUCompareFunction, cullMode: GPUCullMode) => d.createRenderPipeline({
      label: `surprises ${fs}`, layout, vertex: { module, entryPoint: vs },
      fragment: { module, entryPoint: fs, targets: [{ format: moteur.format, blend: { color: blend, alpha: blend } }] },
      primitive: { topology: 'triangle-list', cullMode }, multisample: { count: ECHANTILLONS },
      depthStencil: { format: 'depth32float', depthWriteEnabled: ecrit, depthCompare: test },
    });
    // Faces arrière seulement : une fois par pixel, et encore quand la caméra est dans la boîte.
    this.pl = { corps: pipe('vs', 'fs', over, true, 'greater', 'front'), ombre: pipe('vsOmbre', 'fsOmbre', fort, false, 'always', 'none'), halo: pipe('vsHalo', 'fsHalo', over, false, 'greater', 'none') };
    this.lieu = d.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  mettre(o: ObstacleSurprise[]): void {
    const listes = o.map(habiller), n = listes.reduce((s, l) => s + l.length, 0), d = this.moteur.device;
    const z = o.map((x) => pied(x)?.p ?? x.capsules[0]?.a ?? [0, 0, 0]);
    this.origine = z[0] ? [...z[0]] as V3 : [0, 0, 0];
    this.objets = []; this.n = n; this.cle = '';
    const u = this.donnees = new Float32Array(n * MOTS), O = this.origine;
    let i = 0;
    listes.forEach((l, k) => {
      this.objets.push({ id: o[k].id, debut: i, nombre: l.length });
      for (const q of l) {
        u.set([q.a[0] - O[0], q.a[1] - O[1], q.a[2] - O[2], q.r, q.b[0] - O[0], q.b[1] - O[1], q.b[2] - O[2], q.h ?? 0, ...lin(q.couleur), q.feu ?? 0, ...lin(q.bande ?? q.couleur), q.brillant ?? 0.2,
          q.bande && !q.fuseaux ? q.pas ?? 1 : 0, q.fuseaux ?? 0, 0, z[k][2] - O[2], q.h ? 1 : q.plat ? 2 : q.r2 ? 3 : 0, q.r2 ?? 0, 0, 0], i++ * MOTS);
      }
    });
    if (!this.tampon || this.tampon.size < u.byteLength) {
      this.tampon?.destroy();
      this.tampon = d.createBuffer({ label: 'surprises', size: Math.max(MOTS * 4, Math.ceil(u.byteLength * 1.5 / 16) * 16), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      this.groupe = d.createBindGroup({ layout: this.g1, entries: [{ binding: 0, resource: { buffer: this.lieu } }, { binding: 1, resource: { buffer: this.tampon } }] });
    }
    this.moteur.redessiner();
  }

  preparer(c: Cadre) {
    if (!this.n) return;
    const d = this.moteur.device, cle = [...this.vus].join('|') + '#';
    if (cle !== this.cle) {
      this.cle = cle;
      for (const o of this.objets) for (let i = o.debut; i < o.debut + o.nombre; i++) this.donnees[i * MOTS + 18] = this.vus.has(o.id) ? 1 : 0;
      d.queue.writeBuffer(this.tampon!, 0, this.donnees);
    }
    d.queue.writeBuffer(this.lieu, 0, new Float32Array([this.origine[0] - c.oeil[0], this.origine[1] - c.oeil[1], this.origine[2] - c.oeil[2], 0, ...lin(this.trace), 0]));
  }

  dessiner(_: Cadre, p: GPURenderPassEncoder) {
    if (!this.n) return;
    p.setBindGroup(1, this.groupe!);
    p.setPipeline(this.pl.ombre); p.draw(36, this.n);
    p.setPipeline(this.pl.corps); p.draw(36, this.n);
    p.setPipeline(this.pl.halo); p.draw(6, this.n);
  }

  detruire() { this.tampon?.destroy(); this.lieu.destroy(); }
}
