// Les références d'altitude. C'est ici que des drones s'écrasent : la même antenne est à 85 m « IGN69 », à
// 134 m « ellipsoïde » et à 40 m « du décollage ». Le monde de l'exemple est en IGN69 (IGN78 en Corse).
//
//   hauteur ellipsoïdale (WGS 84, RGF93) = altitude IGN69 + ondulation RAF20
//   altitude EGM96 (GPS « niveau de la mer », KML, MAVLink) = hauteur ellipsoïdale - ondulation EGM96
//
// Mesuré contre la grille RAF20 complète : 99 % des points à moins de 10 cm, 28 cm au pire (haute montagne).
// IGN69 et EGM96 diffèrent de 0,6 m en moyenne, de 2,3 m au plus. On confond ici RGF93 et WGS 84 : la
// dérive du continent (environ 0,9 m depuis 1989) est sous la précision d'un GPS sans RTK.

import { EGM96, RAC23, RAF20 } from './ondulation';

interface Brute { lon: number; lat: number; pasLon: number; pasLat: number; nx: number; ny: number; d: string }

const lues = new Map<Brute, Float32Array>();

function valeurs(g: Brute): Float32Array {
  let v = lues.get(g);
  if (v) return v;
  const b = atob(g.d);
  v = new Float32Array(g.nx * g.ny);
  const q = new Int32Array(v.length);
  for (let o = 0, k = 0; o < q.length; o++) {
    const i = o % g.nx, haut = o >= g.nx;
    const prevu = i && haut ? q[o - 1] + q[o - g.nx] - q[o - g.nx - 1] : i ? q[o - 1] : haut ? q[o - g.nx] : 0;
    let e = b.charCodeAt(k++) - 127;
    if (e === 128) { e = b.charCodeAt(k) * 256 + b.charCodeAt(k + 1) - 32768; k += 2; }
    q[o] = prevu + e;
    v[o] = q[o] / 100;
  }
  lues.set(g, v);
  return v;
}

/** Bicubique (Catmull-Rom) : deux fois moins d'erreur que le bilinéaire en montagne, à grille égale. */
function lire(g: Brute, lon: number, lat: number, cubique: boolean): number {
  const v = valeurs(g);
  const fx = Math.min(g.nx - 1, Math.max(0, (lon - g.lon) / g.pasLon)), fy = Math.min(g.ny - 1, Math.max(0, (g.lat - lat) / g.pasLat));
  const i = Math.min(g.nx - 2, Math.floor(fx)), j = Math.min(g.ny - 2, Math.floor(fy)), a = fx - i, b = fy - j;
  const en = (p: number, q: number) => v[q * g.nx + p];
  if (!cubique) return (en(i, j) * (1 - a) + en(i + 1, j) * a) * (1 - b) + (en(i, j + 1) * (1 - a) + en(i + 1, j + 1) * a) * b;
  const cub = (m: number, n: number, o: number, p: number, t: number) => n + 0.5 * t * (o - m + t * (2 * m - 5 * n + 4 * o - p + t * (3 * (n - o) + p - m)));
  // Hors de la grille, on prolonge en ligne droite.
  const ligne = (q: number) => cub(i ? en(i - 1, q) : 2 * en(0, q) - en(1, q), en(i, q), en(i + 1, q), i + 2 < g.nx ? en(i + 2, q) : 2 * en(i + 1, q) - en(i, q), a);
  const l1 = ligne(j), l2 = ligne(j + 1);
  return cub(j ? ligne(j - 1) : 2 * l1 - l2, l1, l2, j + 2 < g.ny ? ligne(j + 2) : 2 * l2 - l1, b);
}

export const enCorse = (lon: number, lat: number) => lon > 8.35 && lon < 9.8 && lat > 41.2 && lat < 43.25;

/** Métropole et ses abords, là où les grilles valent quelque chose. */
export const enFrance = (lon: number, lat: number) => lon > -5.5 && lon < 9.9 && lat > 41.2 && lat < 51.5;

/** Hauteur du géoïde IGN (RAF20, RAC23 en Corse) au-dessus de l'ellipsoïde, en mètres. */
export const ondulation = (lon: number, lat: number) => lire(enCorse(lon, lat) ? RAC23 : RAF20, lon, lat, true);

/** La même pour EGM96, le « niveau de la mer » des GPS. */
export const ondulationEgm96 = (lon: number, lat: number) => lire(EGM96, lon, lat, false);

export const versEllipsoide = (z: number, lon: number, lat: number) => z + ondulation(lon, lat);
export const depuisEllipsoide = (h: number, lon: number, lat: number) => h - ondulation(lon, lat);
export const versEgm96 = (z: number, lon: number, lat: number) => z + ondulation(lon, lat) - ondulationEgm96(lon, lat);
export const depuisEgm96 = (z: number, lon: number, lat: number) => z - ondulation(lon, lat) + ondulationEgm96(lon, lat);
