// L'itinéraire ou la piste que l'on survole : un ruban de la couleur de chaque tronçon, qui coule vers l'arrivée, avec
// son départ et son drapeau. La partie faite pâlit.
import type { Moteur } from '../rendu/moteur';
import type { Cadre, Objet, Passe, Trajet, Troncon } from '../types';
import { COMMUN_WGSL, MELANGE } from './commun';
import { Ruban, TEINTE_LIAISON, TEINTE_REMONTEE, pipelinesRuban, type Pipelines } from './ruban';
import type { Lot, Sol } from './sol';

/** Un point tous les 9 m, moins serré pour un très long trajet. */
const PAS = 9, POINTS_MAX = 3600;

const BORNE = /* wgsl */ `${COMMUN_WGSL}
@group(1) @binding(0) var<uniform> B: array<vec4f, 2>;   // départ, arrivée : position locale, 1 si montré
struct S { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) f: vec2f };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) i: u32) -> S {
  let c = clipDe(B[i].xyz); var s: S; s.clip = NEANT; if (c.w < 2.0 || B[i].w < 0.5) { return s; }
  let u = vec2f(f32(vi & 1u), f32(vi >> 1u)); let m = select(vec4f(-11.0, 11.0, -11.0, 11.0), vec4f(-8.0, 28.0, -6.0, 42.0), i == 1u);
  s.uv = mix(m.xz, m.yw, u); s.clip = vec4f(c.xy + s.uv * V.ecran.z * 2.0 / V.ecran.xy * c.w, c.zw);
  s.f = vec2f(f32(i), mix(0.55, 1.0, vuAutour(pixelDe(c), c.w, 3.0))); return s;
}
fn boiteSd(p: vec2f, c: vec2f, d: vec2f) -> f32 { let q = abs(p - c) - d; return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0); }
@fragment fn fs(s: S) -> @location(0) vec4f {
  let encre = vec3f(0.12, 0.16, 0.25); let z = V.ecran.z; var c = vec3f(1.0); var a: f32;
  if (s.f.x < 0.5) { let l = length(s.uv); a = clamp((8.2 - l) * z, 0.0, 1.0); c = mix(vec3f(1.0), mix(encre, vec3f(1.0), clamp((2.4 - l) * z, 0.0, 1.0)), clamp((6.3 - l) * z, 0.0, 1.0)); }
  else {
    // Un drapeau à damier, bien planté.
    let p = s.uv; let q = vec2f(p.x, p.y + 1.6 * sin(p.x * 0.28) * smoothstep(1.0, 8.0, p.x)); let mat = boiteSd(p, vec2f(0.0, 17.5), vec2f(0.9, 18.0)); let toile = boiteSd(q, vec2f(12.0, 28.5), vec2f(11.0, 7.5));
    let boule = length(p) - 3.4; let d = min(min(mat, toile), boule); a = clamp((1.5 - d) * z, 0.0, 1.0);
    let damier = f32((i32(floor((q.x - 1.0) / 3.7)) + i32(floor((q.y - 21.0) / 3.75))) & 1); let bord = clamp((-min(mat, boule)) * z + 0.5, 0.0, 1.0);
    c = mix(vec3f(1.0), mix(vec3f(1.0), encre, damier), clamp(-toile * z + 0.5, 0.0, 1.0)); c = mix(c, encre, bord);
  }
  a *= s.f.y; return vec4f(c * a, a);
}
`;

export class PasseTrajet implements Passe {
  visible = true;
  private ruban: Ruban | null = null;
  private lot: Lot | null = null;
  private bornes: GPUBuffer; private groupe: GPUBindGroup;
  private b = new Float32Array(8);
  private fait = 0;

  private constructor(private m: Moteur, private sol: Sol, private pl: Pipelines, private borne: GPURenderPipeline, g1: GPUBindGroupLayout) {
    this.bornes = m.device.createBuffer({ label: 'bornes', size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.groupe = m.device.createBindGroup({ layout: g1, entries: [{ binding: 0, resource: { buffer: this.bornes } }] });
  }
  static async creer(m: Moteur, sol: Sol): Promise<PasseTrajet> {
    const d = m.device, g1 = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }] }), module = d.createShaderModule({ label: 'bornes', code: BORNE });
    const [pl, borne] = await Promise.all([pipelinesRuban(m), d.createRenderPipelineAsync({ label: 'bornes', layout: d.createPipelineLayout({ bindGroupLayouts: [m.disposition, g1] }), vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format: m.format, blend: MELANGE }] }, primitive: { topology: 'triangle-strip' } })]);
    return new PasseTrajet(m, sol, pl, borne, g1);
  }

  /** Montre un itinéraire, ou une piste que l'on survole ; null l'efface. */
  montrer(t: Trajet | Objet | null) {
    this.sol.oublier(this.lot); this.lot = null; this.ruban?.detruire(); this.ruban = null; this.fait = 0;
    const s = this.m.station; if (!t || !s) { this.m.redessiner(); return; }
    const troncons: Pick<Troncon, 'sorte' | 'couleur' | 'ligne'>[] = 'troncons' in t ? t.troncons : [{ sorte: t.sorte, couleur: t.sorte === 'piste' ? t.couleur : -1, ligne: t.ligne }];
    const total = 'troncons' in t ? t.longueur : t.longueur, pas = Math.max(PAS, total / (POINTS_MAX - 2 * troncons.length - 2)), o: number[] = []; let abs = 0;
    for (const k of troncons) {
      const L = k.ligne, teinte = k.sorte === 'remontee' ? TEINTE_REMONTEE : k.sorte === 'liaison' ? TEINTE_LIAISON : k.couleur < 0 ? 5 : k.couleur, sorte = k.sorte === 'remontee' ? 1 : 0; let reste = 0;
      const poser = (x: number, y: number, z: number, s1: number) => { const n = o.length; if (n && Math.hypot(o[n - 6] - x, o[n - 5] - y) < 1) { o[n - 2] = teinte; o[n - 1] = sorte; return; } o.push(x, y, z, s1, teinte, sorte); };
      poser(L[0], L[1], L[2], abs);
      for (let i = 3; i < L.length; i += 3) {
        const dx = L[i] - L[i - 3], dy = L[i + 1] - L[i - 2], dz = L[i + 2] - L[i - 1], l = Math.hypot(dx, dy); if (l < 1e-6) continue;
        for (let q = pas - reste; q <= l; q += pas) poser(L[i - 3] + (dx * q) / l, L[i - 2] + (dy * q) / l, L[i - 1] + (dz * q) / l, abs + q);
        reste = (reste + l) % pas; abs += l;
      }
      const n = L.length; poser(L[n - 3], L[n - 2], L[n - 1], abs);
    }
    const n = Math.min(o.length / 6, POINTS_MAX), xyz = new Float64Array(3 * n), r = (this.ruban = new Ruban(this.m, this.pl, n, 0, 3.1, 2.6));
    for (let i = 0; i < n; i++) { const [x, y, z, s1, c, q] = o.slice(6 * i, 6 * i + 6); xyz.set([x, y, z], 3 * i); r.mettre(i, x - s.x0, y - s.y0, z, s1, c, q); }
    r.envoyer(n);
    this.lot = this.sol.suivre(xyz, (e) => {
      r.caler(e); const b = this.b, z = n - 1;
      b.set([xyz[0] - s.x0, xyz[1] - s.y0, xyz[2] + e[0] + 1, 1, xyz[3 * z] - s.x0, xyz[3 * z + 1] - s.y0, xyz[3 * z + 2] + e[z] + 1, 1]); this.m.device.queue.writeBuffer(this.bornes, 0, b); this.m.redessiner();
    });
  }
  /** Le skieur a fait `metres` du trajet : ce qui est derrière lui pâlit. */
  avancer(metres: number) { if (!this.ruban || Math.abs(metres - this.fait) < 0.5) return; this.fait = metres; this.ruban.regler(metres); this.m.redessiner(); }
  /** Il coule tant qu'on le voit d'assez près pour s'en rendre compte. */
  get anime() { return !!this.ruban?.proche && !this.m.aspect.sobre; }

  dessiner(c: Cadre, p: GPURenderPassEncoder) { if (!this.ruban) return; this.ruban.dessiner(c, p); p.setPipeline(this.borne); p.setBindGroup(1, this.groupe); p.draw(4, 2); }
  detruire() { this.montrer(null); this.bornes.destroy(); }
}
