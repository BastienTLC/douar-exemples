// L'esquive en vol : une seule bosse lisse (de côté, vers le haut, ou les deux) greffée sur la route, qui part de
// la vitesse du drone et retombe exactement sur la route après l'obstacle. Plus sûre à voler qu'un chemin brisé, et
// la seule façon pour une aile lancée de passer sans s'arrêter.

import type { FicheDrone, V3 } from '../types';
import type { Champ } from './champ';
import type { Reglage } from './lissage';

/** De 0 à 1 avec vitesse et accélération nulles aux deux bouts. */
export const douce = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (10 + x * (6 * x - 15)));

export interface Bosse { debut: number; fin: number; points: V3[] }

/**
 * `P`, `cum` : la route et ses abscisses. Obstacle entre `sa` et `sb` ; rien ne bouge avant `s0`, ni après `s1`.
 * `v` : vitesse au départ. Null si aucune bosse ne garde `marge`.
 */
export function esquiver(ch: Champ, f: FicheDrone, r: Reglage, P: V3[], cum: number[], s0: number, sa: number, sb: number, s1: number, v: number, marge: number): Bosse | null {
  const aile = f.famille === 'vtol' && v > f.vitesseMin * 0.95, V = Math.max(4, v), pas = 2;
  // La route à pas constant, avec sa normale horizontale lissée.
  const a = s0, b = Math.min(s1, sb + 260), n = Math.floor((b - a) / pas) + 1; if (n < 8) return null;
  const x = new Float64Array(n), y = new Float64Array(n), z = new Float64Array(n), nx = new Float64Array(n), ny = new Float64Array(n);
  for (let i = 0, k = 0; i < n; i++) {
    const s = a + i * pas; while (k < cum.length - 2 && cum[k + 1] < s) k++;
    const t = Math.max(0, Math.min(1, (s - cum[k]) / Math.max(1e-6, cum[k + 1] - cum[k]))), A = P[k], B = P[k + 1];
    x[i] = A[0] + (B[0] - A[0]) * t; y[i] = A[1] + (B[1] - A[1]) * t; z[i] = A[2] + (B[2] - A[2]) * t;
  }
  for (let i = 0; i < n; i++) { const q = Math.max(0, i - 6), p = Math.min(n - 1, i + 6), dx = x[p] - x[q], dy = y[p] - y[q], l = Math.hypot(dx, dy); nx[i] = l > 0.5 ? dy / l : 0; ny[i] = l > 0.5 ? -dx / l : 0; }

  // Courbure en plan sur 6 m de part et d'autre (sur un pas seul, les sommets de la route la feraient sauter).
  const courbure = (X: Float64Array, Y: Float64Array, i: number) => { const ux = X[i - 3] - X[i - 6], uy = Y[i - 3] - Y[i - 6], vx = X[i] - X[i - 3], vy = Y[i] - Y[i - 3], l = Math.hypot(ux, uy) * Math.hypot(vx, vy); return l > 1e-6 ? Math.abs(ux * vy - uy * vx) / l / (3 * pas) : 0; };
  const propre = new Float64Array(n), X = new Float64Array(n), Y = new Float64Array(n); for (let i = 6; i < n; i++) propre[i] = courbure(x, y, i);

  const vz = (h: number) => (h > 0 ? f.monteeMax : f.descenteMax) * 0.9;
  let mieux = Infinity, bon: [number, number, number, number, number, number] | null = null;
  const vitesses = aile ? [V, Math.max(f.vitesseMin * 1.05, V * 0.8)] : [V, V * 0.75, V * 0.5];
  for (const vb of vitesses) {
    const frein = Math.max(0, (v * v - vb * vb) / (2 * r.freinage));
    for (let o = 0; o <= 60; o += 5) for (const cote of o ? [1, -1] : [1]) for (let h = -15; h <= 60; h += 5) {
      if (!o && !h) continue;
      const e = o * cote, cout = o * 0.8 + (h > 0 ? h * 1.3 : -h * 0.9) + (V - vb) * 5 + (o && h ? 4 : 0);
      if (cout >= mieux) continue;
      // Longueur de rampe : accélération de côté et vitesse verticale tenues à la vitesse `vb`.
      const L = Math.max(12, vb * Math.sqrt((5.8 * Math.hypot(o, h)) / (r.lateral * 0.85)), (1.9 * Math.abs(h) * vb) / vz(h)), L2 = Math.max(L, (1.9 * Math.abs(h) * vb) / vz(-h));
      const d0 = a + Math.max(frein, 0.25 * V), d1 = Math.max(d0, sa - L - 4), d2 = d1 + L, d3 = Math.max(d2, sb + 4), d4 = d3 + L2;
      if (d4 > b - 1 || d1 > sa) continue;
      if (passe(e, h, d1, d2, d3, d4)) { mieux = cout; bon = [e, h, d1, d2, d3, d4]; }
    }
  }
  function passe(e: number, h: number, d1: number, d2: number, d3: number, d4: number): boolean {
    const i0 = Math.max(0, Math.floor((d1 - a) / pas));
    for (let i = i0; i < n; i++) {
      const s = a + i * pas; if (s > d4 + pas) break;
      const w = douce((s - d1) / (d2 - d1)) * (1 - douce((s - d3) / (d4 - d3))), Z = z[i] + h * w; X[i] = x[i] + nx[i] * e * w; Y[i] = y[i] + ny[i] * e * w;
      // Hors des limites, seulement là où la route y était déjà (un relevé peut frôler le plafond).
      if (!ch.permis(X[i], Y[i], Z) && (w > 0.02 && ch.permis(x[i], y[i], z[i]))) return false;
      if (ch.d(X[i], Y[i], Z) < marge && w > 0.001) return false;
      // Le rayon de virage de l'aile, route comprise ; là où la route tournait déjà plus court, ne pas faire pire.
      if (aile && i >= i0 + 6 && courbure(X, Y, i) > Math.max(1 / (f.rayonVirage * 0.95), propre[i] * 1.1)) return false;
    }
    return true;
  }
  if (!bon) return null;
  const [e, h, d1, d2, d3, d4] = bon as [number, number, number, number, number, number], pts: V3[] = [], i0 = Math.max(0, Math.floor((d1 - a) / pas));
  let i1 = i0;
  for (let i = i0; i < n && a + (i - 1) * pas <= d4; i++) { const s = a + i * pas, w = douce((s - d1) / (d2 - d1)) * (1 - douce((s - d3) / (d4 - d3))); pts.push([x[i] + nx[i] * e * w, y[i] + ny[i] * e * w, z[i] + h * w]); i1 = i; }
  return { debut: a + i0 * pas, fin: a + i1 * pas, points: pts };
}
