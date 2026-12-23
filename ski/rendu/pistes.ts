// La passe « pistes » : la montagne sous la neige et tout ce qui est tracé dessus. Elle tient ensemble le relief et ses
// ombres (relief.ts), le champ des pistes (champ.ts), la forêt (sapins.ts) et l'image (neige-wgsl.ts).
//
//   const pistes = await creerPistes(moteur);  await pistes.charger(station);  moteur.ajouter('pistes', pistes);
//
// À ajouter la PREMIÈRE : le sol y est opaque, les autres passes se dessinent par-dessus. Rien n'est recalculé tant que
// rien ne change : les ombres quand le soleil bouge, un étage du champ quand la vue s'en éloigne ou qu'un filtre change.

import type { Cadre, Passe, Station } from '../types';
import { Champ } from './champ';
import { astre } from './lumiere';
import type { Moteur } from './moteur';
import { NEIGE_WGSL } from './neige-wgsl';
import { type Relief, creerRelief } from './relief';
import { Sapins } from './sapins';
import { nuitBatiments } from './theme';

/** Un bruit qui se répète, avec ses réductions : pente (rg), hauteur (b), grain (a). */
function bruit(d: GPUDevice): GPUTexture {
  const n = 256, h = new Float32Array(n * n), t = d.createTexture({ label: 'bruit', size: [n, n], format: 'rgba8unorm', mipLevelCount: 9, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  let graine = 7; const alea = () => (graine = (graine * 16807) % 2147483647) / 2147483647;
  for (let c = 4, a = 0.5; c <= 64; c *= 2, a *= 0.52) {
    const g = Float32Array.from({ length: c * c }, alea), doux = (x: number) => x * x * (3 - 2 * x);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = (i * c) / n, y = (j * c) / n, i0 = Math.floor(x), j0 = Math.floor(y), u = doux(x - i0), v = doux(y - j0), q = (p: number, r: number) => g[(r % c) * c + (p % c)]; h[j * n + i] += a * ((q(i0, j0) * (1 - u) + q(i0 + 1, j0) * u) * (1 - v) + (q(i0, j0 + 1) * (1 - u) + q(i0 + 1, j0 + 1) * u) * v); }
  }
  let bas = Infinity, haut = -Infinity; for (const v of h) { bas = Math.min(bas, v); haut = Math.max(haut, v); }
  let o = new Uint8ClampedArray(4 * n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const q = (a: number, b: number) => h[((b + n) % n) * n + ((a + n) % n)], k = 4 * (j * n + i), g = 1600 / (haut - bas); o[k] = 128 - (q(i + 1, j) - q(i - 1, j)) * g; o[k + 1] = 128 - (q(i, j + 1) - q(i, j - 1)) * g; o[k + 2] = ((q(i, j) - bas) / (haut - bas)) * 255; o[k + 3] = alea() * 255; }
  for (let l = 0, m = n; m >= 1; l++, m >>= 1) {
    d.queue.writeTexture({ texture: t, mipLevel: l }, o, { bytesPerRow: 4 * m }, [m, m]);
    const q = new Uint8ClampedArray(m * m), r = m >> 1; for (let j = 0; j < r; j++) for (let i = 0; i < r; i++) for (let c = 0; c < 4; c++) { const k = 4 * (2 * j * m + 2 * i) + c; q[4 * (j * r + i) + c] = (o[k] + o[k + 4] + o[k + 4 * m] + o[k + 4 * m + 4]) / 4; }
    o = q;
  }
  return t;
}

export class Pistes implements Passe {
  visible = true;
  relief: Relief | null = null;
  champ: Champ | null = null;
  sapins: Sapins | null = null;
  private u = new Float32Array(24); private uniforme: GPUBuffer; private groupe: GPUBindGroup | null = null; private carte: GPUBindGroup | null = null; private source: GPUTexture | null = null;
  private lumiere = NaN; private nuit = 0; private phase = 0; private pres = false; private tour = 0;

  constructor(private m: Moteur, private tuyau: GPURenderPipeline, private dispos: [GPUBindGroupLayout, GPUBindGroupLayout], private grain: GPUTexture, private bord: GPUSampler, private rep: GPUSampler) {
    this.uniforme = m.device.createBuffer({ label: 'neige', size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }
  /** Seuls les chevrons bougent : quand on est assez près pour les voir, ou sur la piste choisie. */
  get anime() { const a = this.m.aspect; return !!this.groupe && !a.sobre && this.m.niveau > 0 && (this.pres || a.piste >= 0); }
  /** Altitude du sol (Lambert 93), stable quelle que soit la finesse affichée ; null hors du domaine. */
  hauteur(x: number, y: number): number | null { return this.relief?.hauteur(x, y) ?? null; }

  /** Lit le relief et prépare la station. La précédente reste affichée jusque-là. */
  async charger(s: Station, o: { signal?: AbortSignal; avance?: (part: number) => void } = {}) {
    const tour = ++this.tour, { device: d, niveau } = this.m, relief = await creerRelief(d, s, { ...o, affine: () => { if (tour === this.tour) { this.lumiere = NaN; this.m.map.invalidate(); this.m.redessiner(); } } });
    if (tour !== this.tour || o.signal?.aborted) { relief.detruire(); return; }
    this.vider();
    const champ = new Champ(d, s, [640, 768, 832][niveau]); this.relief = relief; this.champ = champ; this.sapins = new Sapins(this.m.map, s, relief, champ, this.m.aspect, niveau);
    const vues = [relief.pente, relief.ombre, champ.mesure, champ.teinte, champ.bois, this.grain].map((t, i) => ({ binding: 3 + i, resource: t.createView() }));
    this.groupe = d.createBindGroup({ layout: this.dispos[0], entries: [{ binding: 0, resource: { buffer: this.uniforme } }, { binding: 1, resource: this.bord }, { binding: 2, resource: this.rep }, ...vues] });
    this.u.set([relief.x0 - s.x0 - relief.pas / 2, relief.y0 - s.y0 - relief.pas / 2, 1 / (relief.l * relief.pas), 1 / (relief.h * relief.pas)], 4); this.u[20] = champ.n; this.u[21] = 1 / champ.coteBois;
    this.lumiere = NaN; this.m.map.invalidate(); this.m.redessiner();
  }

  preparer(c: Cadre, enc: GPUCommandEncoder) {
    const { map, aspect: a, station: s } = this.m, { relief, champ, u } = this; if (!relief || !champ || !s) return;
    astre(a, u, 0); u[3] = map.settings.viewDistance;
    const cle = Math.round(a.soleil[0]) + 1000 * Math.round(a.soleil[1] * 2) + (a.nuit > 0.5 ? 1e6 : 0);
    if (cle !== this.lumiere) { this.lumiere = cle; relief.eclairer(enc, u[0], u[1], u[2]); map.invalidate(); }
    if (Math.abs(a.nuit - this.nuit) > 0.01) { this.nuit = a.nuit; map.set(nuitBatiments(a.nuit)); }
    // Le point visé : là où le regard touche le sol, sans aller trop loin devant.
    const f = map.camera.basis().fwd, o = c.oeil, sol = relief.hauteur(o[0], o[1]) ?? s.alt[0], haut = Math.max(2, o[2] - sol), plat = Math.max(0.05, Math.hypot(f[0], f[1])), loin = Math.min(haut / Math.max(0.05, -f[2]), 420 + haut) * plat;
    champ.suivre(enc, o[0] - s.x0 + (f[0] / plat) * loin, o[1] - s.y0 + (f[1] / plat) * loin, haut, a.couleurs, a.usages, a.piste);
    this.pres = haut < 900; if (!a.sobre) this.phase = (this.phase + c.dt * 0.085) % 1;
    u.set(champ.etages, 8); u[22] = this.phase;
    this.m.device.queue.writeBuffer(this.uniforme, 0, u);
    const brute = map.renderer.main.colorTex!; if (brute !== this.source) { this.source = brute; this.carte = this.m.device.createBindGroup({ layout: this.dispos[1], entries: [{ binding: 0, resource: brute.createView() }] }); }
  }
  dessiner(_c: Cadre, p: GPURenderPassEncoder) { if (!this.groupe || !this.carte) return; p.setPipeline(this.tuyau); p.setBindGroup(1, this.groupe); p.setBindGroup(2, this.carte); p.draw(3); }

  private vider() { this.sapins?.detruire(); this.champ?.detruire(); this.relief?.detruire(); this.sapins = null; this.champ = null; this.relief = null; this.groupe = null; }
  detruire() { this.tour++; this.vider(); this.uniforme.destroy(); this.grain.destroy(); }
}

/** Compile et prépare la passe ; rejette avec le message du compilateur si le shader est refusé. */
export async function creerPistes(m: Moteur): Promise<Pistes> {
  const d = m.device, F = GPUShaderStage.FRAGMENT, tex = (binding: number, viewDimension: GPUTextureViewDimension = '2d'): GPUBindGroupLayoutEntry => ({ binding, visibility: F, texture: { viewDimension } });
  const dispos: [GPUBindGroupLayout, GPUBindGroupLayout] = [
    d.createBindGroupLayout({ label: 'neige', entries: [{ binding: 0, visibility: F, buffer: {} }, { binding: 1, visibility: F, sampler: {} }, { binding: 2, visibility: F, sampler: {} }, tex(3), tex(4), tex(5, '2d-array'), tex(6, '2d-array'), tex(7), tex(8)] }),
    d.createBindGroupLayout({ label: 'carte brute', entries: [tex(0)] }),
  ];
  const module = d.createShaderModule({ label: 'neige', code: NEIGE_WGSL });
  const mal = (await module.getCompilationInfo()).messages.filter((e) => e.type === 'error'); if (mal.length) throw new Error(mal.map((e) => `neige-wgsl, ligne ${e.lineNum} : ${e.message}`).join('\n'));
  const tuyau = await d.createRenderPipelineAsync({ label: 'neige', layout: d.createPipelineLayout({ bindGroupLayouts: [m.disposition, ...dispos] }), vertex: { module }, fragment: { module, targets: [{ format: m.format, blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } }] } });
  const lisse = { magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' } as const;
  return new Pistes(m, tuyau, dispos, bruit(d), d.createSampler(lisse), d.createSampler({ ...lisse, addressModeU: 'repeat', addressModeV: 'repeat' }));
}
