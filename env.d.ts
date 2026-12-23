interface ImportMetaEnv {
  /** Adresse de l'API Douar. Absente : l'API publique. Vide : l'origine de la page (voir vite.config.ts). */
  readonly VITE_DOUAR_API?: string;
  /** Clé commune (`dk_…`, de type `browser`, liée à l'origine du site) : celle d'un exemple sans clé à lui. */
  readonly VITE_DOUAR_KEY?: string;
  /** Clé propre à chaque exemple : VITE_DOUAR_KEY_ suivi du nom du dossier en majuscules, tirets en _. */
  readonly VITE_DOUAR_KEY_ARCHEOLOGIE?: string;
  readonly VITE_DOUAR_KEY_DRONES?: string;
  readonly VITE_DOUAR_KEY_INONDATION?: string;
  readonly VITE_DOUAR_KEY_JEU_DE_PISTE?: string;
  readonly VITE_DOUAR_KEY_MONDE_DE_BLOCS?: string;
  readonly VITE_DOUAR_KEY_NAVIGATION?: string;
  readonly VITE_DOUAR_KEY_RANDONNEE?: string;
  readonly VITE_DOUAR_KEY_SKI?: string;
}
