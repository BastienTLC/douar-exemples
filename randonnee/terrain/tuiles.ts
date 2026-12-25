// Quelles tuiles de relief préparer pour marcher sans réseau. Calcul seul : aucune requête, tout se teste dans Node.
//
// La carte ne descend dans la pyramide qu'en tenant chaque niveau : du 4 (128 km) au 16 (31 m). Elle demande ses tuiles
// par groupes, les 4 enfants ou les 16 petits-enfants d'une même mère : `/terrain/{l}/{x}/{y}/children?depth=1|2`. Une
// mère tous les deux niveaux, ses deux groupes, et tout y est : 20 tuiles en 2 requêtes. Mesuré sur la carte d'un
// téléphone : à 5 km elle s'arrête au niveau 13, à 1,5 km au 14 (une altitude tous les 2 m).

import { cumuler, pointA } from './ligne';

const X0 = 0, Y0 = 6e6, COTE = 2048e3, FRANCE = [4e4, 603e4, 125e4, 712e4];
export const cote = (l: number) => COTE / 2 ** l;
export interface Tuile { l: number; x: number; y: number }
/** Distance à la trace (m) sous laquelle une mère de ce niveau est prise : l'horizon grossier, le voisinage fin. */
const COULOIR: [niveau: number, distance: number][] = [[4, 15000], [6, 15000], [8, 6000], [10, 1200], [12, 150]];

/** Ce que coûte une mère, mesuré au Vignemale : octets reçus (zstd), octets rangés. */
export const POIDS = { recu: 87_000, range: 170_000, tuiles: 20 };
/** Au-delà, on refuse : deux ou trois grosses journées de marche. */
export const LIMITE = { longueur: 80_000, requetes: 900, /** au-delà, les chemins du traceur restent dehors */ chemins: 120 };

export function couloir(ligne: Float64Array): Tuile[] {
  const cum = cumuler(ligne), fin = cum[cum.length - 1] ?? 0, O: Tuile[] = [];
  for (const [l, marge] of COULOIR) {
    const c = cote(l), pas = Math.min(100, c / 4), vus = new Set<string>(), r = Math.ceil(marge / c);
    for (let s = 0; ; s = Math.min(fin, s + pas)) {
      const [x, y] = cum.length > 1 ? pointA(ligne, cum, s) : [ligne[0], ligne[1]], i = Math.floor((x - X0) / c), j = Math.floor((y - Y0) / c);
      for (let a = i - r; a <= i + r; a++) for (let b = j - r; b <= j + r; b++) {
        const k = `${a}/${b}`; if (vus.has(k)) continue;
        const x0 = a * c, y0 = Y0 + b * c, d = Math.hypot(Math.max(x0 - x, 0, x - x0 - c), Math.max(y0 - y, 0, y - y0 - c));
        if (d > marge || x0 >= FRANCE[2] || x0 + c <= FRANCE[0] || y0 >= FRANCE[3] || y0 + c <= FRANCE[1]) continue;
        vus.add(k); O.push({ l, x: a, y: b });
      }
      if (s >= fin) break;
    }
  }
  return O;
}
/** Les tuiles de 500 m (niveau 12) à moins de `marge` de la trace ; 0 : celles qu'elle traverse. */
export function carres(ligne: Float64Array, marge = 100): Tuile[] {
  const vus = new Set<string>(), O: Tuile[] = [], c = cote(12), cum = cumuler(ligne), fin = cum[cum.length - 1] ?? 0, M = marge ? [-marge, marge] : [0];
  for (let s = 0; ; s = Math.min(fin, s + 20)) {
    const [x, y] = pointA(ligne, cum, s);
    for (const dx of M) for (const dy of M) { const a = Math.floor((x + dx) / c), b = Math.floor((y + dy - Y0) / c), k = `${a}/${b}`; if (!vus.has(k)) { vus.add(k); O.push({ l: 12, x: a, y: b }); } }
    if (s >= fin) return O;
  }
}
/** Les adresses à demander, sans clé : les mêmes que la carte. */
export function adresses(meres: Tuile[]): string[] { return meres.flatMap(({ l, x, y }) => [...(l === 4 ? [`terrain/4/${x}/${y}?r=2`] : []), ...[1, 2].map((p) => `terrain/${l}/${x}/${y}/children?depth=${p}&r=1`)]); }
