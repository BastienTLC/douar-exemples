// La pluie. Les gouttes n'ont pas de mémoire : trois boîtes emboîtées suivent la caméra, chaque goutte y tombe en
// rond, à une place tirée de son numéro. Leur nombre suit les mm/h. La profondeur de la carte les arrête : pas de
// pluie dans une maison ni sous un toit. Tout près, des éclaboussures naissent là où un pixel voit le sol ou un toit.
//
// Une goutte tombe à 8 m/s : à l'œil c'est un trait fin et pâle, jamais un point. Un point, c'est de la neige.

import type { Cadre, Passe } from '../types';
import { MELANGE } from './courants';
import { PERIODE, VUE_WGSL, type Moteur } from './moteur';

const ECLATS = 3072;
const TOMBER = /* wgsl */ `${VUE_WGSL}
struct Sortie { @builtin(position) clip: vec4f, @location(0) w: f32, @location(1) a: f32, @location(2) uv: vec2f };
const BOITES = array<f32, 3>(16.0, 48.0, ${PERIODE}.0);
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> Sortie {
  // Une goutte sur deux dans la boîte du milieu ; les deux autres se partagent le reste.
  let k = array<u32, 4>(1u, 0u, 1u, 2u)[ii & 3u]; let B = BOITES[k];
  let h = vec4f(hache(ii * 4u), hache(ii * 4u + 1u), hache(ii * 4u + 2u), hache(ii * 4u + 3u));
  let vent = vec2f(1.5, -0.9) * (1.0 + 0.35 * sin(V.avant.w * 0.7));
  let chute = vec3f(vent, -(7.0 + 2.5 * h.w));
  let t = V.avant.w % 480.0;
  // Position dans la boîte, qui se répète : elle avance avec la caméra sans que les gouttes la suivent.
  let p = (fract((h.xyz * B + vec3f(chute.xy * 0.0, 0.0) + chute * t - V.camera.xyz) / B) - 0.5) * B;
  let v = normalize(chute);
  let long = (0.45 + 0.35 * h.w) * array<f32, 3>(0.75, 1.5, 3.6)[k];
  let haut = f32(vi & 1u); let cote = f32(vi >> 1u) * 2.0 - 1.0;
  let a = V.vp * vec4f(p, 1.0); let b = V.vp * vec4f(p - v * long, 1.0);
  var s: Sortie; s.clip = vec4f(0.0, 0.0, -1.0, 1.0);
  if (a.w < 0.6 || b.w < 0.6) { return s; }
  var d = (b.xy / b.w - a.xy / a.w) * V.ecran.xy; let l = max(length(d), 1e-3); d /= l;
  let c = mix(a, b, haut);
  // Largeur vraie : 2 mm. Sous un pixel, le trait garde un pixel et pâlit.
  let vraie = 0.0035 / (V.air.w * c.w); let demi = 0.5 * max(vraie, 1.0 * V.ecran.z) + 0.6;
  s.clip = vec4f(c.xy + vec2f(-d.y, d.x) * cote * demi * 2.0 / V.ecran.xy * c.w, c.zw);
  s.w = c.w; s.uv = vec2f(cote * demi, haut);
  let bordure = 1.0 - smoothstep(0.36 * B, 0.5 * B, length(p));
  // Trop court à l'écran (vue de dessus) : ce serait un flocon.
  s.a = bordure * smoothstep(3.0, 14.0, l) * mix(0.20, 0.34, h.z) * clamp(0.45 + vraie, 0.45, 1.0) * smoothstep(0.6, 2.5, c.w);
  return s;
}
@fragment fn fs(s: Sortie) -> @location(0) vec4f {
  let large = 0.5 * max(0.0035 / (V.air.w * s.w), V.ecran.z);
  let a = s.a * (1.0 - smoothstep(large - 0.5, large + 0.5, abs(s.uv.x))) * smoothstep(0.0, 0.25, s.uv.y) * (1.0 - smoothstep(0.5, 1.0, s.uv.y)) * step(s.w, profondeur(s.clip.xy));
  if (a < 0.003) { discard; }
  return vec4f(vec3f(0.80, 0.85, 0.90) * a, a);
}`;

const ECLATER = /* wgsl */ `${VUE_WGSL}
struct Eclat { p: vec3f, age: f32, g: vec3f, vie: f32 };   // p : monde - coin de la grille
@group(1) @binding(0) var<storage, read_write> eclats: array<Eclat>;
@compute @workgroup_size(64) fn naitre(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; var e = eclats[i]; e.age += V.dims.z;
  if (e.age > e.vie) {
    let n = i * 3u + u32(V.camera.w) * 7919u;
    e.vie = 0.10 + 0.14 * hache(n + 2u); e.age = 0.0;
    let px = vec2f(hache(n), hache(n + 1u)) * V.ecran.xy; let d = profondeur(px); let c = textureLoad(scene, texelCarte(px), 0).y & 255u;
    // Ni mur ni feuillage : le sol, l'eau, les toits (deux pixels au-dessus, à la même hauteur ou presque).
    let P = rayon(px) * d; let Q = rayon(px + vec2f(0.0, 3.0)) * profondeur(px + vec2f(0.0, 3.0));
    let plat = abs(P.z - Q.z) < 0.7 * length(P.xy - Q.xy) + 0.002;
    e.p = P - V.grille.xyz; e.g = vec3f(hache(n + 3u));
    if (d > 45.0 || c == 5u || !plat || hache(n + 4u) > 0.35 + V.meteo.x / 60.0) { e.p = vec3f(0.0, 0.0, -1e6); }
  }
  eclats[i] = e;
}`;
const ECLATS_DESSIN = /* wgsl */ `${VUE_WGSL}
struct Eclat { p: vec3f, age: f32, g: vec3f, vie: f32 };
@group(1) @binding(0) var<storage, read> eclats: array<Eclat>;
struct Sortie { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) t: f32, @location(2) w: f32, @location(3) a: f32 };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> Sortie {
  let e = eclats[ii]; let t = e.age / e.vie; let uv = vec2f(f32(vi & 1u) * 2.0 - 1.0, f32(vi >> 1u));
  var s: Sortie; s.clip = vec4f(0.0, 0.0, -1.0, 1.0);
  if (e.p.z < -1e5) { return s; }
  let taille = 0.018 + 0.035 * e.g.x * e.g.x;
  let P = e.p + V.grille.xyz + (V.droite.xyz * uv.x + vec3f(0.0, 0.0, 1.0) * uv.y * 1.3) * taille;
  s.clip = V.vp * vec4f(P, 1.0); s.uv = uv; s.t = t; s.w = s.clip.w;
  s.a = (1.0 - smoothstep(12.0, 45.0, s.w)) * 0.5;
  return s;
}
@fragment fn fs(s: Sortie) -> @location(0) vec4f {
  // La couronne : un arc de gouttelettes qui monte puis retombe.
  let r = length(s.uv * vec2f(1.0, 1.0)); let R = 0.25 + 0.65 * sqrt(s.t);
  let ang = atan2(s.uv.y, s.uv.x) * 3.2;
  let gouttes = smoothstep(0.0, 0.9, sin(ang * 2.0 + s.w * 13.0));
  let a = s.a * (1.0 - s.t) * exp(-pow((r - R) * 5.0, 2.0)) * gouttes * step(s.w - 0.25, profondeur(s.clip.xy));
  if (a < 0.004) { discard; }
  return vec4f(vec3f(0.86, 0.90, 0.93) * a, a);
}`;

export class PluieVisible implements Passe {
  visible = true;
  readonly anime = true;
  private eclats: GPUBuffer;
  private ecrire: GPUBindGroup;
  private lire: GPUBindGroup;

  private constructor(private m: Moteur, private p: { gouttes: GPURenderPipeline; naitre: GPUComputePipeline; eclats: GPURenderPipeline }, a: GPUBindGroupLayout, b: GPUBindGroupLayout) {
    this.eclats = m.device.createBuffer({ label: 'eclats', size: 32 * ECLATS, usage: GPUBufferUsage.STORAGE });
    [this.ecrire, this.lire] = [a, b].map((layout) => m.device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: this.eclats } }] }));
  }

  static async creer(m: Moteur): Promise<PluieVisible> {
    const d = m.device, a = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } }] }), b = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } }] });
    const rendu = (code: string, l: GPUBindGroupLayout[]) => {
      const module = d.createShaderModule({ code });
      return d.createRenderPipelineAsync({ layout: d.createPipelineLayout({ bindGroupLayouts: [m.disposition, ...l] }), vertex: { module, entryPoint: 'vs' }, primitive: { topology: 'triangle-strip' }, fragment: { module, entryPoint: 'fs', targets: [{ format: m.format, blend: MELANGE }] } });
    };
    const [gouttes, eclats, naitre] = await Promise.all([rendu(TOMBER, []), rendu(ECLATS_DESSIN, [b]), d.createComputePipelineAsync({ layout: d.createPipelineLayout({ bindGroupLayouts: [m.disposition, a] }), compute: { module: d.createShaderModule({ code: ECLATER }), entryPoint: 'naitre' } })]);
    return new PluieVisible(m, { gouttes, eclats, naitre }, a, b);
  }

  /** Gouttes dessinées : elles montent vite sous la petite pluie, puis de moins en moins. */
  private nombre() { const i = this.m.etat.intensite; return i < 0.1 ? 0 : Math.round(Math.min(this.m.etat.belle ? 36000 : 15000, 1300 * i ** 0.8)); }

  preparer(_c: Cadre, enc: GPUCommandEncoder) {
    if (!this.nombre()) return;
    const p = enc.beginComputePass({ label: 'eclats' });
    p.setPipeline(this.p.naitre); p.setBindGroup(0, this.m.groupe!); p.setBindGroup(1, this.ecrire); p.dispatchWorkgroups(ECLATS / 64);
    p.end();
  }

  dessiner(_c: Cadre, p: GPURenderPassEncoder) {
    const n = this.nombre();
    if (!n) return;
    p.setPipeline(this.p.eclats); p.setBindGroup(1, this.lire); p.draw(4, ECLATS);
    p.setPipeline(this.p.gouttes); p.draw(4, n);
  }

  detruire() { this.eclats.destroy(); }
}
