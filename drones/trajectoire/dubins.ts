// Le plus court chemin en plan entre deux caps, pour un appareil qui ne tourne pas plus court que R (Dubins,
// 1957). Rendu en sommets : chaque arc est circonscrit, si bien que l'arrondi de rayon R le redonne.

import type { V2 } from '../types';

const T2 = 2 * Math.PI, mod = (a: number) => ((a % T2) + T2) % T2;

/** Angles mathématiques (0 = est, sens direct), radians. Rend les sommets entre `a` et `b`, bornes exclues, et la longueur. */
export function dubins(a: V2, ta: number, b: V2, tb: number, R: number): { points: V2[]; longueur: number } {
  const dx = (b[0] - a[0]) / R, dy = (b[1] - a[1]) / R, D = Math.hypot(dx, dy), th = Math.atan2(dy, dx), u = mod(ta - th), v = mod(tb - th);
  const su = Math.sin(u), sv = Math.sin(v), cu = Math.cos(u), cv = Math.cos(v), cuv = Math.cos(u - v);
  let mieux: { l: number; s: [number, number][] } | null = null;
  // Un élément : [sens (1 gauche, -1 droite, 0 droit), longueur en rayons].
  const essai = (s: [number, number][]) => { const l = s.reduce((x, e) => x + e[1], 0); if (Number.isFinite(l) && (!mieux || l < mieux.l)) mieux = { l, s }; };
  { const q = 2 + D * D - 2 * cuv + 2 * D * (su - sv); if (q >= 0) { const t = Math.atan2(cv - cu, D + su - sv); essai([[1, mod(-u + t)], [0, Math.sqrt(q)], [1, mod(v - t)]]); } }
  { const q = 2 + D * D - 2 * cuv + 2 * D * (sv - su); if (q >= 0) { const t = Math.atan2(cu - cv, D - su + sv); essai([[-1, mod(u - t)], [0, Math.sqrt(q)], [-1, mod(-v + t)]]); } }
  { const q = -2 + D * D + 2 * cuv + 2 * D * (su + sv); if (q >= 0) { const p = Math.sqrt(q), t = Math.atan2(-cu - cv, D + su + sv) - Math.atan2(-2, p); essai([[1, mod(-u + t)], [0, p], [-1, mod(-mod(v) + t)]]); } }
  { const q = D * D - 2 + 2 * cuv - 2 * D * (su + sv); if (q >= 0) { const p = Math.sqrt(q), t = Math.atan2(cu + cv, D - su - sv) - Math.atan2(2, p); essai([[-1, mod(u - t)], [0, p], [1, mod(v - t)]]); } }
  { const q = (6 - D * D + 2 * cuv + 2 * D * (su - sv)) / 8; if (Math.abs(q) <= 1) { const p = mod(T2 - Math.acos(q)), t = mod(u - Math.atan2(cu - cv, D - su + sv) + p / 2); essai([[-1, t], [1, p], [-1, mod(u - v - t + p)]]); } }
  { const q = (6 - D * D + 2 * cuv + 2 * D * (-su + sv)) / 8; if (Math.abs(q) <= 1) { const p = mod(T2 - Math.acos(q)), t = mod(-u - Math.atan2(cu - cv, D + su - sv) + p / 2); essai([[1, t], [-1, p], [1, mod(mod(v) - u - t + mod(p))]]); } }
  const pts: V2[] = [];
  if (!mieux) return { points: pts, longueur: Infinity };
  let [x, y] = a, t = ta;
  for (const [sens, l] of (mieux as { s: [number, number][] }).s) {
    if (l < 1e-6) continue;
    if (!sens) { x += Math.cos(t) * l * R; y += Math.sin(t) * l * R; continue; }
    const m = Math.max(1, Math.ceil(l / 0.4)), e = l / m, L = R * Math.tan(e / 2);
    for (let q = 0; q < m; q++) { pts.push([x + Math.cos(t) * L, y + Math.sin(t) * L]); x += Math.cos(t) * L; y += Math.sin(t) * L; t += sens * e; x += Math.cos(t) * L; y += Math.sin(t) * L; }
  }
  return { points: pts, longueur: (mieux as { l: number }).l * R };
}

/** De `p`, sans cap imposé, jusqu'à `b` au cap `tb` : une droite tangente puis un arc. Sommets, `b` exclu. */
export function raccord(p: V2, b: V2, tb: number, R: number): V2[] {
  let mieux = Infinity, r: V2[] = [];
  for (const s of [1, -1]) {
    const cx = b[0] - s * R * Math.sin(tb), cy = b[1] + s * R * Math.cos(tb), D = Math.hypot(p[0] - cx, p[1] - cy); if (D <= R * 1.001) continue;
    const phi = Math.atan2(p[1] - cy, p[0] - cx) + s * Math.acos(R / D), fin = tb - (s * Math.PI) / 2, l = mod(s * (fin - phi)), long = Math.sqrt(D * D - R * R) + R * l;
    if (long >= mieux) continue;
    mieux = long; r = [];
    const m = Math.ceil(l / 0.4), e = l / Math.max(1, m), k = R / Math.cos(e / 2);
    for (let q = 0; q < m; q++) { const a = phi + s * e * (q + 0.5); r.push([cx + k * Math.cos(a), cy + k * Math.sin(a)]); }
    // Le bout de la droite d'arrivée, dans l'axe : la suite s'y raccroche sans virage.
    const q: V2 = [cx + R * Math.cos(phi), cy + R * Math.sin(phi)], d = Math.hypot(p[0] - q[0], p[1] - q[1]), t = Math.min(0.6, 80 / d);
    if (d > 10) r.unshift([q[0] + (p[0] - q[0]) * t, q[1] + (p[1] - q[1]) * t]);
  }
  return r;
}
