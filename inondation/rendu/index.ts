// Le rendu de l'inondation : la carte sous l'orage, l'eau qui monte. La page règle `vue`, `meteo` et `options`,
// branche le solveur sur `avantImage`, et n'a rien d'autre à appeler. Tant que les shaders se compilent (une
// seconde), la carte se voit seule ; `pret` dit quand l'image est complète.

import type { DouarMap } from '@parcelx/douar';
import type { Lieu, Meteo, Passe, TexturesEau, Vue } from '../types';
import { Champs, pipelinesChamps } from './champs';
import { Courants } from './courants';
import { Image } from './image';
import { Moteur } from './moteur';
import { PluieVisible } from './pluie';
import { Sobre } from './sobre';
import { FLUIDE, ORAGE } from './theme';

export { PALETTES, TEINTES, TOUCHES, type Palier } from './palettes';
export { FLUIDE, ORAGE };
export { VUE_WGSL } from './moteur';

const VUES: Vue[] = ['eau', 'hauteur', 'vitesse', 'sol'];

export class Rendu {
  vue: Vue = 'eau';
  meteo: Meteo = { intensite: 0, nuages: 0.5, mouille: 0 };
  options: { pluie: boolean; courants: boolean; qualite: 'fluide' | 'belle' } = { pluie: true, courants: true, qualite: 'belle' };
  /** Le solveur avance ici, sur le même encodeur, avant les passes. */
  avantImage?: (enc: GPUCommandEncoder, dt: number) => void;
  readonly pret: Promise<void>;
  /** Le moteur de rendu : pour y ajouter une passe à soi (`moteur.ajouter`), ou mesurer (`moteur.mesurer`). */
  readonly moteur: Moteur;
  private image: Image | null = null;
  private courants: Courants | null = null;
  private pluie: PluieVisible | null = null;
  private attente: { lieu: Lieu; textures: TexturesEau } | null = null;
  private masque: Uint8Array | null = null;
  private fini = false;
  private rues = true;
  private sobre: Sobre;

  constructor(readonly map: DouarMap) {
    const m = this.moteur = new Moteur(map);
    // Les tuiles bornées à la zone, le cercle de la carte n'a plus à être court : il doit seulement la couvrir de partout.
    this.sobre = new Sobre(map);
    if (this.sobre.pris) map.set({ viewDistance: 6000, buildingsRadius: 6000, vegetationRadius: 6000, roadsRadius: 6000 });
    m.avantImage = (enc, dt) => this.avantImage?.(enc, dt);
    m.surImage = (dt) => this.suivre(dt);
    this.pret = this.preparer();
  }

  private async preparer() {
    const m = this.moteur, pc = await pipelinesChamps(m), [image, courants, pluie] = await Promise.all([Image.creer(m, pc), Courants.creer(m, pc.lineaire), PluieVisible.creer(m)]);
    if (this.fini) { for (const p of [image, courants, pluie]) p.detruire(); return; }
    this.image = image; this.courants = courants; this.pluie = pluie;
    m.ajouter('image', image); m.ajouter('courants', courants); m.ajouter('pluie', pluie);
    if (this.attente) this.charger(this.attente.lieu, this.attente.textures);
  }

  /** Un nouveau lieu et les textures de son calcul. L'ancien masque officiel est oublié. */
  charger(lieu: Lieu, textures: TexturesEau) {
    if (this.attente?.lieu !== lieu) this.masque = null;
    this.attente = { lieu, textures };
    if (!this.image) return;
    const c = new Champs(this.moteur, this.image.pc, lieu, textures);
    this.moteur.grille = lieu.grille;
    this.image.brancher(c); this.courants!.brancher(c);
    if (this.masque) this.image.masque(this.masque);
  }

  /** La zone inondable officielle (1 par case), contour et hachures drapés ; null la retire. */
  officiel(masque: Uint8Array | null) { this.masque = masque; this.image?.masque(masque); }

  /** Ajoute une passe de la page, dessinée par-dessus l'eau. */
  ajouter(nom: string, p: Passe) { this.moteur.ajouter(nom, p); }

  /** À chaque image : ce que la page a réglé, adouci pour que rien ne saute. */
  private suivre(dt: number) {
    const e = this.moteur.etat, k = 1 - Math.exp(-dt * 3), vers = (a: number, b: number, q = k) => (Math.abs(b - a) < 1e-3 ? b : a + (b - a) * q);
    e.intensite = vers(e.intensite, Math.max(0, this.meteo.intensite)); e.nuages = vers(e.nuages, this.meteo.nuages); e.mouille = vers(e.mouille, this.meteo.mouille);
    // L'ancienne vue d'analyse reste celle du shader le temps du fondu vers l'eau.
    if (this.vue !== 'eau') e.vue = VUES.indexOf(this.vue);
    e.analyse = vers(e.analyse, this.vue === 'eau' ? 0 : 1, 1 - Math.exp(-dt * 9));
    e.belle = this.options.qualite === 'belle';
    // Un écran très dense n'apporte rien à la brume et à l'eau : plafond en pixels par pixel CSS.
    const dpr = this.map.canvas.width / Math.max(1, this.map.canvas.clientWidth);
    this.moteur.finesse = Math.min(1, (e.belle ? 1.5 : 1) / dpr);
    // Regardés à plat, les noms de rue peints au sol ne sont plus que des tirets posés sur les arbres.
    const plongee = -this.map.camera.basis().fwd[2], rues = plongee > (this.rues ? 0.40 : 0.46);
    if (rues !== this.rues) { this.rues = rues; this.map.set({ labelKinds: rues ? ORAGE.settings!.labelKinds : ORAGE.settings!.labelKinds!.filter((x) => x !== 'street') }); }
    this.sobre.suivre(this.moteur.grille);
    if (this.courants) this.courants.visible = this.options.courants;
    if (this.pluie) this.pluie.visible = this.options.pluie && e.analyse < 0.5;
  }

  detruire() { this.fini = true; this.sobre.detruire(); this.moteur.detruire(); }
}
