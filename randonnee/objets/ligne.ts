// Une ligne posée sur le relief, ou des milliers. Les points sont rangés par blocs de 64 : une boule autour de chacun dit
// s'il est à l'écran, assez près, et combien de points suffisent (un sur 2, 4… quand ils tombent dans le même pixel).
//
// Pourquoi pas les couches `line` du SDK : elles sont peintes avec l'image de la carte, donc prises dans sa brume et son
// ombrage, sans liseré ni sens de marche, et rien n'y dit ce que cache une crête. Ici `map.groundHeight` rend au
// centimètre la hauteur du maillage DESSINÉ (0,6 µs par point) : après chaque arrivée de tuiles les blocs visibles sont
// recalés par tranches, et le trait suit le niveau de détail sans flotter ni s'enfoncer.
import type { Cadre, Passe, V3 } from '../types';
import { MELANGE, type Socle } from './commun';
import { BLOC, DEBUT, DECALE, INCONNU, LIGNE_WGSL } from './ligne-wgsl';

/** Temps de recalage par image (ms), immobile et en mouvement, écart entre deux points dessinés (px CSS), plages au plus par image. */
const TRANCHE = 0.5, TRANCHE_MVT = 0.12, SERRE = 3.2, PLAGES = 240;

export interface Trait {
  /** x, y, z (Lambert 93, NaN permis) à la suite. */
  ligne: Float64Array;
  /** Abscisse par point ; calculée au sol sinon. */
  cum?: Float64Array;
  /** Teinte + 1 (0 : celle de la passe) et bits de ligne-wgsl, par point ; le morceau qui part du point. */
  info?: (i: number) => number;
}
export interface Look { coeur: number; bord: number; tCoeur: number; tBord: number; tFaite: number; chevrons: boolean; cache: boolean; opacite: number }

export interface Outils { bord: GPURenderPipeline; coeur: GPURenderPipeline; chevron: GPURenderPipeline; g1: GPUBindGroupLayout }
export async function outilsLigne(s: Socle): Promise<Outils> {
  const d = s.m.device, V = GPUShaderStage.VERTEX, F = GPUShaderStage.FRAGMENT;
  const g1 = d.createBindGroupLayout({ label: 'ligne', entries: [{ binding: 0, visibility: V | F, buffer: {} }, { binding: 1, visibility: V | F, buffer: {} }, { binding: 2, visibility: V, buffer: { type: 'read-only-storage' } }, { binding: 3, visibility: V, buffer: { type: 'read-only-storage' } }] });
  const module = d.createShaderModule({ label: 'ligne', code: LIGNE_WGSL }), layout = d.createPipelineLayout({ bindGroupLayouts: [s.m.disposition, g1] });
  const faire = (n: string) => d.createRenderPipelineAsync({ label: `ligne ${n}`, layout, vertex: { module, entryPoint: `vs${n}` }, fragment: { module, entryPoint: `fs${n}`, targets: [{ format: s.m.format, blend: MELANGE }] }, primitive: { topology: 'triangle-strip' } });
  const [bord, coeur, chevron] = await Promise.all([faire('Bord'), faire('Coeur'), faire('Chevron')]); return { bord, coeur, chevron, g1 };
}

export class PasseLigne implements Passe {
  visible = true;
  /** Longueur totale (m) et points posés. */
  longueur = 0; n = 0;
  private monde = new Float64Array(0); private f = new Float32Array(0); private k = new Uint32Array(0); private src = new Uint32Array(0);
  /** Par bloc : centre x, y, z et rayon ; pas moyen entre deux points (m). */
  private boules = new Float64Array(0); private pas = new Float32Array(0); private nb = 0; private traits = new Int32Array(0);
  private points: GPUBuffer | null = null; private infos: GPUBuffer | null = null; private groupe: GPUBindGroup | null = null;
  private reglage: GPUBuffer; private r = new Float32Array(12);
  /** Ce que cette image dessine : début, nombre, par plage. */
  private plages = new Uint32Array(2 * PLAGES); private np = 0;
  /** Recalage : blocs visibles, où l'on en est, tour à refaire. */
  private vus = new Int32Array(0); private nv = 0; private rang = 0; private reste = 0; private relief = -1;
  private desabonner: () => void;

  constructor(private s: Socle, private o: Outils, private nom: string, public look: Look) {
    this.reglage = s.m.device.createBuffer({ label: `${nom} : réglage`, size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.r[3] = -1;
    this.desabonner = s.m.surOrigine(() => this.placer());
  }

  /** Remplace toutes les lignes. `serre` : au plus tant de mètres entre deux points posés. */
  poser(traits: Trait[], serre: number) {
    this.points?.destroy(); this.infos?.destroy(); this.points = this.infos = this.groupe = null; this.n = this.nb = this.nv = 0; this.longueur = 0;
    let n = 0; const comptes = traits.map((t) => { const L = t.ligne; let c = 1; for (let i = 3; i < L.length; i += 3) c += Math.max(1, Math.ceil(Math.hypot(L[i] - L[i - 3], L[i + 1] - L[i - 2]) / serre)); return c; });
    traits.forEach((t, i) => { if (t.ligne.length >= 6) n += Math.ceil((comptes[i] + 1) / BLOC) * BLOC; });
    if (!n) { this.s.m.redessiner(); return; }
    this.n = n; this.nb = n / BLOC; this.monde = new Float64Array(3 * n); this.f = new Float32Array(4 * n); this.k = new Uint32Array(n + 1); this.src = new Uint32Array(n); this.boules = new Float64Array(4 * this.nb); this.pas = new Float32Array(this.nb); this.vus = new Int32Array(this.nb); this.traits = new Int32Array(this.nb);
    const M = this.monde, F = this.f, K = this.k, Q = this.src; let j = 0;
    for (const [rang, t] of traits.entries()) {
      const L = t.ligne; if (L.length < 6) continue;
      let s = t.cum ? t.cum[0] : 0; const debut = j;
      const mettre = (x: number, y: number, z: number, a: number, q: number, i: number) => { Q[j] = i; M[3 * j] = x; M[3 * j + 1] = y; M[3 * j + 2] = z; F[4 * j + 3] = a; K[j++] = q; };
      mettre(L[0], L[1], L[2], s, (t.info?.(0) ?? 0) | DEBUT, 0);
      for (let i = 1; i < L.length / 3; i++) {
        const a = 3 * i - 3, b = 3 * i, l = Math.hypot(L[b] - L[a], L[b + 1] - L[a + 1]), m = Math.max(1, Math.ceil(l / serre)), s1 = t.cum ? t.cum[i] : s + l, q = t.info?.(i - 1) ?? 0; if (j > debut) { K[j - 1] = q | (K[j - 1] & DEBUT); Q[j - 1] = i - 1; }
        for (let e = 1; e <= m; e++) { const u = e / m; mettre(L[a] + (L[b] - L[a]) * u, L[a + 1] + (L[b + 1] - L[a + 1]) * u, L[a + 2] + (L[b + 2] - L[a + 2]) * u, s + (s1 - s) * u, q, i - 1); }
        s = s1;
      }
      // Le reste du bloc répète l'arrivée : des morceaux nuls, jamais dessinés.
      const z = j - 1; do mettre(M[3 * z], M[3 * z + 1], M[3 * z + 2], s, 0, L.length / 3 - 1); while (j % BLOC); this.traits.fill(rang, debut / BLOC, j / BLOC);
      this.longueur = Math.max(this.longueur, s);
    }
    K[n] = DEBUT;
    for (let b = 0; b < this.nb; b++) {
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, l = 0, c = 0;
      for (let i = b * BLOC; i <= Math.min(n - 1, (b + 1) * BLOC); i++) {
        const x = M[3 * i], y = M[3 * i + 1], z = M[3 * i + 2]; if (i === (b + 1) * BLOC && K[i] & DEBUT) break;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); if (z === z) { z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
        if (i > b * BLOC) { const d = Math.hypot(x - M[3 * i - 3], y - M[3 * i - 2]); if (d > 0) { l += d; c++; } }
      }
      if (z0 > z1) { z0 = 0; z1 = 3000; } this.boules.set([(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + 40], 4 * b); this.pas[b] = c ? l / c : 1;
    }
    const d = this.s.m.device, creer = (label: string, size: number) => d.createBuffer({ label: `${this.nom} : ${label}`, size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.points = creer('points', 16 * n); this.infos = creer('infos', 4 * (n + 1));
    this.groupe = d.createBindGroup({ layout: this.o.g1, entries: [this.s.teintes, this.reglage, this.points, this.infos].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    this.placer(); this.reste = 2;
  }
  /** Change les teintes et les tirets d'un trait seul, sans toucher à la géométrie. */
  teinter(info: (i: number) => number) {
    if (!this.infos) return; const K = this.k, Q = this.src; for (let i = 0; i < this.n; i++) K[i] = info(Q[i]) | (K[i] & (DEBUT | INCONNU));
    this.s.m.device.queue.writeBuffer(this.infos, 0, K as Uint32Array<ArrayBuffer>); this.s.m.redessiner();
  }
  /** Tout récrire : ligne neuve, ou origine déplacée. */
  private placer() {
    if (!this.points) return; const [ox, oy] = this.s.origine, M = this.monde, F = this.f, K = this.k;
    for (let i = 0; i < this.n; i++) { const z = this.s.m.map.groundHeight(M[3 * i], M[3 * i + 1]) ?? M[3 * i + 2]; F[4 * i] = M[3 * i] - ox; F[4 * i + 1] = M[3 * i + 1] - oy; if (z === z) { F[4 * i + 2] = z; K[i] &= ~INCONNU; } else { F[4 * i + 2] = 0; K[i] |= INCONNU; } }
    this.s.m.device.queue.writeBuffer(this.points, 0, F as Float32Array<ArrayBuffer>); this.s.m.device.queue.writeBuffer(this.infos!, 0, K as Uint32Array<ArrayBuffer>); this.s.m.redessiner();
  }
  private recaler() {
    if (this.relief !== this.s.relief) { this.relief = this.s.relief; this.reste = 2; }
    if (this.reste <= 0 || !this.nv) return;
    const fin = performance.now() + (this.s.bouge ? TRANCHE_MVT : TRANCHE), M = this.monde, F = this.f, K = this.k, map = this.s.m.map, q = this.s.m.device.queue;
    for (;;) {
      if (this.rang >= this.nv) { this.rang = 0; if (--this.reste <= 0) return; }
      const b = this.vus[this.rang++], a = b * BLOC; let change = false, connu = false;
      for (let i = a; i < a + BLOC; i++) { const z = map.groundHeight(M[3 * i], M[3 * i + 1]); if (z === null) continue; if (K[i] & INCONNU) { K[i] &= ~INCONNU; connu = true; } if (Math.abs(z - F[4 * i + 2]) > 0.05) { F[4 * i + 2] = z; change = true; } }
      if (change || connu) q.writeBuffer(this.points!, 16 * a, F as Float32Array<ArrayBuffer>, 4 * a, 4 * BLOC);
      if (connu) q.writeBuffer(this.infos!, 4 * a, K as Uint32Array<ArrayBuffer>, a, BLOC);
      if (performance.now() > fin) break;
    }
    this.s.relancer();
  }
  /** Mètres déjà faits ; null : rien. */
  avancer(m: number | null) { this.r[3] = m ?? -1; this.s.m.redessiner(); }

  preparer(_: Cadre) {
    this.np = 0; if (!this.points) return;
    const s = this.s, B = this.boules, o = s.oeil, f = s.f, d = s.d, h = s.h, P = this.plages, nx = Math.hypot(1, s.tx), ny = Math.hypot(1, s.ty), portee = s.portee; let nv = 0, np = 0, suite = -1;
    for (let b = 0; b < this.nb; b++) {
      const X = B[4 * b] - o[0], Y = B[4 * b + 1] - o[1], Z = B[4 * b + 2] - o[2], R = B[4 * b + 3], w = X * f[0] + Y * f[1] + Z * f[2];
      if (w < -R || Math.abs(X * d[0] + Y * d[1]) > w * s.tx + R * nx || Math.abs(X * h[0] + Y * h[1] + Z * h[2]) > w * s.ty + R * ny || Math.hypot(X, Y) - R > portee) continue;
      this.vus[nv++] = b; if (np >= PLAGES) continue;
      const e = (SERRE * Math.max(1, Math.hypot(X, Y, Z) - R) * s.pix) / this.pas[b], k = e < 2 ? 0 : Math.min(6, Math.floor(Math.log2(e))), i0 = ((k << DECALE) | ((b * BLOC) >> k)) >>> 0;
      if (i0 === suite) P[2 * np - 1] += BLOC >> k; else { P[2 * np] = i0; P[2 * np + 1] = BLOC >> k; np++; } suite = i0 + (BLOC >> k);
    }
    this.nv = nv; this.np = np; this.recaler();
    const r = this.r, l = this.look; r[0] = l.coeur; r[1] = l.bord; r[2] = l.cache ? 1 : 0; r[4] = l.tCoeur; r[5] = l.tBord; r[6] = l.tFaite; r[7] = l.chevrons ? 1 : 0; r[8] = portee; r[9] = l.opacite;
    s.m.device.queue.writeBuffer(this.reglage, 0, r as Float32Array<ArrayBuffer>);
  }
  dessiner(_: Cadre, p: GPURenderPassEncoder) {
    if (!this.np) return; p.setBindGroup(1, this.groupe!); const P = this.plages;
    if (this.look.bord > 0) { p.setPipeline(this.o.bord); for (let i = 0; i < this.np; i++) p.draw(4, P[2 * i + 1], 0, P[2 * i]); }
    p.setPipeline(this.o.coeur); for (let i = 0; i < this.np; i++) p.draw(4, P[2 * i + 1], 0, P[2 * i]);
    if (this.look.chevrons) { p.setPipeline(this.o.chevron); for (let i = 0; i < this.np; i++) p.draw(4, P[2 * i + 1], 0, P[2 * i]); }
  }
  /** Le morceau dessiné le plus près d'un point de l'écran (px CSS) : distance, abscisse, trait, et le point visé. */
  trouver(sx: number, sy: number, tolerance: number): { d: number; s: number; trait: number; p: V3 } | null {
    if (!this.visible || !this.n) return null; const s = this.s, F = this.f, K = this.k, [ox, oy] = s.origine; let mieux: { d: number; s: number; trait: number; p: V3 } | null = null, d = tolerance;
    for (let v = 0; v < this.nv; v++) {
      const b = this.vus[v]; let ax = 0, ay = 0, aw = 0;
      for (let i = b * BLOC; i <= Math.min(this.n - 1, (b + 1) * BLOC); i++) {
        const k = 4 * i, ok = !(K[i] & INCONNU) && !(i === (b + 1) * BLOC && K[i] & DEBUT) && s.projeter(F[k] + ox, F[k + 1] + oy, F[k + 2]), [x, y, w] = s.p;
        if (ok && aw && i > b * BLOC) {
          const ux = x - ax, uy = y - ay, t = Math.max(0, Math.min(1, ((sx - ax) * ux + (sy - ay) * uy) / (ux * ux + uy * uy || 1))), e = Math.hypot(ax + ux * t - sx, ay + uy * t - sy);
          if (e < d) { d = e; const q = (t * aw) / (w + (aw - w) * t), a = k - 4, m = (c: number) => F[a + c] + (F[k + c] - F[a + c]) * q; mieux = { d, s: m(3), trait: this.traits[b], p: [m(0) + ox, m(1) + oy, m(2)] }; }
        }
        ax = x; ay = y; aw = ok ? w : 0;
      }
    }
    return mieux;
  }
  detruire() { this.desabonner(); this.points?.destroy(); this.infos?.destroy(); this.reglage.destroy(); }
}
