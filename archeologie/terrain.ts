// Le sol nu d'un carré, lu par l'API HTTP de Douar : le MNT LiDAR HD, sans les arbres.
//   /api/v1/terrain/13/{x}/{y}/children?depth=2   une altitude par mètre, pour chercher (250 m par réponse) ;
//   /api/v1/terrain/14/{x}/{y}/children?depth=2   une tous les 0,5 m, le plus fin de Douar, pour regarder un site (125 m).
// Une réponse (DTG1) groupe 16 tuiles DTM1 de 65 × 65 altitudes.
// Le format est décrit dans https://douar.parcelx.fr/documentation/reference/api-http
// Du SDK on ne prend ici que `apiClient` (les adresses, avec la clé). Tout est en Lambert 93 (m) et en IGN69.

import type { ApiUrl } from '@parcelx/douar';

const Y0 = 6_000_000;      // origine sud de la grille des tuiles
const G = 64;              // mailles par tuile
/** La finesse demandée (m), le niveau de la requête et le côté du bloc qu'elle rend (m). */
export type Pas = 1 | 0.5;
const NIVEAU: Record<Pas, { l: number; bloc: number }> = { 1: { l: 13, bloc: 250 }, 0.5: { l: 14, bloc: 125 } };

/** Un carré de terrain, calé sur la grille des tuiles : coin sud-ouest et côté, en mètres. */
export interface Carre { x0: number; y0: number; cote: number }

/** Le carré de `cote` mètres centré au mieux sur un point, calé sur la grille des blocs. */
export function carreAutour(x: number, y: number, cote: number, pas: Pas = 1): Carre {
  const { bloc } = NIVEAU[pas], caler = (v: number) => Math.round((v - cote / 2) / bloc) * bloc;
  return { x0: caler(x), y0: caler(y - Y0) + Y0, cote };
}

/** Les tuiles DTM1 d'une réponse groupée, rangées par « x/y ». */
function lireGroupe(buf: ArrayBuffer, vers: Map<string, Float32Array>) {
  const dv = new DataView(buf), o = new Uint8Array(buf), m = (G + 1) * (G + 1);
  if (buf.byteLength < 8 || dv.getUint32(0, true) !== 0x31475444) throw new Error('Réponse de terrain illisible.');
  const n = dv.getUint32(4, true);
  let ou = 8 + 16 * n;
  for (let i = 0; i < n; i++) {
    const e = 8 + 16 * i, long = dv.getUint32(e + 12, true);
    if (long >= 32 && o[ou + 5] === G && !(o[ou + 6] & 4)) {
      const zMin = dv.getFloat32(ou + 16, true), pas = dv.getFloat32(ou + 20, true), z = new Float32Array(m);
      // Des u16 en deux plans d'octets, en différences zigzag d'une valeur à la suivante.
      for (let k = 0, v = 0; k < m; k++) {
        const d = o[ou + 32 + k] | (o[ou + 32 + m + k] << 8);
        v = (v + ((d >> 1) ^ -(d & 1))) & 0xffff;
        z[k] = v === 0xffff ? NaN : zMin + v * pas;
      }
      vers.set(`${dv.getUint32(e + 4, true)}/${dv.getUint32(e + 8, true)}`, z);
    }
    ou += long;
  }
}

async function octets(url: string, signal: AbortSignal): Promise<ArrayBuffer | null> {
  const r = await fetch(url, { signal });
  if (r.status === 404) return null;   // hors de France
  if (r.status === 401 || r.status === 403) throw new Error('La clé Douar est refusée pour cette page.');
  if (r.status === 402) throw new Error('Le solde du compte Douar est épuisé.');
  if (!r.ok) throw new Error(`L’API Douar a répondu ${r.status}. Réessayez dans un instant.`);
  return r.arrayBuffer();
}

/** Les altitudes du carré, une tous les `pas` mètres, première ligne au nord ; NaN là où il n'y a pas de terrain. */
export async function lireSol(api: ApiUrl, c: Carre, signal: AbortSignal, avancer: (fait: number, total: number) => void, pas: Pas = 1): Promise<Float32Array> {
  const { l, bloc } = NIVEAU[pas], tuile = bloc / 4;
  const tuiles = new Map<string, Float32Array>(), blocs: [number, number][] = [];
  for (let y = 0; y < c.cote; y += bloc) for (let x = 0; x < c.cote; x += bloc) blocs.push([(c.x0 + x) / bloc, (c.y0 + y - Y0) / bloc]);
  const total = blocs.length;
  let fait = 0;
  // Six à la fois : une zone jamais vue attend l'IGN, autant ne pas remplir la file.
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let b; (b = blocs.shift());) {
      const r = await octets(api(`/api/v1/terrain/${l}/${b[0]}/${b[1]}/children?depth=2`), signal);
      if (r) lireGroupe(r, tuiles);
      avancer(++fait, total);
    }
  }));

  const n = c.cote / pas, z = new Float32Array(n * n).fill(NaN), L = G + 1;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = (c.x0 + (i + 0.5) * pas) / tuile, y = (c.y0 + c.cote - (j + 0.5) * pas - Y0) / tuile;
    const tx = Math.floor(x), ty = Math.floor(y), t = tuiles.get(`${tx}/${ty}`);
    if (!t) continue;
    const u = (x - tx) * G, v = (y - ty) * G, a = Math.min(G - 1, Math.floor(u)), b = Math.min(G - 1, Math.floor(v)), fu = u - a, fv = v - b;
    z[j * n + i] = (t[b * L + a] * (1 - fu) + t[b * L + a + 1] * fu) * (1 - fv) + (t[(b + 1) * L + a] * (1 - fu) + t[(b + 1) * L + a + 1] * fu) * fv;
  }
  return z;
}
