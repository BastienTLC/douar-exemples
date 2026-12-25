// Ce que `creerTerrain` rend en plus du contrat commun (types.ts, `Terrain`). Tout est facultatif pour la page.
import type { Parcours, Terrain } from '../types';
import type { Couche, Devis } from './horsligne';

export type { Terrain };
export type Emprise = [ouest: number, sud: number, est: number, nord: number];
export interface TerrainPlus extends Terrain {
  /** Installer sw.js : à attendre AVANT d'ouvrir la carte (1,5 s au plus, jamais en échec). */
  installer(patience?: number): Promise<boolean>;
  /** Garder de quoi rouvrir la page sans réseau : à appeler quand tout est affiché. */
  garderPage(): Promise<boolean>;
  /** Ce que coûterait `preparer`, sans une requête ; `raison` explique un refus. */
  devis(p: Parcours): Devis;
  /** Couches préparées en plus du relief. Défaut : les noms. `water` coûte cher à l'IGN la première fois. */
  couches: Couche[];
  /** Les fichiers de données à garder avec un parcours : la page rend leurs adresses complètes. */
  donneesDe: ((e: Emprise, p: Parcours) => Promise<string[]>) | null;
  /** Mesures espacées (12 à 40 s) : `auto` sous 20 % de batterie sans chargeur ; `sobre` dit si c'est en cours. */
  economie: 'auto' | boolean; readonly sobre: boolean;
  /** Quand la prévision gardée a été calculée, et si elle est dépassée. */
  meteoEtat(lon: number, lat: number, altitude: number): { le: number; perimee: boolean } | null;
  /** Le soleil à 6° sous l'horizon : on y voit encore sans lampe, en terrain ouvert. */
  crepuscule(lon: number, lat: number, jour: Date): { aube: Date | null; nuit: Date | null };
  /** On marche à rebours de la trace depuis plus de 150 m : proposer de l'inverser. */
  readonly contresens: boolean;
  /** Allure réelle / allure prévue (0,5 à 2). */
  readonly allure: number;
  /** Secondes de la sortie sans GPS (écran éteint), comblées en ligne droite. */
  readonly trous: number;
  /** Faux : l'appareil refuse d'écrire, la sortie ne survivra pas à la page. */
  readonly sortieGardee: boolean;
  /** La sortie comme un parcours, avec l'heure de chaque point (ms). */
  parcoursDeSortie(nom: string): { parcours: Parcours; instants: Float64Array } | null;
  /** Efface la sortie de l'appareil. */
  oublierSortie(): void;
}
