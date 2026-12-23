// Combien de tours de calcul tiennent dans le temps de GPU accordé ? L'appareil est celui de la carte, sans
// chronomètre : on ne mesure que le temps qui sépare un envoi de sa fin, rendu compris. Le coût d'un tour s'en
// déduit par la pente : on fait un peu varier le nombre de tours, et on regarde ce que cela change.

export class Cadence {
  /** Coût estimé d'un tour (ms). */
  cout: number;
  private x = 0; private y = 0; private xx = 0; private xy = 0; private w = 0;
  private fini = 0; private phase = 0; private dernier = 1;

  constructor(cout: number) { this.cout = cout; }

  tours(budgetMs: number, max: number): number {
    const N = budgetMs / Math.max(0.02, this.cout) * [1, 0.8, 1, 1.15][this.phase++ & 3];
    return this.dernier = Math.max(1, Math.min(max, Math.round(Math.min(N, this.dernier * 1.5 + 1))));
  }

  /** À appeler juste après l'encodage : l'envoi suit dans la même tâche, la mesure part à la fin de celle-ci. */
  mesurer(queue: GPUQueue, tours: number) {
    queueMicrotask(() => {
      const t0 = performance.now();
      void queue.onSubmittedWorkDone().then(() => { const t = performance.now(), ms = t - Math.max(t0, this.fini); this.fini = t; if (ms < 250) this.noter(tours, ms); }).catch(() => {});
    });
  }

  private noter(n: number, ms: number) {
    const a = 0.96;
    this.w = this.w * a + 1; this.x = this.x * a + n; this.y = this.y * a + ms; this.xx = this.xx * a + n * n; this.xy = this.xy * a + n * ms;
    if (this.w < 6) return;
    const mx = this.x / this.w, my = this.y / this.w, v = this.xx / this.w - mx * mx, moyen = my / mx;
    // Trop peu de variation pour une pente : le temps moyen par tour, rendu compris, est une borne sûre.
    const c = v > 0.004 * mx * mx && v > 0.05 ? (this.xy / this.w - mx * my) / v : moyen;
    const vise = Math.min(moyen, Math.max(0.15 * moyen, c));
    this.cout += 0.08 * (vise - this.cout);
  }
}
