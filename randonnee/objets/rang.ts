// Qui se montre d'abord. Chaque lieu a une importance, puis un « isolement » : la distance au plus proche lieu plus
// important que lui. À l'écran il se montre quand cet isolement couvre assez de pixels, sinon il rejoint ce voisin, qui
// porte le compte. Rien ne dépend du cap : tourner la carte ne fait ni naître ni disparaître un repère.
import type { Genre, Lieu } from '../types';

/** Importance de base, et distance au-delà de laquelle le genre ne sert plus à rien à l'écran (m). */
const GENRES: Record<Genre, [number, number]> = {
  refuge: [100, 40000], gite: [80, 20000], cabane: [72, 16000], bivouac: [66, 14000], abri: [48, 9000], grotte: [38, 6000],
  sommet: [56, 30000], col: [52, 16000], passage: [60, 9000], lac: [40, 12000], belvedere: [34, 7000], cascade: [30, 6000],
  source: [44, 5000], fontaine: [42, 5000], camping: [46, 12000], gare: [58, 20000], parking: [40, 8000], bus: [32, 5000],
  ravitaillement: [45, 9000], toilettes: [16, 2500], viaferrata: [36, 7000],
};
export const porteeDe = (g: Genre) => GENRES[g][1];
export function importance(l: Lieu): number {
  let n = GENRES[l.genre][0]; if (!l.nomme) n -= 12; if (l.places > 0) n += Math.min(8, l.places / 10); if (l.etat === 'detruit') n -= 40; else if (l.etat === 'ferme') n -= 15;
  // Entre deux sommets, ou deux cols, le plus haut.
  if ((l.genre === 'sommet' || l.genre === 'col') && l.z > 0) n += Math.min(30, l.z / 130) - (l.genre === 'col' ? 8 : 4);
  return n;
}

/** Par lieu : isolement (m) et rang du voisin plus important (-1 : aucun). `imp` décide ; à égalité, le premier. */
export function isoler(x: Float64Array, y: Float64Array, imp: Float64Array): { rayon: Float64Array; vers: Int32Array } {
  const n = x.length, rayon = new Float64Array(n).fill(Infinity), vers = new Int32Array(n).fill(-1), ordre = Int32Array.from({ length: n }, (_, i) => i).sort((a, b) => imp[b] - imp[a] || a - b);
  const X = Float64Array.from(ordre, (i) => x[i]), Y = Float64Array.from(ordre, (i) => y[i]);
  for (let a = 1; a < n; a++) {
    const p = X[a], q = Y[a]; let d = Infinity, v = 0;
    for (let b = 0; b < a; b++) { const u = X[b] - p, w = Y[b] - q, e = u * u + w * w; if (e < d) { d = e; v = b; } }
    rayon[ordre[a]] = Math.sqrt(d); vers[ordre[a]] = ordre[v];
  }
  return { rayon, vers };
}
