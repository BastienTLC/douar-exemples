// Un petit monde inventé (collines, immeubles, arbres, ligne électrique), pour les tests hors ligne.

import { NATURE, type Batiment, type Monde, type V2 } from '../types';
import { distances } from './edt';

export function mondeFactice(n = 160, nz = 80, pas = 2): Monde {
  const x0 = 172000, y0 = 6789000, z0 = 0, pasZ = 2, N = n * n, sol = new Float32Array(N), dessus = new Float32Array(N), nature = new Uint8Array(N), occ = new Uint8Array(N * nz);
  const L = n * pas, batiments: Batiment[] = [], pts: number[] = [];
  const relief = (x: number, y: number) => 12 + 9 * Math.sin(x / 70) * Math.cos(y / 90) + 0.03 * y;
  const plein = (i: number, j: number, a: number, b: number) => { for (let k = Math.max(0, Math.floor((a - z0) / pasZ)); k < Math.min(nz, Math.ceil((b - z0) / pasZ)); k++) occ[(k * n + j) * n + i] = 1; };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const o = j * n + i; sol[o] = dessus[o] = relief((i + 0.5) * pas, (j + 0.5) * pas); plein(i, j, z0, sol[o]); }
  const poser = (i: number, j: number, bas: number, z: number, nat: number) => { if (i < 0 || j < 0 || i >= n || j >= n) return; plein(i, j, bas, z); const o = j * n + i; if (z > dessus[o]) { dessus[o] = z; nature[o] = nat; } pts.push((i + 0.5) * pas, (j + 0.5) * pas, z - z0, nat); };
  const blocs = [[0.3, 0.3, 24, 18, 32], [0.45, 0.32, 18, 30, 55], [0.6, 0.55, 40, 20, 22], [0.35, 0.62, 16, 16, 70], [0.72, 0.28, 26, 26, 40]];
  blocs.forEach(([fx, fy, w, h, haut], id) => {
    const x = fx * L, y = fy * L, s = relief(x, y), a: V2[] = [[x0 + x - w / 2, y0 + y - h / 2], [x0 + x + w / 2, y0 + y - h / 2], [x0 + x + w / 2, y0 + y + h / 2], [x0 + x - w / 2, y0 + y + h / 2]];
    batiments.push({ id: `B${id + 1}`, polygones: [{ anneau: a, sol: s, toit: s + haut }] });
    for (let j = Math.floor((y - h / 2) / pas); j < (y + h / 2) / pas; j++) for (let i = Math.floor((x - w / 2) / pas); i < (x + w / 2) / pas; i++) poser(i, j, sol[j * n + i] ?? s, s + haut, NATURE.bati);
  });
  for (let k = 0; k < 60; k++) {
    const x = ((k * 97) % 311) / 311 * L, y = L * 0.75 + ((k * 53) % 97) / 97 * L * 0.2, r = 3 + (k % 3), h = 8 + (k % 7) * 2, s = relief(x, y);
    for (let j = Math.floor((y - r) / pas); j <= (y + r) / pas; j++) for (let i = Math.floor((x - r) / pas); i <= (x + r) / pas; i++) if (Math.hypot((i + 0.5) * pas - x, (j + 0.5) * pas - y) < r) poser(i, j, s + h * 0.3, s + h, NATURE.vegetation);
  }
  // Une ligne électrique : des voxels suspendus, avec du vide dessous.
  for (let i = 0; i < n; i++) { const t = (i % 40) / 40, z = relief(i * pas, L * 0.5) + 26 - 5 * 4 * t * (1 - t); poser(i, Math.floor(n * 0.5), z - 1, z, NATURE.sursol); }
  const t0 = performance.now(), dist = distances(occ, n, n, nz, pas, pasZ);
  return { grille: { x0, y0, z0, nx: n, ny: n, nz, pas, pasZ, dist }, sol, dessus, nature, batiments, points: new Float32Array(pts), lidar: true,
    bilan: { points: pts.length / 4, voxelsOccupes: occ.reduce((a, b) => a + b, 0), msChargement: 0, msDistance: performance.now() - t0, octets: 0 } };
}
