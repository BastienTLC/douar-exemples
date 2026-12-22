// Le LiDAR embarqué, calculé sur le GPU : chaque image, des milliers de rayons partent du drone selon les
// canaux, le champ, la cadence et la portée de sa fiche, traversent le volume des distances (voir volume.ts),
// et s'arrêtent sur un mur, un toit, un arbre… ou sur un obstacle que la carte ignore. Rien n'est décoratif :
// ce qui s'allume est ce que le capteur touche, et c'est ce que lit le pilote automatique.
//
// La seule liberté est le temps : la lumière va un million de fois trop vite pour l'œil. Un impact s'allume
// donc quand une impulsion RALENTIE (`celerite`, en m/s) l'atteint. Avec le balayage qui tourne, le front
// dessine de lui-même une spirale qui s'ouvre sur la ville. Le retour au pilote, lui, n'attend pas.
//
// Le nuage n'est pas une file mais une table de petits cubes (16 à 60 cm selon la distance) : repasser au même
// endroit ravive le point au lieu d'en ajouter un. Deux millions de cases, la plus ancienne cède la place.

import type { Cadre, FicheDrone, ObstacleSurprise, Passe, RetourLidar, V3 } from '../types';
import { FabriqueRelief, type Relief } from './lidar-relief';
import { BITS, CAPSULES, CASES, DESSINER, FLOTTANTS_U, INCONNUS, MOTS_RETOUR, SECTEURS, TRACER, TRAITS, TRIER, VISIBLES } from './lidar-wgsl';
import { ECHANTILLONS, type Moteur } from './moteur';
import { volumeWGSL, type Volume } from './volume';

const RAYONS_MAX = 65536, PAR_IMAGE = 85, RELECTURES = 4;
const COULEURS = { distance: 0, nature: 1, hauteur: 2, nouveau: 3 } as const;
const rad = (d: number) => (d * Math.PI) / 180;

export interface PoseLidar { p: V3; axes: [V3, V3, V3]; fiche: NonNullable<FicheDrone['lidar']> }
export interface OptionsLidar { nuage: boolean; rayons: boolean; persistance: number; couleur: keyof typeof COULEURS }

interface Pipelines { tirer: GPUComputePipeline; compter: GPUComputePipeline; trier: GPUComputePipeline; points: GPURenderPipeline; traits: GPURenderPipeline }

export class PasseLidar implements Passe {
  visible = true;
  surRetour: ((r: RetourLidar) => void) | null = null;
  options: OptionsLidar = { nuage: true, rayons: true, persistance: 12, couleur: 'distance' };
  readonly bilan = { points: 0, rayonsParSeconde: 0, /** Points gardés dans le nuage. */ conserves: 0 };
  /** Tours par seconde, bruit de mesure (m, écart type), et vitesse à laquelle on MONTRE la lumière (m/s). */
  rotation = 10; bruit = 0.025; celerite = 230;

  private pose: PoseLidar | null = null;
  private derniere: PoseLidar | null = null;
  private capsules: number[] = [];
  private pl: Pipelines | null = null;
  private fabrique: FabriqueRelief;
  private relief: Relief | null = null;
  private mondeVu: unknown = null;
  private u = new Float32Array(FLOTTANTS_U);
  private uniforme: GPUBuffer; private dims: GPUBuffer; private nuage: GPUBuffer; private liste: GPUBuffer; private retour: GPUBuffer; private vierge: GPUBuffer;
  private traits: GPUBuffer; private ordres: GPUBuffer; private appel: GPUBuffer; private visibles: GPUBuffer;
  private dispo: { scene: GPUBindGroupLayout; tirer: GPUBindGroupLayout; trier: GPUBindGroupLayout; dessiner: GPUBindGroupLayout };
  private gTirer: GPUBindGroup | null = null; private gTrier: GPUBindGroup; private gDessiner: GPUBindGroup;
  private scene: GPUTexture | null = null; private gScene: GPUBindGroup | null = null;
  private relectures: { b: GPUBuffer; libre: boolean }[];
  private origine = performance.now() / 1000 - 1;
  private tour = 0; private canal = 0; private reste = 0; private graine = 0; private trait = 0;
  private dernierTir = -1e9; private derniereLecture = 0; private aVider = true; private fini = false;
  private secteurs = new Float32Array(SECTEURS).fill(Infinity); private vus = new Float64Array(SECTEURS).fill(-1e9);
  private signales = new Map<number, number>();
  private epoque = 0;

  constructor(private moteur: Moteur, private volume: Volume) {
    const d = moteur.device, S = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    const tampon = (label: string, size: number, usage: number) => d.createBuffer({ label: `lidar ${label}`, size, usage });
    this.uniforme = tampon('réglages', FLOTTANTS_U * 4, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    this.dims = tampon('dimensions', 32, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    this.nuage = tampon('nuage', CASES * 16, S);
    this.liste = tampon('liste', (CASES + 1) * 4, S);
    this.visibles = tampon('visibles', VISIBLES * 16, S);
    this.retour = tampon('retour', MOTS_RETOUR * 4, S);
    this.traits = tampon('traits', TRAITS * 32, S);
    this.ordres = tampon('ordres', 32, S | GPUBufferUsage.INDIRECT);
    this.appel = tampon('appel', 16, GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST);
    this.vierge = tampon('vierge', MOTS_RETOUR * 4, S);
    const v = new Uint32Array(MOTS_RETOUR);
    v.fill(0xffffffff, 4, 4 + SECTEURS);
    d.queue.writeBuffer(this.vierge, 0, v); d.queue.writeBuffer(this.retour, 0, v);
    this.relectures = Array.from({ length: RELECTURES }, (_, i) => ({ b: tampon(`relecture ${i}`, MOTS_RETOUR * 4, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST), libre: true }));

    const C = GPUShaderStage.COMPUTE, VF = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    const dispo = (label: string, visibility: number, types: GPUBufferBindingType[]) => d.createBindGroupLayout({ label, entries: types.map((type, binding) => ({ binding, visibility, buffer: { type } })) });
    this.dispo = {
      scene: d.createBindGroupLayout({ label: 'lidar scène', entries: [{ binding: 0, visibility: C, texture: { sampleType: 'uint' } }] }),
      tirer: dispo('lidar tirer', C, ['uniform', 'storage', 'storage', 'storage', 'storage', 'read-only-storage', 'read-only-storage', 'read-only-storage']),
      trier: dispo('lidar trier', C, ['uniform', 'read-only-storage', 'read-only-storage', 'storage', 'storage', 'storage', 'uniform']),
      dessiner: dispo('lidar dessiner', VF, ['uniform', 'read-only-storage', 'read-only-storage', 'uniform']),
    };
    this.gTrier = this.groupe(this.dispo.trier, [this.uniforme, this.nuage, this.liste, this.ordres, this.visibles, this.retour, this.dims]);
    this.gDessiner = this.groupe(this.dispo.dessiner, [this.uniforme, this.visibles, this.traits, this.dims]);
    this.fabrique = new FabriqueRelief(volume, volumeWGSL(1));
    void this.preparerPipelines();
  }

  private groupe(layout: GPUBindGroupLayout, b: GPUBuffer[]) {
    return this.moteur.device.createBindGroup({ layout, entries: b.map((buffer, binding) => ({ binding, resource: { buffer } })) });
  }

  private async preparerPipelines() {
    const d = this.moteur.device, module = (label: string, code: string) => d.createShaderModule({ label, code });
    const mt = module('lidar tirer', TRACER), mr = module('lidar trier', TRIER), md = module('lidar dessiner', DESSINER);
    const layout = (...g: GPUBindGroupLayout[]) => d.createPipelineLayout({ bindGroupLayouts: g });
    const lt = layout(this.dispo.tirer, this.volume.disposition), lr = layout(this.dispo.trier, this.dispo.scene), ld = layout(this.moteur.disposition, this.dispo.dessiner);
    const over: GPUBlendState = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };
    const rendu = (vs: string, fs: string) => d.createRenderPipelineAsync({
      label: vs, layout: ld, vertex: { module: md, entryPoint: vs }, fragment: { module: md, entryPoint: fs, targets: [{ format: this.moteur.format, blend: over }] },
      primitive: { topology: 'triangle-list' }, multisample: { count: ECHANTILLONS }, depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'greater' },
    });
    const calcul = (m: GPUShaderModule, entryPoint: string, l: GPUPipelineLayout) => d.createComputePipelineAsync({ label: entryPoint, layout: l, compute: { module: m, entryPoint } });
    const [tirer, compter, trier, points, traits] = await Promise.all([calcul(mt, 'tirer', lt), calcul(mr, 'compter', lr), calcul(mr, 'trier', lr), rendu('vsPoint', 'fsPoint'), rendu('vsTrait', 'fsTrait')]);
    if (!this.fini) this.pl = { tirer, compter, trier, points, traits };
  }

  /** Vrai quand les pipelines et le relief fin (murs, points) sont prêts. */
  get pret() { return !!this.pl && !!this.relief; }
  get anime() { return this.pose !== null || this.temps() - this.dernierTir < Math.min(6, this.options.persistance + 1); }

  poser(e: PoseLidar | null) { this.pose = e; if (!e) this.derniere = null; }

  surprises(o: ObstacleSurprise[]) {
    this.capsules = o.flatMap((x) => x.capsules).slice(0, CAPSULES).flatMap((c) => [...c.a, c.r, ...c.b, 0]);
  }

  vider() {
    this.aVider = true; this.epoque++;
    this.bilan.points = this.bilan.conserves = 0;
    this.signales.clear();
  }

  private temps() { return performance.now() / 1000 - this.origine; }

  /** Un monde neuf : murs et points rangés pour les rayons, sans bloquer la page. */
  private suivreMonde() {
    const m = this.volume.monde;
    if (m === this.mondeVu) return;
    this.mondeVu = m;
    this.libererRelief();
    this.vider();
    if (!m) return;
    const g = m.grille;
    this.moteur.device.queue.writeBuffer(this.dims, 0, new Float32Array([g.nx * g.pas, g.ny * g.pas, g.nz * g.pasZ, g.pas, g.nx, g.ny, g.nz, g.pasZ]));
    void this.fabrique.faire(m).then((r) => {
      if (!r) return;
      if (this.fini || this.mondeVu !== m) { r.murs.destroy(); r.colonnes.destroy(); r.table.destroy(); return; }
      this.relief = r;
      this.gTirer = this.groupe(this.dispo.tirer, [this.uniforme, this.nuage, this.liste, this.retour, this.traits, r.murs, r.colonnes, r.table]);
    });
  }
  private libererRelief() { this.relief?.murs.destroy(); this.relief?.colonnes.destroy(); this.relief?.table.destroy(); this.relief = null; this.gTirer = null; }

  preparer(c: Cadre, enc: GPUCommandEncoder) {
    this.suivreMonde();
    const d = this.moteur.device, g = this.volume.monde?.grille, u = this.u, t = this.temps(), o = this.options;
    if (this.aVider) {
      this.aVider = false;
      enc.clearBuffer(this.nuage); enc.clearBuffer(this.liste, 0, 4); enc.clearBuffer(this.traits); enc.clearBuffer(this.ordres);
      enc.copyBufferToBuffer(this.vierge, 0, this.retour, 0, MOTS_RETOUR * 4);
    }
    if (!g || !this.pl) return;
    const L = (p: V3): V3 => [p[0] - g.x0, p[1] - g.y0, p[2] - g.z0];
    const e = this.pose;
    let n = 0;
    if (e && this.gTirer) {
      const f = e.fiche, voulu = Math.min(RAYONS_MAX, f.pointsParSeconde * c.dt + this.reste);
      n = Math.floor(voulu); this.reste = voulu - n;
      // Un saut (retour au départ, changement de lieu) n'est pas un mouvement.
      let av = this.derniere;
      if (!av || Math.hypot(av.p[0] - e.p[0], av.p[1] - e.p[1], av.p[2] - e.p[2]) > 12) av = e;
      const tours = this.rotation * c.dt, un = Math.max(1, Math.ceil(n / PAR_IMAGE));
      u.set([...L(av.p), n, ...L(e.p), t], 0);
      u.set([...av.axes[0], this.tour, ...av.axes[1], tours, ...av.axes[2], Math.max(1, f.canaux)], 8);
      u.set([...e.axes[0], this.canal, ...e.axes[1], rad(f.champH), ...e.axes[2], rad(f.champV[0])], 20);
      u.set([rad(f.champV[1]), f.portee, this.bruit, this.celerite], 32);
      u.set([this.trait, un, 0, 0], 40);
      this.tour = (this.tour + tours) % 4096;
      this.canal = (this.canal + n) % Math.max(1, f.canaux);
      this.trait = (this.trait + Math.floor(n / un) + 1) % TRAITS;
      this.graine = (this.graine + 1) % 65536;
      this.derniere = e;
      this.dernierTir = t;
      this.bilan.rayonsParSeconde = f.pointsParSeconde;
    } else { u[3] = 0; u[7] = t; this.bilan.rayonsParSeconde = 0; }
    const caps = Math.min(CAPSULES, this.capsules.length / 8), cam = this.moteur.map.camera;
    u.set([o.persistance === Infinity ? 1e9 : Math.max(0.1, o.persistance), COULEURS[o.couleur], this.graine, caps], 36);
    u[44] = c.dt; u[45] = this.moteur.map.stats().scale || 1;
    u.set(cam.viewProj(), 48);
    u.set([g.x0 - c.oeil[0], g.y0 - c.oeil[1], g.z0 - c.oeil[2], c.hauteur / (2 * Math.tan(cam.fovY / 2)), c.largeur, c.hauteur, c.dpr, this.moteur.nuit ? 1 : 0], 64);
    for (let i = 0; i < caps * 8; i += 4) {
      const p = L([this.capsules[i], this.capsules[i + 1], this.capsules[i + 2]]);
      u.set([p[0], p[1], p[2], this.capsules[i + 3]], 72 + i);
    }
    d.queue.writeBuffer(this.uniforme, 0, u);

    let p = enc.beginComputePass({ label: 'lidar' });
    if (n > 0 && this.gTirer && this.volume.groupe) {
      p.setPipeline(this.pl.tirer); p.setBindGroup(0, this.gTirer); p.setBindGroup(1, this.volume.groupe);
      p.dispatchWorkgroups(Math.ceil(n / 64));
    }
    const src = this.moteur.map.renderer.main.dataTex;
    if (src && src !== this.scene) { this.scene = src; this.gScene = d.createBindGroup({ layout: this.dispo.scene, entries: [{ binding: 0, resource: src.createView() }] }); }
    if (o.nuage && this.gScene) {
      p.setBindGroup(0, this.gTrier); p.setBindGroup(1, this.gScene);
      p.setPipeline(this.pl.compter); p.dispatchWorkgroups(1);
      p.end();
      // Un tampon écrit par une passe ne peut pas la commander : l'ordre du tri est recopié à part.
      enc.copyBufferToBuffer(this.ordres, 0, this.appel, 0, 16);
      p = enc.beginComputePass({ label: 'lidar tri' });
      p.setBindGroup(0, this.gTrier); p.setBindGroup(1, this.gScene);
      p.setPipeline(this.pl.trier); p.dispatchWorkgroupsIndirect(this.appel, 0);
    }
    p.end();
    if (n > 0) this.relire(enc, g);
  }

  /** Copie le retour dans un tampon libre, tous les 45 ms ; s'il n'y en a pas, ce sera la prochaine fois. */
  private relire(enc: GPUCommandEncoder, g: { x0: number; y0: number; z0: number; nx: number; ny: number; pas: number; pasZ: number }) {
    const m = performance.now();
    if (m - this.derniereLecture < 45) return;
    const r = this.relectures.find((x) => x.libre);
    if (!r) return;
    this.derniereLecture = m; r.libre = false;
    enc.copyBufferToBuffer(this.retour, 0, r.b, 0, MOTS_RETOUR * 4);
    enc.copyBufferToBuffer(this.vierge, 0, this.retour, 0, MOTS_RETOUR * 4);
    const epoque = this.epoque;
    // Le moteur soumet l'encodeur juste après, dans la même tâche : on ne demande la lecture qu'ensuite.
    queueMicrotask(() => r.b.mapAsync(GPUMapMode.READ).then(() => {
      const v = new Uint32Array(r.b.getMappedRange().slice(0));
      r.b.unmap(); r.libre = true;
      if (epoque === this.epoque) this.lire(v, g);
    }, () => { r.libre = true; }));
  }

  private lire(v: Uint32Array, g: { x0: number; y0: number; z0: number; nx: number; ny: number; pas: number; pasZ: number }) {
    const t = performance.now(), f = new Float32Array(v.buffer);
    this.bilan.points += v[0]; if (this.options.nuage) this.bilan.conserves = v[3];
    for (let s = 0; s < SECTEURS; s++) {
      // Un secteur garde sa mesure jusqu'au prochain passage du faisceau, une seconde au plus.
      if (v[4 + SECTEURS + s]) { this.secteurs[s] = v[4 + s] === 0xffffffff ? Infinity : v[4 + s] / 1000; this.vus[s] = t; }
      else if (t - this.vus[s] > 1000) this.secteurs[s] = Infinity;
    }
    const inconnus: V3[] = [], o = 4 + 2 * SECTEURS + BITS;
    for (let i = 0; i < Math.min(INCONNUS, v[1]); i++) {
      const x = f[o + 3 * i], y = f[o + 3 * i + 1], z = f[o + 3 * i + 2];
      const cle = (Math.floor(z / g.pasZ) * g.ny + Math.floor(y / g.pas)) * g.nx + Math.floor(x / g.pas);
      // Le même voxel n'est redit qu'une seconde plus tard, si personne n'a corrigé la carte entre-temps.
      if (t - (this.signales.get(cle) ?? -1e9) < 1000) continue;
      this.signales.set(cle, t);
      inconnus.push([x + g.x0, y + g.y0, z + g.z0]);
    }
    this.surRetour?.({ secteurs: this.secteurs.slice(), inconnus });
  }

  dessiner(_: Cadre, p: GPURenderPassEncoder) {
    if (!this.pl || !this.volume.monde) return;
    p.setBindGroup(1, this.gDessiner);
    if (this.options.nuage) { p.setPipeline(this.pl.points); p.drawIndirect(this.ordres, 16); }
    if (this.options.rayons && this.temps() - this.dernierTir < 2) { p.setPipeline(this.pl.traits); p.draw(6, TRAITS); }
  }

  detruire() {
    this.fini = true;
    this.libererRelief();
    for (const b of [this.uniforme, this.dims, this.nuage, this.liste, this.retour, this.vierge, this.traits, this.ordres, this.appel, this.visibles, ...this.relectures.map((r) => r.b)]) b.destroy();
  }
}
