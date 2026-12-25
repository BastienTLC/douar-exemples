// Petite géométrie commune aux scripts de fabrication des données.
import { toL93, toWgs84 } from '@parcelx/douar';
export { toL93, toWgs84 };

/** Contours (Lambert 93) d'un polygone GeoJSON, avec un quadrillage qui rend les questions rapides. */
export class Zone {
  constructor(geometrie, cote = 5000) {
    const poly = geometrie.type === 'Polygon' ? [geometrie.coordinates] : geometrie.coordinates;
    this.anneaux = poly.flat().map((a) => a.map(([lon, lat]) => toL93(lon, lat)));
    this.cote = cote; this.cases = new Map(); this.emprise = [Infinity, Infinity, -Infinity, -Infinity];
    const E = this.emprise;
    for (const a of this.anneaux) for (let i = 1; i < a.length; i++) {
      const p = a[i - 1], q = a[i]; E[0] = Math.min(E[0], q[0]); E[1] = Math.min(E[1], q[1]); E[2] = Math.max(E[2], q[0]); E[3] = Math.max(E[3], q[1]);
      for (let cx = Math.floor(Math.min(p[0], q[0]) / cote); cx <= Math.floor(Math.max(p[0], q[0]) / cote); cx++)
        for (let cy = Math.floor(Math.min(p[1], q[1]) / cote); cy <= Math.floor(Math.max(p[1], q[1]) / cote); cy++) { const k = `${cx},${cy}`; let c = this.cases.get(k); if (!c) this.cases.set(k, (c = [])); c.push([p, q]); }
    }
    this.lignes = new Map();
    for (const a of this.anneaux) for (let i = 1; i < a.length; i++) for (let cy = Math.floor(Math.min(a[i - 1][1], a[i][1]) / cote); cy <= Math.floor(Math.max(a[i - 1][1], a[i][1]) / cote); cy++) { let c = this.lignes.get(cy); if (!c) this.lignes.set(cy, (c = [])); c.push([a[i - 1], a[i]]); }
  }
  contient(x, y) {
    const E = this.emprise; if (x < E[0] || x > E[2] || y < E[1] || y > E[3]) return false;
    let d = false; for (const [p, q] of this.lignes.get(Math.floor(y / this.cote)) ?? []) if (p[1] > y !== q[1] > y && x < ((q[0] - p[0]) * (y - p[1])) / (q[1] - p[1]) + p[0]) d = !d;
    return d;
  }
  /** Distance au bord, m ; Infinity au-delà de `max` (à une case près). */
  bord(x, y, max) {
    const r = Math.ceil(max / this.cote), cx = Math.floor(x / this.cote), cy = Math.floor(y / this.cote); let m = Infinity;
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) for (const [p, q] of this.cases.get(`${cx + i},${cy + j}`) ?? []) m = Math.min(m, distSegment(x, y, p, q));
    return m <= max ? m : Infinity;
  }
  pres(x, y, max) { return this.contient(x, y) || this.bord(x, y, max) <= max; }
}
export function distSegment(x, y, p, q) {
  const dx = q[0] - p[0], dy = q[1] - p[1], n = dx * dx + dy * dy, t = n ? Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / n)) : 0;
  return Math.hypot(x - p[0] - t * dx, y - p[1] - t * dy);
}
/** Douglas-Peucker sur des points [x, y], tolérance en mètres. */
export function alleger(L, tol) {
  if (L.length < 3) return L;
  const garde = new Uint8Array(L.length), pile = [[0, L.length - 1]]; garde[0] = garde[L.length - 1] = 1;
  while (pile.length) {
    const [a, b] = pile.pop(); let pire = tol, i0 = -1;
    for (let i = a + 1; i < b; i++) { const d = distSegment(L[i][0], L[i][1], L[a], L[b]); if (d > pire) { pire = d; i0 = i; } }
    if (i0 > 0) { garde[i0] = 1; pile.push([a, i0], [i0, b]); }
  }
  return L.filter((_, i) => garde[i]);
}
export const longueur = (L) => { let s = 0; for (let i = 1; i < L.length; i++) s += Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1]); return s; };
/** Un index de points par cases de `c` mètres. */
export class Grille {
  constructor(c) { this.c = c; this.m = new Map(); }
  poser(x, y, v) { const k = `${Math.floor(x / this.c)},${Math.floor(y / this.c)}`; const l = this.m.get(k); if (l) l.push([x, y, v]); else this.m.set(k, [[x, y, v]]); }
  autour(x, y, r) {
    const o = [], n = Math.ceil(r / this.c), a = Math.floor(x / this.c), b = Math.floor(y / this.c);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (const p of this.m.get(`${a + i},${b + j}`) ?? []) { const d = Math.hypot(p[0] - x, p[1] - y); if (d <= r) o.push([d, p[2]]); }
    return o.sort((p, q) => p[0] - q[0]);
  }
}
