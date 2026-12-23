// Ne demander au serveur que la zone. Le SDK choisit ses tuiles dans un CERCLE autour de la caméra : vu de loin, il
// en voudrait 80 par couche là où la zone en compte 25 à 30, et chaque tuile jamais visitée coûte des requêtes à
// l'IGN. Le SDK (0.9.2) n'a pas de réglage pour ça ; on se greffe donc sur les deux questions qu'il se pose avant
// chaque demande : « cette case est-elle en mer ? » (bâti, arbres, routes) et « ce relief est-il dans la brume ? ».
// Si une version future les renomme, rien ne casse : la carte retombe sur la portée courte du thème.

import type { DouarMap } from '@parcelx/douar';
import type { Grille } from '../types';

/** Origine des tuiles en ordonnée (Lambert 93), et la case de 500 m du bâti, des arbres et des routes. */
const ORIGINE = 6_000_000, CASE = 500, EN_MER = 1;
/** Relief gardé autour de la zone (m) : la brume y est pleine (`noye`, dans image-wgsl.ts). */
export const ABORDS = 130;

interface Mailles { cellOf(x: number, y: number): number; inFog(cam: number[], b: number[], z: number): boolean }
interface Noms { load(t: { l: number; x: number; y: number; state: string }): void }
type Boite = [number, number, number, number];

export class Sobre {
  /** Vrai si la greffe a pris. */
  readonly pris: boolean;
  private boite: Boite;
  private rendre: (() => void)[] = [];

  constructor(private map: DouarMap) {
    const m = map.meshes as unknown as Mailles, n = map.labels as unknown as Noms;
    this.boite = this.autour();
    this.pris = typeof m.cellOf === 'function' && typeof m.inFog === 'function';
    if (!this.pris) return;
    const dehors = (x0: number, y0: number, x1: number, y1: number, marge = 0) => { const b = this.boite; return x1 <= b[0] - marge || x0 >= b[2] + marge || y1 <= b[1] - marge || y0 >= b[3] + marge; };
    const cellOf = m.cellOf, inFog = m.inFog, load = n.load;
    m.cellOf = function (x, y) { const e = x * CASE, s = ORIGINE + y * CASE; return dehors(e, s, e + CASE, s + CASE) ? EN_MER : cellOf.call(this, x, y); };
    m.inFog = function (cam, b, z) { return dehors(b[0], b[1], b[2], b[3], ABORDS) || inFog.call(this, cam, b, z); };
    this.rendre.push(() => { m.cellOf = cellOf; m.inFog = inFog; });
    if (typeof load !== 'function') return;
    // Les noms : les rues de la zone, les eaux du canton ; ni la région ni le pays, noyés de toute façon.
    n.load = function (t) { const c = CASE * 2 ** (12 - t.l), e = t.x * c, s = ORIGINE + t.y * c; if (t.l < 8 || dehors(e, s, e + c, s + c)) { t.state = 'none'; return; } load.call(this, t); };
    this.rendre.push(() => { n.load = load; });
  }

  /** Avant tout calcul, ou en route vers un autre lieu : juste de quoi remplir l'écran. */
  private autour(r = 700): Boite {
    const c = this.map.camera, f = c.basis().fwd, sol = (this.map as unknown as { controls?: { groundZ?: number } }).controls?.groundZ ?? 0;
    const k = Math.min(3000, Math.max(0, c.pos[2] - sol) / Math.max(0.15, -f[2])), x = c.pos[0] + f[0] * k, y = c.pos[1] + f[1] * k;
    return [x - r, y - r, x + r, y + r];
  }

  /** À chaque image : la zone, tant qu'on la regarde ; sinon les abords du point regardé. */
  suivre(g: Grille | null) {
    const v = this.autour();
    if (g) {
      const cote = g.n * g.pas, z: Boite = [g.x0, g.y0, g.x0 + cote, g.y0 + cote];
      // Au-delà d'un kilomètre de la zone, c'est qu'on est parti ailleurs.
      if (v[0] < z[2] + 1000 && v[2] > z[0] - 1000 && v[1] < z[3] + 1000 && v[3] > z[1] - 1000) { this.boite = z; return; }
    }
    this.boite = v;
  }

  detruire() { for (const f of this.rendre) f(); }
}
