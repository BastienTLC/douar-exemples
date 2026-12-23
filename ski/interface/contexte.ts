// Ce que les écrans partagent : l'état reçu de la page, et de quoi passer de l'un à l'autre.
import type { Actions, EtatGps, Fiche, Guidage, Objet, Position, ReglagesTrajet, Sortie, Station, Trajet } from '../types';
import type { Cran } from './feuille';

export type Ecran = 'accueil' | 'station' | 'objet' | 'trajet' | 'choisir' | 'guide' | 'survol' | 'calques' | 'sortie' | 'gps' | 'sources' | 'installer';
export interface Etat {
  station: Station | null; choix: Objet | null;
  trajet: Trajet | null; depart: 'moi' | Objet | null; arrivee: Objet | null; reglages: ReglagesTrajet; guidage: Guidage | null;
  gps: EtatGps; suivi: boolean; position: Position | null; sortie: Sortie | null;
  survol: { actif: boolean; vitesse: number; altitude: number; avance: number; nom: string };
}
export interface Contexte {
  readonly actions: Actions; readonly etat: Etat;
  /** Empiler un écran ; `retour` le quitte ; `base` revient à la station (ou à l'accueil). */
  aller(e: Ecran, cran?: Cran): void; retour(): void; base(cran?: Cran): void;
  /** Reconstruire l'écran courant sans perdre sa place. */
  refaire(): void;
  /** Le bouton « Installer », toujours le même : il se montre et se cache tout seul. */
  readonly installation: HTMLElement;
  ouvrirStation(f: Pick<Fiche, 'slug' | 'nom'>): void; choisir(o: Objet): void; allumerGps(): void; survoler(quoi: Objet | Trajet, nom: string): void;
  /** L'heure du jour affichée par l'atelier « calques ». */
  heure(h: number): void;
}
export interface Vue { titre: string; sous?: string; insigne?: HTMLElement; outils?: HTMLElement[]; corps: HTMLElement[]; cran?: Cran }
