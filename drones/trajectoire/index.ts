// Le calcul de trajectoires sûres, dans un fil à part. La page n'utilise que ce fichier.

import type { Contraintes, FicheDrone, Mission, Monde, Trajectoire, V3 } from '../types';
import type { TrajectoireDetaillee } from './missions';
import type { Demande, Reponse } from './ouvrier';

export type { TrajectoireDetaillee } from './missions';
export type { Couverture } from './photos';
export { hauteurPour, resolutionA } from './releve';
export { PASSAGES_MAXI } from './passages';

interface Attente { ok(t: TrajectoireDetaillee): void; non(e: Error): void; avancer?(part: number): void }

export class Planificateur {
  private fil: Worker; private n = 0; private attentes = new Map<number, Attente>();

  constructor() {
    this.fil = new Worker(new URL('./ouvrier.ts', import.meta.url), { type: 'module' });
    this.fil.onmessage = (e: MessageEvent<Reponse>) => {
      const r = e.data, a = this.attentes.get(r.n); if (!a) return;
      if ('part' in r) { a.avancer?.(r.part); return; }
      this.attentes.delete(r.n);
      if ('fini' in r) a.ok(r.fini as TrajectoireDetaillee); else a.non(new Error(r.erreur));
    };
    this.fil.onerror = (e) => this.rompre(new Error(`Le calcul de trajectoire s'est arrêté : ${e.message || 'erreur inconnue'}`));
  }

  /** Copie le monde dans le fil (une fois par lieu). */
  charger(m: Monde): void { this.dire({ t: 'charger', m: { grille: m.grille, sol: m.sol, dessus: m.dessus, nature: m.nature } }); }

  /** Calcule une mission. Abandonnée par `signal` : la promesse est rejetée avec la raison du signal. */
  calculer(mission: Mission, c: Contraintes, f: FicheDrone, o: { signal?: AbortSignal; avancer?(part: number): void } = {}): Promise<TrajectoireDetaillee> {
    const n = ++this.n, s = o.signal;
    if (s?.aborted) return Promise.reject(s.reason);
    return new Promise<TrajectoireDetaillee>((ok, non) => {
      const arret = () => { if (!this.attentes.delete(n)) return; this.dire({ t: 'annuler', n }); non(s!.reason); };
      const fin = () => s?.removeEventListener('abort', arret);
      s?.addEventListener('abort', arret, { once: true });
      this.attentes.set(n, { ok: (t) => { fin(); ok(t); }, non: (e) => { fin(); non(e); }, avancer: o.avancer });
      this.dire({ t: 'calculer', n, mission, c, f });
    });
  }

  /** Des obstacles découverts : la copie du fil est corrigée. */
  decouvrir(pts: V3[]): void { if (pts.length) this.dire({ t: 'decouvrir', pts }); }

  /**
   * En vol : depuis (p, v), contourner ce qui vient d'être vu et reprendre `reste` plus loin que `s`. Les t, s
   * et wh de la trajectoire rendue repartent de zéro au point `p`.
   */
  rejoindre(p: V3, v: V3, reste: Trajectoire, s: number, c: Contraintes, f: FicheDrone): Promise<TrajectoireDetaillee> {
    const n = ++this.n;
    return new Promise((ok, non) => { this.attentes.set(n, { ok, non }); this.dire({ t: 'rejoindre', n, p, v, reste, s, c, f }); });
  }

  detruire(): void { this.fil.terminate(); this.rompre(new Error('Planificateur détruit.')); }

  private dire(d: Demande): void { this.fil.postMessage(d); }
  private rompre(e: Error): void { const l = [...this.attentes.values()]; this.attentes.clear(); for (const a of l) a.non(e); }
}
