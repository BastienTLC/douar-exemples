// Un ruban posé sur la neige. De près il est peint sur le relief lui-même : on dessine une boîte autour de chaque
// morceau et, pour chaque pixel, on retrouve le point du sol que la carte y a mis. Il épouse donc chaque bosse, quel
// que soit le niveau de détail, sans jamais flotter ni s'enterrer. De loin c'est un trait d'épaisseur constante, et ce
// que la montagne cache continue en pointillé : on sait toujours où l'on va.
import type { Moteur } from '../rendu/moteur';
import type { Cadre } from '../types';
import { COMMUN_WGSL, MELANGE, TEINTES, VIOLET, wgsl } from './commun';

/** Flottants par point : x, y, z, abscisse | direction, teinte, sorte. */
const F = 8;
/** De la peinture au trait (m). */
const PEINT = 430, TRAIT = 650;
/** Mètres après lesquels le ruban déjà parcouru n'est plus peint. */
const OUBLI = 110;
/** Teintes au-delà des couleurs de piste (0 à 5). */
export const TEINTE_REMONTEE = 6, TEINTE_LIAISON = 7;

const CODE = /* wgsl */ `${COMMUN_WGSL}
struct Point { p: vec4f, q: vec4f };
struct Reglage { a: vec4f, b: vec4f };   // déjà fait (m), longueur, demi-largeur mini (px CSS), demi-largeur (m) | nature (0 trajet, 1 trace), points, sens de l'animation, 0
@group(1) @binding(0) var<uniform> R: Reglage;
@group(1) @binding(1) var<storage, read> points: array<Point>;
@group(1) @binding(2) var<storage, read> ecarts: array<f32>;
const TEINTES = array<vec3f, 8>(${[...TEINTES, VIOLET, '#5b7fb5'].map(wgsl).join(', ')});
fn teinteDe(k: f32) -> vec3f { let c = TEINTES[u32(k)]; return mix(c, mix(c, vec3f(1.0), select(0.22, 0.45, k == 3.0)), nuit()); }
fn point(i: u32) -> vec3f { return points[i].p.xyz + vec3f(0.0, 0.0, ecarts[i]) + V.ancre.xyz; }
fn demi(w: f32) -> f32 { return max(R.a.w, R.a.z * V.ecran.z * w * V.divers.y); }
/** Un pas de chevron pour toute l'image, qui double quand on s'éloigne. */
fn pasChevron() -> f32 { return 15.0 * exp2(clamp(round(log2(V.divers.x / 90.0)), 0.0, 6.0)); }

/** La matière du ruban : x = écart à l'axe / demi-largeur, f = flou d'un pixel dans la même unité. */
fn matiereRuban(x: f32, f: f32, s: f32, l: f32, k: f32, sorte: f32, w: f32) -> vec4f {
  let fait = smoothstep(R.a.x + 1.5, R.a.x - 1.5, s) * step(0.5, R.a.x); let c = teinteDe(k); let porte = sorte == 1.0;
  let coeur = 1.0 - smoothstep(0.74 - f, 0.74 + f, x); let bord = 1.0 - smoothstep(1.0 - f, 1.0 + f, x);
  let pas = pasChevron(); let t = select(V.avant.w, 0.0, V.camera.w > 0.5);
  let u = fract((s + l * 1.1) / pas - t * 0.55); let net = smoothstep(4.0, 9.0, pas / (w * V.divers.y) / V.ecran.z);
  // Le chevron a la taille du ruban, à toute distance ; seul son espacement change.
  let r = demi(w); let d = (1.0 - u) * pas; let chevron = smoothstep(0.0, 2.0 * f * r, d - 0.15 * r) * (1.0 - smoothstep(1.0 * r, (1.0 + 2.0 * f) * r, d)) * net;
  // Une lueur qui court vers l'arrivée, le cœur plus clair que les bords.
  var o = mix(c * 0.93, mix(c, vec3f(1.0), 0.20), (1.0 - x * x) * (0.4 + 0.6 * u));
  o = mix(o, vec3f(1.0), chevron * 0.86);
  o = mix(vec3f(1.0), o, coeur);
  var a = bord;
  // En remontée on est porté : le ruban n'est plus qu'un pointillé sous le câble.
  if (porte) { let v = fract(s / (pas * 0.5) - t * 1.1); a *= smoothstep(0.05, 0.12, v) * (1.0 - smoothstep(0.56, 0.63, v)); }
  o = mix(o, mix(c, vec3f(0.80, 0.86, 0.94), 0.72), fait); a *= mix(1.0, 0.34, fait);
  let halo = exp(-max(x - 0.9, 0.0) * 5.0) * (1.0 - smoothstep(1.4, 1.6, x)) * mix(0.16, 0.5, nuit()) * (1.0 - fait) * select(1.0, 0.0, porte);
  return vec4f(o * a + c * halo * (1.0 - a), a + halo * (1.0 - a));
}

struct P { @builtin(position) clip: vec4f, @location(0) @interpolate(flat) a: vec4f, @location(1) @interpolate(flat) b: vec4f, @location(2) @interpolate(flat) t: vec4f, @location(3) @interpolate(flat) k: vec3f };
const COINS = array<u32, 36>(0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5);
@vertex fn vsPeint(@builtin(vertex_index) vi: u32, @builtin(instance_index) i: u32) -> P {
  let a = point(i); let b = point(i + 1u); let A = points[i]; let B = points[i + 1u]; var s: P; s.clip = NEANT;
  let wa = dot(a, V.avant.xyz); let wb = dot(b, V.avant.xyz); if ((wa < -40.0 && wb < -40.0) || min(wa, wb) > ${TRAIT}.0 || (R.b.x < 0.5 && B.p.w < R.a.x - ${OUBLI}.0)) { return s; }
  let c = COINS[vi]; let bout = (c & 1u) == 1u; let w = max(select(wa, wb, bout), 2.0);
  let l = 1.62 * max(demi(max(wa, 2.0)), demi(max(wb, 2.0))); let h = 1.6 + l * 0.8 + 0.005 * w; let t = select(A.q.xy, B.q.xy, bout);
  // Un peu plus long que le morceau : la coupe nette se fait au pixel, sur la bissectrice.
  let u = normalize(b.xy - a.xy + vec2f(1e-4, 0.0)) * select(-1.0, 1.0, bout) * l * 0.5;
  let p = select(a, b, bout) + vec3f(vec2f(-t.y, t.x) * select(-1.0, 1.0, (c & 2u) != 0u) * l * 1.04 + u, select(-1.0, 1.0, (c & 4u) != 0u) * h);
  s.clip = V.vp * vec4f(p, 1.0); s.a = vec4f(a, A.p.w); s.b = vec4f(b, B.p.w); s.t = vec4f(A.q.xy, B.q.xy); s.k = vec3f(A.q.zw, h);
  return s;
}
@fragment fn fsPeint(s: P) -> @location(0) vec4f {
  let w = profondeur(s.clip.xy); if (w > ${TRAIT}.0) { discard; }
  let q = rayon(s.clip.xy) * w; let da = dot(q.xy - s.a.xy, s.t.xy); let db = dot(s.b.xy - q.xy, s.t.zw);
  if (da < 0.0 || db <= 0.0) { discard; }
  let k = da / (da + db); let axe = mix(s.a.xyz, s.b.xyz, k); let d = normalize(mix(s.t.xy, s.t.zw, k));
  if (abs(q.z - axe.z) > s.k.z) { discard; }
  let l = abs(dot(q.xy - axe.xy, vec2f(-d.y, d.x))); let r = demi(w); let x = l / r; if (x > 1.6) { discard; }
  let px = w * V.divers.y; let abscisse = mix(s.a.w, s.b.w, k); let fondu = 1.0 - smoothstep(${PEINT}.0, ${TRAIT}.0, w);
  if (R.b.x > 0.5) {
    // La trace des skis : deux sillons bleutés qui s'effacent.
    let f = clamp(1.2 * px / r, 0.08, 0.5); let sillon = 1.0 - smoothstep(0.16, 0.16 + f, abs(x - 0.62));
    let a = sillon * smoothstep(R.a.y - 170.0, R.a.y - 20.0, abscisse) * 0.75 * fondu; return vec4f(mix(vec3f(0.36, 0.50, 0.76), vec3f(0.62, 0.76, 1.0), nuit()) * a, a);
  }
  // De près, ce qui est fait s'efface derrière le skieur : la trace de ses skis suffit.
  return matiereRuban(x, clamp(1.1 * px / r, 0.02, 0.5), abscisse, l, s.k.x, s.k.y, w) * fondu * smoothstep(R.a.x - ${OUBLI}.0, R.a.x - 20.0, abscisse);
}

struct T { @builtin(position) clip: vec4f, @location(0) l: f32, @location(1) s: f32, @location(2) r: f32, @location(3) @interpolate(flat) k: vec2f };
@vertex fn vsTrait(@builtin(vertex_index) vi: u32, @builtin(instance_index) i: u32) -> T {
  let n = u32(R.b.y); let j = i + (vi >> 1u); var s: T; s.clip = NEANT; let releve = vec3f(0.0, 0.0, 1.0);
  let c = V.vp * vec4f(point(j) + releve, 1.0); let c0 = V.vp * vec4f(point(max(j, 1u) - 1u) + releve, 1.0); let c1 = V.vp * vec4f(point(min(j + 1u, n - 1u)) + releve, 1.0);
  if (min(c.w, min(c0.w, c1.w)) < 2.0) { return s; }
  let p = pixelDe(c); let d0 = p - pixelDe(c0); let d1 = pixelDe(c1) - p;
  var d = d0 / max(length(d0), 1e-3) + d1 / max(length(d1), 1e-3); d = select(vec2f(1.0, 0.0), d / length(d), length(d) > 1e-3);
  let r = demi(c.w) / (c.w * V.divers.y); let R1 = r * 1.6; let cote = f32(vi & 1u) * 2.0 - 1.0;
  s.clip = vec4f(c.xy + vec2f(d.y, d.x) * cote * R1 * 2.0 / V.ecran.xy * c.w, c.zw); s.l = cote * R1; s.r = r; s.s = points[j].p.w; s.k = points[i].q.zw;
  return s;
}
@fragment fn fsTrait(s: T) -> @location(0) vec4f {
  let w = 1.0 / s.clip.w; let v = vu(s.clip.xy, w); let l = abs(s.l); let x = l / s.r; let g = max(length(vec2f(dpdx(s.s), dpdy(s.s))), 1e-3);   // m de trajet par pixel
  let ruban = matiereRuban(x, 0.8 / s.r, s.s, l * w * V.divers.y, s.k.x, s.k.y, w) * smoothstep(${PEINT}.0, ${TRAIT}.0, w) * v;
  // Derrière une crête : des points ronds.
  let pas = 6.0 * exp2(ceil(log2(g * V.ecran.z))); let e = (fract(s.s / pas) - 0.5) * pas / g;
  let a = clamp(1.7 * V.ecran.z - length(vec2f(e, l)) + 0.5, 0.0, 1.0) * (1.0 - v) * 0.7 * step(R.a.x, s.s);
  return ruban + vec4f(mix(teinteDe(s.k.x), vec3f(1.0), 0.25) * a, a) * (1.0 - ruban.a);
}
`;

export interface Pipelines { peint: GPURenderPipeline; trait: GPURenderPipeline; g1: GPUBindGroupLayout }
const caches = new WeakMap<GPUDevice, Promise<Pipelines>>();
/** Compilés une fois, partagés par le trajet et la trace du skieur. */
export function pipelinesRuban(m: Moteur): Promise<Pipelines> {
  let c = caches.get(m.device); if (c) return c;
  const d = m.device, tous = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, lire: GPUBufferBindingLayout = { type: 'read-only-storage' };
  const g1 = d.createBindGroupLayout({ label: 'ruban', entries: [{ binding: 0, visibility: tous, buffer: { type: 'uniform' } }, { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: lire }, { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: lire }] });
  const module = d.createShaderModule({ label: 'ruban', code: CODE }), layout = d.createPipelineLayout({ bindGroupLayouts: [m.disposition, g1] });
  const faire = (nom: string, primitive: GPUPrimitiveState) => d.createRenderPipelineAsync({ label: `ruban : ${nom}`, layout, vertex: { module, entryPoint: `vs${nom}` }, fragment: { module, entryPoint: `fs${nom}`, targets: [{ format: m.format, blend: MELANGE }] }, primitive });
  // Une seule face de la boîte par pixel, et la caméra peut être dedans : les faces arrière.
  c = Promise.all([faire('Peint', { topology: 'triangle-list', cullMode: 'front' }), faire('Trait', { topology: 'triangle-strip' })]).then(([peint, trait]) => ({ peint, trait, g1 }));
  caches.set(m.device, c); return c;
}

export class Ruban {
  /** Points posés. */
  n = 0;
  longueur = 0;
  /** Un morceau est assez près pour être peint. */
  proche = false;
  private points: GPUBuffer; private ecarts: GPUBuffer; private reglage: GPUBuffer; private groupe: GPUBindGroup;
  private r = new Float32Array(8);
  private f: Float32Array<ArrayBuffer>;

  constructor(private m: Moteur, private p: Pipelines, readonly capacite: number, private nature: 0 | 1, demiPx: number, demiM: number) {
    const d = m.device, creer = (label: string, size: number, usage: number) => d.createBuffer({ label, size, usage: usage | GPUBufferUsage.COPY_DST });
    this.points = creer('ruban : points', capacite * F * 4, GPUBufferUsage.STORAGE); this.ecarts = creer('ruban : écarts', capacite * 4, GPUBufferUsage.STORAGE); this.reglage = creer('ruban : réglage', 32, GPUBufferUsage.UNIFORM);
    this.groupe = d.createBindGroup({ layout: p.g1, entries: [this.reglage, this.points, this.ecarts].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    this.f = new Float32Array(capacite * F); this.r[2] = demiPx; this.r[3] = demiM;
  }
  /** Pose un point (local à la station) ; `envoyer` ensuite. */
  mettre(i: number, x: number, y: number, z: number, s: number, teinte: number, sorte: number) { const k = i * F, f = this.f; f[k] = x; f[k + 1] = y; f[k + 2] = z; f[k + 3] = s; f[k + 6] = teinte; f[k + 7] = sorte; }
  envoyer(n: number) {
    const f = this.f; this.n = n; this.longueur = n ? f[(n - 1) * F + 3] : 0;
    for (let i = 0; i < n; i++) {
      const k = i * F, a = Math.max(0, i - 1) * F, b = Math.min(n - 1, i + 1) * F; let ux = f[k] - f[a], uy = f[k + 1] - f[a + 1], vx = f[b] - f[k], vy = f[b + 1] - f[k + 1];
      const lu = Math.hypot(ux, uy) || 1, lv = Math.hypot(vx, vy) || 1; ux = ux / lu + vx / lv; uy = uy / lu + vy / lv; const l = Math.hypot(ux, uy);
      if (l > 1e-3) { f[k + 4] = ux / l; f[k + 5] = uy / l; } else { f[k + 4] = vx / lv; f[k + 5] = vy / lv; }
    }
    if (n) this.m.device.queue.writeBuffer(this.points, 0, f, 0, n * F);
    this.regler(this.r[0]);
  }
  caler(e: Float32Array) { this.m.device.queue.writeBuffer(this.ecarts, 0, e as Float32Array<ArrayBuffer>, 0, Math.min(e.length, this.capacite)); }
  /** Mètres déjà faits. */
  regler(fait: number) { const r = this.r; r[0] = fait; r[1] = this.longueur; r[4] = this.nature; r[5] = this.n; this.m.device.queue.writeBuffer(this.reglage, 0, r); }

  dessiner(c: Cadre, p: GPURenderPassEncoder) {
    this.proche = false; const s = this.m.station; if (this.n < 2 || !s) return;
    const f = this.f, ox = c.oeil[0] - s.x0, oy = c.oeil[1] - s.y0; let a = -1, b = -1;
    for (let i = 0; i < this.n; i++) if (Math.hypot(f[i * F] - ox, f[i * F + 1] - oy) < TRAIT + 40) { if (a < 0) a = i; b = i; }
    p.setBindGroup(1, this.groupe);
    if (!this.nature) { p.setPipeline(this.p.trait); p.draw(4, this.n - 1); }
    if (a >= 0) { a = Math.max(0, a - 1); b = Math.min(this.n - 1, b + 1); p.setPipeline(this.p.peint); p.draw(36, b - a, 0, a); this.proche = true; }
  }
  detruire() { this.points.destroy(); this.ecarts.destroy(); this.reglage.destroy(); }
}
