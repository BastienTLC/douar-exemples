interface ImportMetaEnv {
  /** Adresse de l'API Douar. Absente : l'API publique. Vide : l'origine de la page (voir vite.config.ts). */
  readonly VITE_DOUAR_API?: string;
  /** Clé d'accès de la page (`dk_…`, de type `browser`, liée à l'origine du site). */
  readonly VITE_DOUAR_KEY?: string;
}
