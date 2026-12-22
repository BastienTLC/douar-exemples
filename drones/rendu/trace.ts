// La trajectoire dans l'espace : un ruban face à la caméra, coloré par le dégagement, des chevrons qui
// filent dans le sens du vol, un rideau jusqu'au sol pour lire la hauteur, et ce que le drone a déjà volé.
// Derrière un immeuble ou un arbre, le ruban continue en pointillé : on sait toujours où il passe.

import type { Cadre, Passe, Trajectoire, V3 } from '../types';
import { ECHANTILLONS, VUE_WGSL, type Moteur } from './moteur';

const FLOTTANTS = 8, MAX_VOLE = 6000;

const CODE = /* wgsl */ `${VUE_WGSL}
struct Reglage { a: vec4f, b: vec4f };   // marge, s du drone, révélation (m), longueur | largeur px, rideau, opacité, volé (1)
struct Pt { p: vec4f, q: vec4f };        // local à la grille, s | dégagement, sol local, phase, -
@group(1) @binding(0) var<uniform> R: Reglage;
@group(1) @binding(1) var<storage, read> pts: array<Pt>;
struct S { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) s: f32, @location(2) d: f32, @location(3) w: f32, @location(4) h: f32, @location(5) @interpolate(flat) ph: f32 };
var<private> C: array<vec2f, 6> = array<vec2f, 6>(vec2f(0, -1), vec2f(1, -1), vec2f(1, 1), vec2f(0, -1), vec2f(1, 1), vec2f(0, 1));

fn couleur(d: f32) -> vec3f {
  let citron = vec3f(0.737, 0.941, 0.325); let ambre = vec3f(1.0, 0.69, 0.125); let rouge = vec3f(1.0, 0.30, 0.24);
  return mix(rouge, mix(ambre, citron, smoothstep(R.a.x * 1.15, R.a.x * 2.4, d)), smoothstep(R.a.x * 0.9, R.a.x * 1.05, d));
}
fn clipDe(p: vec3f) -> vec4f { return V.vp * vec4f(p + V.grille.xyz, 1.0); }

@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> S {
  let c = C[vi]; let a = pts[ii]; let b = pts[ii + 1u];
  var o: S;
  var ca = clipDe(a.p.xyz); var cb = clipDe(b.p.xyz);
  let N = 0.3;
  if (ca.w < N && cb.w < N) { o.clip = vec4f(0, 0, -1, 1); return o; }
  // Un bout derrière la caméra : ramené juste devant.
  if (ca.w < N) { ca = mix(ca, cb, (N - ca.w) / (cb.w - ca.w)); }
  if (cb.w < N) { cb = mix(cb, ca, (N - cb.w) / (ca.w - cb.w)); }
  let e = V.ecran.xy * 0.5;
  let sa = ca.xy / ca.w * e; let sb = cb.xy / cb.w * e;
  let dir = normalize(sb - sa + vec2f(1e-5, 0.0)); let n = vec2f(-dir.y, dir.x);
  let q = mix(ca, cb, c.x);
  // Large d'au moins quelques pixels, et de 24 cm de près.
  let l = max(R.b.x * V.ecran.z, 0.24 * V.ecran.y / (2.0 * V.haut.w * q.w)) * 0.5 + 1.0;
  let px = mix(sa, sb, c.x) + n * c.y * l + dir * (c.x * 2.0 - 1.0) * l * 0.35;
  o.clip = vec4f(px / e * q.w, q.z, q.w);
  o.uv = vec2f(c.x, c.y * l); o.s = mix(a.p.w, b.p.w, c.x); o.d = mix(a.q.x, b.q.x, c.x); o.w = q.w; o.h = l; o.ph = a.q.z;
  return o;
}
@fragment fn fs(i: S) -> @location(0) vec4f {
  if (i.s > R.a.z) { discard; }
  let bord = 1.0 - smoothstep(i.h - 1.6, i.h - 0.2, abs(i.uv.y));
  let vole = R.b.w > 0.5;
  let vis = visibilite(i.clip.xy, i.w);
  var c = couleur(i.d);
  if (vole) { c = vec3f(0.93, 0.97, 1.0); }
  // Chevrons : un tous les 12 m, plus larges de loin.
  let pas = 12.0 * exp2(ceil(max(0.0, log2(i.w / 350.0))));
  let f = fract((i.s - V.avant.w * pas * 0.55 + abs(i.uv.y) / i.h * pas * 0.16) / pas);
  let chevron = smoothstep(0.0, 0.05, f) * (1.0 - smoothstep(0.13, 0.2, f));
  let passe = smoothstep(R.a.y + 0.5, R.a.y - 0.5, i.s) * step(0.5, R.a.y);
  var al = 0.92;
  if (!vole) { c = mix(c * 0.86, mix(c, vec3f(1.0), 0.75), chevron); al = mix(0.92, 0.30, passe); }
  // Le front de la révélation brille.
  let front = exp(-max(R.a.z - i.s, 0.0) / 14.0) * step(R.a.z, R.a.w - 0.5);
  c = mix(c, vec3f(1.0), front);
  // Caché : un pointillé discret.
  let tiret = step(fract(i.s / (pas * 0.5)), 0.5);
  al *= mix(0.32 * tiret * select(1.0, 0.0, vole), 1.0, vis) * bord * R.b.z;
  al *= smoothstep(1.5, 9.0, i.w);   // tout près de l'œil (caméra embarquée), il s'efface
  return vec4f(c * al, al);
}

// ------------------------------------------------ rideau jusqu'au sol
@vertex fn vsRideau(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> S {
  let c = C[vi]; let a = pts[ii]; let b = pts[ii + 1u]; let k = c.y * 0.5 + 0.5;
  let haut = mix(a.p.xyz, b.p.xyz, c.x); let bas = mix(a.q.y, b.q.y, c.x);
  var o: S;
  o.clip = clipDe(vec3f(haut.xy, mix(bas, haut.z, k)));
  o.uv = vec2f(c.x, k); o.s = mix(a.p.w, b.p.w, c.x); o.d = mix(a.q.x, b.q.x, c.x); o.w = o.clip.w; o.h = haut.z - bas; o.ph = a.q.z;
  return o;
}
@fragment fn fsRideau(i: S) -> @location(0) vec4f {
  let ls = fwidth(i.s); let lh = max(fwidth(i.uv.y * i.h), 1e-4);
  if (i.s > R.a.z) { discard; }
  let fin = 1.0 - smoothstep(0.02, 0.1, ls / 25.0);
  let t = abs(fract(i.s / 25.0 + 0.5) - 0.5) * 25.0;
  let filet = (1.0 - smoothstep(ls * 0.5, ls * 1.5, t)) * fin;
  let pied = 1.0 - smoothstep(lh * 1.0, lh * 2.2, i.uv.y * i.h);
  let passe = smoothstep(R.a.y + 0.5, R.a.y - 0.5, i.s) * step(0.5, R.a.y);
  let al = (0.035 + 0.10 * pow(i.uv.y, 3.0) + 0.26 * filet * i.uv.y + 0.5 * pied) * R.b.y * R.b.z * mix(1.0, 0.25, passe) * visibilite(i.clip.xy, i.w);
  return vec4f(couleur(i.d) * al, al);
}
`;

interface Ligne { pts: GPUBuffer; reglage: GPUBuffer; groupe: GPUBindGroup; n: number; longueur: number }

export class PasseTrace implements Passe {
  visible = true; anime = true;
  rideau = true;
  /** 0 à 1 : la trajectoire se dessine depuis le départ. */
  revelation = 1;
  /** Mètres parcourus par le drone : le ruban s'efface derrière lui. */
  s = 0;
  private marge = 3;
  private ruban: GPURenderPipeline | null = null; private voile: GPURenderPipeline | null = null;
  private g1: GPUBindGroupLayout;
  private prevue: Ligne | null = null; private volee: Ligne | null = null;
  private vole: number[] = []; private dernier: V3 | null = null; private sVole = 0; private aEnvoyer = 0;

  constructor(private m: Moteur) {
    const d = m.device, vf = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    this.g1 = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: vf, buffer: { type: 'uniform' } }, { binding: 1, visibility: vf, buffer: { type: 'read-only-storage' } }] });
    const module = d.createShaderModule({ label: 'trace', code: CODE }), layout = d.createPipelineLayout({ bindGroupLayouts: [m.disposition, this.g1] });
    const melange: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
    const pipe = (vs: string, fs: string) => d.createRenderPipelineAsync({
      label: vs, layout, vertex: { module, entryPoint: vs }, fragment: { module, entryPoint: fs, targets: [{ format: m.format, blend: { color: melange, alpha: melange } }] },
      primitive: { topology: 'triangle-list' }, multisample: { count: ECHANTILLONS }, depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'greater-equal' },
    });
    void pipe('vs', 'fs').then((p) => (this.ruban = p));
    void pipe('vsRideau', 'fsRideau').then((p) => (this.voile = p));
  }

  private ligne(n: number): Ligne {
    const d = this.m.device, pts = d.createBuffer({ size: Math.max(2, n) * FLOTTANTS * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const reglage = d.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    return { pts, reglage, n, longueur: 0, groupe: d.createBindGroup({ layout: this.g1, entries: [{ binding: 0, resource: { buffer: reglage } }, { binding: 1, resource: { buffer: pts } }] }) };
  }
  private liberer(l: Ligne | null) { l?.pts.destroy(); l?.reglage.destroy(); }

  trajectoire(t: Trajectoire | null, marge: number) {
    this.liberer(this.prevue);
    this.prevue = null; this.marge = marge;
    if (!t || t.points.length < 2) return;
    const o = this.m.grille.origine, l = this.ligne(t.points.length), f = new Float32Array(t.points.length * FLOTTANTS);
    const phases = ['decollage', 'transit', 'mission', 'retour', 'atterrissage'];
    t.points.forEach((q, i) => f.set([q.p[0] - o[0], q.p[1] - o[1], q.p[2] - o[2], q.s, q.degagement, q.sol - o[2], phases.indexOf(q.phase), 0], i * FLOTTANTS));
    // Au décollage et à l'atterrissage le sol est près : ce n'est pas un danger, la couleur ne doit pas le dire.
    t.points.forEach((q, i) => { if (q.phase === 'decollage' || q.phase === 'atterrissage') f[i * FLOTTANTS + 4] = 60; });
    this.m.device.queue.writeBuffer(l.pts, 0, f);
    l.longueur = t.longueur;
    this.prevue = l;
  }

  /** Ajoute une position au sillage du vol. */
  passer(p: V3, sol: number) {
    if (this.dernier && Math.hypot(p[0] - this.dernier[0], p[1] - this.dernier[1], p[2] - this.dernier[2]) < 0.8) return;
    if (this.vole.length / FLOTTANTS >= MAX_VOLE) return;
    if (this.dernier) this.sVole += Math.hypot(p[0] - this.dernier[0], p[1] - this.dernier[1], p[2] - this.dernier[2]);
    this.dernier = [...p];
    const o = this.m.grille.origine;
    this.vole.push(p[0] - o[0], p[1] - o[1], p[2] - o[2], this.sVole, 60, sol - o[2], 0, 0);
  }
  effacer() { this.vole = []; this.dernier = null; this.sVole = 0; this.aEnvoyer = 0; }

  preparer(_: Cadre) {
    const q = this.m.device.queue;
    if (this.prevue) q.writeBuffer(this.prevue.reglage, 0, new Float32Array([this.marge, this.s, this.revelation >= 1 ? 1e9 : this.revelation * this.prevue.longueur, this.prevue.longueur, 4.5, this.rideau ? 1 : 0, 1, 0]));
    const n = this.vole.length / FLOTTANTS;
    if (n > 1) {
      this.volee ??= this.ligne(MAX_VOLE);
      if (n !== this.aEnvoyer) {
        const debut = Math.min(this.aEnvoyer, n) * FLOTTANTS;
        q.writeBuffer(this.volee.pts, debut * 4, new Float32Array(this.vole.slice(debut)));
        this.aEnvoyer = n;
      }
      q.writeBuffer(this.volee.reglage, 0, new Float32Array([this.marge, 0, 1e9, this.sVole, 2.2, 0, 0.85, 1]));
    }
  }
  dessiner(_: Cadre, p: GPURenderPassEncoder) {
    if (this.prevue && this.voile && this.rideau) { p.setPipeline(this.voile); p.setBindGroup(1, this.prevue.groupe); p.draw(6, this.prevue.n - 1); }
    if (!this.ruban) return;
    p.setPipeline(this.ruban);
    const n = this.vole.length / FLOTTANTS;
    if (this.volee && n > 1) { p.setBindGroup(1, this.volee.groupe); p.draw(6, n - 1); }
    if (this.prevue) { p.setBindGroup(1, this.prevue.groupe); p.draw(6, this.prevue.n - 1); }
  }
  detruire() { this.liberer(this.prevue); this.liberer(this.volee); }
}
