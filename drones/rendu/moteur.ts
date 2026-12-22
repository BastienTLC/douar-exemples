// Le moteur greffé sur la carte : un second canevas WebGPU, transparent, posé sur celui de Douar et servi
// par le MÊME GPUDevice. La carte écrit la distance de chaque pixel dans son tampon ; les passes d'ici le
// lisent, et ce qu'elles dessinent passe derrière les immeubles et les arbres comme s'il était dans la carte.
//
// Pour une passe :
//   - groupe 0 (posé par le moteur) : @binding(0) `V: Vue` (uniforme), @binding(1) `scene` (texture_2d<u32>).
//     Coller `VUE_WGSL` en tête du code et `moteur.disposition` comme première disposition du pipeline ;
//   - cible : `moteur.format`, 4 échantillons (`ECHANTILLONS`), alpha PRÉMULTIPLIÉ (alpha 0 = lumière ajoutée) ;
//   - profondeur : 'depth32float', Z inversé (depthCompare 'greater', effacée à 0), proximale NEAR ;
//   - positions : relatives à la caméra (monde - V.oeil), via `V.grille` pour des positions locales à la grille.
//   Dans le fragment, `cache(clip.xy, w)` dit si la carte est devant (w = distance le long du regard).

import type { DouarMap } from '@parcelx/douar';
import type { Cadre, Passe, V3 } from '../types';

export const ECHANTILLONS = 4;
const OCTETS_VUE = 192;

export const VUE_WGSL = /* wgsl */ `
struct Vue {
  vp: mat4x4f,        // position relative à la caméra -> clip (Z inversé, infini)
  droite: vec4f,      // axes de la caméra ; w = tan(demi-champ horizontal)
  haut: vec4f,        // w = tan(demi-champ vertical)
  avant: vec4f,       // w = secondes
  grille: vec4f,      // origine de la grille - caméra (m) ; w = pas horizontal (m)
  dims: vec4f,        // dimensions de la grille (m) ; w = pas vertical (m)
  ecran: vec4f,       // largeur, hauteur (px), px par px CSS, échelle du tampon de la carte
  soleil: vec4f,      // direction vers le soleil ; w = 1 en thème nuit
  libre: vec4f,
};
@group(0) @binding(0) var<uniform> V: Vue;
@group(0) @binding(1) var scene: texture_2d<u32>;

/** Distance de la carte le long du regard (m) à un pixel ; 1e9 pour le ciel. */
fn profondeur(px: vec2f) -> f32 {
  let q = vec2i(clamp(px * V.ecran.w, vec2f(0.0), V.ecran.xy * V.ecran.w - 1.0));
  let d = textureLoad(scene, q, 0).x;
  return select(bitcast<f32>(d), 1e9, d == 0u);
}
/** Classe LiDAR de la carte à un pixel (2 sol, 5 végétation, 6 bâti, 9 eau, 11 route, 0 ciel). */
fn classe(px: vec2f) -> u32 {
  let q = vec2i(clamp(px * V.ecran.w, vec2f(0.0), V.ecran.xy * V.ecran.w - 1.0));
  return textureLoad(scene, q, 0).y & 255u;
}
/** 1 = visible, 0 = la carte est devant ; bord adouci. */
fn visibilite(px: vec2f, w: f32) -> f32 {
  let d = profondeur(px);
  return clamp((d - w) / (0.004 * w + 0.15) + 1.0, 0.0, 1.0);
}
fn cache(px: vec2f, w: f32) -> bool { return profondeur(px) < w - 0.004 * w - 0.05; }
/** Rayon (non normé, 1 m le long du regard) d'un pixel : point de la carte = rayon * profondeur. */
fn rayon(px: vec2f) -> vec3f {
  let n = vec2f(px.x / V.ecran.x * 2.0 - 1.0, 1.0 - px.y / V.ecran.y * 2.0);
  return V.avant.xyz + V.droite.xyz * n.x * V.droite.w + V.haut.xyz * n.y * V.haut.w;
}
`;

export class Moteur {
  readonly device: GPUDevice;
  readonly format: GPUTextureFormat;
  readonly canvas: HTMLCanvasElement;
  readonly disposition: GPUBindGroupLayout;
  /** Origine et taille de la grille (m), posées quand un monde est chargé. */
  grille = { origine: [0, 0, 0] as V3, taille: [1, 1, 1] as V3, pas: 1, pasZ: 1 };
  nuit = false;
  soleil: V3 = [-0.42, -0.5, 0.76];
  private ctx: GPUCanvasContext;
  private passes = new Map<string, Passe>();
  private uniforme: GPUBuffer;
  private u = new Float32Array(OCTETS_VUE / 4);
  private groupe: GPUBindGroup | null = null;
  private source: GPUTexture | null = null;
  private couleur: GPUTexture | null = null;
  private prof: GPUTexture | null = null;
  private avant = performance.now();
  private dessine = 0;
  private raf = 0;
  private fini = false;

  constructor(readonly map: DouarMap) {
    this.device = map.renderer.device;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.canvas = document.createElement('canvas');
    Object.assign(this.canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' });
    map.canvas.after(this.canvas);
    this.ctx = this.canvas.getContext('webgpu')!;
    this.ctx.configure({ device: this.device, format: this.format, alphaMode: 'premultiplied' });
    this.disposition = this.device.createBindGroupLayout({
      label: 'vue',
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } },
      ],
    });
    this.uniforme = this.device.createBuffer({ label: 'vue', size: OCTETS_VUE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    // Même image que la carte : dessiné dans son événement, donc avec sa caméra et sa profondeur.
    map.on('render', this.image);
    const boucle = () => {
      if (this.fini) return;
      this.raf = requestAnimationFrame(boucle);
      // La carte ne redessine pas quand rien n'y bouge : les passes animées, elles, continuent.
      if (performance.now() - this.dessine > 12 && [...this.passes.values()].some((p) => p.visible && p.anime)) this.image();
    };
    this.raf = requestAnimationFrame(boucle);
  }

  /** Ajoute une passe ; elles sont dessinées dans l'ordre d'ajout. */
  ajouter(nom: string, p: Passe) { this.passes.get(nom)?.detruire(); this.passes.set(nom, p); }
  passe<T extends Passe>(nom: string) { return this.passes.get(nom) as T | undefined; }
  redessiner() { this.image(); }

  private image = () => {
    const src = this.map.renderer.main.dataTex;
    if (this.fini || !src || !this.map.canvas.width) return;
    const w = this.map.canvas.width, h = this.map.canvas.height, d = this.device, maintenant = performance.now();
    const dt = Math.min(0.1, (maintenant - this.avant) / 1000);
    this.avant = this.dessine = maintenant;
    if (this.canvas.width !== w || this.canvas.height !== h || !this.couleur) {
      this.canvas.width = w; this.canvas.height = h;
      this.couleur?.destroy(); this.prof?.destroy();
      this.couleur = d.createTexture({ size: [w, h], sampleCount: ECHANTILLONS, format: this.format, usage: GPUTextureUsage.RENDER_ATTACHMENT });
      this.prof = d.createTexture({ size: [w, h], sampleCount: ECHANTILLONS, format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT });
    }
    if (this.source !== src) {
      this.source = src;
      this.groupe = d.createBindGroup({ layout: this.disposition, entries: [{ binding: 0, resource: { buffer: this.uniforme } }, { binding: 1, resource: src.createView() }] });
    }
    const cam = this.map.camera, { fwd, right, up } = cam.basis(), u = this.u, o = cam.pos, g = this.grille;
    const ty = Math.tan(cam.fovY / 2), dpr = w / Math.max(1, this.map.canvas.clientWidth);
    u.set(cam.viewProj(), 0);
    u.set([...right, ty * cam.aspect, ...up, ty, ...fwd, maintenant / 1000], 16);
    u.set([g.origine[0] - o[0], g.origine[1] - o[1], g.origine[2] - o[2], g.pas, ...g.taille, g.pasZ], 28);
    const l = Math.hypot(...this.soleil);
    u.set([w, h, dpr, this.map.stats().scale || 1, this.soleil[0] / l, this.soleil[1] / l, this.soleil[2] / l, this.nuit ? 1 : 0], 36);
    d.queue.writeBuffer(this.uniforme, 0, u);

    const c: Cadre = { temps: maintenant / 1000, dt, largeur: w, hauteur: h, dpr, oeil: [o[0], o[1], o[2]] };
    const enc = d.createCommandEncoder(), vues = [...this.passes.values()].filter((p) => p.visible);
    for (const p of vues) p.preparer?.(c, enc);
    const rp = enc.beginRenderPass({
      colorAttachments: [{ view: this.couleur.createView(), resolveTarget: this.ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'discard', clearValue: [0, 0, 0, 0] }],
      depthStencilAttachment: { view: this.prof!.createView(), depthLoadOp: 'clear', depthStoreOp: 'discard', depthClearValue: 0 },
    });
    rp.setBindGroup(0, this.groupe!);
    for (const p of vues) p.dessiner?.(c, rp);
    rp.end();
    d.queue.submit([enc.finish()]);
  };

  detruire() {
    this.fini = true;
    cancelAnimationFrame(this.raf);
    this.map.off('render', this.image);
    for (const p of this.passes.values()) p.detruire();
    this.couleur?.destroy(); this.prof?.destroy(); this.uniforme.destroy();
    this.canvas.remove();
  }
}
