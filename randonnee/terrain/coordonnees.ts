// Dire où l'on est : degrés décimaux, degrés-minutes-secondes, UTM (zones 30 à 32), Lambert 93.
// UTM : séries de Krüger au 4e ordre, sur l'ellipsoïde GRS80 (à moins d'un millimètre de WGS84 ici).

import { toWgs84 } from '@parcelx/douar';
import type { V2 } from '../types';

const R = Math.PI / 180, A = 6378137, F = 1 / 298.257222101, N = F / (2 - F), E = Math.sqrt(F * (2 - F));
const A1 = (A / (1 + N)) * (1 + N ** 2 / 4 + N ** 4 / 64);
const ALPHA = [N / 2 - (2 / 3) * N ** 2 + (5 / 16) * N ** 3, (13 / 48) * N ** 2 - (3 / 5) * N ** 3, (61 / 240) * N ** 3];

/** Angle (degrés) entre le nord vrai et celui du quadrillage Lambert 93 : cap du quadrillage = cap vrai - convergence. */
export const convergence = (lon: number) => 0.7256077650 * (lon - 3);

export function utm(lon: number, lat: number): { zone: number; bande: string; est: number; nord: number } {
  const zone = Math.floor((lon + 180) / 6) + 1, l = (lon - (zone * 6 - 183)) * R, s = Math.sin(lat * R);
  const t = Math.sinh(Math.atanh(s) - E * Math.atanh(E * s)), xi = Math.atan2(t, Math.cos(l)), eta = Math.atanh(Math.sin(l) / Math.sqrt(1 + t * t));
  let x = eta, y = xi;
  ALPHA.forEach((a, i) => { const j = 2 * (i + 1); x += a * Math.cos(j * xi) * Math.sinh(j * eta); y += a * Math.sin(j * xi) * Math.cosh(j * eta); });
  return { zone, bande: 'CDEFGHJKLMNPQRSTUVWX'[Math.min(19, Math.floor((lat + 80) / 8))], est: 500000 + 0.9996 * A1 * x, nord: 0.9996 * A1 * y + (lat < 0 ? 1e7 : 0) };
}
const deux = (n: number) => String(n).padStart(2, '0');
/** Les secondes au dixième : 3 m. */
function dms(v: number, plus: string, moins: string) {
  const t = Math.round(Math.abs(v) * 36000), d = Math.floor(t / 36000), m = Math.floor((t % 36000) / 600), s = (t % 600) / 10;
  return `${d}° ${deux(m)}′ ${s.toFixed(1).padStart(4, '0').replace('.', ',')}″ ${v < 0 ? moins : plus}`;
}
const milliers = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ' ');

/** Coordonnées à dicter : la latitude d'abord, comme la demandent les secours. */
export function coordonnees(p: V2): { degres: string; dms: string; utm: string; lambert: string } {
  const [lon, lat] = toWgs84(p[0], p[1]), u = utm(lon, lat);
  return {
    degres: `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
    dms: `${dms(lat, 'N', 'S')}  ${dms(lon, 'E', 'O')}`,
    utm: `${u.zone}${u.bande} ${milliers(u.est)} E ${milliers(u.nord)} N`,
    lambert: `X ${milliers(p[0])} Y ${milliers(p[1])}`,
  };
}
