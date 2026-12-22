// La réception GNSS en vol, d'après le ciel que laissent voir le relief, le bâti et les arbres du LiDAR.
//
// Ce n'est PAS une prévision à une heure donnée : aucune éphéméride n'est lue. Les satellites sont placés sur des
// constellations nominales régulières (paramètres publiés : inclinaison, altitude, plans), à 16 instants
// répartis sur 24 h, vus de la latitude du lieu ; on garde la valeur médiane. Le « trou » au nord, où aucun satellite ne
// passe, y est donc. Les satellites géostationnaires et régionaux de BeiDou, au-dessus de l'Asie, sont ignorés.

import { colonne } from '../monde/grille';
import { NATURE, type Monde, type Trajectoire, type V3 } from '../types';
import { echantillons, opaque, parTranches, sommet } from './commun';

export interface CielGnss {
  /** Part du ciel libre, 0 à 1, en angle solide ; derrière un feuillage, le ciel compte pour moitié. */
  ouverture: number;
  /** Satellites reçus à un moment ordinaire (estimation) ; derrière un feuillage, un sur deux. */
  satellites: number;
  /** Dilution horizontale de précision (estimation), 25 au plus : sous 1 très bon, au-delà de 2 dégradé, de 5 mauvais. */
  hdop: number;
  /** Élévation de l'horizon opaque (relief, bâti) par azimut, degrés ; le premier au nord, sens horaire. */
  masque: Float32Array;
  /** Élévation de l'horizon arbres compris : au moins `masque`. */
  feuillage: Float32Array;
}

export const AZIMUTS = 48, HDOP_MAX = 25;
const PORTEE = 500, RAD = Math.PI / 180, ELEVATION_MIN = 10 * RAD, INSTANTS = 16;
/** Poids d'un satellite vu à travers un arbre ; pénalité quand des façades proches entourent l'antenne. */
const POIDS_ARBRE = 0.25, REFLETS = 1.5, PROCHE = 40;

/** Satellites, plans, inclinaison (°), demi-grand axe (m), jour sidéral / période ; décalage arbitraire (°). */
const CONSTELLATIONS = [
  [30, 6, 55, 26.56e6, 2, 0],          // GPS
  [24, 3, 56, 29.6e6, 17 / 10, 17],    // Galileo
  [24, 3, 64.8, 25.51e6, 17 / 8, 41],  // GLONASS
  [24, 3, 55, 27.91e6, 13 / 7, 73],    // BeiDou, orbites moyennes
] as const;

/** Un satellite : azimut en cases de l'horizon, tangente de l'élévation, vecteur unitaire est, nord, haut. */
interface Satellite { az: number; tan: number; e: number; n: number; u: number }
const ciels = new Map<number, Satellite[][]>();

function ciel(m: Monde): Satellite[][] {
  // La latitude au quart de degré suffit : 1° de latitude fait 111,2 km, et le Lambert 93 passe à 46,5° N en y = 6 600 000.
  const lat = Math.round((46.5 + (m.grille.y0 - 6.6e6) / 111200) * 4) / 4, connu = ciels.get(lat);
  if (connu) return connu;
  const sl = Math.sin(lat * RAD), cl = Math.cos(lat * RAD), out: Satellite[][] = [];
  for (let t = 0; t < INSTANTS; t++) {
    const l: Satellite[] = [], jour = t / INSTANTS;
    CONSTELLATIONS.forEach(([total, plans, inc, a, tours, dec]) => {
      const parPlan = total / plans, si = Math.sin(inc * RAD), ci = Math.cos(inc * RAD);
      for (let q = 0; q < total; q++) {
        const plan = Math.floor(q / parPlan), omega = ((360 * plan) / plans + dec) * RAD - 2 * Math.PI * jour;
        const w = 2 * Math.PI * ((q % parPlan) / parPlan + plan / total + jour * tours) + dec * RAD, cw = Math.cos(w), sw = Math.sin(w), co = Math.cos(omega), so = Math.sin(omega);
        const x = a * (cw * co - sw * ci * so), y = a * (cw * so + sw * ci * co), z = a * sw * si;
        // Vers le repère du lieu : longitude 0 sans perte de généralité, les plans sont arbitraires.
        const dx = x - 6.371e6 * cl, dz = z - 6.371e6 * sl, r = Math.hypot(dx, y, dz), e = y / r, n = (-sl * dx + cl * dz) / r, u = (cl * dx + sl * dz) / r;
        if (u < Math.sin(ELEVATION_MIN)) continue;
        l.push({ az: (((Math.atan2(e, n) / RAD + 360) % 360) / 360) * AZIMUTS, tan: u / Math.sqrt(1 - u * u), e, n, u });
      }
    });
    out.push(l);
  }
  ciels.set(lat, out);
  return out;
}

const tanO = new Float32Array(AZIMUTS), tanF = new Float32Array(AZIMUTS);
const DX = Float64Array.from({ length: AZIMUTS }, (_, a) => Math.sin((2 * Math.PI * a) / AZIMUTS)), DY = Float64Array.from({ length: AZIMUTS }, (_, a) => Math.cos((2 * Math.PI * a) / AZIMUTS));

/** Remplit `tanO` et `tanF` (tangentes d'élévation) ; rend la part des azimuts fermés par une façade proche. */
function horizon(m: Monde, p: V3): number {
  const g = m.grille, haut = sommet(m) - p[2], x1 = g.x0 + g.nx * g.pas, y1 = g.y0 + g.ny * g.pas, ici = colonne(g, p[0], p[1]);
  let pres = 0;
  // Sous un toit ou un pont : plus de ciel ; sous un arbre : du ciel à travers les feuilles.
  const couvert = m.dessus[ici] > p[2] + 1 ? (opaque(m, ici) > p[2] + 1 ? 2 : m.nature[ici] === NATURE.vegetation ? 1 : 0) : 0;
  tanO.fill(couvert === 2 ? 1e6 : 0); tanF.fill(couvert ? 1e6 : 0);
  if (couvert === 2) return 1;
  for (let a = 0; a < AZIMUTS; a++) {
    let o = 0, f = tanF[a], loin = Infinity;
    for (let d = g.pas; d < PORTEE; d += Math.max(g.pas, d * 0.04)) {
      if (haut / d <= o) break;
      const x = p[0] + DX[a] * d, y = p[1] + DY[a] * d;
      if (x < g.x0 || y < g.y0 || x >= x1 || y >= y1) break;   // hors de la zone : inconnu, compté comme dégagé
      const c = Math.floor((y - g.y0) / g.pas) * g.nx + Math.floor((x - g.x0) / g.pas), t = (m.dessus[c] - p[2]) / d;
      if (t <= o) continue;
      const v = (opaque(m, c) - p[2]) / d;
      if (v > o) { o = v; loin = d; }
      if (m.nature[c] === NATURE.vegetation && t > f) f = t;
    }
    tanO[a] = o; tanF[a] = Math.max(o, f);
    if (loin < PROCHE && o > 0.27) pres++;                    // une paroi à plus de 15° au-dessus de l'antenne
  }
  return pres / AZIMUTS;
}

/** Ciel, satellites et HDOP au point p, d'après l'horizon en mémoire. */
function mesurer(m: Monde, p: V3): { ouverture: number; satellites: number; hdop: number } {
  const reflets = 1 / (1 + REFLETS * horizon(m, p));
  let libre = 0;
  for (let a = 0; a < AZIMUTS; a++) libre += 1 - (tanO[a] / Math.hypot(1, tanO[a]) + tanF[a] / Math.hypot(1, tanF[a])) / 2;
  const dops: number[] = [], S = new Float64Array(10);
  let recus = 0;
  for (const sats of ciel(m)) {
    // Moindres carrés pondérés : trois axes et une horloge, éliminée à la fin ; il reste une matrice 3 × 3. Une seule
    // horloge : les décalages entre constellations sont stables, un récepteur les a déjà mesurés au décollage.
    S.fill(0);
    for (const s of sats) {
      const a = Math.floor(s.az) % AZIMUTS, b = (a + 1) % AZIMUTS, k = s.az - Math.floor(s.az);
      if (s.tan <= tanO[a] * (1 - k) + tanO[b] * k) continue;
      const net = s.tan > tanF[a] * (1 - k) + tanF[b] * k;
      // Un satellite bas traverse plus d'atmosphère et reçoit plus de reflets : il compte moins, comme dans un récepteur.
      const w = (net ? 1 : POIDS_ARBRE) * reflets * Math.min(1, 2 * s.u);
      recus += net ? 1 : 0.5;
      S[0] += w; S[1] += w * s.e; S[2] += w * s.n; S[3] += w * s.u; S[4] += w * s.e * s.e; S[5] += w * s.e * s.n; S[6] += w * s.e * s.u; S[7] += w * s.n * s.n; S[8] += w * s.n * s.u; S[9] += w * s.u * s.u;
    }
    if (!S[0]) { dops.push(HDOP_MAX); continue; }
    const ee = S[4] - (S[1] * S[1]) / S[0], en = S[5] - (S[1] * S[2]) / S[0], eu = S[6] - (S[1] * S[3]) / S[0];
    const nn = S[7] - (S[2] * S[2]) / S[0], nu = S[8] - (S[2] * S[3]) / S[0], uu = S[9] - (S[3] * S[3]) / S[0];
    const A = nn * uu - nu * nu, B = ee * uu - eu * eu, det = ee * A - en * (en * uu - nu * eu) + eu * (en * nu - nn * eu);
    dops.push(det > 1e-6 ? Math.min(HDOP_MAX, Math.sqrt((A + B) / det)) : HDOP_MAX);
  }
  dops.sort((a, b) => a - b);
  return { ouverture: libre / AZIMUTS, satellites: Math.round(recus / INSTANTS), hdop: (dops[INSTANTS / 2 - 1] + dops[INSTANTS / 2]) / 2 };
}

/** Le ciel vu d'un point (Lambert 93, altitude). */
export function cielGnss(m: Monde, p: V3): CielGnss {
  const r = mesurer(m, p), degres = (t: Float32Array) => t.map((v) => Math.atan(v) / RAD);
  return { ...r, masque: degres(tanO), feuillage: degres(tanF) };
}

export interface GnssVol { s: Float32Array; hdop: Float32Array; ouverture: Float32Array; pire: { s: number; hdop: number } }
const deja = new WeakMap<Trajectoire, { m: Monde; r: Promise<GnssVol> }>();

/** La réception tout le long du vol, un point tous les 5 m. Le même vol n'est calculé qu'une fois. */
export function gnssLeLong(m: Monde, t: Trajectoire): Promise<GnssVol> {
  const d = deja.get(t);
  if (d?.m === m) return d.r;
  const r = (async () => {
    const ech = echantillons(t.points, 5), n = ech.length, s = new Float32Array(n), hdop = new Float32Array(n), ouverture = new Float32Array(n), pire = { s: 0, hdop: 0 };
    await parTranches(n, (i) => {
      const q = t.points[ech[i]], c = mesurer(m, q.p);
      s[i] = q.s; hdop[i] = c.hdop; ouverture[i] = c.ouverture;
      if (c.hdop > pire.hdop) { pire.s = q.s; pire.hdop = c.hdop; }
    });
    return { s, hdop, ouverture, pire };
  })();
  deja.set(t, { m, r });
  return r;
}
