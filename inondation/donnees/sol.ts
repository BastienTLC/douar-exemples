// Le sol : ce qu'il avale, ce qu'il garde, ce qui freine l'eau dessus.
//   - la texture (sable, argile, matière organique, cailloux) vient de SoilGrids 2.0 (ISRIC, 250 m, CC-BY 4.0 ;
//     Poggio et al., SOIL 7, 217-240, 2021) ;
//   - les fonctions de pédotransfert de Saxton et Rawls (Soil Sci. Soc. Am. J. 70, 1569-1578, 2006) en tirent la
//     porosité, la capacité au champ, le point de flétrissement et la conductivité à saturation ;
//   - la nature du sol vue par CoSIA (IGN) corrige : sous une forêt le sol est ouvert, un chemin est tassé.
// À 250 m près, c'est la couleur dominante du terrain, pas une analyse de la parcelle.

import { lireTiff, type Carte } from './images';
import { recevoir } from './lecture';
import { borner, plusProche } from './grille';
import type { Lieu } from '../types';

/** Coins de la zone en longitude, latitude : sud-ouest, sud-est, nord-ouest, nord-est. */
export type Coins = [number, number][];

// ---------------------------------------------------------------- SoilGrids

const PROPRIETES = ['sand', 'clay', 'soc', 'cfvo'] as const;
type Propriete = (typeof PROPRIETES)[number];
/** Le dessus (ce que la pluie rencontre) et le fond (ce par où l'eau s'en va). */
const COUCHES = ['5-15cm', '60-100cm'] as const;

/** Sol par défaut si SoilGrids se tait : un limon moyen (estimé), en pour cent, comme les pixels ci-dessous. */
const DEFAUT: Profil = { sand: 40, clay: 20, soc: 1.5, cfvo: 10 };
type Profil = Record<Propriete, number>;

export interface Texture { /** pixels, rangée 0 au nord */ l: number; h: number; lon0: number; lat0: number; px: number; py: number; dessus: Profil[]; fond: Profil[]; source: 'soilgrids' | 'defaut'; combles: number }

const MARGE = 0.02;   // degrés (~2 km) : en ville SoilGrids est vide, il faut voir les champs d'à côté

export async function soilgrids(coins: Coins): Promise<Texture> {
  const lon = coins.map((c) => c[0]), lat = coins.map((c) => c[1]), f = (v: number) => v.toFixed(4), crs = 'http://www.opengis.net/def/crs/EPSG/0/4326';
  const b = [Math.min(...lon) - MARGE, Math.max(...lon) + MARGE, Math.min(...lat) - MARGE, Math.max(...lat) + MARGE];
  const lire = async (p: Propriete, c: string): Promise<Carte> => {
    const q = `map=/map/${p}.map&SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage&COVERAGEID=${p}_${c}_mean&FORMAT=image/tiff&SUBSET=long(${f(b[0])},${f(b[1])})&SUBSET=lat(${f(b[2])},${f(b[3])})&SUBSETTINGCRS=${crs}&OUTPUTCRS=${crs}`;
    const r = await recevoir(`https://maps.isric.org/mapserv?${q}`, 12_000, 1);
    if (!r) throw new Error('SoilGrids vide');
    return lireTiff(r);
  };
  try {
    const cartes = await Promise.all(COUCHES.flatMap((c) => PROPRIETES.map((p) => lire(p, c)))), { l, h, x0, y0, px, py } = cartes[0];
    if (cartes.some((c) => c.l !== l || c.h !== h)) throw new Error('SoilGrids incohérent');
    // Zéro (ou négatif) partout : pas de sol décrit (ville, eau). On prend le pixel décrit le plus proche.
    const vrai = (k: number) => cartes[0].v[k] > 0 && cartes[1].v[k] > 0 && cartes[4].v[k] > 0, de = plusProche(l, h, vrai);
    if (de[0] < 0) throw new Error('SoilGrids sans valeur ici');
    // Unités de SoilGrids : g/kg pour sable et argile, dg/kg pour le carbone, cm³/dm³ pour les cailloux.
    const profil = (o: number) => Array.from({ length: l * h }, (_, k): Profil => ({ sand: cartes[o].v[de[k]] / 10, clay: cartes[o + 1].v[de[k]] / 10, soc: Math.max(0, cartes[o + 2].v[de[k]]) / 100, cfvo: Math.max(0, cartes[o + 3].v[de[k]]) / 10 }));
    let vides = 0, dedans = 0;
    for (let k = 0; k < l * h; k++) {
      const X = x0 + ((k % l) + 0.5) * px, Y = y0 - (Math.floor(k / l) + 0.5) * py;
      if (X > b[0] + MARGE && X < b[1] - MARGE && Y > b[2] + MARGE && Y < b[3] - MARGE) { dedans++; if (!vrai(k)) vides++; }
    }
    return { l, h, lon0: x0, lat0: y0, px, py, dessus: profil(0), fond: profil(4), source: 'soilgrids', combles: dedans ? vides / dedans : 0 };
  } catch {
    return { l: 1, h: 1, lon0: b[0], lat0: b[3], px: 1, py: 1, dessus: [DEFAUT], fond: [{ ...DEFAUT, soc: 0.5 }], source: 'defaut', combles: 0 };
  }
}

// ---------------------------------------------------------------- pédotransfert

/** Saxton et Rawls 2006, équations 1 à 5, 15 et 16. Sable et argile en fraction, matière organique en %. Teneurs en m³/m³, Ks en mm/h. */
export function saxton(S: number, C: number, OM: number) {
  // La régression couvre moins de 60 % d'argile et de 8 % de matière organique : au-delà, on s'arrête au bord.
  C = Math.min(C, 0.6); OM = Math.min(OM, 8);
  const t15 = -0.024 * S + 0.487 * C + 0.006 * OM + 0.005 * S * OM - 0.013 * C * OM + 0.068 * S * C + 0.031;
  const fletri = Math.max(0.01, 1.14 * t15 - 0.02);                                         // 1 500 kPa
  const t33 = -0.251 * S + 0.195 * C + 0.011 * OM + 0.006 * S * OM - 0.027 * C * OM + 0.452 * S * C + 0.299;
  const champ = Math.max(fletri + 0.02, t33 + 1.283 * t33 * t33 - 0.374 * t33 - 0.015);     // 33 kPa
  const s33 = 0.278 * S + 0.034 * C + 0.022 * OM - 0.018 * S * OM - 0.027 * C * OM - 0.584 * S * C + 0.078;
  const sature = Math.max(champ + 0.02, champ + 1.636 * s33 - 0.107 - 0.097 * S + 0.043);
  const lambda = Math.log(champ / fletri) / Math.log(1500 / 33);
  return { fletri, champ, sature, ks: 1930 * (sature - champ) ** (3 - lambda) };
}

/**
 * Succion au front d'humectation (mm) par classe de texture USDA : Rawls, Brakensiek et Miller, « Green-Ampt
 * infiltration parameters from soils data », J. Hydraul. Eng. 109(1), 62-70, 1983.
 */
const TEXTURES = {
  sable: 49.5, 'sable limoneux': 61.3, 'limon sableux': 110.1, limon: 88.9, 'limon fin': 166.8, 'limon argilo-sableux': 218.5,
  'limon argileux': 208.8, 'limon argileux fin': 273.0, 'argile sableuse': 239.0, 'argile limoneuse': 292.2, argile: 316.3,
} as const;
/** Triangle des textures de l'USDA (Soil Survey Manual), sable et argile en %. Le « silt » pur est rangé avec le limon fin. */
export function texture(s: number, a: number): keyof typeof TEXTURES {
  const l = 100 - s - a;
  if (l + 1.5 * a < 15) return 'sable';
  if (l + 2 * a < 30) return 'sable limoneux';
  if (a >= 35 && s >= 45) return 'argile sableuse';
  if (a >= 40 && l >= 40) return 'argile limoneuse';
  if (a >= 40) return 'argile';
  if (a >= 27) return s <= 20 ? 'limon argileux fin' : s <= 45 ? 'limon argileux' : 'limon argilo-sableux';
  if (a >= 20 && l < 28 && s > 45) return 'limon argilo-sableux';
  if (l >= 50) return 'limon fin';
  return (a >= 7 && s <= 52) ? 'limon' : 'limon sableux';
}

// ---------------------------------------------------------------- nature du sol → comportement

/**
 * Par classe de `GROUND_CLASSES` : [facteur sur Ks, n de Manning, eau retenue (mm)].
 *  - Facteur sur Ks : 1 pour un champ cultivé, le sol des régressions. Bois et landes 2,5 : à texture égale un sol
 *    cultivé conduit 2 à 3 fois moins qu'un sol de forêt ou de végétation naturelle (Jarvis et al., HESS 17, 5185-5195,
 *    2013). Sols tassés (chemins, terre-pleins) 0,2 : le tassement en ville ôte 70 à 99 % de l'infiltration (Gregory
 *    et al., J. Soil Water Conserv. 61(3), 117-124, 2006). Les autres (herbe 1,5, vigne 0,5, labour battu 0,6, terre nue
 *    0,3) sont estimés entre ces deux bornes.
 *  - n : valeurs « normales » du manuel HEC-RAS 2D et de Chow (Open-Channel Hydraulics, 1959), pour une lame de plus de
 *    quelques centimètres : bois 0,12 à 0,14, broussaille 0,10, prairie 0,035, culture 0,035, sol nu 0,030, eau 0,035 ;
 *    asphalte 0,016 (Chow). Une pellicule d'eau est bien plus freinée (herbe 0,15 à 0,4 : TR-55, 1986) : non modélisé.
 *  - Eau retenue : creux du sol, ASCE 1992 (repris par le manuel SWMM) : dur 1,3 à 2,5 mm, pelouse 2,5 à 5, pré 5,
 *    litière 7,6 ; plus l'eau sur les feuilles, estimée : 2 mm pour un bois, 1 pour une culture ou une broussaille.
 */
const COMPORTEMENT: [number, number, number][] = [
  [1, 0.035, 4],         // 0 inconnu : traité comme un champ
  [0, 0.016, 1.3],       // 1 bâtiment
  [0.2, 0.03, 2.5],      // 2 zone perméable : gravier, stabilisé, voie ferrée
  [0, 0.016, 1.9],       // 3 zone imperméable
  [0, 0.016, 0],         // 4 piscine
  [0.3, 0.03, 2.5],      // 5 sol nu
  [0, 0.035, 0],         // 6 eau
  [0, 0.03, 0],          // 7 neige
  [2.5, 0.12, 9.6],      // 8 conifère
  [2.5, 0.14, 9.6],      // 9 feuillu
  [2.5, 0.1, 8.6],       // 10 broussaille
  [0.5, 0.035, 3.5],     // 11 vigne
  [1.5, 0.035, 5],       // 12 pelouse et prairie
  [1, 0.035, 5],         // 13 culture
  [0.6, 0.03, 4],        // 14 terre labourée
  [0, 0.016, 1.3],       // 15 serre
  [1.5, 0.1, 7.6],       // 16 coupe de bois
  [1, 0.035, 4],         // 17 autre
  [0, 0.016, 1.9],       // 18 route
];

const DUR = new Set([1, 3, 15, 18]), VERT = new Set([8, 9, 10, 12, 16]), CHAMP = new Set([11, 13, 14]);

export interface Entrees { n: number; pas: number; coins: Coins; texture: Texture; nature: Uint8Array; bati: Uint8Array; sol: Float32Array; eau: Uint8Array; lit: Uint8Array }

/** Les tableaux `solA` et `solB` du lieu, sa texture moyenne et ses parts. */
export function comportement(e: Entrees): Pick<Lieu, 'solA' | 'solB' | 'texture' | 'parts'> {
  const { n, pas, nature, bati, sol, eau, lit, texture: t } = e, N = n * n, solA = new Float32Array(4 * N), solB = new Float32Array(4 * N);

  // Par pixel SoilGrids : ln Ks, ψ·Δθ, porosité utile, cailloux, drainage. Interpolés ensuite, pour ne pas voir de carreaux.
  const px = t.dessus.map((d, k) => {
    const f = t.fond[k], a = saxton(d.sand / 100, d.clay / 100, d.soc * 1.724), b = saxton(f.sand / 100, f.clay / 100, f.soc * 1.724);   // 1,724 : du carbone à la matière organique (van Bemmelen)
    const cailloux = 1 - borner(d.cfvo / 100, 0, 0.8), libre = a.sature - a.fletri;
    return [
      // La moitié de Ks : l'air emprisonné empêche la saturation complète (Bouwer, Water Resour. Res. 2(4), 729-738, 1966).
      // Les cailloux ne conduisent pas : on ôte leur part de la section (Saxton et Rawls 2006, éq. 22, simplifiée).
      Math.log(0.5 * a.ks * cailloux), TEXTURES[texture(d.sand, d.clay)] * libre, libre * cailloux,
      // Le fond du profil règle ce qui part en profondeur, sans dépasser ce que laisse passer un sol du groupe
      // hydrologique A une fois mouillé, 7,6 à 11,4 mm/h (Musgrave, 1955 ; repris par le NRCS).
      Math.min(0.5 * b.ks * (1 - borner(f.cfvo / 100, 0, 0.8)), 11.4),
    ];
  });

  // Le bâti autour (rayon ~75 m) dit si l'on est en ville : c'est là qu'il y a des avaloirs.
  const f = Math.max(1, Math.round(16 / pas)), m = Math.ceil(n / f), dense = new Float32Array(m * m), lisse = new Float32Array(m * m);
  for (let k = 0; k < N; k++) if (bati[k]) dense[Math.floor(Math.floor(k / n) / f) * m + Math.floor((k % n) / f)] += 1 / (f * f);
  const R = Math.max(1, Math.round(75 / (f * pas)));
  for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
    let s = 0, q = 0;
    for (let b = Math.max(0, j - R); b <= Math.min(m - 1, j + R); b++) for (let a = Math.max(0, i - R); a <= Math.min(m - 1, i + R); a++) { s += dense[b * m + a]; q++; }
    lisse[j * m + i] = s / q;
  }

  // L'eau d'un toit tombe au pied du bâtiment : à la case libre la plus proche. Rien ne se perd, le gain moyen vaut 1.
  const libre = plusProche(n, n, (k) => !bati[k]), gain = new Float32Array(N);
  for (let k = 0; k < N; k++) gain[libre[k] < 0 ? k : libre[k]]++;

  const compte = { dur: 0, bati: 0, vert: 0, champ: 0, eau: 0 }, [so, se, no, ne] = e.coins;
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) {
    const u = (i + 0.5) / n, v = (j + 0.5) / n, p = 4 * k;
    const lon = (so[0] * (1 - u) + se[0] * u) * (1 - v) + (no[0] * (1 - u) + ne[0] * u) * v, lat = (so[1] * (1 - u) + se[1] * u) * (1 - v) + (no[1] * (1 - u) + ne[1] * u) * v;
    const x = borner((lon - t.lon0) / t.px - 0.5, 0, t.l - 1), y = borner((t.lat0 - lat) / t.py - 0.5, 0, t.h - 1), a = Math.min(t.l - 1, Math.floor(x)), b = Math.min(t.h - 1, Math.floor(y));
    const fx = x - a, fy = y - b, a1 = Math.min(t.l - 1, a + 1), b1 = Math.min(t.h - 1, b + 1), A = px[b * t.l + a], B = px[b * t.l + a1], C = px[b1 * t.l + a], D = px[b1 * t.l + a1];
    const val = (q: number) => (A[q] * (1 - fx) + B[q] * fx) * (1 - fy) + (C[q] * (1 - fx) + D[q] * fx) * fy;
    const c = nature[k], [facteur, manning, retenue] = COMPORTEMENT[c] ?? COMPORTEMENT[0], pente = Math.hypot(sol[j * n + Math.min(n - 1, i + 1)] - sol[j * n + Math.max(0, i - 1)], sol[Math.min(n - 1, j + 1) * n + i] - sol[Math.max(0, j - 1) * n + i]) / (2 * pas);
    const boit = eau[k] || bati[k] ? 0 : facteur;   // sous une rivière le sol est déjà plein
    if (boit) {
      solA[p] = boit * Math.exp(val(0)); solA[p + 1] = val(1);
      // Épaisseur de sol qui se remplit : 1 m à plat, 0,3 m au-delà de 40 % de pente (estimé ; SoilGrids 2.0 ne donne pas la roche).
      solA[p + 2] = 1000 * val(2) * (1 - 0.7 * borner((pente - 0.05) / 0.35, 0, 1));
      solA[p + 3] = Math.min(val(3), solA[p]);
    }
    const ville = borner((lisse[Math.floor(j / f) * m + Math.floor(i / f)] - 0.03) / 0.09, 0, 1);   // de 3 % de bâti autour (rien) à 12 % (bourg équipé) : estimé
    // Un lit a ses cailloux et ses herbes : 0,040 pour un cours d'eau naturel sinueux (Chow 1959), 0,035 en eau profonde.
    solB[p] = lit[k] ? (eau[k] === 2 ? 0.035 : 0.04) : manning;
    solB[p + 1] = bati[k] ? 0 : gain[k];
    solB[p + 2] = lit[k] ? 0 : bati[k] || DUR.has(c) || gain[k] > 1 ? ville : 0;
    solB[p + 3] = eau[k] ? 0 : retenue;
    if (eau[k] || c === 6) compte.eau++; else if (bati[k]) compte.bati++; else if (DUR.has(c)) compte.dur++; else if (VERT.has(c)) compte.vert++; else if (CHAMP.has(c)) compte.champ++;
  }

  // La texture à dire : la moyenne des pixels qui touchent la zone.
  let s = 0, a = 0, nb = 0;
  const lons = e.coins.map((q) => q[0]), lats = e.coins.map((q) => q[1]);
  t.dessus.forEach((d, k) => {
    const X = t.lon0 + ((k % t.l) + 0.5) * t.px, Y = t.lat0 - (Math.floor(k / t.l) + 0.5) * t.py;
    if (t.l > 1 && (X < Math.min(...lons) || X > Math.max(...lons) || Y < Math.min(...lats) || Y > Math.max(...lats))) return;
    s += d.sand; a += d.clay; nb++;
  });
  s /= nb; a /= nb;
  return {
    solA, solB, texture: { sable: s / 100, argile: a / 100, limon: 1 - (s + a) / 100, nom: texture(s, a), source: t.source },
    parts: { impermeable: compte.dur / N, bati: compte.bati / N, vegetation: compte.vert / N, culture: compte.champ / N, eau: compte.eau / N },
  };
}
