// Les contrats entre les modules de l'exemple « Ski ». Aucun code ici, que des formes et des codes.
//
// REPÈRES (à respecter partout) :
//   - le monde : Lambert 93 (x est, y nord, mètres) et altitude IGN69 (z, mètres), en nombres JavaScript (f64) ;
//   - le GPU ne voit que des positions LOCALES À LA STATION : (x - station.x0, y - station.y0, z). Au plus 30 km :
//     le f32 y garde moins d'un centimètre. Position relative à la caméra = locale + V.ancre.xyz (voir moteur.ts) ;
//   - unités : mètres, secondes, degrés pour les caps (depuis le nord, sens horaire) et les pentes.
//
// BUDGET (un téléphone d'abord ; il passe avant toute idée d'effet) :
//   - jamais d'ortho ni de coloration « carte », jamais la couche d'eau : chaque tuile jamais vue coûte à l'IGN ;
//   - une image complète, carte comprise : 16 ms sur un ordinateur, 33 ms sur un téléphone moyen. Nos passes réunies :
//     4 ms au plus sur un téléphone, une seule passe plein écran ;
//   - rien ne bouge, rien ne se dessine : une passe animée le dit par `anime`, et s'arrête en mode sobre ;
//   - pas d'allocation par image (ni tableau, ni objet, ni bind group) ; mémoire GPU de nos passes : 48 Mo au plus.

import type { DouarMap } from '@parcelx/douar';

export type V2 = [number, number];
export type V3 = [number, number, number];

// ---------------------------------------------------------------- codes (les mêmes que outils/stations.mjs)
/** -1 inconnue, 0 verte, 1 bleue, 2 rouge, 3 noire, 4 hors-piste balisé (itinéraire non damé). */
export type Couleur = -1 | 0 | 1 | 2 | 3 | 4;
export const COULEURS = ['verte', 'bleue', 'rouge', 'noire', 'itinéraire'] as const;
/** Rang = code. */
export const USAGES = ['alpin', 'fond', 'rando', 'pieton', 'luge', 'liaison', 'snowpark', 'jardin'] as const;
export type Usage = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
/** Rang = code. */
export const REMONTEES = ['télécabine', 'téléphérique', 'télésiège', 'télémix', 'funiculaire', 'téléski', 'fil neige', 'tapis'] as const;
export type TypeRemontee = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

// ---------------------------------------------------------------- une station (donnees/)
/** Une ligne de `stations/index.json`. */
export interface Fiche {
  slug: string; nom: string; dep: string;
  alt: [number, number];
  /** Kilomètres de pistes alpines, de fond. */
  km: number; fond: number;
  /** Pistes nommées : vertes, bleues, rouges, noires. */
  couleurs: [number, number, number, number];
  /** Remontées. */
  rm: number;
  centre: V2;            // lon, lat
  /** Domaines reliés qui la contiennent (slugs). */
  dans: string[];
  aussi: string[];
}
interface Trace {
  /** Rang dans son tableau. */
  i: number;
  id: string;
  nom: string;           // jamais vide : « Piste bleue », « Télésiège » sans nom
  nomme: boolean;
  /** x, y, z à la suite, Lambert 93 et RGE ALTI. */
  ligne: Float64Array;
  /** Distance au sol depuis le départ, par sommet (m). */
  cum: Float64Array;
  longueur: number;
  haut: number; bas: number;
}
/** Une piste, dans le sens de la descente (alpin) ou de la donnée (le reste). */
export interface Piste extends Trace {
  sorte: 'piste';
  couleur: Couleur; usage: Usage; ref: string;
  sensUnique: boolean;
  damee: boolean; eclairee: boolean; canons: boolean;
  /** Pentes (degrés) : moyenne, et la plus forte sur 60 m. */
  pente: number; penteMax: number;
}
/** Une remontée, du bas vers le haut. */
export interface Remontee extends Trace {
  sorte: 'remontee';
  type: TypeRemontee;
  /** Personnes par heure, places par véhicule, minutes ; 0 = inconnu. */
  debit: number; places: number; duree: number;
}
/** Une piste dessinée en surface (front de neige, large champ) : des anneaux, Lambert 93, x, y à la suite. */
export interface Aire { couleur: Couleur; usage: Usage; nom: string; anneaux: Float64Array[] }
/** Forêt : 1 = arbres. Rangée 0 au NORD ; texel (i, j) couvre x0 + i*pas, y0 + (h-1-j)*pas. */
export interface Foret { x0: number; y0: number; l: number; h: number; pas: number; image: ImageBitmap }
export interface Station extends Fiche {
  /** Coin sud-ouest du carré local, et sa taille (m) : pistes, remontées et 1,2 km de marge. */
  x0: number; y0: number; largeur: number; hauteur: number;
  /** ouest, sud, est, nord (WGS84), sans marge. */
  emprise: [number, number, number, number];
  site: string;
  foret: Foret;
  pistes: Piste[]; aires: Aire[]; remontees: Remontee[];
}
export type Objet = Piste | Remontee;

// ---------------------------------------------------------------- le rendu
export interface Cadre { temps: number; dt: number; largeur: number; hauteur: number; dpr: number; oeil: V3 }
/** Ce qui se dessine sur le second canevas. Une passe ne crée rien pendant l'image. */
export interface Passe {
  visible: boolean;
  /** Vrai : veut une nouvelle image même si la caméra est immobile. Relu à chaque image. */
  readonly anime?: boolean;
  preparer?(c: Cadre, enc: GPUCommandEncoder): void;
  dessiner?(c: Cadre, p: GPURenderPassEncoder): void;
  detruire(): void;
}
/** L'aspect, commun à toutes les passes, lu par les shaders dans `Vue`. */
export interface Aspect {
  /** 0 jour, 1 nuit. */
  nuit: number;
  /** Flocons : 0 aucun, 1 tempête. */
  neige: number;
  /** Vecteur du vent, m/s, vers où il souffle (est, nord). */
  vent: V2;
  /** Azimut (depuis le nord, horaire) et hauteur du soleil, degrés. */
  soleil: V2;
  /** Zones de plus de 30° teintées (jaune 30, orange 35, rouge 40, violet 45). */
  pentes: boolean;
  /** Bits par couleur (0 à 4 ; bit 5 : inconnue) et par usage affichés. */
  couleurs: number; usages: number;
  /** Rang de la piste ou de la remontée choisie, -1 sinon. */
  piste: number; remontee: number;
  /** Sobre : ni flocon, ni cabine, ni chevron qui bouge. Une image seulement quand la vue change. */
  sobre: boolean;
}

// ---------------------------------------------------------------- la navigation
export type SorteTroncon = 'piste' | 'remontee' | 'liaison';
export interface Troncon {
  sorte: SorteTroncon;
  /** Rang dans `station.pistes` ou `station.remontees` ; -1 pour une liaison à skis entre deux pistes. */
  i: number;
  nom: string; couleur: Couleur;
  ligne: Float64Array;   // x, y, z
  longueur: number;
  /** Positif en montant. */
  denivele: number;
  /** Secondes : ski tranquille, remontée et son attente. */
  duree: number;
}
export interface Trajet { ligne: Float64Array; troncons: Troncon[]; longueur: number; descente: number; montee: number; duree: number; couleurMax: Couleur }
/** Où en est le skieur, à chaque mesure GPS (ou simulée). */
export interface Position {
  /** Mesure brute, puis position affichée : lissée, collée à la piste quand on est dessus. */
  brute: V2; point: V2;
  /** Altitude du terrain, sinon du GPS ; null si inconnue. */
  z: number | null;
  precision: number;
  /** Cap du mouvement ou de la boussole (degrés) ; null à l'arrêt sans boussole. */
  cap: number | null;
  vitesse: number;       // m/s
  /** Ce sur quoi on est. */
  sur: { sorte: 'piste' | 'remontee'; i: number; distance: number; /** m depuis le départ */ abscisse: number } | null;
  instant: number;       // ms
  simulee: boolean;
}
export interface Sortie {
  debut: number; fin: number | null;
  /** Mètres descendus à skis, dénivelé descendu, vitesse la plus haute (m/s), descentes, secondes à skis et en remontée. */
  distance: number; denivele: number; vitesseMax: number; descentes: number; tempsSki: number; tempsRemontee: number;
  parCouleur: [number, number, number, number, number];
}


/** Ce que tout le monde partage. */
export interface Scene { map: DouarMap; station: Station; aspect: Aspect; /** 0 téléphone modeste, 1 téléphone, 2 ordinateur */ niveau: 0 | 1 | 2 }

// ---------------------------------------------------------------- l'interface (interface/), branchée par main.ts
export type Choix = Objet | null;
export type EtatGps = 'eteint' | 'cherche' | 'actif' | 'refuse' | 'absent' | 'loin';
export interface ReglagesTrajet { /** 0 à 3 : jamais plus difficile */ couleurMax: 0 | 1 | 2 | 3; /** éviter les téléskis */ sansTeleski: boolean }
/** Ce que l'interface demande à la page. */
export interface Actions {
  chercher(texte: string): Promise<{ fiche: Fiche; par: string }[]>;
  ouvrir(slug: string): Promise<void>;
  /** Choisir (fiche ouverte, tracé mis en avant, caméra dessus) ou lâcher (null). */
  choisir(o: Choix): void;
  /** Chercher une piste ou une remontée de la station ouverte. */
  chercherObjet(texte: string): Objet[];
  vueEnsemble(): void;
  /** Le nord en haut, puis la vue de dessus, puis la vue de trois quarts. */
  boussole(): void;
  gps(actif: boolean): void;
  /** La caméra suit le skieur (cap vers le haut), ou reste libre. */
  suivre(actif: boolean): void;
  /** Départ : 'moi' ou un objet. Rend null si rien n'y mène avec ces réglages. */
  itineraire(depart: 'moi' | Objet, arrivee: Objet, r: ReglagesTrajet): Trajet | null;
  /** Pourquoi `itineraire` a rendu null, en une phrase. */
  raison(depart: 'moi' | Objet, arrivee: Objet, r: ReglagesTrajet): string;
  arreterTrajet(): void;
  /** Descendre une piste ou un trajet à la première personne (sans GPS) ; false l'arrête. */
  survoler(quoi: Objet | Trajet | false): void;
  sortie(marche: boolean): void;
  exporterSortie(): void;
  aspect(a: Partial<Aspect>): void;
  /** Heure du jour affichée, 0 à 24 : place le soleil et la nuit. */
  heure(h: number): void;
}
export interface Guidage { troncon: Troncon; suivant: Troncon | null; /** m avant la fin du tronçon */ reste: number; resteTotal: number; dureeReste: number; horsTrajet: boolean; arrive: boolean }
/** Ce que la page dit à l'interface. */
export interface Interface {
  chargement(quoi: string | null, part?: number): void;
  station(s: Station | null): void;
  choix(o: Choix): void;
  position(p: Position | null, gps: EtatGps): void;
  suivi(actif: boolean): void;
  trajet(t: Trajet | null): void;
  guidage(g: Guidage | null): void;
  sortie(s: Sortie | null): void;
  survol(actif: boolean, vitesse?: number, altitude?: number, avance?: number): void;
  /** Cap de la caméra, pour la boussole. Appelé à chaque image : ne toucher au DOM que s'il change. */
  cap(degres: number): void;
  message(texte: string, sorte?: 'info' | 'erreur'): void;
  /** WebGPU absent, clé refusée, réseau coupé au départ. */
  panne(titre: string, texte: string): void;
}
