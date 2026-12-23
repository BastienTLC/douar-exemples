// Le bassin versant de la zone fine, demandé à un fil ouvrier. Voir `releve.ts` pour la méthode.

import type { Entree, Grille } from '../types';
import type { Ordre, Reponse } from './ouvrier';
import type { BassinDetaille } from './releve';

/** Une ou deux requêtes de 4 Mo pour un petit bassin, une dizaine pour une grande rivière. Sans relief, la promesse échoue. */
export async function chargerBassin(entrees: Entree[], zone: Grille, signal?: AbortSignal, avancer?: (texte: string, part: number) => void): Promise<BassinDetaille> {
  signal?.throwIfAborted();
  const fil = new Worker(new URL('./ouvrier.ts', import.meta.url), { type: 'module' });
  let arreter = () => {};
  try {
    return await new Promise<BassinDetaille>((ok, non) => {
      arreter = () => non(signal!.reason);
      signal?.addEventListener('abort', arreter, { once: true });
      fil.onerror = (e) => { e.preventDefault(); non(new Error('Le calcul du bassin versant n’a pas démarré.')); };
      fil.onmessage = ({ data: r }: MessageEvent<Reponse>) => {
        if (r.quoi === 'avance') avancer?.(r.texte, r.part);
        else if (r.quoi === 'erreur') non(new Error(`Le bassin versant n’a pas pu être lu (${r.message}).`));
        else ok(r.bassin);
      };
      // Les cases du bord ne servent pas ici : inutile de les copier.
      fil.postMessage({ zone, entrees: entrees.map((e) => ({ ...e, cases: new Uint32Array(0) })) } satisfies Ordre);
    });
  } finally { signal?.removeEventListener('abort', arreter); fil.terminate(); }
}
