// Ce que la réglementation et la carte topographique ajoutent au terrain :
//   - PasseZones : les zones de la carte IGN des restrictions de vol. Un rideau vertical translucide sur chaque
//     limite (rouge : vol interdit, ambre : hauteur plafonnée), la surface du plafond à sa vraie hauteur
//     au-dessus du relief, et au sol des hachures et un trait, qui se lisent même vus à la verticale ;
//   - PasseReperes : le quadrillage Lambert 93 au sol (100 m, renforcé tous les 500 m), ses coordonnées, et
//     l'altitude des courbes de niveau maîtresses, écrites à plat sur le relief.
//
// Les deux lisent la profondeur de la carte : ce qui est au sol y est posé au pixel près, le reste passe
// derrière les immeubles. PasseZones s'ajoute APRÈS les objets opaques (drones, obstacles) : elle les voile.

import type { Cadre, Passe, V2, V3 } from '../types';
import { ECHANTILLONS, VUE_WGSL, type Moteur } from './moteur';

const lin = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);   // sRVB, tel qu'affiché
const over: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };

function tuyau(m: Moteur, g1: GPUBindGroupLayout, module: GPUShaderModule, vs: string, fs: string, buffers: GPUVertexBufferLayout[], test: GPUCompareFunction = 'greater') {
  return m.device.createRenderPipeline({
    label: fs, layout: m.device.createPipelineLayout({ bindGroupLayouts: [m.disposition, g1] }),
    vertex: { module, entryPoint: vs, buffers }, fragment: { module, entryPoint: fs, targets: [{ format: m.format, blend: { color: over, alpha: over } }] },
    primitive: { topology: 'triangle-list' }, multisample: { count: ECHANTILLONS },
    depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: test },
  });
}
const plein = /* wgsl */ `
@vertex fn vsPlein(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0.0, 1.0);
}
fn mpp(w: f32) -> f32 { return w * 2.0 * V.haut.w / V.ecran.y; }
// Une ligne tous les \`pas\`, large de \`l\` px, éteinte quand elles se toucheraient (w : mètres par pixel).
fn ligne(x: f32, pas: f32, l: f32, w: f32) -> f32 {
  let d = abs(fract(x / pas - 0.5) - 0.5) * pas / w;
  return (1.0 - smoothstep(l * 0.5 - 0.5, l * 0.5 + 0.6, d)) * (1.0 - smoothstep(0.05, 0.22, w / pas));
}
/**
 * L'emprise d'un pixel au sol selon x et y. Le plan horizontal la donne exactement ; la dérivée la corrige sur un
 * versant, mais s'emballe au bord d'un immeuble : on garde la plus petite.
 */
fn emprise(px: vec2f, P: vec3f, mesure: vec2f) -> vec2f {
  let r = rayon(px); let z = select(r.z, -1e-3, abs(r.z) < 1e-3); let k = P.z / z;
  let dx = V.droite.xyz * V.droite.w * 2.0 / V.ecran.x; let dy = V.haut.xyz * V.haut.w * 2.0 / V.ecran.y;
  let a = (dx.xy - r.xy / z * dx.z) * k; let b = (dy.xy - r.xy / z * dy.z) * k;
  return max(min(abs(a) + abs(b), mesure), vec2f(1e-4));
}
`;

// ================================================================ zones aériennes
export interface ZoneVol { anneaux: V2[][]; /** m au-dessus du sol, 0 = interdit */ plafond: number; solMoyen: number }

/** Côté du carré où les zones sont tracées au sol (m), taille de son masque (px), mailles du plafond. */
const COTE = 8192, MASQUE = 2048, MAILLES = 96, HAUT_INTERDIT = 150, PLANS = 7;

const CODE_ZONES = /* wgsl */ `${VUE_WGSL}${plein}
struct Z { o: vec4f, m: vec4f, rouge: vec4f, ambre: vec4f };   // origine - caméra | coin du masque - caméra (xy), côté (m), secondes de défilement
@group(1) @binding(0) var<uniform> Z0: Z;
@group(1) @binding(1) var masque: texture_2d_array<f32>;
@group(1) @binding(2) var lisse: sampler;

fn teinte(plafond: f32) -> vec3f { return select(Z0.ambre.rgb, Z0.rouge.rgb, plafond <= 0.0); }
/** Hachures à 45° dont le pas suit la distance : 9 à 18 px à l'écran, sans moiré. */
fn hachures(u: f32, w: f32) -> f32 {
  let n = log2(max(w * 9.0 * V.ecran.z, 0.5)); let k = floor(n); let p = exp2(k + 1.0);
  let a = 1.0 - smoothstep(0.0, 1.0, abs(fract(u / p) - 0.5) * p / w - 0.3 * V.ecran.z);
  let b = 1.0 - smoothstep(0.0, 1.0, abs(fract(u / (2.0 * p)) - 0.25) * 2.0 * p / w - 0.3 * V.ecran.z);
  return mix(a, b, smoothstep(0.6, 1.0, fract(n)));
}
fn loin(w: f32) -> f32 { return 1.0 - smoothstep(2500.0, 7000.0, w); }

// ---------------------------------------------- rideaux
struct R { @builtin(position) clip: vec4f, @location(0) p: vec3f, @location(1) h: vec2f, @location(2) s: f32, @location(3) @interpolate(flat) plafond: f32 };
@vertex fn vsRideau(@location(0) p: vec3f, @location(1) d: vec4f) -> R {   // d : le long, au-dessus du pied, hauteur, plafond
  var o: R; o.p = p + Z0.o.xyz; o.clip = V.vp * vec4f(o.p, 1.0); o.s = d.x; o.h = d.yz; o.plafond = d.w; return o;
}
@fragment fn fsRideau(i: R) -> @location(0) vec4f {
  let w = dot(i.p, V.avant.xyz); let px = mpp(w);
  let us = i.s + i.h.x - Z0.m.w; let wh = max(fwidth(us) * 0.75, 1e-3); let wz = max(fwidth(i.h.x), 1e-3);
  let d = profondeur(i.clip.xy);
  let vis = visibilite(i.clip.xy, w);
  if (vis <= 0.0) { discard; }
  let c = teinte(i.plafond); let interdit = i.plafond <= 0.0;
  let t = clamp(i.h.x / max(i.h.y, 1.0), 0.0, 1.0);
  // Interdit : le rideau se perd vers le haut, il n'y a pas de plafond. Plafonné : une lèvre nette à la limite.
  let corps = select(1.0 - 0.45 * t, pow(1.0 - t, 2.2), interdit);
  let pied = exp(-max(i.h.x, 0.0) / 7.0);
  let rase = 1.0 - smoothstep(0.35, 0.6, wh / (px * 9.0));          // vu par la tranche, les hachures se tassent
  var a = (0.055 + 0.20 * hachures(us, wh) * rase) * corps + 0.24 * pied * corps;
  let levre = (1.0 - smoothstep(0.8 * V.ecran.z, 1.7 * V.ecran.z, (i.h.y - i.h.x) / wz)) * select(1.0, 0.0, interdit);
  a = max(a, 0.85 * levre);
  // Le contact avec un immeuble ou le relief : un filet, comme une coupe.
  let contact = 1.0 - smoothstep(0.0, 1.0, abs(d - w) / (px * 2.0 * V.ecran.z + 0.15));
  a = a + 0.45 * contact * corps;
  a = min(a, 0.9) * vis * loin(w) * smoothstep(3.0, 45.0, w);
  return vec4f(c * a, a * 0.82);
}

// ---------------------------------------------- traits au pied et à la lèvre : des rubans d'épaisseur constante
struct T { @builtin(position) clip: vec4f, @location(0) @interpolate(linear) v: f32, @location(1) w: f32, @location(2) @interpolate(flat) c: vec4f };
@vertex fn vsTrait(@builtin(vertex_index) vi: u32, @location(0) a: vec3f, @location(1) b: vec3f, @location(2) d: vec2f) -> T {
  let q = array<vec2f, 6>(vec2f(0, -1), vec2f(1, -1), vec2f(1, 1), vec2f(0, -1), vec2f(1, 1), vec2f(0, 1))[vi];
  var A = a + Z0.o.xyz; var B = b + Z0.o.xyz; let wa = dot(A, V.avant.xyz); let wb = dot(B, V.avant.xyz); let n = 0.5;
  var o: T; o.c = vec4f(teinte(d.x), d.y);
  if (wa < n && wb < n) { o.clip = vec4f(2.0, 2.0, 0.0, 1.0); return o; }
  if (wa < n) { A = mix(A, B, (n - wa) / (wb - wa)); } if (wb < n) { B = mix(B, A, (n - wb) / (wa - wb)); }
  let ca = V.vp * vec4f(A, 1.0); let cb = V.vp * vec4f(B, 1.0);
  let s = (cb.xy / cb.w - ca.xy / ca.w) * V.ecran.xy; let l = length(s);
  let t = select(vec2f(1.0, 0.0), s / max(l, 1e-4), l > 1e-3); let e = 1.6 * V.ecran.z;
  let c = select(ca, cb, q.x > 0.5);
  o.clip = vec4f(c.xy + (vec2f(-t.y, t.x) * q.y * e + t * (q.x * 2.0 - 1.0) * 0.4) * 2.0 / V.ecran.xy * c.w, c.z, c.w);
  o.v = q.y; o.w = c.w; return o;
}
@fragment fn fsTrait(i: T) -> @location(0) vec4f {
  // Le relief de la carte est plus fin que ces points : une tolérance de quelques mètres.
  let vis = 1.0 - smoothstep(0.8, 2.2, (i.w - profondeur(i.clip.xy)) - 0.0025 * i.w);
  // Derrière un immeuble, la limite continue en filigrane.
  let a = (1.0 - smoothstep(0.45, 1.0, abs(i.v))) * i.c.w * max(vis, 0.2) * loin(i.w) * smoothstep(3.0, 30.0, i.w);
  return vec4f(i.c.rgb * a, a);
}

// ---------------------------------------------- au sol : hachures de la zone, sur la carte
@fragment fn fsSol(@builtin(position) f: vec4f) -> @location(0) vec4f {
  let d = profondeur(f.xy); let k = classe(f.xy);
  let P = rayon(f.xy) * min(d, 1e6);
  let mes = fwidth(P.xy);
  if (d > 9000.0 || k == 0u) { discard; }
  let uv = (P.xy - Z0.m.xy) / Z0.m.z;
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { discard; }
  let q = vec2f(uv.x, 1.0 - uv.y);
  let e = emprise(f.xy, P, mes); let w = max(e.x, e.y);
  let u = P.x - Z0.o.x + P.y - Z0.o.y; let h = hachures(u, w * 1.2) * (1.0 - smoothstep(8.0, 30.0, w));
  // De près le sol reste lisible : la zone ne se dit que par ses hachures.
  let r = textureSampleLevel(masque, lisse, q, 0, 0.0).r;
  let bord = smoothstep(0.35, 0.65, r);
  let toit = select(1.0, 0.55, k == 6u || k == 5u);
  let a = bord * (0.085 + 0.30 * h) * toit * loin(d);
  return vec4f(Z0.rouge.rgb * a, a);
}

// ---------------------------------------------- le plafond, posé à sa hauteur au-dessus du relief
struct P { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) p: vec3f, @location(2) @interpolate(flat) i: u32 };
@vertex fn vsPlafond(@location(0) p: vec3f, @location(1) uv: vec2f, @location(2) k: f32) -> P {
  var o: P; o.p = p + Z0.o.xyz; o.clip = V.vp * vec4f(o.p, 1.0); o.uv = uv; o.i = u32(k); return o;
}
@fragment fn fsPlafond(i: P) -> @location(0) vec4f {
  let m = smoothstep(0.4, 0.6, textureSample(masque, lisse, i.uv, i.i).r);
  let w = dot(i.p, V.avant.xyz); let M = i.p.xy - Z0.m.xy; let e = max(fwidth(M), vec2f(1e-3));
  if (m <= 0.0) { discard; }
  let vis = visibilite(i.clip.xy, w);
  // Un quadrillage de 64 m (diviseur de 1024), fin : la surface se lit sans voiler la ville dessous.
  let g = max(ligne(M.x, 64.0, 1.0 * V.ecran.z, e.x), ligne(M.y, 64.0, 1.0 * V.ecran.z, e.y));
  let n = normalize(cross(dpdx(i.p), dpdy(i.p))); let rase = 1.0 - abs(dot(n, normalize(i.p)));
  let a = m * vis * (0.035 + 0.14 * g + 0.10 * pow(rase, 3.0)) * loin(w) * smoothstep(8.0, 60.0, w);
  return vec4f(Z0.ambre.rgb * a, a);
}
`;

export class PasseZones implements Passe {
  visible = true;
  anime = false;
  /** Les hachures montent lentement ; seulement pendant qu'une autre passe anime déjà l'image. */
  defile = false;
  private pl: Record<'rideau' | 'trait' | 'sol' | 'plafond', GPURenderPipeline>;
  private uniforme: GPUBuffer;
  private masque: GPUTexture;
  private groupe: GPUBindGroup;
  private tampons: { rideau?: GPUBuffer; trait?: GPUBuffer; plafond?: GPUBuffer; indices?: GPUBuffer } = {};
  private nb = { rideau: 0, trait: 0, plafond: 0 };
  private interdites = false;
  private zones: ZoneVol[] = [];
  private origine: V3 = [0, 0, 0];
  private coin: V2 = [0, 0];
  /** Quelques points du pied et leur altitude : quand le relief s'affine, on refait la géométrie. */
  private temoins: V3[] = [];

  constructor(private moteur: Moteur) {
    const d = moteur.device, module = d.createShaderModule({ label: 'zones', code: CODE_ZONES }), vf = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    const g1 = d.createBindGroupLayout({ entries: [
      { binding: 0, visibility: vf, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '2d-array' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
    ] });
    const f = (shaderLocation: number, offset: number, n: 1 | 2 | 3 | 4) => ({ shaderLocation, offset, format: (n === 1 ? 'float32' : `float32x${n}`) as GPUVertexFormat });
    this.pl = {
      rideau: tuyau(moteur, g1, module, 'vsRideau', 'fsRideau', [{ arrayStride: 28, attributes: [f(0, 0, 3), f(1, 12, 4)] }]),
      trait: tuyau(moteur, g1, module, 'vsTrait', 'fsTrait', [{ arrayStride: 32, stepMode: 'instance', attributes: [f(0, 0, 3), f(1, 12, 3), f(2, 24, 2)] }]),
      sol: tuyau(moteur, g1, module, 'vsPlein', 'fsSol', [], 'always'),
      plafond: tuyau(moteur, g1, module, 'vsPlafond', 'fsPlafond', [{ arrayStride: 24, attributes: [f(0, 0, 3), f(1, 12, 2), f(2, 20, 1)] }]),
    };
    this.uniforme = d.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.masque = d.createTexture({ label: 'zones', size: [MASQUE, MASQUE, PLANS], format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    this.groupe = d.createBindGroup({ layout: g1, entries: [{ binding: 0, resource: { buffer: this.uniforme } }, { binding: 1, resource: this.masque.createView({ dimension: '2d-array' }) }, { binding: 2, resource: d.createSampler({ minFilter: 'linear', magFilter: 'linear' }) }] });
    moteur.map.on('idle', this.completer);
  }
  private completer = () => {
    if (this.temoins.some(([x, y, z]) => Math.abs((this.moteur.map.groundHeight(x, y) ?? z) - z) > 0.6)) { this.batir(); this.moteur.redessiner(); }
  };

  mettre(zones: ZoneVol[]): void {
    this.zones = zones;
    // Le carré suivi : autour de la grille de vol si elle est posée, sinon sous la caméra.
    const g = this.moteur.grille, c = this.moteur.map.camera.pos, posee = g.taille[0] > 2;
    const cx = posee ? g.origine[0] + g.taille[0] / 2 : c[0], cy = posee ? g.origine[1] + g.taille[1] / 2 : c[1];
    this.coin = [Math.round(cx - COTE / 2), Math.round(cy - COTE / 2)];
    this.origine = [Math.round(cx), Math.round(cy), Math.round(zones[0]?.solMoyen ?? c[2])];
    this.masquer();
    this.batir();
    this.moteur.redessiner();
  }

  /** Les plafonds distincts, du plus bas au plus haut : un plan du masque chacun (le plan 0 est aux zones interdites). */
  private plafonds() { return [...new Set(this.zones.filter((z) => z.plafond > 0).map((z) => z.plafond))].sort((a, b) => a - b).slice(0, PLANS - 1); }

  private masquer() {
    const d = this.moteur.device, k = MASQUE / COTE, cv = new OffscreenCanvas(MASQUE, MASQUE), ctx = cv.getContext('2d')!;
    this.interdites = this.zones.some((z) => z.plafond <= 0);
    [0, ...this.plafonds()].forEach((h, plan) => {
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, MASQUE, MASQUE); ctx.fillStyle = '#fff';
      for (const z of this.zones) if (h ? z.plafond === h : z.plafond <= 0) {
        ctx.beginPath();
        for (const a of z.anneaux) { a.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo']((x - this.coin[0]) * k, MASQUE - (y - this.coin[1]) * k)); ctx.closePath(); }
        ctx.fill('evenodd');
      }
      d.queue.copyExternalImageToTexture({ source: cv }, { texture: this.masque, origin: [0, 0, plan] }, [MASQUE, MASQUE]);
    });
  }

  private batir() {
    const O = this.origine, map = this.moteur.map, R: number[] = [], T: number[] = [];
    let vus = 0;
    this.temoins = [];
    const sol = (x: number, y: number, secours: number) => { const z = map.groundHeight(x, y) ?? secours; if (vus++ % 7 === 0) this.temoins.push([x, y, z]); return z; };
    const demi = COTE / 2 + 1500;
    for (const z of this.zones) {
      const h = z.plafond > 0 ? z.plafond : HAUT_INTERDIT;
      for (const an of z.anneaux) {
        let s = 0;
        for (let i = 0; i < an.length; i++) {
          const a = an[i], b = an[(i + 1) % an.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (L < 0.01) continue;
          const n = Math.ceil(L / 20);
          let avant: number[] | null = null;
          for (let q = 0; q <= n; q++) {
            const x = a[0] + ((b[0] - a[0]) * q) / n - O[0], y = a[1] + ((b[1] - a[1]) * q) / n - O[1];
            // Hors du carré suivi : la limite est à plus de cinq kilomètres, on ne la dessine pas.
            if (Math.abs(x) > demi || Math.abs(y) > demi) { avant = null; continue; }
            const p = [x, y, sol(x + O[0], y + O[1], z.solMoyen) - O[2], s + (L * q) / n];
            if (avant) {
              // Le pied descend sous le relief : le terrain le coupe net.
              const v = (P: number[], e: number) => [P[0], P[1], P[2] + e, P[3], e, h, z.plafond], A = avant;
              R.push(...v(A, -4), ...v(p, -4), ...v(p, h), ...v(A, -4), ...v(p, h), ...v(A, h));
              T.push(A[0], A[1], A[2] + 0.4, p[0], p[1], p[2] + 0.4, z.plafond, 0.9);
              if (z.plafond > 0) T.push(A[0], A[1], A[2] + h, p[0], p[1], p[2] + h, z.plafond, 0.75);
            }
            avant = p;
          }
          s += L;
        }
      }
    }
    // Le plafond : une nappe par hauteur, là où une zone en a besoin.
    const P: number[] = [], I: number[] = [], pas = COTE / MAILLES, M = MAILLES + 1;
    this.plafonds().forEach((h, k) => {
      const zs = this.zones.filter((z) => z.plafond === h), b = [1e9, 1e9, -1e9, -1e9], moyen = zs.reduce((s, z) => s + z.solMoyen, 0) / zs.length;
      for (const z of zs) for (const a of z.anneaux) for (const [x, y] of a) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
      const borne = (v: number, c: number) => Math.min(MAILLES, Math.max(0, (v - this.coin[c]) / pas)), i0 = Math.floor(borne(b[0], 0)), i1 = Math.ceil(borne(b[2], 0)), j0 = Math.floor(borne(b[1], 1)), j1 = Math.ceil(borne(b[3], 1));
      const debut = P.length / 6, l = i1 - i0 + 1;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = this.coin[0] + i * pas, y = this.coin[1] + j * pas;
        P.push(x - O[0], y - O[1], sol(x, y, moyen) + h - O[2], i / (M - 1), 1 - j / (M - 1), k + 1);
        if (i < i1 && j < j1) { const o = debut + (j - j0) * l + i - i0; I.push(o, o + 1, o + l + 1, o, o + l + 1, o + l); }
      }
    });
    this.nb = { rideau: R.length / 7, trait: T.length / 8, plafond: I.length };
    this.ecrire('rideau', new Float32Array(R)); this.ecrire('trait', new Float32Array(T)); this.ecrire('plafond', new Float32Array(P)); this.ecrire('indices', new Uint32Array(I));
  }
  private ecrire(k: 'rideau' | 'trait' | 'plafond' | 'indices', v: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>) {
    const d = this.moteur.device;
    if ((this.tampons[k]?.size ?? 0) < v.byteLength) {
      this.tampons[k]?.destroy();
      this.tampons[k] = d.createBuffer({ label: `zones ${k}`, size: Math.ceil(v.byteLength * 1.25 / 4) * 4, usage: (k === 'indices' ? GPUBufferUsage.INDEX : GPUBufferUsage.VERTEX) | GPUBufferUsage.COPY_DST });
    }
    if (v.byteLength) d.queue.writeBuffer(this.tampons[k]!, 0, v);
  }

  preparer(c: Cadre) {
    const O = this.origine, o = c.oeil;
    this.moteur.device.queue.writeBuffer(this.uniforme, 0, new Float32Array([O[0] - o[0], O[1] - o[1], O[2] - o[2], 0, this.coin[0] - o[0], this.coin[1] - o[1], COTE, this.defile ? (c.temps * 1.5) % 4096 : 0, ...lin('#ff4d3d'), 0, ...lin('#ffb020'), 0]));
  }

  dessiner(_: Cadre, p: GPURenderPassEncoder) {
    if (!this.zones.length) return;
    p.setBindGroup(1, this.groupe);
    if (this.interdites) { p.setPipeline(this.pl.sol); p.draw(3); }
    if (this.nb.plafond) { p.setPipeline(this.pl.plafond); p.setVertexBuffer(0, this.tampons.plafond!); p.setIndexBuffer(this.tampons.indices!, 'uint32'); p.drawIndexed(this.nb.plafond); }
    if (this.nb.rideau) { p.setPipeline(this.pl.rideau); p.setVertexBuffer(0, this.tampons.rideau!); p.draw(this.nb.rideau); }
    if (this.nb.trait) { p.setPipeline(this.pl.trait); p.setVertexBuffer(0, this.tampons.trait!); p.draw(6, this.nb.trait); }
  }

  detruire() {
    this.moteur.map.off('idle', this.completer);
    for (const t of Object.values(this.tampons)) t?.destroy();
    this.uniforme.destroy(); this.masque.destroy();
  }
}

// ================================================================ quadrillage et cotes
const GLYPHES = ' 0123456789EN,-m', CASE = 64, POLICE = '600 50px "Geist Mono", ui-monospace, Menlo, monospace';
const CELLULE = 160, MAX_COTES = 420, MAX_LETTRES = 6000;

const CODE_REPERES = /* wgsl */ `${VUE_WGSL}${plein}
struct G { o: vec4f, d: vec4f, encre: vec4f, cote: vec4f };   // origine des textes - caméra | caméra modulo 1000 m (xy), force | couleurs
@group(1) @binding(0) var<uniform> G0: G;
@group(1) @binding(1) var atlas: texture_2d<f32>;
@group(1) @binding(2) var lisse: sampler;

@fragment fn fsGrille(@builtin(position) f: vec4f) -> @location(0) vec4f {
  let d = profondeur(f.xy); let P = rayon(f.xy) * min(d, 1e6); let mes = fwidth(P.xy); let k = classe(f.xy);
  // Au sol seulement : le quadrillage passe sous les immeubles et les arbres.
  if (d > 12000.0 || (k != 2u && k != 9u && k != 11u)) { discard; }
  let X = P.xy + G0.d.xy; let e = emprise(f.xy, P, mes); let z = V.ecran.z;
  let fine = max(ligne(X.x, 100.0, 1.0 * z, e.x), ligne(X.y, 100.0, 1.0 * z, e.y));
  let forte = max(ligne(X.x, 500.0, 1.5 * z, e.x), ligne(X.y, 500.0, 1.5 * z, e.y));
  // Une croix à chaque nœud de 100 m, comme sur un plan de géomètre.
  let q = abs(fract(X / 100.0 - 0.5) - 0.5) * 100.0; let bras = max(2.5, 4.0 * z * max(e.x, e.y));
  let croix = max(1.0 - smoothstep(0.4 * z, 1.4 * z, q.x / e.x), 1.0 - smoothstep(0.4 * z, 1.4 * z, q.y / e.y)) * step(max(q.x, q.y), bras) * (1.0 - smoothstep(0.03, 0.09, max(e.x, e.y) / 100.0));
  let a = max(max(0.15 * fine, 0.36 * forte), 0.5 * croix * (1.0 - smoothstep(500.0, 1600.0, d))) * G0.d.z * (1.0 - 0.75 * smoothstep(700.0, 3000.0, d)) * (1.0 - smoothstep(3000.0, 9000.0, d));
  return vec4f(G0.encre.rgb * a, a);
}

struct L { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) w: f32, @location(2) a: f32, @location(3) @interpolate(flat) c: vec3f, @location(4) @interpolate(flat) m: vec4f, @location(5) @interpolate(flat) wm: vec3f };
// Une lettre : milieu du texte, position dans le texte (em), axes du texte au sol, glyphe, sorte (0 cote, 1 coordonnée).
@vertex fn vsLettre(@builtin(vertex_index) vi: u32, @location(0) p: vec3f, @location(1) t: vec4f, @location(2) x: vec3f, @location(3) y: vec3f) -> L {
  let q = array<vec2f, 6>(vec2f(0, 0), vec2f(1, 0), vec2f(1, 1), vec2f(0, 0), vec2f(1, 1), vec2f(0, 1))[vi];
  let A = p + G0.o.xyz; let wa = max(dot(A, V.avant.xyz), 0.1);
  // Hauteur au sol : constante à l'écran de près, bornée au loin pour ne pas couvrir le plan.
  let em = clamp(mpp(wa) * V.ecran.z * 17.0, 2.2, select(13.0, 26.0, t.w > 0.5));
  // Le texte se lit toujours à l'endroit.
  let s = select(1.0, -1.0, dot(x, V.droite.xyz) < 0.0);
  let P = A + (x * (t.x + q.x * 0.62) + y * (t.y + q.y - 0.5)) * em * s;
  var o: L; o.clip = V.vp * vec4f(P, 1.0); o.w = o.clip.w;
  o.uv = vec2f((t.z + 0.19 + 0.62 * q.x) / ${GLYPHES.length}.0, 1.0 - q.y);
  let vue = abs(dot(normalize(cross(x, y)), normalize(A)));          // rasante : illisible, on l'efface
  o.a = smoothstep(0.16, 0.34, vue) * smoothstep(7.0, 10.0, em / mpp(wa) / V.ecran.z * sqrt(vue)) * smoothstep(12.0, 30.0, wa);
  o.c = select(G0.cote.rgb, G0.encre.rgb, t.w > 0.5);
  // Un texte à moitié caché ne se lit plus : on regarde la carte sous ses deux bouts, pour toutes ses lettres.
  let bout = x * em * select(0.6, 2.4, t.w > 0.5); let m0 = V.vp * vec4f(A - bout, 1.0); let m1 = V.vp * vec4f(A + bout, 1.0);
  o.m = (vec4f(m0.xy / m0.w, m1.xy / m1.w) * vec4f(0.5, -0.5, 0.5, -0.5) + 0.5) * V.ecran.xyxy; o.wm = vec3f(m0.w, m1.w, t.w);
  return o;
}
@fragment fn fsLettre(i: L) -> @location(0) vec4f {
  let g = textureSample(atlas, lisse, i.uv).rg;                         // plein, liseré
  let cach = max(i.wm.x - profondeur(i.m.xy), i.wm.y - profondeur(i.m.zw)) - 0.004 * i.w;
  let ici = 1.0 - smoothstep(0.8, 2.4, (i.w - profondeur(i.clip.xy)) - 0.004 * i.w);
  // Une coordonnée se lit en filigrane sur les toits ; une cote cachée n'aurait pas de sens.
  let vis = select(ici * (1.0 - smoothstep(0.8, 2.4, cach)), max(ici, 0.4), i.wm.z > 0.5);
  let k = i.a * vis * G0.d.z;
  let a = max(g.r * 0.9, g.g * 0.55) * k;
  return vec4f(i.c * g.r * 0.9 * k, a);
}
`;

/**
 * Le quadrillage Lambert 93 et les cotes. Tout est aux vraies coordonnées de la France : la ligne « 172 500 E » est
 * bien à X = 172 500 m. À ajouter en premier : il est posé sur le sol, sous tout le reste.
 */
export class PasseReperes implements Passe {
  visible = true;
  anime = false;
  /** 0 à 1. */
  force = 1;
  cotes = true;
  coordonnees = true;
  couleur = '#8fb2bf';
  couleurCote = '#b4ccd3';
  private pl: Record<'grille' | 'lettre', GPURenderPipeline>;
  private uniforme: GPUBuffer;
  private lettres: GPUBuffer;
  private atlas: GPUTexture;
  private groupe: GPUBindGroup;
  private n = 0;
  private origine: V3 = [0, 0, 0];
  /** Une cote au plus par cellule de 160 m, cherchée une fois ; null : pas de courbe ici. */
  private cellules = new Map<string, { p: V3; x: V3; y: V3; texte: string } | null>();
  private noeuds = new Map<string, number>();
  private cle = '';

  constructor(private moteur: Moteur) {
    const d = moteur.device, module = d.createShaderModule({ label: 'reperes', code: CODE_REPERES }), vf = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    const g1 = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: vf, buffer: { type: 'uniform' } }, { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} }, { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} }] });
    this.pl = {
      grille: tuyau(moteur, g1, module, 'vsPlein', 'fsGrille', [], 'always'),
      lettre: tuyau(moteur, g1, module, 'vsLettre', 'fsLettre', [{ arrayStride: 52, stepMode: 'instance', attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x4' }, { shaderLocation: 2, offset: 28, format: 'float32x3' }, { shaderLocation: 3, offset: 40, format: 'float32x3' },
      ] }], 'greater'),
    };
    this.uniforme = d.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.lettres = d.createBuffer({ label: 'cotes', size: MAX_LETTRES * 52, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    const niveaux = 5;
    this.atlas = d.createTexture({ label: 'chiffres', size: [CASE * GLYPHES.length, CASE], mipLevelCount: niveaux, format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    this.groupe = d.createBindGroup({ layout: g1, entries: [{ binding: 0, resource: { buffer: this.uniforme } }, { binding: 1, resource: this.atlas.createView() }, { binding: 2, resource: d.createSampler({ minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 8 }) }] });
    const graver = () => this.graver(niveaux);
    graver();
    document.fonts?.load(POLICE).then(graver, () => undefined);   // la police de la page, dès qu'elle est là
    moteur.map.on('idle', this.relire);
  }
  /** La carte s'est posée : le relief est plus fin qu'à la recherche, les cotes qui n'y sont plus sont à refaire. */
  private relire = () => {
    const h = (p: V3) => this.moteur.map.groundHeight(p[0], p[1]) ?? p[2];
    for (const [k, e] of this.cellules) if (!e || Math.abs(h(e.p) - e.p[2]) > 0.8) this.cellules.delete(k);
    this.noeuds.clear();
    this.cle = '';
    this.moteur.redessiner();
  };

  /** Les chiffres, plein en rouge et liseré en vert, à chaque taille : un texte couché au sol se lit de loin. */
  private graver(niveaux: number) {
    for (let m = 0; m < niveaux; m++) {
      const k = 1 / 2 ** m, cv = new OffscreenCanvas(CASE * GLYPHES.length * k, CASE * k), c = cv.getContext('2d')!;
      c.fillStyle = '#000'; c.fillRect(0, 0, cv.width, cv.height);
      c.scale(k, k); c.font = POLICE; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
      [...GLYPHES].forEach((g, i) => { c.strokeStyle = '#0f0'; c.lineWidth = 9; c.strokeText(g, (i + 0.5) * CASE, CASE * 0.53); });
      c.globalCompositeOperation = 'lighter'; c.fillStyle = '#f00';
      [...GLYPHES].forEach((g, i) => c.fillText(g, (i + 0.5) * CASE, CASE * 0.53));
      this.moteur.device.queue.copyExternalImageToTexture({ source: cv }, { texture: this.atlas, mipLevel: m }, [cv.width, cv.height]);
    }
  }

  /** Où passe une courbe maîtresse dans cette cellule, et dans quel sens ; undefined si le relief n'est pas là. */
  private chercher(ix: number, iy: number) {
    const h = (x: number, y: number) => this.moteur.map.groundHeight(x, y), cx = (ix + 0.5) * CELLULE, cy = (iy + 0.5) * CELLULE, z0 = h(cx, cy);
    if (z0 == null) return undefined;
    for (const pas of [25, 5]) for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3 + ix * 1.7 + iy * 2.3, ux = Math.cos(a), uy = Math.sin(a);
      let zp = z0;
      for (let r = 10; r <= CELLULE * 0.48; r += 10) {
        const z = h(cx + ux * r, cy + uy * r);
        if (z == null) break;
        const n = Math.max(Math.floor(z / pas), Math.floor(zp / pas)) * pas;
        if (Math.floor(z / pas) !== Math.floor(zp / pas)) {
          let r0 = r - 10, r1 = r;
          for (let i = 0; i < 7; i++) { const m = (r0 + r1) / 2; if (((h(cx + ux * m, cy + uy * m) ?? z) >= n) === (z >= n)) r1 = m; else r0 = m; }
          const x = cx + ux * r1, y = cy + uy * r1, gx = ((h(x + 6, y) ?? n) - (h(x - 6, y) ?? n)) / 12, gy = ((h(x, y + 6) ?? n) - (h(x, y - 6) ?? n)) / 12, g = Math.hypot(gx, gy);
          // Un quai ou un talus : pas une courbe qu'on suit. Un sol plat : du bruit.
          if (g < 0.02 || g > 1.6) { zp = z; continue; }
          // Le haut du texte vers l'amont, l'usage des cartes topographiques.
          const l = Math.hypot(1, g), vx: V3 = [gy / g, -gx / g, 0], vy: V3 = [gx / g / l, gy / g / l, g / l];
          return { p: [x, y, n] as V3, x: vx, y: vy, texte: String(n) };
        }
        zp = z;
      }
    }
    return null;
  }

  /** Les textes autour du point regardé ; quelques cellules neuves par image, le reste vient de la mémoire. */
  private composer(c: Cadre) {
    const cam = this.moteur.map.camera, f = cam.basis().fwd, haut = Math.max(30, c.oeil[2] - (this.moteur.map.groundHeight(c.oeil[0], c.oeil[1]) ?? c.oeil[2] - 200));
    const l = Math.hypot(f[0], f[1]) || 1, av = Math.min(500, haut * Math.min(4, l / Math.max(0.15, -f[2]))), cx = Math.floor((c.oeil[0] + (f[0] / l) * av) / CELLULE), cy = Math.floor((c.oeil[1] + (f[1] / l) * av) / CELLULE);
    const cle = `${cx}/${cy}/${this.cotes}/${this.coordonnees}`;
    if (cle === this.cle) return;
    let neuves = 0, reste = false, nc = 0;
    const O = this.origine = [cx * CELLULE, cy * CELLULE, Math.round(c.oeil[2])] as V3, v: number[] = [];
    const ecrire = (p: V3, x: V3, y: V3, texte: string, sorte: number, dx = -texte.length / 2, dy = 0) => {
      [...texte].forEach((g, i) => { const k = GLYPHES.indexOf(g); if (k > 0 && v.length < MAX_LETTRES * 13) v.push(p[0] - O[0], p[1] - O[1], p[2] - O[2] + 0.25, (dx + i) * 0.62, dy, k, sorte, ...x, ...y); });
    };
    const R = 6;
    if (this.cotes) for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      const k = `${cx + i}/${cy + j}`;
      let e = this.cellules.get(k);
      if (e === undefined && !this.cellules.has(k)) {
        if (neuves >= 14) { reste = true; continue; }
        neuves++;
        e = this.chercher(cx + i, cy + j);
        if (e === undefined) continue;
        this.cellules.set(k, e);
      }
      if (e && nc++ < MAX_COTES) ecrire(e.p, e.x, e.y, e.texte, 0);
    }
    // Les coordonnées, le long des lignes de 500 m : l'est écrit sur la verticale, le nord sur l'horizontale.
    if (this.coordonnees) {
      const nx = Math.round(O[0] / 500), ny = Math.round(O[1] / 500), mil = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ' ');
      for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) {
        const X = (nx + i) * 500, Y = (ny + j) * 500, k = `${X}/${Y}`, z = this.noeuds.get(k) ?? this.moteur.map.groundHeight(X, Y);
        if (z == null) continue;
        this.noeuds.set(k, z);
        // À côté du nœud, au-dessus de la ligne.
        ecrire([X, Y, z], [1, 0, 0], [0, 1, 0], `${mil(Y)} N`, 1, 1.4, 0.75);
        ecrire([X, Y, z], [0, 1, 0], [-1, 0, 0], `${mil(X)} E`, 1, 1.4, 0.75);
      }
    }
    if (this.cellules.size > 6000) this.cellules.clear();
    this.n = v.length / 13;
    if (this.n) this.moteur.device.queue.writeBuffer(this.lettres, 0, new Float32Array(v));
    // Relief absent : on y revient quand la carte se repose. Cellules en attente : à l'image suivante.
    this.cle = reste ? '' : cle;
    this.anime = reste;
  }

  preparer(c: Cadre) {
    this.composer(c);
    const o = c.oeil, O = this.origine, m = (v: number) => v - Math.floor(v / 1000) * 1000;
    this.moteur.device.queue.writeBuffer(this.uniforme, 0, new Float32Array([O[0] - o[0], O[1] - o[1], O[2] - o[2], 0, m(o[0]), m(o[1]), this.force, 0, ...lin(this.couleur), 1, ...lin(this.couleurCote), 1]));
  }

  dessiner(_: Cadre, p: GPURenderPassEncoder) {
    p.setBindGroup(1, this.groupe);
    p.setPipeline(this.pl.grille); p.draw(3);
    if (this.n) { p.setPipeline(this.pl.lettre); p.setVertexBuffer(0, this.lettres); p.draw(6, this.n); }
  }

  detruire() { this.moteur.map.off('idle', this.relire); this.uniforme.destroy(); this.lettres.destroy(); this.atlas.destroy(); }
}
