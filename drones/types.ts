// Les contrats entre les modules de l'exemple « Drones ». Aucun code ici, que des formes.
//
// REPÈRES (à respecter partout) :
//   - le monde : Lambert 93 (x est, y nord, mètres) et altitude IGN69 (z, mètres). Nombres JavaScript (f64) ;
//   - le GPU ne voit jamais de Lambert 93 (f32 trop court) : des positions LOCALES à la grille, soit
//     [x - grille.x0, y - grille.y0, z - grille.z0], ou relatives à la caméra ;
//   - un drone : +x à droite, +y vers l'avant, +z vers le haut, en mètres, origine au centre de gravité ;
//   - cap en degrés, 0 = nord, 90 = est. Tangage positif = nez vers le haut. Roulis positif = penche à droite.

export type V3 = [number, number, number];
export type V2 = [number, number];

// ---------------------------------------------------------------- le monde (monde/)

/**
 * Le volume de la zone, en voxels : la distance de chaque point à l'obstacle le plus proche (sol, bâti,
 * arbre, câble, pylône…), lue dans le LiDAR HD. Indice = k * ny * nx + j * nx + i, i vers l'est, j vers le
 * NORD, k vers le haut : l'ordre d'une texture 3D. Le centre du voxel (i, j, k) est à
 * (x0 + (i + 0.5) * pas, y0 + (j + 0.5) * pas, z0 + (k + 0.5) * pasZ).
 */
export interface Grille {
  x0: number; y0: number; z0: number;
  nx: number; ny: number; nz: number;
  pas: number; pasZ: number;
  /** Distance en quarts de mètre : 0 = occupé, 255 = 63,75 m ou plus. */
  dist: Uint8Array;
}

/** Ce que porte un obstacle : classe la plus haute d'une colonne, ou d'un point. */
export const NATURE = { sol: 0, vegetation: 1, bati: 2, sursol: 3, pont: 4, eau: 5, decouvert: 6 } as const;
export type Nature = (typeof NATURE)[keyof typeof NATURE];

export interface Batiment {
  /** Identifiant BD TOPO quand il est connu, sinon un numéro. */
  id: string;
  /** Anneaux extérieurs en Lambert 93, altitudes du sol et du toit. */
  polygones: { anneau: V2[]; sol: number; toit: number }[];
}

/** Une boîte de voxels [i0, j0, k0, i1, j1, k1], bornes hautes exclues. */
export type Boite = [number, number, number, number, number, number];

export interface Monde {
  grille: Grille;
  /** Altitude du sol nu (m), une par colonne de la grille : indice j * nx + i. Jamais NaN (trous comblés). */
  sol: Float32Array;
  /** Altitude du dessus de tout (sol, toit, cime, câble), même indice. */
  dessus: Float32Array;
  /** `Nature` du dessus de chaque colonne. */
  nature: Uint8Array;
  batiments: Batiment[];
  /**
   * Les points LiDAR du sursol (végétation, bâti, câbles…), locaux à la grille : x, y, z, nature. Pour
   * l'affichage et les mesures ; au plus deux millions de points.
   */
  points: Float32Array;
  /** Vrai s'il y a du LiDAR HD ici ; sinon la grille vient du terrain et du bâti seulement. */
  lidar: boolean;
  bilan: { points: number; voxelsOccupes: number; msChargement: number; msDistance: number; octets: number };
}

/** Un obstacle que la carte ne connaît pas : posé par l'utilisateur, vu seulement par le LiDAR embarqué. */
export interface ObstacleSurprise {
  id: string;
  sorte: 'grue' | 'nacelle' | 'cable' | 'ballon';
  nom: string;
  /** Capsules (segments épais) qui le composent, en Lambert 93 : extrémités et rayon (m). */
  capsules: { a: V3; b: V3; r: number }[];
}

// ---------------------------------------------------------------- la flotte (flotte/)

export interface Materiau {
  /** Couleur sRVB « #rrggbb ». */
  couleur: string;
  metal: number;
  rugosite: number;
  /** Lumière propre, 0 à 4. */
  emission?: number;
  /** Trame de fibre de carbone. */
  carbone?: boolean;
}

export interface Rotor {
  centre: V3;
  /** Axe de poussée, unitaire ([0,0,1] pour un multirotor, [0,1,0] pour une hélice de croisière). */
  axe: V3;
  rayon: number;
  /** 1 = horaire vu du dessus, -1 = antihoraire. */
  sens: 1 | -1;
  /** Tours par minute en stationnaire (ou en croisière pour une hélice de croisière). */
  tours: number;
  /** Première face et nombre d'indices des pales dans `indices` ; elles tournent autour de `centre`. */
  debut: number;
  nombre: number;
  /** « sustentation » porte le drone ; « croisiere » le tire ou le pousse (VTOL). */
  role: 'sustentation' | 'croisiere';
}

export interface Maillage {
  positions: Float32Array;
  normales: Float32Array;
  /** Rang du matériau de chaque sommet dans `materiaux`. */
  matieres: Uint8Array;
  indices: Uint32Array;
  materiaux: Materiau[];
  rotors: Rotor[];
  feux: { position: V3; couleur: string; clignote: boolean }[];
  /** D'où voient les capteurs. */
  camera: V3;
  lidar: V3;
}

export interface FicheDrone {
  id: string;
  /** Nom maison dans l'exemple. */
  nom: string;
  /** Une ligne : à quoi il sert. */
  usage: string;
  famille: 'multirotor' | 'vtol' | 'cage';
  /** L'appareil réel dont viennent les chiffres, et la page qui les publie. */
  reference: { nom: string; constructeur: string; source: string };
  /** Champs dont la valeur est estimée (pas publiée par le constructeur). */
  estimes: string[];
  /** Encombrement hélices comprises (m). */
  envergure: number; hauteur: number;
  masse: number;               // kg, au décollage dans la configuration décrite
  masseMax: number;            // kg
  chargeUtile: number;         // kg
  batterie: number;            // Wh, total embarqué
  autonomie: number;           // minutes, chiffre publié
  vitesseCroisiere: number;    // m/s
  vitesseMax: number;          // m/s
  vitesseMin: number;          // m/s : 0 pour un multirotor, décrochage pour une aile en croisière
  monteeMax: number; descenteMax: number;   // m/s
  accelMax: number;            // m/s²
  inclinaisonMax: number;      // degrés
  ventMax: number;             // m/s
  /** Rayon de virage mini en croisière (m), 0 pour un multirotor. */
  rayonVirage: number;
  /** Puissance en stationnaire (W) et traînée : P(v) voir vol/energie. */
  puissanceStationnaire: number;
  /** Surface de traînée CdA (m²). */
  trainee: number;
  /** Rapport L/D en croisière sur l'aile, pour un VTOL. */
  finesse?: number;
  camera: { nom: string; focale: number; capteurL: number; capteurH: number; pixelsL: number; pixelsH: number } | null;
  lidar: { nom: string; portee: number; canaux: number; champH: number; champV: [number, number]; pointsParSeconde: number } | null;
  /** Précision de position GNSS (m) : horizontale, verticale ; avec RTK si l'appareil l'a. */
  gnss: { horizontale: number; verticale: number; rtk: boolean };
  /** Classe CE (C0 à C6) ou null, et niveau sonore publié (dB(A), distance m) ou null. */
  classe: string | null;
  bruit: { db: number; distance: number } | null;
}

export interface Drone { fiche: FicheDrone; construire(): Maillage }

// ---------------------------------------------------------------- missions et trajectoires (trajectoire/)

export type Mission =
  /** Aller d'un point à l'autre en évitant tout. `z` absent : hauteur choisie par le calcul. */
  | { type: 'trajet'; points: { x: number; y: number; z?: number }[] }
  /** Couvrir une zone de photos : résolution au sol (cm/px), recouvrements 0 à 1. */
  | { type: 'releve'; zone: V2[]; resolution: number; avant: number; lateral: number; croise: boolean; angle: number | 'auto' }
  /** Tourner autour d'un bâtiment, étage par étage. */
  | { type: 'inspection'; batiment: Batiment; recul: number; pasVertical: number }
  /** Suivre une ligne (route, ligne électrique, trace GPS) à hauteur constante au-dessus du dessus de tout. */
  | { type: 'suivi'; ligne: V2[]; hauteur: number; decalage: number }
  /** Une trace importée, avec ses altitudes : gardée telle quelle, ou réparée là où elle frôle un obstacle. */
  | { type: 'importee'; points: V3[]; reparer: boolean };

export interface Contraintes {
  /** Distance mini à tout obstacle (m). */
  marge: number;
  /** Hauteur maxi au-dessus du sol (m) : 120 en catégorie ouverte. */
  plafond: number;
  /** Hauteur mini au-dessus du sol hors décollage et atterrissage (m). */
  plancher: number;
  /** Vitesse visée (m/s), bornée par l'appareil. */
  vitesse: number;
  /** Vent moyen à 10 m : vitesse (m/s) et cap d'où il vient (degrés). */
  vent: { vitesse: number; cap: number };
  /** 0 = le plus court, 1 = le plus loin possible des obstacles. */
  prudence: number;
  /** Colonnes interdites de survol (même indice que `sol`), 0 = libre ; hauteur maxi en mètres sinon (1 = interdit). */
  zones: Uint8Array | null;
  depart: V2;
  /** Revenir au départ à la fin. */
  retour: boolean;
}

/** Un point de la trajectoire, tous les ~0,5 s de vol au plus et ~3 m au plus. */
export interface PointVol {
  p: V3;
  /** Secondes depuis le décollage. */
  t: number;
  /** Mètres parcourus depuis le décollage. */
  s: number;
  v: number;          // vitesse sol (m/s)
  cap: number;        // où regarde l'appareil (degrés)
  nacelle: number;    // tangage de la caméra (degrés, -90 = à la verticale)
  sol: number;        // altitude du sol dessous
  degagement: number; // distance à l'obstacle le plus proche (m), 63,75 au plus
  phase: 'decollage' | 'transit' | 'mission' | 'retour' | 'atterrissage';
  /** Énergie consommée depuis le départ (Wh). */
  wh: number;
}

/** Un point de passage à exporter vers un autopilote. */
export interface PointPassage {
  p: V3;
  vitesse: number;
  cap: number;
  nacelle: number;
  action: 'decollage' | 'passage' | 'photo' | 'stationnaire' | 'atterrissage';
  /** Secondes d'attente au point. */
  attente?: number;
}

export interface Trajectoire {
  points: PointVol[];
  passages: PointPassage[];
  /** Déclenchements de la caméra : position, cap, et emprise au sol (4 coins, Lambert 93). */
  photos: { p: V3; cap: number; nacelle: number; emprise: V3[] }[];
  longueur: number; duree: number; energie: number;
  degagementMin: number;
  hauteurMax: number;
  /** Phrases courtes en français : ce qui n'a pas pu être respecté. Vide si tout va bien. */
  alertes: string[];
  /** Voxels explorés, durée du calcul (ms) : pour le bilan affiché. */
  calcul: { noeuds: number; ms: number };
}

// ---------------------------------------------------------------- le vol simulé (vol/)

export type ModeVol = 'pret' | 'decollage' | 'mission' | 'evitement' | 'retour' | 'atterrissage' | 'pose' | 'pause' | 'manuel';

export interface EtatVol {
  t: number;
  p: V3;
  v: V3;               // m/s, est nord haut
  cap: number; tangage: number; roulis: number;   // degrés
  nacelle: number;
  /** Régime de chaque rotor, 0 à 1. */
  regimes: number[];
  wh: number;          // consommé
  batterie: number;    // 1 → 0
  puissance: number;   // W
  vent: V3;            // vent ressenti ici (m/s)
  mode: ModeVol;
  /** Mètres parcourus sur la trajectoire suivie, écart à celle-ci (m). */
  s: number; ecart: number;
}

/** Ce que rend le LiDAR embarqué au pilote automatique. */
export interface RetourLidar {
  /** Distance mini par secteur horizontal de 5° (72 secteurs, 0 = nord, sens horaire), Infinity si rien. */
  secteurs: Float32Array;
  /** Impacts à un endroit que la carte donnait libre, en Lambert 93. */
  inconnus: V3[];
}

// ---------------------------------------------------------------- le rendu (rendu/)

export interface Cadre {
  /** Secondes. */
  temps: number; dt: number;
  /** Taille de la cible en pixels, et pixels par pixel CSS. */
  largeur: number; hauteur: number; dpr: number;
  /** Position de la caméra, Lambert 93. */
  oeil: V3;
}

/** Une passe du moteur greffé sur la carte (voir rendu/moteur.ts pour les groupes de liaison). */
export interface Passe {
  /** Travail avant le dessin : tampons, calculs (compute). */
  preparer?(c: Cadre, enc: GPUCommandEncoder): void;
  /** Dessin dans la cible partagée ; le groupe 0 (vue et profondeur de la carte) est déjà posé. */
  dessiner?(c: Cadre, p: GPURenderPassEncoder): void;
  /** Vrai tant que la passe bouge : le moteur redessine à chaque image. */
  anime?: boolean;
  visible: boolean;
  detruire(): void;
}
