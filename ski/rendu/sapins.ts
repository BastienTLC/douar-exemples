// La forêt, sans une tuile : des sapins poudrés semés par la carte graphique dans le bois relevé (`champ.bois`), donc
// jamais sur une piste ni sous une remontée. Un même semis sert à toute distance : un carré de quatre arbres en élit un,
// qui en élit un de quatre à son tour. De près on les voit tous ; en s'éloignant, les non-élus rapetissent jusqu'à
// disparaître et les élus grandissent un peu, comme sur un plan de station peint à la main. Rien ne saute.
//
// Ils sont dessinés DANS l'image de la carte (sa couleur, sa profondeur, sa classe « végétation »), en fin de passe :
// une cabine, un skieur, un nom passent donc derrière eux sans rien savoir d'eux, et ils ne coûtent aucune passe. Le SDK
// n'a pas de porte pour cela : on se branche sur le dessin de ses modèles 3D (`renderer.models.draw`), la dernière chose
// qu'il dessine. Si cette porte manque dans une autre version, `possible` est faux et la forêt n'est que peinte au sol.

import type { DouarMap } from '@parcelx/douar';
import type { Aspect, Station } from '../types';
import type { Champ } from './champ';
import { LUMIERE_WGSL, astre } from './lumiere';
import type { Relief } from './relief';

/** Par niveau d'appareil : écart entre arbres (m), distance où tous sont là (m), arbres au plus par finesse. */
const NIVEAUX = [{ pas: 7.5, loin: 1300, max: [2500, 14000, 30000] }, { pas: 6.5, loin: 1700, max: [4000, 24000, 60000] }, { pas: 5.5, loin: 2200, max: [8000, 60000, 140000] }] as const;
const PALIERS = 6, BLOC = 16;
/** Triangles par arbre : étages × côtés. */
const FORMES = [[4, 8], [3, 6], [1, 5]] as const;

const UNIFORMES = /* wgsl */ `
struct U { vp: mat4x4f, oeil: vec4f, astre: vec4f, relief: vec4f, bois: vec4f };   // oeil : local, w = distance où tous sont là ; astre.w = nuit ; relief : origine locale, 1/pas, - ; bois : pas du semis, 1/côté, -, -
fn hh(a: u32) -> u32 { var h = a * 747796405u + 2891336453u; h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u; return (h >> 22u) ^ h; }
fn hc(c: vec2i, g: u32) -> u32 { return hh(u32(c.x + 4096) + hh(u32(c.y + 4096) + g * 7919u)); }
`;
const SEMER = /* wgsl */ `${UNIFORMES}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> blocs: array<vec4i>;
@group(0) @binding(2) var altitudes: texture_2d<f32>;
@group(0) @binding(3) var bois: texture_2d<f32>;
@group(0) @binding(4) var ombre: texture_2d<f32>;
@group(0) @binding(5) var lin: sampler;
@group(0) @binding(6) var<storage, read_write> arbres: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> ordres: array<atomic<u32>, 20>;
override M0: u32; override M1: u32; override M2: u32;
fn alt(p: vec2f) -> f32 {
  let q = (p - u.relief.xy) * u.relief.z; let i = vec2i(floor(q)); let f = q - vec2f(i);
  return mix(mix(textureLoad(altitudes, i, 0).x, textureLoad(altitudes, i + vec2i(1, 0), 0).x, f.x), mix(textureLoad(altitudes, i + vec2i(0, 1), 0).x, textureLoad(altitudes, i + 1, 0).x, f.x), f.y);
}
fn ranger(k: u32, max: u32, base: u32, a: vec4f) {
  let i = atomicAdd(&ordres[4u * k + 1u], 1u);
  if (i >= max) { atomicSub(&ordres[4u * k + 1u], 1u); return; }
  arbres[base + i] = a; if (k < 2u) { atomicMax(&ordres[4u * (k + 3u) + 1u], i + 1u); }
}
@compute @workgroup_size(${BLOC}, ${BLOC}) fn semer(@builtin(workgroup_id) g: vec3u, @builtin(local_invocation_id) l: vec3u) {
  let b = blocs[g.x]; let palier = b.z;
  let haute = b.xy * ${BLOC} + vec2i(l.xy);
  // L'élu : de proche en proche, un des quatre enfants.
  var c = haute; for (var k = palier; k > 0; k--) { c = c * 2 + vec2i(vec2u(hc(c, u32(k)) & 1u, (hc(c, u32(k)) >> 1u) & 1u)); }
  let r = hc(c, 77u); let r1 = f32(r & 255u) / 255.0; let r2 = f32((r >> 8u) & 255u) / 255.0; let r3 = f32((r >> 16u) & 255u) / 255.0; let r4 = f32(r >> 24u) / 255.0;
  let p = (vec2f(c) + 0.08 + 0.84 * vec2f(r1, r2)) * u.bois.x;
  let dense = textureSampleLevel(bois, lin, p * u.bois.y, 0.0).x; if (dense < 0.12 + 0.75 * r3) { return; }
  let z = alt(p); let rel = vec3f(p, z) - u.oeil.xyz; let d = length(rel);
  let loin = u.oeil.w * exp2(f32(palier)); if (d >= loin || (palier > 0 && d < loin * 0.5)) { return; }
  // Encore élu au palier du dessus ?
  let mere = vec2i(floor(vec2f(haute) * 0.5)); let e = hc(mere, u32(palier + 1)); let elu = all(mere * 2 + vec2i(vec2u(e & 1u, (e >> 1u) & 1u)) == haute);
  var h = (9.0 + 13.0 * r4 * r4 + 4.0 * r1) * mix(1.0, 0.62, smoothstep(1700.0, 2250.0, z)) * (0.6 + 0.4 * dense) * max(1.0, pow(d / 2000.0, 0.85));
  if (!elu) { h *= 1.0 - smoothstep(0.62, 0.98, d / loin); if (h < 1.5) { return; } }
  let q = u.vp * vec4f(rel + vec3f(0.0, 0.0, h * 0.5), 1.0); if (q.w < 1.0 || abs(q.x) > q.w + h * 2.0 || abs(q.y) > q.w + h * 2.5) { return; }
  let t = vec2f(textureDimensions(altitudes)); let soleil = textureSampleLevel(ombre, lin, ((p - u.relief.xy) * u.relief.z + 0.5) / t, 0.0).x;
  let a = vec4f(p, z - 0.7, bitcast<f32>(u32(min(h, 63.0) * 16.0) | (u32(soleil * 63.0) << 10u) | ((r & 0x7fffu) << 16u)));
  if (d < 260.0) { ranger(0u, M0, 0u, a); } else if (d < 1100.0) { ranger(1u, M1, M0, a); } else { ranger(2u, M2, M0 + M1, a); }
}`;
const DESSIN = /* wgsl */ `${UNIFORMES}${LUMIERE_WGSL}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> arbres: array<vec4f>;
override BASE: u32; override ETAGES: u32; override COTES: u32;
struct S { @builtin(position) pos: vec4f, @location(0) n: vec3f, @location(1) v: vec3f, @location(2) w: f32, @location(3) @interpolate(flat) q: vec2f };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> S {
  let a = arbres[BASE + ii]; let bits = bitcast<u32>(a.w); let h = f32(bits & 1023u) / 16.0; let g = f32((bits >> 16u) & 0x7fffu) / 32767.0;
  let tri = vi / 3u; let k = vi % 3u; let et = tri / COTES; let tour = tri % COTES + select(0u, 1u, k == 2u); let c = tour % COTES;
  let T = f32(ETAGES); let f = f32(et) / T;
  // Des jupes emboîtées, plus petites vers la cime ; la dernière finit en pointe.
  let bas = 0.05 + 0.80 * f; let haut = select(min(1.0, bas + 1.75 * 0.80 / T), 1.0, et + 1u == ETAGES);
  let r = h * (0.20 + 0.07 * fract(g * 37.0) + select(0.0, 0.05, ETAGES == 1u)) * (1.0 - 0.74 * f);
  let ang = (f32(c) + 0.5 * f32(et) + g * 6.0) / f32(COTES) * 6.2831853; let dir = vec2f(cos(ang), sin(ang));
  let creux = 0.84 + 0.32 * fract(sin(f32(c * 7u + et * 13u) + g * 91.0) * 437.5);
  let bord = k != 0u;
  let p = a.xyz - u.oeil.xyz + select(vec3f(0.0, 0.0, haut * h), vec3f(dir * r * creux, (bas - 0.03 * creux) * h), bord);
  let am = (f32(tri % COTES) + 0.5 + 0.5 * f32(et) + g * 6.0) / f32(COTES) * 6.2831853;
  var o: S; o.pos = u.vp * vec4f(p, 1.0); o.w = o.pos.w;
  o.n = select(vec3f(cos(am) * 0.7, sin(am) * 0.7, 0.71), vec3f(dir * 0.9, 0.44), bord);
  o.v = vec3f(select(0.0, 1.0, bord), f32(tour) / f32(COTES) * 6.2831853, f); o.q = vec2f(g, f32((bits >> 10u) & 63u) / 63.0); return o;
}
struct F { @location(0) couleur: vec4f, @location(1) donnee: vec2u };
@fragment fn fs(s: S) -> F {
  let L = u.astre.xyz; let nuit = u.astre.w; let n = normalize(s.n);
  let jour = clamp(dot(n, L) * 0.75 + 0.30, 0.0, 1.0) * s.q.y;
  // Sous la jupe du dessus, l'ombre ; puis la neige posée ; au bord, l'aiguille qui dépasse.
  var poudre = mix(0.44, 0.13, smoothstep(900.0, 6500.0, s.w)) * (1.25 - 0.6 * s.v.x);
  if (ETAGES > 1u) {
    let frange = 0.80 + 0.13 * sin(s.v.y * 5.0 + s.q.x * 40.0) + 0.05 * sin(s.v.y * 13.0);
    let dessous = select(smoothstep(0.42, 0.66, s.v.x), 1.0, s.v.z + 1.01 / f32(ETAGES) >= 1.0);
    poudre = dessous * (1.0 - smoothstep(frange - 0.05, frange + 0.05, s.v.x)) * 0.92;
  }
  let vert = mix(vec3f(0.085, 0.165, 0.175), vec3f(0.150, 0.235, 0.190), s.q.x) * mix(mix(vec3f(0.62, 0.74, 1.05), vec3f(1.55, 1.42, 1.15), jour), vec3f(0.26, 0.36, 0.62) * (0.7 + 0.6 * jour), nuit);
  let blanc = neige(jour * 0.92, 0.85, L, nuit);
  return F(vec4f(mix(vert, blanc, poudre), 1.0), vec2u(bitcast<u32>(s.w), 5u | (255u << 16u) | 0x2000000u));
}
// L'ombre d'un sapin : un triangle couché sur la pente, écrit dans l'alpha de l'image brute, que la neige relit.
struct O { @builtin(position) pos: vec4f, @location(0) v: vec2f };
@vertex fn vsOmbre(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> O {
  let a = arbres[BASE + ii]; let bits = bitcast<u32>(a.w); let h = f32(bits & 1023u) / 16.0; let L = u.astre.xyz; let k = max(length(L.xy), 1e-3); let sens = -L.xy / k;
  let b = a.xy; let q = b + sens * min(h * k / max(L.z, 0.2), h * 2.6);
  let r = h * 0.21; let t = vec2f(-sens.y, sens.x);
  let au = select(select(b - t * r - sens * r * 0.4, b + t * r - sens * r * 0.4, vi == 1u), q, vi == 2u);
  var o: O; let p = vec3f(au, altO(au) + 0.3) - u.oeil.xyz; let c = u.vp * vec4f(p, 1.0);
  // Un peu avancée vers l'œil : la maille de la carte passe à un mètre ou deux de notre relief.
  o.pos = vec4f(c.xy, c.z * c.w / max(c.w - 2.5 - 0.006 * c.w, 0.1), c.w); o.v = vec2f(f32(vi == 2u), f32((bits >> 10u) & 63u) / 63.0); return o;
}
@group(0) @binding(2) var altitudes: texture_2d<f32>;
fn altO(p: vec2f) -> f32 {
  let q = (p - u.relief.xy) * u.relief.z; let i = vec2i(floor(q)); let f = q - vec2f(i);
  return mix(mix(textureLoad(altitudes, i, 0).x, textureLoad(altitudes, i + vec2i(1, 0), 0).x, f.x), mix(textureLoad(altitudes, i + vec2i(0, 1), 0).x, textureLoad(altitudes, i + 1, 0).x, f.x), f.y);
}
@fragment fn fsOmbre(s: O) -> @location(0) vec4f { return vec4f(0.0, 0.0, 0.0, 0.62 * s.v.y * (1.0 - 0.55 * s.v.x)); }
`;

interface Porte { renderer: { models?: { draw(p: GPURenderPassEncoder, cadre: GPUBindGroup, f: unknown): void } }; models?: { empty: boolean; frame(oeil: number[], t: number): unknown } }

export class Sapins {
  readonly possible: boolean;
  visible = true;
  /** Blocs semés à la dernière image, pour la mesure. */
  blocs = 0;
  private r: (typeof NIVEAUX)[number];
  private u = new Float32Array(32); private uniforme: GPUBuffer; private file: GPUBuffer; private liste: Int32Array<ArrayBuffer>; private arbres: GPUBuffer; private ordres: GPUBuffer; private zero: Uint32Array<ArrayBuffer>;
  private calcul: GPUComputePipeline; private dessins: GPURenderPipeline[]; private ombres: GPURenderPipeline[]; private semis: GPUBindGroup; private groupe: GPUBindGroup;
  private somme: Int32Array; private lf: number; private hf: number; private rendre: () => void;

  constructor(private map: DouarMap, private s: Station, private relief: Relief, champ: Champ, private aspect: Aspect, niveau: 0 | 1 | 2) {
    const d = map.renderer.device, B = GPUBufferUsage, C = GPUShaderStage.COMPUTE, V = GPUShaderStage.VERTEX, FR = GPUShaderStage.FRAGMENT; this.r = NIVEAUX[niveau]; const [m0, m1, m2] = this.r.max;
    const tampon = (label: string, size: number, usage: number) => d.createBuffer({ label, size, usage: usage | B.COPY_DST });
    this.uniforme = tampon('sapins', 128, B.UNIFORM); this.liste = new Int32Array(4 * 4096); this.file = tampon('blocs', this.liste.byteLength, B.STORAGE);
    this.arbres = tampon('arbres', (m0 + m1 + m2) * 16, B.STORAGE); this.ordres = tampon('ordres', 80, B.STORAGE | B.INDIRECT);
    this.zero = new Uint32Array(20); FORMES.forEach(([e, c], k) => { this.zero[4 * k] = 3 * e * c; }); this.zero[12] = this.zero[16] = 3;
    // Le bois en sommes cumulées : « ce bloc a-t-il un arbre ? » en quatre lectures.
    const f = s.foret, cv = new OffscreenCanvas(f.l, f.h), cx = cv.getContext('2d', { willReadFrequently: true })!; cx.drawImage(f.image, 0, 0); const px = cx.getImageData(0, 0, f.l, f.h).data;
    this.lf = f.l + 1; this.hf = f.h; this.somme = new Int32Array(this.lf * (f.h + 1));
    for (let j = 0; j < f.h; j++) for (let i = 0, t = 0; i < f.l; i++) { t += px[4 * ((f.h - 1 - j) * f.l + i)] > 60 ? 1 : 0; this.somme[(j + 1) * this.lf + i + 1] = this.somme[j * this.lf + i + 1] + t; }
    const sg = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: C, buffer: {} }, { binding: 1, visibility: C, buffer: { type: 'read-only-storage' } }, { binding: 2, visibility: C, texture: { sampleType: 'unfilterable-float' } }, { binding: 3, visibility: C, texture: {} }, { binding: 4, visibility: C, texture: {} }, { binding: 5, visibility: C, sampler: {} }, { binding: 6, visibility: C, buffer: { type: 'storage' } }, { binding: 7, visibility: C, buffer: { type: 'storage' } }] });
    this.calcul = d.createComputePipeline({ layout: d.createPipelineLayout({ bindGroupLayouts: [sg] }), compute: { module: d.createShaderModule({ code: SEMER }), constants: { M0: m0, M1: m1, M2: m2 } } });
    this.semis = d.createBindGroup({ layout: sg, entries: [{ binding: 0, resource: { buffer: this.uniforme } }, { binding: 1, resource: { buffer: this.file } }, { binding: 2, resource: relief.altitudes.createView() }, { binding: 3, resource: champ.bois.createView() }, { binding: 4, resource: relief.ombre.createView() }, { binding: 5, resource: d.createSampler({ magFilter: 'linear', minFilter: 'linear' }) }, { binding: 6, resource: { buffer: this.arbres } }, { binding: 7, resource: { buffer: this.ordres } }] });
    const dg = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: V | FR, buffer: {} }, { binding: 1, visibility: V, buffer: { type: 'read-only-storage' } }, { binding: 2, visibility: V, texture: { sampleType: 'unfilterable-float' } }] }), layout = d.createPipelineLayout({ bindGroupLayouts: [dg] }), module = d.createShaderModule({ code: DESSIN });
    this.groupe = d.createBindGroup({ layout: dg, entries: [{ binding: 0, resource: { buffer: this.uniforme } }, { binding: 1, resource: { buffer: this.arbres } }, { binding: 2, resource: relief.altitudes.createView() }] });
    const bases = [0, m0, m0 + m1], tests = { format: 'depth32float', depthCompare: 'greater' } as const;
    this.dessins = FORMES.map(([ETAGES, COTES], k) => { const constants = { BASE: bases[k], ETAGES, COTES }; return d.createRenderPipeline({ layout, vertex: { module, entryPoint: 'vs', constants }, fragment: { module, entryPoint: 'fs', constants, targets: [{ format: 'rgba8unorm' }, { format: 'rg32uint' }] }, depthStencil: { ...tests, depthWriteEnabled: true } }); });
    const fondu: GPUBlendComponent = { srcFactor: 'zero', dstFactor: 'one-minus-src-alpha' };
    this.ombres = [0, 1].map((k) => { const constants = { BASE: bases[k] }; return d.createRenderPipeline({ layout, vertex: { module, entryPoint: 'vsOmbre', constants: { ...constants, ETAGES: 1, COTES: 5 } }, fragment: { module, entryPoint: 'fsOmbre', targets: [{ format: 'rgba8unorm', writeMask: GPUColorWrite.ALPHA, blend: { color: fondu, alpha: fondu } }, { format: 'rg32uint', writeMask: 0 }] }, depthStencil: { ...tests, depthWriteEnabled: false } }); });

    const porte = map as unknown as Porte, dessin = porte.renderer.models, modeles = porte.models; this.possible = !!dessin?.draw && !!modeles?.frame; this.rendre = () => {};
    if (this.possible) {
      // Une propriété posée sur l'objet passe devant celle de sa classe ; l'enlever remet tout comme avant.
      const rien = { draws: [], shadows: [] }, cadres = modeles!.frame.bind(modeles), avant = dessin!.draw.bind(dessin);
      Object.defineProperty(modeles, 'empty', { configurable: true, get: () => false }); modeles!.frame = (oeil, t) => cadres(oeil, t) ?? rien;
      dessin!.draw = (p, cadre, f) => { avant(p, cadre, f); this.dessiner(p); };
      this.rendre = () => { const m = modeles as { empty?: boolean; frame?: unknown }; delete m.empty; delete m.frame; delete (dessin as { draw?: unknown }).draw; };
    }
  }

  /** Dans la passe de la carte, avec sa caméra : le semis part tout de suite à la carte graphique, avant l'image. */
  private dessiner(p: GPURenderPassEncoder) {
    if (!this.visible) return;
    const d = this.map.renderer.device, c = this.map.camera, u = this.u, o = c.pos, { fwd } = c.basis(), r = this.relief, s = this.s, cote = Math.max(s.largeur, s.hauteur);
    u.set(c.viewProj(), 0); u[16] = o[0] - s.x0; u[17] = o[1] - s.y0; u[18] = o[2]; u[19] = this.r.loin; astre(this.aspect, u, 20); u[23] = this.aspect.nuit;
    u[24] = r.x0 - s.x0; u[25] = r.y0 - s.y0; u[26] = 1 / r.pas; u[28] = this.r.pas; u[29] = 1 / cote;
    const n = this.blocs = this.trier(u, fwd as [number, number, number]); if (!n) return;
    d.queue.writeBuffer(this.uniforme, 0, u); d.queue.writeBuffer(this.file, 0, this.liste, 0, 4 * n); d.queue.writeBuffer(this.ordres, 0, this.zero);
    const enc = d.createCommandEncoder({ label: 'sapins' }), cp = enc.beginComputePass(); cp.setPipeline(this.calcul); cp.setBindGroup(0, this.semis); cp.dispatchWorkgroups(n); cp.end(); d.queue.submit([enc.finish()]);
    p.setBindGroup(0, this.groupe);
    this.ombres.forEach((t, k) => { p.setPipeline(t); p.drawIndirect(this.ordres, 16 * (k + 3)); });
    this.dessins.forEach((t, k) => { p.setPipeline(t); p.drawIndirect(this.ordres, 16 * k); });
  }
  /** Les blocs boisés et visibles de chaque palier. */
  private trier(u: Float32Array, f: [number, number, number]): number {
    const { pas, loin } = this.r, s = this.s, L = this.liste, ox = u[16], oy = u[17], oz = u[18], c = this.map.camera, ty = Math.tan(c.fovY / 2), tx = ty * c.aspect, { right: d, up: h } = c.basis(), lx = Math.hypot(1, tx), ly = Math.hypot(1, ty); let n = 0;
    for (let k = 0; k < PALIERS; k++) {
      const B = pas * 2 ** k * BLOC, D = loin * 2 ** k, d0 = k ? D / 2 : 0, R = B * 0.75 + 60, i1 = Math.min(Math.ceil(s.largeur / B), Math.ceil((ox + D) / B)), j1 = Math.min(Math.ceil(s.hauteur / B), Math.ceil((oy + D) / B));
      if (k && d0 > Math.hypot(Math.max(ox, s.largeur - ox), Math.max(oy, s.hauteur - oy), oz)) break;
      for (let j = Math.max(0, Math.floor((oy - D) / B)); j < j1; j++) for (let i = Math.max(0, Math.floor((ox - D) / B)); i < i1; i++) {
        const cx = (i + 0.5) * B, cy = (j + 0.5) * B, x = cx - ox, y = cy - oy, plat = Math.hypot(x, y); if (plat > D + R) continue;
        if (!this.boise(i * B, j * B, B)) continue;
        const z = (this.relief.hauteur(s.x0 + cx, s.y0 + cy) ?? s.alt[0]) - oz, dist = Math.hypot(plat, z), Rz = R + B * 0.4; if (dist > D + Rz || dist < d0 - Rz) continue;
        const w = x * f[0] + y * f[1] + z * f[2]; if (w < -Rz || Math.abs(x * d[0] + y * d[1] + z * d[2]) > w * tx + Rz * lx || Math.abs(x * h[0] + y * h[1] + z * h[2]) > w * ty + Rz * ly) continue;
        if (n >= 4096) return n; L[4 * n] = i; L[4 * n + 1] = j; L[4 * n + 2] = k; n++;
      }
    }
    return n;
  }
  private boise(x: number, y: number, c: number) {
    const p = this.s.foret.pas, i0 = Math.max(0, Math.floor(x / p)), j0 = Math.max(0, Math.floor(y / p)), i1 = Math.min(this.lf - 1, Math.ceil((x + c) / p)), j1 = Math.min(this.hf, Math.ceil((y + c) / p)), S = this.somme, l = this.lf;
    return i1 > i0 && j1 > j0 && S[j1 * l + i1] - S[j0 * l + i1] - S[j1 * l + i0] + S[j0 * l + i0] > 0;
  }
  detruire() { this.rendre(); for (const b of [this.uniforme, this.file, this.arbres, this.ordres]) b.destroy(); }
}
