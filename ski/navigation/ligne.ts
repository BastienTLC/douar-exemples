// Se poser sur une ligne x, y, z : le geste commun au graphe, au GPS et au guidage.

/** Distance au bout de ligne, abscisse, point et altitude dessus. */
export interface Pose { d: number; s: number; x: number; y: number; z: number; seg: number }

/** Le point du segment `k` le plus proche de (x, y), écrit dans `o`. */
export function poser(L: Float64Array, cum: Float64Array, k: number, x: number, y: number, o: Pose): Pose {
  const i = 3 * k, ax = L[i], ay = L[i + 1], dx = L[i + 3] - ax, dy = L[i + 4] - ay, n = dx * dx + dy * dy, t = n ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / n)) : 0;
  o.x = ax + dx * t; o.y = ay + dy * t; o.z = L[i + 2] + (L[i + 5] - L[i + 2]) * t; o.d = Math.hypot(x - o.x, y - o.y); o.s = cum[k] + (cum[k + 1] - cum[k]) * t; o.seg = k;
  return o;
}
/** Distances cumulées au sol. */
export function cumuler(L: Float64Array): Float64Array {
  const n = L.length / 3, c = new Float64Array(n); for (let i = 1; i < n; i++) c[i] = c[i - 1] + Math.hypot(L[3 * i] - L[3 * i - 3], L[3 * i + 1] - L[3 * i - 2]); return c;
}
/** Le segment qui contient l'abscisse s. */
export function segmentDe(cum: Float64Array, s: number): number { let a = 0, b = cum.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (cum[m] <= s) a = m; else b = m; } return a; }
export const point = (L: Float64Array, cum: Float64Array, s: number): [number, number, number] => {
  const a = segmentDe(cum, s), k = Math.min(1, Math.max(0, (s - cum[a]) / (cum[a + 1] - cum[a] || 1))), f = (o: number) => L[3 * a + o] + (L[3 * a + 3 + o] - L[3 * a + o]) * k; return [f(0), f(1), f(2)];
};
/** Cap (degrés) du segment k. */
export const capDe = (L: Float64Array, k: number) => (Math.atan2(L[3 * k + 3] - L[3 * k], L[3 * k + 4] - L[3 * k + 1]) * 180) / Math.PI;
/** Écart d'angle le plus court, de -180 à 180. */
export const ecart = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;
