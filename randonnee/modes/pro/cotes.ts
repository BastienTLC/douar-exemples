// Les cotes : l'altitude écrite sur les courbes maîtresses, tête vers l'amont comme sur une carte topographique, et le
// kilomètre au bord des lignes du quadrillage. Des chiffres couchés sur le versant, taille constante à l'écran.
//
// Leur place vient du terrain, pas de l'écran : un point par case d'un damier, amené sur la courbe la plus proche. Les
// cases doublent avec la distance. La même cote reste donc au même endroit quand on tourne autour. Le choix se fait au CPU
// quand la vue a bougé, au plus six fois par seconde.

import { VUE_WGSL } from '../../rendu/moteur';
import type { Cadre, MoteurCommun } from '../../types';
import { PAPIER } from './planche-wgsl';
import { vec3 } from './legendes';

const FLOTTANTS = 12, MAX = 160, CASES = 7, GLYPHE = 64;
const CODE = /* wgsl */ `${VUE_WGSL}
struct Cote { p: vec4f, droite: vec4f, haut: vec4f };   // centre local, valeur ; axe de lecture, nombre de chiffres ; axe du haut, 1 : quadrillage
@group(1) @binding(0) var<storage, read> cotes: array<Cote>;
@group(1) @binding(1) var chiffres: texture_2d<f32>;
@group(1) @binding(2) var lisse: sampler;
struct Sortie { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) qui: vec3f };
@vertex fn vs(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Sortie {
  let c = cotes[i]; let rel = c.p.xyz + V.ancre.xyz; let z = dot(rel, V.avant.xyz); let coin = vec2f(f32(v & 1u), f32(v >> 1u)) - 0.5; var o: Sortie;
  let clip = V.vp * vec4f(rel, 1.0); let px = (clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5) * V.ecran.xy;
  // La carte devant le centre du chiffre le cache tout entier : une cote ne se coupe pas en deux.
  let vu = z > 1.0 && all(px > vec2f(0.0)) && all(px < V.ecran.xy) && profondeur(px) > z * 0.985 - 6.0;
  let n = normalize(cross(c.droite.xyz, c.haut.xyz)); let face = dot(n, -normalize(rel)); let force = smoothstep(0.30, 0.46, face) * f32(vu);
  let t = V.divers.y * z * V.ecran.z * select(12.5, 11.0, c.haut.w > 0.5);
  o.pos = V.vp * vec4f(rel + (c.droite.xyz * coin.x * 0.56 * (c.droite.w + 0.6) + c.haut.xyz * coin.y * 1.1 / max(face, 0.55)) * t, 1.0);
  if (force < 0.02) { o.pos = vec4f(2.0, 2.0, 2.0, 1.0); }
  o.uv = vec2f((coin.x + 0.5) * (c.droite.w + 0.6) - 0.3, 0.5 - coin.y); o.qui = vec3f(c.p.w, c.droite.w, force); return o;
}
@fragment fn fs(o: Sortie) -> @location(0) vec4f {
  let k = floor(o.uv.x); let d = u32(o.qui.x / pow(10.0, clamp(o.qui.y - 1.0 - k, 0.0, 6.0)) + 0.001) % 10u; let dedans = f32(o.uv.x >= 0.0 && o.uv.x < o.qui.y);
  let g = fract(o.uv.x); let s = textureSample(chiffres, lisse, vec2f((f32(d) + clamp(g, 0.02, 0.98)) / 10.0, o.uv.y)).rg; let t = s.x * dedans;
  let bord = smoothstep(0.0, 0.25, o.uv.x + 0.3) * smoothstep(0.0, 0.25, o.qui.y + 0.3 - o.uv.x); let fond = max(s.y * dedans, bord * 0.35 * smoothstep(0.5, 0.2, abs(o.uv.y - 0.5))) * 0.80;
  let a = (t + fond * (1.0 - t)) * o.qui.z; return vec4f(${vec3(PAPIER.trait)} * t * o.qui.z, a);
}`;

/** Les dix chiffres, avec leur halo : trait (r), fond (g). */
function atlas(d: GPUDevice): GPUTexture {
  const t = d.createTexture({ label: 'pro chiffres', size: [GLYPHE * 5, GLYPHE], format: 'rgba8unorm', mipLevelCount: 4, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
  for (let m = 0; m < 4; m++) {
    const h = GLYPHE >> m, l = h / 2, c = new OffscreenCanvas(l * 10, h), x = c.getContext('2d', { willReadFrequently: true })!; x.fillStyle = '#000'; x.fillRect(0, 0, c.width, h); x.globalCompositeOperation = 'lighter';
    x.font = `600 ${h * 0.80}px "Avenir Next Condensed", "Roboto Condensed", "Arial Narrow", system-ui, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round'; x.lineWidth = h * 0.24;
    for (let i = 0; i < 10; i++) { const u = (i + 0.5) * l, v = h * 0.54; x.strokeStyle = '#0f0'; x.strokeText(String(i), u, v, l * 0.92); x.fillStyle = '#f00'; x.fillText(String(i), u, v, l * 0.92); }
    d.queue.writeTexture({ texture: t, mipLevel: m }, x.getImageData(0, 0, c.width, h).data, { bytesPerRow: 4 * c.width }, [c.width, h]);
  }
  return t;
}

/** Ce que les cotes demandent au relief et au quadrillage. */
export interface Terrain {
  altitude(x: number, y: number): number | null;
  /** Dérivées vers x et y ; null si inconnues. */
  derivees(x: number, y: number): [number, number] | null;
}
export interface Quadrillage { /** km du point */ lire(x: number, y: number): [number, number]; /** le point d'un croisement (km) */ ecrire(e: number, n: number): [number, number] }

export class Cotes {
  private o = new Float32Array(FLOTTANTS * MAX); private n = 0; private tampon: GPUBuffer; private groupe: GPUBindGroup; private cle = ''; private quand = 0; private rappel = 0;
  private constructor(private m: MoteurCommun, private tuyau: GPURenderPipeline, dispos: GPUBindGroupLayout, private image: GPUTexture) {
    const d = m.device; this.tampon = d.createBuffer({ label: 'pro cotes', size: this.o.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.groupe = d.createBindGroup({ layout: dispos, entries: [{ binding: 0, resource: { buffer: this.tampon } }, { binding: 1, resource: image.createView() }, { binding: 2, resource: d.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 4 }) }] });
  }
  static async creer(m: MoteurCommun): Promise<Cotes> {
    const d = m.device, V = GPUShaderStage.VERTEX, F = GPUShaderStage.FRAGMENT, module = d.createShaderModule({ label: 'pro cotes', code: CODE });
    const dispos = d.createBindGroupLayout({ label: 'pro cotes', entries: [{ binding: 0, visibility: V, buffer: { type: 'read-only-storage' } }, { binding: 1, visibility: F, texture: {} }, { binding: 2, visibility: F, sampler: {} }] }), melange = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } as const;
    const tuyau = await d.createRenderPipelineAsync({ label: 'pro cotes', layout: d.createPipelineLayout({ bindGroupLayouts: [m.disposition, dispos] }), vertex: { module }, fragment: { module, targets: [{ format: m.format, blend: { color: melange, alpha: melange } }] }, primitive: { topology: 'triangle-strip' } });
    return new Cotes(m, tuyau, dispos, atlas(d));
  }
  /** Choisit les cotes si la vue, le relief ou les calques ont changé. */
  preparer(c: Cadre, t: Terrain, version: string, courbes: boolean, q: Quadrillage | null) {
    const o = c.oeil, f = this.m.map.camera.basis().fwd, cle = courbes || q ? `${Math.round(o[0] / 8)}/${Math.round(o[1] / 8)}/${Math.round(o[2] / 8)}/${Math.round(f[0] * 50)}/${Math.round(f[1] * 50)}/${Math.round(f[2] * 50)}/${version}/${courbes}/${this.m.origine}` : ''; if (cle === this.cle) return;
    const tot = performance.now(); if (cle && tot - this.quand < 160) { if (!this.rappel) this.rappel = window.setTimeout(() => { this.rappel = 0; this.m.redessiner(); }, 170); return; }
    this.cle = cle; this.quand = tot; this.n = 0; if (!cle) return;
    const px = (2 * Math.tan(this.m.map.camera.fovY / 2) * c.dpr) / c.hauteur, sol = t.altitude(o[0], o[1]) ?? 0;
    if (q) this.kilometres(o, t, q, px);
    // Une case de côté s sert aux distances où elle couvre de 190 à 380 px.
    if (courbes) for (let s = 62.5; s <= 8000; s *= 2) {
      const loin = s / (190 * px), pres = loin / 2; if (loin < o[2] - sol) continue;
      for (let j = -CASES; j <= CASES; j++) for (let i = -CASES; i <= CASES; i++) this.courbe((Math.floor(o[0] / s) + i + 0.5) * s, (Math.floor(o[1] / s) + j + 0.5) * s, s, o, f, pres, loin, t);
    }
    this.m.device.queue.writeBuffer(this.tampon, 0, this.o, 0, Math.max(FLOTTANTS, this.n * FLOTTANTS));
  }
  private courbe(x: number, y: number, s: number, o: number[], f: number[], pres: number, loin: number, t: Terrain) {
    const dx = x - o[0], dy = y - o[1], plat = Math.hypot(dx, dy); if (plat > loin + s || dx * f[0] + dy * f[1] < -s || this.n >= MAX) return;
    let z = t.altitude(x, y); if (z === null) return; const pas = s >= 1500 ? 250 : s >= 250 ? 100 : 50, but = Math.round(z / pas) * pas, x0 = x, y0 = y; let g: [number, number] | null = null;
    for (let k = 0; k < 5; k++) { g = t.derivees(x, y); if (!g) return; const p = g[0] * g[0] + g[1] * g[1]; if (p < 0.01) return; const e = Math.max(-s / 4, Math.min(s / 4, (but - z) / Math.sqrt(p))) / Math.sqrt(p); x += g[0] * e; y += g[1] * e; z = t.altitude(x, y); if (z === null) return; if (Math.abs(z - but) < 0.4) break; }
    if (Math.abs(z - but) > 1 || Math.hypot(x - x0, y - y0) > 0.45 * s) return;
    const d = Math.hypot(x - o[0], y - o[1], z - o[2]); if (d < pres || d >= loin || (x - o[0]) * f[0] + (y - o[1]) * f[1] + (z - o[2]) * f[2] < 0.35 * d) return;
    g = t.derivees(x, y); if (!g) return; const p = Math.hypot(...g), h = Math.hypot(p, 1); if (p > 2.5 || p < 0.1) return;
    // Tête vers l'amont, sauf si elle se lirait à l'envers d'ici.
    const up = this.m.map.camera.basis().up, amont = (g[0] * up[0] + g[1] * up[1] + p * p * up[2]) / p / h > -0.12 ? 1 : -1; this.poser(x, y, z + 0.5, but, (amont * g[1]) / p, (-amont * g[0]) / p, 0, (amont * g[0]) / p / h, (amont * g[1]) / p / h, (amont * p) / h, 0);
  }
  /** Le kilomètre, le long de chaque ligne, juste après un croisement. */
  private kilometres(o: number[], t: Terrain, q: Quadrillage, px: number) {
    const [e0, n0] = q.lire(o[0], o[1]), { fwd: f, right: dr } = this.m.map.camera.basis(), portee = Math.min(9000, 1000 / (170 * px));
    for (let n = Math.ceil(n0 - 9); n <= n0 + 9; n++) for (let e = Math.ceil(e0 - 9); e <= e0 + 9; e++) for (const est of [true, false]) {
      const [x, y] = q.ecrire(e, n), d = Math.hypot(x - o[0], y - o[1]); if (d > portee || (x - o[0]) * f[0] + (y - o[1]) * f[1] < -0.2 * d || this.n >= MAX - 60) continue;
      const r = Math.max(28 * px * d, 12), [vx, vy] = est ? q.ecrire(e, n + 0.1) : q.ecrire(e + 0.1, n), l = Math.hypot(vx - x, vy - y); let ux = (vx - x) / l, uy = (vy - y) / l;
      const cx = x + ux * r, cy = y + uy * r, z = t.altitude(cx, cy), g = t.derivees(cx, cy); if (z === null || !g) continue;
      // Se lit d'ici, le long de sa ligne, posé sur le versant.
      if (ux * dr[0] + uy * dr[1] < 0) { ux = -ux; uy = -uy; } const m = g[0] * ux + g[1] * uy, k = Math.hypot(1, m), nx = -g[0], ny = -g[1], a = ux / k, b = uy / k, w = m / k, hx = ny * w - b, hy = a - nx * w, hz = nx * b - ny * a, h = Math.hypot(hx, hy, hz);
      const dec = 8 * px * d; this.poser(cx + (hx / h) * dec, cy + (hy / h) * dec, z + (hz / h) * dec + 0.5, est ? e : n, a, b, w, hx / h, hy / h, hz / h, 1);
    }
  }
  private poser(x: number, y: number, z: number, v: number, ax: number, ay: number, az: number, hx: number, hy: number, hz: number, genre: number) {
    const [ox, oy] = this.m.origine, k = this.n++ * FLOTTANTS, a = this.o; a[k] = x - ox; a[k + 1] = y - oy; a[k + 2] = z; a[k + 3] = v; a[k + 4] = ax; a[k + 5] = ay; a[k + 6] = az; a[k + 7] = String(v).length; a[k + 8] = hx; a[k + 9] = hy; a[k + 10] = hz; a[k + 11] = genre;
  }
  dessiner(p: GPURenderPassEncoder) { if (!this.n) return; p.setPipeline(this.tuyau); p.setBindGroup(1, this.groupe); p.draw(4, this.n); }
  detruire() { clearTimeout(this.rappel); this.tampon.destroy(); this.image.destroy(); }
}
