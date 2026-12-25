// Les ombres portées, sans tirer un rayon par point. La lumière balaie la grille en lignes parallèles : chaque ligne
// avance d'un nœud en s'éloignant du soleil et porte la hauteur de l'ombre, qui descend avec lui et remonte sur chaque
// arête. Deux lectures par nœud au lieu de cent, et aucune crête sautée : l'heure se glisse au doigt, et une journée
// entière (`heures`) se cumule en une seconde.
//
//   marge   rg16float   altitude du sol moins celle de l'ombre (m, négative à l'ombre), distance à l'arête qui la fait (m)
//   heures  r16float    heures de soleil direct de la journée
// Une ombre qui vient de plus loin que l'étage fin entre par son bord, lue dans l'étage grossier.

import type { Etage } from './etage';
import { ALTITUDE_WGSL, PLEIN_WGSL } from './etage';
import type { Instant } from './geo';

/** Part du disque solaire visible : la pénombre s'élargit avec la distance à l'arête (demi-disque : 0,265°). */
export const JOUR_WGSL = /* wgsl */ `
fn jourDe(m: vec2f, demi: f32) -> f32 { let w = 0.35 + demi * m.y; return smoothstep(-w, w, m.x); }`;

const COMMUN = /* wgsl */ `${ALTITUDE_WGSL}${JOUR_WGSL}
struct Rayon {
  pente: f32, chute: f32, long: f32, n: f32,   // écart de côté, descente et longueur (m) pour un nœud d'avance ; nœuds
  parent: vec4f,                              // nœud (0, 0) dans l'étage grossier (0 à 1), un nœud, 1 s'il y en a un
  axe: f32, sens: f32, recul: f32, demi: f32,  // 1 : avance selon x ; +1 ou -1 ; première ligne ; pénombre par mètre
  heures: vec4f,
};
@group(0) @binding(0) var<uniform> R: Rayon;
@group(0) @binding(1) var z: texture_2d<f32>;`;
const BALAYER = /* wgsl */ `${COMMUN}
@group(0) @binding(2) var parent: texture_2d<f32>;
@group(0) @binding(3) var lisse: sampler;
@group(0) @binding(4) var lignes: texture_storage_2d<r32uint, write>;
@compute @workgroup_size(64) fn cs(@builtin(global_invocation_id) id: vec3u) {
  let n = i32(R.n); let k = f32(id.y * 64u + id.x) - R.recul; var h = -1e5; var d = 0.0; var entre = false;
  for (var i = 0; i < n; i++) {
    let c = k + R.pente * f32(i); if (c <= -1.0 || c >= R.n) { if (entre) { break; } continue; }
    let m = select(n - 1 - i, i, R.sens > 0.0); let a = i32(floor(c)); let ax = R.axe > 0.5;
    let sol = mix(alt(z, select(vec2i(a, m), vec2i(m, a), ax)), alt(z, select(vec2i(a + 1, m), vec2i(m, a + 1), ax)), c - f32(a));
    if (entre) { h -= R.chute; d += R.long; } else {
      entre = true;
      if (R.parent.w > 0.5) { let g = textureSampleLevel(parent, lisse, R.parent.xy + select(vec2f(c, f32(m)), vec2f(f32(m), c), ax) * R.parent.z, 0.0).xy; if (g.x < 1900.0) { h = sol - g.x; d = g.y; } }
    }
    textureStore(lignes, vec2i(i, i32(id.y * 64u + id.x)), vec4u(pack2x16float(vec2f(clamp(sol - h, -2000.0, 2000.0), d)), 0u, 0u, 0u));
    if (sol > h) { h = sol; d = 0.0; }
  }
}`;
const RENDRE = /* wgsl */ `${PLEIN_WGSL}${COMMUN}
@group(0) @binding(2) var lignes: texture_2d<u32>;
struct Sortie { @location(0) marge: vec4f, @location(1) heures: vec4f };
fn marge(p: vec2i) -> vec2f {
  let ax = R.axe > 0.5; let m = select(p.y, p.x, ax); let i = select(i32(R.n) - 1 - m, m, R.sens > 0.0); let k = f32(select(p.x, p.y, ax)) + R.recul - R.pente * f32(i); let a = i32(floor(k));
  return mix(unpack2x16float(textureLoad(lignes, vec2i(i, max(a, 0)), 0).x), unpack2x16float(textureLoad(lignes, vec2i(i, a + 1), 0).x), k - f32(a));
}
@fragment fn fs(@builtin(position) f: vec4f) -> @location(0) vec4f { return vec4f(marge(vec2i(f.xy)), 0.0, 1.0); }
@fragment fn fsHeures(@builtin(position) f: vec4f) -> Sortie { let m = marge(vec2i(f.xy)); return Sortie(vec4f(m, 0.0, 1.0), vec4f(jourDe(m, R.demi) * R.heures.x, 0.0, 0.0, 1.0)); }`;

const PAS = 256, PLACES = 16, RAD = Math.PI / 180;
/** Pénombre (m de hauteur par m de distance) pour un soleil à `haut` degrés. */
export const penombre = (haut: number) => 0.00465 / Math.cos(haut * RAD) ** 2;

export class Soleil {
  /** Ombres de l'instant, et heures de la journée (étage fin d'abord). */
  readonly marges: GPUTexture[]; heures: GPUTexture[] = [];
  private lignes: GPUTexture; private essais: GPUTexture[] = []; private uniforme: GPUBuffer; private u = new Float32Array((PAS / 4) * PLACES); private place = 0;
  private balais: GPUBindGroup[][] = []; private rendus: GPUBindGroup[] = []; private rien: GPUTexture;

  private constructor(private d: GPUDevice, private etages: Etage[], dispos: GPUBindGroupLayout[], private tuyaux: { cs: GPUComputePipeline; fs: GPURenderPipeline; heures: GPURenderPipeline }) {
    const T = GPUTextureUsage, n = etages[0].g.n;
    this.lignes = d.createTexture({ label: 'pro lignes de lumière', size: [n, 2 * n + 1], format: 'r32uint', usage: T.STORAGE_BINDING | T.TEXTURE_BINDING });
    this.rien = d.createTexture({ size: [1, 1], format: 'rg16float', usage: T.TEXTURE_BINDING });
    this.marges = this.cibles('marge', 'rg16float'); this.uniforme = d.createBuffer({ label: 'pro soleil', size: PAS * PLACES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const lisse = d.createSampler({ magFilter: 'linear', minFilter: 'linear' }), u = { buffer: this.uniforme, size: 64 }, sortie = this.lignes.createView();
    this.lier = (m) => etages.map((e, k) => d.createBindGroup({ layout: dispos[0], entries: [{ binding: 0, resource: u }, { binding: 1, resource: e.altitudes.createView() }, { binding: 2, resource: (m[k + 1] ?? this.rien).createView() }, { binding: 3, resource: lisse }, { binding: 4, resource: sortie }] }));
    this.balais[0] = this.lier(this.marges);
    this.rendus = etages.map((e) => d.createBindGroup({ layout: dispos[1], entries: [{ binding: 0, resource: u }, { binding: 1, resource: e.altitudes.createView() }, { binding: 2, resource: sortie }] }));
  }
  private lier: (marges: GPUTexture[]) => GPUBindGroup[];
  private cibles(nom: string, format: GPUTextureFormat) { return this.etages.map((e) => this.d.createTexture({ label: `pro ${nom}`, size: [e.g.n, e.g.n], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC })); }

  static async creer(d: GPUDevice, etages: Etage[]): Promise<Soleil> {
    const C = GPUShaderStage.COMPUTE, F = GPUShaderStage.FRAGMENT, u = (visibility: number): GPUBindGroupLayoutEntry => ({ binding: 0, visibility, buffer: { hasDynamicOffset: true } }), z = (visibility: number): GPUBindGroupLayoutEntry => ({ binding: 1, visibility, texture: { sampleType: 'unfilterable-float' } });
    const dispos = [
      d.createBindGroupLayout({ label: 'pro balayer', entries: [u(C), z(C), { binding: 2, visibility: C, texture: {} }, { binding: 3, visibility: C, sampler: {} }, { binding: 4, visibility: C, storageTexture: { format: 'r32uint' } }] }),
      d.createBindGroupLayout({ label: 'pro rendre', entries: [u(F), z(F), { binding: 2, visibility: F, texture: { sampleType: 'uint' } }] }),
    ];
    const a = d.createShaderModule({ label: 'pro balayer', code: BALAYER }), b = d.createShaderModule({ label: 'pro rendre', code: RENDRE }), l = (k: number) => d.createPipelineLayout({ bindGroupLayouts: [dispos[k]] }), plus = { srcFactor: 'one', dstFactor: 'one' } as const;
    const [cs, fs, heures] = await Promise.all([
      d.createComputePipelineAsync({ label: 'pro balayer', layout: l(0), compute: { module: a } }),
      d.createRenderPipelineAsync({ label: 'pro marge', layout: l(1), vertex: { module: b }, fragment: { module: b, entryPoint: 'fs', targets: [{ format: 'rg16float' }] } }),
      d.createRenderPipelineAsync({ label: 'pro heures', layout: l(1), vertex: { module: b }, fragment: { module: b, entryPoint: 'fsHeures', targets: [{ format: 'rg16float' }, { format: 'r16float', blend: { color: plus, alpha: plus } }] } }),
    ]);
    return new Soleil(d, etages, dispos, { cs, fs, heures });
  }
  /** Au début d'une image : les uniformes repartent de la première place. */
  debut() { this.place = 0; }
  /** Images de cumul possibles d'affilée dans une image. */
  get reste() { return Math.floor((PLACES - this.place) / this.etages.length); }

  /** Les ombres d'un soleil à `azGrille` (degrés, dans la grille) et `haut` degrés. */
  eclairer(enc: GPUCommandEncoder, azGrille: number, haut: number) { this.balayer(enc, azGrille, haut, 0, false, this.marges, 0); }
  /** Ajoute à la journée un instant de `heures` heures ; `premier` la remet à zéro. */
  cumuler(enc: GPUCommandEncoder, i: Instant, convergence: number, premier: boolean) {
    if (!this.essais.length) { this.essais = this.cibles('essai', 'rg16float'); this.balais[1] = this.lier(this.essais); }
    this.balayer(enc, i.az + convergence, i.haut, i.heures, premier, this.essais, 1);
  }
  /** Les textures du cumul, créées la première fois qu'on les demande. */
  journee(): GPUTexture[] { if (!this.heures.length) this.heures = this.cibles('heures', 'r16float'); return this.heures; }

  private balayer(enc: GPUCommandEncoder, az: number, haut: number, heures: number, premier: boolean, marges: GPUTexture[], jeu: number) {
    const sx = Math.sin(az * RAD), sy = Math.cos(az * RAD), ax = Math.abs(sx) >= Math.abs(sy), s = ax ? sx : sy, c = ax ? sy : sx, tan = Math.tan(Math.max(haut, 0.3) * RAD), cumul = jeu === 1 ? this.journee() : null;
    // Du plus grossier au plus fin : chacun donne au suivant l'ombre qui entre par ses bords.
    for (let k = this.etages.length - 1; k >= 0; k--) {
      const g = this.etages[k].g, p = this.etages[k + 1]?.g, pente = -c / Math.abs(s), long = g.pas / Math.abs(s), recul = pente > 0 ? Math.ceil(pente * (g.n - 1)) : 0, o = (this.place * PAS) / 4, lignes = g.n + Math.ceil(Math.abs(pente) * (g.n - 1));
      this.u.set([pente, long * tan, long, g.n, p ? ((g.x0 - p.x0) / p.pas + 0.5) / p.n : 0, p ? ((g.y0 - p.y0) / p.pas + 0.5) / p.n : 0, p ? g.pas / p.pas / p.n : 0, p ? 1 : 0, ax ? 1 : 0, s > 0 ? -1 : 1, recul, penombre(haut), heures], o);
      this.d.queue.writeBuffer(this.uniforme, this.place * PAS, this.u, o, 16);
      const q = enc.beginComputePass({ label: 'pro balayer' }); q.setPipeline(this.tuyaux.cs); q.setBindGroup(0, this.balais[jeu][k], [this.place * PAS]); q.dispatchWorkgroups(1, Math.ceil(lignes / 64)); q.end();
      const cible = (t: GPUTexture, efface: boolean): GPURenderPassColorAttachment => ({ view: t.createView(), loadOp: efface ? 'clear' : 'load', storeOp: 'store', clearValue: [0, 0, 0, 0] });
      const r = enc.beginRenderPass({ label: 'pro ombres', colorAttachments: cumul ? [cible(marges[k], true), cible(cumul[k], premier)] : [cible(marges[k], true)] });
      r.setPipeline(cumul ? this.tuyaux.heures : this.tuyaux.fs); r.setBindGroup(0, this.rendus[k], [this.place * PAS]); r.draw(3); r.end(); this.place++;
    }
  }
  detruire() { for (const t of [...this.marges, ...this.heures, ...this.essais, this.lignes, this.rien]) t.destroy(); this.uniforme.destroy(); }
}
