// La même cabane dans refuges.info et dans OpenStreetMap : les deux bases restent séparées dans les fichiers (leurs licences ne se
// mélangent pas), on ne les rapproche qu'ici, à l'affichage.
import { plat, VIDES } from './codes';
import type { Genre, Lieu } from '../types';

const TOIT = new Set<Genre>(['refuge', 'gite', 'cabane', 'bivouac', 'abri', 'grotte']), EAU = new Set<Genre>(['source', 'fontaine']);
const SORTE = new Set('refuge cabane chalet bivouac abri gite etape cayolar orri jasse bergerie baita bivacco rifugio refugi refugio cabana cabanne hutte capanna source fontaine point eau robinet non garde gardee cab ref caf club alpin francais nouveau nouvelle saint sainte st ste'.split(' '));
const cache = new Map<string, string[]>();
/** Les mots d'un nom qui désignent CE lieu : « Refuge des Oulettes de Gaube » → oulettes, gaube. */
export function propres(nom: string): string[] {
  let m = cache.get(nom); if (!m) { m = plat(nom).split(' ').filter((s) => s.length > 1 && !VIDES.has(s) && !SORTE.has(s)); if (cache.size > 20000) cache.clear(); cache.set(nom, m); } return m;
}
/** Mots à une ou deux lettres près : « Peyreget » et « Peyreguet », « Hilette » et « Hillette ». */
function proche(a: string, b: string): boolean {
  if (a === b) return true; const n = Math.max(a.length, b.length), max = n > 7 ? 2 : n > 4 ? 1 : 0; if (!max || Math.abs(a.length - b.length) > max || a[0] !== b[0]) return false;
  let p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = q; } return p[b.length] <= max;
}
/** 1 : mêmes noms ; 0 : on ne sait pas ; -1 : deux noms différents. */
export function memeNom(a: Lieu, b: Lieu): -1 | 0 | 1 {
  if (!a.nomme || !b.nomme) return 0; const p = propres(a.nom), q = propres(b.nom); if (!p.length || !q.length) return plat(a.nom) === plat(b.nom) ? 1 : 0;
  const court = p.length <= q.length ? p : q, long = court === p ? q : p, n = court.filter((s) => long.some((t) => proche(s, t))).length;
  return n / court.length >= 0.5 ? 1 : -1;
}
const HIVER = /hiver|secours|annexe|dependance|wc|toilet|ancien|ruine/;
/** `r` vient de refuges.info, `o` d'OpenStreetMap ; `d` leur distance, m. */
export function memeLieu(r: Lieu, o: Lieu, d: number): boolean {
  if (EAU.has(r.genre) && EAU.has(o.genre)) { const n = memeNom(r, o); return n > 0 ? d < 120 : n < 0 ? d < 15 : d < 40; }
  if (!TOIT.has(r.genre) || !TOIT.has(o.genre)) return false;
  if (d < 4) return true;
  // Le local d'hiver à côté du refuge gardé et l'ancien refuge sont d'autres toits.
  if (HIVER.test(plat(r.nom)) !== HIVER.test(plat(o.nom)) && r.nomme && o.nomme) return false;
  const n = memeNom(r, o); if (n > 0) return d < 350; if (n < 0) return d < (o.genre === 'abri' || o.genre === 'grotte' ? 10 : 20);
  // Sans nom à comparer : le même endroit, et des toits de même allure.
  return d < (o.genre === 'abri' || o.genre === 'grotte' ? 35 : 80);
}
/** Ce que l'autre base sait et que celle-ci ignore. */
export function completer(r: Lieu, o: Lieu) {
  if (!Number.isFinite(r.z)) r.z = o.z; if (r.places < 0) r.places = o.places;
  if (!r.nomme && o.nomme) { r.nom = o.nom; r.nomme = true; }
  for (const k of ['poele', 'eau', 'matelas', 'couvertures', 'latrines'] as const) r[k] ??= o[k];
}
export const RAYON_DOUBLON = 350;
