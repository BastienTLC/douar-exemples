// Le sol nu d'un carré : le MNT LiDAR HD, sans les arbres, lu avec `fetchTerrain` du SDK.
// Sa grille suit le pas des données (0,98 ou 0,49 m) : on la relit ici au mètre, ou au demi-mètre, première ligne
// au nord, comme une image. Tout est en Lambert 93 (m) et en IGN69.

import { fetchTerrain, TerrainError, type ApiUrl } from '@parcelx/douar';

/** La finesse demandée (m) : 1 pour chercher, 0,5 (le plus fin de Douar) pour regarder un site. */
export type Pas = 1 | 0.5;

/** Un carré de terrain : coin sud-ouest et côté, en mètres. */
export interface Carre { x0: number; y0: number; cote: number }

/** Le carré de `cote` mètres centré au mieux sur un point, calé sur ce que rend une requête (250 m à 1 m) : aucune de trop. */
export function carreAutour(x: number, y: number, cote: number, pas: Pas = 1): Carre {
  const bloc = 250 * pas, caler = (v: number) => Math.round((v - cote / 2) / bloc) * bloc;
  return { x0: caler(x), y0: caler(y), cote };
}

function enClair(e: unknown): unknown {
  if (!(e instanceof TerrainError)) return e;
  if (e.status === 401 || e.status === 403) return new Error('La clé Douar est refusée pour cette page.');
  if (e.status === 402) return new Error('Le solde du compte Douar est épuisé.');
  return new Error(`L’API Douar ${e.status ? `a répondu ${e.status}` : 'ne répond pas'}. Réessayez dans un instant.`);
}

/** Les altitudes du carré, une tous les `pas` mètres, première ligne au nord ; NaN là où il n'y a pas de terrain. */
export async function lireSol(api: ApiUrl, c: Carre, signal: AbortSignal, avancer: (fait: number, total: number) => void, pas: Pas = 1): Promise<Float32Array> {
  const { x0, y0, step, width: L, heights: h } = await fetchTerrain(api, {
    bounds: [c.x0, c.y0, c.x0 + c.cote, c.y0 + c.cote], crs: 'EPSG:2154', step: pas, onProgress: avancer, signal,
  }).catch((e) => { throw enClair(e); });
  const n = c.cote / pas, z = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = (c.x0 - x0 + (i + 0.5) * pas) / step, v = (c.y0 - y0 + c.cote - (j + 0.5) * pas) / step;
    const a = Math.floor(u), b = Math.floor(v), fu = u - a, fv = v - b, k = b * L + a;
    z[j * n + i] = (h[k] * (1 - fu) + h[k + 1] * fu) * (1 - fv) + (h[k + L] * (1 - fu) + h[k + L + 1] * fu) * fv;
  }
  return z;
}
