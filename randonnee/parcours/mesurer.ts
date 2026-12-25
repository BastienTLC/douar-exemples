// Mesurer un parcours : distance, dénivelé, temps, pente, effort.
//
// DÉNIVELÉ : seuil d'hystérésis de 3 m. On ne compte une montée (ou une descente) que lorsque l'altitude s'est écartée de
//   3 m de la dernière altitude retenue ; le tremblement du GPS et du relief ne s'additionne pas. Une altitude lue tous les
//   5 m au plus : à l'arrêt, un GPS empile des points au même endroit.
// TEMPS : norme DIN 33466. Durée à plat et durée du dénivelé : la plus longue, plus la moitié de l'autre.
//   Le temps par point suit la même règle, tronçon par tronçon, puis est ramené au total : une plaine garde un temps de
//   plaine, un mur un temps de mur, et la dernière valeur est exactement `duree`.
// EFFORT : kilomètres-effort = km + montée / 100 m + descente / 300 m.
//   1 jusqu'à 6, 2 jusqu'à 12, 3 jusqu'à 20, 4 jusqu'à 30, 5 au-delà. Ni la technicité, ni l'altitude, ni la météo n'y sont.
import type { Mesure, Parcours, Rythme } from '../types';
import { cumuler } from './ligne';

export const DIN: Rythme = { plat: 4000, montee: 300, descente: 500 }, SEUIL = 3;
const LU = 5, FENETRE = 30, TRANCHE = 200, EFFORTS = [6, 12, 20, 30];

/** Durée DIN 33466, en secondes. */
export function din(metres: number, monte: number, descend: number, r: Rythme = DIN): number { const a = metres / r.plat, b = monte / r.montee + descend / r.descente; return 3600 * (Math.max(a, b) + Math.min(a, b) / 2); }

/** Altitudes sans trou : interpolées entre deux points connus, prolongées aux bouts ; null si aucune n'est connue. */
function sansTrou(l: Float64Array, cum: Float64Array): Float64Array | null {
  const n = cum.length, z = new Float64Array(n); let a = -1;
  for (let i = 0; i < n; i++) {
    const v = l[3 * i + 2]; if (v !== v) continue; z[i] = v;
    if (a < i - 1) { const d = a < 0 ? 0 : cum[i] - cum[a]; for (let j = a + 1; j < i; j++) z[j] = a < 0 ? v : d > 0 ? z[a] + ((v - z[a]) * (cum[j] - cum[a])) / d : v; }
    a = i;
  }
  if (a < 0) return null; for (let j = a + 1; j < n; j++) z[j] = z[a]; return z;
}

/** Montée et descente cumulées par point, étalées entre deux altitudes retenues : les différences s'additionnent. */
export function deniveles(l: Float64Array, cum = cumuler(l)): { monte: Float64Array; descend: Float64Array } {
  const n = cum.length, monte = new Float64Array(n), descend = new Float64Array(n), z = sansTrou(l, cum); if (!z || !n) return { monte, descend };
  let r = 0;
  const etaler = (i: number, m: number, d: number) => { const e = cum[i] - cum[r]; for (let j = r + 1; j <= i; j++) { const u = e > 0 ? (cum[j] - cum[r]) / e : 1; monte[j] = monte[r] + m * u; descend[j] = descend[r] + d * u; } r = i; };
  for (let i = 1, lu = 0; i < n; i++) { if (cum[i] - cum[lu] < LU && i < n - 1) continue; lu = i; const v = z[i] - z[r]; if (v >= SEUIL) etaler(i, v, 0); else if (v <= -SEUIL) etaler(i, 0, -v); }
  etaler(n - 1, 0, 0); return { monte, descend };
}

export function mesurer(p: Parcours, r: Rythme = DIN): Mesure {
  const l = p.ligne, cum = cumuler(l), n = cum.length, L = n ? cum[n - 1] : 0, { monte, descend } = deniveles(l, cum), z = sansTrou(l, cum), M = n ? monte[n - 1] : 0, D = n ? descend[n - 1] : 0;
  // Un rythme absurde (0, négatif, NaN) ne doit pas rendre un temps infini.
  const v = (k: keyof Rythme) => (r[k] > 0 && Number.isFinite(r[k]) ? r[k] : DIN[k]), R: Rythme = { plat: v('plat'), montee: v('montee'), descente: v('descente') }, duree = din(L, M, D, R);
  const temps = new Float64Array(n), pente = new Float32Array(n); let haut = -Infinity, bas = Infinity;
  // Le temps, par tranches d'au moins 200 m : la règle DIN vaut pour un tronçon, pas pour deux points à un mètre.
  for (let a = 0, i = 1; i < n; i++) if (i === n - 1 || cum[i] - cum[a] >= TRANCHE) {
    const e = cum[i] - cum[a], t = din(e, monte[i] - monte[a], descend[i] - descend[a], R);
    for (let j = a + 1; j <= i; j++) temps[j] = temps[a] + (e > 0 ? (t * (cum[j] - cum[a])) / e : 0); a = i;
  }
  const f = n && temps[n - 1] > 0 ? duree / temps[n - 1] : 0; for (let i = 0; i < n; i++) temps[i] *= f;
  if (n) temps[n - 1] = duree;
  // La pente, entre 30 m derrière et 30 m devant : deux curseurs qui n'avancent que dans un sens.
  if (z) for (let i = 0, a = 0, b = 0; i < n; i++) {
    const s0 = Math.max(0, cum[i] - FENETRE), s1 = Math.min(L, cum[i] + FENETRE); while (a + 1 < n - 1 && cum[a + 1] <= s0) a++; while (b + 1 < n - 1 && cum[b + 1] <= s1) b++;
    const lu = (k: number, s: number) => { const e = cum[k + 1] - cum[k]; return e > 0 ? z[k] + ((z[k + 1] - z[k]) * Math.min(1, (s - cum[k]) / e)) : z[k]; };
    pente[i] = n > 1 && s1 - s0 > 1 ? (100 * (lu(b, s1) - lu(a, s0))) / (s1 - s0) : 0;
  }
  let complete = n > 0; for (let i = 2; i < l.length; i += 3) { const h = l[i]; if (h !== h) complete = false; else { if (h > haut) haut = h; if (h < bas) bas = h; } }
  const ke = L / 1000 + M / 100 + D / 300, effort = (1 + EFFORTS.filter((s) => ke > s).length) as Mesure['effort'];
  return { cum, temps, pente, longueur: L, monte: M, descend: D, haut: haut === -Infinity ? NaN : haut, bas: bas === Infinity ? NaN : bas, duree, effort, complete };
}
