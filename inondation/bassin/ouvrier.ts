// Le fil ouvrier de l'amont : le réseau, le comblement et les versants, loin de l'image.

import type { Entree, Grille } from '../types';
import { releverBassin, type BassinDetaille } from './releve';

export interface Ordre { entrees: Entree[]; zone: Grille }
export type Reponse = { quoi: 'avance'; texte: string; part: number } | { quoi: 'bassin'; bassin: BassinDetaille } | { quoi: 'erreur'; message: string };

const dire = (r: Reponse, transfert: Transferable[] = []) => (self as unknown as Worker).postMessage(r, transfert);

self.onmessage = async ({ data: o }: MessageEvent<Ordre>) => {
  try {
    const bassin = await releverBassin(o.entrees, o.zone, undefined, (texte, part) => dire({ quoi: 'avance', texte, part }));
    dire({ quoi: 'bassin', bassin }, [bassin.relief.buffer, bassin.versant.buffer, bassin.temps.buffer, bassin.cumulAmont.buffer] as ArrayBuffer[]);
  } catch (e) { dire({ quoi: 'erreur', message: e instanceof Error ? e.message : String(e) }); }
};
