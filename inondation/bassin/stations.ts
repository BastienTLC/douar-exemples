// Les stations de mesure des rivières (Hub'Eau, API hydrométrie du SCHAPI et de l'OFB) : le débit de maintenant, le débit
// moyen, et ce que les pointes passées disent des crues.
//   - pointes et moyennes MENSUELLES (`QIXM`, `QmM`) : 7 ko pour cinquante ans, contre 1 Mo et plusieurs secondes au pas
//     journalier, pour les mêmes maximums annuels ;
//   - on interroge le SITE, pas la station : les stations s'y succèdent (à Vaison, celle d'avant 1992 garde la crue du
//     22 septembre, 1 000 m³/s, que la suivante ignore), et des années entières ne sont rangées qu'au site.
// Une histoire courte sous-estime les extrêmes : `annees` et `record` servent à le dire.

import { toL93, toWgs84 } from '@parcelx/douar';
import type { Bassin, Entree, Grille, Lieu, Station, V2 } from '../types';
import { nomSimple } from './versant';
import { recevoir } from './reseau';

const API = 'https://hubeau.eaufrance.fr/api/v2/hydrometrie';
/** Rayon de recherche autour de la zone (m), et nombre de sites retenus. */
const RAYON = 15_000, MAX = 4;
/** Temps laissé à Hub'Eau en tout (ms) : passé ce délai, on rend ce qui est arrivé. */
const PATIENCE = 20_000;
/** Surfaces trop différentes : la station ne dit plus rien de l'entrée. */
const RAPPORT_MAX = 2.5;
/**
 * Une année compte s'il ne lui manque pas plus d'un mois ; il en faut 10 pour une loi. Exiger les douze écarterait les
 * années où la crue a emporté la station (Sommières, 2002), et donc les plus fortes.
 */
const MOIS_MIN = 11, ANNEES_MIN = 10;

/** Hub'Eau répond en moins de 3 s ou, chargé, coupe au bout de 10 : mieux vaut redemander à 6. */
async function lire<T>(chemin: string, q: Record<string, string>, signal?: AbortSignal): Promise<T[]> {
  return (await (await recevoir(`${API}/${chemin}?${new URLSearchParams(q)}`, signal, 6_000)).json() as { data: T[] }).data;
}

interface Fiche { code_station: string; code_site: string; libelle_station: string; libelle_cours_eau: string | null; longitude_station: number; latitude_station: number; en_service: boolean }
interface Site { code_site: string; surface_bv: number | null }
interface Mesure { date_obs_elab: string; resultat_obs_elab: number | null }

// ---------------------------------------------------------------- la loi des crues

/** Gumbel par les L-moments (Hosking et Wallis, 1997) : moins sensible à une valeur extrême que la moyenne et l'écart type. */
export function gumbel(maximums: number[]): Station['crues'] {
  const n = maximums.length;
  if (n < ANNEES_MIN) return null;
  const x = [...maximums].sort((a, b) => a - b), m = x.reduce((s, v) => s + v, 0) / n, b1 = x.reduce((s, v, i) => s + v * i, 0) / (n * (n - 1));
  const echelle = (2 * b1 - m) / Math.LN2, mode = m - 0.5772157 * echelle, q = (t: number) => mode - echelle * Math.log(-Math.log(1 - 1 / t));
  return echelle > 0 ? { 2: q(2), 5: q(5), 10: q(10), 20: q(20), 50: q(50), 100: q(100) } : null;
}

/** Le plus fort de chaque année hydrologique (1er septembre), années presque complètes seulement (m³/s). */
export function maximumsAnnuels(mois: Map<string, number>): number[] {
  const annees = new Map<number, number[]>();
  for (const [d, q] of mois) { const an = +d.slice(0, 4) + (+d.slice(5, 7) >= 9 ? 1 : 0); (annees.get(an) ?? annees.set(an, []).get(an)!).push(q); }
  return [...annees.values()].filter((a) => a.length >= MOIS_MIN).map((a) => Math.max(...a));
}

/** Moyenne des douze mois de l'année, chacun moyenné d'abord : un hiver manquant ne fausse rien. */
function moduleDe(mois: Map<string, number>): number | null {
  const m = Array.from({ length: 12 }, () => [0, 0]);
  for (const [d, q] of mois) { const k = m[+d.slice(5, 7) - 1]; k[0] += q; k[1]++; }
  return m.every((k) => k[1]) ? m.reduce((s, k) => s + k[0] / k[1], 0) / 12 : null;
}

// ---------------------------------------------------------------- à quelle entrée elle ressemble

/** Surface drainée au point de la station, lue sur la grille du bassin : le plus gros lit à moins de 150 m ou d'une case. */
function surfaceAu(b: Bassin, p: V2): { surface: number; entree: number } | null {
  const g = b.grille, i0 = Math.floor((p[0] - g.x0) / g.pas), j0 = Math.floor((p[1] - g.y0) / g.pas), R = Math.max(1, Math.round(150 / g.pas));
  let s = 0, e = -1;
  for (let j = Math.max(0, j0 - R); j <= Math.min(g.n - 1, j0 + R); j++) for (let i = Math.max(0, i0 - R); i <= Math.min(g.n - 1, i0 + R); i++) {
    const c = j * g.n + i;
    if (b.cumulAmont[c] > s) { s = b.cumulAmont[c]; e = b.versant[c] - 1; }
  }
  return s ? { surface: s, entree: e } : null;
}

/** « L'Ouvèze à Vaison-la-Romaine » : le cours d'eau du libellé, quand l'API ne le nomme pas. */
const coursDe = (f: Fiche) => nomSimple(f.libelle_cours_eau ?? f.libelle_station.split(/ (?:à|au|aux|en) /)[0].replace(/\[.*?\]/g, ''));

interface Candidate { f: Fiche; point: V2; distance: number; entree: number; facteur: number; interet: number }
function associer(f: Fiche, surfaceSite: number | null, entrees: Entree[], zone: Grille, b: Bassin | null): Candidate {
  const point = toL93(f.longitude_station, f.latitude_station) as V2, cote = zone.n * zone.pas, d = [0, 1].map((a) => Math.max(0, (a ? zone.y0 : zone.x0) - point[a], point[a] - (a ? zone.y0 : zone.x0) - cote)), distance = Math.hypot(d[0], d[1]);
  const nom = coursDe(f), au = b && surfaceAu(b, point), s = surfaceSite || au?.surface || 0;
  let entree = -1, facteur = 1, ecart = Math.log(RAPPORT_MAX);
  entrees.forEach((e, k) => {
    const meme = nom !== '' && nomSimple(e.nom) === nom, A = b?.parEntree[k]?.surface ?? 0;
    // Sans surface connue, seuls le nom et la proximité parlent : on ne corrige rien.
    if (!s || !A || b?.parEntree[k].tronque) { if (meme && entree < 0 && distance < 10_000) entree = k; return; }
    // Même cours d'eau par le nom, ou parce que la grille dit que la station est en amont de cette entrée.
    if (!meme && au?.entree !== k) return;
    const r = Math.abs(Math.log(A / s));
    // Les pointes de crue croissent moins vite que la surface (S^0,8, Crupedix), le débit moyen comme elle : on prend 0,9 pour les deux.
    if (r < ecart) { ecart = r; entree = k; facteur = (A / s) ** 0.9; }
  });
  return { f, point, distance, entree, facteur, interet: (entree < 0 ? 40 : 10 * ecart) + distance / 2000 + (f.en_service ? 0 : 8) };
}

// ----------------------------------------------------------------

/** Une grandeur du site, en m³/s, par mois ou par jour ; quand deux stations se recouvrent, la plus forte. */
async function histoire(site: string, grandeur: 'QIXM' | 'QmM' | 'QIXnJ', signal?: AbortSignal, periode: Record<string, string> = {}): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  for (const { date_obs_elab: d, resultat_obs_elab: q } of await lire<Mesure>('obs_elab', { code_entite: site, grandeur_hydro_elab: grandeur, size: '20000', fields: 'date_obs_elab,resultat_obs_elab', ...periode }, signal))
    if (q !== null && q >= 0) m.set(d.slice(0, 10), Math.max(m.get(d.slice(0, 10)) ?? 0, q / 1000));
  return m;
}
const plusFort = (m: Map<string, number>) => [...m].reduce<Station['record']>((r, [date, debit]) => (debit > (r?.debit ?? 0) ? { debit, date } : r), null);

async function detailler({ f, point, distance, entree, facteur }: Candidate, signal: AbortSignal | undefined, borne: AbortSignal): Promise<Station> {
  const muet = () => { signal?.throwIfAborted(); return new Map<string, number>(); };
  const direct = f.en_service ? lire<{ date_obs: string; resultat_obs: number | null }>('observations_tr', { code_entite: f.code_station, grandeur_hydro: 'Q', size: '1', fields: 'date_obs,resultat_obs' }, borne).catch(() => { signal?.throwIfAborted(); return []; }) : Promise.resolve([]);
  const [pointes, moyens, [dernier]] = await Promise.all([histoire(f.code_site, 'QIXM', borne).catch(muet), histoire(f.code_site, 'QmM', borne).catch(muet), direct]), maximums = maximumsAnnuels(pointes);
  let record = plusFort(pointes);
  if (record) {
    // Le mois est connu ; le jour se demande à part (sans réponse, la date reste le 1er du mois).
    const debut = `${record.date.slice(0, 7)}-01`, fin = `${record.date.slice(0, 7)}-${new Date(Date.UTC(+debut.slice(0, 4), +debut.slice(5, 7), 0)).getUTCDate()}`;
    const jour = plusFort(await histoire(f.code_site, 'QIXnJ', borne, { date_debut_obs_elab: debut, date_fin_obs_elab: fin }).catch(muet));
    if (jour && jour.debit > 0.9 * record.debit) record = jour;
  }
  return {
    code: f.code_station, nom: f.libelle_station, point, distance: Math.round(distance), entree, facteur,
    actuel: dernier?.resultat_obs != null && dernier.resultat_obs >= 0 ? { debit: dernier.resultat_obs / 1000, date: dernier.date_obs } : null,
    module: moduleDe(moyens), crues: gumbel(maximums), annees: maximums.length, record,
  };
}

/** Les stations utiles, la plus représentative d'abord. Une API muette rend une liste vide : tout le reste marche sans elle. */
export async function chargerStations(lieu: Pick<Lieu, 'entrees'>, zone: Grille, bassin: Bassin | null, signal?: AbortSignal): Promise<Station[]> {
  const cote = zone.n * zone.pas, a = toWgs84(zone.x0 - RAYON, zone.y0 - RAYON), b = toWgs84(zone.x0 + cote + RAYON, zone.y0 + cote + RAYON), bbox = [a[0], a[1], b[0], b[1]].map((v) => v.toFixed(4)).join();
  const borne = AbortSignal.any([AbortSignal.timeout(PATIENCE), ...(signal ? [signal] : [])]);
  try {
    const [fiches, sites] = await Promise.all([
      lire<Fiche>('referentiel/stations', { bbox, size: '500', fields: 'code_station,code_site,libelle_station,libelle_cours_eau,longitude_station,latitude_station,en_service' }, borne),
      lire<Site>('referentiel/sites', { bbox, size: '500', fields: 'code_site,surface_bv' }, AbortSignal.any([borne, AbortSignal.timeout(7_000)])).catch(() => { signal?.throwIfAborted(); return [] as Site[]; }),
    ]);
    const surfaces = new Map(sites.map((s) => [s.code_site, s.surface_bv]));
    const triees = fiches.filter((f) => Number.isFinite(f.longitude_station)).map((f) => associer(f, surfaces.get(f.code_site) ?? null, lieu.entrees, zone, bassin)).sort((p, q) => p.interet - q.interet);
    // Une station par site, celle qui tourne encore d'abord ; les muettes laissent la place aux suivantes.
    const parSite = [...new Map([...triees].reverse().map((c) => [c.f.code_site, c])).values()].reverse(), pleines: { s: Station; interet: number }[] = [];
    for (let i = 0; i < Math.min(parSite.length, 3 * MAX) && !borne.aborted && pleines.length < MAX; i += MAX)
      for (const [k, s] of (await Promise.all(parSite.slice(i, i + MAX).map((c) => detailler(c, signal, borne)))).entries()) if (s.actuel || s.module || s.record) pleines.push({ s, interet: parSite[i + k].interet - Math.min(40, s.annees) / 10 });
    return pleines.sort((p, q) => p.interet - q.interet).slice(0, MAX).map((p) => p.s);   // à ressemblance égale, l'histoire la plus longue
  } catch (e) { signal?.throwIfAborted(); console.warn('Hub’Eau :', e); return []; }
}
