// Ce qui se passe au bord de la zone : par où l'eau sort et à quelle pente, et comment un débit se partage entre
// les cases d'un lit.

import type { Entree, Lieu } from '../types';
import { ENTREES_MAX } from './wgsl';

/** Case du bord : `cote` 0 est, 1 ouest, 2 nord, 3 sud ; `k` le long du bord ; `d` cases vers l'intérieur. */
const surLeBord = (n: number, cote: number, k: number, d: number) =>
  cote === 0 ? k * n + n - 1 - d : cote === 1 ? k * n + d : cote === 2 ? (n - 1 - d) * n + k : d * n + k;

/**
 * 4 × n quadruplets (pente vers le dehors, niveau imposé). Pente > 0 : l'eau sort comme si le terrain continuait
 * ainsi, donc à son niveau normal ; 0 : elle ne sort pas (le terrain remonte) ; -1 : niveau imposé. La pente est
 * celle de la surface ordinaire (fond + eau), par moindres carrés sur une quarantaine de mètres : celle d'une seule
 * case ne serait que du bruit.
 */
export function bordures(lieu: Lieu, fond: Float32Array): Float32Array {
  const { n, pas, z0 } = lieu.grille, out = new Float32Array(16 * n), K = Math.min(n, Math.max(6, Math.round(40 / pas)));
  const verse = new Set<number>();
  for (const e of lieu.entrees) for (const c of e.cases) verse.add(c);
  for (let cote = 0; cote < 4; cote++) for (let k = 0; k < n; k++) {
    const c = surLeBord(n, cote, k, 0), o = 4 * (cote * n + k), eau = lieu.lit[c] === 1 || lieu.eau0[c] > 0.05;
    if (lieu.bati[c] || verse.has(c)) continue;
    if (lieu.niveauAval !== null && eau && fond[c] < lieu.niveauAval) { out[o] = -1; out[o + 1] = lieu.niveauAval - z0; continue; }
    let m = 0, sd = 0, sz = 0, sdd = 0, sdz = 0;
    for (let d = 0; d < K; d++) {
      const i = surLeBord(n, cote, k, d);
      if (lieu.bati[i]) continue;
      const z = fond[i] + lieu.eau0[i] - z0; m++; sd += d; sz += z; sdd += d * d; sdz += d * z;
    }
    const det = m * sdd - sd * sd, s = det > 0 ? (m * sdz - sd * sz) / det / pas : 0;
    // Un lit creusé à la main ondule : à pente presque nulle, une rivière sort quand même.
    out[o] = Math.min(1, eau && s > -3e-4 ? Math.max(s, 3e-4) : Math.max(0, s));
  }
  return out;
}

/** Les cases où un cours d'eau entre, et la part du débit que chacune reçoit. */
export class Versements {
  /** Par case : part / surface (1/m²), direction, rang de l'entrée. */
  readonly valeurs: Float32Array;
  /** L'onde la plus rapide que ces débits amènent (m/s), estimée. */
  vitesse = 0;
  readonly cases: { c: number; rang: number }[] = [];
  private debuts: number[] = [];
  private faits: number[] = [];
  private ondes: number[] = [];

  constructor(private lieu: Lieu) {
    if (lieu.entrees.length > ENTREES_MAX) throw new Error(`Trop de cours d’eau (${lieu.entrees.length}, ${ENTREES_MAX} au plus)`);
    lieu.entrees.forEach((e, rang) => { this.debuts.push(this.cases.length); for (const c of e.cases) if (!lieu.bati[c]) this.cases.push({ c, rang }); this.faits.push(-1); });
    this.debuts.push(this.cases.length);
    this.valeurs = new Float32Array(4 * Math.max(1, this.cases.length));
  }

  /**
   * Partage chaque débit comme le ferait un écoulement uniforme : l'eau monte au même niveau N dans toute la
   * section et passe en (N - fond)^5/3 / n. Rend vrai si quelque chose a bougé de plus de 2 %.
   */
  partager(debits: ArrayLike<number>, fond: Float32Array): boolean {
    const { pas } = this.lieu.grille, B = this.lieu.solB; let change = false;
    this.lieu.entrees.forEach((e: Entree, r) => {
      const a = this.debuts[r], b = this.debuts[r + 1], Q = Math.max(1e-3, debits[r] ?? e.debitBase);
      if (b === a || (this.faits[r] > 0 && Math.abs(Q / this.faits[r] - 1) < 0.02)) return;
      this.faits[r] = Q; change = true;
      let bas = Infinity;
      for (let k = a; k < b; k++) bas = Math.min(bas, fond[this.cases[k].c]);
      const passe = (N: number, k: number) => { const c = this.cases[k].c; return Math.max(0, N - fond[c]) ** (5 / 3) / Math.max(0.01, B[4 * c]) * pas; };
      const debit = (N: number) => { let s = 0; for (let k = a; k < b; k++) s += passe(N, k); return s * Math.sqrt(3e-3); };
      let l = bas, h = bas + 0.1;
      while (debit(h) < Q && h < bas + 60) h += h - bas;
      for (let i = 0; i < 40; i++) { const m = (l + h) / 2; if (debit(m) < Q) l = m; else h = m; }
      let aire = 0; for (let k = a; k < b; k++) aire += Math.max(0, h - fond[this.cases[k].c]) * pas;
      this.ondes[r] = Q / Math.max(aire, 1e-3) + Math.sqrt(9.81 * (h - bas));
      const total = debit(h) / Math.sqrt(3e-3), d = Math.hypot(...e.direction) || 1;
      for (let k = a; k < b; k++) this.valeurs.set([passe(h, k) / total / (pas * pas), e.direction[0] / d, e.direction[1] / d, r], 4 * k);
    });
    if (change) this.vitesse = Math.min(20, Math.max(0, ...this.ondes.filter(Number.isFinite)));
    return change;
  }
}
