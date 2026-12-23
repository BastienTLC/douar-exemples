// Les petits objets en volume, faits de morceaux convexes. Le second canevas n'a pas de tampon de profondeur : chaque
// objet est donc cuit d'avance dans plusieurs ordres de dessin (16 azimuts × 3 hauteurs de regard), du morceau le plus
// lointain au plus proche ; le shader prend l'ordre qui convient. Un morceau convexe, faces arrière ôtées, est juste
// dans n'importe quel ordre.
//
// Repère d'un objet : x vers l'avant, y à gauche, z en haut, mètres. Un z de 50 ou plus se compte depuis le câble :
// 100 = le câble, 98 = deux mètres dessous ; en dessous de 50, depuis le sol.
import type { V3 } from '../types';

export const AZIMUTS = 16;
const HAUTEURS = [-0.15, 0.4, 1.05];

/** Matières (rang = code dans le shader). À partir de `skieur`, le morceau disparaît d'un véhicule vide. */
export const M = { teinte: 0, encre: 1, vitre: 2, metal: 3, neige: 4, clair: 5, bois: 6, perche: 7, skieur: 8, pantalon: 9, casque: 10, peau: 11, skis: 12 } as const;
type Matiere = (typeof M)[keyof typeof M];
export interface Morceau { pts: V3[]; faces: number[][]; m: Matiere[] }

/** Une boîte ; `haut` rétrécit le dessus (x, y), `dessus` change sa matière. */
export function boite(c: V3, t: V3, m: Matiere, o: { haut?: [number, number]; bas?: [number, number]; dessus?: Matiere; avance?: number } = {}): Morceau {
  const [hx, hy] = o.haut ?? [1, 1], [bx, by] = o.bas ?? [1, 1], pts: V3[] = [];
  for (const [k, sx, sy, dx] of [[-1, bx, by, 0], [1, hx, hy, o.avance ?? 0]]) for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) pts.push([c[0] + dx + (i * sx * t[0]) / 2, c[1] + (j * sy * t[1]) / 2, c[2] + (k * t[2]) / 2]);
  return { pts, faces: [[3, 2, 1, 0], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]], m: [m, o.dessus ?? m, m, m, m, m] };
}
/** Un fût entre deux points, à `n` pans. */
export function tige(a: V3, b: V3, ra: number, rb: number, m: Matiere, n = 5): Morceau {
  // Les deux z peuvent être dans des repères différents (sol, câble) : la direction se juge à la main.
  const v = [b[0] - a[0], b[1] - a[1], b[2] >= 50 && a[2] < 50 ? 8 : b[2] - a[2]], l = Math.hypot(...v), w = v.map((k) => k / l) as V3;
  const p: V3 = Math.abs(w[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1], cr = (s: V3, t: V3): V3 => [s[1] * t[2] - s[2] * t[1], s[2] * t[0] - s[0] * t[2], s[0] * t[1] - s[1] * t[0]];
  let e = cr(p, w); const le = Math.hypot(...e); e = e.map((k) => k / le) as V3; const f = cr(w, e), pts: V3[] = [], faces: number[][] = [];
  for (const [o, r] of [[a, ra], [b, rb]] as [V3, number][]) for (let i = 0; i < n; i++) { const t = (2 * Math.PI * (i + 0.5)) / n, c = Math.cos(t) * r, s = Math.sin(t) * r; pts.push([o[0] + e[0] * c + f[0] * s, o[1] + e[1] * c + f[1] * s, o[2] + e[2] * c + f[2] * s]); }
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; faces.push([i, j, n + j, n + i]); }
  faces.push(Array.from({ length: n }, (_, i) => n - 1 - i), Array.from({ length: n }, (_, i) => n + i));
  return { pts, faces, m: faces.map(() => m) };
}
/** Un toit à deux pans, faîte le long de x. */
export function toit(c: V3, t: V3, m: Matiere, pignon: Matiere): Morceau {
  const [x, y, z] = c, a = t[0] / 2, b = t[1] / 2;
  return { pts: [[x - a, y - b, z], [x + a, y - b, z], [x + a, y + b, z], [x - a, y + b, z], [x - a, y, z + t[2]], [x + a, y, z + t[2]]], faces: [[3, 2, 1, 0], [0, 1, 5, 4], [2, 3, 4, 5], [1, 2, 5], [3, 0, 4]], m: [pignon, m, m, pignon, pignon] };
}
export const poser = (g: Morceau[], d: V3, e = 1): Morceau[] => g.map((k) => ({ ...k, pts: k.pts.map((p): V3 => [p[0] * e + d[0], p[1] * e + d[1], (p[2] >= 50 ? 100 + (p[2] - 100) * e : p[2] * e) + d[2]]) }));

/** Un skieur debout, tourné vers x, 1,75 m, un peu trapu : on doit le lire de loin. */
export const SKIEUR: Morceau[] = [
  boite([0.1, 0.17, 0.05], [1.75, 0.13, 0.06], M.skis), boite([0.1, -0.17, 0.05], [1.75, 0.13, 0.06], M.skis),
  boite([0.02, 0.17, 0.45], [0.24, 0.22, 0.76], M.pantalon, { avance: -0.04 }), boite([0.02, -0.17, 0.45], [0.24, 0.22, 0.76], M.pantalon, { avance: -0.04 }),
  boite([0.0, 0, 1.12], [0.34, 0.6, 0.62], M.skieur, { haut: [0.85, 0.8], avance: 0.1 }),
  boite([0.13, 0, 1.6], [0.34, 0.34, 0.36], M.casque, { haut: [0.7, 0.7] }),
];

export interface Cuit { /** x, y, z (f32) puis normale et matière (u32), par sommet */ donnees: ArrayBuffer; /** [premier sommet, sommets par ordre] */ plan: [number, number][] }
/** Cuit des objets dans tous leurs ordres. */
export function cuire(objets: Morceau[][]): Cuit {
  const plan: [number, number][] = [], total = objets.reduce((s, o) => { const n = o.reduce((k, p) => k + p.faces.reduce((q, f) => q + 3 * (f.length - 2), 0), 0); plan.push([s, n]); return s + n * AZIMUTS * HAUTEURS.length; }, 0);
  const donnees = new ArrayBuffer(16 * total), f32 = new Float32Array(donnees), u32 = new Uint32Array(donnees); let k = 0;
  const reel = (p: V3): V3 => [p[0], p[1], p[2] >= 50 ? p[2] - 90 : p[2]], oct = (v: number) => Math.round((v * 0.5 + 0.5) * 255);
  for (const o of objets) for (const h of HAUTEURS) for (let a = 0; a < AZIMUTS; a++) {
    const t = (2 * Math.PI * a) / AZIMUTS, v: V3 = [Math.cos(t) * Math.cos(h), Math.sin(t) * Math.cos(h), Math.sin(h)];
    const loin = (p: Morceau) => p.pts.reduce((s, q) => { const r = reel(q); return s + r[0] * v[0] + r[1] * v[1] + r[2] * v[2]; }, 0) / p.pts.length;
    for (const p of [...o].sort((x, y) => loin(x) - loin(y))) p.faces.forEach((f, i) => {
      const [A, B, C] = [f[0], f[1], f[2]].map((j) => reel(p.pts[j])), e1 = B.map((q, j) => q - A[j]), e2 = C.map((q, j) => q - A[j]);
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], l = Math.hypot(...n) || 1;
      const code = (oct(n[0] / l) | (oct(n[1] / l) << 8) | (oct(n[2] / l) << 16) | (p.m[i] << 24)) >>> 0;
      for (let j = 1; j + 1 < f.length; j++) for (const s of [f[0], f[j], f[j + 1]]) { f32.set(p.pts[s], 4 * k); u32[4 * k + 3] = code; k++; }
    });
  }
  return { donnees, plan };
}
/** Le rang de l'ordre à prendre, d'après la direction de l'œil dans le repère de l'objet. */
export const FORGE_WGSL = /* wgsl */ `
struct Sommet { p: vec3f, n: u32 };
fn ordre(o: vec3f) -> u32 {
  let a = u32(round((atan2(o.y, o.x) / 6.2831853 + 1.0) * ${AZIMUTS}.0)) % ${AZIMUTS}u; let h = o.z / max(length(o), 1e-3);
  return a + ${AZIMUTS}u * (u32(h > 0.13) + u32(h > 0.66));
}
fn normaleDe(n: u32) -> vec3f { return vec3f(f32(n & 255u), f32((n >> 8u) & 255u), f32((n >> 16u) & 255u)) / 127.5 - 1.0; }
/** Matière -> couleur ; \`t\` : teinte de la remontée, \`h\` : hasard du skieur. */
fn matiere(m: u32, t: vec3f, h: f32) -> vec3f {
  switch m {
    case 0u: { return t; } case 1u: { return vec3f(0.17, 0.21, 0.30); }
    case 2u: { return mix(vec3f(0.20, 0.29, 0.42), vec3f(1.0, 0.80, 0.45), V.soleil.w); }
    case 3u: { return vec3f(0.52, 0.58, 0.68); } case 4u: { return vec3f(1.0, 1.0, 1.02); } case 5u: { return vec3f(0.86, 0.88, 0.92); }
    case 6u: { return vec3f(0.52, 0.36, 0.25); } case 7u: { return vec3f(0.24, 0.28, 0.38); }
    case 8u: { return array<vec3f, 6>(vec3f(0.92, 0.27, 0.20), vec3f(0.10, 0.62, 0.70), vec3f(0.98, 0.70, 0.12), vec3f(0.36, 0.30, 0.72), vec3f(0.18, 0.47, 0.90), vec3f(0.95, 0.45, 0.58))[u32(h * 5.99)]; }
    case 9u: { return mix(vec3f(0.16, 0.20, 0.30), vec3f(0.42, 0.46, 0.55), step(0.6, fract(h * 7.3))); }
    case 10u: { return mix(vec3f(0.95), vec3f(0.18, 0.20, 0.28), step(0.5, fract(h * 13.7))); } case 11u: { return vec3f(0.95, 0.76, 0.62); }
    default: { return vec3f(0.95, 0.42, 0.10); }
  }
}
`;
