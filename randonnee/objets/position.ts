// Où l'on est : un point, un cône vers l'avant couché au sol, et le cercle de précision peint sur le relief. Et le
// curseur du profil, une perle sur la trace.
import type { Cadre, Passe, Position, V3 } from '../types';
import { COMMUN_WGSL, MELANGE, T, type Socle } from './commun';

const WGSL = /* wgsl */ `${COMMUN_WGSL}
struct P { p: vec4f, a: vec4f, c: vec4f };   // position locale, précision (m) | cap (rad), cap connu, présent, 0 | curseur : position locale, présent
@group(1) @binding(1) var<uniform> r: P;
struct S { @builtin(position) clip: vec4f, @location(0) q: vec2f, @location(1) @interpolate(flat) k: vec2f };
const COINS = array<u32, 36>(0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5);
/** Hauteur de la boîte autour du sol : le relief peut monter raide dans le cercle. */
fn haute() -> f32 { return min(r.p.w * 1.3, 400.0) + 6.0; }
@vertex fn vsCercle(@builtin(vertex_index) vi: u32) -> S {
  var s: S; s.clip = NEANT; if (r.a.z < 0.5) { return s; } let c = COINS[vi]; let l = r.p.w * 1.03 + 0.5;
  s.clip = V.vp * vec4f(r.p.xyz + V.ancre.xyz + (vec3f(f32(c & 1u), f32((c >> 1u) & 1u), f32(c >> 2u)) * 2.0 - 1.0) * vec3f(l, l, haute()), 1.0); return s;
}
@fragment fn fsCercle(s: S) -> @location(0) vec4f {
  let w = profondeur(s.clip.xy); if (w > 1e8) { discard; }
  let q = rayon(s.clip.xy) * w - r.p.xyz - V.ancre.xyz; let d = length(q.xy); let px = w * V.divers.y; if (abs(q.z) > haute()) { discard; }
  // Invisible quand il tient sous le point : une précision de 5 m ne s'affiche que de près.
  let vaut = smoothstep(14.0, 26.0, r.p.w / (px * V.ecran.z)); let bord = clamp(1.4 * V.ecran.z - abs(d - r.p.w) / px + 0.5, 0.0, 1.0);
  let a = max(0.13 * clamp((r.p.w - d) / px + 0.5, 0.0, 1.0), 0.55 * bord) * vaut; if (a < 0.004) { discard; } return vec4f(teinte(${T.precision}.0) * a, a);
}
@vertex fn vsCone(@builtin(vertex_index) vi: u32) -> S {
  var s: S; s.clip = NEANT; if (r.a.z < 0.5 || r.a.y < 0.5) { return s; }
  let c = r.p.xyz + V.ancre.xyz; let w = max(dot(c, V.avant.xyz), 1.0); let l = 62.0 * V.ecran.z * w * V.divers.y; let q = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  let f = vec2f(sin(r.a.x), cos(r.a.x)); s.clip = V.vp * vec4f(c + vec3f(f * q.y + vec2f(f.y, -f.x) * q.x, 0.0) * l + vec3f(0.0, 0.0, 0.5), 1.0); s.clip.z = 0.5 * s.clip.w; s.q = q; return s;
}
@fragment fn fsCone(s: S) -> @location(0) vec4f {
  let d = length(s.q); let a = abs(atan2(s.q.x, s.q.y)); let f = fwidth(d) / max(d, 0.05);
  let c = (1.0 - smoothstep(0.50 - f, 0.50 + f, a)) * (1.0 - smoothstep(0.15, 1.0, d)) * 0.75; return vec4f(teinte(${T.position}.0) * c, c);
}
@vertex fn vsPoint(@builtin(vertex_index) vi: u32, @builtin(instance_index) i: u32) -> S {
  var s: S; s.clip = NEANT; let p = select(vec4f(r.p.xyz, r.a.z), r.c, i == 1u); if (p.w < 0.5) { return s; }
  let c = clipDe(p.xyz); if (c.w < 1.0) { return s; } let px = pixelDe(c); s.q = (vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0) * 17.0;
  s.clip = clipPx(px + s.q * V.ecran.z); s.k = vec2f(f32(i), mix(0.55, 1.0, vuAutour(px, c.w, 3.0 * V.ecran.z))); return s;
}
@fragment fn fsPoint(s: S) -> @location(0) vec4f {
  let l = length(s.q); let z = V.ecran.z; let halo = teinte(${T.halo}.0); let moi = s.k.x < 0.5; let g = select(6.4, 8.2, moi); var c = teinte(select(${T.trace}.0, ${T.position}.0, moi));
  let ombre = 0.34 * smoothstep(g + 7.0, g, length(s.q - vec2f(0.0, 1.0))); var q = vec4f(vec3f(0.0), ombre);
  // Le point : plein, cerclé de clair. Le curseur : l'inverse.
  let dehors = clamp((g + 2.6 - l) * z + 0.5, 0.0, 1.0); let dedans = clamp((g - l) * z + 0.5, 0.0, 1.0);
  let clair = select(halo, vec3f(1.0), moi); let bord = select(c, clair, moi); let coeur = select(halo, c, moi);
  q = vec4f(bord * dehors, dehors) + q * (1.0 - dehors); q = vec4f(coeur * dedans, dedans) + q * (1.0 - dedans);
  q *= s.k.y; if (q.a < 0.004) { discard; } return q;
}
`;

export class PassePosition implements Passe {
  visible = true;
  /** Position montrée, pour que les noms la contournent. */
  montree: { x: number; y: number; z: number } | null = null;
  private vers: Position | null = null; private x = 0; private y = 0; private cap = 0; private cur: V3 | null = null; private relief = -1; private change = true;
  private r = new Float32Array(12);
  private constructor(private s: Socle, private pl: GPURenderPipeline[], private tampon: GPUBuffer, private groupe: GPUBindGroup) {}
  static async creer(s: Socle): Promise<PassePosition> {
    const d = s.m.device, module = d.createShaderModule({ label: 'position', code: WGSL }), V = GPUShaderStage.VERTEX, F = GPUShaderStage.FRAGMENT;
    const g1 = d.createBindGroupLayout({ entries: [0, 1].map((binding) => ({ binding, visibility: V | F, buffer: {} })) }), layout = d.createPipelineLayout({ bindGroupLayouts: [s.m.disposition, g1] });
    const faire = (n: string, primitive: GPUPrimitiveState) => d.createRenderPipelineAsync({ label: `position : ${n}`, layout, vertex: { module, entryPoint: `vs${n}` }, fragment: { module, entryPoint: `fs${n}`, targets: [{ format: s.m.format, blend: MELANGE }] }, primitive });
    const pl = await Promise.all([faire('Cercle', { topology: 'triangle-list', cullMode: 'front' }), faire('Cone', { topology: 'triangle-strip' }), faire('Point', { topology: 'triangle-strip' })]);
    const tampon = d.createBuffer({ label: 'position', size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    return new PassePosition(s, pl, tampon, d.createBindGroup({ layout: g1, entries: [s.teintes, tampon].map((buffer, binding) => ({ binding, resource: { buffer } })) }));
  }
  mettre(p: Position | null) {
    if (p && !this.vers) { this.x = p.point[0]; this.y = p.point[1]; this.cap = p.cap ?? 0; } this.vers = p; if (!p) this.montree = null; this.change = true; this.s.m.redessiner();
  }
  curseur(p: V3 | null) { this.cur = p; this.change = true; this.s.m.redessiner(); }
  preparer(c: Cadre) {
    const s = this.s, r = this.r, v = this.vers, [ox, oy] = s.origine; if (!this.change && this.relief === s.relief) return; this.relief = s.relief; this.change = false;
    if (v) {
      // Entre deux mesures le point glisse, au lieu de sauter.
      const loin = Math.hypot(v.point[0] - this.x, v.point[1] - this.y), k = s.m.aspect.sobre || loin > 60 ? 1 : 1 - Math.exp(-Math.min(c.dt, 0.05) * 5), dc = ((((v.cap ?? this.cap) - this.cap + 540) % 360) + 360) % 360 - 180;
      this.x += (v.point[0] - this.x) * k; this.y += (v.point[1] - this.y) * k; this.cap += dc * k; if (loin * (1 - k) > 0.05 || Math.abs(dc * (1 - k)) > 0.5) { this.change = true; s.relancer(); }
      const z = s.sol(this.x, this.y, v.z ?? 0); r[0] = this.x - ox; r[1] = this.y - oy; r[2] = z; r[3] = Math.max(1, v.precision); r[4] = (this.cap * Math.PI) / 180; r[5] = v.cap === null ? 0 : 1; r[6] = 1; const q = (this.montree ??= { x: 0, y: 0, z: 0 }); q.x = this.x; q.y = this.y; q.z = z;
    } else r[6] = 0;
    const q = this.cur; if (q) { r[8] = q[0] - ox; r[9] = q[1] - oy; r[10] = s.sol(q[0], q[1], q[2]); r[11] = 1; } else r[11] = 0;
    s.m.device.queue.writeBuffer(this.tampon, 0, r as Float32Array<ArrayBuffer>);
  }
  dessiner(_: Cadre, p: GPURenderPassEncoder) {
    if (!this.vers && !this.cur) return; p.setBindGroup(1, this.groupe); if (this.vers) { p.setPipeline(this.pl[0]); p.draw(36); p.setPipeline(this.pl[1]); p.draw(4); } p.setPipeline(this.pl[2]); p.draw(4, 2);
  }
  detruire() { this.tampon.destroy(); }
}
