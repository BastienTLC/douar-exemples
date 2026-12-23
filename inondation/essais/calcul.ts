// Les preuves du calcul : chaque cas a une solution exacte (ou un invariant) et un écart admis. `?cas=repos,ritter`
// n'en lance que certains ; `?groupe=vitesse` mesure la vitesse. Résultat dans `window.resultats`.

import type { OptionsCalcul } from '../calcul';
import { CAS } from './calcul-cas';
import { erreurs } from './calcul-outils';
import { LONGS } from './calcul-longs';

export interface Ligne { nom: string; attendu: string; obtenu: string; ok: boolean | null; ms?: number }
export type Cas = (o: Partial<OptionsCalcul>) => Promise<Ligne[]>;
declare global { interface Window { resultats: { fini: boolean; ok: boolean; lignes: Ligne[]; erreurs: string[] }; pret: boolean } }

const q = new URLSearchParams(location.search), TOUS: Record<string, Cas> = { ...CAS, ...LONGS };
const noms = q.get('cas')?.split(',') ?? Object.keys(CAS), res = window.resultats = { fini: false, ok: true, lignes: [], erreurs } as Window['resultats'];
const options: Partial<OptionsCalcul> = {};
if (q.has('ordre')) options.ordre = Number(q.get('ordre')) as 1 | 2;
for (const k of ['niveaux', 'cfl', 'tourMax'] as const) if (q.has(k)) (options as Record<string, number>)[k] = Number(q.get(k));
const etat = document.getElementById('etat')!, table = document.getElementById('t')!;
for (const nom of noms) {
  etat.textContent = `En cours : ${nom}`;
  const t = performance.now();
  let lignes: Ligne[];
  try { lignes = await TOUS[nom](options); } catch (e) { console.error(e); lignes = [{ nom, attendu: 'aucune erreur', obtenu: String(e), ok: false }]; }
  const ms = performance.now() - t;
  for (const l of lignes) {
    l.ms = ms / lignes.length; res.lignes.push(l); if (l.ok === false) res.ok = false;
    const tr = document.createElement('tr'); tr.className = l.ok === null ? 'info' : l.ok ? 'oui' : 'non';
    for (const x of [l.nom, l.attendu, l.obtenu, `${(l.ms / 1000).toFixed(1)} s`]) { const td = document.createElement('td'); td.textContent = x; tr.append(td); }
    table.append(tr); console.log(`${l.ok === null ? 'info' : l.ok ? 'OK  ' : 'NON '} | ${l.nom} | attendu ${l.attendu} | obtenu ${l.obtenu}`);
  }
}
if (erreurs.length) res.ok = false;
res.fini = true; etat.textContent = res.ok ? 'Tout passe.' : `Échec${erreurs.length ? ` ; ${erreurs.length} erreurs WebGPU` : ''}.`;
window.pret = true;
