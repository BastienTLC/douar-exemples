// La trajectoire simplifiée pour un autopilote : il vole droit d'un point au suivant, donc chaque ligne droite
// est revérifiée dans la grille (Douglas et Peucker en 3D, avec la marge en plus).

import type { PointPassage, PointVol, Trajectoire } from '../types';
import type { Champ } from './champ';

export const PASSAGES_MAXI = 200;

/** `sPhotos` : abscisse de chaque photo. Elles deviennent des actions si le total reste sous la limite. */
export function simplifier(ch: Champ, pts: PointVol[], photos: Trajectoire['photos'], sPhotos: number[], maxi = PASSAGES_MAXI): { passages: PointPassage[]; photosIncluses: boolean } {
  const n = pts.length, p = pts.map((q) => ch.vers(q.p));
  // Repères obligés : bouts, fin du décollage, début de l'atterrissage, arrêts.
  const bornes = [0];
  for (let i = 1; i < n - 1; i++) if ((pts[i].phase !== pts[i - 1].phase && (pts[i - 1].phase === 'decollage' || pts[i].phase === 'atterrissage')) || pts[i].v < 0.05) bornes.push(i);
  bornes.push(n - 1);
  const proche = new Uint8Array(n); for (let i = 0; i < n; i++) proche[i] = pts[i].degagement < ch.marge ? 1 : 0;
  const cumul = new Int32Array(n + 1); for (let i = 0; i < n; i++) cumul[i + 1] = cumul[i] + proche[i];
  const reduire = (tol: number): number[] => {
    const g = new Uint8Array(n), pile: [number, number][] = [];
    for (let i = 0; i < bornes.length; i++) { g[bornes[i]] = 1; if (i) pile.push([bornes[i - 1], bornes[i]]); }
    while (pile.length) {
      const [a, b] = pile.pop()!; if (b - a < 2) continue;
      const A = p[a], B = p[b], dx = B[0] - A[0], dy = B[1] - A[1], dz = B[2] - A[2], l2 = dx * dx + dy * dy + dz * dz;
      let pire = -1, k = (a + b) >> 1;
      for (let i = a + 1; i < b; i++) {
        const q = p[i], x = q[0] - A[0], y = q[1] - A[1], z = q[2] - A[2], t = l2 > 0 ? Math.max(0, Math.min(1, (x * dx + y * dy + z * dz) / l2)) : 0;
        const e = (x - t * dx) ** 2 + (y - t * dy) ** 2 + (z - t * dz) ** 2; if (e > pire) { pire = e; k = i; }
      }
      // Là où la courbe elle-même est trop près (décollage), la droite n'a pas à faire mieux, mais pas pire.
      if (pire > tol * tol || !tendu(a, b)) { g[k] = 1; pile.push([a, k], [k, b]); }
    }
    const r: number[] = []; for (let i = 0; i < n; i++) if (g[i]) r.push(i); return r;
  };
  const tendu = (a: number, b: number) => {
    const A = p[a], B = p[b], L = Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]), m = Math.ceil(L);
    let marge = ch.marge; if (cumul[b + 1] !== cumul[a]) { for (let i = a; i <= b; i++) marge = Math.min(marge, pts[i].degagement); marge -= 0.3; }
    for (let i = 0; i <= m; i++) { const t = m ? i / m : 0; if (ch.d(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t) < marge) return false; }
    return true;
  };
  const tenir = (nb: number) => { let l = reduire(0.5); for (let tol = 0.9; l.length > nb && tol < 40; tol *= 1.7) l = reduire(tol); return l; };
  // Les photos passent d'abord, si elles laissent de quoi décrire le chemin.
  let ids = photos.length && photos.length <= maxi - 25 ? tenir(maxi - photos.length) : tenir(maxi);
  if (photos.length && photos.length + ids.length > maxi) ids = tenir(maxi);
  const action = (i: number): PointPassage['action'] => i === 0 && pts[0].phase === 'decollage' ? 'decollage' : i === n - 1 ? (pts[i].phase === 'atterrissage' ? 'atterrissage' : 'stationnaire') : 'passage';
  const liste: { s: number; q: PointPassage }[] = ids.map((i, r) => {
    // La vitesse au point est souvent celle d'un virage : l'autopilote reçoit la vitesse du tronçon qui suit.
    const f = ids[Math.min(ids.length - 1, r + 1)]; let v = 0; for (let k = i; k <= f; k++) v = Math.max(v, pts[k].v);
    return { s: pts[i].s, q: { p: pts[i].p, vitesse: Math.round(v * 10) / 10, cap: pts[i].cap, nacelle: pts[i].nacelle, action: action(i) } };
  });
  const incluses = photos.length > 0 && photos.length + liste.length <= maxi;
  if (incluses) {
    for (let i = 0; i < photos.length; i++) { const f = photos[i], j = Math.max(0, chercher(pts, sPhotos[i])); liste.push({ s: sPhotos[i], q: { p: f.p, vitesse: Math.round(pts[j].v * 10) / 10, cap: f.cap, nacelle: f.nacelle, action: 'photo' } }); }
    liste.sort((a, b) => a.s - b.s);
  }
  return { passages: liste.map((e) => e.q), photosIncluses: incluses };
}

/** Dernier point dont l'abscisse ne dépasse pas `s`. */
export function chercher(pts: PointVol[], s: number): number {
  let a = 0, b = pts.length - 1;
  while (a < b) { const m = (a + b + 1) >> 1; if (pts[m].s <= s) a = m; else b = m - 1; }
  return a;
}
