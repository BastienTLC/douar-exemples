// Compléter les altitudes : les petits trous par interpolation, puis le relief déjà chargé, puis l'altimétrie de l'IGN
// (RGE ALTI) avec le moins d'appels possible. Ce que l'IGN ne sait pas reste NaN.
import { toWgs84 } from '@parcelx/douar';
import type { Parcours } from '../types';
import { cumuler } from './ligne';

const IGN = 'https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json', LOT = 120, ENTRE = 220, LOTS_MAX = 12, TROU = 120;

export function pause(ms: number, s?: AbortSignal): Promise<void> {
  return new Promise((ok, non) => {
    if (s?.aborted) return non(raison(s)); const fin = () => { clearTimeout(t); non(raison(s!)); };
    const t = setTimeout(() => { s?.removeEventListener('abort', fin); ok(); }, ms); s?.addEventListener('abort', fin, { once: true });
  });
}
export function raison(s: AbortSignal): unknown { return s.reason ?? new DOMException('Annulé', 'AbortError'); }

let suite: Promise<unknown> = Promise.resolve(), prochain = 0;
/** Un seul lot à la fois pour toute la page, espacés ; null si l'IGN ne répond pas. */
function lot(lonlat: number[], signal?: AbortSignal): Promise<number[] | null> {
  const f = async () => {
    const q = (k: number) => lonlat.filter((_, i) => i % 2 === k).map((v) => v.toFixed(6)).join('|');
    const url = `${IGN}?lon=${q(0)}&lat=${q(1)}&resource=ign_rge_alti_wld&delimiter=|&zonly=true`;
    for (let essai = 0; essai < 4; essai++) {
      await pause(Math.max(0, prochain - Date.now()), signal); prochain = Date.now() + ENTRE;
      let r: Response | null = null; try { r = await fetch(url, { signal }); } catch { if (signal?.aborted) throw raison(signal); }
      if (r?.ok) { try { const j = (await r.json()) as { elevations?: unknown }, e = j.elevations; if (Array.isArray(e) && e.length === lonlat.length / 2) return e.map((v) => (typeof v === 'number' && v > -500 && v < 5000 ? v : NaN)); } catch { if (signal?.aborted) throw raison(signal); } return null; }
      if (r && r.status !== 429 && r.status < 500) return null;
      if (!r && globalThis.navigator?.onLine === false) return null;
      await pause(attente(r, essai), signal);
    }
    return null;
  };
  const p = suite.then(f, f); suite = p.catch(() => {}); return p;
}
/** Combien attendre avant de redemander : ce que dit le serveur, sinon 1, 2, 4, 8 s. */
export function attente(r: Response | null, essai: number): number { const s = Number(r?.headers.get('retry-after')); return s > 0 ? Math.min(60_000, 1000 * s) : 1000 * 2 ** essai * (0.8 + 0.4 * Math.random()); }

export async function completer(p: Parcours, hauteur: (x: number, y: number) => number | null, signal?: AbortSignal): Promise<Parcours> {
  const l = p.ligne, n = l.length / 3, cum = cumuler(l), vide = (i: number) => l[3 * i + 2] !== l[3 * i + 2];
  let reste: number[] = [];
  for (let i = 0; i < n; i++) if (vide(i)) {
    let j = i; while (j < n && vide(j)) j++;
    if (i && j < n && cum[j] - cum[i - 1] <= TROU) for (let k = i; k < j; k++) l[3 * k + 2] = l[3 * i - 1] + ((l[3 * j + 2] - l[3 * i - 1]) * (cum[k] - cum[i - 1])) / Math.max(1e-6, cum[j] - cum[i - 1]);
    else for (let k = i; k < j; k++) { const h = hauteur(l[3 * k], l[3 * k + 1]); if (h !== null && Number.isFinite(h)) l[3 * k + 2] = h; else reste.push(k); }
    i = j;
  }
  for (const r of p.reperes) if (r.point[2] !== r.point[2]) { const h = hauteur(r.point[0], r.point[1]); if (h !== null && Number.isFinite(h)) r.point[2] = h; }
  if (!reste.length) return p;
  // On ne demande qu'un point tous les 25 m, davantage si la trace est longue (12 lots, 1 440 points au plus) ; les bouts
  // de chaque trou d'abord. Entre deux réponses, on interpole.
  let manque = 0; for (let k = 1; k < reste.length; k++) if (reste[k] === reste[k - 1] + 1) manque += cum[reste[k]] - cum[reste[k - 1]];
  const pas = Math.max(25, manque / (0.8 * LOT * LOTS_MAX)); let choisis: number[] = [];
  for (let k = 0, s = -Infinity; k < reste.length; k++) { const i = reste[k]; if (cum[i] - s >= pas || reste[k + 1] !== i + 1 || reste[k - 1] !== i - 1) { choisis.push(i); s = cum[i]; } }
  if (choisis.length > LOT * LOTS_MAX) { const f = choisis.length / (LOT * LOTS_MAX); choisis = Array.from({ length: LOT * LOTS_MAX }, (_, k) => choisis[Math.floor(k * f)]); }
  const su = new Set<number>();
  for (let a = 0; a < choisis.length; a += LOT) {
    const c = choisis.slice(a, a + LOT), z = await lot(c.flatMap((i) => toWgs84(l[3 * i], l[3 * i + 1])), signal); if (!z) break;
    c.forEach((i, k) => { l[3 * i + 2] = z[k]; su.add(i); });
  }
  // Interpoler seulement entre deux réponses voisines : un trou de l'IGN (hors de France) reste un trou.
  reste = reste.filter((i) => !su.has(i));
  for (let k = 0; k < reste.length;) {
    const i = reste[k]; let m = k; while (m + 1 < reste.length && reste[m + 1] === reste[m] + 1) m++; const j = reste[m] + 1;
    if (i && j < n && !vide(i - 1) && !vide(j) && cum[j] - cum[i - 1] <= 2.5 * pas + TROU) for (let q = i; q < j; q++) l[3 * q + 2] = l[3 * i - 1] + ((l[3 * j + 2] - l[3 * i - 1]) * (cum[q] - cum[i - 1])) / Math.max(1e-6, cum[j] - cum[i - 1]);
    k = m + 1;
  }
  return p;
}
