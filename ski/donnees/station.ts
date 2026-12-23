// Lire une station figée par outils/stations.mjs : entiers en différences → lignes en Lambert 93, dans le bon sens.
import { toL93 } from '@parcelx/douar';
import { COULEURS, REMONTEES, type Aire, type Couleur, type Fiche, type Piste, type Remontee, type Station, type TypeRemontee, type Usage } from '../types';

const MARGE = 1200;
// En page publiée, le dossier `stations/` est copié tel quel à côté de la page (vite.config.ts).
const BASE = new URL('./stations/', document.baseURI).href;
interface Brut { id: string; n?: string; r?: string; d?: number; u?: number; s?: number; g?: string; e?: number; c?: number; t?: number; o?: number; m?: number; p: number[] }
interface Fichier extends Fiche { emprise: [number, number, number, number]; site?: string; foret: { x0: number; y0: number; l: number; h: number; pas: number }; pistes: Brut[]; aires: (Omit<Brut, 'p'> & { p: number[][] })[]; remontees: Brut[] }

let liste: Promise<Fiche[]> | null = null;
export const lireIndex = () => (liste ??= fetch(BASE + 'index.json').then((r) => { if (!r.ok) throw new Error('liste des stations'); return r.json() as Promise<Fiche[]>; }).catch((e) => { liste = null; throw e; }));

const plat = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** Les stations dont le nom, puis un village ou un domaine, répondent au texte ; les plus grandes d'abord. */
export function chercher(index: Fiche[], texte: string, n = 8): { fiche: Fiche; par: string }[] {
  const q = plat(texte); if (!q) return index.slice(0, n).map((fiche) => ({ fiche, par: '' }));
  const note = (s: string) => { const p = plat(s); return p === q ? 5 : p.startsWith(q) ? 4 : p.split(' ').some((m) => m.startsWith(q)) ? 3 : p.includes(q) ? 2 : 0; };
  return index.map((fiche) => { let v = note(fiche.nom) * 1.5, par = ''; for (const a of fiche.aussi) { const w = note(a); if (w > v) { v = w; par = a; } } return { fiche, par, v: v && v + Math.min(0.9, (fiche.km + fiche.fond / 4) / 600) }; })
    .filter((r) => r.v > 0).sort((a, b) => b.v - a.v).slice(0, n);
}

/** Entiers → x, y, z en Lambert 93. */
function decoder(p: number[], avecZ: boolean): Float64Array {
  const k = avecZ ? 3 : 2, n = p.length / k, o = new Float64Array(p.length); let a = 0, b = 0, c = 0;
  for (let i = 0; i < n; i++) { a += p[k * i]; b += p[k * i + 1]; const [x, y] = toL93(a / 1e6, b / 1e6); o[k * i] = x; o[k * i + 1] = y; if (avecZ) { c += p[k * i + 2]; o[k * i + 2] = c / 10; } }
  return o;
}
function renverser(L: Float64Array) { const o = new Float64Array(L.length), n = L.length / 3; for (let i = 0; i < n; i++) o.set(L.subarray(3 * i, 3 * i + 3), 3 * (n - 1 - i)); return o; }
function mesurer(L: Float64Array) {
  const n = L.length / 3, cum = new Float64Array(n); let haut = L[2], bas = L[2];
  for (let i = 1; i < n; i++) { cum[i] = cum[i - 1] + Math.hypot(L[3 * i] - L[3 * i - 3], L[3 * i + 1] - L[3 * i - 2]); haut = Math.max(haut, L[3 * i + 2]); bas = Math.min(bas, L[3 * i + 2]); }
  return { cum, longueur: cum[n - 1], haut, bas };
}
/** La pente la plus forte sur 60 m d'affilée : un seul point faux ne la fait pas. */
function penteMax(L: Float64Array, cum: Float64Array) {
  let m = 0, a = 0; const n = cum.length;
  for (let b = 1; b < n; b++) { while (a < b - 1 && cum[b] - cum[a + 1] >= 60) a++; const d = cum[b] - cum[a]; if (d >= 40) m = Math.max(m, Math.abs(L[3 * a + 2] - L[3 * b + 2]) / d); }
  return (Math.atan(m) * 180) / Math.PI;
}
const maj = (s: string) => s[0].toUpperCase() + s.slice(1);

export async function lireStation(slug: string, signal?: AbortSignal): Promise<Station> {
  const [f, image] = await Promise.all([
    fetch(`${BASE}${slug}.json`, { signal }).then((r) => { if (!r.ok) throw new Error(`station ${slug}`); return r.json() as Promise<Fichier>; }),
    fetch(`${BASE}${slug}.png`, { signal }).then((r) => r.blob()).then((b) => createImageBitmap(b, { colorSpaceConversion: 'none' })),
  ]);
  const pistes = f.pistes.map((b, i): Piste => {
    let ligne = decoder(b.p, true); const usage = (b.u ?? 0) as Usage, couleur = (b.d ?? -1) as Couleur;
    if ((usage === 0 || usage === 6) && ligne[2] < ligne[ligne.length - 1]) ligne = renverser(ligne);
    const m = mesurer(ligne), quoi = ['Piste', 'Piste de fond', 'Itinéraire de ski de rando', 'Sentier raquettes', 'Piste de luge', 'Liaison', 'Snowpark', 'Jardin d’enfants'][usage];
    return { sorte: 'piste', i, id: b.id, nom: b.n ?? b.r ?? (usage < 2 && couleur >= 0 && couleur < 4 ? `${quoi} ${COULEURS[couleur as 0 | 1 | 2 | 3]}` : quoi), nomme: !!(b.n ?? b.r), ligne, ...m, couleur, usage, ref: b.r ?? '', sensUnique: !!b.s, damee: !!b.g && b.g !== 'backcountry' && b.g !== 'mogul', eclairee: !!b.e, canons: !!b.c, pente: (Math.atan((m.haut - m.bas) / Math.max(1, m.longueur)) * 180) / Math.PI, penteMax: penteMax(ligne, m.cum) };
  });
  const remontees = f.remontees.map((b, i): Remontee => {
    let ligne = decoder(b.p, true); if (ligne[2] > ligne[ligne.length - 1]) ligne = renverser(ligne);
    const type = (b.t ?? 5) as TypeRemontee;
    return { sorte: 'remontee', i, id: b.id, nom: b.n ?? maj(REMONTEES[type]), nomme: !!b.n, ligne, ...mesurer(ligne), type, debit: b.c ?? 0, places: b.o ?? 0, duree: b.m ? (b.m > 60 ? b.m / 60 : b.m) : 0 };
  });
  const aires = f.aires.map((a): Aire => ({ couleur: (a.d ?? -1) as Couleur, usage: (a.u ?? 0) as Usage, nom: a.n ?? '', anneaux: a.p.map((p) => decoder(p, false)) }));
  // La forêt est déjà cadrée sur tout le domaine, avec sa marge : c'est le carré local.
  const g = f.foret;
  return { ...f, site: f.site ?? '', x0: g.x0, y0: g.y0, largeur: g.l * g.pas, hauteur: g.h * g.pas, foret: { ...g, image }, pistes, aires, remontees };
}
export { MARGE };
/** Le point à `s` mètres du départ. */
export function pointA(t: { ligne: Float64Array; cum: Float64Array }, s: number): [number, number, number] {
  const { ligne: L, cum } = t; let a = 0, b = cum.length - 1; if (s <= 0) return [L[0], L[1], L[2]];
  if (s >= cum[b]) return [L[3 * b], L[3 * b + 1], L[3 * b + 2]];
  while (b - a > 1) { const m = (a + b) >> 1; if (cum[m] <= s) a = m; else b = m; }
  const k = (s - cum[a]) / (cum[b] - cum[a] || 1), f = (o: number) => L[3 * a + o] + (L[3 * b + o] - L[3 * a + o]) * k;
  return [f(0), f(1), f(2)];
}
