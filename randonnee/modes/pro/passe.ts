// La passe de la planche : elle tient ensemble les deux étages du relief, le soleil, la vue et l'image. Rien n'est refait
// tant que rien ne change : les étages quand la vue s'éloigne, les ombres quand le soleil bouge, la vue quand son point bouge.

import { toWgs84 } from '@parcelx/douar';
import type { Cadre, Lecture, MoteurCommun, Passe, V3 } from '../../types';
import { Lecteur } from './altitudes';
import { Cotes, type Quadrillage } from './cotes';
import { Etage, outiller } from './etage';
import { type Instant, convergence, course, declinaison, polynomeUtm } from './geo';
import type { Calque } from './legendes';
import { PLANCHE_FLOTTANTS, PLANCHE_WGSL } from './planche-wgsl';
import { Soleil, penombre } from './soleil';
import { Vue } from './vue';

const RAD = Math.PI / 180, CALQUES: Calque[] = ['aucun', 'pentes', 'exposition', 'altitude', 'visible', 'ensoleillement'];
const LAMBERT: Quadrillage = { lire: (x, y) => [x / 1000, y / 1000], ecrire: (e, n) => [e * 1000, n * 1000] };
export interface Etat {
  calque: Calque; opacite: number; ombres: boolean; courbes: boolean; grille: 'aucun' | 'lambert' | 'utm';
  /** Secteur d'exposition, de `de` à `a` (rangs 0 à 7 dans le sens horaire) ; null : tous. */
  secteur: { de: number; a: number } | null;
  filtrer: boolean; bas: number; haut: number;
  /** Œil au-dessus du sol (m) ; point gardé quand la carte bouge. */
  oeil: number; fixe: boolean;
}

export class Planche implements Passe {
  visible = true;
  readonly etat: Etat = { calque: 'aucun', opacite: 0.85, ombres: true, courbes: true, grille: 'aucun', secteur: null, filtrer: false, bas: 2000, haut: 2600, oeil: 1.7, fixe: false };
  /** D'où l'on regarde (Lambert 93, altitude de l'œil) ; null tant que rien n'est visé. */
  regard: V3 | null = null;
  private u = new Float32Array(PLANCHE_FLOTTANTS); private uniforme: GPUBuffer; private groupe: GPUBindGroup | null = null; private carte: GPUBindGroup | null = null; private source: GPUTexture | null = null;
  private cleSoleil = ''; private cleVue = ''; private cleJour = ''; private jour: Instant[] = []; private rang = 0; private conv = 0; private lat = 45; private pointUtm: [number, number] = [NaN, NaN]; private baseUtm: [number, number] = [0, 0]; fuseau = 31;
  private dernier = { x: NaN, y: NaN, cle: '', r: null as Lecture | null };

  private constructor(private m: MoteurCommun, private tuyau: GPURenderPipeline, private dispos: GPUBindGroupLayout[], private lecteur: Lecteur, readonly fin: Etage, readonly gros: Etage, readonly soleil: Soleil, readonly vue: Vue, private cotes: Cotes, private rien: GPUTexture, private lisse: GPUSampler) {
    this.uniforme = m.device.createBuffer({ label: 'pro planche', size: PLANCHE_FLOTTANTS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }
  static async creer(m: MoteurCommun): Promise<Planche> {
    const d = m.device, F = GPUShaderStage.FRAGMENT, tex = (binding: number, sampleType: GPUTextureSampleType = 'float'): GPUBindGroupLayoutEntry => ({ binding, visibility: F, texture: { sampleType } });
    const dispos = [
      d.createBindGroupLayout({ label: 'pro planche', entries: [{ binding: 0, visibility: F, buffer: {} }, { binding: 1, visibility: F, sampler: {} }, tex(2), tex(3), tex(4), tex(5), tex(6), tex(7), tex(8, 'unfilterable-float')] }),
      d.createBindGroupLayout({ label: 'carte brute', entries: [tex(0)] }),
    ];
    const module = d.createShaderModule({ label: 'pro planche', code: PLANCHE_WGSL });
    const mal = (await module.getCompilationInfo()).messages.filter((e) => e.type === 'error'); if (mal.length) throw new Error(mal.map((e) => `planche-wgsl, ligne ${e.lineNum} : ${e.message}`).join('\n'));
    const tuyau = await d.createRenderPipelineAsync({ label: 'pro planche', layout: d.createPipelineLayout({ bindGroupLayouts: [m.disposition, ...dispos] }), vertex: { module }, fragment: { module, targets: [{ format: m.format }] } });
    const lecteur = new Lecteur([48, 72, 110][m.niveau]), cote = [3, 3, 4][m.niveau], outils = await outiller(d); let gros!: Etage, fin!: Etage; const change = () => m.redessiner();
    gros = new Etage(outils, lecteur, 10, cote, null, () => { fin?.reboucher(); change(); }); fin = new Etage(outils, lecteur, 12, cote, gros, change);
    const [soleil, vue, cotes] = await Promise.all([Soleil.creer(d, [fin, gros]), Vue.creer(d, [fin, gros], m.niveau), Cotes.creer(m)]);
    return new Planche(m, tuyau, dispos, lecteur, fin, gros, soleil, vue, cotes, d.createTexture({ size: [1, 1], format: 'r16float', usage: GPUTextureUsage.TEXTURE_BINDING }), d.createSampler({ magFilter: 'linear', minFilter: 'linear' }));
  }

  /** Le sol sous le centre de l'écran (Lambert 93), d'après les étages ; null si le regard n'en touche pas. */
  viser(): V3 | null {
    const cam = this.m.map.camera, o = cam.pos, [mx, my] = this.m.aspect.milieu ?? [0, 0], f = cam.ray(mx, my); let t = 5, avant = 0;
    for (let k = 0; k < 400; k++) {
      const z = this.altitude(o[0] + f[0] * t, o[1] + f[1] * t); if (z === null) return null;
      if (o[2] + f[2] * t < z) { let a = avant, b = t; for (let i = 0; i < 18; i++) { const c = (a + b) / 2; if (o[2] + f[2] * c < (this.altitude(o[0] + f[0] * c, o[1] + f[1] * c) ?? -1e9)) b = c; else a = c; } return [o[0] + f[0] * b, o[1] + f[1] * b, this.altitude(o[0] + f[0] * b, o[1] + f[1] * b)!]; }
      avant = t; t += Math.max(4, 0.02 * t);
    }
    return null;
  }
  altitude(x: number, y: number): number | null { return this.fin.g.altitude(x, y) ?? this.gros.g.altitude(x, y); }

  preparer(c: Cadre, enc: GPUCommandEncoder) {
    const { m, u, etat: e, fin, gros } = this, a = m.aspect, o = c.oeil, f = m.map.camera.basis().fwd, plat = Math.max(0.05, Math.hypot(f[0], f[1]));
    // Le centre utile : là où porte le regard, sans aller plus loin devant que l'étage ne couvre.
    const sol = this.altitude(o[0], o[1]) ?? 0, loin = (Math.max(2, o[2] - sol) / Math.max(0.05, -f[2])) * plat;
    for (const [s, part] of [[gros, 0.3], [fin, 0.4]] as const) { const l = Math.min(loin, part * s.g.etendue); s.suivre(o[0] + (f[0] / plat) * l, o[1] + (f[1] / plat) * l); s.preparer(enc); }
    if (Math.hypot(o[0] - this.pointUtm[0], o[1] - this.pointUtm[1]) > 4000 || !(this.pointUtm[0] === this.pointUtm[0])) {
      const [lon, lat] = toWgs84(o[0], o[1]); this.conv = convergence(lon); this.lat = lat; this.pointUtm = [o[0], o[1]]; const q = polynomeUtm(o[0], o[1], u, 28); this.fuseau = q.fuseau; this.baseUtm = q.base;
    }
    // ---- le soleil
    const az = a.soleil[0] + this.conv, haut = a.soleil[1], leve = haut > 0.2, relief = `${fin.version}/${gros.version}`, cle = `${az.toFixed(1)}/${haut.toFixed(1)}/${relief}`; this.soleil.debut();
    if (leve && cle !== this.cleSoleil) { this.cleSoleil = cle; this.soleil.eclairer(enc, az, haut); }
    u[0] = Math.sin(az * RAD) * Math.cos(haut * RAD); u[1] = Math.cos(az * RAD) * Math.cos(haut * RAD); u[2] = Math.sin(haut * RAD); u[3] = leve ? penombre(haut) : 0;
    if (e.calque === 'ensoleillement') this.cumuler(enc, relief);
    // ---- la vue
    if (e.calque === 'visible') {
      if (!e.fixe || !this.regard) { const p = this.viser(); if (p) this.regard = p; }
      const r = this.regard; if (r) {
        const z = (this.altitude(r[0], r[1]) ?? r[2]) + e.oeil, k = `${r[0].toFixed(0)}/${r[1].toFixed(0)}/${z.toFixed(1)}/${relief}`; r[2] = z;
        if (k !== this.cleVue && fin.g.contient(r[0], r[1], 20)) { this.cleVue = k; this.vue.viser(enc, r[0], r[1], z); }
      }
    }
    // ---- l'uniforme
    const [ox, oy] = m.origine, s = e.secteur, r = this.regard, bas = Math.min(e.bas, e.haut), sommet = Math.max(e.bas, e.haut);
    u[4] = CALQUES.indexOf(e.calque); u[5] = e.opacite; u[6] = (e.filtrer || s || e.calque === 'altitude') && e.calque !== 'aucun' ? 1 : 0; u[7] = e.ombres ? 1 : 0;
    const tranche = e.filtrer || e.calque === 'altitude'; u[8] = tranche ? bas : -1e5; u[9] = tranche ? sommet : 1e5; u[10] = ((s?.de ?? 0) * 45 - 22.5) * RAD; u[11] = s ? ((((s.a - s.de + 8) % 8) + 1) * 45 * RAD) : 2 * Math.PI;
    if (r) { u[12] = r[0] - ox; u[13] = r[1] - oy; u[14] = r[2]; } u[15] = r && this.cleVue ? this.vue.portee : 0;
    u[16] = e.courbes ? 1 : 0; u[17] = e.grille === 'lambert' ? 1 : e.grille === 'utm' ? 2 : 0; u[18] = this.conv * RAD; u[19] = m.map.settings.viewDistance;
    [fin.g, gros.g].forEach((g, k) => { u[20 + 4 * k] = g.x0 - ox; u[21 + 4 * k] = g.y0 - oy; u[22 + 4 * k] = g.pas; u[23 + 4 * k] = g.n; });
    u[40] = this.pointUtm[0] - ox; u[41] = this.pointUtm[1] - oy; u[42] = this.jour.length && this.rang >= this.jour.length ? 1 : 0; u[43] = m.map.settings.waterRadius;
    m.device.queue.writeBuffer(this.uniforme, 0, u);
    const brute = m.map.renderer.main.colorTex!; if (brute !== this.source) { this.source = brute; this.carte = m.device.createBindGroup({ layout: this.dispos[1], entries: [{ binding: 0, resource: brute.createView() }] }); }
    this.groupe ??= this.lier();
    this.cotes.preparer(c, this, relief, e.courbes, e.grille === 'aucun' ? null : e.grille === 'utm' ? this.enUtm : LAMBERT);
  }
  /** Les heures au soleil : la course du jour, retrouvée d'après la place du soleil, cumulée en quelques dizaines d'images. */
  private cumuler(enc: GPUCommandEncoder, relief: string) {
    const [az, haut] = this.m.aspect.soleil, dec = Math.round((declinaison(az, haut, this.lat) / RAD) * 2) / 2, cle = `${dec}/${relief}`;
    if (cle !== this.cleJour) { this.cleJour = cle; this.jour = course(dec * RAD, this.lat, this.m.niveau === 2 ? 10 : 15); this.rang = 0; if (!this.soleil.heures.length) { this.soleil.journee(); this.groupe = null; } }
    const n = Math.min(this.jour.length - this.rang, this.soleil.reste, [1, 2, 5][this.m.niveau]); if (n <= 0) return;
    for (let k = 0; k < n; k++, this.rang++) this.soleil.cumuler(enc, this.jour[this.rang], this.conv, this.rang === 0);
    this.m.redessiner();
  }
  private lier(): GPUBindGroup {
    const [mF, mG] = this.soleil.marges, [hF, hG] = this.soleil.heures, t = [this.fin.pente, this.gros.pente, mF, mG, hF ?? this.rien, hG ?? this.rien, this.vue.marge];
    return this.m.device.createBindGroup({ layout: this.dispos[0], entries: [{ binding: 0, resource: { buffer: this.uniforme } }, { binding: 1, resource: this.lisse }, ...t.map((x, i) => ({ binding: 2 + i, resource: x.createView() }))] });
  }
  dessiner(_c: Cadre, p: GPURenderPassEncoder) { if (!this.groupe || !this.carte) return; p.setPipeline(this.tuyau); p.setBindGroup(1, this.groupe); p.setBindGroup(2, this.carte); p.draw(3); this.cotes.dessiner(p); }

  /** Ce que le relief dit d'un point : pente et exposition à la maille fine seulement, sinon inconnues. */
  lire(x: number, y: number): Lecture | null {
    const [az, haut] = this.m.aspect.soleil, d = this.dernier, cle = `${az}/${haut}/${this.fin.version}/${this.gros.version}`; if (d.x === x && d.y === y && d.cle === cle) return d.r;
    const altitude = this.fin.g.mesure(x, y) || this.gros.g.mesure(x, y) ? this.altitude(x, y) : null, g = this.fin.g.mesure(x, y) ? this.fin.g.derivees(x, y) : null, pente = g ? Math.atan(Math.hypot(...g)) / RAD : null;
    const exposition = g && pente! >= 5 ? (Math.atan2(-g[0], -g[1]) / RAD - this.conv + 720) % 360 : null;
    this.dernier = { x, y, cle, r: altitude === null ? null : { altitude, pente, exposition, soleil: this.auSoleil(x, y, az, haut) } }; return this.dernier.r;
  }
  /** Le même calcul que les ombres, par un rayon tiré au CPU. */
  auSoleil(x: number, y: number, az: number, haut: number): boolean | null {
    if (haut <= 0.2) return false; const z0 = this.altitude(x, y); if (z0 === null) return null;
    const a = (az + this.conv) * RAD, sx = Math.sin(a), sy = Math.cos(a), t = Math.tan(haut * RAD), sommet = Math.max(this.fin.haut, this.gros.haut), pas = this.fin.g.pas;
    for (let r = pas; z0 + r * t < sommet; r += Math.max(pas / 2, r * 0.002)) { const z = this.altitude(x + sx * r, y + sy * r); if (z === null) break; if (z > z0 + r * t) return false; }
    return true;
  }
  /** Coordonnées UTM (m) d'un point Lambert 93 d'après le polynôme du shader : pour les essais et les cotes. */
  utmApproche(x: number, y: number): [number, number] {
    const u = this.u, a = (x - this.pointUtm[0]) / 10000, b = (y - this.pointUtm[1]) / 10000, f = (i: number, j: number) => u[i] + u[i + 1] * a + u[i + 2] * b + u[i + 3] * a * a + u[j] * a * b + u[j + 1] * b * b;
    return [this.baseUtm[0] + f(28, 36), this.baseUtm[1] + f(32, 38)];
  }
  derivees(x: number, y: number) { return this.fin.g.derivees(x, y) ?? this.gros.g.derivees(x, y); }
  /** Le quadrillage UTM en kilomètres ; l'inverse se trouve en trois pas, le polynôme étant presque une rotation. */
  private enUtm: Quadrillage = {
    lire: (x, y) => { const [e, n] = this.utmApproche(x, y); return [e / 1000, n / 1000]; },
    ecrire: (e, n) => { let [x, y] = this.pointUtm; const [a, b, c, d] = [this.u[29], this.u[30], this.u[33], this.u[34]], D = (a * d - b * c) / 10000; for (let k = 0; k < 3; k++) { const q = this.utmApproche(x, y), i = e * 1000 - q[0], j = n * 1000 - q[1]; x += (d * i - b * j) / D; y += (a * j - c * i) / D; } return [x, y]; },
  };
  detruire() { this.lecteur.fermer(); this.fin.detruire(); this.gros.detruire(); this.soleil.detruire(); this.vue.detruire(); this.cotes.detruire(); this.rien.destroy(); this.uniforme.destroy(); }
}
