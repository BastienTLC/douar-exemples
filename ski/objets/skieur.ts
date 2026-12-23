// Où est le skieur : un cercle de précision peint sur la neige, une pastille avec son cap, un petit bonhomme qui
// descend et la trace de ses skis. Entre deux mesures GPS (une par seconde) il glisse vers l'endroit où il sera à la
// prochaine : le point ne saute pas et n'a pas une seconde de retard. Derrière une bosse, la pastille reste visible.
import type { Moteur } from '../rendu/moteur';
import type { Cadre, Passe, Position } from '../types';
import { COMMUN_WGSL, MELANGE } from './commun';
import { FORGE_WGSL, M, boite, cuire, tige } from './forge';
import { Ruban, pipelinesRuban, type Pipelines } from './ruban';
import type { Sol } from './sol';

/** Points de la trace, et leur écart (m). */
const TRACE = 72, PAS = 3;
/** Fléchi, les bâtons en arrière : il descend. */
const BONHOMME = [
  boite([0.15, 0.2, 0.05], [1.8, 0.15, 0.07], M.encre), boite([0.15, -0.2, 0.05], [1.8, 0.15, 0.07], M.encre),
  boite([0.02, 0.2, 0.3], [0.26, 0.24, 0.46], M.pantalon, { avance: 0.16 }), boite([0.02, -0.2, 0.3], [0.26, 0.24, 0.46], M.pantalon, { avance: 0.16 }),
  boite([0.08, 0, 0.66], [0.42, 0.62, 0.34], M.pantalon, { avance: -0.12 }),
  boite([0.02, 0, 1.08], [0.38, 0.64, 0.58], M.skieur, { haut: [0.85, 0.86], avance: 0.24 }), boite([-0.2, 0, 1.12], [0.22, 0.42, 0.46], M.teinte, { avance: 0.2 }),
  tige([0.2, 0.38, 1.22], [0.5, 0.46, 0.92], 0.1, 0.09, M.skieur, 5), tige([0.2, -0.38, 1.22], [0.5, -0.46, 0.92], 0.1, 0.09, M.skieur, 5),
  tige([-0.45, 0.62, 0.42], [0.54, 0.48, 0.94], 0.03, 0.03, M.encre, 3), tige([-0.45, -0.62, 0.42], [0.54, -0.48, 0.94], 0.03, 0.03, M.encre, 3),
  boite([0.36, 0, 1.58], [0.38, 0.36, 0.38], M.neige, { haut: [0.72, 0.72] }), boite([0.52, 0, 1.56], [0.12, 0.32, 0.13], M.vitre),
];

const CODE = (sommets: number) => /* wgsl */ `${COMMUN_WGSL}${FORGE_WGSL}
struct Skieur { p: vec4f, n: vec4f, f: vec4f };   // position locale, cap (rad) | normale du sol, précision (m) | cap connu, penché, 0, 0
@group(1) @binding(0) var<uniform> K: Skieur;
@group(1) @binding(1) var<storage, read> sommets: array<Sommet>;
const BLEU = vec3f(0.075, 0.42, 0.98);
fn css(w: f32) -> f32 { return V.ecran.z * w * V.divers.y; }
fn centre() -> vec4f { return clipDe(K.p.xyz); }
/** Jugé sur sa silhouette, des genoux à la tête : le sol devant ses pieds ne le cache pas. */
fn visible(c: vec4f) -> f32 {
  let h = max(1.35, 27.0 * css(c.w)); var v = 0.0;
  for (var i = 1; i < 4; i++) { let q = clipDe(K.p.xyz + vec3f(0.0, 0.0, h * 0.55 * f32(i))); v += vu(pixelDe(q), q.w - 1.0 - 0.006 * q.w) / 3.0; }
  return v;
}

struct D { @builtin(position) clip: vec4f };
const COINS = array<u32, 36>(0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5);
@vertex fn vsDisque(@builtin(vertex_index) vi: u32) -> D {
  let c = COINS[vi]; let r = K.n.w; var s: D; s.clip = NEANT; let q = centre();
  if (q.w > 1.0 && r < 17.0 * css(q.w)) { return s; }
  s.clip = clipDe(K.p.xyz + vec3f(select(-r, r, (c & 1u) != 0u), select(-r, r, (c & 2u) != 0u), select(-1.0, 1.0, (c & 4u) != 0u) * (r * 0.9 + 6.0))); return s;
}
@fragment fn fsDisque(s: D) -> @location(0) vec4f {
  let w = profondeur(s.clip.xy); if (w > 1e8) { discard; }
  let q = rayon(s.clip.xy) * w - K.p.xyz - V.ancre.xyz; let l = length(q.xy); let r = K.n.w; if (l > r) { discard; }
  let px = css(w); let a = 0.11 + 0.10 * smoothstep(0.55, 1.0, l / r) + 0.5 * smoothstep(r - 2.2 * px, r - 1.0 * px, l) * (1.0 - smoothstep(r - 0.6 * px, r, l)); return vec4f(BLEU * a, a);
}

struct G { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) f: vec2f };
@vertex fn vsGalet(@builtin(vertex_index) vi: u32) -> G {
  let c = centre(); var s: G; s.clip = NEANT; if (c.w < 2.0) { return s; }
  let r = max(1.5, 30.0 * css(c.w)); let u = (vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0) * 1.0;
  // Posé sur la pente, un peu relevé vers l'œil : lisible même de profil.
  let n = normalize(K.n.xyz - V.avant.xyz * 0.55); let a = vec3f(sin(K.p.w), cos(K.p.w), 0.0); let y = normalize(a - n * dot(a, n)); let x = cross(y, n);
  s.clip = clipDe(K.p.xyz + (x * u.x + y * u.y) * r); s.uv = u; let v = visible(c); s.f = vec2f(mix(0.62, 1.0, v), 1.0 / 30.0 / V.ecran.z); return s;
}
@fragment fn fsGalet(s: G) -> @location(0) vec4f {
  let l = length(s.uv); let f = max(s.f.y, fwidth(l) * 0.7); let p = s.uv;
  // Le bec du cap : un triangle qui dépasse du disque.
  let bec = max(dot(vec2f(abs(p.x), p.y) - vec2f(0.0, 0.97), normalize(vec2f(1.0, 0.72))), 0.30 - p.y) + (1.0 - K.f.x) * 9.0;
  let disque = l - 0.52; let forme = min(disque, bec); let blanc = 1.0 - smoothstep(-f, f, forme); let bleu = 1.0 - smoothstep(-f, f, min(l - 0.41, bec + 0.10));
  let halo = 0.42 * exp(-max(forme, 0.0) * 7.5) * (1.0 - smoothstep(0.8, 1.0, l));
  let a = max(blanc, halo); return vec4f(mix(BLEU * 0.8, mix(vec3f(1.0), BLEU, bleu), blanc) * a, a) * s.f.x;
}

struct B { @builtin(position) clip: vec4f, @location(0) @interpolate(flat) c: vec4f };
@vertex fn vsBonhomme(@builtin(vertex_index) vi: u32) -> B {
  let c = centre(); var s: B; s.clip = NEANT; if (c.w < 2.0) { return s; }
  // De très loin ou de tout en haut, la pastille suffit.
  let a = visible(c) * (1.0 - smoothstep(1300.0, 1900.0, c.w)) * smoothstep(0.97, 0.90, -V.avant.z); if (a < 0.02) { return s; }
  let e = max(1.35, 27.0 * css(c.w)); let d = vec2f(sin(K.p.w), cos(K.p.w)); let g = vec2f(-d.y, d.x); let o = -(K.p.xyz + V.ancre.xyz);
  let m = sommets[ordre(vec3f(dot(o.xy, d), dot(o.xy, g), o.z)) * ${sommets}u + vi];
  // Il se penche dans le virage et suit la pente sous ses skis.
  let q = vec3f(m.p.x, m.p.y + m.p.z * K.f.y, m.p.z); let pente = -(K.n.x * d.x + K.n.y * d.y) / max(K.n.z, 0.3); let l = normaleDe(m.n);
  s.clip = clipDe(K.p.xyz + vec3f(d * q.x + g * q.y, q.z + q.x * clamp(pente, -0.8, 0.8)) * e);
  let mat = m.n >> 24u; var k = matiere(mat, vec3f(0.98, 0.72, 0.10), 0.0); if (mat == 8u) { k = vec3f(0.95, 0.24, 0.16); }
  s.c = vec4f(min(eclairer(k, vec3f(d * l.x + g * l.y, l.z)) * mix(1.0, 1.9, nuit()), vec3f(1.0)), a); return s;
}
@fragment fn fsBonhomme(s: B) -> @location(0) vec4f { return vec4f(s.c.rgb * s.c.a, s.c.a); }
`;

export interface Etat { x: number; y: number; z: number; cap: number | null }
const tour = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

export class Skieur implements Passe {
  visible = true;
  private k = new Float32Array(12);
  private uniforme: GPUBuffer; private groupe: GPUBindGroup; private trace: Ruban;
  private de: Etat | null = null; private vers: Etat | null = null; private t0 = 0; private duree = 1; private mesure = 0; private precision = 0;
  private etatCourant: Etat = { x: 0, y: 0, z: 0, cap: null };
  private points: number[] = []; private long = 0; private penche = 0; private capAvant = 0;

  private constructor(private m: Moteur, private sol: Sol, ruban: Pipelines, private pl: GPURenderPipeline[], g1: GPUBindGroupLayout, private sommets: GPUBuffer, private nSommets: number) {
    this.uniforme = m.device.createBuffer({ label: 'skieur', size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.groupe = m.device.createBindGroup({ layout: g1, entries: [{ binding: 0, resource: { buffer: this.uniforme } }, { binding: 1, resource: { buffer: sommets } }] });
    this.trace = new Ruban(m, ruban, TRACE, 1, 2.6, 0.75);
  }
  static async creer(m: Moteur, sol: Sol): Promise<Skieur> {
    const d = m.device, { donnees, plan } = cuire([BONHOMME]), sommets = d.createBuffer({ label: 'bonhomme', size: donnees.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); d.queue.writeBuffer(sommets, 0, donnees);
    const g1 = d.createBindGroupLayout({ label: 'skieur', entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }, { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } }] });
    const module = d.createShaderModule({ label: 'skieur', code: CODE(plan[0][1]) }), layout = d.createPipelineLayout({ bindGroupLayouts: [m.disposition, g1] });
    const faire = (nom: string, primitive: GPUPrimitiveState) => d.createRenderPipelineAsync({ label: `skieur : ${nom}`, layout, vertex: { module, entryPoint: `vs${nom}` }, fragment: { module, entryPoint: `fs${nom}`, targets: [{ format: m.format, blend: MELANGE }] }, primitive });
    const [ruban, ...pl] = await Promise.all([pipelinesRuban(m), faire('Disque', { topology: 'triangle-list', cullMode: 'front' }), faire('Galet', { topology: 'triangle-strip' }), faire('Bonhomme', { topology: 'triangle-list', cullMode: 'back' })]);
    return new Skieur(m, sol, ruban, pl, g1, sommets, plan[0][1]);
  }

  /** Une mesure GPS (ou simulée) ; null éteint. */
  mettre(p: Position | null) {
    this.m.redessiner();
    if (!p) { this.de = this.vers = null; this.oublierTrace(); return; }
    const t = performance.now(), ici = this.etat(t), saut = !ici || Math.hypot(ici.x - p.point[0], ici.y - p.point[1]) > 150;
    this.duree = this.mesure ? Math.min(2500, Math.max(60, 0.5 * this.duree + 0.5 * (t - this.mesure))) : 1000; this.mesure = t; this.precision = p.precision;
    // Là où il sera à la prochaine mesure, un peu en deçà : on ne dépasse pas la réalité dans un virage.
    const dt = p.cap !== null && p.vitesse > 0.7 ? (0.65 * this.duree) / 1000 : 0, c = ((p.cap ?? 0) * Math.PI) / 180;
    this.vers = { x: p.point[0] + Math.sin(c) * p.vitesse * dt, y: p.point[1] + Math.cos(c) * p.vitesse * dt, z: p.z ?? this.m.station?.alt[0] ?? 0, cap: p.cap ?? ici?.cap ?? null };
    this.de = saut ? { ...this.vers, x: p.point[0], y: p.point[1] } : { ...ici! }; this.t0 = t; if (saut) this.oublierTrace();
  }
  private oublierTrace() { this.points = []; this.long = 0; this.trace.envoyer(0); }

  /** Où le dessiner à cet instant. À donner aussi à la caméra qui suit : elle et lui bougent ensemble. */
  etat(t = performance.now()): Etat | null {
    const a = this.de, b = this.vers; if (!a || !b) return null;
    const k = Math.min(1, (t - this.t0) / this.duree), o = this.etatCourant, kc = 1 - (1 - k) ** 3;
    o.x = a.x + (b.x - a.x) * k; o.y = a.y + (b.y - a.y) * k; o.z = this.sol.z(o.x, o.y, a.z + (b.z - a.z) * k); o.cap = b.cap === null ? null : a.cap === null ? b.cap : a.cap + tour(b.cap - a.cap) * kc;
    return o;
  }
  get anime() { return !!this.vers && performance.now() - this.t0 < this.duree + 60; }

  preparer(c: Cadre) {
    const e = this.etat(), s = this.m.station, k = this.k; if (!e || !s) return;
    const { x, y, z, cap } = e, d = 6, g = this.sol, nx = g.z(x - d, y, z) - g.z(x + d, y, z), ny = g.z(x, y - d, z) - g.z(x, y + d, z), l = Math.hypot(nx, ny, 2 * d);
    const vire = cap === null ? 0 : tour(cap - this.capAvant) / Math.max(c.dt, 0.016); this.capAvant = cap ?? 0;
    this.penche += (Math.max(-0.35, Math.min(0.35, -vire * 0.006)) - this.penche) * Math.min(1, c.dt * 5);
    k[0] = x - s.x0; k[1] = y - s.y0; k[2] = z + 0.3; k[3] = ((cap ?? (this.m.map.camera.heading * 180) / Math.PI) * Math.PI) / 180;
    k[4] = nx / l; k[5] = ny / l; k[6] = (2 * d) / l; k[7] = this.precision; k[8] = cap === null ? 0 : 1; k[9] = this.penche;
    this.m.device.queue.writeBuffer(this.uniforme, 0, k); this.tracer(k[0], k[1], z);
  }
  private tracer(x: number, y: number, z: number) {
    const p = this.points, n = p.length, l = n ? Math.hypot(x - p[n - 4], y - p[n - 3]) : PAS; if (l < PAS) return;
    this.long += n ? l : 0; if (n >= TRACE * 4) p.splice(0, 4); p.push(x, y, z, this.long);
    for (let i = 0; i < p.length / 4; i++) this.trace.mettre(i, p[4 * i], p[4 * i + 1], p[4 * i + 2], p[4 * i + 3], 0, 0);
    this.trace.envoyer(p.length / 4);
  }
  dessiner(c: Cadre, p: GPURenderPassEncoder) {
    if (!this.vers) return;
    this.trace.dessiner(c, p); p.setBindGroup(1, this.groupe);
    p.setPipeline(this.pl[0]); p.draw(36); p.setPipeline(this.pl[1]); p.draw(4); p.setPipeline(this.pl[2]); p.draw(this.nSommets);
  }
  detruire() { this.uniforme.destroy(); this.sommets.destroy(); this.trace.detruire(); }
}
