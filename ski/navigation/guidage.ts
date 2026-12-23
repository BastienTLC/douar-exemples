// Suivre un trajet : où l'on en est, ce qui vient, et si l'on s'en est écarté.
//
// Un trajet de ski repasse au même endroit (au pied d'une remontée, sous elle, sur une piste déjà descendue). On ne
// cherche donc jamais « le point le plus proche du trajet », mais le plus proche DEVANT, dans ce qu'on a pu parcourir
// depuis la dernière mesure. Ailleurs, il faut être hors du trajet depuis un moment, et que le sens de marche concorde.

import type { Guidage, Position, Trajet } from '../types';
import { capDe, cumuler, ecart, poser, segmentDe, type Pose } from './ligne';

/** Écart toléré (m), plus l'imprécision ; secondes avant de le dire ; distance d'arrivée (m). */
const ECART = 45, PATIENCE = 8, ARRIVEE = 40;

export class Guide {
  /** m depuis le départ. */
  abscisse = 0;
  private cum: Float64Array; private fins: number[] = []; private instant = 0; private dehors = 0; private arrive = false;
  private p: Pose = { d: 0, s: 0, x: 0, y: 0, z: 0, seg: 0 };

  constructor(readonly trajet: Trajet) { this.cum = cumuler(trajet.ligne); const f = this.cum[this.cum.length - 1] / Math.max(1e-6, trajet.longueur); let s = 0; for (const t of trajet.troncons) this.fins.push((s += t.longueur) * f); }

  /** Le point du trajet le plus vraisemblable entre deux abscisses ; Infinity s'il n'y en a pas. */
  private chercher(x: number, y: number, a: number, b: number, cap: number | null, prevu: number): { d: number; s: number } {
    const L = this.trajet.ligne, C = this.cum, o = { d: Infinity, s: this.abscisse }; let val = Infinity;
    for (let k = segmentDe(C, Math.max(0, a)); k + 1 < C.length && C[k] <= b; k++) {
      const p = poser(L, C, k, x, y, this.p); if (p.s < a || p.s > b) continue;
      const v = p.d + 0.06 * Math.abs(p.s - prevu) + (cap === null ? 0 : 12 * (1 - Math.cos((ecart(cap, capDe(L, k)) * Math.PI) / 180))); if (v < val) { val = v; o.d = p.d; o.s = p.s; }
    }
    return o;
  }

  avancer(pos: Position): Guidage {
    const [x, y] = pos.point, total = this.cum[this.cum.length - 1], neuf = !this.instant, dt = neuf ? 0 : Math.max(0, (pos.instant - this.instant) / 1000), cap = pos.vitesse > 1.5 ? pos.cap : null; this.instant = pos.instant;
    const tolere = ECART + Math.min(40, pos.precision), va = pos.vitesse * dt;
    let q = this.chercher(x, y, this.abscisse - 40, this.abscisse + 60 + Math.max(va, 8 * dt) * 1.6, cap, this.abscisse + va);
    if (q.d > tolere) {
      this.dehors += neuf ? 0 : dt;
      // Retrouver le trajet plus loin (raccourci, trou du GPS) ; en arrière seulement si on y est vraiment revenu.
      if (neuf || this.dehors >= PATIENCE) { const g = this.chercher(x, y, 0, total, cap, this.abscisse); if (g.d < ECART * 0.7) q = g; }
    }
    if (q.d <= tolere) { this.dehors = 0; this.abscisse = Math.max(q.s, q.s > this.abscisse - 25 ? this.abscisse : 0); }
    const T = this.trajet.troncons, s = this.abscisse; let i = this.fins.findIndex((f) => s < f - 1); if (i < 0) i = T.length - 1;
    const reste = Math.max(0, this.fins[i] - s), l = this.fins[i] - (i ? this.fins[i - 1] : 0); let dureeReste = T[i].duree * Math.min(1, reste / Math.max(1, l)); for (let k = i + 1; k < T.length; k++) dureeReste += T[k].duree;
    if (total - s < ARRIVEE && q.d <= tolere) this.arrive = true;
    return { troncon: T[i], suivant: T[i + 1] ?? null, reste, resteTotal: Math.max(0, total - s), dureeReste, horsTrajet: !this.arrive && this.dehors >= PATIENCE, arrive: this.arrive };
  }
}
