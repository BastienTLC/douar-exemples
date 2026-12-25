// L'API Douar et la clé de cet exemple (celle de développement à défaut).
export const API = import.meta.env.VITE_DOUAR_API;
export const CLE: string = import.meta.env.VITE_DOUAR_KEY_RANDONNEE || import.meta.env.VITE_DOUAR_KEY || '';
