// Le rendu des drones : matériaux physiques (GGX, fibre de carbone, reflets d'un ciel analytique), hélices
// qui tournent puis se fondent en disque, feux de navigation, ombre posée sur la carte. Sert deux fois :
// comme passe du moteur (sur la carte) et dans une vitrine (le hangar), avec le même pipeline.

import type { Cadre, Drone, Maillage, Passe, V3 } from '../types';
import { ECHANTILLONS, VUE_WGSL } from './moteur';

const OCTETS_DRONE = 128 + 12 * 48;

const CODE = /* wgsl */ `${VUE_WGSL}
struct Rotor { centre: vec4f, axe: vec4f, etat: vec4f };   // w : rayon | sens | angle, régime 0..1, -, -
struct D {
  rx: vec4f, ry: vec4f, rz: vec4f,   // axes du drone dans le monde ; w = position relative à la caméra
  a: vec4f,                          // échelle, opacité, surbrillance, nombre de rotors
  sol: vec4f,                        // altitude du sol - caméra, rayon de l'ombre, force de l'ombre, clair (vitrine)
  teinte: vec4f,
  rab: array<vec4f, 2>,
  rotors: array<Rotor, 12>,
};
struct Mat { couleur: vec4f, p: vec4f };   // linéaire, émission | métal, rugosité, carbone, -
@group(1) @binding(0) var<uniform> U: D;
@group(1) @binding(1) var<storage, read> mats: array<Mat>;

struct S { @builtin(position) clip: vec4f, @location(0) loc: vec3f, @location(1) n: vec3f, @location(2) nl: vec3f, @location(3) @interpolate(flat) id: vec2u, @location(4) p: vec3f, @location(5) w: f32 };

fn tourner(p: vec3f, axe: vec3f, an: f32) -> vec3f {
  let c = cos(an); let s = sin(an);
  return p * c + cross(axe, p) * s + axe * dot(axe, p) * (1.0 - c);
}
fn monde(p: vec3f) -> vec3f { return U.rx.xyz * p.x + U.ry.xyz * p.y + U.rz.xyz * p.z; }
fn centre() -> vec3f { return vec3f(U.rx.w, U.ry.w, U.rz.w); }

@vertex fn vs(@location(0) p0: vec3f, @location(1) n0: vec3f, @location(2) id: vec2u) -> S {
  var p = p0; var n = n0;
  if (id.y < 12u) {
    let r = U.rotors[id.y];
    p = r.centre.xyz + tourner(p - r.centre.xyz, r.axe.xyz, r.etat.x);
    n = tourner(n, r.axe.xyz, r.etat.x);
  }
  var o: S;
  o.p = centre() + monde(p) * U.a.x;
  o.clip = V.vp * vec4f(o.p, 1.0);
  o.w = o.clip.w; o.loc = p; o.nl = n; o.n = monde(n); o.id = id;
  return o;
}

fn ciel(r: vec3f, rug: f32) -> vec3f {
  let nuit = V.soleil.w;
  let h = smoothstep(-0.35 - rug * 0.4, 0.35 + rug * 0.4, r.z);
  let sol = mix(vec3f(0.20, 0.21, 0.19), vec3f(0.035, 0.045, 0.06), nuit);
  let horizon = mix(vec3f(0.86, 0.90, 0.95), vec3f(0.10, 0.15, 0.22), nuit);
  let zenith = mix(vec3f(0.30, 0.48, 0.78), vec3f(0.03, 0.06, 0.12), nuit);
  var c = mix(sol, mix(horizon, zenith, smoothstep(0.0, 0.8, r.z)), h);
  // Boîtes à lumière de studio : ce qui fait lire les courbes d'une coque.
  let a = smoothstep(0.55 - rug * 0.5, 0.9, r.z) * smoothstep(0.75, 0.2 - rug * 0.3, abs(r.x + 0.25));
  return c + a * mix(0.55, 0.32, nuit) * (1.0 - rug * 0.6);
}

@fragment fn fs(i: S, @builtin(front_facing) devant: bool) -> @location(0) vec4f {
  let vis = visibilite(i.clip.xy, i.w);
  if (vis <= 0.0) { discard; }
  let m = mats[i.id.x];
  var n = normalize(i.n) * select(-1.0, 1.0, devant);
  let v = normalize(-i.p);
  var base = m.couleur.rgb; var rug = clamp(m.p.y, 0.06, 1.0);
  // Fibre de carbone : armure sergé 2/2, 5 mm, éteinte quand elle passe sous le pixel.
  let q = select(select(i.loc.xy, i.loc.xz, abs(i.nl.y) > 0.6), i.loc.yz, abs(i.nl.x) > 0.6) * 200.0;
  let fin = 1.0 - smoothstep(0.15, 0.6, max(length(fwidth(q)), 1e-4));
  if (m.p.z > 0.5) {
    let c = floor(q); let t = (i32(c.x) + i32(c.y)) & 3;
    let chaine = select(0.0, 1.0, t < 2);
    let bombe = select(fract(q.x), fract(q.y), chaine > 0.5) - 0.5;
    n = normalize(n + monde(select(vec3f(bombe, 0.0, 0.0), vec3f(0.0, bombe, 0.0), chaine > 0.5)) * 0.35 * fin);
    base *= mix(1.0, 0.65 + 0.7 * chaine, fin);
    rug = mix(rug, 0.28, 0.5);
  }
  let l = normalize(V.soleil.xyz); let h = normalize(l + v);
  let nl = max(dot(n, l), 0.0); let nv = max(dot(n, v), 1e-3); let nh = max(dot(n, h), 0.0); let vh = max(dot(v, h), 0.0);
  let f0 = mix(vec3f(0.04), base, m.p.x);
  let a = rug * rug; let a2 = a * a;
  let dd = nh * nh * (a2 - 1.0) + 1.0;
  let k = (rug + 1.0) * (rug + 1.0) / 8.0;
  let F = f0 + (1.0 - f0) * pow(1.0 - vh, 5.0);
  let spec = a2 / (3.14159 * dd * dd) * F / max(4.0 * (nl * (1.0 - k) + k) * (nv * (1.0 - k) + k), 1e-3);
  let force = mix(2.6, 0.9, V.soleil.w);
  let diffus = base * (1.0 - m.p.x);
  let ao = 0.62 + 0.38 * smoothstep(-0.9, 0.6, n.z);
  let Fr = f0 + (max(vec3f(1.0 - rug), f0) - f0) * pow(1.0 - nv, 5.0);
  var c = (diffus / 3.14159 + spec) * nl * force;
  c += diffus * ciel(n, 1.0) * ao * 0.85 + ciel(reflect(-v, n), rug) * Fr * ao;
  c += m.couleur.rgb * m.couleur.w;
  c += U.teinte.rgb * U.a.z * pow(1.0 - nv, 2.5);
  c = c / (c + 0.72) * 1.42;   // tons doux
  // Pales : pleines à l'arrêt, elles s'effacent dans leur disque.
  var al = vis * U.a.y;
  if (i.id.y < 12u) { al *= mix(1.0, 0.16, smoothstep(0.08, 0.45, U.rotors[i.id.y].etat.y)); }
  return vec4f(pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.2)) * al, al);
}

// ------------------------------------------------ disque d'une hélice lancée
struct Q { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) w: f32, @location(2) @interpolate(flat) i: u32, @location(3) c: vec4f };
var<private> COIN: array<vec2f, 6> = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1));

@vertex fn vsDisque(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> Q {
  let r = U.rotors[ii]; let q = COIN[vi];
  let u = normalize(cross(select(vec3f(0, 0, 1), vec3f(0, 1, 0), abs(r.axe.z) > 0.9), r.axe.xyz)); let w = cross(r.axe.xyz, u);
  let p = centre() + monde(r.centre.xyz + (u * q.x + w * q.y) * r.centre.w * 1.01) * U.a.x;
  var o: Q; o.clip = V.vp * vec4f(p, 1.0); o.uv = q; o.w = o.clip.w; o.i = ii; return o;
}
@fragment fn fsDisque(i: Q) -> @location(0) vec4f {
  let r = length(i.uv); let ro = U.rotors[i.i];
  let bord = 1.0 - smoothstep(0.985, 1.0, r);
  let an = atan2(i.uv.y, i.uv.x) - ro.etat.x;
  let traine = pow(0.5 + 0.5 * cos(2.0 * an), 3.0);
  let anneau = smoothstep(0.90, 0.97, r) * bord;
  let voile = (0.05 + 0.10 * traine) * smoothstep(0.08, 0.3, r) * bord + anneau * 0.16;
  let al = voile * smoothstep(0.08, 0.45, ro.etat.y) * visibilite(i.clip.xy, i.w) * U.a.y;
  let teinte = mix(vec3f(0.62, 0.66, 0.70), vec3f(0.74, 0.94, 0.33), anneau * 0.45);
  return vec4f(teinte * al, al);
}

// ------------------------------------------------ feux
@group(1) @binding(2) var<storage, read> feux: array<vec4f>;   // position, clignote | couleur, -
@vertex fn vsFeu(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> Q {
  let f = feux[2u * ii]; let q = COIN[vi];
  let c = centre() + monde(f.xyz) * U.a.x;
  let w = dot(c, V.avant.xyz);
  let t = V.avant.w;
  let eclat = select(1.0, smoothstep(0.86, 0.9, fract(t * 1.1)) * 3.0, f.w > 0.5);
  let ray0 = max(U.teinte.w * U.a.x, w * V.haut.w * 9.0 * V.ecran.z / V.ecran.y) * select(1.0, 1.7, f.w > 0.5);
  // Même taille à l'écran, mais avancé vers l'œil : la coque ne coupe plus le halo.
  let k = max(0.2, 1.0 - ray0 / max(w, 1e-3)); let ray = ray0 * k;
  var o: Q; o.clip = V.vp * vec4f(c * k + (V.droite.xyz * q.x + V.haut.xyz * q.y) * ray, 1.0);
  o.uv = q; o.w = w - ray0; o.c = vec4f(feux[2u * ii + 1u].rgb, eclat); return o;
}
@fragment fn fsFeu(i: Q) -> @location(0) vec4f {
  let r2 = dot(i.uv, i.uv);
  let g = max(exp(-r2 * 7.0) - 0.001, 0.0) * 0.5 + exp(-r2 * 90.0) * 1.6;
  let k = g * i.c.w * step(r2, 1.0) * visibilite(i.clip.xy, i.w) * U.a.y;
  return vec4f((i.c.rgb + 0.35) * k, 0.0);
}

// ------------------------------------------------ ombre sur la carte
struct O { @builtin(position) clip: vec4f };
@vertex fn vsOmbre(@builtin(vertex_index) vi: u32) -> O {
  // Un carré à l'écran qui couvre le disque d'ombre posé au sol.
  let c = vec3f(centre().xy, U.sol.x); let r = U.sol.y * 1.6; let w = dot(c, V.avant.xyz);
  var o: O;
  if (w < r) { o.clip = vec4f(COIN[vi], 0.0, 1.0); return o; }
  let k = V.vp * vec4f(c, 1.0);
  o.clip = vec4f(k.xy / k.w + COIN[vi] * r / (w - r) / vec2f(V.droite.w, V.haut.w), 0.0, 1.0);
  return o;
}
@fragment fn fsOmbre(i: O) -> @location(0) vec4f {
  let d = profondeur(i.clip.xy);
  if (d > 1e8) { discard; }
  let p = rayon(i.clip.xy) * d - vec3f(centre().xy, U.sol.x);
  if (abs(p.z) > 3.0 + U.sol.y) { discard; }
  let r = length(p.xy) / U.sol.y;
  let a = (1.0 - smoothstep(0.15, 1.0, r)) * U.sol.z;
  return vec4f(0.0, 0.0, 0.0, a * U.a.y);
}
`;

const lin = (hex: string) => [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
const rad = (d: number) => (d * Math.PI) / 180;

/** Axes du drone (droite, avant, haut) dans le monde, pour un cap, un tangage et un roulis en degrés. */
export function axes(cap: number, tangage: number, roulis: number): [V3, V3, V3] {
  const c = rad(cap), t = rad(tangage), r = rad(roulis), cc = Math.cos(c), sc = Math.sin(c), ct = Math.cos(t), st = Math.sin(t), cr = Math.cos(r), sr = Math.sin(r);
  const avant: V3 = [sc * ct, cc * ct, st], d0: V3 = [cc, -sc, 0], h0: V3 = [-sc * st, -cc * st, ct];
  return [
    [d0[0] * cr - h0[0] * sr, d0[1] * cr - h0[1] * sr, d0[2] * cr - h0[2] * sr], avant,
    [h0[0] * cr + d0[0] * sr, h0[1] * cr + d0[1] * sr, h0[2] * cr + d0[2] * sr],
  ];
}

interface Corps {
  sommets: GPUBuffer; indices: GPUBuffer; fixes: number[][]; pales: number[][]; uniforme: GPUBuffer; groupe: GPUBindGroup; feux: number;
  maillage: Maillage; angles: Float64Array; bas: number; lancees: boolean; tampons: GPUBuffer[];
}

export interface PoseDrone { p: V3; cap: number; tangage: number; roulis: number; regimes: number[]; opacite?: number; surbrillance?: number; sol?: number | null }

/** Les pipelines et les maillages, partagés par la carte et les vitrines d'un même appareil. */
export class AtelierDrones {
  private pl: Record<'corps' | 'pales' | 'arret' | 'disque' | 'feu' | 'ombre', GPURenderPipeline>;
  private g1: GPUBindGroupLayout;

  constructor(readonly device: GPUDevice, readonly format: GPUTextureFormat, dispositionVue: GPUBindGroupLayout) {
    const module = device.createShaderModule({ label: 'drone', code: CODE });
    const vf = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    this.g1 = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: vf, buffer: { type: 'uniform' } },
      { binding: 1, visibility: vf, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: vf, buffer: { type: 'read-only-storage' } },
    ] });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [dispositionVue, this.g1] });
    const over: GPUBlendState = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };
    const buffers: GPUVertexBufferLayout[] = [{ arrayStride: 28, attributes: [
      { shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x3' }, { shaderLocation: 2, offset: 24, format: 'uint8x2' },
    ] }];
    const pipe = (vs: string, fs: string, ecrit: boolean, geo: boolean, test: GPUCompareFunction = 'greater') => device.createRenderPipeline({
      label: vs, layout, vertex: { module, entryPoint: vs, buffers: geo ? buffers : [] },
      fragment: { module, entryPoint: fs, targets: [{ format, blend: over }] },
      primitive: { topology: 'triangle-list' }, multisample: { count: ECHANTILLONS },
      depthStencil: { format: 'depth32float', depthWriteEnabled: ecrit, depthCompare: test },
    });
    this.pl = {
      corps: pipe('vs', 'fs', true, true), pales: pipe('vs', 'fs', false, true), arret: pipe('vs', 'fs', true, true), disque: pipe('vsDisque', 'fsDisque', false, false),
      feu: pipe('vsFeu', 'fsFeu', false, false), ombre: pipe('vsOmbre', 'fsOmbre', false, false, 'always'),
    };
  }

  corps(m: Maillage): Corps {
    const d = this.device, n = m.positions.length / 3, o = new ArrayBuffer(n * 28), f = new Float32Array(o), b = new Uint8Array(o);
    const rotor = new Uint8Array(n).fill(255);
    m.rotors.forEach((r, i) => { for (let k = r.debut; k < r.debut + r.nombre; k++) rotor[m.indices[k]] = i; });
    let bas = 0;
    for (let i = 0; i < n; i++) {
      f.set(m.positions.subarray(i * 3, i * 3 + 3), i * 7); f.set(m.normales.subarray(i * 3, i * 3 + 3), i * 7 + 3);
      b[i * 28 + 24] = m.matieres[i]; b[i * 28 + 25] = rotor[i];
      bas = Math.min(bas, m.positions[i * 3 + 2]);
    }
    const tampon = (data: ArrayBuffer | Float32Array | Uint32Array, usage: number) => {
      const t = d.createBuffer({ size: Math.max(32, Math.ceil(data.byteLength / 4) * 4), usage: usage | GPUBufferUsage.COPY_DST });
      d.queue.writeBuffer(t, 0, data as ArrayBuffer);
      return t;
    };
    const mats = new Float32Array(m.materiaux.length * 8);
    m.materiaux.forEach((x, i) => mats.set([...lin(x.couleur), x.emission ?? 0, x.metal, x.rugosite, x.carbone ? 1 : 0, 0], i * 8));
    const feux = new Float32Array(Math.max(8, m.feux.length * 8));
    m.feux.forEach((x, i) => feux.set([...x.position, x.clignote ? 1 : 0, ...lin(x.couleur), 0], i * 8));
    const sommets = tampon(o, GPUBufferUsage.VERTEX), indices = tampon(m.indices, GPUBufferUsage.INDEX), tm = tampon(mats, GPUBufferUsage.STORAGE), tf = tampon(feux, GPUBufferUsage.STORAGE);
    const uniforme = d.createBuffer({ size: OCTETS_DRONE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const groupe = d.createBindGroup({ layout: this.g1, entries: [{ binding: 0, resource: { buffer: uniforme } }, { binding: 1, resource: { buffer: tm } }, { binding: 2, resource: { buffer: tf } }] });
    // Ce qui ne tourne pas : tout ce qui est entre les hélices.
    const pales = m.rotors.map((r) => [r.debut, r.nombre]).sort((a, c) => a[0] - c[0]), fixes: number[][] = [];
    let ou = 0;
    for (const [a, k] of pales) { if (a > ou) fixes.push([ou, a - ou]); ou = a + k; }
    if (ou < m.indices.length) fixes.push([ou, m.indices.length - ou]);
    return { sommets, indices, fixes, pales, uniforme, groupe, feux: m.feux.length, maillage: m, angles: new Float64Array(12), bas, lancees: false, tampons: [sommets, indices, uniforme, tm, tf] };
  }

  /** Écrit la pose ; `echelle` grossit le drone autour du bas de ses patins. */
  poser(c: Corps, pose: PoseDrone, oeil: V3, echelle: number, dt: number, teinte: string) {
    const u = new Float32Array(OCTETS_DRONE / 4), [x, y, z] = axes(pose.cap, pose.tangage, pose.roulis), m = c.maillage;
    const p = [pose.p[0] - oeil[0], pose.p[1] - oeil[1], pose.p[2] - oeil[2] + (1 - echelle) * c.bas];
    u.set([...x, p[0], ...y, p[1], ...z, p[2]], 0);
    u.set([echelle, pose.opacite ?? 1, pose.surbrillance ?? 0, m.rotors.length], 12);
    const env = Math.max(...m.rotors.filter((r) => r.role === 'sustentation').map((r) => Math.hypot(r.centre[0], r.centre[1]) + r.rayon), 0.2);
    if (pose.sol != null) {
      const h = Math.max(0, pose.p[2] - pose.sol);
      u.set([pose.sol - oeil[2], env * echelle * (1.05 + h * 0.012), 0.55 / (1 + h * 0.03), 0], 16);
    }
    u.set([...lin(teinte), Math.min(0.09, env * 0.085)], 20);
    c.lancees = pose.regimes.some((x) => x > 0.08);
    m.rotors.forEach((r, i) => {
      const reg = pose.regimes[i] ?? 0;
      // Au-delà de l'image, le vrai régime ferait un effet stroboscopique : on borne la vitesse montrée.
      c.angles[i] = (c.angles[i] - r.sens * Math.min(38, (reg * r.tours * Math.PI) / 30) * dt) % (2 * Math.PI);
      u.set([...r.centre, r.rayon, ...r.axe, r.sens, c.angles[i], reg, 0, 0], 32 + i * 12);
    });
    this.device.queue.writeBuffer(c.uniforme, 0, u);
  }

  dessiner(p: GPURenderPassEncoder, c: Corps, ombre: boolean) {
    p.setBindGroup(1, c.groupe);
    if (ombre) { p.setPipeline(this.pl.ombre); p.draw(6); }
    p.setPipeline(this.pl.corps);
    p.setVertexBuffer(0, c.sommets); p.setIndexBuffer(c.indices, 'uint32');
    for (const [a, n] of c.fixes) p.drawIndexed(n, 1, a);
    // Une pale arrêtée est pleine : elle écrit sa profondeur. Lancée, elle s'efface dans son disque.
    p.setPipeline(c.lancees ? this.pl.pales : this.pl.arret);
    for (const [a, n] of c.pales) p.drawIndexed(n, 1, a);
    p.setPipeline(this.pl.disque); p.draw(6, c.maillage.rotors.length);
    if (c.feux) { p.setPipeline(this.pl.feu); p.draw(6, c.feux); }
  }
  liberer(c: Corps) { c.tampons.forEach((t) => t.destroy()); }
}

/** La passe du moteur : les drones posés sur la carte. */
export class PasseDrones implements Passe {
  visible = true; anime = true;
  /** Taille mini à l'écran (px CSS) ; 0 : toujours à l'échelle réelle. */
  tailleMini = 56;
  private unites = new Map<string, { corps: Corps; envergure: number; pose: PoseDrone | null; teinte: string }>();
  constructor(private atelier: AtelierDrones) {}

  mettre(id: string, drone: Drone, teinte = '#bcf053') {
    this.retirer(id);
    this.unites.set(id, { corps: this.atelier.corps(drone.construire()), envergure: drone.fiche.envergure, pose: null, teinte });
  }
  poser(id: string, pose: PoseDrone | null) { const u = this.unites.get(id); if (u) u.pose = pose; }
  retirer(id: string) { const u = this.unites.get(id); if (u) { this.atelier.liberer(u.corps); this.unites.delete(id); } }
  echelle(id: string, c: { oeil: V3; hauteur: number; dpr: number }, tanY: number) {
    const u = this.unites.get(id);
    if (!u?.pose || !this.tailleMini) return 1;
    const d = Math.hypot(u.pose.p[0] - c.oeil[0], u.pose.p[1] - c.oeil[1], u.pose.p[2] - c.oeil[2]);
    return Math.max(1, (this.tailleMini * c.dpr * 2 * tanY * d) / c.hauteur / u.envergure);
  }
  preparer(c: Cadre) {
    for (const [id, u] of this.unites) if (u.pose) this.atelier.poser(u.corps, u.pose, c.oeil, this.echelle(id, c, Math.tan(rad(25))), c.dt, u.teinte);
  }
  dessiner(_: Cadre, p: GPURenderPassEncoder) { for (const u of this.unites.values()) if (u.pose) this.atelier.dessiner(p, u.corps, u.pose.sol != null); }
  detruire() { for (const id of [...this.unites.keys()]) this.retirer(id); }
}

/** Une vitrine : un canevas à part où un drone tourne sur lui-même (le hangar). */
export class Vitrine {
  cap = 215; hauteur = 18; zoom = 1; tourne = true; regime = 0;
  private ctx: GPUCanvasContext; private vue: GPUBuffer; private groupe: GPUBindGroup; private vide: GPUTexture;
  private couleur?: GPUTexture; private prof?: GPUTexture; private corps: Corps | null = null; private envergure = 1; private raf = 0; private avant = performance.now(); private tour = 0;
  constructor(private atelier: AtelierDrones, readonly canvas: HTMLCanvasElement, disposition: GPUBindGroupLayout, public nuit = true) {
    const d = atelier.device;
    this.ctx = canvas.getContext('webgpu')!;
    this.ctx.configure({ device: d, format: atelier.format, alphaMode: 'premultiplied' });
    this.vue = d.createBuffer({ size: 192, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.vide = d.createTexture({ size: [1, 1], format: 'rg32uint', usage: GPUTextureUsage.TEXTURE_BINDING });
    this.groupe = d.createBindGroup({ layout: disposition, entries: [{ binding: 0, resource: { buffer: this.vue } }, { binding: 1, resource: this.vide.createView() }] });
    let x = 0, y = 0, tient = false;
    canvas.addEventListener('pointerdown', (e) => { tient = true; this.tourne = false; x = e.clientX; y = e.clientY; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => { if (!tient) return; this.cap += (e.clientX - x) * 0.5; this.hauteur = Math.max(-60, Math.min(85, this.hauteur + (e.clientY - y) * 0.4)); x = e.clientX; y = e.clientY; });
    canvas.addEventListener('pointerup', () => (tient = false));
    const boucle = () => { this.raf = requestAnimationFrame(boucle); if (canvas.offsetParent !== null) this.image(); };
    this.raf = requestAnimationFrame(boucle);
  }
  montrer(drone: Drone) { if (this.corps) this.atelier.liberer(this.corps); this.corps = this.atelier.corps(drone.construire()); this.envergure = Math.max(drone.fiche.envergure, drone.fiche.hauteur); }
  private image() {
    const dpr = Math.min(2, devicePixelRatio), w = Math.round(this.canvas.clientWidth * dpr), h = Math.round(this.canvas.clientHeight * dpr), d = this.atelier.device;
    const t = performance.now(), dt = Math.min(0.1, (t - this.avant) / 1000);
    this.avant = t;
    if (!w || !h || !this.corps) return;
    if (this.canvas.width !== w || this.canvas.height !== h || !this.couleur) {
      this.canvas.width = w; this.canvas.height = h; this.couleur?.destroy(); this.prof?.destroy();
      const o = { size: [w, h], sampleCount: ECHANTILLONS, usage: GPUTextureUsage.RENDER_ATTACHMENT };
      this.couleur = d.createTexture({ ...o, format: this.atelier.format }); this.prof = d.createTexture({ ...o, format: 'depth32float' });
    }
    if (this.tourne) this.tour += dt * 16;
    const a = rad(this.cap + this.tour), e = rad(this.hauteur), dist = (this.envergure * 1.95) / this.zoom / Math.min(1, w / h) , ty = Math.tan(rad(17));
    const f: V3 = [Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), -Math.sin(e)], r: V3 = [Math.cos(a), -Math.sin(a), 0], up: V3 = [Math.sin(a) * Math.sin(e), Math.cos(a) * Math.sin(e), Math.cos(e)];
    const as = w / h, k = 1 / ty, N = 0.02, u = new Float32Array(48);
    // Projection (Z inversé, infini) × vue (rotation seule), en colonnes.
    for (let i = 0; i < 3; i++) u.set([(k / as) * r[i], k * up[i], 0, f[i]], i * 4);
    u.set([0, 0, N, 0], 12);
    u.set([...r, ty * as, ...up, ty, ...f, t / 1000], 16);
    u.set([w, h, dpr, 1 / w, -0.45, -0.3, 0.84, this.nuit ? 0.55 : 0], 36);
    d.queue.writeBuffer(this.vue, 0, u);
    const m = this.corps.maillage;
    this.atelier.poser(this.corps, { p: [0, 0, 0], cap: 0, tangage: 0, roulis: 0, regimes: m.rotors.map((x) => (x.role === 'croisiere' ? this.regime * 0.8 : this.regime)) }, [-f[0] * dist, -f[1] * dist, -f[2] * dist], 1, dt, '#bcf053');
    const enc = d.createCommandEncoder(), p = enc.beginRenderPass({
      colorAttachments: [{ view: this.couleur.createView(), resolveTarget: this.ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'discard', clearValue: [0, 0, 0, 0] }],
      depthStencilAttachment: { view: this.prof!.createView(), depthLoadOp: 'clear', depthStoreOp: 'discard', depthClearValue: 0 },
    });
    p.setBindGroup(0, this.groupe);
    this.atelier.dessiner(p, this.corps, false);
    p.end();
    d.queue.submit([enc.finish()]);
  }
  detruire() { cancelAnimationFrame(this.raf); if (this.corps) this.atelier.liberer(this.corps); this.couleur?.destroy(); this.prof?.destroy(); this.vue.destroy(); this.vide.destroy(); }
}

/** La disposition du groupe 0, pour une vitrine sans carte (atelier.html). */
export function dispositionVue(device: GPUDevice) {
  return device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
    { binding: 1, visibility: GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } },
  ] });
}
