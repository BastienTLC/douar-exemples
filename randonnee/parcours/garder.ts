// Garder les parcours sur l'appareil (IndexedDB). Deux magasins : les résumés, qu'une liste lit d'un coup, et les tracés.
// Sans IndexedDB (navigation privée, iframe cloisonnée), tout reste en mémoire le temps de la page, et `garder` le dit.
import type { OutilsParcours, Parcours } from '../types';
import { cumuler } from './ligne';
import { deniveles } from './mesurer';

type Resume = Awaited<ReturnType<OutilsParcours['gardes']>>[number];
const BASE = 'randonnee-parcours', memoire = new Map<string, { r: Resume; p: Parcours }>();
let ouverte: Promise<IDBDatabase | null> | null = null;

function base(): Promise<IDBDatabase | null> {
  return (ouverte ??= new Promise((ok) => {
    let d: IDBOpenDBRequest; try { d = indexedDB.open(BASE, 1); } catch { ok(null); return; }
    d.onupgradeneeded = () => { d.result.createObjectStore('resumes', { keyPath: 'id' }); d.result.createObjectStore('traces', { keyPath: 'id' }); };
    d.onsuccess = () => { const b = d.result, oublier = () => { ouverte = null; }; b.onversionchange = () => { b.close(); oublier(); }; b.onclose = oublier; ok(b); };
    d.onerror = (e) => { e.preventDefault?.(); ok(null); }; d.onblocked = () => ok(null);
  }));
}
/** Une transaction ; ne tient sa promesse qu'une fois l'écriture faite. */
async function passer<T>(mode: IDBTransactionMode, f: (t: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
  const b = await base(); if (!b) throw new Error('stockage absent');
  return new Promise((ok, non) => { const t = b.transaction(['resumes', 'traces'], mode), r = f(t); t.oncomplete = () => ok(r ? r.result : undefined); t.onabort = t.onerror = () => non(t.error ?? new Error('stockage refusé')); });
}

export async function garder(p: Parcours): Promise<void> {
  const cum = cumuler(p.ligne), n = cum.length; if (n < 2) throw new Error('Rien à garder : ce parcours est vide.');
  const r: Resume = { id: p.id, nom: p.nom, longueur: cum[n - 1], monte: deniveles(p.ligne, cum).monte[n - 1], creeLe: p.creeLe, origine: p.origine };
  try { await passer('readwrite', (t) => { t.objectStore('traces').put(p); t.objectStore('resumes').put(r); }); memoire.delete(p.id); }
  catch (e) {
    memoire.set(p.id, { r, p: structuredClone(p) });
    throw new Error((e as Error)?.name === 'QuotaExceededError' ? 'Plus de place sur l’appareil : ce parcours sera perdu en fermant la page. Exportez-le en GPX.' : 'Ce navigateur ne laisse rien enregistrer (navigation privée ?) : ce parcours sera perdu en fermant la page. Exportez-le en GPX.');
  }
  // Demander au navigateur de ne pas faire le ménage tout seul ; sans réponse, tant pis.
  void globalThis.navigator?.storage?.persist?.().catch(() => false);
}
export async function gardes(): Promise<Resume[]> {
  const r = await passer<Resume[]>('readonly', (t) => t.objectStore('resumes').getAll() as IDBRequest<Resume[]>).catch(() => []);
  return [...(r ?? []).filter((x) => !memoire.has(x.id)), ...[...memoire.values()].map((m) => m.r)].sort((a, b) => b.creeLe - a.creeLe);
}
export async function ouvrir(id: string): Promise<Parcours | null> {
  const m = memoire.get(id); if (m) return structuredClone(m.p);
  const p = await passer<Parcours>('readonly', (t) => t.objectStore('traces').get(id) as IDBRequest<Parcours>).catch(() => undefined);
  return p?.ligne instanceof Float64Array && p.ligne.length >= 6 ? p : null;
}
export async function oublier(id: string): Promise<void> { memoire.delete(id); await passer('readwrite', (t) => { t.objectStore('traces').delete(id); t.objectStore('resumes').delete(id); }).catch(() => {}); }
