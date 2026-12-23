// Les nombres et les mots de la page : arrondis à ce que le calcul sait vraiment, dits comme on les dirait.

import type { Courbe } from '../types';

export const nombre = (v: number, n = 0) => v.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: n }).replace(/\u202f/g, '\u00a0');   // l'espace fine manque à la police
/** Deux chiffres utiles suffisent : au-delà, ce serait une précision que le modèle n'a pas. */
export const rond = (v: number, chiffres = 2) => { if (!(Math.abs(v) > 0)) return 0; const p = 10 ** (Math.floor(Math.log10(Math.abs(v))) - chiffres + 1); return Math.round(v / p) * p; };

export const heures = (h: number) => { const m = Math.max(0, Math.round(h * 60)); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
/** Une durée dite, arrondie : « 40 min », « 2 h 10 », « 3 jours ». */
export const delai = (h: number) => {
  if (h < 1) return `${Math.max(5, Math.round(h * 12) * 5)} min`;
  if (h >= 48) return `${nombre(h / 24)} jours`;
  const m = h < 5 ? Math.round(h * 6) * 10 : Math.round(h) * 60;
  return m % 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m / 60} h`;
};
export const surface = (m2: number): [string, string] => (m2 < 1e4 ? [nombre(rond(m2)), 'm²'] : m2 < 1e6 ? [nombre(m2 / 1e4, m2 < 1e5 ? 1 : 0), 'ha'] : [nombre(m2 / 1e6, 1), 'km²']);
export const km2 = (v: number) => `${nombre(v < 10 ? v : rond(v, v < 1000 ? 3 : 2), v < 10 ? 1 : 0)} km²`;
export const volume = (m3: number) => (m3 < 1e6 ? `${nombre(rond(m3))} m³` : m3 < 1e9 ? `${nombre(m3 / 1e6, m3 < 1e7 ? 1 : 0)} million${m3 >= 2e6 ? 's' : ''} de m³` : `${nombre(m3 / 1e9, 1)} milliard${m3 >= 2e9 ? 's' : ''} de m³`);
export const debit = (q: number) => `${nombre(q < 10 ? q : rond(q), q < 1 ? 2 : q < 10 ? 1 : 0)} m³/s`;
export const pourcent = (p: number) => (p > 0 && p < 0.01 ? '< 1 %' : `${nombre(p * 100)} %`);
export const metres = (h: number): [string, string] => (h < 1 ? [nombre(h * 100), 'cm'] : [nombre(h, 1), 'm']);

/** Ce qu'il tombe en France en un an (mm) : moyenne de l'Hexagone 1991-2020, Météo-France. */
const PLUIE_FRANCE = 935;
/** La quantité de pluie, comparée au temps qu'il faut d'ordinaire pour la recevoir. `an` : la normale du lieu, si on la connaît. */
export function repere(cumul: number, an: number | null) {
  if (cumul <= 0) return 'Pas une goutte ici.';
  const mois = cumul / ((an ?? PLUIE_FRANCE) / 12), jours = mois * 30.4, demi = Math.round(mois * 2) / 2;
  const temps = jours < 1.5 ? 'un jour' : mois < 0.8 ? `${nombre(jours < 10 ? jours : Math.round(jours / 5) * 5)} jours` : demi <= 1 ? 'un mois' : demi === 1.5 ? 'un mois et demi' : `${Math.floor(demi)} mois${demi % 1 && demi < 4 ? ' et demi' : ''}`;
  return `Autant qu’en ${temps} ${an ? 'ici' : 'en France'}.`;
}
/** Une hauteur d'eau rapportée au corps d'un adulte. */
export const corps = (h: number) => (h < 0.15 ? 'à la cheville' : h < 0.35 ? 'au mollet' : h < 0.65 ? 'au genou' : h < 1.1 ? 'à la taille' : h < 1.6 ? 'à l’épaule' : 'au-dessus de la tête');

/** La valeur d'une courbe à l'heure h ; hors de la courbe, sa première ou sa dernière valeur. */
export function lire(c: Courbe, h: number) {
  const v = c.valeurs, k = h / c.pas;
  if (!v.length) return 0;
  if (!(k > 0)) return v[0];
  if (k >= v.length - 1) return v[v.length - 1];
  const i = Math.floor(k);
  return v[i] + (v[i + 1] - v[i]) * (k - i);
}
export const integrale = (c: Courbe, h: number) => { let s = 0; const n = Math.min(c.valeurs.length, Math.ceil(h / c.pas)); for (let i = 0; i < n; i++) s += c.valeurs[i] * c.pas; return s; };
