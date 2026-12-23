// Les bassins des lieux d'exemple, calculés d'avance (`../bassins/*.bin`) : l'exemple s'ouvre sans attendre l'IGN, et
// sans lui demander dix fois le même relief. Un fichier : la taille de l'en-tête (u32), l'en-tête JSON, puis les grilles
// à moitié de finesse (elles ne servent qu'au dessin), le tout en gzip. Les débits, eux, ne perdent rien : ils viennent
// de l'en-tête. Pour refaire les fichiers : en développement, `await inondation.figer()` rend celui du lieu ouvert.

import type { Entree, Grille } from '../types';
import type { BassinDetaille } from './releve';

const FICHIERS = import.meta.glob<string>('../bassins/*.bin', { query: '?url', import: 'default', eager: true });

interface Tete {
  zone: [number, number, number]; entrees: string[]; grille: Grille; z0: number;
  parEntree: BassinDetaille['parEntree']; reserves: string[];
  details: { sols: number[] | null; texture: { sable: number; argile: number } | null; trajets: { pas: number; parts: number[] } }[];
}
const zoneDe = (g: Grille): Tete['zone'] => [g.x0, g.y0, g.n * g.pas];
/** Une surface drainée, de 0 à 655 000 km², sur 16 bits : l'échelle est logarithmique. */
const serrer = (km2: number) => Math.min(65535, Math.round(Math.log1p(km2 * 1e4) * 2900)), ouvrir = (v: number) => Math.expm1(v / 2900) / 1e4;

const passer = async (b: BlobPart, par: CompressionStream | DecompressionStream) => new Response(new Blob([b]).stream().pipeThrough(par)).arrayBuffer();

export async function figer(b: BassinDetaille, entrees: Entree[], zone: Grille): Promise<ArrayBuffer> {
  const N = b.grille.n, n = N >> 1, relief = new Uint16Array(n * n), temps = new Uint16Array(n * n).fill(65535), cumul = new Uint16Array(n * n), versant = new Uint8Array(n * n);
  let z0 = Infinity;
  b.relief.forEach((z, k) => { if (b.versant[k] && z < z0) z0 = z; });
  if (!isFinite(z0)) z0 = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    // Des quatre cases, celle qui draine le plus : une rivière large d'une case ne se coupe pas.
    let k = 2 * j * N + 2 * i;
    for (const q of [k + 1, k + N, k + N + 1]) if ((b.versant[q] ? 1 + b.cumulAmont[q] : 0) > (b.versant[k] ? 1 + b.cumulAmont[k] : 0)) k = q;
    const o = j * n + i;
    if (!b.versant[k]) continue;
    versant[o] = b.versant[k]; relief[o] = Math.min(65535, Math.max(0, Math.round((b.relief[k] - z0) * 10)));
    cumul[o] = serrer(b.cumulAmont[k]); if (b.temps[k] >= 0) temps[o] = Math.min(65534, Math.round(b.temps[k] * 100));
  }
  const tete: Tete = {
    zone: zoneDe(zone), entrees: entrees.map((e) => e.nom), grille: { ...b.grille, n, pas: b.grille.pas * 2 }, z0, parEntree: b.parEntree, reserves: b.reserves,
    details: b.details.map((d) => ({ ...d, trajets: { pas: d.trajets.pas, parts: [...d.trajets.parts].map((v) => +v.toPrecision(5)) } })),
  };
  let texte = JSON.stringify(tete); const octets = () => new TextEncoder().encode(texte);
  while ((4 + octets().length) % 2) texte += ' ';
  return passer(await new Blob([new Uint32Array([octets().length]), octets(), relief, temps, cumul, versant]).arrayBuffer(), new CompressionStream('gzip'));
}

/** Le bassin livré avec l'exemple, ou null s'il n'y en a pas pour ce lieu, avec ces entrées. */
export async function bassinFige(id: string, entrees: Entree[], zone: Grille, signal?: AbortSignal): Promise<BassinDetaille | null> {
  const url = FICHIERS[`../bassins/${id}.bin`];
  if (!url) return null;
  try {
    const r = await fetch(url, { signal });
    if (!r.ok) return null;
    const v = await passer(await r.arrayBuffer(), new DecompressionStream('gzip')), t = new Uint32Array(v, 0, 1)[0], tete: Tete = JSON.parse(new TextDecoder().decode(new Uint8Array(v, 4, t)));
    if (String(tete.zone) !== String(zoneDe(zone)) || String(tete.entrees) !== String(entrees.map((e) => e.nom))) return null;
    const n2 = tete.grille.n ** 2, o = 4 + t, [z, h, c] = [0, 1, 2].map((q) => new Uint16Array(v, o + 2 * n2 * q, n2));
    return {
      grille: tete.grille, parEntree: tete.parEntree, reserves: tete.reserves, versant: new Uint8Array(v, o + 6 * n2, n2),
      relief: Float32Array.from(z, (x) => tete.z0 + x / 10), temps: Float32Array.from(h, (x) => (x === 65535 ? NaN : x / 100)), cumulAmont: Float32Array.from(c, ouvrir),
      details: tete.details.map((d) => ({ ...d, trajets: { pas: d.trajets.pas, parts: Float32Array.from(d.trajets.parts) } })),
    };
  } catch (e) { signal?.throwIfAborted(); console.warn('Bassin livré illisible, il est recalculé.', e); return null; }
}
