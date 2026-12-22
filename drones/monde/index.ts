// Le monde d'un carré de 1 024 m : le relevé LiDAR HD de l'IGN, le terrain et le bâti, mis en volume dans la
// page, et pour chaque point de l'air la distance à l'obstacle le plus proche. Le réseau et les voxels sont dans un
// fil ouvrier, les distances sur le GPU : la carte continue de tourner pendant ce temps.

import type { ApiUrl } from '@parcelx/douar';
import type { Monde, V2 } from '../types';
import { distancesGPU } from './gpu';
import { demandes, demandesDetail, type Demande } from './lecture';
import type { Adresse, Ordre, Reponse } from './ouvrier';
import type { Comptes } from './voxels';

export { distance, hauteur, colonne, decouvrir, dedans, PORTEE } from './grille';

export interface OptionsMonde {
  /** Centre du carré, en Lambert 93. */
  centre: V2;
  /** Côté du carré (m) : 1 024 par défaut. Arrondi pour tenir un multiple de 32 colonnes. */
  cote?: number;
  /** Côté d'une colonne (m) : 2 par défaut. */
  pas?: number;
  /** Celui de la carte (`map.renderer.device`) ; absent, les distances se calculent sur le processeur. */
  device?: GPUDevice;
  signal?: AbortSignal;
  /** Une phrase à montrer, et l'avancement de 0 à 1. */
  avancer?(etape: string, part: number): void;
}

/** Le monde, et ce que l'affichage ou un bilan peuvent en dire de plus. */
export interface MondeDetaille extends Monde {
  /**
   * Portées de câble RECONSTITUÉES là où le relevé est vide (au-dessus de l'eau surtout) : lignes brisées x, y, z,
   * locales à la grille. Elles sont dans la grille comme les autres obstacles ; aucun point ne les a mesurées.
   */
  portees: Float32Array[];
  comptes: Comptes;
  /** Durée de chaque étape (ms), et qui a calculé les distances. */
  etapes: { reseau: number; detail: number; voxels: number; distances: number };
  calcul: 'gpu' | 'processeur';
}

export async function chargerMonde(api: ApiUrl, o: OptionsMonde): Promise<MondeDetaille> {
  const { signal, device, avancer } = o, pas = o.pas ?? 2, t0 = performance.now();
  signal?.throwIfAborted();
  const cote = Math.max(1, Math.ceil((o.cote ?? 1024) / pas / 32)) * 32 * pas, coin = (v: number) => Math.round((v - cote / 2) / pas) * pas;
  const emprise = { x0: coin(o.centre[0]), y0: coin(o.centre[1]), cote };
  const adresser = (l: Demande[]): Adresse[] => l.map(({ sorte, x, y, chemin }) => ({ sorte, x, y, url: api(chemin) }));

  const fil = new Worker(new URL('./ouvrier.ts', import.meta.url), { type: 'module' });
  let arreter = () => {};
  try {
    /** Envoie un ordre et attend sa réponse ; les nouvelles de l'avancement passent au vol. */
    const demander = <Q extends 'volume' | 'distances'>(ordre: Ordre, quoi: Q) => new Promise<Extract<Reponse, { quoi: Q }>>((ok, non) => {
      signal?.removeEventListener('abort', arreter);
      arreter = () => non(signal!.reason);
      if (signal?.aborted) return arreter();
      signal?.addEventListener('abort', arreter, { once: true });
      fil.onerror = (e) => { e.preventDefault(); non(new Error('Le calcul du volume n’a pas démarré.')); };
      fil.onmessage = ({ data: r }: MessageEvent<Reponse>) => {
        if (r.quoi === 'avance') avancer?.(r.etape, r.part);
        else if (r.quoi === 'erreur') non(new Error(r.message));
        else if (r.quoi === quoi) ok(r as Extract<Reponse, { quoi: Q }>);
      };
      fil.postMessage(ordre);
    });

    avancer?.('Lecture du relevé LiDAR HD', 0);
    const { volume: v, lidar, octets, ms } = await demander({ quoi: 'charger', emprise, pas, adresses: adresser(demandes(emprise)), detail: adresser(demandesDetail(emprise)) }, 'volume');
    const t1 = performance.now();
    avancer?.('Distance aux obstacles', 0.9);
    let dist: Uint8Array | null = null, calcul: MondeDetaille['calcul'] = 'gpu';
    if (device) try { dist = await distancesGPU(device, v.bits, v.nx, v.ny, v.nz, pas, v.pasZ, signal); } catch (e) {
      if (signal?.aborted) throw e;
      console.warn('Distances sur le processeur :', e);
    }
    if (!dist) { calcul = 'processeur'; dist = (await demander({ quoi: 'distances' }, 'distances')).dist; }
    const t2 = performance.now();
    avancer?.('Prêt', 1);
    return {
      grille: { x0: emprise.x0, y0: emprise.y0, z0: v.z0, nx: v.nx, ny: v.ny, nz: v.nz, pas, pasZ: v.pasZ, dist },
      sol: v.sol, dessus: v.dessus, nature: v.nature, batiments: v.batiments, points: v.points, lidar,
      bilan: { points: Object.values(v.comptes.classes).reduce((a, b) => a + b, 0), voxelsOccupes: v.occupes, msChargement: t1 - t0, msDistance: t2 - t1, octets },
      portees: v.portees, comptes: v.comptes, etapes: { ...ms, distances: t2 - t1 }, calcul,
    };
  } finally { signal?.removeEventListener('abort', arreter); fil.terminate(); }
}
