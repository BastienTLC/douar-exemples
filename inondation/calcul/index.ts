// L'eau qui coule : les équations de Saint-Venant complètes, en volumes finis, sur le GPU (voir wgsl.ts pour le
// schéma). Tout le calcul reste sur la carte graphique, pas de temps compris : le processeur demande « avance de
// tant de secondes, pas plus de tant de millisecondes », et relit quelques chiffres deux ou trois fois par seconde.

import type { Courbe, Forcage, Lieu, Mesures, Ouvrage, Sonde, TexturesEau } from '../types';
import { bordures, Versements } from './bords';
import { Cadence } from './cadence';
import { modeler } from './ouvrages';
import { degager, type Degage } from './murs';
import { toucher } from './touches';
import { AVANCER, COTE, MONTRER, NIVEAUX_MAX, PILOTER, POSER, RELEVER, SOL } from './wgsl';

export interface OptionsCalcul {
  /** 2 : écarts limités dans chaque case, fronts et remous plus nets. 1 : plus rapide, plus diffusif. */
  ordre: 1 | 2;
  /** Pas de temps locaux : jusqu'à 2^niveaux fois le plus fin. 0 : le même pas partout. */
  niveaux: number;
  /** Part de case qu'une onde peut franchir en un pas. Au-delà de 0,41 l'ordre 2 s'emballe en eau profonde (`?cas=calme`). */
  cfl: number;
  /** Durée simulée la plus longue entre deux arrosages (s). */
  tourMax: number;
  /** Mettre la rivière à son régime ordinaire avant l'heure 0. */
  regime: boolean;
  /** Les tuiles où rien ne bouge ne sont pas calculées. Faux : pour les essais. */
  sommeil: boolean;
  /** Rend une sortie à l'eau que seuls les murs de la grille retiennent (recoins, cours fermées). */
  degager: boolean;
}
const DEFAUTS: OptionsCalcul = { ordre: 2, niveaux: NIVEAUX_MAX, cfl: 0.4, tourMax: 6, regime: true, sommeil: true, degager: true };

/** Ce que le calcul dit de lui-même : cases hors norme depuis l'heure 0, coût. */
export interface Diagnostic {
  /** Cases dont la vitesse a été plafonnée, dont l'eau serait devenue négative (et volume ainsi créé, m³), devenues illisibles. */
  plafonnees: number; negatives: number; volumeCree: number; illisibles: number;
  /** Tuiles calculées par pas fin, en moyenne depuis le dernier relevé, sur `tuiles`. */
  actives: number; tuiles: number;
  /** Tours refusés parce que l'eau a gagné trop de tuiles d'un coup (sans autre effet qu'un petit retard). */
  refuses: number;
  /** Coût estimé d'un tour (ms), et sa durée simulée (s). */
  coutTour: number; dureeTour: number;
  /** Erreur du bilan de masse, rapportée à l'eau mise en jeu. */
  erreur: number;
}

type Pipelines = Record<'avancer' | 'debuter' | 'piloter' | 'classer' | 'ordonner' | 'arroser' | 'reprendre' | 'garder' | 'creuser' | 'montrer' | 'relever', GPUComputePipeline>;
type Sorte = 'u' | 'r' | 'w' | 'ud' | 'tf' | 'tu' | 'sf';
interface Relecture { b: GPUBuffer; libre: boolean; epoque: number }
const TOURS_MAX = 64, CASES_VOULU = 16, SOMMES = 7;

export class Solveur {
  readonly textures: TexturesEau;
  surMesures?: (m: Mesures) => void;
  readonly diagnostic: Diagnostic;
  /** Temps qu'a pris la mise en régime : simulé (s), réel (ms). */
  regime = { simule: 0, reel: 0 };

  private pl!: Pipelines;
  private T: Record<'params' | 'voulu' | 'rangs' | 'etat' | 'depart' | 'rugosite' | 'sol' | 'fond' | 'bu' | 'tuiles' | 'listes' | 'pil' | 'echange' | 'fixes' | 'alertes' | 'stat' | 'maxi' | 'arrivee' | 'sommes', GPUBuffer>;
  private courbes: GPUBuffer;
  private D!: Record<'avancer' | 'rangs' | 'piloter' | 'voulu' | 'sol' | 'poser' | 'montrer' | 'relever', GPUBindGroupLayout>;
  private G!: Record<'avancer' | 'rangs' | 'piloter' | 'voulu' | 'sol' | 'poser' | 'montrer' | 'relever', GPUBindGroup>;
  private relectures: Relecture[] = []; private aLire: { r: Relecture; faire: () => Promise<unknown> }[] = [];
  private fond: Float32Array; private versements: Versements; private ordre: Uint32Array;
  /** Le fond et les murs du calcul, recoins et cours dégagés (`murs.ts`). */
  readonly sol: Degage;
  private aMontrer = false; private aPresenter = false;
  private forcage: Forcage | null = null; private reglages = { humidite: 0.5, reseau: 0 };
  private nt: number; private tuileCases: number; private tour = 0; private epoque = 0; private dernierReleve = 0; private fini = false;
  private cadence = new Cadence(2);
  /** Tuiles que chaque appel sert, par niveau, puis à l'arrosage ; et ce qu'il en a fallu aux dernières demandes. */
  private bornes = new Uint32Array(6); private recents: Uint32Array[] = [];
  private pouls: Relecture[] = []; private heure = 0;
  private tot = { temps: 0, pas: 0, pluie: 0, entre: 0, sorti: 0, reseau: 0, stock0: NaN, inondeMax: 0, dernier: null as Mesures | null };
  /** m² × gain de pluie, hors bâti : volume tombé = pluie × ce nombre. */
  private surfacePluie = 0;
  /** Somme des gains de pluie par tuile. */
  private gains: Float64Array;

  static async creer(device: GPUDevice, lieu: Lieu, options: Partial<OptionsCalcul> = {}): Promise<Solveur> {
    const s = new Solveur(device, lieu, { ...DEFAUTS, ...options });
    await s.preparer();
    return s;
  }

  private constructor(private device: GPUDevice, private lieu: Lieu, private o: OptionsCalcul) {
    const { n, pas, z0 } = lieu.grille, N = n * n, nt = this.nt = n / COTE;
    if (!Number.isInteger(nt)) throw new Error(`Le côté de la grille doit être un multiple de ${COTE} cases (${n})`);
    this.tuileCases = nt * nt;
    this.diagnostic = { plafonnees: 0, negatives: 0, volumeCree: 0, illisibles: 0, actives: 0, tuiles: nt * nt, refuses: 0, coutTour: 0, dureeTour: 0, erreur: 0 };
    const U = GPUBufferUsage, S = U.STORAGE | U.COPY_DST | U.COPY_SRC;
    const t = (label: string, size: number, usage = S) => device.createBuffer({ label: `calcul ${label}`, size, usage });
    this.sol = this.o.degager ? degager(lieu) : { fond: lieu.fond, murs: lieu.bati, recoins: 0, passages: 0 };
    this.fond = this.sol.fond; this.versements = new Versements(lieu);
    this.T = {
      params: t('réglages', 48, U.UNIFORM | U.COPY_DST), voulu: t('demande', CASES_VOULU * 256, U.UNIFORM | U.COPY_DST), rangs: t('rangs', 32 * 256, U.UNIFORM | U.COPY_DST),
      etat: t('état', N * 32), depart: t('départ', N * 16), rugosite: t('rugosité', N * 4), sol: t('sol', N * 16), fond: t('fond', N * 4), bu: t('eau bue', N * 4),
      tuiles: t('tuiles', nt * nt * 4), listes: t('listes', 128 + 9 * nt * nt * 4), pil: t('pilote', 96 + 64 * 16), echange: t('échanges', 16 * n + nt * nt * 768),
      fixes: t('bords', 64 * n + 16 * Math.max(1, this.versements.cases.length)), alertes: t('alertes', 256 + 4 * nt * nt), stat: t('annonces', nt * nt * 48),
      maxi: t('maxima', N * 4), arrivee: t('arrivées', N * 4), sommes: t('sommes', nt * nt * SOMMES * 4),
    };
    this.courbes = t('courbes', 4096);
    const texture = (label: string, format: GPUTextureFormat, usage: number) => device.createTexture({ label: `calcul ${label}`, size: [n, n], format, usage: usage | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST });
    this.textures = { etat: texture('état', 'rgba32float', GPUTextureUsage.STORAGE_BINDING), bilan: texture('bilan', 'rgba32float', GPUTextureUsage.STORAGE_BINDING), fond: texture('fond', 'r32float', 0), nature: texture('nature', 'rgba8uint', 0) };

    // Rangées → tuiles : `ordre[case du calcul] = case du lieu`.
    const ordre = this.ordre = new Uint32Array(N);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) ordre[(((j >> 4) * nt + (i >> 4)) << 8) + ((j & 15) << 4) + (i & 15)] = j * n + i;
    const slot = new Map(this.versements.cases.map((x, k) => [x.c, k + 1]));
    const depart = new Float32Array(4 * N), rug = new Float32Array(N), sol = new Uint32Array(4 * N), { solA: A, solB: B } = lieu, demi = deuxDemis();
    const gain = this.gains = new Float64Array(nt * nt); let total = 0;
    for (let k = 0; k < N; k++) {
      const c = ordre[k], a = 4 * c, mur = this.sol.murs[c] === 1, eau = lieu.lit[c] === 1;
      depart[4 * k] = mur || !(lieu.eau0[c] > 0) ? 0 : Math.max(0, lieu.eau0[c] + lieu.fond[c] - this.fond[c]);   // même surface si le fond a été relevé
      const man = Math.min(0.9, Math.max(0, B[a])), s = slot.get(c);
      rug[k] = s ? -s - man : man;
      // Sous une rivière ou un étang le sol est déjà plein : il ne boit pas.
      sol[4 * k] = demi(eau ? 0 : A[a], A[a + 1]); sol[4 * k + 1] = demi(A[a + 2], eau ? 0 : A[a + 3]);
      sol[4 * k + 2] = demi(B[a + 1], B[a + 2]); sol[4 * k + 3] = demi(eau || mur ? 0 : B[a + 3], s ? 1 : 0);
      if (!mur) { const g = demi.lire(sol[4 * k + 2]); gain[k >> 8] += g; total += g; }
    }
    this.surfacePluie = total * pas * pas;
    const q = device.queue;
    q.writeBuffer(this.T.depart, 0, depart); q.writeBuffer(this.T.rugosite, 0, rug); q.writeBuffer(this.T.sol, 0, sol);
    const nat = new Uint8Array(4 * N);
    for (let c = 0; c < N; c++) { nat[4 * c] = lieu.bati[c]; nat[4 * c + 1] = lieu.nature[c]; nat[4 * c + 2] = lieu.lit[c]; }
    q.writeTexture({ texture: this.textures.nature }, nat, { bytesPerRow: 4 * n }, [n, n]);
    // Les 2^niveaux pas d'un tour : leur rang, et le plus lent des niveaux qui avancent à ce pas.
    const rangs = new Uint32Array(32 * 64);
    for (let s = 0; s < 1 << o.niveaux; s++) rangs.set([s, Math.min(o.niveaux, 31 - Math.clz32((s + 1) & -(s + 1)))], s * 64);
    q.writeBuffer(this.T.rangs, 0, rangs);
    this.poserFond(); this.regler(); void z0;
  }

  // ---------------------------------------------------------------- préparation

  private async preparer() {
    const d = this.device, V = GPUShaderStage.COMPUTE, T = this.T;
    const entree = (s: Sorte, binding: number): GPUBindGroupLayoutEntry => ({ binding, visibility: V, ...(
      s === 'u' ? { buffer: { type: 'uniform' } } : s === 'ud' ? { buffer: { type: 'uniform', hasDynamicOffset: true } } : s === 'r' ? { buffer: { type: 'read-only-storage' } } : s === 'w' ? { buffer: { type: 'storage' } }
        : s === 'tf' ? { texture: { sampleType: 'unfilterable-float' } } : s === 'tu' ? { texture: { sampleType: 'uint' } } : { storageTexture: { access: 'write-only', format: 'rgba32float' } }) });
    const dispo = (label: string, ...s: Sorte[]) => d.createBindGroupLayout({ label: `calcul ${label}`, entries: s.map(entree) });
    const D = this.D = {
      avancer: dispo('avancer', 'u', 'w', 'r', 'r', 'r', 'r', 'w', 'r', 'w'), rangs: dispo('rangs', 'ud'), piloter: dispo('piloter', 'u', 'w', 'w', 'w', 'w', 'w', 'r'), voulu: dispo('demande', 'ud'),
      sol: dispo('sol', 'u', 'w', 'r', 'r', 'r', 'r', 'w', 'w', 'w'), poser: dispo('poser', 'u', 'w', 'w', 'w', 'r', 'w', 'r', 'w', 'r'), montrer: dispo('montrer', 'u', 'r', 'r', 'r', 'r', 'r', 'w', 'w', 'tf', 'sf', 'sf'),
      relever: dispo('relever', 'u', 'r', 'r', 'r', 'r', 'w', 'w', 'r', 'tu'),
    };
    const module = (label: string, code: string) => d.createShaderModule({ label: `calcul ${label}`, code });
    const ligne = (m: GPUShaderModule, entryPoint: string, l: GPUBindGroupLayout[], constants?: Record<string, number>) => d.createComputePipelineAsync({ label: `calcul ${entryPoint}`, layout: d.createPipelineLayout({ bindGroupLayouts: l }), compute: { module: m, entryPoint, constants } });
    const mp = module('piloter', PILOTER), mo = module('poser', POSER), lp = [D.piloter, D.voulu];
    const noms = ['avancer', 'debuter', 'piloter', 'classer', 'ordonner', 'arroser', 'reprendre', 'garder', 'creuser', 'montrer', 'relever'] as const;
    const l = await Promise.all([
      ligne(module('avancer', AVANCER), 'avancer', [D.avancer, D.rangs], { ORDRE2: this.o.ordre === 2 ? 1 : 0 }), ligne(mp, 'debuter', lp), ligne(mp, 'piloter', lp), ligne(mp, 'classer', lp), ligne(mp, 'ordonner', lp),
      ligne(module('sol', SOL), 'arroser', [D.sol]), ligne(mo, 'reprendre', [D.poser]), ligne(mo, 'garder', [D.poser]), ligne(mo, 'creuser', [D.poser]),
      ligne(module('montrer', MONTRER), 'montrer', [D.montrer]), ligne(module('relever', RELEVER), 'relever', [D.relever])]);
    this.pl = Object.fromEntries(noms.map((k, i) => [k, l[i]])) as Pipelines;
    const X = this.textures;
    this.G = {
      avancer: this.groupe(D.avancer, T.params, T.etat, T.rugosite, T.tuiles, T.listes, T.pil, T.echange, T.fixes, T.alertes), rangs: this.groupe(D.rangs, { buffer: T.rangs, size: 16 }), voulu: this.groupe(D.voulu, { buffer: T.voulu, size: 48 }),
      piloter: this.groupePilote(), sol: this.groupe(D.sol, T.params, T.etat, T.sol, T.tuiles, T.listes, T.pil, T.bu, T.stat, T.alertes), poser: this.groupe(D.poser, T.params, T.etat, T.depart, T.tuiles, T.fond, T.bu, T.sol, T.stat, T.pil),
      montrer: this.groupe(D.montrer, T.params, T.etat, T.tuiles, T.pil, T.bu, T.sol, T.maxi, T.arrivee, X.fond, X.etat, X.bilan), relever: this.groupe(D.relever, T.params, T.etat, T.tuiles, T.bu, T.sol, T.sommes, T.stat, T.pil, X.nature),
    };
    this.ecrireCourbes(null);
    this.reprendre();
    if (this.o.regime) await this.mettreEnRegime();
  }

  private groupe(layout: GPUBindGroupLayout, ...r: (GPUBuffer | GPUTexture | GPUBufferBinding)[]) {
    return this.device.createBindGroup({ layout, entries: r.map((x, binding) => ({ binding, resource: 'createView' in x ? x.createView() : 'buffer' in x ? x : { buffer: x } })) });
  }
  private groupePilote() { const T = this.T; return this.groupe(this.D.piloter, T.params, T.pil, T.tuiles, T.listes, T.stat, T.alertes, this.courbes); }

  private regler() {
    const { n, pas } = this.lieu.grille, b = new ArrayBuffer(48), f = new Float32Array(b), u = new Uint32Array(b), o = this.o;
    u[0] = n; u[1] = this.nt; f[2] = pas; f[3] = o.cfl; f[4] = o.tourMax; u[5] = o.niveaux; u[6] = this.lieu.entrees.length;
    f[7] = Math.min(1, Math.max(0, this.reglages.humidite)); f[8] = Math.max(0, this.reglages.reseau); u[9] = o.sommeil ? 0 : 2; f[10] = this.tuileCases * 0.03; f[11] = this.versements.vitesse;
    this.device.queue.writeBuffer(this.T.params, 0, b);
  }

  private poserFond() {
    const { n, z0 } = this.lieu.grille, N = n * n, z = new Float32Array(N), r = new Float32Array(N), q = this.device.queue;
    for (let c = 0; c < N; c++) r[c] = this.fond[c] - z0;
    for (let k = 0; k < N; k++) { const c = this.ordre[k]; z[k] = this.sol.murs[c] ? 1e4 : r[c]; }
    q.writeBuffer(this.T.fond, 0, z); q.writeTexture({ texture: this.textures.fond }, r, { bytesPerRow: 4 * n }, [n, n]);
    q.writeBuffer(this.T.fixes, 0, bordures(this.lieu, this.fond) as Float32Array<ArrayBuffer>);
  }

  private ecrireCourbes(f: Forcage | null) {
    const base = (v: number): Courbe => ({ pas: 1, valeurs: new Float32Array([v]) });
    const liste = [f?.pluie ?? { pas: 1, valeurs: new Float32Array(0) }, ...this.lieu.entrees.map((e, i) => (f?.debits[i]?.valeurs.length ? f.debits[i] : base(e.debitBase)))];
    const v = new Float32Array(3 * liste.length + liste.reduce((s, c) => s + c.valeurs.length, 0));
    let o = 3 * liste.length;
    liste.forEach((c, k) => { v.set([o, c.valeurs.length, c.pas * 3600], 3 * k); v.set(c.valeurs, o); o += c.valeurs.length; });
    if (v.byteLength > this.courbes.size) {
      this.courbes.destroy(); this.courbes = this.device.createBuffer({ label: 'calcul courbes', size: v.byteLength * 2, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      this.G.piloter = this.groupePilote();
    }
    this.device.queue.writeBuffer(this.courbes, 0, v);
  }

  private partager() {
    const h = Math.max(this.heure, this.tot.temps / 3600), f = this.forcage;
    const q = this.lieu.entrees.map((e, i) => { const c = f?.debits[i], v = c?.valeurs; if (!c || !v?.length) return e.debitBase; const x = Math.min(v.length - 1, h / c.pas), k = Math.floor(x); return v[k] + (x - k) * ((v[k + 1] ?? v[k]) - v[k]); });
    if (this.versements.partager(q, this.fond)) { this.device.queue.writeBuffer(this.T.fixes, 64 * this.lieu.grille.n, this.versements.valeurs as Float32Array<ArrayBuffer>); this.regler(); }
  }

  // ---------------------------------------------------------------- la demande

  /** Pluie, débits, humidité de départ (0 à 1), réseau pluvial (mm/h). Prend effet au prochain pas ; l'heure ne change pas. */
  forcer(f: Forcage, r: { humidite: number; reseau: number }) {
    this.forcage = f; this.reglages = { ...r }; this.aMontrer = this.aPresenter = true;
    this.regler(); this.ecrireCourbes(f); this.partager();
  }

  /** Retour à l'heure 0, immédiat : l'état de la rivière à son régime ordinaire est gardé depuis la création. */
  reprendre() {
    const enc = this.device.createCommandEncoder({ label: 'calcul reprendre' }), nt = this.nt;
    this.epoque++; this.heure = 0; this.recents = []; this.bornes.fill(this.tuileCases); this.tot = { temps: 0, pas: 0, pluie: 0, entre: 0, sorti: 0, reseau: 0, stock0: NaN, inondeMax: 0, dernier: null };
    Object.assign(this.diagnostic, { plafonnees: 0, negatives: 0, volumeCree: 0, illisibles: 0, refuses: 0, erreur: 0 });
    this.partager(); this.vider(enc);
    const p = enc.beginComputePass({ label: 'calcul reprendre' });
    p.setPipeline(this.pl.reprendre); p.setBindGroup(0, this.G.poser); p.dispatchWorkgroups(nt, nt);
    this.debuter(p, 0, 1); this.montrer(p); p.end();
    const r = this.relever(enc);
    this.device.queue.submit([enc.finish()]);
    if (r) void this.lire(r);
  }

  ouvrages(liste: Ouvrage[]) {
    this.fond = liste.length ? modeler(this.lieu.grille, this.sol.fond, this.sol.murs, liste) : this.sol.fond;
    this.poserFond();
    const enc = this.device.createCommandEncoder({ label: 'calcul ouvrages' }), p = enc.beginComputePass();
    p.setPipeline(this.pl.creuser); p.setBindGroup(0, this.G.poser); p.dispatchWorkgroups(this.nt, this.nt);
    this.debuter(p, 0, 2); this.montrer(p); p.end();
    this.device.queue.submit([enc.finish()]);
  }

  // ---------------------------------------------------------------- le calcul

  /**
   * Ajoute à `enc` de quoi avancer d'au plus `secondesVoulues`, sans dépasser environ `budgetMs` de GPU, et met les
   * textures à jour. `enc` doit être envoyé dans la même tâche (avant de rendre la main).
   */
  avancer(enc: GPUCommandEncoder, o: { secondesVoulues: number; budgetMs: number }) {
    if (this.fini) return;
    for (const x of this.aLire.splice(0)) void x.faire();
    if (!(o.secondesVoulues > 0) && !this.aMontrer) return;   // en pause, rien à refaire
    this.aMontrer = false;
    this.partager();
    const veut = Math.max(0, o.secondesVoulues), d = this.diagnostic;
    // Inutile d'encoder dix tours quand un seul couvre la demande.
    const utile = d.dureeTour > 0 ? Math.ceil(1.3 * veut / d.dureeTour) + 1 : TOURS_MAX, tours = veut > 0 ? this.cadence.tours(o.budgetMs, Math.min(TOURS_MAX, utile)) : 0;
    d.coutTour = this.cadence.cout;
    this.encoder(enc, veut, tours);
    if (tours) this.prendrePouls(enc);
    if (tours) this.cadence.mesurer(this.device.queue, tours);
    const t = performance.now();
    if (t - this.dernierReleve > 250) {
      const r = this.relever(enc);
      if (r) { this.dernierReleve = t; this.plusTard(r, () => this.lire(r)); }
    }
  }

  private encoder(enc: GPUCommandEncoder, secondes: number, tours: number) {
    const p = enc.beginComputePass({ label: 'calcul' }), { pl, G, o, bornes: B } = this;
    // Le forçage vient de changer : chaque tuile redit sa vitesse avant le premier pas.
    this.debuter(p, secondes, this.aPresenter ? 2 : 0); this.aPresenter = false;
    for (let k = 0; k < tours; k++) {
      p.setBindGroup(0, G.piloter);
      p.setPipeline(pl.piloter); p.dispatchWorkgroups(1); p.setPipeline(pl.classer); p.dispatchWorkgroups(Math.ceil(this.nt / 8), Math.ceil(this.nt / 8)); p.setPipeline(pl.ordonner); p.dispatchWorkgroups(1);
      p.setPipeline(pl.avancer); p.setBindGroup(0, G.avancer);
      for (let s = 0; s < 1 << o.niveaux; s++) { p.setBindGroup(1, G.rangs, [s * 256]); p.dispatchWorkgroups(B[Math.min(o.niveaux, 31 - Math.clz32((s + 1) & -(s + 1)))]); }
      this.arroser(p, B[5]);
      p.setBindGroup(1, G.voulu, [this.tour * 256]);
    }
    this.montrer(p); p.end();
  }

  private debuter(p: GPUComputePassEncoder, secondes: number, neuf: 0 | 1 | 2) {
    this.tour = (this.tour + 1) % CASES_VOULU;
    const b = new ArrayBuffer(48); new Float32Array(b)[0] = secondes; new Uint32Array(b)[1] = neuf; new Uint32Array(b).set(this.bornes, 4);
    this.device.queue.writeBuffer(this.T.voulu, this.tour * 256, b);
    p.setPipeline(this.pl.debuter); p.setBindGroup(0, this.G.piloter); p.setBindGroup(1, this.G.voulu, [this.tour * 256]); p.dispatchWorkgroups(1);
    if (neuf) this.arroser(p, this.tuileCases);
  }
  private arroser(p: GPUComputePassEncoder, tuiles: number) { p.setPipeline(this.pl.arroser); p.setBindGroup(0, this.G.sol); p.dispatchWorkgroups(tuiles); }
  private montrer(p: GPUComputePassEncoder) { p.setPipeline(this.pl.montrer); p.setBindGroup(0, this.G.montrer); p.dispatchWorkgroups(this.nt, this.nt); }

  /** Remet les cumuls à zéro (ils viennent d'être copiés, ou on repart de l'heure 0). */
  private vider(enc: GPUCommandEncoder) {
    enc.clearBuffer(this.T.pil, 32, 20); enc.clearBuffer(this.T.pil, 96); enc.clearBuffer(this.T.alertes, 4, 28); enc.clearBuffer(this.T.echange, 0, 16 * this.lieu.grille.n);
  }

  private relever(enc: GPUCommandEncoder): Relecture | null {
    const T = this.T, bord = 16 * this.lieu.grille.n, somme = T.sommes.size, taille = T.pil.size + 32 + bord + somme;
    let r = this.relectures.find((x) => x.libre);
    if (!r) { if (this.relectures.length >= 6) return null; r = { b: this.device.createBuffer({ label: 'calcul relevé', size: taille, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), libre: true, epoque: 0 }; this.relectures.push(r); }
    r.libre = false; r.epoque = this.epoque;
    const p = enc.beginComputePass({ label: 'calcul relevé' }); p.setPipeline(this.pl.relever); p.setBindGroup(0, this.G.relever); p.dispatchWorkgroups(this.nt, this.nt); p.end();
    let o = 0;
    for (const [b, s] of [[T.pil, T.pil.size], [T.alertes, 32], [T.echange, bord], [T.sommes, somme]] as const) { enc.copyBufferToBuffer(b, 0, r.b, o, s); o += s; }
    this.vider(enc);
    return r;
  }

  /** Quelques mots du GPU à chaque image : l'heure, et combien de tuiles il a fallu. */
  private ecouter(f: Float32Array, u: Uint32Array) {
    this.heure = (f[4] + f[5]) / 3600;
    const v = u.slice(16, 22); if (!v[4]) return;
    if (this.recents.push(v) > 6) this.recents.shift();
    if (u[22]) this.diagnostic.refuses += u[22];
    for (let k = 0; k < 6; k++) this.bornes[k] = Math.min(this.tuileCases, Math.ceil((u[22] ? 1.6 : 1.25) * Math.max(...this.recents.map((r) => r[k]))) + 24);
  }
  private prendrePouls(enc: GPUCommandEncoder) {
    let r = this.pouls.find((x) => x.libre);
    if (!r) { if (this.pouls.length >= 8) return; r = { b: this.device.createBuffer({ label: 'calcul pouls', size: 96, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), libre: true, epoque: 0 }; this.pouls.push(r); }
    r.libre = false; r.epoque = this.epoque; enc.copyBufferToBuffer(this.T.pil, 0, r.b, 0, 96); this.plusTard(r, async () => {
      try { await r.b.mapAsync(GPUMapMode.READ); } catch { return; }
      if (!this.fini && r.epoque === this.epoque) { const f = new Float32Array(r.b.getMappedRange()); this.ecouter(f, new Uint32Array(f.buffer)); }
      r.b.unmap(); r.libre = true;
    });
  }
  /** Relit après l'envoi, que l'on ne voit pas : au plus tard à la demande suivante, sinon dès que la page a rendu la main. */
  private plusTard(r: Relecture, faire: () => Promise<unknown>) {
    const x = { r, faire }; this.aLire.push(x);
    setTimeout(() => { const i = this.aLire.indexOf(x); if (i >= 0) { this.aLire.splice(i, 1); void faire(); } }, 4);
  }

  private async lire(r: Relecture): Promise<Mesures | null> {
    try { await r.b.mapAsync(GPUMapMode.READ); } catch { return null; }
    if (this.fini || r.epoque !== this.epoque) { r.b.unmap(); r.libre = true; return null; }
    const f = new Float32Array(r.b.getMappedRange()), u = new Uint32Array(f.buffer), { n, pas } = this.lieu.grille, a = pas * pas, t = this.tot, d = this.diagnostic;
    this.ecouter(f, u);
    const chute = f[8], dt = f[9], np = u[10], tuiles = u[11], tours = u[12];
    let entre = 0, dehors = 0;
    for (let k = 0; k < this.lieu.entrees.length; k++) entre += f[24 + 4 * k + 1];
    const oa = this.T.pil.size / 4, ob = oa + 8, os = ob + 4 * n;
    for (let k = 0; k < 4 * n; k++) { const v = f[ob + k]; if (v < 0) entre -= v; else dehors += v; }   // la mer peut aussi entrer
    let stock = 0, bue = 0, inonde = 0, hm = 0, vm = 0, reseau = 0, attend = 0;
    for (let k = 0, i = os; k < this.tuileCases; k++, i += SOMMES) { stock += f[i]; bue += f[i + 1]; inonde += f[i + 2]; hm = Math.max(hm, f[i + 3]); vm = Math.max(vm, f[i + 4]); reseau += f[i + 5]; attend += f[i + 6] * this.gains[k]; }
    d.negatives += u[oa + 1]; d.volumeCree += u[oa + 2] * 1e-6 * a; d.plafonnees += u[oa + 3]; d.illisibles += u[oa + 4];
    if (np) { d.actives = tuiles / np; d.dureeTour = dt / tours; }
    r.b.unmap(); r.libre = true;
    t.temps += dt; t.pas += np; t.pluie += chute; t.entre += entre; t.sorti += dehors; t.reseau += reseau * a;
    stock *= a;
    if (Number.isNaN(t.stock0)) t.stock0 = stock;
    t.inondeMax = Math.max(t.inondeMax, inonde * a);
    const v = { tombe: (t.pluie * this.surfacePluie - attend * a) / 1000, infiltre: bue * a / 1000, reseau: t.reseau, entre: t.entre, sorti: t.sorti, stocke: stock - t.stock0 };
    d.erreur = (v.tombe + v.entre - v.infiltre - v.reseau - v.sorti - v.stocke) / Math.max(1e-9, v.tombe + v.entre, t.stock0);
    const m: Mesures = { temps: t.temps / 3600, dt: np ? dt / np : 0, pas: t.pas, volumes: v, inonde: inonde * a, inondeMax: t.inondeMax, hauteurMax: hm, vitesseMax: vm, sortie: dt > 0 ? dehors / dt : t.dernier?.sortie ?? 0 };
    t.dernier = m; this.surMesures?.(m);
    return m;
  }

  /**
   * Avance d'exactement `secondes`, hors de toute image (mise en régime, essais). `msParEnvoi` borne chaque envoi : la
   * carte, sur le même GPU, se dessine entre deux. Rend le dernier relevé.
   */
  async simuler(secondes: number, msParEnvoi = 12, continuer?: (m: Mesures) => boolean): Promise<Mesures | null> {
    const but = this.tot.temps + secondes; let m: Mesures | null = null;
    while (!this.fini) {
      const reste = but - this.tot.temps;
      if (reste <= 1e-4 * Math.max(1, secondes) * 0.1) break;
      const enc = this.device.createCommandEncoder({ label: 'calcul envoi' }), tours = this.cadence.tours(msParEnvoi, TOURS_MAX);
      this.partager(); this.encoder(enc, reste, tours);
      const r = this.relever(enc);
      this.device.queue.submit([enc.finish()]);
      this.cadence.mesurer(this.device.queue, tours);
      if (r) m = await this.lire(r); else await this.device.queue.onSubmittedWorkDone();
      if (m && continuer && !continuer(m)) break;
    }
    return m;
  }

  /** Laisse couler le débit ordinaire jusqu'à ce qu'il en sorte autant qu'il en entre, puis en fait l'heure 0. */
  private async mettreEnRegime() {
    const t0 = performance.now(), Q = this.lieu.entrees.reduce((s, e) => s + e.debitBase, 0);
    let avant = NaN, temps = 0, calmes = 0;
    await this.simuler(4 * 3600, 25, (m) => {
      const dt = (m.temps - temps) * 3600, dv = Math.abs(m.volumes.stocke - avant); if (dt < 20) return performance.now() - t0 < 4000;
      if (dv < 0.03 * Math.max(Q, 0.02) * dt && m.temps > 0.05) calmes++; else calmes = 0;
      avant = m.volumes.stocke; temps = m.temps;
      return calmes < 3 && performance.now() - t0 < 4000;
    });
    this.regime = { simule: this.tot.temps, reel: performance.now() - t0 };
    if (this.fini) return;
    const enc = this.device.createCommandEncoder(), p = enc.beginComputePass();
    p.setPipeline(this.pl.garder); p.setBindGroup(0, this.G.poser); p.dispatchWorkgroups(this.nt, this.nt); p.end();
    this.device.queue.submit([enc.finish()]);
    this.reprendre();
  }

  // ---------------------------------------------------------------- les réponses

  mesures(): Mesures | null { return this.tot.dernier; }

  async sonder(x: number, y: number): Promise<Sonde | null> {
    const g = this.lieu.grille, i = Math.floor((x - g.x0) / g.pas), j = Math.floor((y - g.y0) / g.pas);
    if (this.fini || !(i >= 0 && j >= 0 && i < g.n && j < g.n)) return null;
    const v = await this.copier(512, (enc, b) => { [this.textures.etat, this.textures.bilan].forEach((texture, k) => enc.copyTextureToBuffer({ texture, origin: [i, j] }, { buffer: b, offset: 256 * k, bytesPerRow: 256 }, [1, 1])); });
    if (!v) return null;
    const h = v[0], sec = h < 1e-3;
    return { hauteur: h, vitesse: sec ? 0 : Math.hypot(v[1], v[2]) / h, infiltre: v[64], reserve: v[65], hauteurMax: v[66], arrivee: v[67] < 0 ? NaN : v[67] };
  }

  /** La hauteur la plus forte vue depuis l'heure 0, dans l'ordre des cases du lieu (m). */
  async hauteursMax(): Promise<Float32Array> {
    const v = await this.copier(this.T.maxi.size, (enc, b) => enc.copyBufferToBuffer(this.T.maxi, 0, b, 0, b.size));
    return v ?? new Float32Array(this.lieu.grille.n ** 2);
  }

  /**
   * Par bâtiment : 0 non, 1 plus de 10 cm, 2 plus de 50 cm, 3 plus de 1 m, au plus fort depuis l'heure 0. L'eau doit avoir
   * mouillé un tiers du pourtour, ou 20 m de façade, et venir d'une vraie étendue : pas d'une flaque au pied d'un mur.
   */
  async touches(): Promise<Uint8Array> {
    const l = this.lieu, out = new Uint8Array(l.batiments.length);
    if (!out.length || this.fini) return out;
    return toucher(l, await this.hauteursMax());
  }

  private async copier(taille: number, faire: (enc: GPUCommandEncoder, b: GPUBuffer) => void): Promise<Float32Array | null> {
    if (this.fini) return null;
    const b = this.device.createBuffer({ label: 'calcul lecture', size: taille, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), enc = this.device.createCommandEncoder();
    try {
      faire(enc, b); this.device.queue.submit([enc.finish()]);
      await b.mapAsync(GPUMapMode.READ);
      return new Float32Array(b.getMappedRange()).slice();
    } catch { return null; } finally { b.destroy(); }
  }

  detruire() {
    this.fini = true; this.surMesures = undefined;
    for (const b of Object.values(this.T)) b.destroy();
    for (const t of Object.values(this.textures) as GPUTexture[]) t.destroy();
    this.courbes.destroy();
    for (const r of [...this.relectures, ...this.pouls]) r.b.destroy();
  }
}

/** Deux nombres en demi-précision dans un mot, comme `pack2x16float`. */
function deuxDemis() {
  const f = new Float32Array(1), u = new Uint32Array(f.buffer);
  const un = (v: number) => {
    f[0] = Math.max(0, Number.isFinite(v) ? v : 0); const x = u[0], e = (x >>> 23) - 112, m = x & 0x7fffff;
    if (e >= 31) return 0x7bff;
    if (e <= 0) return e < -10 ? 0 : ((m | 0x800000) >> (14 - e)) + (((m | 0x800000) >> (13 - e)) & 1);
    return (e << 10) + (m >> 13) + ((m >> 12) & 1);
  };
  const lire = (w: number) => { const h = w & 0x7fff, e = h >> 10, m = h & 1023; return e ? 2 ** (e - 15) * (1 + m / 1024) : m * 2 ** -24; };
  return Object.assign((a: number, b: number) => un(a) | (un(b) << 16), { lire });
}
