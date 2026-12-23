// Le relevé de l'amont : choisir un cadre où le bassin tient, y lire le relief et les rivières, en tirer les
// versants. Tourne dans le fil ouvrier (`ouvrier.ts`) ; sans DOM, donc aussi sous Node pour les essais.

import { toWgs84 } from '@parcelx/douar';
import type { Bassin, Entree, Grille, V2 } from '../types';
import { SOLS, occupation, relief, rivieres, textures, type Cadre } from './reseau';
import { drainer, nomSimple, partager, tracer, trajets, type Trait } from './versant';

/** Ce que `crue.ts` sait en plus du contrat : le sol de chaque bassin et ses temps de trajet, déjà rangés. */
export interface BassinDetaille extends Bassin {
  details: {
    /** Part de chaque classe de `SOLS` ; null si la carte n'a pas répondu. */
    sols: number[] | null;
    /** Sable et argile (%), moyenne du bassin ; null si SoilGrids n'a pas répondu. */
    texture: { sable: number; argile: number } | null;
    /** Part du bassin (somme 1) par classe de temps de trajet, large de `pas` heures. */
    trajets: { pas: number; parts: Float32Array };
  }[];
}

/** Cadres possibles, du plus fin au plus large, et l'ordre des rivières creusées dans chacun. */
const PALIERS = [{ pas: 25, ordre: 2 }, { pas: 50, ordre: 3 }, { pas: 100, ordre: 4 }, { pas: 200, ordre: 6 }], N = 1024;
const CLASSES = 256;

interface Essai { grille: Grille; traits: Trait[]; bassin: BassinDetaille; touche: boolean[][]; /** Ouest, est, sud, nord des bassins et de la zone (m). */ etendue: number[]; perduMax: number }

export async function releverBassin(entrees: Entree[], zone: Grille, signal?: AbortSignal, avancer?: (texte: string, part: number) => void): Promise<BassinDetaille> {
  const cote = zone.n * zone.pas, reserves = new Set<string>();
  avancer?.('Les rivières autour du lieu', 0.02);
  // Tous les ruisseaux autour de la zone : ils disent où l'eau entre vraiment, et la taille du bassin à chercher.
  const marge = 1000, pres = await rivieres({ x0: zone.x0 - marge, y0: zone.y0 - marge, n: 1, pas: cote + 2 * marge }, 1, signal).catch(() => { signal?.throwIfAborted(); return [] as Trait[]; });
  const ordreDe = (e: Entree) => {
    let ordre = 0;
    for (const t of pres) for (const p of t.points) if (Math.hypot(p[0] - e.point[0], p[1] - e.point[1]) < 60 || (nomSimple(t.nom) && nomSimple(t.nom) === nomSimple(e.nom))) { ordre = Math.max(ordre, t.ordre); break; }
    return ordre;
  };
  const ordres = entrees.map(ordreDe), max = Math.max(0, ...ordres);
  // Ordre 10 et plus : la Loire, le Rhône, la Seine. Aucun cadre ne les tient : inutile de charger 200 km pour l'apprendre.
  // Leurs bras (ordre 9 au même endroit) sont dans le même cas.
  const fleuve = ordres.map((o) => max >= 10 && o >= 9), fort = Math.max(0, ...ordres.filter((_, k) => !fleuve[k])), gros = fort ? entrees[ordres.findIndex((o, k) => o === fort && !fleuve[k])] : null;
  let palier = fort >= 9 ? 3 : fort >= 8 ? 2 : fort >= 6 ? 1 : 0;
  const taille = () => N * PALIERS[palier].pas, milieu: V2 = [zone.x0 + cote / 2, zone.y0 + cote / 2];
  // L'eau vient d'en face : le cadre se décale vers l'amont de la plus grande rivière.
  let coin = milieu.map((m, a) => m - taille() / 2 - (gros && palier ? gros.direction[a] * 0.2 * taille() : 0)) as V2;

  const essais: Essai[] = [];
  for (let tour = 0; tour < 6; tour++) {
    const e = await essayer(entrees, zone, caler(zone, PALIERS[palier].pas, coin), palier, pres, ordres, reserves, signal, (t, p) => avancer?.(t, 0.05 + 0.9 * (1 - 0.6 ** (tour + p))));
    essais.push(e);
    const bord = [0, 1, 2, 3].map((k) => e.touche.some((t, q) => t[k] && !fleuve[q])), { x0, y0 } = e.grille, avant = taille();
    if (!bord.some(Boolean)) break;
    // Un seul côté touché : glisser le cadre peut suffire, le côté libre calé au ras du bassin. Sinon, voir plus large.
    const placer = () => [0, 1].map((a) => {
      const [bas, haut] = [e.etendue[2 * a], e.etendue[2 * a + 1]], marge = 0.06 * taille();
      return bord[2 * a] === bord[2 * a + 1] ? (bas + haut - taille()) / 2 : bord[2 * a] ? haut + marge - taille() : bas - marge;
    }) as V2;
    coin = placer();
    const glisse = Math.hypot(coin[0] - x0, coin[1] - y0) > 0.08 * avant && !(bord[0] && bord[1]) && !(bord[2] && bord[3]) && palier > 0;
    if (glisse && !essais.some((q) => q !== e && q.grille.pas === e.grille.pas)) continue;
    if (++palier === PALIERS.length) { palier--; break; }
    coin = placer();
  }

  // Un grand cadre où une rivière reste coupée ne sert à rien aux autres : on les reprend de près.
  const dernier = essais[essais.length - 1];
  if (dernier.grille.pas > 50 && dernier.touche.some((t) => t.some(Boolean)) && dernier.touche.some((t) => !t.some(Boolean)))
    essais.unshift(await essayer(entrees, zone, caler(zone, 50, milieu.map((m) => m - (N * 50) / 2) as V2), 1, pres, ordres, reserves, signal, (t) => avancer?.(t, 0.94)));

  // Le plus fin des essais où tiennent toutes les entrées qui peuvent tenir : un fleuve coupé de toute façon ne
  // doit pas coûter leur précision aux ruisseaux.
  const surface = (e: Essai, k: number) => e.bassin.parEntree[k].surface, grand = entrees.map((_, k) => Math.max(...essais.map((e) => surface(e, k))));
  const entier = (e: Essai, k: number) => !e.touche[k].some(Boolean) && surface(e, k) >= 0.9 * grand[k] - 1, coupe = entrees.map((_, k) => fleuve[k] || !essais.some((e) => entier(e, k)));
  const choix = essais.find((e) => entrees.every((_, k) => coupe[k] || entier(e, k))) ?? essais[essais.length - 1];
  const b = choix.bassin;
  b.parEntree.forEach((p, k) => {
    p.tronque = coupe[k];
    if (coupe[k]) p.surface = grand[k];
  });
  await decrireSols(choix, entrees.length, reserves, signal);
  entrees.forEach((e, k) => {
    if (coupe[k]) reserves.add(`${e.nom} : le bassin versant est trop vaste pour y faire tomber la même pluie, la crue d’amont n’est pas simulée.`);
    else if (b.parEntree[k].surface < 0.01) reserves.add(`${e.nom} : aucun versant trouvé en amont, seul le débit ordinaire entre.`);
  });
  if (choix.perduMax > 1) reserves.add(`Un cours d’eau (${choix.perduMax.toFixed(0)} km²) arrive au bord sans être compté parmi les entrées.`);
  b.reserves = [...reserves];
  avancer?.('Bassin versant prêt', 1);
  return b;
}

/** Le cadre de N × N cases calé sur la zone (mêmes bords de cases), qui la contient toujours. */
function caler(zone: Grille, pas: number, coin: V2): Cadre {
  const cote = zone.n * zone.pas, max = Math.floor((N * pas - cote) / pas) - 4;
  const [x0, y0] = [zone.x0, zone.y0].map((z, a) => z - Math.min(max, Math.max(4, Math.round((z - coin[a]) / pas))) * pas);
  return { x0, y0, n: N, pas };
}

async function essayer(entrees: Entree[], zone: Grille, c: Cadre, palier: number, pres: Trait[], ordres: number[], reserves: Set<string>, signal: AbortSignal | undefined, dire: (t: string, p: number) => void): Promise<Essai> {
  dire(`Le relief sur ${Math.round((c.n * c.pas) / 1000)} km`, 0);
  const [r, traits] = await Promise.all([
    relief(c, signal),
    rivieres(c, PALIERS[palier].ordre, signal).catch(() => { signal?.throwIfAborted(); reserves.add('Le tracé des rivières (BD TOPO) n’a pas répondu : bassins versants tirés du seul relief.'); return [] as Trait[]; }),
  ]);
  dire('Les versants qui coulent vers le lieu', 0.6);
  // Les petits ruisseaux ne comptent que près de la zone : à 200 m, ils se toucheraient tous.
  const grille: Grille = { ...c, z0: 0 }, locaux = c.pas > 50 ? pres.filter((t) => t.ordre >= 3) : pres, tous = [...traits, ...locaux];
  const lit = tracer({ grille, z: r.z }, tous), d = drainer({ grille, z: r.z }, lit), p = partager(grille, zone, d, entrees, ordres, pres.length ? pres : traits), temps = trajets(grille, d, p.versant);
  let z0 = Infinity;
  for (const z of r.z) if (z < z0) z0 = z;
  grille.z0 = Math.floor(z0 === Infinity ? 0 : z0);

  const a = (c.pas * c.pas) / 1e6, listes = entrees.map(() => [] as number[]), cote = zone.n * zone.pas, etendue = [zone.x0, zone.x0 + cote, zone.y0, zone.y0 + cote];
  for (let q = 0; q < temps.length; q++) if (p.versant[q]) {
    const x = c.x0 + (q % c.n) * c.pas, y = c.y0 + Math.floor(q / c.n) * c.pas;
    listes[p.versant[q] - 1].push(temps[q]);
    if (x < etendue[0]) etendue[0] = x; if (x > etendue[1]) etendue[1] = x; if (y < etendue[2]) etendue[2] = y; if (y > etendue[3]) etendue[3] = y;
  }
  if (r.etranger?.some((v, q) => v && p.versant[q])) reserves.add('Hors de France, le relief du bassin vient de SRTM (90 m) et les rivières ne sont pas tracées.');
  const details: BassinDetaille['details'] = [], parEntree = listes.map((l) => {
    const t = Float32Array.from(l).sort(), fin = t.length ? t[t.length - 1] : 0, pas = Math.max(fin / CLASSES, 1 / 240), parts = new Float32Array(Math.max(1, Math.ceil(fin / pas + 1e-6)));
    for (const v of t) parts[Math.min(parts.length - 1, Math.floor(v / pas))] += 1 / t.length;
    details.push({ sols: null, texture: null, trajets: { pas, parts } });
    // Temps de concentration : au 98e centile, pour ne pas dépendre de quelques cases plates.
    return { surface: l.length * a, tc: t.length ? t[Math.floor(0.98 * (t.length - 1))] : 0, tronque: false };
  });
  return { grille, traits, touche: p.touche, etendue, perduMax: p.perduMax, bassin: { grille, relief: r.z, versant: p.versant, temps, cumulAmont: d.cumul, parEntree, reserves: [], details } };
}

/** L'occupation et la texture du sol de chaque bassin. Deux sources d'appoint : si l'une manque, `crue.ts` prend celle de la zone. */
async function decrireSols({ grille: g, bassin: b }: Essai, nb: number, reserves: Set<string>, signal?: AbortSignal) {
  let i0 = g.n, i1 = 0, j0 = g.n, j1 = 0;
  for (let c = 0; c < b.versant.length; c++) if (b.versant[c]) { const i = c % g.n, j = (c / g.n) | 0; i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j); }
  if (i0 > i1) return;
  const coins = [[i0, j0], [i1 + 1, j0], [i0, j1 + 1], [i1 + 1, j1 + 1]].map(([i, j]) => toWgs84(g.x0 + i * g.pas, g.y0 + j * g.pas)), PX = 512, TX = 48;
  const e = { ouest: Math.min(...coins.map((p) => p[0])) - 0.005, est: Math.max(...coins.map((p) => p[0])) + 0.005, sud: Math.min(...coins.map((p) => p[1])) - 0.005, nord: Math.max(...coins.map((p) => p[1])) + 0.005 };
  const manque = (quoi: string) => () => { signal?.throwIfAborted(); reserves.add(`${quoi} n’a pas répondu : le sol du bassin est supposé semblable à celui du lieu.`); return null; };
  const [clc, tex] = await Promise.all([occupation(g, PX, signal).catch(manque('CORINE Land Cover')), textures(e, TX, signal).catch(manque('SoilGrids'))]);
  const parts = Array.from({ length: nb }, () => new Float64Array(SOLS.length)), somme = Array.from({ length: nb }, () => [0, 0, 0]);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const k = b.versant[j * g.n + i] - 1;
    if (k < 0) continue;
    const s = clc?.[Math.floor((j * PX) / g.n) * PX + Math.floor((i * PX) / g.n)] ?? 255;
    if (s < 255) parts[k][s]++;
    if (!tex || (i | j) & 3) continue;
    const [lon, lat] = toWgs84(g.x0 + (i + 0.5) * g.pas, g.y0 + (j + 0.5) * g.pas);
    const o = Math.min(TX - 1, Math.floor(((e.nord - lat) / (e.nord - e.sud)) * TX)) * TX + Math.min(TX - 1, Math.floor(((lon - e.ouest) / (e.est - e.ouest)) * TX));
    if (tex.sable[o] > 0 && tex.argile[o] > 0) { somme[k][0] += tex.sable[o]; somme[k][1] += tex.argile[o]; somme[k][2]++; }
  }
  b.details.forEach((d, k) => {
    const n = parts[k].reduce((s, v) => s + v, 0), [sable, argile, m] = somme[k];
    d.sols = n ? [...parts[k]].map((v) => v / n) : null;
    d.texture = m ? { sable: sable / m, argile: argile / m } : null;
  });
}
