// La recherche de chemin : Theta* paresseux en 3D. Un A* dont chaque nœud peut avoir pour parent n'importe quel
// nœud qu'il voit : les chemins sont des lignes droites tendues, pas des escaliers.

import type { V3 } from '../types';
import { COUSSIN, type Champ } from './champ';

/** D'où l'on part : un point, ou toutes les hauteurs d'un décollage vertical à partir de `z`. */
export interface Bout { x: number; y: number; z: number; puits?: boolean }
/** Où l'on va : un point, ou une colonne à n'importe quelle hauteur permise au-dessus de `zbas` si `z` manque. */
export interface Cible { x: number; y: number; z?: number; zbas?: number }

export interface Chemin { points: V3[]; atteint: boolean; noeuds: number; cout: number; /** Distance (m) restante au but. */ reste: number }

interface Treillis { ox: number; oy: number; oz: number; nx: number; ny: number; nz: number; c: number; cz: number }

// Les 26 voisins.
const VOISINS: [number, number, number][] = [];
for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (i || j || k) VOISINS.push([i, j, k]);

export class Chercheur {
  private g = new Float32Array(0); private parent = new Int32Array(0); private dn = new Float32Array(0);
  /** Tour de recherche où le nœud a été vu : évite de tout effacer à chaque fois. 2t = ouvert, 2t + 1 = fermé. */
  private vu = new Int32Array(0); private tour = 0;
  private tasF = new Float32Array(1 << 16); private tasN = new Int32Array(1 << 16); private n = 0;
  /** Nœuds explorés depuis la création. */
  explores = 0;

  private empiler(f: number, id: number): void {
    if (this.n === this.tasF.length) {
      const a = new Float32Array(this.n * 2), b = new Int32Array(this.n * 2); a.set(this.tasF); b.set(this.tasN); this.tasF = a; this.tasN = b;
    }
    const F = this.tasF, N = this.tasN; let i = this.n++;
    while (i > 0) { const p = (i - 1) >> 1; if (F[p] <= f) break; F[i] = F[p]; N[i] = N[p]; i = p; }
    F[i] = f; N[i] = id;
  }
  private depiler(): number {
    const F = this.tasF, N = this.tasN, id = N[0], n = --this.n, f = F[n], q = N[n]; let i = 0;
    for (;;) { let e = 2 * i + 1; if (e >= n) break; if (e + 1 < n && F[e + 1] < F[e]) e++; if (F[e] >= f) break; F[i] = F[e]; N[i] = N[e]; i = e; }
    F[i] = f; N[i] = q;
    return id;
  }

  /** Réserve les tableaux à l'avance : la première reprise en vol n'a pas à les attendre. */
  reserver(n: number): void {
    if (this.g.length >= n) return;
    this.g = new Float32Array(n); this.parent = new Int32Array(n); this.dn = new Float32Array(n); this.vu = new Int32Array(n); this.tour = 0;
  }

  /** Une recherche sur un treillis. `budget` : nœuds au plus. */
  private chercher(ch: Champ, T: Treillis, a: Bout, b: Cible, marge: number, budget: number, ruse: number): Chemin {
    const N = T.nx * T.ny * T.nz, { c, cz, ox, oy, oz } = T;
    // Les départs sont des nœuds de plus, hors du treillis.
    const dep: V3[] = [], gd: number[] = [];
    if (a.puits) for (let z = a.z; ; z += 2 * cz) {
      const h = ch.haut(a.x, a.y), zz = Math.min(z, h);
      if (!ch.libre(a.x, a.y, zz, marge)) break;
      dep.push([a.x, a.y, zz]); gd.push(zz - a.z + ch.denivele(zz - a.z, zz - a.z));
      if (zz >= h) break;
    } else dep.push([a.x, a.y, a.z]), gd.push(0);
    this.reserver(N + 64);
    const g = this.g, parent = this.parent, dn = this.dn, vu = this.vu, t = ++this.tour, OUV = 2 * t, FER = OUV + 1;
    this.n = 0;
    const px = (s: number) => s >= N ? dep[s - N][0] : ox + ((s % T.nx) + 0.5) * c;
    const py = (s: number) => s >= N ? dep[s - N][1] : oy + ((((s / T.nx) | 0) % T.ny) + 0.5) * c;
    const pz = (s: number) => s >= N ? dep[s - N][2] : oz + (((s / (T.nx * T.ny)) | 0) + 0.5) * cz;
    const colonne = b.z === undefined, bz = b.z ?? 0, zbas = b.zbas ?? -1e9;
    const h = (x: number, y: number, z: number) => {
      const dx = x - b.x, dy = y - b.y;
      if (colonne) { const m = zbas - z; return Math.sqrt(dx * dx + dy * dy + (m > 0 ? m * m : 0)); }
      const dz = bz - z; return Math.sqrt(dx * dx + dy * dy + dz * dz) + (dz > 0 ? ch.denivele(dz, 1e9) : 0);
    };
    // Dégagement d'un nœud, lu une fois ; -1 s'il est interdit.
    const degage = (s: number, x: number, y: number, z: number) => {
      if (vu[s] >= OUV) return dn[s];
      const d = ch.libre(x, y, z, marge) ? ch.d(x, y, z) : -1;
      vu[s] = OUV; dn[s] = d; g[s] = Infinity;
      return d;
    };
    const LV = VOISINS.map(([i, j, k]) => Math.hypot(i * c, j * c, k * cz)), DV = VOISINS.map(([i, j, k]) => k * T.nx * T.ny + j * T.nx + i);
    const EV = VOISINS.map(([, , k], q) => ch.denivele(k * cz, LV[q]));

    let mieux = -1, hMieux = Infinity, noeuds = 0;
    const direct = (s: number): Chemin | null => {
      const x = px(s), y = py(s), z = pz(s), zb = colonne ? Math.min(ch.haut(b.x, b.y), Math.max(z, zbas)) : bz;
      const e = ch.cout(x, y, z, b.x, b.y, zb, marge);
      if (e < 0) return null;
      return { points: [...remonter(s), [b.x, b.y, zb]], atteint: true, noeuds, cout: g[s] + e, reste: 0 };
    };
    const remonter = (s: number): V3[] => { const r: V3[] = []; for (let q = s; ; q = parent[q]) { r.push([px(q), py(q), pz(q)]); if (q >= N) break; } return r.reverse(); };

    for (let q = 0; q < dep.length; q++) {
      const s = N + q; g[s] = gd[q]; vu[s] = FER; parent[s] = s;
      const [x, y, z] = dep[q], he = h(x, y, z); if (he < hMieux) { hMieux = he; mieux = s; }
      const ci = Math.floor((x - ox) / c), cj = Math.floor((y - oy) / c), ck = Math.floor((z - oz) / cz);
      for (let k = ck - 1; k <= ck + 1; k++) for (let j = cj - 1; j <= cj + 1; j++) for (let i = ci - 1; i <= ci + 1; i++) {
        if (i < 0 || j < 0 || k < 0 || i >= T.nx || j >= T.ny || k >= T.nz) continue;
        const v = (k * T.ny + j) * T.nx + i, vx = px(v), vy = py(v), vz = pz(v);
        if (degage(v, vx, vy, vz) < 0) continue;
        const e = ch.cout(x, y, z, vx, vy, vz, marge);
        if (e >= 0 && gd[q] + e < g[v]) { g[v] = gd[q] + e; parent[v] = s; this.empiler(g[v] + ruse * h(vx, vy, vz), v); }
      }
    }
    while (this.n > 0 && noeuds < budget) {
      const s = this.depiler();
      if (vu[s] === FER) continue;
      const x = px(s), y = py(s), z = pz(s), i = s % T.nx, r = (s / T.nx) | 0, j = r % T.ny, k = (r / T.ny) | 0;
      vu[s] = FER; noeuds++;
      // Le parent était supposé visible : on vérifie maintenant, une fois par nœud (c'est la paresse).
      let p = parent[s], c0 = ch.cout(px(p), py(p), pz(p), x, y, z, marge);
      if (c0 < 0 || g[p] + c0 > g[s] * 1.01 + 0.5) {
        let bg = c0 < 0 ? Infinity : g[p] + c0, bp = p, bc = c0;
        for (let q = 0; q < 26; q++) {
          const V = VOISINS[q], a1 = i + V[0], a2 = j + V[1], a3 = k + V[2];
          if (a1 < 0 || a2 < 0 || a3 < 0 || a1 >= T.nx || a2 >= T.ny || a3 >= T.nz) continue;
          const v = s + DV[q]; if (vu[v] !== FER || dn[v] < 0 || g[v] >= bg) continue;
          const e = ch.cout(px(v), py(v), pz(v), x, y, z, marge);
          if (e >= 0 && g[v] + e < bg) { bg = g[v] + e; bp = v; bc = e; }
        }
        if (bg === Infinity) continue;
        g[s] = bg; parent[s] = p = bp; c0 = bc;
      } else g[s] = g[p] + c0;
      const X = px(p), Y = py(p), Z = pz(p), Lp = Math.sqrt((x - X) ** 2 + (y - Y) ** 2 + (z - Z) ** 2), plat = c0 - ch.denivele(z - Z, Lp);
      const he = h(x, y, z); if (he < hMieux) { hMieux = he; mieux = s; }
      if (Math.abs(x - b.x) < 2.5 * c && Math.abs(y - b.y) < 2.5 * c && (colonne || Math.abs(z - bz) < 2.5 * cz)) { const f = direct(s); if (f) { this.explores += noeuds; return f; } }
      const ds = dn[s], es = ch.densite(ds);
      for (let q = 0; q < 26; q++) {
        const V = VOISINS[q], a1 = i + V[0], a2 = j + V[1], a3 = k + V[2];
        if (a1 < 0 || a2 < 0 || a3 < 0 || a1 >= T.nx || a2 >= T.ny || a3 >= T.nz) continue;
        const v = s + DV[q]; if (vu[v] === FER) continue;
        const vx = x + V[0] * c, vy = y + V[1] * c, vz = z + V[2] * cz, dv = degage(v, vx, vy, vz);
        if (dv < 0) continue;
        const L = LV[q];
        // La distance varie d'un mètre par mètre au plus : souvent, les deux bouts suffisent à garantir l'arête.
        if ((ds + dv - L) / 2 < marge && ch.cout(x, y, z, vx, vy, vz, marge) < 0) continue;
        const e = (L * (es + ch.densite(dv))) / 2, Lv = Math.sqrt((vx - X) ** 2 + (vy - Y) ** 2 + (vz - Z) ** 2);
        const parP = g[p] + (Lv * (plat + e)) / (Lp + L) + ch.denivele(vz - Z, Lv), parS = g[s] + e + EV[q];
        const n = parP < parS ? parP : parS;
        if (n < g[v] - 1e-3) { g[v] = n; parent[v] = parP < parS ? p : s; this.empiler(n + ruse * h(vx, vy, vz), v); }
      }
      // Longue recherche : le but est peut-être enfermé. Une petite inondation depuis lui le dit tout de suite.
      if (noeuds === 6000 && this.enferme(ch, T, b, marge)) budget = Math.min(budget, 12000);
    }
    this.explores += noeuds;
    return mieux < 0 ? { points: [[a.x, a.y, a.z]], atteint: false, noeuds, cout: Infinity, reste: hMieux } : { points: remonter(mieux), atteint: false, noeuds, cout: g[mieux], reste: hMieux };
  }

  private enferme(ch: Champ, T: Treillis, b: Cible, marge: number): boolean {
    const vus = new Set<number>(), file: number[] = [], ci = Math.floor((b.x - T.ox) / T.c), cj = Math.floor((b.y - T.oy) / T.c);
    const essai = (i: number, j: number, k: number) => {
      if (i < 0 || j < 0 || k < 0 || i >= T.nx || j >= T.ny || k >= T.nz) return;
      const s = (k * T.ny + j) * T.nx + i; if (vus.has(s)) return;
      if (!ch.libre(T.ox + (i + 0.5) * T.c, T.oy + (j + 0.5) * T.c, T.oz + (k + 0.5) * T.cz, marge)) return;
      vus.add(s); file.push(s);
    };
    const k0 = b.z === undefined ? 0 : Math.floor((b.z - T.oz) / T.cz) - 2, k1 = b.z === undefined ? T.nz - 1 : k0 + 4;
    for (let k = k0; k <= k1; k++) for (let j = cj - 2; j <= cj + 2; j++) for (let i = ci - 2; i <= ci + 2; i++) essai(i, j, k);
    for (let q = 0; q < file.length; q++) {
      if (file.length > 4000) return false;
      const s = file[q], i = s % T.nx, r = (s / T.nx) | 0, j = r % T.ny, k = (r / T.ny) | 0;
      for (const V of VOISINS) essai(i + V[0], j + V[1], k + V[2]);
    }
    return true;
  }

  /**
   * Le chemin de `a` à `b` : ligne droite si elle est bonne, sinon treillis lâche (4 m environ), puis treillis
   * fin autour des deux bouts si rien ne passe (sous un câble, entre deux façades).
   */
  relier(ch: Champ, a: Bout, b: Cible, o: { vite?: boolean } = {}): Chemin {
    const g = ch.m.grille, zb = b.z ?? Math.max(a.z, b.zbas ?? -1e9), L = Math.hypot(b.x - a.x, b.y - a.y, zb - a.z);
    // Les bouts imposés tiennent parfois la marge sans le coussin : on n'en demande pas plus au reste.
    const bouts = Math.min(ch.d(a.x, a.y, a.z), ch.d(b.x, b.y, zb)) - 0.01, marge = Math.max(ch.marge + 0.2, Math.min(ch.marge + COUSSIN, bouts));
    if (!a.puits || L < 1) {
      const c = ch.cout(a.x, a.y, a.z, b.x, b.y, zb, marge);
      if (c >= 0 && c < L * 1.05 + ch.denivele(zb - a.z, L)) return { points: [[a.x, a.y, a.z], [b.x, b.y, zb]], atteint: true, noeuds: 0, cout: c, reste: 0 };
    }
    const c = Math.max(1, Math.round(4 / g.pas)) * g.pas, cz = Math.max(1, Math.round(3 / g.pasZ)) * g.pasZ;
    const T: Treillis = { ox: 0, oy: 0, oz: 0, nx: Math.ceil(ch.X / c), ny: Math.ceil(ch.Y / c), nz: Math.max(1, Math.ceil(ch.toit / cz)), c, cz };
    const large = this.chercher(ch, T, a, b, marge, o.vite ? 40000 : 200000, o.vite ? 1.8 : 1.5);
    if (large.atteint) return large;
    // Rien au large : on affine, autour des deux bouts seulement, avec un coussin réduit.
    const R = 70, f = Math.min(g.pas, c), fz = Math.min(g.pasZ, cz), fin = Math.min(marge, ch.marge + 0.25);
    const x0 = Math.max(0, Math.min(a.x, b.x) - R), y0 = Math.max(0, Math.min(a.y, b.y) - R), x1 = Math.min(ch.X, Math.max(a.x, b.x) + R), y1 = Math.min(ch.Y, Math.max(a.y, b.y) + R);
    const F: Treillis = { ox: Math.floor(x0 / f) * f, oy: Math.floor(y0 / f) * f, oz: 0, nx: Math.ceil((x1 - x0) / f), ny: Math.ceil((y1 - y0) / f), nz: Math.max(1, Math.ceil(ch.toit / fz)), c: f, cz: fz };
    if (F.nx * F.ny * F.nz > 5e6) return large;
    const serre = this.chercher(ch, F, a, b, fin, o.vite ? 30000 : 100000, 1.8);
    return serre.atteint || serre.reste < large.reste ? serre : large;
  }
}
