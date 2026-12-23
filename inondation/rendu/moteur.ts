// Le moteur greffé sur la carte (repris de `drones/`) : un second canevas WebGPU, transparent, posé sur celui de
// Douar et servi par le MÊME GPUDevice. La carte écrit la distance et la couleur de chaque pixel dans ses tampons ;
// les passes d'ici les relisent : l'eau passe derrière les immeubles, et laisse voir le fond à travers elle.
//
// Différences avec les drones : pas de suréchantillonnage ni de profondeur à nous (l'eau est calculée par pixel de
// la carte, les traits portent leur propre lissage), et un canevas qui peut être moins fin que la carte (`finesse`).
//
// Pour une passe : groupe 0 posé par le moteur (`VUE_WGSL` en tête du code, `moteur.disposition` en premier) ;
// cible `moteur.format`, alpha PRÉMULTIPLIÉ ; positions relatives à la caméra, via `V.grille` (coin sud-ouest, z0).

import type { DouarMap } from '@parcelx/douar';
import type { Cadre, Grille, Passe } from '../types';

const OCTETS_VUE = 256;
/** Période (m) des coordonnées de caméra passées au GPU pour la pluie : multiple de toutes ses boîtes. */
export const PERIODE = 192;

export const VUE_WGSL = /* wgsl */ `
struct Vue {
  vp: mat4x4f,        // position relative à la caméra -> clip (Z inversé, infini)
  droite: vec4f,      // axes de la caméra ; w = tan(demi-champ horizontal)
  haut: vec4f,        // w = tan(demi-champ vertical)
  avant: vec4f,       // w = secondes
  grille: vec4f,      // coin sud-ouest et z0 - caméra (m) ; w = pas (m)
  dims: vec4f,        // côté de la grille (m), n, dt (s), 1 = une zone est chargée
  ecran: vec4f,       // largeur, hauteur (px d'ici), px par px CSS, px de la carte par px d'ici
  meteo: vec4f,       // pluie (mm/h), nuages, sol mouillé (0 à 1), qualité (0 fluide, 1 belle)
  options: vec4f,     // vue (0 eau, 1 hauteur, 2 vitesse, 3 sol), passage de la vue eau à l'analyse (0 à 1), masque officiel, z0 modulo 100 m (courbes de niveau)
  air: vec4f,         // début et longueur de la brume (m), hauteur de la caméra sur z0 (m), taille d'un px à 1 m
  camera: vec4f,      // caméra modulo ${PERIODE} m ; w = image
};
@group(0) @binding(0) var<uniform> V: Vue;
@group(0) @binding(1) var scene: texture_2d<u32>;

fn texelCarte(px: vec2f) -> vec2i { return vec2i(clamp(px * V.ecran.w, vec2f(0.0), V.ecran.xy * V.ecran.w - 1.0)); }
/** Distance de la carte le long du regard (m) à un pixel ; 1e9 pour le ciel. */
fn profondeur(px: vec2f) -> f32 {
  let d = textureLoad(scene, texelCarte(px), 0).x;
  return select(bitcast<f32>(d), 1e9, d == 0u);
}
/** 1 = visible, 0 = la carte est devant ; bord adouci, tolérance qui suit la finesse du relief au loin. */
fn visibilite(px: vec2f, w: f32) -> f32 { return clamp((profondeur(px) - w) / (0.004 * w + 0.15) + 1.0, 0.0, 1.0); }
/** Rayon (1 m le long du regard) d'un pixel : point de la carte = rayon * profondeur. */
fn rayon(px: vec2f) -> vec3f {
  let n = vec2f(px.x / V.ecran.x * 2.0 - 1.0, 1.0 - px.y / V.ecran.y * 2.0);
  return V.avant.xyz + V.droite.xyz * n.x * V.droite.w + V.haut.xyz * n.y * V.haut.w;
}
/** Part de brume devant un point à cette distance. */
fn brume(dist: f32) -> f32 { return 1.0 - exp(-max(dist - V.air.x, 0.0) / V.air.y); }
fn hache(n: u32) -> f32 { var h = n * 747796405u + 2891336453u; h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u; return f32((h >> 22u) ^ h) / 4294967295.0; }
`;

/** Ce que la page règle, tel que les shaders le lisent. */
export interface Etat { intensite: number; nuages: number; mouille: number; belle: boolean; vue: number; analyse: number; officiel: boolean }

export class Moteur {
  readonly device: GPUDevice;
  readonly format: GPUTextureFormat;
  readonly canvas: HTMLCanvasElement;
  readonly disposition: GPUBindGroupLayout;
  /** Pixels d'ici par pixel de la carte (1 : aussi fin qu'elle). */
  finesse = 1;
  grille: Grille | null = null;
  etat: Etat = { intensite: 0, nuages: 0, mouille: 0, belle: true, vue: 0, analyse: 0, officiel: false };
  /** Avant les passes, sur le même encodeur : le solveur. */
  avantImage?: (enc: GPUCommandEncoder, dt: number) => void;
  /** Appelé à chaque image, avant d'écrire les uniformes. */
  surImage?: (dt: number) => void;
  private ctx: GPUCanvasContext;
  private passes = new Map<string, Passe>();
  private uniforme: GPUBuffer;
  private u = new Float32Array(OCTETS_VUE / 4);
  groupe: GPUBindGroup | null = null;
  private source: GPUTexture | null = null;
  private avant = performance.now();
  private dessine = 0;
  private images = 0;
  private raf = 0;
  private relais = new MessageChannel();
  private fini = false;

  constructor(readonly map: DouarMap) {
    this.device = map.renderer.device;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.canvas = document.createElement('canvas');
    Object.assign(this.canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' });
    map.canvas.after(this.canvas);
    this.ctx = this.canvas.getContext('webgpu')!;
    this.ctx.configure({ device: this.device, format: this.format, alphaMode: 'premultiplied' });
    const tous = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE;
    this.disposition = this.device.createBindGroupLayout({
      label: 'vue',
      entries: [{ binding: 0, visibility: tous, buffer: { type: 'uniform' } }, { binding: 1, visibility: tous, texture: { sampleType: 'uint' } }],
    });
    this.uniforme = this.device.createBuffer({ label: 'vue', size: OCTETS_VUE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    // Même image que la carte : dessiné dans son événement, donc avec sa caméra et sa profondeur.
    map.on('render', this.image);
    // La carte ne redessine pas quand rien n'y bouge : l'eau et la pluie, elles, continuent. On attend que toutes
    // les images demandées soient passées, sinon le calcul avancerait deux fois quand la caméra bouge.
    let debut = 0;
    this.relais.port1.onmessage = () => { if (!this.fini && this.dessine < debut) this.image(); };
    const boucle = () => {
      if (this.fini) return;
      this.raf = requestAnimationFrame(boucle);
      debut = performance.now();
      this.relais.port2.postMessage(0);
    };
    this.raf = requestAnimationFrame(boucle);
  }

  /** Ajoute une passe ; elles sont dessinées dans l'ordre d'ajout. */
  ajouter(nom: string, p: Passe) { this.passes.get(nom)?.detruire(); this.passes.set(nom, p); }
  retirer(nom: string) { this.passes.get(nom)?.detruire(); this.passes.delete(nom); }
  passe<T extends Passe>(nom: string) { return this.passes.get(nom) as T | undefined; }

  private image = () => {
    const src = this.map.renderer.main.dataTex;
    if (this.fini || !src || !this.map.canvas.width) return;
    const cw = this.map.canvas.width, ch = this.map.canvas.height, d = this.device, maintenant = performance.now();
    const w = Math.max(1, Math.round(cw * this.finesse)), h = Math.max(1, Math.round(ch * this.finesse));
    const dt = Math.min(0.1, (maintenant - this.avant) / 1000);
    this.avant = this.dessine = maintenant;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    if (this.source !== src) {
      this.source = src;
      this.groupe = d.createBindGroup({ layout: this.disposition, entries: [{ binding: 0, resource: { buffer: this.uniforme } }, { binding: 1, resource: src.createView() }] });
    }
    this.surImage?.(dt);
    this.ecrire(w, h, cw, dt, maintenant / 1000);
    const o = this.map.camera.pos, c: Cadre = { temps: maintenant / 1000, dt, largeur: w, hauteur: h, dpr: w / Math.max(1, this.map.canvas.clientWidth), oeil: [o[0], o[1], o[2]] };
    const enc = d.createCommandEncoder({ label: 'inondation' });
    this.avantImage?.(enc, dt);
    this.encoder(enc, this.ctx.getCurrentTexture().createView(), c, [...this.passes.values()].filter((p) => p.visible));
    d.queue.submit([enc.finish()]);
  };

  private encoder(enc: GPUCommandEncoder, cible: GPUTextureView, c: Cadre, vues: Passe[]) {
    for (const p of vues) p.preparer?.(c, enc);
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: cible, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    rp.setBindGroup(0, this.groupe!);
    for (const p of vues) p.dessiner?.(c, rp);
    rp.end();
  }

  private ecrire(w: number, h: number, cw: number, dt: number, temps: number) {
    const cam = this.map.camera, { fwd, right, up } = cam.basis(), u = this.u, o = cam.pos, g = this.grille, e = this.etat;
    const ty = Math.tan(cam.fovY / 2), mod = (v: number) => ((v % PERIODE) + PERIODE) % PERIODE;
    // Hauteur de la caméra sur le sol qu'elle regarde : d'elle dépend où la brume commence (vu de haut, l'air reste clair).
    const sol = g?.z0 ?? this.map.controls?.groundZ ?? 0, haut = Math.max(2, o[2] - sol);
    u.set(cam.viewProj(), 0);
    u.set([...right, ty * cam.aspect, ...up, ty, ...fwd, temps % 3600], 16);
    u.set(g ? [g.x0 - o[0], g.y0 - o[1], g.z0 - o[2], g.pas, g.n * g.pas, g.n, dt, 1] : [0, 0, 0, 1, 1, 1, dt, 0], 28);
    u.set([w, h, w / Math.max(1, this.map.canvas.clientWidth), (this.map.stats().scale || 1) * cw / w], 36);
    u.set([e.intensite, e.nuages, e.mouille, e.belle ? 1 : 0, e.vue, e.analyse, e.officiel ? 1 : 0, (((g?.z0 ?? 0) % 100) + 100) % 100], 40);
    const pluie = Math.min(1, e.intensite / 60);
    u.set([250 + 2.0 * haut, (5200 - 3600 * pluie) * (1 - 0.35 * e.nuages) + 2.5 * haut, haut, 2 * ty / h], 48);
    u.set([mod(o[0]), mod(o[1]), mod(o[2]), this.images++ % 1048576], 52);
    this.device.queue.writeBuffer(this.uniforme, 0, u);
  }

  /** Coût d'une passe (ms) : `fois` images d'affilée hors écran, avec puis sans elle. Pour les essais. */
  async mesurer(noms: string[], fois = 40): Promise<number> {
    const w = this.canvas.width, h = this.canvas.height, d = this.device, vues = noms.map((n) => this.passes.get(n)!).filter(Boolean);
    const t = d.createTexture({ size: [w, h], format: this.format, usage: GPUTextureUsage.RENDER_ATTACHMENT }), o = this.map.camera.pos;
    const c: Cadre = { temps: performance.now() / 1000, dt: 0.016, largeur: w, hauteur: h, dpr: 1, oeil: [o[0], o[1], o[2]] };
    await d.queue.onSubmittedWorkDone();
    const enc = d.createCommandEncoder();
    for (let i = 0; i < fois; i++) this.encoder(enc, t.createView(), c, vues);
    const t0 = performance.now();
    d.queue.submit([enc.finish()]);
    await d.queue.onSubmittedWorkDone();
    const ms = (performance.now() - t0) / fois;
    t.destroy();
    return ms;
  }

  detruire() {
    this.fini = true;
    cancelAnimationFrame(this.raf);
    this.relais.port1.close();
    this.map.off('render', this.image);
    for (const p of this.passes.values()) p.detruire();
    this.uniforme.destroy();
    this.canvas.remove();
  }
}
