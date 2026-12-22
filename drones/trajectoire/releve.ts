// Le plan de photogrammétrie, en plan : lignes parallèles, demi-tours hors de la zone, positions des photos.
// Repère local à la grille.

import type { FicheDrone, V2 } from '../types';
import { dubins } from './dubins';

export type Camera = NonNullable<FicheDrone['camera']>;
const RAD = Math.PI / 180;

/** Hauteur de vol (m) pour une résolution au sol (cm par pixel), et l'inverse. */
export const hauteurPour = (k: Camera, cm: number) => ((cm / 100) * k.focale * k.pixelsL) / k.capteurL;
export const resolutionA = (k: Camera, h: number) => (100 * h * k.capteurL) / (k.focale * k.pixelsL);

export interface PlanReleve {
  /** Chemin en plan ; `ligne` ≥ 0 sur les lignes de photos, `cap` : celui de la ligne. */
  chemin: { x: number; y: number; ligne: number; cap: number; /** Morceau d'un virage d'aile. */ arc?: boolean }[];
  photos: { x: number; y: number; ligne: number }[];
  angle: number; lignes: number; longueur: number;
}

/** Une passe de lignes au cap `angle`. `entraxe` et `espace` : entre lignes, entre photos. ``debord` : photos au-delà de la zone. `carte` : une aile y garde aussi ses demi-tours. */
export function lignes(zone: V2[], angle: number, entraxe: number, espace: number, debord: number, rayon: number, aile: boolean, rang0 = 0, carte?: { X: number; Y: number }): PlanReleve {
  const s = Math.sin(angle * RAD), c = Math.cos(angle * RAD), n = zone.length;
  const U = zone.map(([x, y]) => x * s + y * c), W = zone.map(([x, y]) => x * c - y * s), w0 = Math.min(...W), w1 = Math.max(...W);
  // Au moins deux lignes, et les deux extrêmes au ras de la zone : les bords sont vus autant que le milieu.
  const m = Math.max(1, Math.ceil((w1 - w0) / entraxe - 1e-6)) + 1, pas = Math.min(entraxe, (w1 - w0) / (m - 1) || entraxe);
  const bandes: { w: number; a: number; b: number }[] = [];
  for (let k = 0; k < m; k++) {
    const w = (w0 + w1) / 2 + (k - (m - 1) / 2) * pas; let a = Infinity, b = -Infinity;
    const voir = (u: number) => { if (u < a) a = u; if (u > b) b = u; };
    for (let i = 0; i < n; i++) {
      if (Math.abs(W[i] - w) <= pas / 2) voir(U[i]);
      const j = (i + 1) % n;
      for (const t of [w - pas / 2, w, w + pas / 2]) if (W[i] > t !== W[j] > t) voir(U[i] + ((U[j] - U[i]) * (t - W[i])) / (W[j] - W[i]));
    }
    if (a > b) continue;
    a -= debord; b += debord;
    if (aile && carte) { // le demi-tour doit tenir dans la carte : la ligne est raccourcie d'autant
      const tient = (u: number, e: number) => { const x = (u + e) * s + w * c, y = (u + e) * c - w * s; return x > 6 && y > 6 && x < carte.X - 6 && y < carte.Y - 6; };
      while (b > a && !tient(b, rayon * 1.6)) b -= 4;
      while (b > a && !tient(a, -rayon * 1.6)) a += 4;
      if (b - a < 20) continue;
    }
    bandes.push({ w, a, b });
  }
  // Une aile ne prend pas la ligne d'à côté si le demi-tour est plus large : elle en saute, puis revient les remplir.
  const ordre: number[] = [], saut = aile ? Math.max(1, Math.ceil((2 * rayon) / pas)) : 1;
  if (saut <= 1) for (let i = 0; i < bandes.length; i++) ordre.push(i);
  else { const reste = new Set(bandes.keys()); let q = 0, sens = 1; while (reste.size) {
    ordre.push(q); reste.delete(q);
    let r = -1; for (const j of reste) { const e = Math.abs(j - q); if (e >= saut && (r < 0 || e < Math.abs(r - q) || (e === Math.abs(r - q) && Math.sign(j - q) === sens))) r = j; }
    if (r < 0) for (const j of reste) if (r < 0 || Math.abs(j - q) > Math.abs(r - q)) r = j;
    sens = -sens; q = r;
  } }
  const chemin: PlanReleve['chemin'] = [], photos: PlanReleve['photos'] = [], pt = (u: number, w: number): V2 => [u * s + w * c, u * c - w * s];
  let avant: { u: number; w: number; sens: number } | null = null, L = 0;
  const elan = aile ? rayon * 0.5 : Math.min(pas / 2, rayon) * 1.02;
  ordre.forEach((o, r) => {
    const l = bandes[o], sens = r % 2 ? -1 : 1, de = sens > 0 ? l.a : l.b, a = sens > 0 ? l.b : l.a, cap = (angle + (sens > 0 ? 0 : 180)) % 360, id = rang0 + r;
    const poser = (p: V2, ligne: number, k: number, arc = false) => { const q = chemin[chemin.length - 1]; if (q) L += Math.hypot(p[0] - q.x, p[1] - q.y); chemin.push({ x: p[0], y: p[1], ligne, cap: k, arc }); };
    if (!avant) poser(pt(de - sens * elan, l.w), -1, cap);
    else if (aile) {
      const A = pt(avant.u + avant.sens * elan, avant.w), B = pt(de - sens * elan, l.w), ang = (k: number) => (90 - k) * RAD;
      // Pas de sommet aux points de tangence : ils sont dans l'axe, et prendraient de la place à l'arc.
      const arcs = dubins(A, ang(cap + 180), B, ang(cap), rayon * 1.03).points;
      chemin[chemin.length - 1].arc = arcs.length > 0;
      for (const p of arcs) poser(p, -1, cap, true);
      if (!arcs.length) poser(B, -1, cap);
    } else {
      // Demi-tour en U : les deux coins au même niveau, assez loin pour que l'arc reste hors des photos.
      const u = avant.sens > 0 ? Math.max(avant.u, de) + elan : Math.min(avant.u, de) - elan;
      poser(pt(u, avant.w), -1, (cap + 180) % 360); poser(pt(u, l.w), -1, cap);
    }
    poser(pt(de, l.w), id, cap); poser(pt(a, l.w), -1, cap);
    const nb = Math.max(1, Math.ceil(Math.abs(a - de) / espace)), e = Math.abs(a - de) / nb;
    for (let q = 0; q <= nb; q++) { const p = pt(de + sens * e * q, l.w); photos.push({ x: p[0], y: p[1], ligne: id }); }
    avant = { u: a, w: l.w, sens };
  });
  if (avant) { const v = avant as { u: number; w: number; sens: number }, p = pt(v.u + v.sens * elan, v.w), k = chemin[chemin.length - 1].cap; chemin.push({ x: p[0], y: p[1], ligne: -1, cap: k }); }
  return { chemin, photos, angle, lignes: bandes.length, longueur: L };
}

/** L'angle qui donne le plan le plus rapide : longueur, plus ce que coûte chaque demi-tour. */
export function meilleurAngle(zone: V2[], entraxe: number, espace: number, debord: number, rayon: number, aile: boolean, coutTour: number, relief: (angle: number) => number = () => 0): number {
  let bon = 0, mieux = Infinity;
  for (let a = 0; a < 180; a += 5) { const p = lignes(zone, a, entraxe, espace * 1e3, debord, rayon, aile), c = (p.longueur + p.lignes * coutTour) * (1 + relief(a)); if (c < mieux - 0.5) { mieux = c; bon = a; } }
  return bon;
}
