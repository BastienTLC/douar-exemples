// Du calcul à l'image : les textures du solveur sont justes mais dures (cases mouillées ou non, pas de filtrage).
// Ici, à chaque image, elles deviennent quatre textures lisses que tous les shaders d'affichage lisent :
//   surface  r32float     altitude de l'eau - z0 (m), prolongée dans les cases sèches et dans les murs ;
//   champ    rgba16float  profondeur SIGNÉE (m), vitesse est et nord (m/s), lit ordinaire. Dans une case sèche la
//                         profondeur est négative (le niveau du voisin est sous le sol) : le rivage est l'endroit
//                         où elle s'annule, bien plus fin qu'une case, et sans dents ;
//   pente    rgba16float  pente de l'eau (est, nord), remplissage du sol (0 à 1), imperméable (0 ou 1) ;
//   memoire  rgba16float  ce qui dérive avec le courant : écume, limon ; puis hauteur d'ouvrage posé (m).
// Et, une fois pour toutes, `matiere` rgba8unorm : la couleur du sol de chaque case, d'après sa nature.

import type { Cadre, Lieu, TexturesEau } from '../types';
import type { Moteur } from './moteur';
import { VUE_WGSL } from './moteur';

const DERIVER = /* wgsl */ `
@group(1) @binding(0) var etat: texture_2d<f32>;
@group(1) @binding(1) var fond: texture_2d<f32>;
@group(1) @binding(2) var nature: texture_2d<u32>;
@group(1) @binding(3) var bilan: texture_2d<f32>;
@group(1) @binding(4) var repos: texture_2d<f32>;      // fond d'origine - z0, eau des jours ordinaires
@group(1) @binding(5) var avant: texture_2d<f32>;
@group(1) @binding(6) var lin: sampler;
@group(1) @binding(7) var surface: texture_storage_2d<r32float, write>;
@group(1) @binding(8) var champ: texture_storage_2d<rgba16float, write>;
@group(1) @binding(9) var pente: texture_storage_2d<rgba16float, write>;
@group(1) @binding(10) var memoire: texture_storage_2d<rgba16float, write>;

const VOISINS = array<vec3f, 12>(vec3f(1, 0, 1), vec3f(-1, 0, 1), vec3f(0, 1, 1), vec3f(0, -1, 1), vec3f(1, 1, 0.5), vec3f(-1, 1, 0.5), vec3f(1, -1, 0.5), vec3f(-1, -1, 0.5),
  vec3f(2, 0, 0.22), vec3f(-2, 0, 0.22), vec3f(0, 2, 0.22), vec3f(0, -2, 0.22));
fn vitesse(e: vec4f) -> vec2f {
  let u = e.yz / max(e.x, 2e-3);
  let v = length(u);
  return u * min(1.0, 7.0 / max(v, 1e-4));
}

@compute @workgroup_size(8, 8)
fn deriver(@builtin(global_invocation_id) id: vec3u) {
  let c = vec2i(id.xy);
  let n = vec2i(textureDimensions(etat));
  if (any(c >= n)) { return; }
  let e = textureLoad(etat, c, 0);
  let sol = textureLoad(fond, c, 0).x;
  let nat = textureLoad(nature, c, 0);
  let ici = textureLoad(repos, c, 0);
  let mur = nat.x > 0u;
  let h = select(e.x, 0.0, mur);
  let plein = h > 0.05;

  // Le voisinage : lisser le niveau là où il y a de l'eau, le prolonger là où il n'y en a pas.
  var poids = 0.0; var eta = 0.0; var hm = 0.0; var um = vec2f(0.0);
  var gauche = vec4f(0.0); var droite = vec4f(0.0); var bas = vec4f(0.0); var haut = vec4f(0.0); var contre = 0.0;
  for (var k = 0; k < 12; k++) {
    let o = VOISINS[k];
    let q = clamp(c + vec2i(o.xy), vec2i(0), n - 1);
    let v = textureLoad(etat, q, 0);
    if (k == 0) { droite = v; } else if (k == 1) { gauche = v; } else if (k == 2) { haut = v; } else if (k == 3) { bas = v; }
    // Un mur ne porte pas d'eau : hauteur nulle dans l'état.
    if (v.x < 2e-4 || (plein && v.x < 0.05)) { continue; }
    let p = o.z * v.x;
    poids += p; eta += p * v.w; hm += p * v.x; um += p * vitesse(v);
  }
  let iso = poids > 0.0;
  let inv = 1.0 / max(poids, 1e-9);
  eta *= inv; hm *= inv; um *= inv;
  var niveau = e.w; var prof = h; var u = vitesse(e);
  if (mur) {
    // L'eau continue sous le bâtiment : c'est lui, par sa profondeur à l'écran, qui la découpe au ras du mur.
    niveau = select(sol - 0.3, eta, iso); prof = select(-0.02, hm, iso); u = um * 0.5;
  } else if (h < 2e-4) {
    niveau = select(sol - 0.02, eta, iso);
    prof = select(-0.02, clamp(eta - sol, -max(1.2 * hm, 0.004), -0.002), iso);
    u = um;
  } else if (plein && iso) {
    niveau = mix(e.w, eta, 0.45); u = mix(u, um, 0.3);
  }
  // Pente de l'eau, entre voisins vraiment mouillés.
  var g = vec2f(0.0);
  if (plein) {
    let a = select(e.w, gauche.w, gauche.x > 0.05); let b = select(e.w, droite.w, droite.x > 0.05);
    let d = select(e.w, bas.w, bas.x > 0.05); let f = select(e.w, haut.w, haut.x > 0.05);
    g = clamp(vec2f(b - a, f - d) / (2.0 * V.grille.w), vec2f(-0.6), vec2f(0.6));
  }
  // Un courant qui bute : le voisin d'en face est un mur ou bien plus lent.
  let vm = length(u);
  if (plein && vm > 0.4) {
    let dir = u / vm;
    let q = clamp(c + vec2i(round(dir * 1.4)), vec2i(0), n - 1);
    contre = f32(textureLoad(nature, q, 0).x > 0u) * smoothstep(0.4, 1.8, vm);
  }
  let b = textureLoad(bilan, c, 0);
  textureStore(surface, c, vec4f(niveau, 0.0, 0.0, 0.0));
  textureStore(champ, c, vec4f(prof, u, f32(nat.z > 0u)));
  textureStore(pente, c, vec4f(g, select(0.0, clamp(b.x / max(b.y, 1e-3), 0.0, 1.0), b.y > 0.5), f32(b.y <= 0.5)));

  // Écume et limon : portés par le courant, nourris par ce qui brasse.
  let dt = V.dims.z;
  let p = (vec2f(c) + 0.5 - u * dt * 2.0 / V.grille.w) / vec2f(n);
  let m = textureSampleLevel(avant, lin, p, 0.0);
  let froude = vm / sqrt(9.81 * max(h, 0.02));
  let cisaille = length(droite.yz / max(droite.x, 0.05) - gauche.yz / max(gauche.x, 0.05)) + length(haut.yz / max(haut.x, 0.05) - bas.yz / max(bas.x, 0.05));
  let brasse = select(0.0, 0.40 * smoothstep(0.85, 1.7, froude) * smoothstep(1.0, 2.6, vm) + 0.22 * smoothstep(2.2, 5.0, vm) + 0.7 * smoothstep(0.8, 3.0, cisaille) * smoothstep(0.4, 1.4, vm) + 0.9 * contre, plein);
  let ecume = clamp(m.x * exp(-dt * 0.8) + brasse * dt * 1.3, 0.0, 1.0);
  // La rivière ordinaire est claire. Elle se charge quand elle monte, ou que son débit par mètre de large dépasse
  // nettement celui des jours ordinaires.
  let crue = smoothstep(0.30, 1.5, h - ici.y) + smoothstep(1.2, 4.5, h * vm - 1.3 * ici.y);
  // La rivière en crue est brune ; l'eau de pluie qui dort dans une cour l'est bien moins. Entre les deux, le limon
  // passe de proche en proche avec le débordement.
  let lente = mix(0.40, 0.78, smoothstep(0.12, 0.9, vm) * smoothstep(0.01, 0.1, h));
  let cible = select(lente, clamp(crue, 0.02, 1.0), nat.z > 0u);
  let e3 = 3.0 / f32(n.x);
  let autour = 0.25 * (textureSampleLevel(avant, lin, p + vec2f(e3, 0.0), 0.0).y + textureSampleLevel(avant, lin, p - vec2f(e3, 0.0), 0.0).y + textureSampleLevel(avant, lin, p + vec2f(0.0, e3), 0.0).y + textureSampleLevel(avant, lin, p - vec2f(0.0, e3), 0.0).y);
  // Une case sèche n'a pas d'avis : elle prend la teinte de ses voisines, pour le jour où l'eau y viendra.
  let mele = mix(m.y, autour, select(min(dt * 3.0, 0.5), min(dt * 6.0, 0.5), plein));
  let limon = select(mix(mele, cible, (1.0 - exp(-dt * select(0.12, 0.6, nat.z > 0u))) * step(0.003, h)), select(0.2, cible, nat.z > 0u), m.y == 0.0);
  textureStore(memoire, c, vec4f(ecume, limon, sol - ici.x, 0.0));
}
`;

// La couleur du sol, par nature (ordre de GROUND_CLASSES du SDK), et sa rudesse : 0 lisse, 1 touffu. Des tons
// sourds, proches en clarté : le relief et l'eau passent devant.
const NATURES: [string, number][] = [
  ['#7b7a72', 0.4], ['#74767a', 0.1], ['#8a8576', 0.35], ['#74787e', 0.08], ['#6f8a92', 0], ['#998d78', 0.45], ['#837f70', 0.6], ['#d9dcde', 0.1],
  ['#485a4c', 1], ['#5a6a4f', 1], ['#6c775a', 0.9], ['#84795f', 0.75], ['#76845f', 0.4], ['#948c62', 0.55], ['#8d7a5f', 0.6], ['#a3aaa8', 0.05],
  ['#857a63', 0.8], ['#7b7a72', 0.4], ['#666b72', 0.06],
];

/** Une case, un texel : couleur et rudesse. */
function peindre(nature: Uint8Array): Uint8Array<ArrayBuffer> {
  const t = NATURES.map(([c, r]) => [...[1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)), Math.round(255 * r)]), o = new Uint8Array(4 * nature.length);
  for (let i = 0; i < nature.length; i++) o.set(t[nature[i]] ?? t[0], 4 * i);
  return o;
}

export class Champs {
  readonly surface: GPUTexture;
  readonly champ: GPUTexture;
  readonly pente: GPUTexture;
  readonly memoires: [GPUTexture, GPUTexture];
  readonly matiere: GPUTexture;
  readonly n: number;
  /** Laquelle des deux mémoires vient d'être écrite. */
  tour = 0;
  private repos: GPUTexture;
  private groupes: GPUBindGroup[];

  constructor(m: Moteur, private p: PipelinesChamps, lieu: Lieu, t: TexturesEau) {
    const d = m.device, n = this.n = lieu.grille.n;
    const creer = (label: string, format: GPUTextureFormat) => d.createTexture({ label, size: [n, n], format, usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
    this.surface = creer('surface', 'r32float'); this.champ = creer('champ', 'rgba16float'); this.pente = creer('pente', 'rgba16float');
    this.memoires = [creer('memoire a', 'rgba16float'), creer('memoire b', 'rgba16float')];
    this.matiere = d.createTexture({ label: 'matiere', size: [n, n], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    d.queue.writeTexture({ texture: this.matiere }, peindre(lieu.nature), { bytesPerRow: 4 * n }, [n, n]);
    const r = new Float32Array(2 * n * n);
    for (let i = 0; i < n * n; i++) { r[2 * i] = lieu.fond[i] - lieu.grille.z0; r[2 * i + 1] = lieu.eau0[i]; }
    this.repos = d.createTexture({ label: 'repos', size: [n, n], format: 'rg32float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    d.queue.writeTexture({ texture: this.repos }, r, { bytesPerRow: 8 * n }, [n, n]);
    this.groupes = [0, 1].map((k) => d.createBindGroup({
      layout: p.disposition,
      entries: [t.etat, t.fond, t.nature, t.bilan, this.repos, this.memoires[1 - k]].map((x, binding) => ({ binding, resource: x.createView() }) as GPUBindGroupEntry)
        .concat([{ binding: 6, resource: p.lineaire }], [this.surface, this.champ, this.pente, this.memoires[k]].map((x, i) => ({ binding: 7 + i, resource: x.createView() }))),
    }));
  }

  encoder(_c: Cadre, enc: GPUCommandEncoder, vue: GPUBindGroup) {
    const p = enc.beginComputePass({ label: 'champs' }), g = Math.ceil(this.n / 8);
    this.tour = 1 - this.tour;
    p.setPipeline(this.p.deriver); p.setBindGroup(0, vue); p.setBindGroup(1, this.groupes[this.tour]);
    p.dispatchWorkgroups(g, g);
    p.end();
  }

  detruire() { for (const t of [this.surface, this.champ, this.pente, ...this.memoires, this.repos, this.matiere]) t.destroy(); }
}

export interface PipelinesChamps { deriver: GPUComputePipeline; disposition: GPUBindGroupLayout; lineaire: GPUSampler }

export async function pipelinesChamps(m: Moteur): Promise<PipelinesChamps> {
  const d = m.device, v = GPUShaderStage.COMPUTE, tex = (binding: number, sampleType: GPUTextureSampleType): GPUBindGroupLayoutEntry => ({ binding, visibility: v, texture: { sampleType } });
  const ecr = (binding: number, format: GPUTextureFormat): GPUBindGroupLayoutEntry => ({ binding, visibility: v, storageTexture: { format, access: 'write-only' } });
  const disposition = d.createBindGroupLayout({
    label: 'champs',
    entries: [tex(0, 'unfilterable-float'), tex(1, 'unfilterable-float'), tex(2, 'uint'), tex(3, 'unfilterable-float'), tex(4, 'unfilterable-float'), tex(5, 'float'), { binding: 6, visibility: v, sampler: {} }, ecr(7, 'r32float'), ecr(8, 'rgba16float'), ecr(9, 'rgba16float'), ecr(10, 'rgba16float')],
  });
  const deriver = await d.createComputePipelineAsync({ label: 'deriver', layout: d.createPipelineLayout({ bindGroupLayouts: [m.disposition, disposition] }), compute: { module: d.createShaderModule({ code: VUE_WGSL + DERIVER }), entryPoint: 'deriver' } });
  return { deriver, disposition, lineaire: d.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' }) };
}
