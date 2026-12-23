// La neige qui tombe. Les flocons n'ont pas de mémoire : trois boîtes emboîtées suivent la caméra, chacun y tombe en
// rond à une place tirée de son numéro. Le relief les arrête. Près de l'œil, de gros flocons flous et rares ; au fond,
// des points fins : quelques milliers de petits carrés suffisent à remplir le ciel.
import { PERIODE, type Moteur } from '../rendu/moteur';
import type { Cadre, Passe } from '../types';
import { COMMUN_WGSL, MELANGE } from './commun';

/** Flocons dans une tempête, selon l'appareil. */
const NOMBRE = [1500, 2600, 4200] as const;
const CODE = /* wgsl */ `${COMMUN_WGSL}
struct S { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) f: vec3f, @location(2) @interpolate(flat) bleu: f32 };
const BOITES = array<f32, 3>(16.0, 64.0, ${PERIODE / 2}.0);   // des diviseurs de la période de V.camera
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> S {
  let k = min(ii % 5u, 2u); let B = BOITES[k]; let h = vec4f(hache(ii * 4u), hache(ii * 4u + 1u), hache(ii * 4u + 2u), hache(ii * 4u + 3u)); let t = V.avant.w;
  // Il tombe à 1 ou 2 m/s, porté par le vent, et se balance.
  let chute = vec3f(V.meteo.yz * (0.55 + 0.4 * h.w), -(1.0 + 0.9 * h.w)) * array<f32, 3>(1.0, 1.6, 3.2)[k];
  let berce = vec3f(sin(t * (0.7 + h.x) + h.y * 40.0), cos(t * (0.6 + h.z) + h.x * 40.0), 0.0) * 0.012 * B;
  // La boîte est poussée devant l'œil : peu de flocons tombent là où l'on ne regarde pas.
  let devant = V.avant.xyz * 0.42 * B; let r0 = (fract((h.xyz * B + berce + chute * t - V.camera.xyz - devant) / B) - 0.5) * B; let p = r0 + devant;
  let c = V.vp * vec4f(p, 1.0); var s: S; s.clip = NEANT; if (c.w < 1.2) { return s; }
  let vrai = array<f32, 3>(0.04, 0.10, 0.20)[k] * (0.6 + 0.8 * h.x) / (V.divers.y * c.w); let mini = 1.1 * V.ecran.z; let r = clamp(vrai, mini, 5.5 * V.ecran.z);
  let u = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0; s.uv = u * (r + 1.0); s.bleu = f32(ii & 1u);
  s.clip = vec4f(c.xy + s.uv * 2.0 / V.ecran.xy * c.w, c.zw);
  // Un flocon tout près serait net comme une bille : il est flou.
  let flou = smoothstep(2.4 * V.ecran.z, 5.5 * V.ecran.z, r);
  s.f = vec3f(r, mix(0.35, 1.0, flou), (1.0 - smoothstep(0.34 * B, 0.5 * B, length(r0))) * mix(0.95, 0.5, flou) * min(1.0, vrai / mini + 0.35)); return s;
}
@fragment fn fs(s: S) -> @location(0) vec4f {
  let l = length(s.uv); let doux = max(s.f.x * s.f.y, 0.9); let a = s.f.z * (1.0 - smoothstep(s.f.x - doux, s.f.x + 0.6, l)) * step(1.0 / s.clip.w, profondeur(s.clip.xy)); if (a < 0.01) { discard; }
  // Un sur deux est blanc, l'autre bleuté : sur la roche comme sur la neige, on en voit toujours tomber.
  return vec4f(mix(vec3f(1.0), mix(vec3f(0.68, 0.78, 0.92), vec3f(0.70, 0.80, 1.0), nuit()), s.bleu) * a, a);
}
`;

export class Flocons implements Passe {
  visible = true;
  private constructor(private m: Moteur, private pl: GPURenderPipeline) {}
  static async creer(m: Moteur): Promise<Flocons> {
    const d = m.device, module = d.createShaderModule({ label: 'flocons', code: CODE });
    return new Flocons(m, await d.createRenderPipelineAsync({ label: 'flocons', layout: d.createPipelineLayout({ bindGroupLayouts: [m.disposition] }), vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format: m.format, blend: MELANGE }] }, primitive: { topology: 'triangle-strip' } }));
  }
  private nombre() { const a = this.m.aspect; return a.sobre ? 0 : Math.round(NOMBRE[this.m.niveau] * Math.min(1, a.neige)); }
  get anime() { return this.nombre() > 0; }
  dessiner(_: Cadre, p: GPURenderPassEncoder) { const n = this.nombre(); if (n) { p.setPipeline(this.pl); p.draw(4, n); } }
  detruire() { this.visible = false; }
}
