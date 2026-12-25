// Ce que les écrans partagent : l'état reçu de la page, et de quoi passer de l'un à l'autre.
import type { Actions, Alerte, EtatGps, Etape, Famille, Guidage, Itineraire, Lecture, Lieu, Mesure, Meteo, Mode, Option, Parcours, Position, Rythme, Services, Sortie, Traceur, V2 } from '../types';
import type { Cran } from './feuille';
import type { Profil } from './profil';

export type Ecran = 'accueil' | 'parcours' | 'lieu' | 'itineraire' | 'calques' | 'abris' | 'urgence' | 'reglages' | 'gps' | 'traceur' | 'marche' | 'bilan' | 'survol';
export type Onglet = 'chemin' | 'meteo' | 'etapes' | 'alertes';
export interface AuLong { lieu: Lieu; abscisse: number; ecart: number }
export interface Etat {
  mode: Mode; options: Option[];
  parcours: Parcours | null; mesure: Mesure | null; autour: { lieux: AuLong[]; meteo: Meteo[]; alertes: Alerte[] } | null; garde: boolean;
  onglet: Onglet; heures: number; etapes: Etape[] | null;
  lieu: Lieu | null; itineraire: Itineraire | null; traceur: Traceur | null; mesureTrace: Mesure | null;
  position: Position | null; gps: EtatGps; suivi: boolean; guidage: Guidage | null; sortie: Sortie | null; survol: { actif: boolean; abscisse: number };
  centre: V2 | null; cap: number; lecture: Lecture | null; enLigne: boolean;
  /** Heure de départ de la sortie, et heure de la lumière montrée sur la carte. */
  depart: Date; lumiere: Date;
  rythme: Rythme; familles: Famille[]; gr: boolean; alerte: boolean; eveil: boolean;
}
export interface Vue {
  titre: string; sous?: string; /** à la place de `sous` quand la feuille est baissée */ replie?: string; repere?: HTMLElement;
  /** Remplace le titre et reste visible même feuille baissée. */
  tete?: HTMLElement[];
  corps: HTMLElement[]; cran?: Cran; sansRetour?: boolean;
  /** Met à jour les chiffres sans reconstruire l'écran. */
  vivre?(): void;
}
export interface Contexte {
  readonly actions: Actions; readonly services: Services; readonly etat: Etat; readonly profil: Profil;
  /** Empiler un écran ; `retour` le quitte ; `base` revient au parcours, ou à l'accueil. */
  aller(e: Ecran, cran?: Cran): void; retour(): void; base(cran?: Cran): void;
  /** Reconstruire l'écran courant sans perdre sa place ; seulement s'il est bien celui-là quand on le nomme. */
  refaire(e?: Ecran): void;
  dire(texte: string, sorte?: 'info' | 'erreur'): void;
  /** Lance une action qui peut échouer, et dit pourquoi en clair. */
  tenter(f: () => Promise<unknown> | void, siRate: string): Promise<boolean>;
  choisirLieu(l: Lieu): void; ouvrirFichier(): void; partir(): void; arreter(): void;
  /** Donne une valeur à un réglage du mode : à la carte, à notre copie et à la légende. */
  regler(cle: string, v: number | boolean | string): void;
  partirA(d: Date): void; eclairer(d: Date): void;
  /** Où l'on est, sinon ce que la carte vise. */
  ici(): { point: V2; z: number | null; sur: boolean } | null;
}
