// Ce que l'on sait d'un carré de terrain, prêt pour le calcul : le relief LiDAR HD et le bâti servis par Douar, la
// nature du sol et les cours d'eau de l'IGN, la texture du sol de SoilGrids. Tout se prépare dans un fil ouvrier.

import { toWgs84, type ApiUrl } from '@parcelx/douar';
import type { Lieu, OptionsLieu } from '../types';
import { chemins } from './lecture';
import type { Profil } from './lit';
import type { Etapes, Ordre, Reponse } from './ouvrier';

export { chargerAlea, comparer, type AleaDetaille } from './officiel';

/** Le lieu, et ce qu'une page de contrôle peut en dire de plus : les profils en long et les durées (ms). */
export interface LieuDetaille extends Lieu { profils: Profil[]; ms: Etapes & { total: number } }

export async function chargerLieu(api: ApiUrl, o: OptionsLieu): Promise<LieuDetaille> {
  const { n, pas, signal, avancer } = o, t0 = performance.now(), cote = n * pas;
  signal?.throwIfAborted();
  // Le coin tombe sur un multiple du pas : un même lieu donne toujours la même grille.
  const cadre = { x0: Math.round((o.centre[0] - cote / 2) / pas) * pas, y0: Math.round((o.centre[1] - cote / 2) / pas) * pas, n, pas };
  const coins = [[0, 0], [cote, 0], [0, cote], [cote, cote]].map(([x, y]) => toWgs84(cadre.x0 + x, cadre.y0 + y) as [number, number]);
  const ordre: Ordre = {
    cadre, coins, adresses: chemins({ x0: cadre.x0, y0: cadre.y0, cote }, pas).map(({ sorte, chemin }) => ({ sorte, url: api(chemin) })),
    couverture: api(`/api/v1/coverage?bbox=${cadre.x0},${cadre.y0},${cadre.x0 + cote},${cadre.y0 + cote}&crs=EPSG:2154`),
  };
  const fil = new Worker(new URL('./ouvrier.ts', import.meta.url), { type: 'module' });
  let arreter = () => {};
  try {
    return await new Promise<LieuDetaille>((ok, non) => {
      arreter = () => non(signal!.reason);
      signal?.addEventListener('abort', arreter, { once: true });
      fil.onerror = (e) => { e.preventDefault(); non(new Error('La préparation du lieu n’a pas démarré.')); };
      fil.onmessage = ({ data: r }: MessageEvent<Reponse>) => {
        if (r.quoi === 'avance') avancer?.(r.texte, r.part);
        else if (r.quoi === 'erreur') non(new Error(r.message));
        else { avancer?.('Prêt', 1); ok({ ...r.lieu, profils: r.profils, ms: { ...r.ms, total: performance.now() - t0 } }); }
      };
      fil.postMessage(ordre);
    });
  } finally { signal?.removeEventListener('abort', arreter); fil.terminate(); }
}
