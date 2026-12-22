// Les lignes électriques et leurs pylônes, que la carte ne dessine pas : les points du LiDAR HD, tels que
// relevés, et en tirets les portées reconstituées là où le laser n'a rien vu (au-dessus de l'eau surtout).

import { NATURE, type Cadre, type Monde, type Passe } from '../types';
import { ECHANTILLONS, VUE_WGSL, type Moteur } from './moteur';

const CODE = VUE_WGSL + /* wgsl */ `
@group(1) @binding(0) var<storage, read> pts: array<vec4f>;
struct S { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) w: f32, @location(2) l: f32 };
var<private> C: array<vec2f, 6> = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1));
const AMBRE = vec3f(1.0, 0.74, 0.30);

@vertex fn vsPoint(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> S {
  let c = V.vp * vec4f(pts[ii].xyz + V.grille.xyz, 1.0);
  // 18 cm de près, un pixel et demi de loin.
  let r = max(1.5 * V.ecran.z, 0.18 * V.ecran.y / (2.0 * V.haut.w * max(c.w, 0.1))) * 0.5 + 0.5;
  var o: S; o.uv = C[vi] * r; o.l = r; o.w = c.w;
  o.clip = vec4f(c.xy + o.uv * 2.0 / V.ecran.xy * c.w, c.z, c.w);
  return o;
}
@fragment fn fsPoint(i: S) -> @location(0) vec4f {
  let a = clamp(i.l - length(i.uv) + 0.5, 0.0, 1.0) * visibilite(i.clip.xy, i.w) * mix(0.9, 0.42, smoothstep(300.0, 1400.0, i.w));
  return vec4f(AMBRE * a, a);
}

@vertex fn vsPortee(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> S {
  let a = pts[2u * ii]; let b = pts[2u * ii + 1u]; let k = C[vi];
  var o: S;
  var ca = V.vp * vec4f(a.xyz + V.grille.xyz, 1.0); var cb = V.vp * vec4f(b.xyz + V.grille.xyz, 1.0);
  if (ca.w < 0.3 && cb.w < 0.3) { o.clip = vec4f(0, 0, -1, 1); return o; }
  if (ca.w < 0.3) { ca = mix(ca, cb, (0.3 - ca.w) / (cb.w - ca.w)); }
  if (cb.w < 0.3) { cb = mix(cb, ca, (0.3 - cb.w) / (ca.w - cb.w)); }
  let e = V.ecran.xy * 0.5; let d = normalize(cb.xy / cb.w * e - ca.xy / ca.w * e + vec2f(1e-5, 0.0));
  let t = k.x * 0.5 + 0.5; let c = mix(ca, cb, t); let r = 1.0 * V.ecran.z + 0.5;
  o.clip = vec4f(c.xy + vec2f(-d.y, d.x) * k.y * r / e * c.w, c.z, c.w);
  o.uv = vec2f(0.0, k.y * r); o.l = mix(a.w, b.w, t); o.w = c.w;
  return o;
}
@fragment fn fsPortee(i: S) -> @location(0) vec4f {
  let tiret = step(fract(i.l / 5.0), 0.55);
  let a = tiret * clamp(1.0 * V.ecran.z + 0.5 - abs(i.uv.y), 0.0, 1.0) * visibilite(i.clip.xy, i.w) * 0.6;
  return vec4f(AMBRE * a, a);
}`;

export class PasseCables implements Passe {
  visible = true;
  private pl: GPURenderPipeline[] = []; private g1: GPUBindGroupLayout;
  private lots: { tampon: GPUBuffer; groupe: GPUBindGroup; n: number; pipe: number }[] = [];

  constructor(private m: Moteur) {
    const d = m.device;
    this.g1 = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } }] });
    const module = d.createShaderModule({ label: 'cables', code: CODE }), layout = d.createPipelineLayout({ bindGroupLayouts: [m.disposition, this.g1] });
    const b: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
    this.pl = [['vsPoint', 'fsPoint'], ['vsPortee', 'fsPortee']].map(([vs, fs]) => d.createRenderPipeline({
      label: vs, layout, vertex: { module, entryPoint: vs }, fragment: { module, entryPoint: fs, targets: [{ format: m.format, blend: { color: b, alpha: b } }] },
      primitive: { topology: 'triangle-list' }, multisample: { count: ECHANTILLONS }, depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'greater-equal' },
    }));
  }

  /** Rend le nombre de points de câble et de pylône gardés. */
  mettre(monde: (Monde & { portees?: Float32Array[] }) | null): number {
    for (const l of this.lots) l.tampon.destroy();
    this.lots = [];
    if (!monde) return 0;
    const { grille: g, points: p, nature, sol } = monde, garde: number[] = [];
    // En ville, le sursol des toits (cheminées, antennes) n'est pas une ligne : rien à moins de 6 m d'un bâtiment.
    const presBati = (i: number, j: number) => { for (let b = Math.max(0, j - 3); b <= Math.min(g.ny - 1, j + 3); b++) for (let a = Math.max(0, i - 3); a <= Math.min(g.nx - 1, i + 3); a++) if (nature[b * g.nx + a] === NATURE.bati) return true; return false; };
    for (let k = 0; k < p.length; k += 4) {
      if (p[k + 3] !== NATURE.sursol) continue;
      const i = Math.floor(p[k] / g.pas), j = Math.floor(p[k + 1] / g.pas);
      if (i < 0 || j < 0 || i >= g.nx || j >= g.ny || p[k + 2] + g.z0 - sol[j * g.nx + i] < 7 || presBati(i, j)) continue;
      garde.push(p[k], p[k + 1], p[k + 2], 0);
    }
    const n = garde.length / 4;
    if (n > 400) this.lot(new Float32Array(garde), n, 0);
    const s: number[] = [];
    for (const l of monde.portees ?? []) {
      let long = 0;
      for (let k = 3; k + 2 < l.length; k += 3) { const pas = Math.hypot(l[k] - l[k - 3], l[k + 1] - l[k - 2], l[k + 2] - l[k - 1]); s.push(l[k - 3], l[k - 2], l[k - 1], long, l[k], l[k + 1], l[k + 2], long + pas); long += pas; }
    }
    if (s.length) this.lot(new Float32Array(s), s.length / 8, 1);
    return n;
  }
  private lot(f: Float32Array<ArrayBuffer>, n: number, pipe: number) {
    const tampon = this.m.device.createBuffer({ size: f.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.m.device.queue.writeBuffer(tampon, 0, f);
    this.lots.push({ tampon, n, pipe, groupe: this.m.device.createBindGroup({ layout: this.g1, entries: [{ binding: 0, resource: { buffer: tampon } }] }) });
  }
  dessiner(_: Cadre, p: GPURenderPassEncoder) { for (const l of this.lots) { p.setPipeline(this.pl[l.pipe]); p.setBindGroup(1, l.groupe); p.draw(6, l.n); } }
  detruire() { this.mettre(null); }
}
