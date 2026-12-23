// Les données d'un carré : l'API HTTP de Douar (terrain DTG1/DTM1, bâti DBM2 ; décodeurs repris de l'exemple Drones),
// et les services ouverts de l'IGN (nature du sol CoSIA, cours d'eau de la BD TOPO, relief de secours). Lambert 93, IGN69.

import { demander } from '../demander';
import { lirePng } from './images';
import type { Grille, V2 } from '../types';

export const Y0 = 6_000_000;   // origine sud de la grille des tuiles Douar
export interface Emprise { x0: number; y0: number; cote: number }
export interface Adresse { sorte: 'terrain' | 'bati'; url: string }

/** Les tuiles de côté `t` qui touchent l'emprise élargie de `marge`. */
function tuiles(e: Emprise, t: number, marge: number): V2[] {
  const out: V2[] = [], d = (v: number) => Math.floor(v / t);
  for (let y = d(e.y0 - marge - Y0); y <= d(e.y0 + e.cote + marge - Y0 - 0.01); y++)
    for (let x = d(e.x0 - marge); x <= d(e.x0 + e.cote + marge - 0.01); x++) if (x >= 0 && y >= 0) out.push([x, y]);
  return out;
}

/** Terrain : le niveau que la carte montre de près (~1 m entre altitudes), ou celui du dessus (~2 m) si la grille est large. */
export const niveauTerrain = (pas: number) => (pas >= 4 ? { l: 12, bloc: 500, maille: 125 } : { l: 13, bloc: 250, maille: 62.5 });

export function chemins(e: Emprise, pas: number): { sorte: Adresse['sorte']; chemin: string }[] {
  const { l, bloc } = niveauTerrain(pas);
  return [
    ...tuiles(e, bloc, 2).map(([x, y]) => ({ sorte: 'terrain' as const, chemin: `/api/v1/terrain/${l}/${x}/${y}/children?depth=2` })),
    ...tuiles(e, 500, 80).map(([x, y]) => ({ sorte: 'bati' as const, chemin: `/api/v1/buildings/12/${x}/${y}?r=2` })),   // rangés à la tuile de leur centre : d’où la marge. `r=2` : l’adresse du SDK, pour ne charger la tuile qu’une fois
  ];
}

// ---------------------------------------------------------------- le réseau

/** Une erreur dont le texte se montre tel quel. */
export class ErreurLieu extends Error { name = 'ErreurLieu'; }
const attendre = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** Le corps d'une réponse ; null pour un 404 (mer, hors de France). `essais` : reprises permises. */
export async function recevoir(url: string, delai = 180_000, essais = 5): Promise<ArrayBuffer | null> {
  for (let essai = 0; ; essai++) {
    let refus = 'le réseau ne répond pas', pause = Math.min(16_000, 1000 * 2 ** essai) * (0.75 + Math.random() / 2);
    try {
      // Douar peut mettre longtemps à fabriquer une tuile jamais vue : on ne la lui redemande pas à côté.
      const r = url.includes('/api/v1/') ? await fetch(url, { signal: AbortSignal.timeout(delai) }) : await demander(url, delai);
      if (r.ok) return await r.arrayBuffer();
      if (r.status === 404) return null;
      if (r.status === 401 || r.status === 403) throw new ErreurLieu('La clé Douar est refusée pour cette page.');
      if (r.status === 402) throw new ErreurLieu('Le solde du compte Douar est épuisé.');
      if (r.status !== 429 && r.status < 500) throw new ErreurLieu(`Le serveur a répondu ${r.status}.`);
      refus = r.status === 429 ? 'trop de demandes à la fois' : `erreur ${r.status}`;
      pause = Math.max(pause, Math.min(60, +(r.headers.get('retry-after') ?? 0) || 0) * 1000);
    } catch (e) { if (e instanceof ErreurLieu) throw e; }
    if (essai >= essais) throw new Error(`Les données de ce lieu n’arrivent pas (${refus}).`);
    await attendre(pause);
  }
}

/** Traite une liste, `n` à la fois ; la première erreur arrête tout. */
export async function parLots<T>(liste: T[], n: number, faire: (t: T) => Promise<void>): Promise<void> {
  const file = [...liste];
  let casse = false;
  await Promise.all(Array.from({ length: n }, async () => {
    for (let t; !casse && (t = file.shift());) try { await faire(t); } catch (e) { casse = true; throw e; }
  }));
}

// ---------------------------------------------------------------- terrain (DTG1, DTM1)

const G = 64, L = G + 1;   // une tuile DTM1 : 64 mailles, 65 × 65 altitudes
export type Terrain = Map<string, Float32Array>;

/** Une colonne de u16 en deux plans d'octets (les bas, puis les hauts). */
const u16 = (o: Uint8Array, debut: number, n: number, i: number) => o[debut + i] | (o[debut + n + i] << 8);
/** Différence zigzag. */
const zz = (d: number) => (d >> 1) ^ -(d & 1);

export function lireTerrain(buf: ArrayBuffer, vers: Terrain) {
  const dv = new DataView(buf), o = new Uint8Array(buf), m = L * L;
  if (buf.byteLength < 8 || dv.getUint32(0, true) !== 0x31475444) throw new Error('Réponse de terrain illisible.');
  const n = dv.getUint32(4, true);
  for (let i = 0, ou = 8 + 16 * n; i < n; i++) {
    const e = 8 + 16 * i, long = dv.getUint32(e + 12, true);
    if (long >= 32 && o[ou + 5] === G && !(o[ou + 6] & 4)) {
      const zMin = dv.getFloat32(ou + 16, true), pas = dv.getFloat32(ou + 20, true), z = new Float32Array(m);
      for (let k = 0, v = 0; k < m; k++) { v = (v + zz(u16(o, ou + 32, m, k))) & 0xffff; z[k] = v === 0xffff ? NaN : zMin + v * pas; }
      vers.set(`${dv.getUint32(e + 4, true)}/${dv.getUint32(e + 8, true)}`, z);
    }
    ou += long;
  }
}

/** Le sol nu par case : la moyenne de `k` × `k` altitudes, pour garder le volume des fossés plus étroits que la case. NaN sans donnée. */
export function solDouar(t: Terrain, g: Omit<Grille, 'z0'>): Float32Array {
  const { n, pas } = g, T = niveauTerrain(pas).maille, k = pas > 1 ? 2 : 1, N = n * k, d = pas / k, somme = new Float64Array(n * n), nb = new Uint8Array(n * n);
  for (const [cle, z] of t) {
    const [tx, ty] = cle.split('/').map(Number), X = tx * T, Y = Y0 + ty * T;
    const de = (v: number, o: number) => Math.max(0, Math.ceil((v - o) / d - 0.5)), i1 = Math.min(N, de(X + T, g.x0)), j1 = Math.min(N, de(Y + T, g.y0));
    for (let j = de(Y, g.y0); j < j1; j++) {
      const v = ((g.y0 + (j + 0.5) * d - Y) / T) * G, b = Math.min(G - 1, Math.floor(v)), fv = v - b;
      for (let i = de(X, g.x0); i < i1; i++) {
        const u = ((g.x0 + (i + 0.5) * d - X) / T) * G, a = Math.min(G - 1, Math.floor(u)), fu = u - a, q = b * L + a;
        const h = (z[q] * (1 - fu) + z[q + 1] * fu) * (1 - fv) + (z[q + L] * (1 - fu) + z[q + L + 1] * fu) * fv;
        if (h === h) { const c = Math.floor(j / k) * n + Math.floor(i / k); somme[c] += h; nb[c]++; }
      }
    }
  }
  return Float32Array.from(somme, (s, c) => (nb[c] ? s / nb[c] : NaN));
}

// ---------------------------------------------------------------- bâti (DBM2)

export interface Bati { id: string; leger: boolean; polygones: { anneaux: V2[][]; sol: number; toit: number }[] }

export function lireBati(buf: ArrayBuffer): Bati[] {
  const dv = new DataView(buf), o = new Uint8Array(buf);
  if (buf.byteLength < 80 || dv.getUint32(0, true) !== 0x324d4244) throw new Error('Réponse de bâti illisible.');
  const [n, t, b] = [4, 8, 12].map((a) => dv.getUint32(a, true)), p = dv.getUint32(28, true), r = dv.getUint32(68, true);
  const [ox, oy, oz] = [32, 40, 48].map((a) => dv.getFloat64(a, true)), [px, py, pz] = [56, 60, 64].map((a) => dv.getFloat32(a, true));
  // Les sections, à la suite : polygones, anneaux, sommets, triangles des toits (inutiles ici), table.
  const p0 = 80, r0 = p0 + 8 * p, v0 = r0 + 2 * r, b0 = v0 + 4 * n + 6 * t, out: Bati[] = [];
  let k = 0, ri = 0, vi = 0, x = 0, y = 0, id = 0n;
  for (let i = 0; i < b; i++) {
    let d = 0n;
    for (let j = 7; j >= 0; j--) d = (d << 8n) | BigInt(o[b0 + j * b + i]);
    id = BigInt.asUintN(64, id + d);
    const bat: Bati = { id: id ? `BATIMENT${String(id).padStart(16, '0')}` : `sans-numero-${dv.getUint32(20, true)}-${dv.getUint32(24, true)}-${i}`, leger: (o[b0 + 10 * b + i] & 2) !== 0, polygones: [] };
    for (let q = u16(o, b0 + 8 * b, b, i); q > 0 && k < p; q--, k++) {
      const anneaux: V2[][] = [];
      for (let a = u16(o, p0 + 4 * p, p, k); a > 0; a--) {
        const anneau: V2[] = [];
        for (let c = u16(o, r0, r, ri++); c > 0; c--, vi++) {
          x = (x + zz(u16(o, v0, n, vi))) & 0xffff; y = (y + zz(u16(o, v0 + 2 * n, n, vi))) & 0xffff;
          anneau.push([ox + x * px, oy + y * py]);
        }
        anneaux.push(anneau);
      }
      bat.polygones.push({ anneaux, sol: oz + u16(o, p0, p, k) * pz, toit: oz + u16(o, p0 + 2 * p, p, k) * pz });
    }
    out.push(bat);
  }
  return out;
}

// ---------------------------------------------------------------- IGN : images (WMS)

const boite = (e: Emprise) => `${e.x0},${e.y0},${e.x0 + e.cote},${e.y0 + e.cote}`;
const wms = (couche: string, format: string, e: Emprise, px: number) => `https://data.geopf.fr/wms-r/wms?${new URLSearchParams({
  SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: couche, STYLES: '', CRS: 'EPSG:2154', FORMAT: format, BBOX: boite(e), WIDTH: String(px), HEIGHT: String(px) })}`;

/** Relief de secours, demandé à l'IGN si Douar ne répond pas : LiDAR HD, puis RGE ALTI là où il manque. */
export async function solIgn(e: Emprise, n: number): Promise<{ sol: Float32Array; lidar: boolean }> {
  const lire = async (couche: string) => {
    const b = await recevoir(wms(couche, 'image/x-bil;bits=32', e, n), 45_000, 1);
    if (!b || b.byteLength !== 4 * n * n) throw new Error('Relief IGN illisible.');
    const v = new Float32Array(b), z = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = v[(n - 1 - j) * n + i]; z[j * n + i] = a > -100 && a < 5000 ? a : NaN; }
    return z;
  };
  let sol = await lire('IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93').catch(() => null);
  const trous = sol ? sol.reduce((s, z) => s + (z === z ? 0 : 1), 0) : n * n;
  if (trous) { const alti = await lire('ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES'); if (sol) sol.forEach((z, k) => { if (z !== z) sol![k] = alti[k]; }); else sol = alti; }
  return { sol: sol!, lidar: trous < 0.1 * n * n };
}

/** Les couleurs de la légende CoSIA, dans l'ordre de `GROUND_CLASSES` du SDK à partir de l'indice 1. */
const LEGENDE = [0xce7079, 0x987752, 0xa6aab7, 0x62d0ff, 0xbbb096, 0x3375a1, 0xe9effe, 0x126421, 0x4c9129, 0xb5c335, 0xb08290, 0x8cd76a, 0xdecf55, 0xd0a349, 0xb9e2d4, 0xdf8b52, 0x222222];

/** La nature du sol par case (indices `GROUND_CLASSES`, 0 inconnu), et l'édition CoSIA lue ; null si l'IGN ne répond pas. */
export async function natureCosia(e: Emprise, n: number): Promise<{ nature: Uint8Array; edition: string } | null> {
  const f = n <= 512 ? 2 : 1, px = n * f, out = new Uint8Array(n * n), classe = new Map<number, number>();
  let edition = '', vides = n * n;
  const lire = (annees: string) => recevoir(wms(`IGNF_COSIA_${annees}`, 'image/png', e, px), 30_000, 1).then((b) => (b ? lirePng(b) : null)).catch(() => null);
  // Les deux éditions récentes ensemble : la seconde sert presque toujours à boucher un trou de la première, et l'attendre coûte deux secondes.
  const lues = new Map(['2021-2023', '2024-2026'].map((a) => [a, lire(a)]));
  for (const annees of ['2021-2023', '2024-2026', '2017-2020']) {
    const im = await (lues.get(annees) ?? lire(annees));
    if (!im || im.l !== px) continue;
    const indice = (k: number) => {
      if (im.rgba[k + 3] < 128) return 0;
      const c = (im.rgba[k] << 16) | (im.rgba[k + 1] << 8) | im.rgba[k + 2];
      let v = classe.get(c);
      if (v === undefined) {   // une couleur mêlée au bord de deux classes : la plus proche de la légende
        let d = 900; v = 0;
        LEGENDE.forEach((q, i) => { const a = (q >> 16) - (c >> 16), b = ((q >> 8) & 255) - ((c >> 8) & 255), g = (q & 255) - (c & 255), s = a * a + b * b + g * g; if (s < d) { d = s; v = i + 1; } });
        classe.set(c, v);
      }
      return v;
    };
    let mis = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      if (out[j * n + i]) continue;
      const k = 4 * ((px - 1 - f * j) * px + f * i), a = indice(k);
      let v = a;
      if (f === 2) { const b = indice(k + 4), c = indice(k - 4 * px), d = indice(k - 4 * px + 4); v = b === c || b === d ? (a === c || a === d || a === b ? a : b) : c === d ? c : a; }
      if (v) { out[j * n + i] = v; mis++; }
    }
    if (mis) { edition ||= annees; vides -= mis; }
    if (vides < 0.02 * n * n) break;
  }
  return edition ? { nature: out, edition } : null;
}

// ---------------------------------------------------------------- IGN : cours d'eau (BD TOPO, WFS)

/** Un tronçon de cours d'eau, points de l'amont vers l'aval. */
export interface Troncon { nom: string; pts: V2[]; canal: boolean; sousSol: boolean; permanent: boolean; /** m, 0 si inconnue */ largeur: number; /** Strahler */ ordre: number; principal: boolean; /** Le sens d'écoulement est saisi. */ oriente: boolean }
export interface Surface { polygones: V2[][][]; genre: 'riviere' | 'canal' | 'plan'; permanent: boolean; aire: number }

interface Entite { properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } | null }
async function bdtopo(couche: string, e: Emprise): Promise<Entite[]> {
  const q = new URLSearchParams({ SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', OUTPUTFORMAT: 'application/json', SRSNAME: 'EPSG:2154', COUNT: '5000', TYPENAMES: `BDTOPO_V3:${couche}`, BBOX: `${boite(e)},EPSG:2154` });
  const b = await recevoir(`https://data.geopf.fr/wfs/ows?${q}`, 25_000, 2);
  return b ? JSON.parse(new TextDecoder().decode(b)).features : [];
}
const aire = (a: V2[]) => { let s = 0; for (let i = 0, j = a.length - 1; i < a.length; j = i++) s += a[j][0] * a[i][1] - a[i][0] * a[j][1]; return Math.abs(s) / 2; };

/** « l'Ouvèze » → « L'Ouvèze » ; un cours d'eau à plusieurs noms garde le premier. */
const nommer = (v: unknown) => { const t = typeof v === 'string' ? v.split('/')[0].trim() : ''; return t ? t[0].toUpperCase() + t.slice(1) : ''; };

export async function hydrographie(e: Emprise): Promise<{ troncons: Troncon[]; surfaces: Surface[] }> {
  const [t, s] = await Promise.all([bdtopo('troncon_hydrographique', e), bdtopo('surface_hydrographique', e)]), vus = new Set<string>();
  const troncons = t.flatMap((f): Troncon[] => {
    const p = f.properties, nature = String(p.nature ?? ''), position = Number(p.position_par_rapport_au_sol ?? 0) || 0, g = f.geometry;
    // Au-dessus du sol : un pont-canal. Il ne porte pas d'eau ici.
    if (!g || position > 0 || (p.etat_de_l_objet && p.etat_de_l_objet !== 'En service')) return [];
    const c = String(p.classe_de_largeur ?? ''), ordre = Number(p.numero_d_ordre) || 1, m = /Entre (\d+) et (\d+)/.exec(c);
    // Moins de 5 m : la largeur suit l'ordre de Strahler (estimé : 1,5 m à l'ordre 1, un demi-mètre de plus par ordre).
    const largeur = m ? (m[1] === '0' ? Math.min(5, 1 + ordre / 2) : m[1] === '5' ? 8 : Math.sqrt(+m[1] * +m[2])) : 0;
    const lignes = (g.type === 'LineString' ? [g.coordinates] : g.coordinates) as number[][][];
    return lignes.flatMap((l) => {
      const pts = l.map((q): V2 => [q[0], q[1]]);
      if (p.sens_de_l_ecoulement === 'Sens inverse') pts.reverse();
      const cle = `${pts[0]}|${pts[pts.length - 1]}|${pts.length}`;   // le même lit saisi deux fois (cours d'eau et bras)
      if (pts.length < 2 || vus.has(cle)) return [];
      vus.add(cle);
      const nom = nommer(p.cpx_toponyme_de_cours_d_eau);
      return [{ nom, pts, canal: /canal/i.test(`${nature} ${nom}`), sousSol: position < 0 || /buse|souterrain/i.test(nature), permanent: p.persistance !== 'Intermittent', largeur, ordre, principal: p.type_de_bras === 'Principal', oriente: /^Sens/.test(String(p.sens_de_l_ecoulement)) }];
    });
  });
  const surfaces = s.flatMap((f): Surface[] => {
    const p = f.properties, nature = String(p.nature ?? ''), g = f.geometry;
    if (!g || Number(p.position_par_rapport_au_sol ?? 0) !== 0) return [];
    const polygones = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates) as V2[][][], a = polygones.reduce((x, q) => x + aire(q[0]), 0);
    // Une petite retenue de barrage est un seuil sur la rivière ; une grande est un lac.
    const genre = /canal/i.test(nature) ? 'canal' : /coulement|estuaire/i.test(nature) || (/retenue-barrage/i.test(nature) && a < 30_000) ? 'riviere' : 'plan';
    return [{ polygones, genre, permanent: p.persistance !== 'Intermittent', aire: a }];
  });
  return { troncons, surfaces };
}
