// Le hors-ligne, côté page : installer sw.js, et préparer un parcours avant de partir.
//
// Préparer = ranger le relief autour de la trace (tuiles.ts), les noms, et ce qu'on a déjà vu d'autre sur le chemin, dans
// une armoire que rien ne vide. Chaque tuile jamais demandée par personne coûte à l'IGN : on calcule l'emprise AVANT, on
// refuse au-delà d'une limite, on ne redemande rien de ce qui est déjà rangé, trois requêtes à la fois, en fond.

import type { Parcours } from '../types';
import { adresses, carres, couloir, LIMITE, POIDS, cote, type Tuile } from './tuiles';
import { cumuler } from './ligne';

const GARDEES = 'randonnee-gardees-1', VUES = 'randonnee-vues-1', PREPARES = 'randonnee-prepares-1', DONNEES = 'randonnee-donnees-1', EN_VOL = 3;
export type Couche = 'names' | 'water' | 'buildings' | 'roads';
/** Les révisions que le SDK 0.9.4 met dans ses adresses (vérifiées par ateliers/terrain.mjs). */
export const REVISION: Record<Couche, string> = { names: '', water: '?r=3', buildings: '?r=2', roads: '?r=7' };
export interface Prepare { id: string; nom: string; octets: number; le: number }
interface Fiche extends Prepare { tuiles: number; adresses: string[] }
export interface Devis { possible: boolean; raison: string; tuiles: number; requetes: number; /** à télécharger, au plus */ octets: number; longueur: number; /** Faux : trace trop longue, le traceur ne suivra pas les chemins sans réseau. */ chemins: boolean }

let sw: ServiceWorker | null = null;
/** Prêt quand sw.js tient la page ; au plus `patience` ms, et jamais en échec : sans lui, tout marche avec le réseau.
 *  À appeler avant d'ouvrir la carte. Éteint pendant le développement, sauf `?horsligne` : une copie de module périmée
 *  ferait chercher un bug qui n'existe pas. */
export async function installer(patience = 1500): Promise<boolean> {
  if (!('serviceWorker' in navigator) || !isSecureContext || (import.meta.env.DEV && !new URLSearchParams(location.search).has('horsligne'))) return false;
  const S = navigator.serviceWorker; S.addEventListener('controllerchange', () => { sw = S.controller; });
  const inscrit = S.register(new URL('./sw.js', document.baseURI), { updateViaCache: 'none' }); inscrit.catch(() => {}); if ((sw = S.controller)) return true;
  const tenu = new Promise<boolean>((ok) => S.addEventListener('controllerchange', () => ok(true), { once: true })), pret = inscrit.then(() => tenu).catch(() => false);
  const ok = await Promise.race([pret, new Promise<boolean>((r) => setTimeout(r, patience, false))]); sw = S.controller; return ok;
}
/** Garder de quoi rouvrir la page sans réseau. À appeler quand tout est affiché ; `preparer` le fait aussi. */
export async function garderPage(): Promise<boolean> {
  if (!sw) return false;
  const ici = new URL(document.baseURI).origin, vus = performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(ici)), canal = new MessageChannel();
  const fini = new Promise<boolean>((ok) => { canal.port1.onmessage = () => ok(true); setTimeout(ok, 30000, false); });
  sw.postMessage({ quoi: 'garder', adresses: [{ url: location.href, page: true }, ...[...new Set(vus)].map((url) => ({ url, page: false }))] }, [canal.port2]);
  // Sans cela, un téléphone plein efface les cartes en premier. Firefox, lui, poserait une question : tant pis.
  if (!navigator.userAgent.includes('Firefox')) void navigator.storage?.persist?.().catch(() => false);
  return fini;
}

const nombre = (n: number) => Math.round(n).toLocaleString('fr-FR');
/** Ce que coûterait la préparation, sans une requête. */
export function devis(ligne: Float64Array, couches: Couche[] = ['names']): Devis {
  const c = cumuler(ligne), longueur = c[c.length - 1] ?? 0, vide = { possible: false, tuiles: 0, requetes: 0, octets: 0, longueur, chemins: false };
  if (c.length < 2) return { ...vide, raison: 'Ce parcours est vide.' };
  const conseil = 'Coupez-le en étapes et préparez-les une à une : chaque carte neuve est calculée à partir des données publiques de l’IGN, qu’il faut ménager.';
  if (longueur > LIMITE.longueur) return { ...vide, raison: `Ce parcours fait ${nombre(longueur / 1000)} km ; on prépare ${LIMITE.longueur / 1000} km au plus en une fois. ${conseil}` };
  const M = couloir(ligne), petites = petitesTuiles(ligne, couches).length, voies = chemins(ligne).length, base = adresses(M).length + petites, avec = voies <= LIMITE.chemins && base + voies <= LIMITE.requetes;
  const requetes = base + (avec ? voies : 0), tuiles = M.length * POIDS.tuiles + requetes - adresses(M).length, octets = M.length * POIDS.recu + (requetes - adresses(M).length) * 1500;
  return requetes > LIMITE.requetes ? { ...vide, tuiles, requetes, octets, raison: `Il faudrait ${nombre(requetes)} téléchargements (${nombre(octets / 1e6)} Mo). ${conseil}` } : { possible: true, raison: '', tuiles, requetes, octets, longueur, chemins: avec };
}
/** Les chemins tels que le traceur (parcours/) les demande : `fit=0`, géométrie non calée. Rien à voir avec les routes de la carte. */
const chemins = (ligne: Float64Array) => carres(ligne, 0).map((c) => `roads/12/${c.x}/${c.y}?fit=0`);
/** Noms : France, région, vallée, puis 500 m par 500 m ; les autres couches à 500 m seulement, comme la carte. */
function petitesTuiles(ligne: Float64Array, couches: Couche[]): string[] {
  const C = carres(ligne), O: string[] = [];
  for (const q of couches) {
    if (q === 'names') for (const [l, marge] of [[1, 0], [4, 0], [8, 3000]]) { const T = new Set<string>(), k = 12 - l, f = 2 ** k, r = marge ? Math.ceil(marge / cote(l)) : 0; for (const c of C) for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) { const x = Math.floor(c.x / f) + a, y = Math.floor(c.y / f) + b, d = Math.hypot(Math.max(x * f - c.x, 0, c.x - (x + 1) * f + 1), Math.max(y * f - c.y, 0, c.y - (y + 1) * f + 1)) * 500; if (d <= marge) T.add(`names/${l}/${x}/${y}`); } O.push(...T); }
    for (const c of C) O.push(`${q}/12/${c.x}/${c.y}${REVISION[q]}`);
  }
  return O;
}

const possible = () => typeof caches !== 'undefined';
async function fiches(): Promise<Fiche[]> {
  if (!possible()) return []; const c = await caches.open(PREPARES), O: Fiche[] = [];
  for (const k of await c.keys()) { const r = await c.match(k); if (r) O.push(await r.json() as Fiche); }
  return O.sort((a, b) => b.le - a.le);
}
const cleFiche = (id: string) => new URL(`./prepares/${encodeURIComponent(id)}.json`, document.baseURI).href;
export async function prepares(): Promise<Prepare[]> { return (await fiches()).map(({ id, nom, octets, le }) => ({ id, nom, octets, le })); }
/** Retire un parcours préparé ; ce qu'il partage avec un autre reste. */
export async function oublier(id: string): Promise<void> {
  const F = await fiches(), f = F.find((q) => q.id === id); if (!f) return;
  const autres = new Set(F.filter((q) => q !== f).flatMap((q) => q.adresses)), c = await caches.open(GARDEES);
  await Promise.all(f.adresses.filter((a) => !autres.has(a)).map((a) => c.delete(a))); await (await caches.open(PREPARES)).delete(cleFiche(id));
}

export interface Reglages { api: string; cle: string; couches: Couche[]; /** Adresses de données de la zone (refuges, sources…), chargées par la page. */ donnees: string[] }
export async function preparer(p: Parcours, r: Reglages, avance: (part: number, octets: number) => void, signal?: AbortSignal): Promise<{ tuiles: number; octets: number }> {
  if (!possible()) throw new Error('Ce navigateur ne sait pas garder une carte (navigation privée ?).');
  const d = devis(p.ligne, r.couches); if (!d.possible) throw new Error(d.raison);
  const place = await navigator.storage?.estimate?.().catch(() => null);
  if (place?.quota && place.quota - (place.usage ?? 0) < d.octets * 2.5) throw new Error('Le téléphone n’a plus assez de place pour garder cette carte.');
  const M = couloir(p.ligne), racine = `${r.api.replace(/\/$/, '')}/api/v1/`, G = await caches.open(GARDEES), V = await caches.open(VUES);
  const file: { a: string; url: string; tuiles: number }[] = [];
  const tuile = (q: string, tuiles: number) => file.push({ a: racine + q, url: `${racine}${q}${q.includes('?') ? '&' : '?'}key=${encodeURIComponent(r.cle)}&priority=background`, tuiles });
  // Du plus grossier au plus fin : arrêtée en route, la préparation sert déjà.
  for (const q of adresses(M)) tuile(q, q.includes('depth=2') ? 16 : q.includes('depth=1') ? 4 : 1);
  for (const q of [...petitesTuiles(p.ligne, r.couches), ...(d.chemins ? chemins(p.ligne) : [])]) tuile(q, 1);
  for (const url of new Set(r.donnees)) file.push({ a: url, url, tuiles: 0 });
  const gardes: string[] = []; let octets = 0, tuiles = 0, faits = 0, rate = 0, refus = 0, i = 0;
  const fiche = async () => { const f: Fiche = { id: p.id, nom: p.nom, octets, le: Date.now(), tuiles, adresses: [...new Set([...gardes, ...anciennes])] }; await (await caches.open(PREPARES)).put(cleFiche(p.id), new Response(JSON.stringify(f), { headers: { 'content-type': 'application/json' } })); };
  // Préparé une première fois, puis repris : ce qui était gardé reste compté à ce parcours.
  const anciennes = (await fiches()).find((f) => f.id === p.id)?.adresses ?? [];
  const poser = async (a: string, corps: ArrayBuffer, type: string | null) => { await G.put(a, new Response(corps, { headers: { 'x-lu': String(Date.now()), 'x-vu': String(Date.now()), ...(type ? { 'content-type': type } : {}) } })); };
  const un = async (q: (typeof file)[number]) => {
    const deja = await G.match(q.a), vue = deja ?? (await V.match(q.a)) ?? (q.tuiles ? undefined : await (await caches.open(DONNEES)).match(q.a));
    let corps: ArrayBuffer, type: string | null;
    if (vue) { corps = await vue.arrayBuffer(); type = vue.headers.get('content-type'); }
    else {
      const rep = await demander(q.url, signal); if (!rep) { rate++; return; }
      if (rep.status === 404) return; // Hors de France, ou rien ici : la carte aussi recevra 404.
      if (!rep.ok) { rate++; if ([401, 402, 403].includes(rep.status)) refus = rep.status; return; }
      corps = await rep.arrayBuffer(); type = rep.headers.get('content-type');
    }
    if (!deja) await poser(q.a, corps, type);
    gardes.push(q.a); octets += corps.byteLength; tuiles += q.tuiles;
  };
  const ouvrier = async () => {
    while (i < file.length && !signal?.aborted && !refus && !(rate > 12 && rate > faits / 4)) { const q = file[i++]; try { await un(q); } catch (e) { if (signal?.aborted) return; if ((e as Error).name === 'QuotaExceededError') throw new Error('Le téléphone est plein : la carte n’est gardée qu’en partie.'); rate++; } faits++; avance(faits / file.length, octets); }
  };
  try { await Promise.all(Array.from({ length: EN_VOL }, ouvrier)); } finally { if (gardes.length) await fiche(); }
  if (signal?.aborted) throw signal.reason ?? new DOMException('Annulé', 'AbortError');
  if (refus) throw new Error('Le service de cartes refuse la clé de cette page.');
  if (rate > 12 && rate > faits / 4) throw new Error('Le réseau est trop faible : la carte n’est gardée qu’en partie. Reprenez plus tard, ce qui est déjà là ne sera pas redemandé.');
  // Les autres couches déjà vues le long du chemin (eau, bâtiments…) : gardées aussi, sans rien demander.
  for (const c of carres(p.ligne)) for (const q of ['water', 'buildings', 'roads'] as Couche[]) { const a = `${racine}${q}/12/${c.x}/${c.y}${REVISION[q]}`; if (gardes.includes(a)) continue; const v = await V.match(a); if (v) { const b = await v.arrayBuffer(); await poser(a, b, v.headers.get('content-type')); gardes.push(a); octets += b.byteLength; tuiles++; } }
  await fiche(); await garderPage(); return { tuiles, octets };
}
/** Une requête, reprise deux fois si le serveur est occupé ; null si rien n'arrive. */
async function demander(url: string, signal?: AbortSignal): Promise<Response | null> {
  for (let k = 0; k < 3; k++) {
    try { const r = await fetch(url, { signal }); if (r.status !== 429 && r.status < 500) return r; } catch { if (signal?.aborted) throw signal.reason; }
    if (k < 2) await new Promise((ok) => setTimeout(ok, 1500 * 2 ** k));
  }
  return null;
}
export type { Tuile };
