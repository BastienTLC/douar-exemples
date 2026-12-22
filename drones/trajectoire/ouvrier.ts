// Le fil de calcul : garde une copie du monde et répond aux demandes de `Planificateur` (index.ts).

import type { Contraintes, FicheDrone, Mission, Trajectoire, V3 } from '../types';
import { decouvrir } from '../monde/grille';
import { Chercheur } from './astar';
import { Champ, type MondeCalcul } from './champ';
import { planifier, rejoindre } from './missions';

export type Demande =
  | { t: 'charger'; m: MondeCalcul }
  | { t: 'decouvrir'; pts: V3[] }
  | { t: 'calculer'; n: number; mission: Mission; c: Contraintes; f: FicheDrone }
  | { t: 'rejoindre'; n: number; p: V3; v: V3; reste: Trajectoire; s: number; c: Contraintes; f: FicheDrone }
  | { t: 'annuler'; n: number };
export type Reponse = { n: number; part: number } | { n: number; fini: Trajectoire } | { n: number; erreur: string };

const fil = self as unknown as { postMessage(r: Reponse): void; onmessage: ((e: MessageEvent<Demande>) => void) | null };
let ch: Champ | null = null, qLent = new Chercheur();
const qVite = new Chercheur(), annules = new Set<number>();
// Rendre la main au fil sans le délai minimal de setTimeout : une reprise en vol passe devant un long calcul.
const pause = () => new Promise<void>((ok) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); ok(); }; c.port2.postMessage(0); });

async function calculer(d: Extract<Demande, { t: 'calculer' }>): Promise<void> {
  if (!ch) throw new Error('Le monde n\'est pas encore chargé.');
  // Chaque calcul a son Champ : une reprise en vol règle le sien sans gêner celui-ci. La grille est partagée.
  const g = planifier(new Champ(ch.m), qLent, d.mission, d.c, d.f);
  for (;;) {
    const r = g.next();
    if (r.done) { fil.postMessage({ n: d.n, fini: r.value }); return; }
    fil.postMessage({ n: d.n, part: r.value.part });
    await pause();
    if (annules.delete(d.n)) return;
  }
}
let file: Promise<void> = Promise.resolve();
const rater = (n: number) => (e: unknown) => fil.postMessage({ n, erreur: e instanceof Error ? e.message : String(e) });

fil.onmessage = (e) => {
  const d = e.data;
  switch (d.t) {
    case 'charger': ch = new Champ(d.m); qLent = new Chercheur(); qVite.reserver(Math.ceil((ch.X / 4) * (ch.Y / 4) * (ch.Z / 3)) + 64); break;
    case 'decouvrir': if (ch) decouvrir(ch.m.grille, d.pts); break;
    case 'annuler': annules.add(d.n); break;
    // Un calcul à la fois : ils partagent les tableaux de recherche.
    case 'calculer': file = file.then(() => { if (!annules.delete(d.n)) return calculer(d); }).catch(rater(d.n)); break;
    case 'rejoindre':
      try { if (!ch) throw new Error('Le monde n\'est pas encore chargé.'); fil.postMessage({ n: d.n, fini: rejoindre(new Champ(ch.m), qVite, d.p, d.v, d.reste, d.s, d.c, d.f) }); } catch (x) { rater(d.n)(x); }
  }
};
