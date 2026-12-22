// La grille des distances sur le GPU : une texture 3D d'un octet par voxel, lue avec le filtrage du matériel,
// et deux textures par colonne (altitudes du sol et du dessus, nature). Tout est LOCAL à la grille, en mètres.
//
// Deux volumes : `texture` est ce que la carte SAIT (corrigé par `recopier` quand le drone découvre un
// obstacle) ; `verite` est le terrain tel qu'il a été chargé, que le LiDAR embarqué parcourt. Sans cette
// séparation, les rayons s'arrêteraient sur les voxels découverts au lieu du vrai câble. C'est la même
// texture tant que rien n'est découvert.

import type { Boite, Grille, Monde } from '../types';

/**
 * Le code WGSL pour lire le volume, sur le groupe de liaison `g` (celui de `Volume.disposition`).
 * `distanceEn(p)` : mètres jusqu'à l'obstacle connu le plus proche, 0 sous la grille, 63,75 au-dessus.
 */
export const volumeWGSL = (g: number) => /* wgsl */ `
struct GrilleGPU { dims: vec4f, n: vec4f };   // taille (m), pas | nombre de voxels, pas vertical
@group(${g}) @binding(0) var<uniform> G: GrilleGPU;
@group(${g}) @binding(1) var volConnu: texture_3d<f32>;
@group(${g}) @binding(2) var volVerite: texture_3d<f32>;
@group(${g}) @binding(3) var volFiltre: sampler;
@group(${g}) @binding(4) var volColonnes: texture_2d<f32>;   // sol, dessus (m, locaux)
@group(${g}) @binding(5) var volNature: texture_2d<u32>;

fn distanceEn(p: vec3f) -> f32 {
  let d = textureSampleLevel(volConnu, volFiltre, p / G.dims.xyz, 0.0).x * 63.75;
  return select(select(d, 63.75, p.z > G.dims.z), 0.0, p.z < 0.0);
}
fn distanceVraie(p: vec3f) -> f32 {
  let d = textureSampleLevel(volVerite, volFiltre, p / G.dims.xyz, 0.0).x * 63.75;
  return select(select(d, 63.75, p.z > G.dims.z), 0.0, p.z < 0.0);
}
fn dansGrille(p: vec3f) -> bool { return all(p.xy >= vec2f(0.0)) && all(p.xy <= G.dims.xy); }
fn colonneDe(p: vec2f) -> vec2i { return clamp(vec2i(floor(p / G.dims.w)), vec2i(0), vec2i(G.n.xy) - 1); }
/** Altitude locale du sol nu, interpolée. */
fn solEn(p: vec2f) -> f32 {
  let u = clamp(p / G.dims.w - 0.5, vec2f(0.0), G.n.xy - 1.001);
  let i = vec2i(u); let f = fract(u); let m = vec2i(G.n.xy) - 1;
  let a = textureLoad(volColonnes, i, 0).x; let b = textureLoad(volColonnes, min(i + vec2i(1, 0), m), 0).x;
  let c = textureLoad(volColonnes, min(i + vec2i(0, 1), m), 0).x; let d = textureLoad(volColonnes, min(i + vec2i(1, 1), m), 0).x;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
fn dessusEn(p: vec2f) -> f32 { return textureLoad(volColonnes, colonneDe(p), 0).y; }
fn natureEn(p: vec2f) -> u32 { return textureLoad(volNature, colonneDe(p), 0).x; }
/** Vers où la distance grandit le plus vite (unitaire). */
fn pente(p: vec3f) -> vec3f {
  let e = vec3f(G.dims.w * 0.5, 0.0, G.n.w * 0.5);
  let g = vec3f(distanceEn(p + e.xyy) - distanceEn(p - e.xyy), distanceEn(p + e.yxy) - distanceEn(p - e.yxy), distanceEn(p + e.yyz) - distanceEn(p - e.yyz));
  return g / max(length(g), 1e-4);
}
`;

export class Volume {
  readonly disposition: GPUBindGroupLayout;
  /** Refait à chaque chargement et à la première découverte : le relire à chaque image. */
  groupe: GPUBindGroup | null = null;
  monde: Monde | null = null;
  /** Change quand `groupe` ou le contenu changent. */
  version = 0;
  private connu: GPUTexture | null = null;
  private vrai: GPUTexture | null = null;
  private colonnes: GPUTexture | null = null;
  private nature: GPUTexture | null = null;
  private uniforme: GPUBuffer;
  private filtre: GPUSampler;

  constructor(readonly device: GPUDevice) {
    const v = GPUShaderStage.COMPUTE | GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX;
    this.disposition = device.createBindGroupLayout({
      label: 'volume',
      entries: [
        { binding: 0, visibility: v, buffer: { type: 'uniform' } },
        { binding: 1, visibility: v, texture: { viewDimension: '3d' } },
        { binding: 2, visibility: v, texture: { viewDimension: '3d' } },
        { binding: 3, visibility: v, sampler: {} },
        { binding: 4, visibility: v, texture: { sampleType: 'unfilterable-float' } },
        { binding: 5, visibility: v, texture: { sampleType: 'uint' } },
      ],
    });
    this.uniforme = device.createBuffer({ label: 'volume', size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.filtre = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  }

  /** Les distances connues (r8unorm : 1 = 63,75 m). */
  get texture() { return this.connu; }
  /** Les distances du chargement, sans les découvertes. */
  get verite() { return this.vrai; }

  charger(m: Monde) {
    this.liberer();
    const g = m.grille, d = this.device, n = g.nx * g.ny;
    this.monde = m;
    this.vrai = this.connu = this.volume(g, 'distances');
    // writeTexture ne demande pas de lignes alignées sur 256 octets (seul copyBufferToTexture l'exige).
    d.queue.writeTexture({ texture: this.vrai }, g.dist as Uint8Array<ArrayBuffer>, { bytesPerRow: g.nx, rowsPerImage: g.ny }, [g.nx, g.ny, g.nz]);
    const c = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { c[2 * i] = m.sol[i] - g.z0; c[2 * i + 1] = m.dessus[i] - g.z0; }
    const plate = (format: GPUTextureFormat) => d.createTexture({ label: 'colonnes', size: [g.nx, g.ny], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.colonnes = plate('rg32float');
    d.queue.writeTexture({ texture: this.colonnes }, c, { bytesPerRow: g.nx * 8 }, [g.nx, g.ny]);
    this.nature = plate('r8uint');
    d.queue.writeTexture({ texture: this.nature }, m.nature as Uint8Array<ArrayBuffer>, { bytesPerRow: g.nx }, [g.nx, g.ny]);
    d.queue.writeBuffer(this.uniforme, 0, new Float32Array([g.nx * g.pas, g.ny * g.pas, g.nz * g.pasZ, g.pas, g.nx, g.ny, g.nz, g.pasZ]));
    this.lier();
  }

  /** Recopie une boîte de voxels de la grille corrigée (après `decouvrir`). */
  recopier(g: Grille, b: Boite) {
    if (!this.vrai || !this.connu) return;
    const d = this.device;
    if (this.connu === this.vrai) {
      this.connu = this.volume(g, 'distances connues');
      const enc = d.createCommandEncoder();
      enc.copyTextureToTexture({ texture: this.vrai }, { texture: this.connu }, [g.nx, g.ny, g.nz]);
      d.queue.submit([enc.finish()]);
      this.lier();
    }
    const [i0, j0, k0, i1, j1, k1] = b, l = i1 - i0, h = j1 - j0, p = k1 - k0;
    if (l <= 0 || h <= 0 || p <= 0) return;
    const o = new Uint8Array(l * h * p);
    for (let k = 0; k < p; k++) for (let j = 0; j < h; j++) {
      const s = ((k0 + k) * g.ny + j0 + j) * g.nx + i0;
      o.set(g.dist.subarray(s, s + l), (k * h + j) * l);
    }
    d.queue.writeTexture({ texture: this.connu, origin: [i0, j0, k0] }, o, { bytesPerRow: l, rowsPerImage: h }, [l, h, p]);
    this.version++;
  }

  private volume(g: Grille, label: string) {
    return this.device.createTexture({
      label, dimension: '3d', format: 'r8unorm', size: [g.nx, g.ny, g.nz],
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
    });
  }

  private lier() {
    this.version++;
    this.groupe = this.device.createBindGroup({
      label: 'volume', layout: this.disposition,
      entries: [
        { binding: 0, resource: { buffer: this.uniforme } },
        { binding: 1, resource: this.connu!.createView() },
        { binding: 2, resource: this.vrai!.createView() },
        { binding: 3, resource: this.filtre },
        { binding: 4, resource: this.colonnes!.createView() },
        { binding: 5, resource: this.nature!.createView() },
      ],
    });
  }

  private liberer() {
    if (this.connu !== this.vrai) this.connu?.destroy();
    this.vrai?.destroy(); this.colonnes?.destroy(); this.nature?.destroy();
    this.connu = this.vrai = this.colonnes = this.nature = null;
    this.groupe = null; this.monde = null;
  }

  detruire() { this.liberer(); this.uniforme.destroy(); }
}
