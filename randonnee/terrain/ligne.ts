// Se poser sur une ligne x, y, z (à la suite) : le geste commun au guidage, à la simulation et aux tuiles.

/** Distance au bout de ligne, abscisse, point et altitude dessus, rang du segment. */
export interface Pose { d: number; s: number; x: number; y: number; z: number; seg: number }
export const pose = (): Pose => ({ d: Infinity, s: 0, x: 0, y: 0, z: NaN, seg: 0 });

/** Le point du segment `k` le plus proche de (x, y), écrit dans `o`. */
export function poser(L: Float64Array, cum: Float64Array, k: number, x: number, y: number, o: Pose): Pose {
  const i = 3 * k, ax = L[i], ay = L[i + 1], dx = L[i + 3] - ax, dy = L[i + 4] - ay, n = dx * dx + dy * dy;
  const t = n ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / n)) : 0;
  o.x = ax + dx * t; o.y = ay + dy * t; o.z = L[i + 2] + (L[i + 5] - L[i + 2]) * t;
  o.d = Math.hypot(x - o.x, y - o.y); o.s = cum[k] + (cum[k + 1] - cum[k]) * t; o.seg = k;
  return o;
}
/** Distances cumulées au sol. */
export function cumuler(L: Float64Array): Float64Array {
  const n = Math.floor(L.length / 3), c = new Float64Array(n);
  for (let i = 1; i < n; i++) c[i] = c[i - 1] + Math.hypot(L[3 * i] - L[3 * i - 3], L[3 * i + 1] - L[3 * i - 2]);
  return c;
}
/** Le segment qui contient l'abscisse s. */
export function segmentDe(cum: Float64Array, s: number): number {
  let a = 0, b = cum.length - 1;
  while (b - a > 1) { const m = (a + b) >> 1; if (cum[m] <= s) a = m; else b = m; }
  return a;
}
/** Une grandeur connue par point (temps, dénivelé cumulé…), à l'abscisse s. */
export function lireA(cum: Float64Array, v: ArrayLike<number>, s: number): number {
  if (cum.length < 2) return v[0] ?? 0;
  const a = segmentDe(cum, s), k = Math.min(1, Math.max(0, (s - cum[a]) / (cum[a + 1] - cum[a] || 1)));
  return v[a] + (v[a + 1] - v[a]) * k;
}
export function pointA(L: Float64Array, cum: Float64Array, s: number): [number, number, number] {
  const a = segmentDe(cum, s), k = Math.min(1, Math.max(0, (s - cum[a]) / (cum[a + 1] - cum[a] || 1)));
  const f = (o: number) => L[3 * a + o] + (L[3 * a + 3 + o] - L[3 * a + o]) * k;
  return [f(0), f(1), f(2)];
}
/** Cap (degrés, quadrillage) d'un déplacement. */
export const capVers = (dx: number, dy: number) => ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
export const capDe = (L: Float64Array, k: number) => capVers(L[3 * k + 3] - L[3 * k], L[3 * k + 4] - L[3 * k + 1]);
/** Écart d'angle le plus court, de -180 à 180. */
export const ecartCap = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;

/** Montée et descente cumulées par point : une altitude ne compte qu'une fois sortie du bruit (`seuil` m). */
export function denivele(L: Float64Array, seuil = 5): { monte: Float64Array; descend: Float64Array } {
  const n = Math.floor(L.length / 3), monte = new Float64Array(n), descend = new Float64Array(n);
  let ref = NaN, m = 0, d = 0;
  for (let i = 0; i < n; i++) {
    const z = L[3 * i + 2];
    if (Number.isFinite(z)) {
      if (Number.isNaN(ref)) ref = z;
      const dz = z - ref;
      if (dz >= seuil) { m += dz; ref = z; } else if (dz <= -seuil) { d -= dz; ref = z; }
    }
    monte[i] = m; descend[i] = d;
  }
  return { monte, descend };
}
/** Un hasard qui se rejoue : essais et simulation. */
export function hasard(graine: number): { u(): number; g(): number } {
  let a = graine | 0;
  const u = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { u, g: () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u()) };
}
