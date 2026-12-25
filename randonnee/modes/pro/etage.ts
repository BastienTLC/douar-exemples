// Un étage du relief : une grille d'altitudes centrée sur la vue, et ce qu'on en tire une fois pour toutes sur le GPU.
//   altitudes  r32float     altitude codée (altitudes.ts), rangée 0 au sud
//   pente      rgba16float  dérivées vers x et y (Horn, 3 × 3), part du ciel visible, 1 si tout a été lu à cette maille
// Il ne se refait que si la vue s'éloigne ou si un groupe de tuiles arrive, et seulement là où ça change.

import { DECALAGE, GROUPE, Grille, type Lecteur, NOEUDS } from './altitudes';

export const PLEIN_WGSL = /* wgsl */ `
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0); }`;
export const ALTITUDE_WGSL = /* wgsl */ `
fn lireCode(t: texture_2d<f32>, p: vec2i) -> f32 { return textureLoad(t, clamp(p, vec2i(0), vec2i(textureDimensions(t)) - 1), 0).x; }
fn alt(t: texture_2d<f32>, p: vec2i) -> f32 { return abs(lireCode(t, p)) - ${DECALAGE}.0; }`;

/** Rayon (nœuds) des creux : ce qui change autour d'un groupe arrivé. */
const PORTEE = 48;
const PENTE = /* wgsl */ `${PLEIN_WGSL}${ALTITUDE_WGSL}
@group(0) @binding(0) var z: texture_2d<f32>;
@group(0) @binding(1) var<uniform> pas: vec4f;
@fragment fn fs(@builtin(position) f: vec4f) -> @location(0) vec4f {
  // Une cible se remplit depuis sa rangée 0, qui est chez nous au sud : pos.y est directement la rangée.
  let p = vec2i(f.xy); var h: array<f32, 9>; var lu = 1.0;
  for (var k = 0; k < 9; k++) { let c = lireCode(z, p + vec2i(k % 3 - 1, k / 3 - 1)); h[k] = abs(c); lu = min(lu, step(0.0, c)); }
  let g = vec2f(2.0 * (h[5] - h[3]) + h[8] - h[6] + h[2] - h[0], 2.0 * (h[7] - h[1]) + h[8] - h[2] + h[6] - h[0]) / (8.0 * pas.x);
  // La part du ciel : l'horizon dans 12 directions, tournées d'un nœud à l'autre pour ne pas dessiner d'étoile.
  let z0 = h[4] + 0.6 - ${DECALAGE}.0; let n = normalize(vec3f(-g, 1.0)); let tour = f32((p.x & 1) + 2 * (p.y & 1)) * 0.1309; var ciel = 0.0;
  for (var a = 0; a < 12; a++) {
    let t = f32(a) * 0.5235988 + tour; let d = vec2f(cos(t), sin(t)); var s = 0.0;
    for (var r = 1.5; r < ${PORTEE}.0; r *= 1.75) { let q = (alt(z, p + vec2i(round(d * r))) - z0) / (r * pas.x); s = max(s, q / sqrt(1.0 + q * q)); }
    ciel += 1.0 - s;
  }
  return vec4f(g, ciel / 12.0, lu);
}`;

/** Les tuyaux communs aux étages. */
export interface Outils { device: GPUDevice; dispos: GPUBindGroupLayout; pente: GPURenderPipeline }
export async function outiller(device: GPUDevice): Promise<Outils> {
  const F = GPUShaderStage.FRAGMENT, dispos = device.createBindGroupLayout({ label: 'pro pente', entries: [{ binding: 0, visibility: F, texture: { sampleType: 'unfilterable-float' } }, { binding: 1, visibility: F, buffer: {} }] });
  const module = device.createShaderModule({ label: 'pro pente', code: PENTE });
  return { device, dispos, pente: await device.createRenderPipelineAsync({ label: 'pro pente', layout: device.createPipelineLayout({ bindGroupLayouts: [dispos] }), vertex: { module }, fragment: { module, targets: [{ format: 'rgba16float' }] } }) };
}

export class Etage {
  readonly g: Grille; readonly altitudes: GPUTexture; readonly pente: GPUTexture;
  /** Change dès que les altitudes changent : ce qui en dépend se refait. */
  version = 0;
  /** Altitude la plus haute, pour arrêter un rayon. */
  haut = 0;
  private pas: GPUBuffer; private groupe: GPUBindGroup; private vue: GPUTextureView; private sale: [number, number, number, number] | null = null;
  /** Groupes incomplets, à reboucher quand l'étage grossier se précise. */
  private trous = new Set<number>(); private recus = new Set<number>(); private fini = false;

  constructor(private o: Outils, private lecteur: Lecteur, niveau: number, cote: number, private gros: Etage | null, private change: () => void) {
    const d = o.device, g = (this.g = new Grille(niveau, cote)), T = GPUTextureUsage;
    this.altitudes = d.createTexture({ label: `pro altitudes ${niveau}`, size: [g.n, g.n], format: 'r32float', usage: T.TEXTURE_BINDING | T.COPY_DST });
    this.pente = d.createTexture({ label: `pro pente ${niveau}`, size: [g.n, g.n], format: 'rgba16float', usage: T.TEXTURE_BINDING | T.RENDER_ATTACHMENT | T.COPY_SRC }); this.vue = this.pente.createView();
    this.pas = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); d.queue.writeBuffer(this.pas, 0, new Float32Array([g.pas, 0, 0, 0]));
    this.groupe = d.createBindGroup({ layout: o.dispos, entries: [{ binding: 0, resource: this.altitudes.createView() }, { binding: 1, resource: { buffer: this.pas } }] });
  }
  /** Part des groupes arrivés, 0 à 1. */
  get part() { return this.recus.size / this.g.cote ** 2; }

  /** Recentre la grille si la vue s'en est éloignée, et demande ce qui manque, le plus proche d'abord. */
  suivre(x: number, y: number) {
    const g = this.g, c = g.cote; if (this.fini || !g.loin(x, y)) return;
    g.centrer(x, y); g.code.fill(-DECALAGE); this.trous.clear(); this.recus.clear(); const { gx, gy } = g, manque: [number, number, number][] = [], p = GROUPE * g.pas;
    for (let j = 0; j < c; j++) for (let i = 0; i < c; i++) {
      const z = this.lecteur.deja(g.niveau, gx + i, gy + j); this.poser(i, j, z);
      if (z === undefined) manque.push([i, j, Math.hypot(g.x0 + (i + 0.5) * p - x, g.y0 + (j + 0.5) * p - y)]);
    }
    this.envoyer(0, 0, g.n, g.n);
    const utile = () => !this.fini && g.gx === gx && g.gy === gy;
    for (const [i, j] of manque.sort((a, b) => a[2] - b[2])) this.lecteur.lire(g.niveau, gx + i, gy + j, utile).then((z) => { if (z === undefined || !utile()) return; this.poser(i, j, z); this.envoyer(i * GROUPE, j * GROUPE, NOEUDS, NOEUDS); }, (e) => { if (utile()) console.warn(String(e)); });
  }
  private poser(i: number, j: number, z: Float32Array | null | undefined) {
    const k = j * this.g.cote + i; this.g.poser(i, j, z, this.gros?.g ?? null); if (z !== undefined) this.recus.add(k);
    if (!z || z.some((v) => v !== v)) this.trous.add(k); else this.trous.delete(k);
  }
  /** L'étage grossier s'est précisé : les trous le suivent. */
  reboucher() {
    const g = this.g; if (!this.trous.size || !(g.x0 === g.x0)) return;
    for (const k of this.trous) { const i = k % g.cote, j = Math.floor(k / g.cote); this.poser(i, j, this.lecteur.deja(g.niveau, g.gx + i, g.gy + j)); this.envoyer(i * GROUPE, j * GROUPE, NOEUDS, NOEUDS); }
  }
  private envoyer(x: number, y: number, l: number, h: number) {
    const { n, code } = this.g; this.o.device.queue.writeTexture({ texture: this.altitudes, origin: [x, y] }, code, { offset: 4 * (y * n + x), bytesPerRow: 4 * n }, [l, h]);
    const s = this.sale, a = Math.max(0, x - PORTEE), b = Math.max(0, y - PORTEE), c = Math.min(n, x + l + PORTEE), e = Math.min(n, y + h + PORTEE);
    this.sale = s ? [Math.min(a, s[0]), Math.min(b, s[1]), Math.max(c, s[2]), Math.max(e, s[3])] : [a, b, c, e]; this.version++; this.change();
  }
  /** Refait pentes et creux là où les altitudes ont changé. */
  preparer(enc: GPUCommandEncoder) {
    const s = this.sale; if (!s) return; this.sale = null;
    let haut = 0; for (const v of this.g.code) if (Math.abs(v) > haut) haut = Math.abs(v); this.haut = haut - DECALAGE;
    const p = enc.beginRenderPass({ label: 'pro pente', colorAttachments: [{ view: this.vue, loadOp: 'load', storeOp: 'store' }] });
    p.setPipeline(this.o.pente); p.setBindGroup(0, this.groupe); p.setScissorRect(s[0], s[1], s[2] - s[0], s[3] - s[1]); p.draw(3); p.end();
  }
  /** Pour les mesures : tout l'étage est à refaire. */
  salir() { this.sale = [0, 0, this.g.n, this.g.n]; }
  detruire() { this.fini = true; this.altitudes.destroy(); this.pente.destroy(); this.pas.destroy(); }
}
