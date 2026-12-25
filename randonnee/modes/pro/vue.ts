// Ce qu'on voit d'un point. Une étoile de rayons part de l'œil : chacun s'éloigne une seule fois et retient la plus haute
// ligne de visée rencontrée ; un point est vu s'il dépasse celle d'avant lui. Quelques millions de lectures en tout : le
// calcul suit la carte pendant qu'on la déplace.
//
//   marge  r32float  [distance, azimut]  hauteur du sol au-dessus de la ligne de visée (m) ; négative : caché ; INCONNU : hors relief
// Les distances se serrent près de l'œil : r(j) = A (e^(B j) - 1), soit 2 m au départ et une quarantaine à 16 km.

import type { Etage } from './etage';
import { ALTITUDE_WGSL } from './etage';
import { COURBURE } from './geo';

const A = 750, B = 0.0026;
export const INCONNU = -5000;
/** Lecture de la marge à une position polaire (partagée avec la planche). */
export const POLAIRE_WGSL = /* wgsl */ `
fn margeVue(t: texture_2d<f32>, d: vec2f) -> f32 {
  let n = vec2i(textureDimensions(t)); let j = log(length(d) / ${A}.0 + 1.0) / ${B}; let a = fract(atan2(d.x, d.y) / 6.2831853) * f32(n.y);
  let j0 = i32(floor(j)); let a0 = i32(floor(a)); if (j0 + 1 >= n.x) { return ${INCONNU}.0; }
  let h = vec4f(textureLoad(t, vec2i(j0, a0 % n.y), 0).x, textureLoad(t, vec2i(j0 + 1, a0 % n.y), 0).x, textureLoad(t, vec2i(j0, (a0 + 1) % n.y), 0).x, textureLoad(t, vec2i(j0 + 1, (a0 + 1) % n.y), 0).x);
  if (min(min(h.x, h.y), min(h.z, h.w)) < ${INCONNU + 1}.0) { return ${INCONNU}.0; }
  let f = vec2f(j - f32(j0), a - f32(a0)); return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y);
}`;
const VISER = /* wgsl */ `${ALTITUDE_WGSL}
struct Oeil { p: array<vec4f, 2>, z: vec4f };   // œil dans chaque étage (nœuds), maille, nœuds ; altitude de l'œil, azimuts, distances
@group(0) @binding(0) var<uniform> O: Oeil;
@group(0) @binding(1) var fin: texture_2d<f32>;
@group(0) @binding(2) var gros: texture_2d<f32>;
@group(0) @binding(3) var sortie: texture_storage_2d<r32float, write>;
fn sol(t: texture_2d<f32>, q: vec2f) -> f32 {
  let i = vec2i(floor(q)); let f = q - floor(q); let o = vec2i(1, 0);
  return mix(mix(alt(t, i), alt(t, i + o), f.x), mix(alt(t, i + o.yx), alt(t, i + 1), f.x), f.y);
}
@compute @workgroup_size(64) fn cs(@builtin(global_invocation_id) id: vec3u) {
  let a = id.y * 64u + id.x; let n = i32(O.z.z); let t = f32(a) / O.z.y * 6.2831853; let d = vec2f(sin(t), cos(t)); var haut = -1e9; var dehors = false;
  for (var j = 0; j < n; j++) {
    var m = 0.0; let r = ${A}.0 * (exp(${B} * f32(j)) - 1.0);
    if (j > 0) {
      let p = O.p[0].xy + d * r / O.p[0].z; let g = O.p[1].xy + d * r / O.p[1].z; var z = 0.0;
      if (all(p >= vec2f(1.0)) && all(p < vec2f(O.p[0].w - 2.0))) { z = sol(fin, p); }
      else if (all(g >= vec2f(1.0)) && all(g < vec2f(O.p[1].w - 2.0))) { z = sol(gros, g); } else { dehors = true; }
      let s = (z - O.z.x - ${COURBURE.toExponential(6)} * r * r) / r;
      m = select(max((s - haut) * r, ${INCONNU + 2}.0), ${INCONNU}.0, dehors); haut = max(haut, s);
    }
    textureStore(sortie, vec2i(j, i32(a)), vec4f(m, 0.0, 0.0, 0.0));
  }
}`;

export class Vue {
  readonly marge: GPUTexture; readonly portee: number;
  private u = new Float32Array(12); private uniforme: GPUBuffer; private groupe: GPUBindGroup;
  private constructor(private d: GPUDevice, private etages: Etage[], private tuyau: GPUComputePipeline, dispos: GPUBindGroupLayout, private azimuts: number, private distances: number) {
    this.marge = d.createTexture({ label: 'pro vue', size: [distances, azimuts], format: 'r32float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC }); this.portee = A * (Math.exp(B * (distances - 1)) - 1);
    this.uniforme = d.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.groupe = d.createBindGroup({ layout: dispos, entries: [{ binding: 0, resource: { buffer: this.uniforme } }, { binding: 1, resource: etages[0].altitudes.createView() }, { binding: 2, resource: etages[1].altitudes.createView() }, { binding: 3, resource: this.marge.createView() }] });
  }
  static async creer(d: GPUDevice, etages: Etage[], niveau: number): Promise<Vue> {
    const C = GPUShaderStage.COMPUTE, z = (binding: number): GPUBindGroupLayoutEntry => ({ binding, visibility: C, texture: { sampleType: 'unfilterable-float' } });
    const dispos = d.createBindGroupLayout({ label: 'pro vue', entries: [{ binding: 0, visibility: C, buffer: {} }, z(1), z(2), { binding: 3, visibility: C, storageTexture: { format: 'r32float' } }] });
    const tuyau = await d.createComputePipelineAsync({ label: 'pro vue', layout: d.createPipelineLayout({ bindGroupLayouts: [dispos] }), compute: { module: d.createShaderModule({ label: 'pro vue', code: VISER }) } });
    return new Vue(d, etages, tuyau, dispos, [2048, 2560, 4096][niveau], [1000, 1100, 1200][niveau]);
  }
  /** Refait la vue depuis (x, y) en Lambert 93, l'œil à l'altitude z. */
  viser(enc: GPUCommandEncoder, x: number, y: number, z: number) {
    this.etages.forEach(({ g }, k) => this.u.set([(x - g.x0) / g.pas, (y - g.y0) / g.pas, g.pas, g.n], 4 * k)); this.u.set([z, this.azimuts, this.distances], 8);
    this.d.queue.writeBuffer(this.uniforme, 0, this.u);
    const p = enc.beginComputePass({ label: 'pro vue' }); p.setPipeline(this.tuyau); p.setBindGroup(0, this.groupe); p.dispatchWorkgroups(1, Math.ceil(this.azimuts / 64)); p.end();
  }
  detruire() { this.marge.destroy(); this.uniforme.destroy(); }
}
