// La passe plein écran : ciel, sol mouillé, eau, vues d'analyse, carte officielle, bord de zone (voir image-wgsl.ts).

import type { Cadre, Passe } from '../types';
import { Champs, type PipelinesChamps } from './champs';
import { IMAGE_WGSL } from './image-wgsl';
import { creerTrame } from './matiere';
import type { Moteur } from './moteur';
import { palettesGPU } from './palettes';

export class Image implements Passe {
  visible = true;
  readonly anime = true;
  champs: Champs | null = null;
  private trame: GPUTexture;
  private repete: GPUSampler;
  private paliers: GPUBuffer;
  private vide: GPUTexture;
  private vide32: GPUTexture;
  private officiel: GPUTexture | null = null;
  private fond: GPUBindGroup | null = null;
  private fondDe: GPUTexture | null = null;
  private eau: GPUBindGroup[] = [];
  private images = 0;

  private constructor(private m: Moteur, private pipeline: GPURenderPipeline, private a: GPUBindGroupLayout, private b: GPUBindGroupLayout, readonly pc: PipelinesChamps) {
    const d = m.device, T = GPUTextureUsage.TEXTURE_BINDING;
    this.trame = creerTrame(d);
    this.repete = d.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
    this.paliers = d.createBuffer({ size: 384, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(this.paliers, 0, palettesGPU());
    this.vide = d.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: T });
    this.vide32 = d.createTexture({ size: [1, 1], format: 'r32float', usage: T });
    this.relier();
  }

  static async creer(m: Moteur, pc: PipelinesChamps): Promise<Image> {
    const d = m.device, F = GPUShaderStage.FRAGMENT, t = (binding: number, sampleType: GPUTextureSampleType = 'float'): GPUBindGroupLayoutEntry => ({ binding, visibility: F, texture: { sampleType } });
    const a = d.createBindGroupLayout({ entries: [t(0), t(1), { binding: 2, visibility: F, sampler: {} }] });
    const b = d.createBindGroupLayout({ entries: [t(0, 'unfilterable-float'), t(1), t(2), t(3), t(4), { binding: 5, visibility: F, sampler: {} }, t(6), { binding: 7, visibility: F, buffer: { type: 'uniform' } }] });
    const module = d.createShaderModule({ label: 'image', code: IMAGE_WGSL });
    const p = await d.createRenderPipelineAsync({ label: 'image', layout: d.createPipelineLayout({ bindGroupLayouts: [m.disposition, a, b] }), vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format: m.format }] } });
    return new Image(m, p, a, b, pc);
  }

  /** Les deux jeux de textures (la mémoire alterne). */
  private relier() {
    const c = this.champs;
    this.eau = [0, 1].map((k) => this.m.device.createBindGroup({
      layout: this.b,
      entries: [
        { binding: 0, resource: (c?.surface ?? this.vide32).createView() }, { binding: 1, resource: (c?.champ ?? this.vide).createView() }, { binding: 2, resource: (c?.pente ?? this.vide).createView() },
        { binding: 3, resource: (c?.memoires[k] ?? this.vide).createView() }, { binding: 4, resource: (this.officiel ?? this.vide).createView() }, { binding: 5, resource: this.pc.lineaire },
        { binding: 6, resource: (c?.matiere ?? this.vide).createView() }, { binding: 7, resource: { buffer: this.paliers } },
      ],
    }));
  }

  brancher(c: Champs | null) { this.champs?.detruire(); this.champs = c; this.officiel?.destroy(); this.officiel = null; this.m.etat.officiel = false; this.relier(); }

  masque(o: Uint8Array | null) {
    const n = this.champs?.n ?? 0;
    this.officiel?.destroy(); this.officiel = null;
    if (o && o.length === n * n) {
      const oct = new Uint8Array(n * n); for (let i = 0; i < oct.length; i++) oct[i] = o[i] ? 255 : 0;
      this.officiel = this.m.device.createTexture({ label: 'officiel', size: [n, n], format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      this.m.device.queue.writeTexture({ texture: this.officiel }, oct, { bytesPerRow: n }, [n, n]);
    }
    this.m.etat.officiel = !!this.officiel;
    this.relier();
  }

  preparer(c: Cadre, enc: GPUCommandEncoder) {
    // En qualité fluide, une image sur deux : l'eau y perd peu, le solveur y gagne.
    if (this.champs && (this.m.etat.belle || this.images++ % 2 === 0)) this.champs.encoder(c, enc, this.m.groupe!);
  }

  dessiner(_c: Cadre, p: GPURenderPassEncoder) {
    const couleurs = this.m.map.renderer.main.colorTex;
    if (!couleurs) return;
    if (this.fondDe !== couleurs) {
      this.fondDe = couleurs;
      this.fond = this.m.device.createBindGroup({ layout: this.a, entries: [{ binding: 0, resource: couleurs.createView() }, { binding: 1, resource: this.trame.createView() }, { binding: 2, resource: this.repete }] });
    }
    p.setPipeline(this.pipeline); p.setBindGroup(1, this.fond!); p.setBindGroup(2, this.eau[this.champs?.tour ?? 0]); p.draw(3);
  }

  detruire() { this.champs?.detruire(); for (const t of [this.trame, this.vide, this.vide32, this.officiel]) t?.destroy(); this.paliers.destroy(); }
}
