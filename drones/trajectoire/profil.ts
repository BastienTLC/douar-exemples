// Donner une altitude à un chemin tracé en plan : une hauteur visée, relevée au-dessus des obstacles, puis lissée
// sans jamais redescendre sous ce qu'il faut.

import type { Champ } from './champ';
import type { Sommet } from './lissage';

/** Un point du chemin en plan ; ses attributs valent pour le segment qui part de lui. */
export type PointPlan = Omit<Sommet, 'p'> & { x: number; y: number; /** Segment d'un virage d'aile : pas de sommet de plus, il casserait l'arc. */ entier?: boolean };

/** Remplace les angles d'un chemin en plan par des arcs de rayon `R`, ou moins si les segments sont trop courts. */
export function arquer(l: PointPlan[], R: number): PointPlan[] {
  const r: PointPlan[] = [l[0]];
  for (let i = 1; i < l.length - 1; i++) {
    const a = l[i - 1], b = l[i], c = l[i + 1], L1 = Math.hypot(b.x - a.x, b.y - a.y), L2 = Math.hypot(c.x - b.x, c.y - b.y), ux = (b.x - a.x) / L1, uy = (b.y - a.y) / L1, vx = (c.x - b.x) / L2, vy = (c.y - b.y) / L2;
    const s = ux * vy - uy * vx, th = Math.atan2(s, ux * vx + uy * vy), t = Math.min(R * Math.tan(Math.abs(th) / 2), L1 * 0.48, L2 * 0.48);
    if (Math.abs(th) < 0.05 || Math.abs(th) > 2.9) { r.push(b); continue; }
    const rr = t / Math.tan(Math.abs(th) / 2), m = Math.max(1, Math.round((rr * Math.abs(th)) / 12)), g = Math.sign(th), x0 = b.x - ux * t, y0 = b.y - uy * t;
    // Sommets du polygone qui entoure l'arc : ses côtés sont tangents, l'arrondi final retombe sur l'arc.
    for (let q = 0; q < m; q++) { const p = ((q + 0.5) * th) / m, e = rr / Math.cos(th / m / 2), cx = x0 - uy * rr * g, cy = y0 + ux * rr * g, k = Math.atan2(y0 - cy, x0 - cx) + p; r.push({ ...b, x: cx + e * Math.cos(k), y: cy + e * Math.sin(k), entier: q < m - 1 }); }
  }
  r.push(l[l.length - 1]); return r;
}

/** Maximum glissant puis moyenne glissante de même rayon : lisse, et jamais plus bas que l'original. */
export function enveloppe(z: Float64Array, r: number): Float64Array {
  const n = z.length, m = new Float64Array(n), o = new Float64Array(n);
  if (r < 1 || n < 3) return z.slice();
  const file = new Int32Array(n); let a = 0, b = 0;
  for (let i = 0, j = 0; i < n; i++) {
    for (; j < n && j <= i + r; j++) { while (b > a && z[file[b - 1]] <= z[j]) b--; file[b++] = j; }
    while (file[a] < i - r) a++;
    m[i] = z[file[a]];
  }
  // Aux bouts, on prolonge la valeur : la moyenne garde toujours 2r + 1 termes.
  let s = 0; const lire = (i: number) => m[Math.max(0, Math.min(n - 1, i))];
  for (let i = -r; i <= r; i++) s += lire(i);
  for (let i = 0; i < n; i++) { o[i] = s / (2 * r + 1); s += lire(i + r + 1) - lire(i - r); }
  return o;
}

/**
 * Le chemin en plan `l` devient des suites de sommets en 3D. `base` : altitude visée en un point. Là où aucune
 * hauteur permise ne passe, la suite est coupée : à relier par la recherche de chemin.
 */
export function profiler(ch: Champ, l: PointPlan[], base: (x: number, y: number) => number, o: { marge: number; pente: number; lisser: number; lisserBase: number; /** Reçoit la part du chemin où le plafond a rabattu le profil. */ bilan?: { rabattu: number } }): Sommet[][] {
  const xs: number[] = [], ys: number[] = [], src: number[] = [], coin: boolean[] = [], PAS = 3;
  for (let i = 0; i < l.length; i++) {
    const a = l[i], b = l[i + 1];
    xs.push(a.x); ys.push(a.y); src.push(i); coin.push(true);
    if (!b) break;
    const L = Math.hypot(b.x - a.x, b.y - a.y), m = Math.max(1, Math.ceil(L / PAS));
    for (let q = 1; q < m; q++) { xs.push(a.x + ((b.x - a.x) * q) / m); ys.push(a.y + ((b.y - a.y) * q) / m); src.push(i); coin.push(false); }
  }
  const n = xs.length, vise = new Float64Array(n), bon = new Uint8Array(n);
  for (let i = 0; i < n; i++) vise[i] = base(xs[i], ys[i]);
  const rb = Math.round(o.lisserBase / PAS);
  if (rb > 0) { // le relief moyen, sans les cassures du terrain
    const c = new Float64Array(n + 1); for (let i = 0; i < n; i++) c[i + 1] = c[i] + vise[i];
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - rb), b = Math.min(n, i + rb + 1); vise[i] = (c[b] - c[a]) / (b - a); }
  }
  for (let i = 0; i < n; i++) { const z = ch.auDessus(xs[i], ys[i], vise[i], o.marge + 0.3); bon[i] = z === null ? 0 : 1; if (z !== null) vise[i] = z; }
  const suites: Sommet[][] = [];
  for (let a = 0; a < n; a++) {
    if (!bon[a]) continue;
    let b = a; while (b + 1 < n && bon[b + 1]) b++;
    const m = b - a + 1;
    if (m > 1) {
      let z: Float64Array = vise.slice(a, b + 1);
      const d = (i: number) => Math.hypot(xs[a + i] - xs[a + i - 1], ys[a + i] - ys[a + i - 1]);
      for (let i = 1; i < m; i++) z[i] = Math.max(z[i], z[i - 1] - o.pente * d(i));
      for (let i = m - 2; i >= 0; i--) z[i] = Math.max(z[i], z[i + 1] - o.pente * d(i + 1));
      const r = Math.round(o.lisser / PAS / 2);
      z = enveloppe(enveloppe(z, r), r);
      // Le plafond aussi est lissé (par-dessous) : il suit le sol par marches, l'appareil non.
      const h = new Float64Array(m); for (let i = 0; i < m; i++) h[i] = -ch.haut(xs[a + i], ys[a + i]);
      const plafond = enveloppe(enveloppe(h, r), r); let rabattu = 0;
      for (let i = 0; i < m; i++) { const p = Math.max(-plafond[i], Math.min(-h[i], vise[a + i])); if (z[i] > p + 0.5) rabattu++; z[i] = Math.min(z[i], p); }
      if (o.bilan) o.bilan.rabattu += rabattu / n;
      // Ne garder que les sommets utiles : ceux du plan, et ceux où la pente change.
      const garde = new Uint8Array(m); garde[0] = garde[m - 1] = 1;
      let q0 = 0;
      const couper = (i: number, j: number) => {
        const pile: [number, number][] = [[i, j]];
        while (pile.length) {
          const [u, v] = pile.pop()!; let pire = 0.25, k = -1;
          for (let q = u + 1; q < v; q++) { const e = Math.abs(z[q] - (z[u] + ((z[v] - z[u]) * (q - u)) / (v - u))); if (e > pire) { pire = e; k = q; } }
          if (k > 0) { garde[k] = 1; pile.push([u, k], [k, v]); }
        }
      };
      for (let i = 1; i < m; i++) if (coin[a + i] || i === m - 1) {
        garde[i] = 1;
        if (l[src[a + q0]].entier) { let e = 0; for (let q = q0 + 1; q < i; q++) e = Math.max(e, z[q] - (z[q0] + ((z[i] - z[q0]) * (q - q0)) / (i - q0))); z[q0] = Math.min(z[q0] + e, ch.haut(xs[a + q0], ys[a + q0])); z[i] = Math.min(z[i] + e, ch.haut(xs[a + i], ys[a + i])); } else couper(q0, i);
        q0 = i;
      }
      const s: Sommet[] = [];
      for (let i = 0; i < m; i++) if (garde[i]) { const { x: _x, y: _y, entier: _e, ...att } = l[src[a + i]]; s.push({ ...att, p: [xs[a + i], ys[a + i], z[i]] }); }
      suites.push(s);
    }
    a = b;
  }
  return suites;
}
