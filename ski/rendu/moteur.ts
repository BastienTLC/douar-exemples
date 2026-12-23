// Le moteur greffé sur la carte (repris de `inondation/`) : un second canevas WebGPU, transparent, posé sur celui de
// Douar et servi par le MÊME GPUDevice. La carte écrit la distance et la nature de chaque pixel ; les passes d'ici les
// relisent : les pistes se posent sur la neige, une cabine passe derrière une crête.
//
// Pour une passe : groupe 0 posé par le moteur (`VUE_WGSL` en tête du code, `moteur.disposition` en premier), cible
// `moteur.format`, alpha PRÉMULTIPLIÉ, pas de tampon de profondeur (tester `visibilite`). Positions : voir types.ts.
//
// Batterie : hors mouvement de caméra, on ne dessine que si une passe se dit `anime`, à `cadence` images par seconde.

import type { DouarMap } from '@parcelx/douar';
import type { Aspect, Cadre, Passe, Station } from '../types';

const OCTETS = 288;
/** Période (m) de la caméra passée aux flocons. */
export const PERIODE = 256;
export const VUE_WGSL = /* wgsl */ `
struct Vue {
  vp: mat4x4f,        // position relative à la caméra -> clip (Z inversé, infini)
  droite: vec4f,      // axes de la caméra ; w = tan(demi-champ horizontal)
  haut: vec4f,        // w = tan(demi-champ vertical)
  avant: vec4f,       // w = secondes (modulo 3600)
  ancre: vec4f,       // position relative à la caméra = position locale à la station + ancre.xyz ; w = 1 si une station est là
  station: vec4f,     // largeur, hauteur du carré local (m), altitude basse, haute
  ecran: vec4f,       // largeur, hauteur (px d'ici), px par px CSS, px de la carte par px d'ici
  soleil: vec4f,      // direction VERS le soleil ; w = nuit (0 à 1)
  meteo: vec4f,       // neige qui tombe (0 à 1), vent est, vent nord (m/s), 1 = pentes affichées
  choix: vec4f,       // bits des couleurs, bits des usages, piste choisie, remontée choisie (-1 : aucune)
  camera: vec4f,      // caméra modulo ${PERIODE} m ; w = sobre (0 ou 1)
  divers: vec4f,      // hauteur de la caméra sur le sol visé (m), taille d'un px à 1 m, niveau de l'appareil (0 à 2), numéro d'image
};
@group(0) @binding(0) var<uniform> V: Vue;
@group(0) @binding(1) var scene: texture_2d<u32>;

fn texelCarte(px: vec2f) -> vec2i { return vec2i(clamp(px * V.ecran.w, vec2f(0.0), V.ecran.xy * V.ecran.w - 1.0)); }
/** Distance de la carte le long du regard (m) à un pixel ; 1e9 pour le ciel. */
fn profondeur(px: vec2f) -> f32 { let d = textureLoad(scene, texelCarte(px), 0).x; return select(bitcast<f32>(d), 1e9, d == 0u); }
/** 1 = visible, 0 = la carte est devant ; w : distance le long du regard (clip.w). Bord adouci. */
fn visibilite(px: vec2f, w: f32) -> f32 { return clamp((profondeur(px) - w) / (0.004 * w + 0.15) + 1.0, 0.0, 1.0); }
/** Rayon (1 m le long du regard) d'un pixel : point de la carte relatif à la caméra = rayon * profondeur. */
fn rayon(px: vec2f) -> vec3f { let n = vec2f(px.x / V.ecran.x * 2.0 - 1.0, 1.0 - px.y / V.ecran.y * 2.0); return V.avant.xyz + V.droite.xyz * n.x * V.droite.w + V.haut.xyz * n.y * V.haut.w; }
fn hache(n: u32) -> f32 { var h = n * 747796405u + 2891336453u; h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u; return f32((h >> 22u) ^ h) / 4294967295.0; }
`;

export class Moteur {
  readonly device: GPUDevice;
  readonly format: GPUTextureFormat;
  readonly canvas: HTMLCanvasElement;
  readonly disposition: GPUBindGroupLayout;
  /** Pixels d'ici par pixel de la carte (1 : aussi fin qu'elle). */
  finesse = 1;
  /** Images par seconde quand seule une passe animée bouge. */
  cadence = 30;
  station: Station | null = null;
  /** Avant d'écrire les uniformes : caméra qui suit, transitions. */
  surImage?: (dt: number) => void;
  /** Pour la mesure : images dessinées, temps CPU de la dernière (ms). */
  readonly mesure = { images: 0, cpu: 0 };
  private ctx: GPUCanvasContext;
  private passes = new Map<string, Passe>();
  private liste: Passe[] = [];
  private uniforme: GPUBuffer;
  private u = new Float32Array(OCTETS / 4);
  private c: Cadre = { temps: 0, dt: 0, largeur: 1, hauteur: 1, dpr: 1, oeil: [0, 0, 0] };
  private groupe: GPUBindGroup | null = null;
  private source: GPUTexture | null = null;
  private dernier = 0;
  private demande = false;
  private raf = 0;
  private fini = false;

  constructor(readonly map: DouarMap, readonly aspect: Aspect, readonly niveau: 0 | 1 | 2) {
    this.device = map.renderer.device;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.canvas = document.createElement('canvas');
    Object.assign(this.canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' });
    map.canvas.after(this.canvas);
    this.ctx = this.canvas.getContext('webgpu')!;
    this.ctx.configure({ device: this.device, format: this.format, alphaMode: 'premultiplied' });
    const tous = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE;
    this.disposition = this.device.createBindGroupLayout({ label: 'vue', entries: [{ binding: 0, visibility: tous, buffer: { type: 'uniform' } }, { binding: 1, visibility: tous, texture: { sampleType: 'uint' } }] });
    this.uniforme = this.device.createBuffer({ label: 'vue', size: OCTETS, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    // Même image que la carte : dessiné dans son événement, donc avec sa caméra et sa profondeur.
    map.on('render', this.image);
    const boucle = () => {
      if (this.fini) return;
      this.raf = requestAnimationFrame(boucle);
      if (document.hidden) return;
      const t = performance.now(), anime = this.liste.some((p) => p.visible && p.anime);
      if (this.demande || (anime && t - this.dernier > 1000 / this.cadence - 3)) this.image();
    };
    this.raf = requestAnimationFrame(boucle);
  }

  /** Ajoute une passe ; elles sont dessinées dans l'ordre d'ajout. */
  ajouter(nom: string, p: Passe) { this.passes.get(nom)?.detruire(); this.passes.set(nom, p); this.liste = [...this.passes.values()]; this.redessiner(); }
  /** Ajoute une passe sous toutes les autres. */
  ajouterDessous(nom: string, p: Passe) { this.passes.get(nom)?.detruire(); this.passes.delete(nom); this.passes = new Map([[nom, p], ...this.passes]); this.liste = [...this.passes.values()]; this.redessiner(); }
  retirer(nom: string) { this.passes.get(nom)?.detruire(); this.passes.delete(nom); this.liste = [...this.passes.values()]; this.redessiner(); }
  passe<T extends Passe>(nom: string) { return this.passes.get(nom) as T | undefined; }
  /** Quelque chose a changé (aspect, choix) : une image de plus, sans redessiner la carte. */
  redessiner() { this.demande = true; }

  private image = () => {
    const src = this.map.renderer.main.dataTex;
    if (this.fini || !src || !this.map.canvas.width) return;
    const t0 = performance.now(), cw = this.map.canvas.width, ch = this.map.canvas.height, d = this.device, c = this.c;
    const w = Math.max(1, Math.round(cw * this.finesse)), h = Math.max(1, Math.round(ch * this.finesse));
    c.dt = Math.min(0.1, (t0 - this.dernier) / 1000); this.dernier = t0; this.demande = false;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    if (this.source !== src) { this.source = src; this.groupe = d.createBindGroup({ layout: this.disposition, entries: [{ binding: 0, resource: { buffer: this.uniforme } }, { binding: 1, resource: src.createView() }] }); }
    this.surImage?.(c.dt);
    const o = this.map.camera.pos;
    c.temps = (t0 / 1000) % 3600; c.largeur = w; c.hauteur = h; c.dpr = w / Math.max(1, this.map.canvas.clientWidth); c.oeil[0] = o[0]; c.oeil[1] = o[1]; c.oeil[2] = o[2];
    this.ecrire(c, cw);
    const enc = d.createCommandEncoder({ label: 'ski' });
    for (const p of this.liste) if (p.visible) p.preparer?.(c, enc);
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: this.ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    rp.setBindGroup(0, this.groupe!);
    for (const p of this.liste) if (p.visible) p.dessiner?.(c, rp);
    rp.end();
    d.queue.submit([enc.finish()]);
    this.mesure.images++; this.mesure.cpu = performance.now() - t0;
  };

  private ecrire(c: Cadre, cw: number) {
    const cam = this.map.camera, { fwd, right, up } = cam.basis(), u = this.u, o = cam.pos, s = this.station, a = this.aspect;
    const ty = Math.tan(cam.fovY / 2), sol = (this.map as unknown as { controls?: { groundZ?: number } }).controls?.groundZ ?? s?.alt[0] ?? 0;
    const az = (a.soleil[0] * Math.PI) / 180, el = (a.soleil[1] * Math.PI) / 180, mod = (v: number) => ((v % PERIODE) + PERIODE) % PERIODE;
    const v = (i: number, x: number, y: number, z: number, w: number) => { u[i] = x; u[i + 1] = y; u[i + 2] = z; u[i + 3] = w; };
    u.set(cam.viewProj(), 0);
    v(16, right[0], right[1], right[2], ty * cam.aspect); v(20, up[0], up[1], up[2], ty); v(24, fwd[0], fwd[1], fwd[2], c.temps);
    if (s) { v(28, s.x0 - o[0], s.y0 - o[1], -o[2], 1); v(32, s.largeur, s.hauteur, s.alt[0], s.alt[1]); } else { v(28, 0, 0, 0, 0); v(32, 1, 1, 0, 1); }
    v(36, c.largeur, c.hauteur, c.dpr, ((this.map.stats().scale || 1) * cw) / c.largeur);
    v(40, Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el), a.nuit);
    v(44, a.neige, a.vent[0], a.vent[1], a.pentes ? 1 : 0);
    v(48, a.couleurs, a.usages, a.piste, a.remontee);
    v(52, mod(o[0]), mod(o[1]), mod(o[2]), a.sobre ? 1 : 0);
    v(56, Math.max(2, o[2] - sol), (2 * ty) / c.hauteur, this.niveau, this.mesure.images % 1048576);
    this.device.queue.writeBuffer(this.uniforme, 0, u);
  }

  detruire() {
    this.fini = true; cancelAnimationFrame(this.raf); this.map.off('render', this.image);
    for (const p of this.liste) p.detruire();
    this.uniforme.destroy(); this.canvas.remove();
  }
}
