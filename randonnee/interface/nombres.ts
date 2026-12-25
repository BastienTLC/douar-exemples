// Les nombres comme on les dit : mètres, heures, directions. Une valeur absente s'écrit « – », jamais 0.
import type { V2 } from '../types';

const FIN = '\u202f', ENTIER = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }), DIXIEME = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const RIEN = '–';
const la = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);
export const entier = (v: number) => (la(v) ? ENTIER.format(Math.round(v) || 0).replace('-', '−') : RIEN);

/** Une valeur et son unité, séparées pour être écrites à deux tailles. */
export type Mesuree = [valeur: string, unite: string];
export function longueur(m: number): Mesuree {
  if (!la(m)) return [RIEN, '']; m = Math.max(0, m);
  return m < 995 ? [String(m < 100 ? Math.round(m) : Math.round(m / 10) * 10), 'm'] : [m < 99_950 ? DIXIEME.format(m / 1000) : entier(m / 1000), 'km'];
}
const joindre = ([v, u]: Mesuree) => (u ? v + FIN + u : v);
export const distance = (m: number) => joindre(longueur(m));
export const metres = (m: number | null | undefined) => (la(m) ? `${entier(m)}${FIN}m` : RIEN);
export const km = (m: number) => `km${FIN}${DIXIEME.format(Math.max(0, la(m) ? m : 0) / 1000)}`;
export function duree(s: number): string {
  if (!la(s)) return RIEN; const m = Math.max(0, Math.round(s / 60));
  return m < 60 ? `${m}${FIN}min` : `${entier(Math.floor(m / 60))}${FIN}h${m % 60 || m < 600 ? FIN + String(m % 60).padStart(2, '0') : ''}`;
}
export const pourcent = (p: number) => (la(p) ? `${p > 0.5 ? '+' : ''}${entier(p)}${FIN}%` : RIEN);
export const degres = (v: number | null | undefined) => (la(v) ? `${entier(v)}°` : RIEN);
export const vent = (ms: number) => (la(ms) ? `${entier(ms * 3.6)}${FIN}km/h` : RIEN);
/** km/h sans unité, au dixième près d'un marcheur. */
export const kmh = (ms: number) => (la(ms) ? DIXIEME.format(ms * 3.6) : RIEN);
export const octets = (o: number) => (o < 1e6 ? `${entier(o / 1e3)}${FIN}Ko` : o < 1e9 ? `${entier(o / 1e6)}${FIN}Mo` : `${DIXIEME.format(o / 1e9)}${FIN}Go`);
export const pluriel = (n: number, un: string, des = un + 's') => `${entier(n)} ${n < 2 ? un : des}`;
export const plat = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// ---------------------------------------------------------------- dates
const HEURE = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }), JOUR = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric' }), DATE = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const bonne = (d: Date | number | null | undefined): Date | null => { if (d === null || d === undefined) return null; const x = new Date(d); return Number.isFinite(x.getTime()) ? x : null; };
export const heure = (d: Date | number | null | undefined) => { const x = bonne(d); return x ? HEURE.format(x) : RIEN; };
export const memeJour = (a: Date | number, b: Date | number) => new Date(a).toDateString() === new Date(b).toDateString();
/** « 15:40 », ou « sam. 27, 15:40 » un autre jour que `ref`. */
export const heureLe = (d: Date | number | null, ref: Date | number) => { const x = bonne(d); return x ? (memeJour(x, ref) ? heure(x) : `${JOUR.format(x)}, ${heure(x)}`) : RIEN; };
export const jourCourt = (d: Date) => { const n = Math.round((new Date(d).setHours(12, 0, 0, 0) - new Date().setHours(12, 0, 0, 0)) / 864e5); return n === 0 ? 'Aujourd’hui' : n === 1 ? 'Demain' : JOUR.format(d); };
export const dateLongue = (d: string | number) => { const x = bonne(typeof d === 'string' ? Date.parse(d) : d); return x ? DATE.format(x).replace(/^1 /, '1er ') : ''; };
/** La même date, ramenée entre 9 h et 16 h : une carte se lit de jour, même préparée le soir. */
export const pleinJour = (d: Date) => { const r = new Date(d), h = r.getHours(); if (h < 9) r.setHours(9, 0, 0, 0); else if (h >= 16) r.setHours(16, 0, 0, 0); return r; };
export const ilYA = (ms: number) => { const s = Math.max(0, (Date.now() - ms) / 1000); return s < 60 ? 'à l’instant' : `il y a ${duree(s)}`; };

// ---------------------------------------------------------------- directions
const ROSE = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'], COURT = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
const rang = (g: number) => Math.round((((g % 360) + 360) % 360) / 45) % 8;
export const versLe = (g: number) => { const n = ROSE[rang(g)]; return /^[eo]/.test(n) ? `à l’${n}` : `au ${n}`; };
export const rose = (g: number | null) => (la(g) ? COURT[rang(g)] : RIEN);

/** Lambert 93 vers WGS84 (conique sécante, ellipsoïde GRS80), à mieux que le centimètre. */
export function lonLat([x, y]: V2): V2 {
  const n = 0.7256077650532670, C = 11754255.426096, e = 0.0818191910428158, xs = 700000, ys = 12655612.049876;
  const dx = x - xs, dy = ys - y, r = Math.hypot(dx, dy), l = -Math.log(r / C) / n; let p = 2 * Math.atan(Math.exp(l)) - Math.PI / 2;
  for (let i = 0; i < 8; i++) { const s = e * Math.sin(p); p = 2 * Math.atan(((1 + s) / (1 - s)) ** (e / 2) * Math.exp(l)) - Math.PI / 2; }
  return [3 + (Math.atan2(dx, dy) / n) * 180 / Math.PI, p * 180 / Math.PI];
}
