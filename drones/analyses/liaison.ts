// La vue et la radio entre le télépilote et son drone : un rayon tiré dans le volume LiDAR.
//
// Bilan de liaison (ESTIMATION, matériel grand public à 2,4 GHz) : 20 dBm de puissance rayonnée, la limite
// européenne de la bande ; antenne de réception 3 dBi ; 3 dB de pertes diverses ; seuil de réception -96 dBm.
// S'y ajoutent l'espace libre, la diffraction sur UNE arête, la plus gênante (UIT-R P.526), et les arbres. Les
// interférences, souvent le vrai facteur limitant en ville, ne sont pas connues ; à l’inverse, les réflexions sur les
// façades, ignorées ici, sauvent parfois la liaison derrière un immeuble.

import { distance, hauteur } from '../monde/grille';
import { NATURE, type Monde, type Trajectoire, type V2, type V3 } from '../types';
import { echantillons, opaque, parTranches } from './commun';

export interface Liaison {
  /** Aucun obstacle entre les deux : ni relief, ni bâti, ni arbre. Un câble ne compte pas. */
  vue: boolean;
  /** Part libre du rayon de la première zone de Fresnel, au point le plus serré, 0 à 1 ; 0,6 suffit. */
  fresnel: number;
  /** Mètres, en ligne droite. */
  distance: number;
  /** Ce qu'il reste avant de perdre la liaison (dB, estimation) ; négatif : perdue. */
  margeDb: number;
}

const PUISSANCE = 20, GAIN = 3, PERTES = 3, SEUIL = -96;
/** Un feuillage : ordre de grandeur à 2,4 GHz, plafonné (au-delà, l'onde passe autour). */
const DB_PAR_M_ARBRE = 0.5, ARBRE_MAX = 30;
/** Les yeux et la radiocommande d'un télépilote debout (m). */
export const YEUX = 1.7;

/** Perte sur une arête unique, UIT-R P.526 : `nu` sans dimension, positif si l'arête dépasse la ligne. */
export const arete = (nu: number) => (nu <= -0.78 ? 0 : 6.9 + 20 * Math.log10(Math.sqrt((nu - 0.1) ** 2 + 1) + nu - 0.1));

interface Rayon { libre: boolean; fresnel: number; nu: number; nuArbre: number; arbres: number }

/** Parcourt le segment a → b. Longueur d'onde nulle : la vue seule, arrêt au premier obstacle. */
function parcourir(m: Monde, a: V3, b: V3, onde: number): Rayon {
  const g = m.grille, L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), bout = Math.min(2, L / 3), r: Rayon = { libre: true, fresnel: 1, nu: -9, nuArbre: -9, arbres: 0 };
  if (L < 1) return r;
  const u: V3 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L, (b[2] - a[2]) / L], q: V3 = [0, 0, 0], x1 = g.x0 + g.nx * g.pas, y1 = g.y0 + g.ny * g.pas;
  for (let t = bout, pas = 0; t < L - bout; t += pas) {
    q[0] = a[0] + u[0] * t; q[1] = a[1] + u[1] * t; q[2] = a[2] + u[2] * t;
    pas = g.pas;
    if (q[0] < g.x0 || q[1] < g.y0 || q[0] >= x1 || q[1] >= y1) continue;   // hors de la zone : inconnu, compté libre
    const o = Math.floor((q[1] - g.y0) / g.pas) * g.nx + Math.floor((q[0] - g.x0) / g.pas), dz = q[2] - m.dessus[o], d = distance(g, q);
    // Au-dessus de tout, la hauteur est exacte et la grille arrondie au voxel : on garde la plus petite des deux.
    let libre = dz >= 0 ? Math.min(dz, d + g.pas / 2) : d >= g.pasZ ? d : -1;
    const dur = libre < 0 ? opaque(m, o) - q[2] : 0, arbre = libre < 0 && dur <= 0 && m.nature[o] === NATURE.vegetation;
    if (libre < 0 && dur <= 0 && !arbre) libre = g.pas / 2;                   // un câble : il ne cache rien
    if (libre >= 0) pas = Math.min(20, Math.max(g.pas * 0.7, libre * 0.6));
    else { r.libre = false; r.fresnel = 0; if (!onde) return r; pas = g.pas * 0.7; }
    if (!onde) continue;
    const k = Math.sqrt((2 * L) / (onde * t * (L - t)));                      // de mètres en « nu »
    if (libre >= 0) { r.fresnel = Math.min(r.fresnel, (libre * k) / Math.SQRT2); r.nu = Math.max(r.nu, -libre * k); }
    else if (arbre) { r.arbres += pas; r.nuArbre = Math.max(r.nuArbre, -dz * k); }
    else r.nu = Math.max(r.nu, dur * k);
  }
  return r;
}

export function liaison(m: Monde, pilote: V3, p: V3, frequenceGHz = 2.4): Liaison {
  const r = parcourir(m, pilote, p, 0.299792458 / frequenceGHz), d = Math.max(1, Math.hypot(p[0] - pilote[0], p[1] - pilote[1], p[2] - pilote[2]));
  const espace = 20 * Math.log10(d / 1000) + 20 * Math.log10(frequenceGHz * 1000) + 32.44;
  // Le bois : l'onde le traverse ou passe par-dessus, au plus facile.
  const bois = r.arbres ? Math.min(ARBRE_MAX, r.arbres * DB_PAR_M_ARBRE, arete(r.nuArbre)) : 0;
  return { vue: r.libre, fresnel: r.fresnel, distance: d, margeDb: PUISSANCE + GAIN - PERTES - espace - arete(r.nu) - bois - SEUIL };
}

/** `perdue` : tronçons sans vue directe, en mètres depuis le décollage. */
export interface LiaisonVol { s: Float32Array; margeDb: Float32Array; vue: Uint8Array; perdue: [number, number][]; distanceMax: number }
const deja = new WeakMap<Trajectoire, { m: Monde; cle: string; r: Promise<LiaisonVol> }>();

/** La liaison tout le long du vol, un point tous les 5 m. */
export function liaisonLeLong(m: Monde, pilote: V3, t: Trajectoire): Promise<LiaisonVol> {
  const cle = pilote.join(), d = deja.get(t);
  if (d?.m === m && d.cle === cle) return d.r;
  const r = (async () => {
    const ech = echantillons(t.points, 5), n = ech.length, s = new Float32Array(n), margeDb = new Float32Array(n), vue = new Uint8Array(n), perdue: [number, number][] = [];
    let distanceMax = 0;
    await parTranches(n, (i) => {
      const q = t.points[ech[i]], l = liaison(m, pilote, q.p);
      s[i] = q.s; margeDb[i] = l.margeDb; vue[i] = +l.vue; distanceMax = Math.max(distanceMax, l.distance);
    });
    // La coupure tombe entre deux points : on la met au milieu.
    for (let i = 0; i < n; i++) if (!vue[i]) {
      const debut = i ? (s[i - 1] + s[i]) / 2 : s[0];
      while (i + 1 < n && !vue[i + 1]) i++;
      perdue.push([debut, i + 1 < n ? (s[i] + s[i + 1]) / 2 : s[n - 1]]);
    }
    return { s, margeDb, vue, perdue, distanceMax };
  })();
  deja.set(t, { m, cle, r });
  return r;
}

/**
 * Où se tenir : autour du départ, le point du sol d'où l'on voit la plus grande part du vol ; à égalité, le plus
 * proche du départ. Le sol nu seulement : ni toit, ni eau, ni sous-bois, ni forte pente. Rien ne dit que
 * l'endroit est accessible ou public.
 */
export async function meilleurPoste(m: Monde, depart: V2, t: Trajectoire, rayon = 60): Promise<{ p: V3; part: number }> {
  const g = m.grille, choix: { p: V3; r: number }[] = [], pts = echantillons(t.points, Math.max(15, t.longueur / 120)).map((i) => t.points[i].p);
  for (let r = 0; r <= rayon; r += rayon / 5) for (let k = 0, n = r ? 16 : 1; k < n; k++) {
    const x = depart[0] + r * Math.sin((2 * Math.PI * k) / n), y = depart[1] + r * Math.cos((2 * Math.PI * k) / n);
    const i = Math.floor((x - g.x0) / g.pas), j = Math.floor((y - g.y0) / g.pas), o = j * g.nx + i;
    if (i < 1 || j < 1 || i >= g.nx - 1 || j >= g.ny - 1) continue;
    if (r && (m.nature[o] !== NATURE.sol || m.dessus[o] - m.sol[o] > 0.8 || Math.hypot(m.sol[o + 1] - m.sol[o - 1], m.sol[o + g.nx] - m.sol[o - g.nx]) / (2 * g.pas) > 0.35)) continue;
    choix.push({ p: [x, y, m.sol[o] + YEUX], r });
  }
  let mieux: { p: V3; part: number } = { p: choix[0]?.p ?? [depart[0], depart[1], hauteur(g, m.sol, depart[0], depart[1]) + YEUX], part: 0 }, note = -Infinity;
  await parTranches(choix.length, (i) => {
    const c = choix[i];
    let vus = 0;
    for (const p of pts) if (parcourir(m, c.p, p, 0).libre) vus++;
    const part = pts.length ? vus / pts.length : 0, n = part - (0.03 * c.r) / rayon;
    if (n > note) { note = n; mieux = { p: c.p, part }; }
  });
  return mieux;
}
