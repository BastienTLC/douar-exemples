// Le sol tel qu'il est dessiné. Les lignes de la station portent l'altitude du RGE ALTI ; la carte, elle, simplifie
// son relief avec la distance : jusqu'à 20 m d'écart au loin, moins d'un mètre de près. Ici on relit le relief chargé
// (`map.groundHeight`, sans GPU ni réseau) par petites tranches, et chaque objet reçoit son écart : ni flottant, ni
// enterré. Rien n'est recalculé quand le relief ne change plus.
import type { DouarMap } from '@parcelx/douar';
import type { Cadre, Passe, V3 } from '../types';

/** Temps donné au calage par image (ms). */
const TRANCHE = 0.2;
export interface Lot {
  /** x, y, z (Lambert 93 et RGE ALTI) à la suite. */
  xyz: Float64Array;
  /** Sol dessiné - z, par point (m). */
  ecart: Float32Array;
  /** Appelé après un tour complet qui a changé quelque chose. */
  surChange(ecart: Float32Array): void;
}

export class Sol implements Passe {
  visible = true;
  private lots: Lot[] = [];
  private lot = 0; private rang = 0; private change = false;
  /** Lots à relire avant de s'arrêter. */
  private reste = 0;
  private repos = false;

  constructor(readonly map: DouarMap) { map.on('idle', this.auRepos); map.on('move', this.bouge); }
  private auRepos = () => { this.repos = true; this.reste = this.lots.length; };
  private bouge = () => { this.repos = false; };
  /** Une image de plus tant que le dernier tour n'est pas fini. */
  get anime() { return this.repos && this.reste > 0; }

  suivre(xyz: Float64Array, surChange: Lot['surChange']): Lot {
    const l: Lot = { xyz, ecart: new Float32Array(xyz.length / 3), surChange };
    // Tout de suite une première fois : un objet neuf ne doit pas sauter.
    for (let i = 0; i < l.ecart.length; i++) this.relire(l, i);
    surChange(l.ecart); this.lots.push(l); this.reste = this.lots.length;
    return l;
  }
  oublier(l: Lot | null) { const i = l ? this.lots.indexOf(l) : -1; if (i >= 0) { this.lots.splice(i, 1); this.lot = this.rang = 0; this.change = false; } }

  private relire(l: Lot, i: number) {
    const z = this.map.groundHeight(l.xyz[3 * i], l.xyz[3 * i + 1]); if (z === null) return false;
    const e = z - l.xyz[3 * i + 2], v = Math.abs(e) > 60 ? 0 : e;
    if (Math.abs(v - l.ecart[i]) < 0.12) return false;
    l.ecart[i] = v; return true;
  }
  preparer(_: Cadre) {
    if (!this.lots.length || (this.repos && this.reste <= 0)) return;
    const fin = performance.now() + TRANCHE;
    for (let n = 0; ; n++) {
      if ((n & 15) === 15 && performance.now() > fin) return;
      const l = this.lots[this.lot];
      if (this.rang < l.ecart.length) { if (this.relire(l, this.rang)) this.change = true; this.rang++; continue; }
      if (this.change) l.surChange(l.ecart);
      this.change = false; this.rang = 0; this.lot = (this.lot + 1) % this.lots.length;
      if (--this.reste <= 0 && this.repos) return;
    }
  }

  /** Altitude du sol dessiné ; `defaut` là où il n'est pas chargé. */
  z(x: number, y: number, defaut: number) { const z = this.map.groundHeight(x, y); return z === null || Math.abs(z - defaut) > 60 ? defaut : z; }
  detruire() { this.map.off('idle', this.auRepos); this.map.off('move', this.bouge); this.lots = []; }
}

/** Vrai si le relief passe devant le point (vu de l'œil), à `marge` mètres près. Un lancer de rayon sur le relief chargé. */
export function masque(map: DouarMap, oeil: V3, x: number, y: number, z: number, marge: number) {
  const dx = oeil[0] - x, dy = oeil[1] - y, dz = oeil[2] - z, d = Math.hypot(dx, dy, dz);
  for (let s = Math.max(12, d * 0.006); s < d; s *= 1.22) {
    const t = s / d, h = z + dz * t; if (h > 4850) return false;
    const g = map.groundHeight(x + dx * t, y + dy * t);
    if (g !== null && g > h + marge) return true;
  }
  return false;
}
