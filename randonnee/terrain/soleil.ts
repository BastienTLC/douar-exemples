// Où est le soleil : l'algorithme de la NOAA (Meeus, série courte), à une minute près aux latitudes françaises.
// L'horizon est celui de la mer : dans une vallée, le soleil passe derrière la crête bien avant l'heure donnée ici.

const R = Math.PI / 180, JOUR = 864e5;
const sin = (d: number) => Math.sin(d * R), cos = (d: number) => Math.cos(d * R), mod = (a: number, n: number) => ((a % n) + n) % n;

/** Déclinaison (degrés) et équation du temps (minutes) à cet instant. */
function astre(ms: number) {
  const t = (ms / JOUR + 2440587.5 - 2451545) / 36525, l0 = mod(280.46646 + t * (36000.76983 + t * 0.0003032), 360), m = 357.52911 + t * (35999.05029 - 0.0001537 * t), e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const c = sin(m) * (1.914602 - t * (0.004817 + 0.000014 * t)) + sin(2 * m) * (0.019993 - 0.000101 * t) + sin(3 * m) * 0.000289, om = 125.04 - 1934.136 * t, lam = l0 + c - 0.00569 - 0.00478 * sin(om);
  const ob = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 + 0.00256 * cos(om), y = Math.tan((ob / 2) * R) ** 2;
  const eq = (4 / R) * (y * sin(2 * l0) - 2 * e * sin(m) + 4 * e * y * sin(m) * cos(2 * l0) - 0.5 * y * y * sin(4 * l0) - 1.25 * e * e * sin(2 * m));
  return { dec: Math.asin(sin(ob) * sin(lam)) / R, eq };
}
/** Azimut (depuis le nord VRAI) et hauteur (réfraction comprise), degrés. */
export function soleil(lon: number, lat: number, ms: number): [number, number] {
  const { dec, eq } = astre(ms), h = mod(mod(ms / 60000, 1440) + eq + 4 * lon, 1440) / 4 - 180;
  const v = Math.asin(Math.min(1, Math.max(-1, sin(lat) * sin(dec) + cos(lat) * cos(dec) * cos(h)))) / R;
  const az = mod(Math.atan2(sin(h), cos(h) * sin(lat) - Math.tan(dec * R) * cos(lat)) / R + 180, 360);
  const refr = v > 85 ? 0 : v > -0.575 ? 1.02 / Math.tan((v + 10.3 / (v + 5.11)) * R) / 60 : -20.774 / Math.tan(v * R) / 3600;
  return [az, v + refr];
}

const PARIS = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
/** Lever et coucher du jour civil français qui contient `jour`. `sous` : hauteur du centre (-0,833° : bord du disque ; -6° : on y voit encore). */
export function lever(lon: number, lat: number, jour: Date, sous = -0.833): { lever: Date | null; coucher: Date | null } {
  const midi = Date.parse(`${PARIS.format(jour)}T12:00:00Z`), minuit = midi - JOUR / 2;
  const chercher = (signe: 1 | -1) => {
    let t = midi;
    for (let i = 0; i < 4; i++) {
      const { dec, eq } = astre(t), c = (sin(sous) - sin(lat) * sin(dec)) / (cos(lat) * cos(dec)); if (Math.abs(c) > 1) return null;
      t = minuit + (720 - 4 * lon - eq + (signe * 4 * Math.acos(c)) / R) * 60000;
    }
    return new Date(t);
  };
  return { lever: chercher(-1), coucher: chercher(1) };
}
