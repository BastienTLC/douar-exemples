// Les courants : cent mille grains portés par la vitesse calculée. Un grain naît sur un PIXEL tiré au sort (la
// carte dit quel point du sol il montre) : la densité est donc la même à toute distance, et aucun n'est perdu
// derrière une maison. Vu de loin, le temps des grains s'accélère pour que leur course reste visible.
// Chaque grain garde ses dernières positions ; seuls les vivants sont dessinés (liste compactée, dessin indirect).

import type { Cadre, Passe } from '../types';
import type { Champs } from './champs';
import { VUE_WGSL, type Moteur } from './moteur';

const TRACE = 10;   // positions gardées par grain
const COMMUN = /* wgsl */ `${VUE_WGSL}
const K = ${TRACE}u;
struct Grain { age: f32, vie: f32, v: f32, force: f32 };
struct Reglage { nombre: u32, tete: u32, graine: u32, densite: f32, neuf: u32, a: u32, b: u32, c: u32 };   // neuf : la tête vient d'avancer
`;

const CALCUL = /* wgsl */ `${COMMUN}
@group(1) @binding(0) var<storage, read_write> grains: array<Grain>;
@group(1) @binding(1) var<storage, read_write> traces: array<vec4f>;   // position locale à la grille ; w = vitesse
@group(1) @binding(2) var<storage, read_write> vivants: array<u32>;
@group(1) @binding(3) var<storage, read_write> dessin: array<atomic<u32>, 4>;
@group(1) @binding(4) var<uniform> R: Reglage;
@group(1) @binding(5) var champ: texture_2d<f32>;
@group(1) @binding(6) var surface: texture_2d<f32>;
@group(1) @binding(7) var bord: sampler;

@compute @workgroup_size(1) fn vider() { atomicStore(&dessin[0], ${2 * TRACE}u); atomicStore(&dessin[1], 0u); }

fn hasard(n: u32) -> f32 { return hache(n ^ (R.graine * 2654435769u)); }
fn lire(q: vec2f) -> vec4f { return textureSampleLevel(champ, bord, q / V.dims.x, 0.0); }
fn haut(q: vec2f) -> f32 {
  let p = q / V.grille.w - 0.5; let i = vec2i(floor(p)); let f = fract(p); let m = vec2i(i32(V.dims.y) - 1); let o = vec2i(0);
  return mix(mix(textureLoad(surface, clamp(i, o, m), 0).x, textureLoad(surface, clamp(i + vec2i(1, 0), o, m), 0).x, f.x),
             mix(textureLoad(surface, clamp(i + vec2i(0, 1), o, m), 0).x, textureLoad(surface, clamp(i + 1, o, m), 0).x, f.x), f.y);
}

@compute @workgroup_size(128)
fn avancer(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= R.nombre) { return; }
  var g = grains[i]; let base = i * K; let dt = V.dims.z;
  if (g.age >= g.vie) {
    // Mort : tirer un pixel, voir si l'eau y court.
    let px = vec2f(hasard(i * 4u), hasard(i * 4u + 1u)) * V.ecran.xy;
    let d = profondeur(px);
    if (d > 1e8) { return; }
    let P = rayon(px) * d - V.grille.xyz;
    if (any(P.xy < vec2f(0.0)) || any(P.xy > vec2f(V.dims.x))) { return; }
    let f = lire(P.xy); let v = length(f.yz);
    // Sous l'eau ou sur le sol : pas sur un toit ni dans un arbre.
    if (f.x < 0.0008 || v < 0.03 || P.z > haut(P.xy) + 0.5 + 0.004 * d) { return; }
    let importance = smoothstep(-3.6, -0.7, log2(f.x * v + 1e-9) * 0.30103);
    // Serrés dans une rue, clairsemés sur une rivière : là, c'est la matière de l'eau qui parle. La chance suit la
    // durée de l'image et celle d'une vie : la densité ne dépend pas de la cadence.
    let part = R.densite * mix(1.0, 0.05, smoothstep(0.06, 0.45, f.x)) * (0.05 + 0.95 * importance);
    if (hasard(i * 4u + 2u) > part * dt / 2.5) { return; }
    let q = vec4f(P.xy, haut(P.xy), v);
    for (var k = 0u; k < K; k++) { traces[base + k] = q; }
    g = Grain(0.0, 1.6 + 1.8 * hasard(i * 4u + 3u), v, (0.40 + 0.60 * importance) * mix(1.0, 0.45 + 0.45 * hasard(i * 4u + 5u), smoothstep(0.1, 0.6, f.x)));
  } else {
    let avant = traces[base + (R.tete + K - R.neuf) % K];
    var q = avant.xy;
    let mpp = V.air.w * max(dot(vec3f(q, avant.z) + V.grille.xyz, V.avant.xyz), 1.0);
    let f = lire(q); let v = length(f.yz);
    // 1 m/s : 34 px par seconde au moins, et les écarts resserrés pour que le lent se voie aussi.
    let vite = sqrt(max(v, 1e-4)) * max(0.9, 34.0 * mpp);
    let m = q + f.yz / max(v, 1e-4) * vite * dt * 0.5;
    let f2 = lire(m); let v2 = length(f2.yz);
    q += f2.yz / max(v2, 1e-4) * vite * dt;
    g.age += dt; g.v = v2;
    if (f2.x < 0.0004 || v2 < 0.015 || any(q < vec2f(0.0)) || any(q > vec2f(V.dims.x))) { g.age = max(g.age, g.vie - 0.25); q = avant.xy; }
    traces[base + R.tete] = vec4f(q, haut(q), v2);
  }
  grains[i] = g;
  if (g.age < g.vie) { vivants[atomicAdd(&dessin[1], 1u)] = i; }
}`;

const DESSIN = /* wgsl */ `${COMMUN}
@group(1) @binding(0) var<storage, read> grains: array<Grain>;
@group(1) @binding(1) var<storage, read> traces: array<vec4f>;
@group(1) @binding(2) var<storage, read> vivants: array<u32>;
@group(1) @binding(4) var<uniform> R: Reglage;
struct Sortie { @builtin(position) clip: vec4f, @location(0) w: f32, @location(1) a: f32, @location(2) bord: f32, @location(3) @interpolate(flat) v: f32 };

fn ecran(q: vec4f) -> vec4f { return V.vp * vec4f(q.xyz + V.grille.xyz + vec3f(0.0, 0.0, 0.06), 1.0); }
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> Sortie {
  let i = vivants[ii]; let g = grains[i]; let k = vi >> 1u; let cote = f32(vi & 1u) * 2.0 - 1.0;
  let base = i * K;
  let ici = traces[base + (R.tete + K - k) % K];
  let c = ecran(ici);
  let a = ecran(traces[base + (R.tete + K - max(k, 1u) + 1u) % K]); let b = ecran(traces[base + (R.tete + K - min(k + 1u, K - 1u)) % K]);
  var s: Sortie;
  s.clip = vec4f(0.0, 0.0, -1.0, 1.0);
  if (c.w < 0.3 || a.w < 0.3 || b.w < 0.3) { return s; }
  // Une marche du niveau (mur, seuil) : pas de trait vertical.
  let saut = abs(ici.z - traces[base + (R.tete + K - min(k + 1u, K - 1u)) % K].z);
  var d = (a.xy / a.w - b.xy / b.w) * V.ecran.xy; let l = length(d);
  d = select(vec2f(1.0, 0.0), d / l, l > 0.01);
  let large = (1.0 + 0.55 * g.force) * V.ecran.z * mix(1.0, 0.35, f32(k) / f32(K - 1u));
  let demi = 0.5 * large + 0.75;
  let o = vec2f(-d.y, d.x) * cote * demi;
  s.clip = vec4f(c.xy + o * 2.0 / V.ecran.xy * c.w, c.zw);
  s.w = c.w; s.bord = cote * demi; s.v = g.v;
  let vie = smoothstep(0.0, 0.2, g.age) * (1.0 - smoothstep(g.vie - 0.35, g.vie, g.age));
  let t0 = ecran(traces[base + R.tete]); let t1 = ecran(traces[base + (R.tete + 1u) % K]);
  let course = length(t0.xy / max(t0.w, 0.3) - t1.xy / max(t1.w, 0.3)) * 0.5 * V.ecran.y;
  let queue = 1.0 - f32(k) / f32(K - 1u);
  // Un grain qui n'avance pas ne dessine rien : pas de poussière.
  s.a = (1.0 - smoothstep(0.5, 1.5, saut)) * vie * queue * sqrt(queue) * g.force * (1.0 - brume(c.w)) * smoothstep(8.0, 24.0, course)
    * mix(0.30, 1.0, smoothstep(0.03, 0.22, V.air.w * c.w));   // de près, c'est la matière de l'eau qui parle
  return s;
}
@fragment fn fs(s: Sortie) -> @location(0) vec4f {
  let large = max(abs(s.bord) - 0.0, 0.0);
  let a = s.a * (1.0 - smoothstep(0.35, 1.25, large)) * visibilite(s.clip.xy, s.w - 0.35);
  if (a < 0.004) { discard; }
  // Sur la carte claire des analyses, un trait sombre.
  let c = mix(mix(vec3f(0.80, 0.88, 0.92), vec3f(1.0, 0.99, 0.95), smoothstep(0.3, 2.0, s.v)), vec3f(0.06, 0.09, 0.16), V.options.y);
  let t = a * mix(0.62, 0.5, V.options.y);
  return vec4f(c * t, t);
}`;

export class Courants implements Passe {
  visible = true;
  readonly anime = true;
  densite = 0.6;
  private tampons: GPUBuffer[];
  private reglage: GPUBuffer;
  private calcul: GPUBindGroup | null = null;
  private dessin: GPUBindGroup;
  private images = 0;
  private tete = 0;
  private depuis = 0;

  private constructor(private m: Moteur, private p: { vider: GPUComputePipeline; avancer: GPUComputePipeline; traits: GPURenderPipeline; calcul: GPUBindGroupLayout; dessin: GPUBindGroupLayout }, private nombre: number, private lineaire: GPUSampler) {
    const d = m.device, S = GPUBufferUsage.STORAGE;
    this.tampons = [d.createBuffer({ label: 'grains', size: 16 * nombre, usage: S }), d.createBuffer({ label: 'traces', size: 16 * TRACE * nombre, usage: S }), d.createBuffer({ label: 'vivants', size: 4 * nombre, usage: S }), d.createBuffer({ label: 'dessin', size: 16, usage: S | GPUBufferUsage.INDIRECT })];
    this.reglage = d.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.dessin = d.createBindGroup({ layout: p.dessin, entries: [0, 1, 2].map((binding) => ({ binding, resource: { buffer: this.tampons[binding] } }) as GPUBindGroupEntry).concat({ binding: 4, resource: { buffer: this.reglage } }) });
  }

  static async creer(m: Moteur, lineaire: GPUSampler, nombre = 131072): Promise<Courants> {
    const d = m.device, C = GPUShaderStage.COMPUTE, VF = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    const calcul = d.createBindGroupLayout({ entries: [...[0, 1, 2, 3].map((binding) => ({ binding, visibility: C, buffer: { type: 'storage' as const } })), { binding: 4, visibility: C, buffer: { type: 'uniform' } }, { binding: 5, visibility: C, texture: { sampleType: 'float' } }, { binding: 6, visibility: C, texture: { sampleType: 'unfilterable-float' } }, { binding: 7, visibility: C, sampler: {} }] });
    const dessin = d.createBindGroupLayout({ entries: [...[0, 1, 2].map((binding) => ({ binding, visibility: VF, buffer: { type: 'read-only-storage' as const } })), { binding: 4, visibility: VF, buffer: { type: 'uniform' } }] });
    const mc = d.createShaderModule({ label: 'courants', code: CALCUL }), md = d.createShaderModule({ label: 'traits', code: DESSIN }), lc = d.createPipelineLayout({ bindGroupLayouts: [m.disposition, calcul] });
    const [vider, avancer, traits] = await Promise.all([
      d.createComputePipelineAsync({ layout: lc, compute: { module: mc, entryPoint: 'vider' } }), d.createComputePipelineAsync({ layout: lc, compute: { module: mc, entryPoint: 'avancer' } }),
      d.createRenderPipelineAsync({ layout: d.createPipelineLayout({ bindGroupLayouts: [m.disposition, dessin] }), vertex: { module: md, entryPoint: 'vs' }, primitive: { topology: 'triangle-strip' }, fragment: { module: md, entryPoint: 'fs', targets: [{ format: m.format, blend: MELANGE }] } }),
    ]);
    return new Courants(m, { vider, avancer, traits, calcul, dessin }, nombre, lineaire);
  }

  brancher(c: Champs | null) {
    this.calcul = c && this.m.device.createBindGroup({ layout: this.p.calcul, entries: [...this.tampons.map((buffer, binding) => ({ binding, resource: { buffer } })), { binding: 4, resource: { buffer: this.reglage } }, { binding: 5, resource: c.champ.createView() }, { binding: 6, resource: c.surface.createView() }, { binding: 7, resource: this.lineaire }] });
  }

  preparer(c: Cadre, enc: GPUCommandEncoder) {
    if (!this.calcul) return;
    this.images++;
    // La tête avance d'un cran tous les dixièmes de seconde : dix positions font une seconde de course.
    this.depuis += c.dt; const neuf = this.depuis > 0.1; if (neuf) { this.depuis = 0; this.tete = (this.tete + 1) % TRACE; }
    const n = this.m.etat.belle ? this.nombre : this.nombre >> 1, r = new Uint32Array([n, this.tete, this.images, 0, neuf ? 1 : 0, 0, 0, 0]);
    new Float32Array(r.buffer)[3] = this.densite;
    this.m.device.queue.writeBuffer(this.reglage, 0, r);
    const p = enc.beginComputePass({ label: 'courants' });
    p.setBindGroup(0, this.m.groupe!); p.setBindGroup(1, this.calcul);
    p.setPipeline(this.p.vider); p.dispatchWorkgroups(1);
    p.setPipeline(this.p.avancer); p.dispatchWorkgroups(Math.ceil(n / 128));
    p.end();
  }

  dessiner(_c: Cadre, p: GPURenderPassEncoder) {
    if (!this.calcul) return;
    p.setPipeline(this.p.traits); p.setBindGroup(1, this.dessin); p.drawIndirect(this.tampons[3], 0);
  }

  detruire() { for (const b of [...this.tampons, this.reglage]) b.destroy(); }
}

export const MELANGE: GPUBlendState = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };
