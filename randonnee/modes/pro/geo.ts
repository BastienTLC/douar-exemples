// Le nord, le soleil et les quadrillages. Le nord de la carte (Lambert 93) n'est pas le nord géographique : dans l'ouest des
// Pyrénées ils diffèrent de plus de 2°. Azimuts et expositions sont DITS depuis le nord géographique, calculés dans la grille.

import { toWgs84 } from '@parcelx/douar';

const RAD = Math.PI / 180;
/** Azimut du nord géographique dans la grille Lambert 93 (degrés) : azimut de grille = azimut vrai + convergence. */
export const convergence = (lon: number) => 0.725607765 * (3 - lon);

/** WGS84 vers UTM (série de Krüger), dans le fuseau donné. */
export function utm(lon: number, lat: number, fuseau: number): [number, number] {
  const e = Math.sqrt(0.00669437999014), n = 0.00167922038638, n2 = n * n, n3 = n2 * n, A = (6378137 / (1 + n)) * (1 + n2 / 4 + (n2 * n2) / 64);
  const a = [n / 2 - (2 * n2) / 3 + (5 * n3) / 16, (13 * n2) / 48 - (3 * n3) / 5, (61 * n3) / 240], p = lat * RAD, l = (lon - (6 * fuseau - 183)) * RAD;
  const t = Math.sinh(Math.atanh(Math.sin(p)) - e * Math.atanh(e * Math.sin(p))), xi = Math.atan2(t, Math.cos(l)), eta = Math.asinh(Math.sin(l) / Math.hypot(t, Math.cos(l)));
  let N = xi, E = eta; for (let j = 1; j <= 3; j++) { N += a[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta); E += a[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta); }
  return [500000 + 0.9996 * A * E, 0.9996 * A * N];
}
export const fuseauDe = (lon: number) => Math.floor((lon + 180) / 6) + 1;

/** Unité (m) des variables du polynôme ci-dessous. */
export const UNITE_UTM = 10_000;
/**
 * Lambert 93 vers UTM au second degré autour d'un point : assez juste pour tracer des lignes sur 40 km. Écrit 12 nombres :
 * (E, E x, E y, E xx), (N, N x, N y, N xx), (E xy, E yy, N xy, N yy) ; E et N sont comptés depuis `base` (m, au kilomètre).
 */
export function polynomeUtm(x: number, y: number, o: Float32Array, i: number): { fuseau: number; base: [number, number] } {
  const h = UNITE_UTM, fuseau = fuseauDe(toWgs84(x, y)[0]), f = (u: number, v: number) => { const [lo, la] = toWgs84(x + u * h, y + v * h); return utm(lo, la, fuseau); };
  const c = f(0, 0), e = f(1, 0), w = f(-1, 0), n = f(0, 1), s = f(0, -1), ne = f(1, 1), sw = f(-1, -1), nw = f(-1, 1), se = f(1, -1), base: [number, number] = [Math.round(c[0] / 1000) * 1000, Math.round(c[1] / 1000) * 1000];
  for (const k of [0, 1]) {
    o.set([c[k] - base[k], (e[k] - w[k]) / 2, (n[k] - s[k]) / 2, (e[k] + w[k]) / 2 - c[k]], i + 4 * k);
    o[i + 8 + 2 * k] = (ne[k] + sw[k] - nw[k] - se[k]) / 4; o[i + 9 + 2 * k] = (n[k] + s[k]) / 2 - c[k];
  }
  return { fuseau, base };
}

/** Déclinaison du soleil (rad) d'après sa place dans le ciel : assez pour retrouver toute sa course ce jour-là, sans la date. */
export function declinaison(az: number, haut: number, lat: number): number {
  const s = Math.sin(lat * RAD) * Math.sin(haut * RAD) + Math.cos(lat * RAD) * Math.cos(haut * RAD) * Math.cos(az * RAD), m = 23.45 * RAD;
  return Math.max(-m, Math.min(m, Math.asin(Math.max(-1, Math.min(1, s)))));
}
export interface Instant { /** azimut vrai et hauteur, degrés */ az: number; haut: number; heures: number }
/** La course du jour, du lever au coucher, en tranches d'environ `minutes` (le soleil au milieu de chacune). */
export function course(dec: number, lat: number, minutes: number): Instant[] {
  const p = lat * RAD, demi = Math.acos(Math.max(-1, Math.min(1, -Math.tan(p) * Math.tan(dec)))), heures = (demi / RAD) * (2 / 15), n = Math.max(1, Math.round((heures * 60) / minutes));
  return Array.from({ length: n }, (_, k) => {
    const H = demi * (((k + 0.5) / n) * 2 - 1), haut = Math.asin(Math.sin(p) * Math.sin(dec) + Math.cos(p) * Math.cos(dec) * Math.cos(H));
    const az = Math.atan2(-Math.cos(dec) * Math.sin(H), Math.sin(dec) * Math.cos(p) - Math.cos(dec) * Math.sin(p) * Math.cos(H));
    return { az: (az / RAD + 360) % 360, haut: haut / RAD, heures: heures / n };
  });
}

/** Baisse apparente d'un point à la distance d (m) : COURBURE × d². Rondeur de la Terre moins la réfraction moyenne (k = 0,13). */
export const COURBURE = (1 - 0.13) / (2 * 6_371_000);
