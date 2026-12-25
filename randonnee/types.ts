// Les contrats entre les modules de « Randonnée ». Aucun code ici, que des formes et des codes.
//
//   donnees/    refuges, eau, sommets, GR…      parcours/  lire, tracer, mesurer, garder, exporter
//   terrain/    GPS, guidage, météo, hors ligne  modes/    les trois cartes (simple, eco, pro) et leurs shaders
//   objets/     ce qui est posé sur la carte     interface/ ce qu'on touche
//   main.ts les branche ; ils ne s'importent pas entre eux (seulement types.ts, cle.ts, rendu/moteur.ts et le SDK).
//
// REPÈRES : le monde est en Lambert 93 (x est, y nord, mètres) et altitude IGN69 (z). lon/lat WGS84 aux frontières
// seulement (fichiers, météo, partage). Mètres, secondes, degrés ; caps depuis le nord, sens horaire. NaN = altitude inconnue.
//
// BUDGET (un téléphone d'abord, sur batterie, au soleil, avec des gants, sans réseau) :
//   - ni photo aérienne (`ortho`), ni coloration `carte`, ni arbres : chaque tuile jamais vue coûte des appels à l'IGN ;
//   - rien ne bouge, rien ne se dessine. Pas d'allocation par image dans une passe.
//   - une image complète : 33 ms sur un téléphone moyen, 16 ms sur un ordinateur.

import type { DouarMap, MapStyle, Settings } from '@parcelx/douar';

export type V2 = [number, number];
export type V3 = [number, number, number];
/** 0 téléphone modeste, 1 téléphone, 2 ordinateur. */
export type Niveau = 0 | 1 | 2;

// ================================================================ les modes (modes/)
export type Mode = 'simple' | 'eco' | 'pro';
/** Les couleurs de ce qui est posé sur la carte (objets/), choisies par le mode. `#rrggbb`. */
export interface Palette {
  trace: string; traceBord: string; /** la part déjà parcourue */ traceFaite: string;
  gr: string; grBord: string; /** tracé en cours d'édition */ brouillon: string;
  position: string; precision: string;
  texte: string; halo: string;
  lieux: Record<Famille, string>;
  /** Pictogrammes : disque plein, contour seul, ou signe nu (le moins de pixels allumés). */
  repere: 'plein' | 'contour' | 'nu';
  /** Largeur de la trace (px CSS) et nombre de repères au plus à l'écran. */
  largeurTrace: number; reperesMax: number;
  /** Colorer la trace selon la pente. */
  tracePente: boolean;
}
/** Une carte complète : ce que Douar dessine, nos shaders, et ce que l'on pose dessus. */
export interface Habillage {
  id: Mode;
  /** Shaders de couches et réglages Douar. */
  style: MapStyle;
  /** Réglages qui dépendent de l'appareil, posés après le style. */
  reglages(n: Niveau): Partial<Settings>;
  palette: Palette;
  /** `clair` ou `sombre` : pose `data-theme` sur la page. */
  theme: 'clair' | 'sombre';
  /** Passes en plus, sur le second canevas (facultatif). Rend de quoi tout retirer. */
  brancher?(m: MoteurCommun): Promise<Branche> | Branche;
  /** Images par seconde au plus pendant un mouvement (0 : autant que l'écran), et part de résolution du second canevas. */
  cadence: number; finesse: number;
}
export interface Branche {
  /** Les réglages propres au mode, que l'interface montre telles quelles (calques, seuils…). */
  options: Option[];
  /** Une valeur a changé. */
  regler(cle: string, valeur: number | boolean | string): void;
  /** Ce que le mode sait dire du point visé (centre de l'écran), pour les panneaux ; null s'il ne sait rien. */
  lire?(x: number, y: number): Lecture | null;
  retirer(): void;
}
export type Option =
  | { sorte: 'coche'; cle: string; nom: string; aide?: string; valeur: boolean }
  | { sorte: 'glissiere'; cle: string; nom: string; aide?: string; valeur: number; min: number; max: number; pas: number; unite: string }
  | { sorte: 'choix'; cle: string; nom: string; aide?: string; valeur: string; choix: { id: string; nom: string }[] };
export interface Lecture { altitude: number | null; /** degrés */ pente: number | null; /** azimut de la descente, degrés */ exposition: number | null; /** au soleil à l'heure affichée */ soleil: boolean | null }

// ================================================================ le rendu (rendu/moteur.ts)
export interface Cadre { temps: number; dt: number; largeur: number; hauteur: number; dpr: number; oeil: V3 }
/** Ce qui se dessine sur le second canevas. Une passe ne crée rien pendant l'image. */
export interface Passe {
  visible: boolean;
  /** Vrai : veut une nouvelle image même si la caméra est immobile. Jamais en mode éco. */
  readonly anime?: boolean;
  preparer?(c: Cadre, enc: GPUCommandEncoder): void;
  dessiner?(c: Cadre, p: GPURenderPassEncoder): void;
  detruire(): void;
}
/** L'état que lisent les shaders (uniforme `V`). */
export interface Aspect {
  /** Le milieu de la carte laissée libre par l'interface, de -1 à 1, y vers le haut ; [0, 0] : le centre de l'écran. */
  milieu?: V2;
  /** Azimut (depuis le nord, horaire) et hauteur du soleil, degrés, à l'instant choisi. */
  soleil: V2;
  /** 0 jour, 1 nuit. */
  nuit: number;
  sobre: boolean;
}
export interface MoteurCommun {
  readonly map: DouarMap; readonly device: GPUDevice; readonly format: GPUTextureFormat;
  readonly disposition: GPUBindGroupLayout; readonly aspect: Aspect; readonly niveau: Niveau;
  /** Origine locale (Lambert 93) : au GPU, position locale = monde - origine ; relative à la caméra = locale + V.ancre.xyz. */
  readonly origine: V2;
  /** L'origine a sauté (la vue est partie à plus de 20 km) : réécrire les tampons. Rend de quoi se désabonner. */
  surOrigine(f: () => void): () => void;
  /** Rang : les petites passes d'abord. 0-9 fonds (modes), 10-19 lignes, 20-29 repères, 30+ position. */
  ajouter(nom: string, p: Passe, rang: number): void;
  retirer(nom: string): void;
  redessiner(): void;
}

// ================================================================ les données (donnees/)
/** Ce que l'on filtre d'un appui. */
export type Famille = 'refuge' | 'abri' | 'eau' | 'sommet' | 'col' | 'danger' | 'camp' | 'depart' | 'service';
export type Genre =
  | 'refuge' | 'gite'                       // gardés, gîtes d'étape
  | 'cabane' | 'bivouac' | 'abri' | 'grotte' // non gardés : cabane, bivouac en dur, simple toit, abri naturel
  | 'source' | 'fontaine'                   // eau
  | 'sommet' | 'col' | 'belvedere' | 'lac' | 'cascade'
  | 'passage'                               // passage délicat
  | 'camping' | 'parking' | 'gare' | 'bus' | 'toilettes' | 'ravitaillement' | 'viaferrata';
export type Source = 'refuges.info' | 'osm' | 'ign';
export interface Lieu {
  /** Stable d'une version des données à l'autre : `r123` (refuges.info), `n456` / `w789` (OSM)… */
  id: string;
  genre: Genre; famille: Famille;
  /** Jamais vide : « Source », « Cabane sans nom ». */
  nom: string; nomme: boolean;
  x: number; y: number; z: number;
  source: Source;
  /** Places pour dormir ; -1 : inconnu. */
  places: number;
  /** null : inconnu. */
  poele: boolean | null; eau: boolean | null; matelas: boolean | null; couvertures: boolean | null; latrines: boolean | null;
  /** Fermé, détruit ou clé à demander, d'après la source ; '' sinon. */
  etat: '' | 'ferme' | 'detruit' | 'cle';
}
/** Ce qu'on lit en ouvrant la fiche (chargé à la demande). */
export interface FicheLieu { acces: string; remarque: string; /** gardé seulement */ telephone: string; site: string; lien: string; /** AAAA-MM-JJ */ majLe: string; ouverture: string; credit: string }
/** Un itinéraire balisé (GR, GRP, tour…). */
export interface Itineraire {
  id: string; /** « GR 10 » */ ref: string; nom: string;
  reseau: 'international' | 'national' | 'regional' | 'local';
  longueur: number; /** balisage OSM lisible : « blanc et rouge » ; '' sinon */ balisage: string;
  /** ouest, sud, est, nord en Lambert 93 */
  emprise: [number, number, number, number];
}
export interface TraceItineraire extends Itineraire { /** Morceaux ordonnés, x y z (z NaN possible) à la suite. */ morceaux: Float64Array[]; /** Trous de plus de 200 m entre morceaux */ trous: number }
export interface Massif { id: string; nom: string; centre: V2; emprise: [number, number, number, number]; /** refuges et abris */ abris: number }
export interface Donnees {
  massifs(): Promise<Massif[]>;
  /** Tout ce qui est connu dans l'emprise, une fois chargé. Dédoublonné entre sources. */
  dans(emprise: [number, number, number, number], familles?: Famille[]): Promise<Lieu[]>;
  /** Les plus proches, à vol d'oiseau. */
  proches(p: V2, familles: Famille[], n: number, rayon?: number): Promise<Lieu[]>;
  /** Lieux à moins de `ecart` m d'une ligne (x, y, z à la suite), avec l'abscisse où l'on passe au plus près. */
  auLongDe(ligne: Float64Array, ecart: number, familles: Famille[]): Promise<{ lieu: Lieu; abscisse: number; ecart: number }[]>;
  lieu(id: string): Promise<Lieu | null>;
  fiche(l: Lieu): Promise<FicheLieu | null>;
  chercher(texte: string, pres?: V2): Promise<({ sorte: 'lieu'; lieu: Lieu } | { sorte: 'itineraire'; itineraire: Itineraire } | { sorte: 'massif'; massif: Massif })[]>;
  itineraires(emprise: [number, number, number, number]): Promise<Itineraire[]>;
  itineraire(id: string): Promise<TraceItineraire>;
  /** Géométrie simplifiée des itinéraires de l'emprise, pour les dessiner en fond. */
  reseau(emprise: [number, number, number, number]): Promise<{ itineraire: Itineraire; ligne: Float64Array }[]>;
  /** Pour la page Sources : nom, licence, adresse, date de l'extraction. */
  credits: { nom: string; licence: string; url: string; date: string }[];
}

// ================================================================ les parcours (parcours/)
export interface Parcours {
  id: string; nom: string;
  /** x, y, z à la suite ; au plus 40 m entre deux points ; z NaN si inconnue. */
  ligne: Float64Array;
  /** Par point : 1 si le segment qui en part est hors chemin (à main levée). Absent pour un fichier. */
  libre?: Uint8Array;
  reperes: { nom: string; point: V3 }[];
  origine: 'fichier' | 'trace' | 'itineraire' | 'sortie' | 'lien';
  creeLe: number;
}
export interface Mesure {
  /** Distance au sol depuis le départ, par point. */
  cum: Float64Array;
  /** Temps de marche depuis le départ, par point (s), au rythme choisi, sans pause. */
  temps: Float64Array;
  /** Pente du terrain le long du parcours, par point, en % (lue sur 60 m) ; positive en montée. */
  pente: Float32Array;
  longueur: number; monte: number; descend: number; haut: number; bas: number; duree: number;
  /** 1 facile … 5 très exigeant : l'effort (distance + dénivelé), pas la difficulté technique. */
  effort: 1 | 2 | 3 | 4 | 5;
  /** Faux si des altitudes manquent encore. */
  complete: boolean;
}
/** Vitesses de marche ; par défaut la norme DIN 33466 : 4 km/h, 300 m/h, 500 m/h. */
export interface Rythme { plat: number; montee: number; descente: number }
export interface Etape { de: number; /** abscisses, m */ a: number; duree: number; monte: number; descend: number; nuit: Lieu | null; /** pourquoi pas mieux : « aucun abri à moins de 1 km » */ note: string }
export interface OutilsParcours {
  /** GPX, KML, GeoJSON : toutes les traces du fichier. Lève une Error lisible par l'utilisateur. */
  lire(texte: string, nomFichier: string): Parcours[];
  /** Complète les altitudes manquantes (relief chargé, puis altimétrie IGN) ; rend le même objet, complété. */
  altitudes(p: Parcours, signal?: AbortSignal): Promise<Parcours>;
  mesurer(p: Parcours, r: Rythme): Mesure;
  gpx(p: Parcours, m?: Mesure, depart?: Date): string;
  /** Télécharge, ou partage par la feuille du téléphone quand elle existe. */
  exporter(p: Parcours, m?: Mesure): Promise<void>;
  inverser(p: Parcours): Parcours;
  /** Garde le parcours sur l'appareil (IndexedDB). */
  garder(p: Parcours): Promise<void>;
  gardes(): Promise<{ id: string; nom: string; longueur: number; monte: number; creeLe: number; origine: Parcours['origine'] }[]>;
  ouvrir(id: string): Promise<Parcours | null>;
  oublier(id: string): Promise<void>;
  /** Un lien qui contient le tracé (sans serveur) ; null s'il serait trop long. */
  lien(p: Parcours): string | null;
  depuisLien(url: string): Parcours | null;
  /** Découpe en étapes d'au plus `heures` de marche, en dormant dans les lieux donnés. */
  etapes(p: Parcours, m: Mesure, heures: number, nuits: { lieu: Lieu; abscisse: number; ecart: number }[]): Etape[];
}
/** Le traceur : chaque point posé rejoint le précédent par les chemins. */
export interface Traceur {
  readonly actif: boolean;
  /** Reprend un parcours (ou part de rien). */
  commencer(depuis?: Parcours): void;
  poser(x: number, y: number): Promise<void>;
  /** Glisser un point posé, ou en insérer un en tirant sur la ligne. */
  deplacer(i: number, x: number, y: number): Promise<void>;
  inserer(apres: number, x: number, y: number): Promise<void>;
  retirer(i: number): Promise<void>;
  /** Suivre les chemins (défaut), ou aller tout droit. */
  aimant: boolean;
  annuler(): void; refaire(): void; readonly peutAnnuler: boolean; readonly peutRefaire: boolean;
  boucler(): Promise<void>; allerRetour(): void; inverser(): void; effacer(): void;
  /** Le tracé en cours ; null tant qu'il n'y a pas deux points. */
  readonly parcours: Parcours | null;
  /** Points posés, et l'état du calcul. */
  readonly points: V3[];
  readonly etat: 'pret' | 'cherche' | 'sans-chemin' | 'hors-ligne';
  finir(): Parcours | null;
  /** Appelé à chaque changement. */
  surChange: (() => void) | null;
}

// ================================================================ sur le terrain (terrain/)
export type EtatGps = 'eteint' | 'cherche' | 'actif' | 'refuse' | 'absent';
export interface Position { point: V2; z: number | null; precision: number; /** mouvement, ou boussole à l'arrêt */ cap: number | null; vitesse: number; instant: number; simulee: boolean }
export interface Guidage {
  abscisse: number; reste: number; resteMonte: number; resteDescend: number; dureeReste: number; /** heure d'arrivée (ms) */ arrivee: number;
  /** Écart à la trace, m, et direction pour la rejoindre. */
  ecart: number; horsTrace: boolean; capRetour: number | null; arrive: boolean;
  /** Prochain lieu utile sur la trace. */
  prochain: { lieu: Lieu; distance: number; duree: number } | null;
}
export interface Sortie { debut: number; fin: number | null; pause: boolean; distance: number; monte: number; descend: number; enMouvement: number; ligne: Float64Array }
export interface HeureMeteo { instant: number; /** °C */ temperature: number; /** m/s */ vent: number; ventCap: number; /** mm/h */ pluie: number; /** °C, 0 °C passé sous le point ? */ neige: boolean; orage: boolean; /** % */ nuages: number; symbole: string }
export interface Terrain {
  gps(actif: boolean): void;
  surPosition: ((p: Position | null, e: EtatGps) => void) | null;
  /** Suivre un parcours ; null arrête. `lieux` : ce qu'on annonce en chemin. */
  guider(p: Parcours | null, m?: Mesure, lieux?: { lieu: Lieu; abscisse: number }[]): void;
  surGuidage: ((g: Guidage | null) => void) | null;
  /** Vibration et son quand on s'écarte de la trace. */
  alerte: boolean;
  enregistrer(quoi: 'demarrer' | 'pause' | 'reprendre' | 'finir'): void;
  surSortie: ((s: Sortie | null) => void) | null;
  meteo(lon: number, lat: number, altitude: number): Promise<HeureMeteo[]>;
  soleil(lon: number, lat: number, jour: Date): { lever: Date | null; coucher: Date | null };
  /** Azimut et hauteur, degrés. */
  astre(lon: number, lat: number, quand: Date): V2;
  /** Prépare un parcours pour marcher sans réseau : tuiles déjà vues et couloir autour de la trace. */
  preparer(p: Parcours, avance: (part: number, octets: number) => void, signal?: AbortSignal): Promise<{ tuiles: number; octets: number }>;
  prepares(): Promise<{ id: string; nom: string; octets: number; le: number }[]>;
  oublierPrepare(id: string): Promise<void>;
  enLigne: boolean; surReseau: ((oui: boolean) => void) | null;
  /** 0 à 1, null si le navigateur ne le dit pas. */
  batterie(): Promise<{ niveau: number; charge: boolean } | null>;
  /** Garder l'écran allumé. */
  eveil(oui: boolean): void;
  /** Coordonnées à dicter aux secours. */
  coordonnees(p: V2): { degres: string; dms: string; utm: string; lambert: string };
}

// ================================================================ sur la carte (objets/)
export type Cible = { sorte: 'lieu'; lieu: Lieu } | { sorte: 'itineraire'; itineraire: Itineraire } | { sorte: 'point'; i: number } | { sorte: 'trace'; abscisse: number } | { sorte: 'sol'; x: number; y: number; z: number };
export interface Objets {
  palette(p: Palette): void;
  lieux(l: Lieu[]): void;
  choisir(l: Lieu | null): void;
  reseau(r: { itineraire: Itineraire; ligne: Float64Array }[]): void;
  /** L'itinéraire mis en avant. */
  itineraire(t: TraceItineraire | null): void;
  parcours(p: Parcours | null, m?: Mesure): void;
  etapes(e: Etape[]): void;
  /** Part déjà parcourue (abscisse, m), ou null. */
  avance(abscisse: number | null): void;
  brouillon(p: Parcours | null, points: V3[]): void;
  position(p: Position | null): void;
  /** Le point du profil sous le doigt. */
  curseur(p: V3 | null): void;
  /** Ce qu'il y a sous un appui (px CSS du canevas), au doigt : 44 px de tolérance. */
  cibler(sx: number, sy: number): Promise<Cible | null>;
  /** Bandes de l'écran couvertes par l'interface, px CSS : rien n'y est posé. */
  marges: { haut: number; bas: number; gauche: number; droite: number };
  detruire(): void;
}

// ================================================================ l'interface (interface/), branchée par main.ts
export interface Couverture { haut: number; bas: number; gauche: number; droite: number }
/** Ce que l'interface demande à la page. */
export interface AbriProche { lieu: Lieu; distance: number; duree: number; /** par les chemins, sinon à vol d'oiseau */ parChemin: boolean }
export interface Actions {
  mode(m: Mode): Promise<void>;
  option(cle: string, valeur: number | boolean | string): void;
  /** Instant affiché (soleil, ombres, météo, horaires). */
  instant(d: Date): void;
  chercher(texte: string): Promise<Trouvaille[]>;
  aller(t: Trouvaille): Promise<void>;
  familles(f: Famille[]): void;
  /** Montrer les itinéraires balisés en fond. */
  gr(oui: boolean): void;
  choisirLieu(l: Lieu | null): void;
  fiche(l: Lieu): Promise<FicheLieu | null>;
  /** Le point de l'écran ou la position : où s'abriter, par temps de marche estimé. */
  abrisProches(/** la liste tout de suite, puis à chaque chemin trouvé */ suite?: (l: AbriProche[]) => void): Promise<AbriProche[]>;
  /** Fait un parcours d'ici au lieu, par les chemins. */
  yAller(l: Lieu): Promise<void>;
  ouvrirFichier(f: File): Promise<void>;
  ouvrirItineraire(i: Itineraire, /** abscisses, m : une portion seulement */ portion?: [number, number]): Promise<void>;
  ouvrirGarde(id: string): Promise<void>;
  fermerParcours(): void;
  renommer(nom: string): void;
  inverser(): void;
  rythme(r: Rythme): void;
  exporter(): Promise<void>;
  garder(): Promise<void>;
  partager(): Promise<void>;
  etapes(heures: number): Promise<Etape[]>;
  tracer(oui: boolean, /** en sortant : garder le tracé ; sinon on l'abandonne et le parcours d'avant revient */ garder?: boolean): void;
  survoler(oui: boolean): void;
  curseur(abscisse: number | null): void;
  /** Cadre le parcours entier. */
  cadrer(): void;
  boussole(): void;
  gps(oui: boolean): void; suivre(oui: boolean): void; guider(oui: boolean): void;
  preparer(): Promise<void>;
}
export type Trouvaille = { titre: string; detail: string; famille: Famille | 'itineraire' | 'massif' | 'commune'; /** Repris tel quel par `aller`. */ quoi: unknown };
export interface Meteo { titre: string; altitude: number; /** heure de passage (ms) */ passage: number; heures: HeureMeteo[] }
/** Ce que la page dit à l'interface. */
export interface Interface {
  readonly couverture: Couverture; surCouverture: ((c: Couverture) => void) | null;
  chargement(quoi: string | null, part?: number): void;
  mode(m: Mode, options: Option[]): void;
  parcours(p: Parcours | null, m: Mesure | null): void;
  /** Lieux le long du parcours, météo aux points clés, alertes calculées. */
  autour(a: { lieux: { lieu: Lieu; abscisse: number; ecart: number }[]; meteo: Meteo[]; alertes: Alerte[] } | null): void;
  lieu(l: Lieu | null): void;
  itineraire(i: Itineraire | null): void;
  traceur(t: Traceur | null): void;
  position(p: Position | null, e: EtatGps): void;
  suivi(oui: boolean): void;
  guidage(g: Guidage | null): void;
  sortie(s: Sortie | null): void;
  survol(oui: boolean, abscisse?: number): void;
  curseur(abscisse: number | null): void;
  /** Cap de la caméra et point visé, à chaque image : ne toucher au DOM que s'ils changent. */
  vue(cap: number, centre: V2, lecture: Lecture | null): void;
  reseau(enLigne: boolean): void;
  message(texte: string, sorte?: 'info' | 'erreur'): void;
  panne(titre: string, texte: string): void;
}
export interface Alerte { gravite: 'info' | 'attention' | 'danger'; titre: string; texte: string; /** où, sur le parcours */ abscisse?: number }

/** Accès de l'interface à ce qui ne passe pas par la carte. */
export interface Services { donnees: Donnees; parcours: OutilsParcours; terrain: Terrain }
