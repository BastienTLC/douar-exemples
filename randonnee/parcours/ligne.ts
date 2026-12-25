// Les lignes (x, y, z à la suite) : longueur, densité, projection, simplification. Rien d'autre que du calcul.
import type { Parcours, V2, V3 } from '../types';

export const PAS_MAX = 40;

export function identifiant(): string { return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`; }
/** Un nom affichable : sans caractère de contrôle, d'une longueur raisonnable. */
export function nommer(t: string, sinon: string, max = 120): string { return t.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim() || sinon; }

/** Distance au sol depuis le départ, par point. */
export function cumuler(l: Float64Array): Float64Array {
  const n = l.length / 3, c = new Float64Array(n);
  for (let i = 1, d = 0; i < n; i++) { d += Math.hypot(l[3 * i] - l[3 * i - 3], l[3 * i + 1] - l[3 * i - 2]); c[i] = d; }
  return c;
}
/** Dernier indice i tel que cum[i] <= s, au plus n - 2. */
export function rang(cum: Float64Array, s: number): number { let a = 0, b = cum.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (cum[m] <= s) a = m; else b = m; } return a; }
/** La valeur d'un tableau par point, lue à une abscisse. */
export function lireA(cum: Float64Array, v: ArrayLike<number>, s: number): number {
  if (cum.length < 2) return v[0] ?? NaN;
  const i = rang(cum, s), e = cum[i + 1] - cum[i], u = e > 0 ? Math.min(1, Math.max(0, (s - cum[i]) / e)) : 0;
  return u === 0 ? v[i] : u === 1 ? v[i + 1] : v[i] + (v[i + 1] - v[i]) * u;
}

/** Au plus `pas` mètres entre deux points ; `libre` suit. Rend la ligne telle quelle si elle l'est déjà. */
export function densifier(l: Float64Array, libre?: Uint8Array, pas = PAS_MAX): { ligne: Float64Array; libre?: Uint8Array } {
  const n = l.length / 3, k = (i: number) => Math.max(1, Math.ceil(Math.hypot(l[3 * i + 3] - l[3 * i], l[3 * i + 4] - l[3 * i + 1]) / pas - 1e-6));
  let m = 1; for (let i = 0; i + 1 < n; i++) m += k(i);
  if (m === n || n < 2) return { ligne: l, libre };
  const r = new Float64Array(3 * m), f = libre && new Uint8Array(m); let j = 0;
  for (let i = 0; i + 1 < n; i++) for (let q = 0, c = k(i); q < c; q++, j++) {
    const u = q / c, a = 3 * i;
    for (let t = 0; t < 3; t++) r[3 * j + t] = q ? l[a + t] + (l[a + 3 + t] - l[a + t]) * u : l[a + t];
    if (f) f[j] = libre![i];
  }
  r.set(l.subarray(3 * n - 3), 3 * j); return { ligne: r, libre: f };
}

/** Le point d'une ligne le plus près de (x, y) : segment i, position u dans le segment, distance d. */
export function projeter(l: Float64Array, x: number, y: number): { i: number; u: number; d: number; point: V3 } {
  let b = Infinity, bi = 0, bu = 0;
  for (let i = 0, n = l.length / 3 - 1; i < n; i++) {
    const a = 3 * i, dx = l[a + 3] - l[a], dy = l[a + 4] - l[a + 1], q = dx * dx + dy * dy, u = q > 0 ? Math.min(1, Math.max(0, ((x - l[a]) * dx + (y - l[a + 1]) * dy) / q)) : 0;
    const ex = x - l[a] - u * dx, ey = y - l[a + 1] - u * dy, d = ex * ex + ey * ey; if (d < b) { b = d; bi = i; bu = u; }
  }
  const a = 3 * bi, m = (t: number) => bu === 0 ? l[a + t] : bu === 1 ? l[a + 3 + t] : l[a + t] + (l[a + 3 + t] - l[a + t]) * bu;
  return { i: bi, u: bu, d: Math.sqrt(b), point: [m(0), m(1), m(2)] };
}

/**
 * Douglas-Peucker en plan ET en altitude, sans récursion (100 000 points sans déborder la pile) : les indices gardés.
 * L'altitude se compare à celle qu'on lirait entre les deux points gardés, à la même distance parcourue.
 */
export function simplifier(l: Float64Array, plan: number, alt: number, force?: (i: number) => boolean): number[] {
  const n = l.length / 3; if (n < 3) return Array.from({ length: n }, (_, i) => i);
  const garde = new Uint8Array(n), c = cumuler(l), pile: number[] = []; let avant = 0; garde[0] = garde[n - 1] = 1;
  // Des tranches de 2 000 points au plus : le pire cas reste linéaire sur les longues traces en lacets.
  for (let i = 1; i < n; i++) if (i === n - 1 || i - avant === 2000 || force?.(i)) { garde[i] = 1; pile.push(avant, i); avant = i; }
  while (pile.length) {
    const b = pile.pop()!, a = pile.pop()!; if (b - a < 2) continue;
    const ax = l[3 * a], ay = l[3 * a + 1], az = l[3 * a + 2], dx = l[3 * b] - ax, dy = l[3 * b + 1] - ay, dz = l[3 * b + 2] - az, q = dx * dx + dy * dy, dc = c[b] - c[a]; let pire = 1, ou = -1;
    for (let i = a + 1; i < b; i++) {
      const px = l[3 * i] - ax, py = l[3 * i + 1] - ay, u = q > 0 ? Math.min(1, Math.max(0, (px * dx + py * dy) / q)) : 0;
      const e = Math.hypot(px - u * dx, py - u * dy) / plan, h = dc > 0 ? Math.abs(l[3 * i + 2] - az - (dz * (c[i] - c[a])) / dc) / alt : 0, m = h > e ? h : e; if (m > pire) { pire = m; ou = i; }
    }
    if (ou > 0) { garde[ou] = 1; pile.push(a, ou, ou, b); }
  }
  const r: number[] = []; for (let i = 0; i < n; i++) if (garde[i]) r.push(i); return r;
}
export function choisir(l: Float64Array, k: number[]): Float64Array { const r = new Float64Array(3 * k.length); k.forEach((i, j) => { r[3 * j] = l[3 * i]; r[3 * j + 1] = l[3 * i + 1]; r[3 * j + 2] = l[3 * i + 2]; }); return r; }

export function retourner(l: Float64Array): Float64Array { const n = l.length / 3, r = new Float64Array(l.length); for (let i = 0; i < n; i++) for (let t = 0; t < 3; t++) r[3 * i + t] = l[3 * (n - 1 - i) + t]; return r; }
/** `libre` vaut pour le segment qui PART du point : à l'envers, il se décale d'un cran. */
export function retournerLibre(f: Uint8Array): Uint8Array { const n = f.length, r = new Uint8Array(n); for (let i = 0; i + 1 < n; i++) r[i] = f[n - 2 - i]; return r; }

/** Colle des morceaux bout à bout ; un point commun n'est écrit qu'une fois. */
export function coller(v: { ligne: Float64Array; libre?: Uint8Array }[]): { ligne: Float64Array; libre: Uint8Array } {
  const L = new Float64Array(v.reduce((s, m) => s + m.ligne.length, 0)), F = new Uint8Array(L.length / 3); let n = 0;
  for (const m of v) {
    const k = m.ligne.length / 3; if (!k) continue; let d = 0;
    if (n && Math.hypot(L[3 * n - 3] - m.ligne[0], L[3 * n - 2] - m.ligne[1]) < 0.01) { d = 1; if (Number.isNaN(L[3 * n - 1])) L[3 * n - 1] = m.ligne[2]; F[n - 1] = m.libre?.[0] ?? 0; }
    L.set(m.ligne.subarray(3 * d), 3 * n); if (m.libre) F.set(m.libre.subarray(d), n); n += k - d;
  }
  if (n) F[n - 1] = 0;
  return { ligne: L.slice(0, 3 * n), libre: F.slice(0, n) };
}
export function droit(a: V2 | V3, b: V2 | V3): Float64Array { return new Float64Array([a[0], a[1], a[2] ?? NaN, b[0], b[1], b[2] ?? NaN]); }

export function inverser(p: Parcours): Parcours {
  return { ...p, id: identifiant(), ligne: retourner(p.ligne), ...(p.libre && { libre: retournerLibre(p.libre) }), reperes: [...p.reperes].reverse(), creeLe: Date.now() };
}
