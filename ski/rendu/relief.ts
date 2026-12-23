// Le relief de la station en une carte d'altitudes, lue dans l'API terrain de Douar à un niveau que la carte 3D demande
// de toute façon (mêmes adresses : le navigateur n'en charge qu'une fois). Il sert à tout ce que la carte ne sait pas dire
// d'un pixel : l'ombre d'une montagne sur une autre, le creux d'une combe, une pente lisse au loin (les mailles lointaines
// de la carte sont grosses, et leur éclairage montrait des marches et des coutures), l'altitude d'un sapin.
//
// Trois textures, rangée 0 au SUD, un texel par nœud de la grille :
//   altitudes  r32float      mètres IGN69 ;
//   pente      rgb10a2unorm  normale est et nord (0,5 = plat), part du ciel visible ;
//   ombre      rg8unorm      soleil (0 à l'ombre, 1), crête (0,5 plat, plus haut sur une arête). Refaite quand le soleil bouge.

import { API, CLE } from '../cle';
import type { Station } from '../types';

const Y0 = 6_000_000, G = 64, L = G + 1;
const VIDE = 0xffff;

/** Le niveau lu : des mailles de 8, 16, 31 ou 62 m, pour rester vers 1024 nœuds et une vingtaine de demandes. */
const niveau = (cote: number) => (cote <= 5000 ? 12 : cote <= 12000 ? 11 : cote <= 30000 ? 10 : 9);

const PLEIN = /* wgsl */ `
@group(0) @binding(0) var z: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0); }
// L'image d'une cible commence en haut ; nos rangées commencent au sud : pos.y est directement la rangée.
fn alt(p: vec2i) -> f32 { return textureLoad(z, clamp(p, vec2i(0), vec2i(textureDimensions(z)) - 1), 0).x; }
`;
const PENTE = /* wgsl */ `${PLEIN}
@group(0) @binding(1) var<uniform> pas: vec4f;
@fragment fn fs(@builtin(position) f: vec4f) -> @location(0) vec4f {
  let p = vec2i(f.xy); let o = vec2i(1, 0);
  // Dérivée de Sobel : une pente sans dents.
  let gx = (alt(p + o) - alt(p - o)) * 2.0 + alt(p + 1) - alt(p + vec2i(-1, 1)) + alt(p + vec2i(1, -1)) - alt(p - 1);
  let gy = (alt(p + o.yx) - alt(p - o.yx)) * 2.0 + alt(p + 1) - alt(p + vec2i(1, -1)) + alt(p + vec2i(-1, 1)) - alt(p - 1);
  let n = normalize(vec3f(-gx, -gy, 8.0 * pas.x));
  let z0 = alt(p) + 1.0;
  var ciel = 0.0;
  for (var a = 0; a < 12; a++) {
    let t = (f32(a) + 0.5) * 0.5235988; let d = vec2f(cos(t), sin(t)); var h = 0.0;
    for (var r = 1.5; r < 52.0; r *= 1.8) { h = max(h, (alt(p + vec2i(round(d * r))) - z0) / (r * pas.x)); }
    ciel += 1.0 - h / sqrt(1.0 + h * h);
  }
  return vec4f(n.xy * 0.5 + 0.5, ciel / 12.0, 1.0);
}`;
const OMBRE = /* wgsl */ `${PLEIN}
@group(0) @binding(1) var<uniform> astre: vec4f;   // direction dans la grille (unité : un texel), montée par texel (m), altitude la plus haute
@fragment fn fs(@builtin(position) f: vec4f) -> @location(0) vec4f {
  let p = vec2i(f.xy); let z0 = alt(p);
  var jour = 1.0; var t = 1.5;
  for (var i = 0; i < 96; i++) {
    let zr = z0 + 1.5 + t * astre.z;
    if (zr > astre.w + 20.0) { break; }
    // Le bord d'une ombre s'adoucit avec la distance à l'arête qui la fait.
    let flou = 5.0 + 0.045 * t * abs(astre.z) + 0.10 * t;
    jour = min(jour, smoothstep(-flou, flou, zr - alt(p + vec2i(round(astre.xy * t)))));
    if (jour < 0.01) { break; }
    t += max(1.0, 0.055 * t);
  }
  var c = 0.0;
  for (var a = 0; a < 8; a++) { let q = f32(a) * 0.7853982; let d = vec2f(cos(q), sin(q)); c += z0 - 0.6 * alt(p + vec2i(round(d * 2.0))) - 0.4 * alt(p + vec2i(round(d * 5.0))); }
  return vec4f(jour, clamp(0.5 + c / 8.0 * 0.035, 0.0, 1.0), 0.0, 1.0);
}`;

export class Relief {
  /** Nœud (0, 0) en Lambert 93, écart entre nœuds (m), nœuds d'ouest en est et du sud au nord. */
  readonly x0: number; readonly y0: number; readonly pas: number; readonly l: number; readonly h: number;
  zMin = 0; zMax = 0;
  readonly altitudes: GPUTexture; readonly pente: GPUTexture; readonly ombre: GPUTexture;
  private tuyau: GPURenderPipeline; private groupe: GPUBindGroup; private astre: GPUBuffer; private a = new Float32Array(4); private pencher: [GPURenderPipeline, GPUBindGroup]; private mort = false;

  constructor(private device: GPUDevice, g: { x0: number; y0: number; pas: number; l: number; h: number }, readonly z: Float32Array) {
    ({ x0: this.x0, y0: this.y0, pas: this.pas, l: this.l, h: this.h } = g);
    const d = device, T = GPUTextureUsage, tex = (format: GPUTextureFormat, usage: number) => d.createTexture({ label: `relief ${format}`, size: [g.l, g.h], format, usage });
    this.altitudes = tex('r32float', T.TEXTURE_BINDING | T.COPY_DST);
    this.pente = tex('rgb10a2unorm', T.TEXTURE_BINDING | T.RENDER_ATTACHMENT);
    this.ombre = tex('rg8unorm', T.TEXTURE_BINDING | T.RENDER_ATTACHMENT);
    const vues = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'unfilterable-float' } }, { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: {} }] });
    const faire = (code: string, format: GPUTextureFormat) => { const module = d.createShaderModule({ code }); return d.createRenderPipeline({ layout: d.createPipelineLayout({ bindGroupLayouts: [vues] }), vertex: { module }, fragment: { module, targets: [{ format }] } }); };
    const lier = (buffer: GPUBuffer) => d.createBindGroup({ layout: vues, entries: [{ binding: 0, resource: this.altitudes.createView() }, { binding: 1, resource: { buffer } }] });
    const u = () => d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.tuyau = faire(OMBRE, 'rg8unorm'); this.astre = u(); this.groupe = lier(this.astre);
    const pas = u(); d.queue.writeBuffer(pas, 0, new Float32Array([g.pas, 0, 0, 0]));
    this.pencher = [faire(PENTE, 'rgb10a2unorm'), lier(pas)];
    this.ecrire();
  }
  /** Les altitudes `z` ont changé : les textures suivent, sans changer d'identité. Les ombres sont à refaire (`eclairer`). */
  ecrire() {
    if (this.mort) return; let bas = Infinity, haut = -Infinity; for (const v of this.z) if (v === v) { if (v < bas) bas = v; if (v > haut) haut = v; }
    this.zMin = bas; this.zMax = haut; const d = this.device;
    // Un trou des données (frontière) : au plus bas, il ne fait pas d'ombre.
    d.queue.writeTexture({ texture: this.altitudes }, this.z.map((v) => (v === v ? v : bas)), { bytesPerRow: 4 * this.l }, [this.l, this.h]);
    const enc = d.createCommandEncoder(); this.peindre(enc, this.pente, ...this.pencher); d.queue.submit([enc.finish()]);
  }
  private peindre(enc: GPUCommandEncoder, t: GPUTexture, tuyau: GPURenderPipeline, groupe: GPUBindGroup) {
    const p = enc.beginRenderPass({ colorAttachments: [{ view: t.createView(), loadOp: 'clear', storeOp: 'store' }] });
    p.setPipeline(tuyau); p.setBindGroup(0, groupe); p.draw(3); p.end();
  }
  /** Refait les ombres pour un astre dans la direction (x, y, z), unitaire, z > 0. */
  eclairer(enc: GPUCommandEncoder, x: number, y: number, z: number) {
    const k = Math.max(1e-3, Math.hypot(x, y)), a = this.a; a[0] = x / k; a[1] = y / k; a[2] = (Math.max(z, 0.01) / k) * this.pas; a[3] = this.zMax;
    this.device.queue.writeBuffer(this.astre, 0, a); this.peindre(enc, this.ombre, this.tuyau, this.groupe);
  }
  /** Altitude du sol (Lambert 93), à quelques mètres près ; null hors du carré ou sans donnée. */
  hauteur(x: number, y: number): number | null {
    const u = (x - this.x0) / this.pas, v = (y - this.y0) / this.pas, i = Math.floor(u), j = Math.floor(v);
    if (i < 0 || j < 0 || i >= this.l - 1 || j >= this.h - 1) return null;
    const z = this.z, k = j * this.l + i, a = u - i, b = v - j, r = (z[k] * (1 - a) + z[k + 1] * a) * (1 - b) + (z[k + this.l] * (1 - a) + z[k + this.l + 1] * a) * b;
    return r === r ? r : null;
  }
  detruire() { this.mort = true; this.altitudes.destroy(); this.pente.destroy(); this.ombre.destroy(); this.astre.destroy(); }
}

/** Range un groupe de tuiles (DTG1, décodeur repris de l'exemple Inondation) dans la grille. */
function ranger(buf: ArrayBuffer, z: Float32Array, l: number, h: number, tx0: number, ty0: number) {
  const dv = new DataView(buf), o = new Uint8Array(buf), m = L * L;
  if (buf.byteLength < 8 || dv.getUint32(0, true) !== 0x31475444) throw new Error('Réponse de terrain illisible.');
  const n = dv.getUint32(4, true);
  for (let t = 0, ou = 8 + 16 * n; t < n; t++) {
    const e = 8 + 16 * t, long = dv.getUint32(e + 12, true), i0 = (dv.getUint32(e + 4, true) - tx0) * G, j0 = (dv.getUint32(e + 8, true) - ty0) * G;
    if (long >= 32 && o[ou + 5] === G && !(o[ou + 6] & 4)) {
      const zMin = dv.getFloat32(ou + 16, true), pas = dv.getFloat32(ou + 20, true), c = ou + 32;
      for (let k = 0, v = 0; k < m; k++) {
        const d = o[c + k] | (o[c + m + k] << 8); v = (v + ((d >> 1) ^ -(d & 1))) & 0xffff;
        const i = i0 + (k % L), j = j0 + Math.floor(k / L); if (v !== VIDE && i >= 0 && j >= 0 && i < l && j < h) z[j * l + i] = zMin + v * pas;
      }
    }
    ou += long;
  }
}

/** Une grille d'altitudes au niveau `n`, qui se remplit groupe par groupe. */
interface Grille { x0: number; y0: number; pas: number; l: number; h: number; z: Float32Array; /** part reçue */ part: number; fin: Promise<void> }
function lire(n: number, s: Carre, signal: AbortSignal | undefined, recu: () => void): Grille {
  const T = 2_048_000 / 2 ** n, P = 4 * T, bloc = (v: number) => Math.floor(v / P), bx0 = bloc(s.x0), bx1 = bloc(s.x0 + s.largeur), by0 = bloc(s.y0 - Y0), by1 = bloc(s.y0 + s.hauteur - Y0);
  // Les groupes entiers sont reçus ; on n'en garde qu'un kilomètre autour du carré (les ombres viennent de là).
  const t0 = (v: number, b: number) => Math.max(b * 4, Math.floor((v - 1000) / T)), t1 = (v: number, b: number) => Math.min(b * 4 + 4, Math.ceil((v + 1000) / T));
  const tx0 = t0(s.x0, bx0), ty0 = t0(s.y0 - Y0, by0), l = (t1(s.x0 + s.largeur, bx1) - tx0) * G + 1, h = (t1(s.y0 + s.hauteur - Y0, by1) - ty0) * G + 1, z = new Float32Array(l * h).fill(NaN);
  const base = (API ?? 'https://douar-api.parcelx.fr').replace(/\/+$/, ''), cle = encodeURIComponent(CLE);
  const file: string[] = []; for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) file.push(`${base}/api/v1/terrain/${n - 2}/${x}/${y}/children?depth=2&r=1&key=${cle}`);
  const total = file.length, g: Grille = { x0: tx0 * T, y0: Y0 + ty0 * T, pas: T / G, l, h, z, part: 0, fin: Promise.resolve() };
  g.fin = Promise.all(Array.from({ length: 4 }, async () => {
    for (let url; (url = file.shift());) {
      for (let essai = 0; ; essai++) {
        const r = await fetch(url, { signal }).catch((e) => { if (signal?.aborted || essai >= 3) throw e; return null; });
        if (r?.ok) { ranger(await r.arrayBuffer(), z, l, h, tx0, ty0); break; }
        if (r?.status === 404) break;   // hors de France
        if (essai >= 3 || (r && r.status < 500 && r.status !== 429)) throw new Error(`Le relief n’arrive pas (${r?.status ?? 'réseau'}).`);
        await new Promise((ok) => setTimeout(ok, 800 * 2 ** essai));
      }
      g.part += 1 / total; recu();
    }
  })).then(() => {});
  return g;
}
/** Bouche les trous de `a` avec `b`, plus grossière, par interpolation. */
function boucher(a: Grille, b: Grille): Float32Array {
  const o = a.z.slice(), Z = b.z;
  for (let j = 0; j < a.h; j++) for (let i = 0; i < a.l; i++) {
    const k = j * a.l + i; if (o[k] === o[k]) continue;
    const u = (a.x0 + i * a.pas - b.x0) / b.pas, v = (a.y0 + j * a.pas - b.y0) / b.pas, p = Math.min(b.l - 2, Math.max(0, Math.floor(u))), q = Math.min(b.h - 2, Math.max(0, Math.floor(v))), c = q * b.l + p, e = Math.min(1, Math.max(0, u - p)), f = Math.min(1, Math.max(0, v - q));
    o[k] = (Z[c] * (1 - e) + Z[c + 1] * e) * (1 - f) + (Z[c + b.l] * (1 - e) + Z[c + b.l + 1] * e) * f;
  }
  return o;
}

type Carre = Pick<Station, 'x0' | 'y0' | 'largeur' | 'hauteur'>;
/** Au-delà (ms), on ouvre avec ce qu'on a : un endroit que personne n'a encore visité demande 20 à 30 s au serveur. */
const PATIENCE = 2500, GROSSIER = 8;

/**
 * Lit le relief du carré de la station. `avance` : part reçue, 0 à 1. Si des morceaux tardent, il est rendu avec un relief
 * grossier à leur place, puis complété : `affine` est appelé à chaque fois que ses textures ont changé.
 */
export async function creerRelief(device: GPUDevice, s: Carre, o: { signal?: AbortSignal; avance?: (part: number) => void; affine?: () => void } = {}): Promise<Relief> {
  let r: Relief | null = null, gros: Grille | null = null;
  const fin = lire(niveau(Math.max(s.largeur, s.hauteur)), s, o.signal, () => {
    if (r && gros) { r.z.set(boucher(fin, gros)); r.ecrire(); o.affine?.(); } else o.avance?.(fin.part);
  });
  const tot = await Promise.race([fin.fin.then(() => true, (e) => { if (o.signal?.aborted) throw e; return false; }), new Promise<boolean>((ok) => setTimeout(ok, PATIENCE, false))]);
  let z = fin.z;
  if (!tot) {
    fin.fin.catch(() => { /* le relief grossier reste */ });
    const g = lire(GROSSIER, s, o.signal, () => {}); await g.fin; gros = g; z = boucher(fin, g);
  }
  if (!z.some((v) => v === v)) throw new Error('Pas de relief ici.');
  return (r = new Relief(device, fin, z));
}
