// Le chef d'orchestre : il coupe le carré en dalles, les donne à autant de fils que l'appareil le permet,
// et réunit ce qu'ils ont trouvé. Pas de mémoire partagée (elle demande des en-têtes que GitHub Pages n'envoie
// pas) : chaque fil reçoit sa dalle, marges comprises, et rend une liste.

import { decouper, partager, reunir, type Anomalie, type Dalle } from './detecteur';
import type { Demande, Reponse } from './ouvrier';

export interface Analyse {
  anomalies: Anomalie[];
  /** Le relief local (m) de chaque mètre carré, première ligne au nord. */
  relief: Float32Array;
  /** Part du carré sans terrain (mer, LiDAR absent), de 0 à 1. */
  vides: number;
  /** Durée du calcul (ms), et nombre de fils qui l'ont fait. */
  ms: number; fils: number;
  /** Du WebAssembly a-t-il servi ? Non : réparti sur les cœurs, le JavaScript tient déjà sous la seconde pour 1 km². */
  wasm: boolean;
}

/** Cherche les formes d'un carré de n × n mètres, hors du fil de la page. */
export async function analyser(z: Float32Array, n: number, avancer: (part: number) => void, signal: AbortSignal): Promise<Analyse> {
  signal.throwIfAborted();
  const t0 = performance.now();
  // Un cœur reste à la carte. Au-delà de huit, les marges coûtent plus que le partage ne rapporte.
  const fils = Math.min(8, Math.max(1, (navigator.hardwareConcurrency || 4) - 1));
  // Des dalles plus nombreuses que les fils : un fil qui finit tôt en prend une autre.
  const dalles = partager(n, n > 1200 ? 12 : fils > 3 ? 6 : 4);
  // Les plus grandes en premier : les fils finissent à peu près ensemble.
  const file: (Dalle | 'relief')[] = ['relief', ...dalles.sort((a, b) => b.w * b.h - a.w * a.h)];
  const parts = new Map<Dalle, number>(), trouvees: Anomalie[] = [], ouvriers: Worker[] = [];
  let relief = new Float32Array(0), vides = 0;

  try {
    await new Promise<void>((ok, ko) => {
      signal.addEventListener('abort', () => ko(signal.reason), { once: true });
      let reste = file.length;
      for (let i = 0; i < Math.min(fils, file.length); i++) {
        const w = new Worker(new URL('./ouvrier.ts', import.meta.url), { type: 'module' });
        ouvriers.push(w);
        let tache: Dalle | 'relief' | undefined;
        const suivante = () => {
          tache = file.shift();
          if (!tache) return w.terminate();
          const copie = tache === 'relief' ? z.slice() : decouper(z, n, tache);
          const m: Demande = tache === 'relief' ? { type: 'relief', z: copie, n } : { type: 'chercher', z: copie, dalle: tache };
          w.postMessage(m, [copie.buffer as ArrayBuffer]);
        };
        w.onerror = (e) => { e.preventDefault(); ko(new Error(e.message || 'Le calcul a échoué.')); };
        w.onmessage = (e: MessageEvent<Reponse>) => {
          const r = e.data;
          if (r.type === 'avance') {
            parts.set(tache as Dalle, r.part);
            avancer([...parts.values()].reduce((s, p) => s + p, 0) / dalles.length);
            return;
          }
          if (r.type === 'relief') { relief = r.relief as Float32Array<ArrayBuffer>; vides = r.vides; } else trouvees.push(...r.anomalies);
          if (--reste === 0) ok(); else suivante();
        };
        suivante();
      }
    });
  } finally {
    for (const w of ouvriers) w.terminate();
  }
  avancer(1);
  return { anomalies: reunir(trouvees), relief, vides, ms: performance.now() - t0, fils: Math.min(fils, dalles.length + 1), wasm: false };
}
