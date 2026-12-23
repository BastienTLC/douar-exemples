// Les données larges, loin en amont de la zone fine : relief, rivières et occupation du sol à la Géoplateforme de
// l'IGN, texture du sol à SoilGrids (ISRIC). Rien que du réseau et du décodage ; tourne dans un fil ouvrier.

import { demander } from '../demander';
import type { Grille } from '../types';
import type { Trait } from './versant';

export type Cadre = Pick<Grille, 'x0' | 'y0' | 'n' | 'pas'>;
const WMS = 'https://data.geopf.fr/wms-r', WFS = 'https://data.geopf.fr/wfs/ows', ISRIC = 'https://maps.isric.org/mapserv';

/** Trois essais, puis l'erreur : à l'appelant de dire ce qui manque. */
export async function recevoir(url: string, signal?: AbortSignal, delai = 25_000): Promise<Response> {
  for (let essai = 0; ; essai++) {
    try {
      const r = await demander(url, delai, signal);
      if (r.ok) return r;
      if (essai >= 2 || (r.status < 500 && r.status !== 429)) throw new Error(`${new URL(url).host} a répondu ${r.status}`, { cause: 'refus' });
    } catch (e) {
      signal?.throwIfAborted();
      if (essai >= 2 || (e as Error).cause === 'refus') throw e;
    }
    await new Promise((ok) => setTimeout(ok, 700 * 3 ** essai));
  }
}

const carte = (couche: string, format: string, c: Cadre, px: number) => `${WMS}?${new URLSearchParams({
  SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: couche, STYLES: '', CRS: 'EPSG:2154', FORMAT: format,
  BBOX: [c.x0, c.y0, c.x0 + c.n * c.pas, c.y0 + c.n * c.pas].join(), WIDTH: String(px), HEIGHT: String(px),
})}`;

async function altitudes(couche: string, c: Cadre, signal?: AbortSignal): Promise<Float32Array> {
  const b = await (await recevoir(carte(couche, 'image/x-bil;bits=32', c, c.n), signal)).arrayBuffer(), n = c.n;
  if (b.byteLength !== 4 * n * n) throw new Error('Relief illisible');
  const v = new Float32Array(b), z = new Float32Array(n * n);
  // L'image va du nord au sud, la grille du sud au nord.
  for (let j = 0; j < n; j++) z.set(v.subarray((n - 1 - j) * n, (n - j) * n), j * n);
  return z;
}

/** Le sol sur le cadre, NaN en mer. Hors de France, le RGE ALTI est vide : SRTM (90 m) prend la suite. */
export async function relief(c: Cadre, signal?: AbortSignal): Promise<{ z: Float32Array; /** 1 : altitude venue de SRTM. */ etranger: Uint8Array | null }> {
  const z = await altitudes('ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES', c, signal);
  let vides = 0, etranger: Uint8Array | null = null;
  for (let i = 0; i < z.length; i++) if (!(z[i] > -500)) { z[i] = NaN; vides++; }
  if (vides > z.length / 500) {
    const s = await altitudes('ELEVATION.ELEVATIONGRIDCOVERAGE.SRTM3', c, signal).catch(() => { signal?.throwIfAborted(); return null; });
    if (s) { etranger = new Uint8Array(z.length); for (let i = 0; i < z.length; i++) if (z[i] !== z[i] && s[i] > 3) { z[i] = s[i]; etranger[i] = 1; } }
  }
  if (vides) boucher(z, c.n);
  return { z, etranger };
}

/** Un trou du relevé au milieu des terres (il y en a au bord de la Loire) avalerait la rivière comme la mer : on l'étale. */
function boucher(z: Float32Array, n: number) {
  const vu = new Uint8Array(z.length);
  for (let c0 = 0; c0 < z.length; c0++) {
    if (z[c0] === z[c0] || vu[c0]) continue;
    const trou = [c0], rive: number[] = [];
    let bas = Infinity;
    vu[c0] = 1;
    for (let k = 0; k < trou.length; k++) {
      const c = trou[k], i = c % n;
      for (const q of [i ? c - 1 : -1, i < n - 1 ? c + 1 : -1, c - n, c + n]) {
        if (q < 0 || q >= z.length) continue;
        if (z[q] === z[q]) { rive.push(q); bas = Math.min(bas, z[q]); } else if (!vu[q]) { vu[q] = 1; trou.push(q); }
      }
    }
    if (!rive.length || (bas < 5 && trou.length > 4)) continue;   // la mer, une lagune
    for (let k = 0; k < rive.length; k++) {
      const c = rive[k], i = c % n;
      for (const q of [i ? c - 1 : -1, i < n - 1 ? c + 1 : -1, c - n, c + n]) if (q >= 0 && q < z.length && z[q] !== z[q]) { z[q] = z[c]; rive.push(q); }
    }
  }
}

interface Entite { properties: Record<string, string | null>; geometry: { type: string; coordinates: number[][] | number[][][] } | null }
interface Page { features: Entite[]; numberMatched?: number; totalFeatures?: number }

/**
 * Le réseau de la BD TOPO à partir d'un ordre de Strahler (`numero_d_ordre`). Les canaux n'y sont pas : ils
 * franchissent les crêtes et suivent les courbes de niveau, et feraient passer l'eau d'un bassin à l'autre.
 */
export async function rivieres(c: Cadre, ordreMin: number, signal?: AbortSignal): Promise<Trait[]> {
  const ordres = Array.from({ length: 13 - ordreMin }, (_, i) => `'${ordreMin + i}'`).join();
  const cadre = `BBOX(geometrie,${c.x0},${c.y0},${c.x0 + c.n * c.pas},${c.y0 + c.n * c.pas},'EPSG:2154')`, PAR_PAGE = 5000;
  const page = async (debut: number): Promise<Page> => (await recevoir(`${WFS}?${new URLSearchParams({
    SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', OUTPUTFORMAT: 'application/json', SRSNAME: 'EPSG:2154', COUNT: String(PAR_PAGE), STARTINDEX: String(debut),
    TYPENAMES: 'BDTOPO_V3:troncon_hydrographique', PROPERTYNAME: 'geometrie,numero_d_ordre,cpx_toponyme_de_cours_d_eau', SORTBY: 'cleabs',
    CQL_FILTER: `${cadre} AND nature<>'Canal'${ordreMin > 1 ? ` AND numero_d_ordre IN (${ordres})` : ''}`,
  })}`, signal)).json();
  const un = await page(0), total = un.numberMatched ?? un.totalFeatures ?? un.features.length;
  const suite = await Promise.all(Array.from({ length: Math.min(7, Math.ceil(total / PAR_PAGE) - 1) }, (_, i) => page((i + 1) * PAR_PAGE)));
  return [un, ...suite].flatMap((p) => p.features).flatMap((f): Trait[] => {
    if (!f.geometry) return [];
    const lignes = (f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates]) as number[][][];
    return lignes.map((points) => ({ ordre: +(f.properties.numero_d_ordre ?? 0), nom: f.properties.cpx_toponyme_de_cours_d_eau ?? '', points }));
  });
}

// ---------------------------------------------------------------- l'occupation du sol

/** Les classes qui comptent pour le ruissellement. */
export const SOLS = ['ville', 'cultures', 'vignes et vergers', 'prairies', 'mosaïque agricole', 'forêt', 'landes et garrigue', 'roche et sol nu', 'eau'] as const;
// Les teintes officielles de CORINE Land Cover (Agence européenne pour l'environnement), rangées par classe.
const TEINTES: [number, number, number, number][] = [
  [230, 0, 77, 0], [255, 0, 0, 0], [204, 77, 242, 0], [204, 0, 0, 0], [230, 204, 204, 0], [230, 204, 230, 0], [166, 0, 204, 7], [166, 77, 0, 7], [255, 77, 255, 0], [255, 166, 255, 3], [255, 230, 255, 3],
  [255, 255, 168, 1], [255, 255, 0, 1], [230, 230, 0, 1], [230, 128, 0, 2], [242, 166, 77, 2], [230, 166, 0, 2], [230, 230, 77, 3], [255, 230, 166, 4], [255, 230, 77, 4], [230, 204, 77, 4], [242, 204, 166, 4],
  [128, 255, 0, 5], [0, 166, 0, 5], [77, 255, 0, 5], [204, 242, 77, 3], [166, 255, 128, 6], [166, 230, 77, 6], [166, 242, 0, 6], [230, 230, 230, 7], [204, 204, 204, 7], [204, 255, 204, 7], [0, 0, 0, 7], [166, 230, 204, 7],
  [166, 166, 255, 8], [77, 77, 255, 8], [204, 204, 255, 8], [230, 230, 255, 8], [166, 166, 230, 8], [0, 204, 242, 8], [128, 242, 230, 8], [0, 255, 166, 8], [166, 255, 230, 8], [230, 242, 255, 8],
];

/** La classe de sol (indice dans `SOLS`) sur px × px cases du sud au nord, 255 là où la carte ne dit rien. */
export async function occupation(c: Cadre, px: number, signal?: AbortSignal): Promise<Uint8Array> {
  const img = await lirePng(await (await recevoir(carte('LANDCOVER.CLC18_FR', 'image/png', c, px), signal)).arrayBuffer()), out = new Uint8Array(px * px).fill(255);
  for (let j = 0; j < px; j++) for (let i = 0; i < px; i++) {
    const o = ((px - 1 - j) * px + i) * img.canaux, d = img.pixels;
    if (img.canaux === 4 && d[o + 3] < 128) continue;
    // Une teinte fondue entre deux classes (l'image est lissée) ne compte pas.
    let mieux = 15 * 15;
    for (const [r, v, b, k] of TEINTES) { const e = (d[o] - r) ** 2 + (d[o + 1] - v) ** 2 + (d[o + 2] - b) ** 2; if (e < mieux) { mieux = e; out[j * px + i] = k; } }
  }
  return out;
}

const gonfler = async (d: Uint8Array) => new Uint8Array(await new Response(new Blob([d as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());

/** PNG 8 bits par canal, sans entrelacement : ce que rend la Géoplateforme (le canevas, lui, retouche les couleurs). */
async function lirePng(buf: ArrayBuffer): Promise<{ pixels: Uint8Array; canaux: number }> {
  const v = new DataView(buf), o = new Uint8Array(buf), blocs: Uint8Array[] = [];
  let l = 0, h = 0, type = -1;
  for (let p = 8; p + 12 <= o.length;) {
    const n = v.getUint32(p), nom = v.getUint32(p + 4);
    if (nom === 0x49484452) { l = v.getUint32(p + 8); h = v.getUint32(p + 12); type = o[p + 16] === 8 && !o[p + 20] ? o[p + 17] : -1; }
    if (nom === 0x49444154) blocs.push(o.subarray(p + 8, p + 8 + n));
    p += 12 + n;
  }
  const canaux = type === 2 ? 3 : type === 6 ? 4 : 0;
  if (!canaux) throw new Error('Image illisible');
  const serre = new Uint8Array(blocs.reduce((s, b) => s + b.length, 0));
  blocs.reduce((s, b) => { serre.set(b, s); return s + b.length; }, 0);
  const brut = await gonfler(serre), L = l * canaux, d = new Uint8Array(L * h);
  for (let y = 0; y < h; y++) {
    const f = brut[y * (L + 1)], s = y * (L + 1) + 1, t = y * L;
    for (let x = 0; x < L; x++) {
      const a = x >= canaux ? d[t + x - canaux] : 0, b = y ? d[t + x - L] : 0, e = x >= canaux && y ? d[t + x - L - canaux] : 0, q = a + b - e;
      const pa = Math.abs(q - a), pb = Math.abs(q - b), pe = Math.abs(q - e);
      d[t + x] = brut[s + x] + (f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (pa <= pb && pa <= pe ? a : pb <= pe ? b : e) : 0);
    }
  }
  return { pixels: d, canaux };
}

// ---------------------------------------------------------------- la texture du sol

export interface Etendue { ouest: number; sud: number; est: number; nord: number }

/** Sable et argile (%) de 15 à 30 cm sur une grille de px × px en longitude et latitude, du nord au sud ; NaN sans donnée. */
export async function textures(e: Etendue, px: number, signal?: AbortSignal): Promise<{ sable: Float32Array; argile: Float32Array }> {
  const lire = async (quoi: 'sand' | 'clay') => lireTiff(await (await recevoir(`${ISRIC}?map=/map/${quoi}.map&${new URLSearchParams({
    SERVICE: 'WCS', VERSION: '1.0.0', REQUEST: 'GetCoverage', COVERAGE: `${quoi}_15-30cm_mean`, FORMAT: 'GEOTIFF_INT16', CRS: 'EPSG:4326',
    BBOX: [e.ouest, e.sud, e.est, e.nord].map((v) => v.toFixed(4)).join(), WIDTH: String(px), HEIGHT: String(px),
  })}`, signal, 12_000)).arrayBuffer(), px);
  const [sable, argile] = await Promise.all([lire('sand'), lire('clay')]);
  return { sable, argile };
}

/** GeoTIFF de MapServer : entiers 16 bits, bandes compressées (deflate), sans prédicteur ou horizontal. */
async function lireTiff(buf: ArrayBuffer, px: number): Promise<Float32Array> {
  const v = new DataView(buf), o = new Uint8Array(buf);
  if (buf.byteLength < 8 || v.getUint32(0, true) !== 0x002a4949) throw new Error('SoilGrids illisible');
  const p = v.getUint32(4, true), lire = (t: number): number[] => {
    for (let i = 0; i < v.getUint16(p, true); i++) {
      const e = p + 2 + 12 * i;
      if (v.getUint16(e, true) !== t) continue;
      const court = v.getUint16(e + 2, true) === 3, n = v.getUint32(e + 4, true), a = n * (court ? 2 : 4) > 4 ? v.getUint32(e + 8, true) : e + 8;
      return Array.from({ length: n }, (_, k) => (court ? v.getUint16(a + 2 * k, true) : v.getUint32(a + 4 * k, true)));
    }
    return [];
  };
  // Des tuiles de 256 (pour nous une seule), ou des bandes de `haut` lignes.
  const l = lire(256)[0], h = lire(257)[0], [serre] = lire(259), large = lire(322)[0] ?? l, haut = lire(323)[0] ?? lire(278)[0] ?? h;
  const debuts = [...lire(273), ...lire(324)], tailles = [...lire(279), ...lire(325)], pred = lire(317)[0] ?? 1, out = new Float32Array(px * px).fill(NaN), rang = Math.ceil(l / large);
  if (l !== px || h !== px || !debuts.length || ![1, 8, 32946].includes(serre)) throw new Error('SoilGrids illisible');
  for (let b = 0; b < debuts.length; b++) {
    const morceau = o.slice(debuts[b], debuts[b] + tailles[b]), d = serre === 1 ? morceau : await gonfler(morceau), dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const x0 = (b % rang) * large, y0 = Math.floor(b / rang) * haut;
    for (let y = 0; y < haut && y0 + y < h; y++) for (let x = 0, a = 0; x < large && x0 + x < l; x++) {
      const w = dv.getInt16(2 * (y * large + x), true);
      a = pred === 2 ? ((a + w) << 16) >> 16 : w;
      if (a > 0) out[(y0 + y) * l + x0 + x] = a / 10;   // g/kg → %
    }
  }
  return out;
}
