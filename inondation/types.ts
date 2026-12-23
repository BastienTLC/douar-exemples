// Les contrats entre les modules de l'exemple « Inondation ». Aucun code ici, que des formes.
//
// REPÈRES (à respecter partout) :
//   - le monde : Lambert 93 (x est, y nord, mètres) et altitude IGN69 (z, mètres). Nombres JavaScript (f64) ;
//   - une grille : n × n cases de côté `pas`, coin SUD-OUEST (x0, y0). Indice = j * n + i, i vers l'est, j vers
//     le NORD. Le centre de la case (i, j) est à (x0 + (i + 0.5) * pas, y0 + (j + 0.5) * pas). Une texture suit
//     le même ordre : texel (i, j), rangée 0 au sud ;
//   - le GPU ne voit jamais de Lambert 93 (f32 trop court) : des positions locales à la grille, et des altitudes
//     relatives à `z0` ;
//   - unités : mètres, secondes, m³/s, sauf la pluie et le sol, en mm et mm/h, et les temps longs, en heures.

export type V2 = [number, number];
export type V3 = [number, number, number];

export interface Grille { x0: number; y0: number; n: number; pas: number; z0: number }

// ---------------------------------------------------------------- la zone fine (donnees/)

export interface Batiment {
  /** Identifiant BD TOPO (`BATIMENT…`) : celui que prend `map.setFeatureState('buildings', id, …)`. */
  id: string;
  /** Centre, Lambert 93. */
  centre: V2;
  sol: number; toit: number;
  /** Cases mouillables qui touchent ses murs : le bâtiment est « touché » quand l'eau y monte. */
  pourtour: Uint32Array;
}

/** Un cours d'eau qui entre dans la zone. */
export interface Entree {
  id: number;
  /** « L'Ouvèze », ou « Ruisseau sans nom ». */
  nom: string;
  /** Cases du bord où l'eau est versée (le lit), et direction de l'écoulement (unitaire, vers l'intérieur). */
  cases: Uint32Array;
  direction: V2;
  /** Point du bord, Lambert 93. */
  point: V2;
  /** Débit des jours ordinaires (m³/s). */
  debitBase: number;
}

/** Ce que l'on sait d'un lieu, prêt pour le calcul. Tous les tableaux par case ont n × n valeurs. */
export interface Lieu {
  grille: Grille;
  /** Fond où l'eau coule (m, IGN69) : le sol nu LiDAR, le lit des rivières creusé, les ponts et buses ouverts. Jamais NaN. */
  fond: Float32Array;
  /** Le sol tel que le LiDAR l'a vu, eau des rivières comprise. Jamais NaN. */
  sol: Float32Array;
  /** 1 = mur : case bâtie, où l'eau n'entre pas. */
  bati: Uint8Array;
  /** Indice dans `GROUND_CLASSES` du SDK (nature du sol). */
  nature: Uint8Array;
  /** 1 = lit ordinaire d'un cours d'eau ou plan d'eau : jamais compté comme inondé. */
  lit: Uint8Array;
  /** Hauteur d'eau des jours ordinaires (m) : l'état de départ. */
  eau0: Float32Array;
  /**
   * Le sol, 4 valeurs par case : conductivité à saturation Ks (mm/h, 0 si imperméable), succion × porosité
   * (mm, le ψ·Δθ de Green et Ampt sol sec), réserve jusqu'à saturation sol sec (mm), drainage profond (mm/h).
   */
  solA: Float32Array;
  /**
   * 4 valeurs par case : rugosité n de Manning (s/m^⅓), gain de pluie (1 ; 0 sur un toit ; plus de 1 au pied
   * d'un bâtiment, qui reçoit l'eau de son toit), part raccordée au réseau pluvial (0 à 1), eau retenue par les
   * feuilles et les creux avant tout ruissellement (mm).
   */
  solB: Float32Array;
  batiments: Batiment[];
  entrees: Entree[];
  /** Le niveau d'eau imposé au bord s'il y a la mer ou un lac (m, IGN69), sinon null : l'eau sort librement. */
  niveauAval: number | null;
  /** La texture moyenne du sol, pour la dire à l'écran. */
  texture: { sable: number; limon: number; argile: number; nom: string; source: 'soilgrids' | 'defaut' };
  /** Parts de la zone, 0 à 1. */
  parts: { impermeable: number; bati: number; vegetation: number; culture: number; eau: number };
  /** Vrai si le relief vient du LiDAR HD ; sinon du RGE ALTI. */
  lidar: boolean;
  /** Ce qui a manqué et par quoi on l'a remplacé, en phrases courtes montrables. */
  reserves: string[];
}

export interface OptionsLieu {
  centre: V2;               // Lambert 93
  n: number; pas: number;
  signal?: AbortSignal;
  avancer?: (texte: string, part: number) => void;
}

// ---------------------------------------------------------------- la pluie, l'amont, les débits (bassin/)

export type FormePluie = 'orage' | 'cevenol' | 'continue';
export interface Pluie {
  /** Cumul (mm) et durée (h) de l'averse. */
  cumul: number; duree: number; forme: FormePluie;
}

/** Une courbe à pas constant, à partir du début de la pluie. */
export interface Courbe { /** heures */ pas: number; valeurs: Float32Array }

/** Le bassin versant qui alimente la zone fine, sur une grille grossière. */
export interface Bassin {
  grille: Grille;
  relief: Float32Array;
  /** 0 : hors du bassin ; k + 1 : l'eau de cette case arrive par `lieu.entrees[k]`. */
  versant: Uint8Array;
  /** Temps de trajet jusqu'à la zone fine (h) à pleine crue ; NaN hors du bassin. */
  temps: Float32Array;
  /** Surface drainée par case (km²), pour dessiner les rivières. */
  cumulAmont: Float32Array;
  /** Par entrée : surface (km²), temps de concentration (h), vrai si le bassin sort du cadre (l'amont est coupé). */
  parEntree: { surface: number; tc: number; tronque: boolean }[];
  reserves: string[];
}

/** Une station de mesure et ce que son histoire dit des crues. */
export interface Station {
  code: string; nom: string; point: V2; distance: number;
  /** Entrée de la zone qu'elle représente, et rapport à lui appliquer (surfaces). -1 : aucune. */
  entree: number; facteur: number;
  /** Dernier débit mesuré (m³/s) et sa date ISO. */
  actuel: { debit: number; date: string } | null;
  /** Débit moyen (m³/s). */
  module: number | null;
  /** Débits de pointe par période de retour (ans → m³/s), loi de Gumbel sur les maximums annuels. */
  crues: Record<2 | 5 | 10 | 20 | 50 | 100, number> | null;
  /** Nombre d'années derrière ces chiffres, et le plus fort débit mesuré. */
  annees: number;
  record: { debit: number; date: string } | null;
}

/** D'où vient l'eau de la rivière. */
export type Amont =
  | { mode: 'pluie' }                       // la même pluie tombe sur tout le bassin
  | { mode: 'debit'; pointe: number }       // une crue de cette pointe (m³/s) sur l'entrée principale
  | { mode: 'calme' };                      // la rivière reste à son débit ordinaire

export interface Scenario {
  pluie: Pluie;
  /** Eau déjà dans le sol avant la pluie : 0 sec, 1 saturé. */
  humidite: number;
  /** Ce que le réseau pluvial avale (mm/h) ; 0 : bouché. */
  reseau: number;
  amont: Amont;
}

/** Ce que le scénario donne à la zone fine. */
export interface Forcage {
  /** Intensité (mm/h). */
  pluie: Courbe;
  /** Débit (m³/s) par entrée, dans l'ordre de `lieu.entrees`. */
  debits: Courbe[];
  /** Durée utile (h) : fin de la pluie, passage de la pointe, début de la décrue. */
  duree: number;
  /** Part de la pluie du bassin qui ruisselle (0 à 1). */
  ruissellement: number;
}

// ---------------------------------------------------------------- le calcul (calcul/)

/** Relevé du GPU, quelques fois par seconde. Volumes en m³ depuis le départ. */
export interface Mesures {
  /** Temps simulé (h), pas de temps moyen (s), pas calculés. */
  temps: number; dt: number; pas: number;
  volumes: { tombe: number; infiltre: number; reseau: number; entre: number; sorti: number; stocke: number };
  /** Hors du lit, plus de 10 cm d'eau : surface maintenant et au plus fort (m²). */
  inonde: number; inondeMax: number;
  hauteurMax: number; vitesseMax: number;
  /** Débit total qui sort (m³/s). */
  sortie: number;
}

export interface Sonde { hauteur: number; vitesse: number; hauteurMax: number; /** h, NaN si jamais */ arrivee: number; infiltre: number; reserve: number }

/**
 * Les textures que le calcul tient à jour (une fois par image) et que le rendu lit. Toutes n × n, non
 * filtrables : interpoler à la main avec `textureLoad`.
 */
export interface TexturesEau {
  /** rgba32float : hauteur d'eau h (m), débits unitaires hu et hv (m²/s, est et nord), surface libre h + fond - z0 (m). */
  etat: GPUTexture;
  /** rgba32float : eau entrée dans le sol (mm), réserve totale (mm), hauteur la plus forte vue (m), heure d'arrivée (h, -1 si jamais). */
  bilan: GPUTexture;
  /** r32float : fond - z0 (m), ouvrages posés compris. */
  fond: GPUTexture;
  /** rgba8uint : bâti (0/1), nature du sol, lit (0/1), 0. */
  nature: GPUTexture;
}

export interface Ouvrage { sorte: 'digue' | 'fosse'; ligne: V2[]; /** m */ hauteur: number; largeur: number }

// ---------------------------------------------------------------- le rendu (rendu/)

export type Vue = 'eau' | 'hauteur' | 'vitesse' | 'sol';

/** Une image en cours. */
export interface Cadre { temps: number; dt: number; largeur: number; hauteur: number; dpr: number; oeil: V3 }
export interface Passe {
  visible: boolean; anime: boolean;
  preparer?(c: Cadre, enc: GPUCommandEncoder): void;
  dessiner?(c: Cadre, passe: GPURenderPassEncoder): void;
  detruire(): void;
}

/** L'ambiance, que la page met à jour à chaque image. */
export interface Meteo { /** mm/h */ intensite: number; /** 0 à 1, couverture du ciel */ nuages: number; /** 0 à 1, sol mouillé */ mouille: number }

// ---------------------------------------------------------------- la carte officielle (donnees/officiel.ts)

export interface AleaOfficiel {
  /** 1 = inondable selon la carte officielle, par case de la zone fine. */
  masques: { frequent: Uint8Array | null; moyen: Uint8Array | null; extreme: Uint8Array | null };
  nom: string;
}
/** part : cases d'accord / réunion des deux (hors lit) ; manque : officiel non simulé ; exces : l'inverse. */
export interface Accord { part: number; manque: number; exces: number }

// ---------------------------------------------------------------- les lieux (lieux.ts)

export interface Exemple {
  id: string; nom: string; commune: string;
  /** Longitude, latitude (WGS84). */
  centre: [number, number];
  /** Une phrase : ce qui s'est passé, ou ce que l'on va voir. */
  phrase: string;
  scenario: Scenario;
  camera: { distance: number; pitch: number; bearing: number };
  /** La crue réelle, à rejouer telle quelle : son année et sa pointe publiée (m³/s) sur l'entrée principale. */
  crue?: { nom: string; pointe: number };
  /** Ce que cet exemple ne retrouve pas, ou ce qui y a été ajusté : affiché avec les réserves. */
  reserves?: string[];
  /** Les chiffres d'une crue réelle, et d'où ils viennent. */
  faits: { texte: string; source: string; url: string }[];
}
