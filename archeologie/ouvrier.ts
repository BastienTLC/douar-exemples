// Un fil du détecteur : il reçoit une dalle (ou le carré entier pour l'image du relief) et rend ce qu'il y voit.
import { boucher, chercher, reliefLocal, type Anomalie, type Dalle } from './detecteur';

export type Demande = { type: 'chercher'; z: Float32Array; dalle: Dalle } | { type: 'relief'; z: Float32Array; n: number };
export type Reponse =
  | { type: 'avance'; part: number }
  | { type: 'trouve'; anomalies: Anomalie[] }
  | { type: 'relief'; relief: Float32Array; vides: number };

const envoyer = (r: Reponse, transfert: Transferable[] = []) => (self as unknown as Worker).postMessage(r, transfert);

self.onmessage = (e: MessageEvent<Demande>) => {
  const m = e.data;
  if (m.type === 'chercher') {
    envoyer({ type: 'trouve', anomalies: chercher(m.z, m.dalle, (part) => envoyer({ type: 'avance', part })) });
    return;
  }
  const { z, vides } = boucher(m.z, m.n);
  const relief = reliefLocal(z, m.n);
  // Là où le terrain manque, l'image reste plate.
  if (vides) for (let k = 0; k < relief.length; k++) if (m.z[k] !== m.z[k]) relief[k] = 0;
  envoyer({ type: 'relief', relief, vides }, [relief.buffer as ArrayBuffer]);
};
