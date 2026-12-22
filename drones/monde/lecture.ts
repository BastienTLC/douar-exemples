// Lire l'API HTTP de Douar (https://douar.parcelx.fr/documentation/reference/api-http) : les adresses à
// demander pour un carré, le réseau (six requêtes à la fois, reprises), et les décodeurs des trois formats.
// Tout est en Lambert 93 (m) et en IGN69. Du code pur, sans DOM : il tourne dans le fil ouvrier.
//   terrain  /api/v1/terrain/13/{x}/{y}/children?depth=2   DTG1 : 16 tuiles DTM1, le sol nu à ~1 m (bloc de 250 m)
//   bâti     /api/v1/buildings/12/{x}/{y}                  DBM2 : emprises, sol, toit, identifiants (500 m)
//   points   /api/v1/tiles/12/{x}/{y}?profile=view         DTL1 : nuage LiDAR HD, ~1,3 m entre points (500 m)
//            /api/v1/tiles/13/{x}/{y}?profile=view         DTL1 : les points EN PLUS, ~0,6 m (250 m)

import type { V2 } from '../types';

export const Y0 = 6_000_000;   // origine sud de la grille des tuiles

export type Sorte = 'terrain' | 'bati' | 'points' | 'detail';
export interface Demande { sorte: Sorte; x: number; y: number; chemin: string }
export interface Emprise { x0: number; y0: number; cote: number }

/** Les tuiles de côté `pas` qui touchent l'emprise élargie de `marge`. */
function tuiles(e: Emprise, pas: number, marge: number): V2[] {
  const out: V2[] = [], t = (v: number) => Math.floor(v / pas);
  for (let y = t(e.y0 - marge - Y0); y <= t(e.y0 + e.cote + marge - Y0 - 0.01); y++)
    for (let x = t(e.x0 - marge); x <= t(e.x0 + e.cote + marge - 0.01); x++) if (x >= 0 && y >= 0) out.push([x, y]);
  return out;
}

const demander = (sorte: Sorte, chemin: (x: number, y: number) => string, t: V2[]): Demande[] => t.map(([x, y]) => ({ sorte, x, y, chemin: chemin(x, y) }));

/** Le premier passage : terrain, bâti et points. Un bâtiment est rangé dans la tuile de son centre, d'où la marge. */
export function demandes(e: Emprise): Demande[] {
  return [
    ...demander('terrain', (x, y) => `/api/v1/terrain/13/${x}/${y}/children?depth=2`, tuiles(e, 250, 0)),
    ...demander('bati', (x, y) => `/api/v1/buildings/12/${x}/${y}`, tuiles(e, 500, 80)),
    ...demander('points', (x, y) => `/api/v1/tiles/12/${x}/${y}?profile=view`, tuiles(e, 500, 0)),
  ];
}

/** Les points en plus, par carrés de 250 m. */
export const demandesDetail = (e: Emprise): Demande[] => demander('detail', (x, y) => `/api/v1/tiles/13/${x}/${y}?profile=view`, tuiles(e, 250, 0));

// ---------------------------------------------------------------- le réseau

/** Une erreur dont le texte se montre tel quel. */
export class ErreurMonde extends Error { name = 'ErreurMonde'; }

const attendre = (ms: number, signal?: AbortSignal) => new Promise<void>((ok, non) => {
  const fin = () => { clearTimeout(t); non(signal!.reason); };
  const t = setTimeout(() => { signal?.removeEventListener('abort', fin); ok(); }, ms);
  signal?.addEventListener('abort', fin, { once: true });
});

/** Le corps d'une réponse et ses octets sur le réseau ; null pour un 404 (mer, hors de France : zone vide). */
export async function recevoir(url: string, signal?: AbortSignal): Promise<{ corps: ArrayBuffer; octets: number } | null> {
  for (let essai = 0; ; essai++) {
    let refus = 'le réseau ne répond pas', pause = Math.min(16_000, 1000 * 2 ** essai) * (0.75 + Math.random() / 2);
    try {
      // Une tuile jamais vue attend l'IGN : plus d'une minute parfois, mais pas sans fin.
      const r = await fetch(url, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(180_000)]) : AbortSignal.timeout(180_000) });
      if (r.ok) { const corps = await r.arrayBuffer(); return { corps, octets: +(r.headers.get('content-length') ?? 0) || corps.byteLength }; }
      if (r.status === 404) return null;
      if (r.status === 401 || r.status === 403) throw new ErreurMonde('La clé Douar est refusée pour cette page.');
      if (r.status === 402) throw new ErreurMonde('Le solde du compte Douar est épuisé.');
      if (r.status !== 429 && r.status < 500) throw new ErreurMonde(`L’API Douar a répondu ${r.status}.`);
      refus = r.status === 429 ? 'trop de demandes à la fois' : `erreur ${r.status}`;
      pause = Math.max(pause, Math.min(60, +(r.headers.get('retry-after') ?? 0) || 0) * 1000);
    } catch (e) {
      if (signal?.aborted) throw signal.reason;
      if (e instanceof ErreurMonde) throw e;
    }
    // Il manquerait des obstacles : mieux vaut un échec franc qu'une carte trouée.
    if (essai >= 5) throw new ErreurMonde(`Les données de ce lieu n’arrivent pas (${refus}). Réessayez dans un instant.`);
    await attendre(pause, signal);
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

const G = 64, L = G + 1;   // une tuile DTM1 de niveau 15 : 62,5 m, 65 × 65 altitudes
const T15 = 62.5;
export type Terrain = Map<string, Float32Array>;

/** Une colonne de u16 en deux plans d'octets (les bas, puis les hauts). */
const u16 = (o: Uint8Array, debut: number, n: number, i: number) => o[debut + i] | (o[debut + n + i] << 8);
/** Différence zigzag. */
const zz = (d: number) => (d >> 1) ^ -(d & 1);

export function lireTerrain(buf: ArrayBuffer, vers: Terrain) {
  const dv = new DataView(buf), o = new Uint8Array(buf), m = L * L;
  if (buf.byteLength < 8 || dv.getUint32(0, true) !== 0x31475444) throw new ErreurMonde('Réponse de terrain illisible.');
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

/** Altitude du sol nu en un point, NaN sans donnée. */
export function altitude(t: Terrain, x: number, y: number): number {
  const u = x / T15, v = (y - Y0) / T15, tx = Math.floor(u), ty = Math.floor(v), z = t.get(`${tx}/${ty}`);
  if (!z) return NaN;
  const a = (u - tx) * G, b = (v - ty) * G, i = Math.min(G - 1, Math.floor(a)), j = Math.min(G - 1, Math.floor(b)), fa = a - i, fb = b - j, o = j * L + i;
  return (z[o] * (1 - fa) + z[o + 1] * fa) * (1 - fb) + (z[o + L] * (1 - fa) + z[o + L + 1] * fa) * fb;
}

// ---------------------------------------------------------------- bâti (DBM2)

export interface Bati { id: string; polygones: { anneaux: V2[][]; sol: number; toit: number }[] }

export function lireBati(buf: ArrayBuffer): Bati[] {
  const dv = new DataView(buf), o = new Uint8Array(buf);
  if (buf.byteLength < 80 || dv.getUint32(0, true) !== 0x324d4244) throw new ErreurMonde('Réponse de bâti illisible.');
  const [n, t, b] = [4, 8, 12].map((a) => dv.getUint32(a, true)), p = dv.getUint32(28, true), r = dv.getUint32(68, true);
  const [ox, oy, oz] = [32, 40, 48].map((a) => dv.getFloat64(a, true)), [px, py, pz] = [56, 60, 64].map((a) => dv.getFloat32(a, true));
  // Les sections, à la suite : polygones, anneaux, sommets, triangles des toits (inutiles ici), table.
  const p0 = 80, r0 = p0 + 8 * p, v0 = r0 + 2 * r, b0 = v0 + 4 * n + 6 * t, out: Bati[] = [];
  let k = 0, ri = 0, vi = 0, x = 0, y = 0, id = 0n;
  for (let i = 0; i < b; i++) {
    let d = 0n;
    for (let j = 7; j >= 0; j--) d = (d << 8n) | BigInt(o[b0 + j * b + i]);
    id = BigInt.asUintN(64, id + d);
    const bat: Bati = { id: id ? `BATIMENT${String(id).padStart(16, '0')}` : `sans-numero-${dv.getUint32(20, true)}-${dv.getUint32(24, true)}-${i}`, polygones: [] };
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

// ---------------------------------------------------------------- points LiDAR (DTL1)

/** `source` 1 : LiDAR HD ; le reste est un modèle de terrain. `xyz` : positions relatives à `origine`. */
export interface Nuage { lidar: boolean; n: number; xyz: Float32Array; classes: Uint8Array }

export function lirePoints(buf: ArrayBuffer, origine: V2): Nuage {
  const dv = new DataView(buf), o = new Uint8Array(buf);
  if (buf.byteLength < 80 || dv.getUint32(0, true) !== 0x314c5444) throw new ErreurMonde('Réponse de points illisible.');
  const n = dv.getUint32(4, true), drapeaux = o[11], delta = (drapeaux & 64) !== 0, H = 80;
  // L'intensité (un plan d'octets en profil d'affichage, deux sinon) ne sert pas ici.
  const cl = H + 6 * n + ((drapeaux & 32) !== 0 ? n : 2 * n), xyz = new Float32Array(3 * n);
  for (let c = 0; c < 3; c++) {
    const base = dv.getFloat64(24 + 8 * c, true) - (c < 2 ? origine[c] : 0), pas = dv.getFloat32(48 + 4 * c, true), d = H + 2 * c * n;
    for (let i = 0, v = 0; i < n; i++) { const q = u16(o, d, n, i); v = delta ? (v + zz(q)) & 0xffff : q; xyz[3 * i + c] = base + v * pas; }
  }
  return { lidar: o[9] === 1, n, xyz, classes: o.slice(cl, cl + n) };
}
