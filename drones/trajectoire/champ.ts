// Le monde vu par le calcul de trajectoire : distance aux obstacles, plage de hauteur permise et coût du vol.
// Tout est LOCAL à la grille (x - x0, y - y0, z - z0), en mètres.

import type { Contraintes, FicheDrone, Monde, V3 } from '../types';
import { PORTEE } from '../monde/grille';
import { G, puissance } from '../vol/energie';

/** Ce dont le calcul a besoin (le fil ne reçoit pas le nuage de points, inutile ici et lourd). */
export type MondeCalcul = Pick<Monde, 'grille' | 'sol' | 'dessus' | 'nature'>;

/** Écart gardé en plus de la marge pendant la recherche : de quoi arrondir les virages sans la rogner. */
export const COUSSIN = 0.75;

export class Champ {
  /** Taille de la grille (m). */
  readonly X: number; readonly Y: number; readonly Z: number;
  /** Bord où l'on ne va pas : la carte s'arrête, on ne sait rien au-delà. */
  readonly bord: number;
  /** Altitudes mini et maxi permises, par case de deux colonnes sur deux (le pire des quatre). */
  zmin = new Float32Array(0); zmax = new Float32Array(0);
  /** Le plus haut plafond de la zone : borne le treillis de recherche. */
  toit = 0;
  marge = 5; vitesse = 10; accel = 3;
  private readonly lx: number; private readonly ly: number; private readonly cl: number;
  private poidsProche = 0; private refProche = 1;
  private montee = 1; private vMonte = 5; private vDescend = 3;

  constructor(readonly m: MondeCalcul) {
    const g = m.grille;
    this.X = g.nx * g.pas; this.Y = g.ny * g.pas; this.Z = g.nz * g.pasZ;
    this.bord = Math.max(2, g.pas);
    this.lx = Math.ceil(g.nx / 2); this.ly = Math.ceil(g.ny / 2); this.cl = g.pas * 2;
  }

  /** Règle les limites et le coût pour ces contraintes et cet appareil. */
  preparer(c: Contraintes, f: FicheDrone): void {
    const g = this.m.grille, n = this.lx * this.ly;
    if (this.zmin.length !== n) { this.zmin = new Float32Array(n); this.zmax = new Float32Array(n); }
    this.zmin.fill(-1e9); this.zmax.fill(1e9);
    this.toit = 0;
    for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
      const o = j * g.nx + i, l = (j >> 1) * this.lx + (i >> 1), s = this.m.sol[o] - g.z0, zone = c.zones ? c.zones[o] : 0;
      const haut = s + (zone ? Math.min(c.plafond, zone) : c.plafond) - 0.5;
      if (s + c.plancher > this.zmin[l]) this.zmin[l] = s + c.plancher;
      if (haut < this.zmax[l]) this.zmax[l] = haut;
      if (haut > this.toit) this.toit = haut;
      // Une zone déborde d'une colonne : une droite vérifiée tous les quatre mètres ne peut pas en couper le coin.
      if (zone) for (let b = Math.max(0, j - 1) >> 1; b <= Math.min(g.ny - 1, j + 1) >> 1; b++) for (let a = Math.max(0, i - 1) >> 1; a <= Math.min(g.nx - 1, i + 1) >> 1; a++) if (haut < this.zmax[b * this.lx + a]) this.zmax[b * this.lx + a] = haut;
    }
    this.marge = c.marge;
    this.vitesse = Math.max(1, Math.min(c.vitesse, f.vitesseMax));
    // Un multirotor accélère en s'inclinant : l'inclinaison borne aussi l'accélération.
    this.accel = Math.min(f.accelMax, G * Math.tan((Math.min(60, f.inclinaisonMax) * Math.PI) / 180));
    this.poidsProche = 6 * c.prudence;
    this.refProche = c.marge + 5 + 25 * c.prudence;
    // Un mètre de montée vaut combien de mètres à plat, en énergie ?
    this.montee = (f.masse * G) / 0.65 / (puissance(f, this.vitesse) / this.vitesse);
    this.vMonte = f.monteeMax; this.vDescend = f.descenteMax;
  }

  /** Distance (m) à l'obstacle le plus proche : comme `distance` de monde/grille, en repère local. */
  d(x: number, y: number, z: number): number {
    const g = this.m.grille, w = z / g.pasZ - 0.5;
    if (w < -0.5) return 0;
    if (w > g.nz - 0.5) return PORTEE;
    let u = x / g.pas - 0.5, v = y / g.pas - 0.5, t = w;
    const mu = g.nx - 1.0001, mv = g.ny - 1.0001, mt = g.nz - 1.0001;
    u = u < 0 ? 0 : u > mu ? mu : u; v = v < 0 ? 0 : v > mv ? mv : v; t = t < 0 ? 0 : t > mt ? mt : t;
    const i = u | 0, j = v | 0, k = t | 0, a = u - i, b = v - j, e = t - k, D = g.dist, L = g.nx, S = L * g.ny, o = k * S + j * L + i;
    const bas = (D[o] * (1 - a) + D[o + 1] * a) * (1 - b) + (D[o + L] * (1 - a) + D[o + L + 1] * a) * b;
    const haut = (D[o + S] * (1 - a) + D[o + S + 1] * a) * (1 - b) + (D[o + S + L] * (1 - a) + D[o + S + L + 1] * a) * b;
    return (bas * (1 - e) + haut * e) / 4;
  }

  /** Rang de la case des limites sous un point. */
  private cas(x: number, y: number): number {
    const i = Math.min(this.lx - 1, Math.max(0, (x / this.cl) | 0)), j = Math.min(this.ly - 1, Math.max(0, (y / this.cl) | 0));
    return j * this.lx + i;
  }
  bas(x: number, y: number): number { return this.zmin[this.cas(x, y)]; }
  haut(x: number, y: number): number { return this.zmax[this.cas(x, y)]; }

  /** Dans la carte, au-dessus du plancher et sous le plafond (ou la hauteur maxi de la zone). */
  permis(x: number, y: number, z: number): boolean {
    const b = this.bord;
    if (x < b || y < b || x > this.X - b || y > this.Y - b) return false;
    const l = this.cas(x, y);
    return z >= this.zmin[l] && z <= this.zmax[l];
  }
  libre(x: number, y: number, z: number, marge: number): boolean { return this.permis(x, y, z) && this.d(x, y, z) >= marge; }

  /** Altitude du sol, interpolée. */
  sol(x: number, y: number): number { return this.lire(this.m.sol, x, y); }
  private lire(carte: Float32Array, x: number, y: number): number {
    const g = this.m.grille, u = Math.min(g.nx - 1.0001, Math.max(0, x / g.pas - 0.5)), v = Math.min(g.ny - 1.0001, Math.max(0, y / g.pas - 0.5));
    const i = u | 0, j = v | 0, a = u - i, b = v - j, o = j * g.nx + i;
    return (carte[o] * (1 - a) + carte[o + 1] * a) * (1 - b) + (carte[o + g.nx] * (1 - a) + carte[o + g.nx + 1] * a) * b - g.z0;
  }
  /** Altitude du plus haut obstacle à moins de `r` mètres. */
  dessus(x: number, y: number, r = 0): number {
    const g = this.m.grille, n = Math.ceil(r / g.pas), ci = Math.floor(x / g.pas), cj = Math.floor(y / g.pas);
    let z = -1e9;
    for (let j = Math.max(0, cj - n); j <= Math.min(g.ny - 1, cj + n); j++) for (let i = Math.max(0, ci - n); i <= Math.min(g.nx - 1, ci + n); i++) {
      if (n && (i - ci) ** 2 + (j - cj) ** 2 > n * n + 1) continue;
      const h = this.m.dessus[j * g.nx + i]; if (h > z) z = h;
    }
    return z < -1e8 ? this.sol(x, y) : z - g.z0;
  }

  /** Ce que coûte un mètre parcouru à cette distance des obstacles : 1 au large, plus auprès d'eux. */
  densite(d: number): number { const q = 1 - d / this.refProche; return q > 0 ? 1 + this.poidsProche * q * q : 1; }

  /** Supplément (m) d'un dénivelé `dz` sur un segment de longueur L : énergie de montée, et temps perdu si la pente dépasse ce que l'appareil sait monter ou descendre à sa vitesse. */
  denivele(dz: number, L: number): number {
    if (dz > 0) { const t = (dz * this.vitesse) / this.vMonte - L; return dz * this.montee + (t > 0 ? t : 0); }
    const t = (-dz * this.vitesse) / this.vDescend - L;
    return t > 0 ? t : 0;
  }

  /** Coût du segment (m), ou -1 s'il passe à moins de `marge` d'un obstacle ou sort des limites. Avance par bonds sûrs (« sphere tracing »). */
  cout(ax: number, ay: number, az: number, bx: number, by: number, bz: number, marge: number): number {
    const dx = bx - ax, dy = by - ay, dz = bz - az, L = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (L < 1e-6) return this.libre(ax, ay, az, marge) ? 0 : -1;
    const min = 0.5 * Math.min(this.m.grille.pas, this.m.grille.pasZ), max = this.cl;
    let s = 0, c = 0, avant = 0, ds = 0;
    for (;;) {
      const f = s / L, x = ax + dx * f, y = ay + dy * f, z = az + dz * f;
      if (!this.permis(x, y, z)) return -1;
      const d = this.d(x, y, z);
      if (d < marge) return -1;
      const de = this.densite(d);
      if (s > 0) c += (ds * (de + avant)) / 2;
      if (s >= L) break;
      avant = de;
      ds = d - marge; ds = ds < min ? min : ds > max ? max : ds;
      if (s + ds > L) ds = L - s;
      s = s + ds >= L - 1e-9 ? L : s + ds;
    }
    return c + this.denivele(dz, L);
  }
  voit(a: V3, b: V3, marge: number): boolean { return this.cout(a[0], a[1], a[2], b[0], b[1], b[2], marge) >= 0; }

  /** Altitude la plus basse, à partir de `base`, au-dessus de laquelle tout est libre ; null si le plafond l'empêche. */
  auDessus(x: number, y: number, base: number, marge: number): number | null {
    const haut = this.haut(x, y), bas = Math.max(base, this.bas(x, y));
    if (bas > haut + 0.01 || !this.permis(x, y, haut)) return null;
    const cime = this.dessus(x, y, marge + this.m.grille.pas) + marge + this.m.grille.pasZ;
    let z = Math.min(haut, Math.max(bas, cime));
    if (this.d(x, y, z) < marge) { while (z < haut && this.d(x, y, z) < marge) z = Math.min(haut, z + 0.5); if (this.d(x, y, z) < marge) return null; }
    while (z > bas && this.d(x, y, Math.max(bas, z - 0.5)) >= marge) z = Math.max(bas, z - 0.5);
    return z;
  }

  vers(p: V3): V3 { const g = this.m.grille; return [p[0] - g.x0, p[1] - g.y0, p[2] - g.z0]; }
  monde(p: V3): V3 { const g = this.m.grille; return [p[0] + g.x0, p[1] + g.y0, p[2] + g.z0]; }
}
