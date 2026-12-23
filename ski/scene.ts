// Ouvrir la carte Douar et y brancher le moteur. Partagé par la page et par les ateliers.
import { DouarMap, toL93 } from '@parcelx/douar';
import { Moteur } from './rendu/moteur';
import { API, CLE } from './cle';
import type { Aspect, Station } from './types';

export const ASPECT: Aspect = { nuit: 0, neige: 0, vent: [2, -1], soleil: [225, 28], pentes: false, couleurs: 63, usages: 0b01111111, piste: -1, remontee: -1, sobre: false };

/** 0 téléphone modeste, 1 téléphone, 2 ordinateur. */
export function niveauAppareil(): 0 | 1 | 2 {
  const tactile = matchMedia('(pointer: coarse)').matches, n = navigator as Navigator & { deviceMemory?: number };
  return !tactile ? 2 : (n.deviceMemory ?? 8) <= 4 || (n.hardwareConcurrency ?? 8) <= 4 ? 0 : 1;
}
/** Une vue de trois quarts sur la station, depuis l'aval : on voit les pistes de face. `cache` : part du bas de l'écran couverte par la feuille. */
export function vueStation(s: Station, cache = 0) {
  const g = Math.max(s.largeur, s.hauteur) - 2400, [x, y] = toL93(...s.centre);
  let hx = 0, hy = 0, n = 0; for (const p of s.pistes) if (p.usage === 0) { const k = p.ligne.length - 3; hx += (p.ligne[0] - p.ligne[k]) ; hy += p.ligne[1] - p.ligne[k + 1]; n++; }
  const cap = n ? (Math.atan2(hx, hy) * 180) / Math.PI : 0;
  const distance = Math.min(17000, Math.max(1800, g * (1.05 + 0.35 * cache))), dec = distance * 0.42 * cache, a = (cap * Math.PI) / 180;
  return { target: [x - Math.sin(a) * dec, y - Math.cos(a) * dec, s.alt[0] * 0.55 + s.alt[1] * 0.45] as [number, number, number], distance, bearing: cap, pitch: -38 - 8 * cache };
}
export async function ouvrir(conteneur: string | HTMLElement, station: Station, reglages: Parameters<typeof DouarMap.create>[0]['settings'], style?: Parameters<typeof DouarMap.create>[0]['style'], aspect: Aspect = { ...ASPECT }) {
  const niveau = niveauAppareil();
  const map = await DouarMap.create({ container: conteneur, accessKey: CLE, apiUrl: API, keyboard: false, loader: false, style, settings: reglages, theme: 'light', ...vueStation(station) });
  const moteur = new Moteur(map, aspect, niveau); moteur.station = station;
  return { map, moteur, aspect, station, niveau };
}

/** Azimut (depuis le nord) et hauteur du soleil, en degrés, à `h` heures de Paris. L'été, on montre un 1er février : la carte est enneigée. */
export function soleilA(h: number, lon: number, lat: number): [number, number] {
  const d = new Date(), hiver = d.getMonth() < 4 || d.getMonth() > 9, jour = hiver ? Math.floor((+d - +new Date(d.getFullYear(), 0, 0)) / 864e5) : 32, R = Math.PI / 180;
  const decl = -23.44 * Math.cos(((jour + 10) * 2 * Math.PI) / 365.25) * R, H = 15 * (h - 1 + lon / 15 - 12) * R, f = lat * R;
  const haut = Math.asin(Math.sin(f) * Math.sin(decl) + Math.cos(f) * Math.cos(decl) * Math.cos(H)), az = Math.atan2(-Math.cos(decl) * Math.sin(H), Math.sin(decl) * Math.cos(f) - Math.cos(decl) * Math.sin(f) * Math.cos(H));
  return [((az / R) + 360) % 360, haut / R];
}
