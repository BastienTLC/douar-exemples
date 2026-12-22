// Le tour d'un bâtiment à distance constante : champ de distance en plan autour de ses murs, puis ligne de
// niveau (« marching squares »). Marche pour un plan en L, une cour, plusieurs corps accolés.

import type { Batiment, V2 } from '../types';
import { dansPolygone } from './photos';

export interface PointContour { x: number; y: number; /** Vers l'extérieur, unitaire. */ nx: number; ny: number }

export function distancePlan(b: Batiment, x: number, y: number): number {
  let d = Infinity;
  for (const { anneau: a } of b.polygones) {
    if (dansPolygone(a, x, y)) return 0;
    for (let i = 0, j = a.length - 1; i < a.length; j = i++) {
      const ux = a[i][0] - a[j][0], uy = a[i][1] - a[j][1], l = ux * ux + uy * uy, t = l > 0 ? Math.max(0, Math.min(1, ((x - a[j][0]) * ux + (y - a[j][1]) * uy) / l)) : 0;
      const e = (x - a[j][0] - ux * t) ** 2 + (y - a[j][1] - uy * t) ** 2; if (e < d) d = e;
    }
  }
  return Math.sqrt(d);
}

/** Les boucles extérieures à `recul` mètres des murs, points tous les `pas` mètres, sens direct, la plus longue d'abord. */
export function contours(b: Batiment, recul: number, pas = 2): PointContour[][] {
  const tous = b.polygones.flatMap((p) => p.anneau); if (!tous.length) return [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of tous) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const m = recul + 4; x0 -= m; y0 -= m; x1 += m; y1 += m;
  const e = Math.max(1, Math.max(x1 - x0, y1 - y0) / 220), nx = Math.ceil((x1 - x0) / e) + 1, ny = Math.ceil((y1 - y0) / e) + 1, f = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) f[j * nx + i] = distancePlan(b, x0 + i * e, y0 + j * e) - recul;
  // Chaque case coupée donne un segment orienté (dedans à gauche) ; on les enchaîne par leur arête d'entrée.
  const suite = new Map<number, { vers: number; x: number; y: number }>();
  const arete = (i: number, j: number, v: number) => (j * nx + i) * 2 + v; // v = 0 : horizontale, 1 : verticale
  const lieu = (k: number): V2 => { const o = k >> 1, i = o % nx, j = (o / nx) | 0, a = f[o], c = k & 1 ? f[o + nx] : f[o + 1], t = a / (a - c); return k & 1 ? [x0 + i * e, y0 + (j + t) * e] : [x0 + (i + t) * e, y0 + j * e]; };
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const o = j * nx + i, c = (f[o] < 0 ? 1 : 0) | (f[o + 1] < 0 ? 2 : 0) | (f[o + nx + 1] < 0 ? 4 : 0) | (f[o + nx] < 0 ? 8 : 0);
    if (!c || c === 15) continue;
    const B = arete(i, j, 0), D = arete(i + 1, j, 1), H = arete(i, j + 1, 0), G = arete(i, j, 1);
    const T: Record<number, [number, number][]> = { 1: [[B, G]], 2: [[D, B]], 3: [[D, G]], 4: [[H, D]], 5: [[B, G], [H, D]], 6: [[H, B]], 7: [[H, G]], 8: [[G, H]], 9: [[B, H]], 10: [[D, B], [G, H]], 11: [[D, H]], 12: [[G, D]], 13: [[B, D]], 14: [[G, B]] };
    for (const [a, z] of T[c]) { const p = lieu(a); suite.set(a, { vers: z, x: p[0], y: p[1] }); }
  }
  const boucles: PointContour[][] = [];
  while (suite.size) {
    const l: V2[] = []; let k = suite.keys().next().value as number;
    for (let q = suite.get(k); q; q = suite.get(k)) { l.push([q.x, q.y]); suite.delete(k); k = q.vers; }
    let aire = 0, long = 0; for (let i = 0, j = l.length - 1; i < l.length; j = i++) { aire += l[j][0] * l[i][1] - l[i][0] * l[j][1]; long += Math.hypot(l[i][0] - l[j][0], l[i][1] - l[j][1]); }
    if (Math.abs(aire) < 40 || long < 10) continue;
    const n = Math.max(8, Math.round(long / pas)), r: PointContour[] = []; let s = 0, i = 0;
    for (let q = 0; q < n; q++) {
      const but = (q * long) / n;
      for (;;) { const a = l[i % l.length], z = l[(i + 1) % l.length], d = Math.hypot(z[0] - a[0], z[1] - a[1]); if (s + d >= but || i > 2 * l.length) { const t = d > 0 ? (but - s) / d : 0; r.push({ x: a[0] + (z[0] - a[0]) * t, y: a[1] + (z[1] - a[1]) * t, nx: 0, ny: 0 }); break; } s += d; i++; }
    }
    // Une cour intérieure tourne dans l'autre sens : on n'y entre pas.
    let sg = 0; for (let a = 0, z = r.length - 1; a < r.length; z = a++) sg += r[z].x * r[a].y - r[a].x * r[z].y;
    if (sg <= 0) continue;
    for (const p of r) { const h = 0.5, gx = distancePlan(b, p.x + h, p.y) - distancePlan(b, p.x - h, p.y), gy = distancePlan(b, p.x, p.y + h) - distancePlan(b, p.x, p.y - h), g = Math.hypot(gx, gy) || 1; p.nx = gx / g; p.ny = gy / g; }
    boucles.push(r);
  }
  return boucles.sort((a, z) => z.length - a.length);
}
