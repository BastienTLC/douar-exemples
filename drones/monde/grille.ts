// Lire et corriger la grille des distances. Fonctions pures : elles servent dans la page comme dans les fils.

import type { Boite, Grille, V3 } from '../types';

/** Distance (m) la plus grande que la grille sait dire. */
export const PORTEE = 63.75;

/**
 * Distance (m) d'un point à l'obstacle le plus proche, interpolée entre voxels. Au-dessus de la grille : la
 * plus grande ; dessous : 0 ; sur les côtés : celle du bord.
 */
export function distance(g: Grille, p: V3): number {
  const w = (p[2] - g.z0) / g.pasZ - 0.5;
  if (w < -0.5) return 0;
  if (w > g.nz - 0.5) return PORTEE;
  const b = (v: number, n: number) => Math.min(n - 1.0001, Math.max(0, v));
  const u = b((p[0] - g.x0) / g.pas - 0.5, g.nx), v = b((p[1] - g.y0) / g.pas - 0.5, g.ny), t = b(w, g.nz);
  const i = Math.floor(u), j = Math.floor(v), k = Math.floor(t), a = u - i, c = v - j, e = t - k, d = g.dist, L = g.nx, S = g.nx * g.ny, o = k * S + j * L + i;
  const bas = (d[o] * (1 - a) + d[o + 1] * a) * (1 - c) + (d[o + L] * (1 - a) + d[o + L + 1] * a) * c;
  const haut = (d[o + S] * (1 - a) + d[o + S + 1] * a) * (1 - c) + (d[o + S + L] * (1 - a) + d[o + S + L + 1] * a) * c;
  return (bas * (1 - e) + haut * e) / 4;
}

/** Indice de la colonne (j * nx + i) sous un point, ramené au bord de la grille. */
export function colonne(g: Grille, x: number, y: number): number {
  const i = Math.min(g.nx - 1, Math.max(0, Math.floor((x - g.x0) / g.pas))), j = Math.min(g.ny - 1, Math.max(0, Math.floor((y - g.y0) / g.pas)));
  return j * g.nx + i;
}

/** Valeur d'une carte de hauteurs (`sol`, `dessus`) en un point, interpolée. */
export function hauteur(g: Grille, carte: Float32Array, x: number, y: number): number {
  const u = Math.min(g.nx - 1.0001, Math.max(0, (x - g.x0) / g.pas - 0.5)), v = Math.min(g.ny - 1.0001, Math.max(0, (y - g.y0) / g.pas - 0.5));
  const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, o = j * g.nx + i;
  return (carte[o] * (1 - a) + carte[o + 1] * a) * (1 - b) + (carte[o + g.nx] * (1 - a) + carte[o + g.nx + 1] * a) * b;
}

export const dedans = (g: Grille, p: V3, bord = 0) =>
  p[0] >= g.x0 + bord && p[1] >= g.y0 + bord && p[0] <= g.x0 + g.nx * g.pas - bord && p[1] <= g.y0 + g.ny * g.pas - bord;

/**
 * Des obstacles que la carte ignorait, vus en vol : la grille est corrigée autour d'eux (jusqu'à `rayon`
 * mètres). Rend la boîte de voxels changée, à recopier sur le GPU ; null si rien n'a changé.
 */
export function decouvrir(g: Grille, pts: V3[], rayon = 24): Boite | null {
  const vus = new Set<number>(), b: Boite = [1e9, 1e9, 1e9, -1, -1, -1], r = Math.ceil(rayon / g.pas), rz = Math.ceil(rayon / g.pasZ);
  for (const p of pts) {
    const ci = Math.floor((p[0] - g.x0) / g.pas), cj = Math.floor((p[1] - g.y0) / g.pas), ck = Math.floor((p[2] - g.z0) / g.pasZ);
    if (ci < 0 || cj < 0 || ck < 0 || ci >= g.nx || cj >= g.ny || ck >= g.nz) continue;
    const o = (ck * g.ny + cj) * g.nx + ci;
    if (vus.has(o) || g.dist[o] === 0) continue;
    vus.add(o);
    for (let k = Math.max(0, ck - rz); k <= Math.min(g.nz - 1, ck + rz); k++) for (let j = Math.max(0, cj - r); j <= Math.min(g.ny - 1, cj + r); j++) {
      const l = (k * g.ny + j) * g.nx, yz = ((k - ck) * g.pasZ) ** 2 + ((j - cj) * g.pas) ** 2;
      for (let i = Math.max(0, ci - r); i <= Math.min(g.nx - 1, ci + r); i++) {
        const d = Math.sqrt(yz + ((i - ci) * g.pas) ** 2) * 4;
        if (d < g.dist[l + i] && d <= rayon * 4) g.dist[l + i] = d;
      }
    }
    b[0] = Math.min(b[0], ci - r); b[1] = Math.min(b[1], cj - r); b[2] = Math.min(b[2], ck - rz);
    b[3] = Math.max(b[3], ci + r + 1); b[4] = Math.max(b[4], cj + r + 1); b[5] = Math.max(b[5], ck + rz + 1);
  }
  if (!vus.size) return null;
  return [Math.max(0, b[0]), Math.max(0, b[1]), Math.max(0, b[2]), Math.min(g.nx, b[3]), Math.min(g.ny, b[4]), Math.min(g.nz, b[5])];
}
