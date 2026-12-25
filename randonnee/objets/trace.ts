// Du parcours aux lignes : classes de pente sans confettis, bornes, départ, arrivée et étapes. Rien ici ne dessine.
import type { Etape, Itineraire, Mesure, Parcours, V3 } from '../types';
import { T, classePente } from './commun';
import type { Trait } from './ligne';
import { LIBRE } from './ligne-wgsl';
import type { Repere } from './reperes';

/** Longueur au sol, par point. */
export function abscisses(l: Float64Array): Float64Array { const c = new Float64Array(l.length / 3); for (let i = 1; i < c.length; i++) c[i] = c[i - 1] + Math.hypot(l[3 * i] - l[3 * i - 3], l[3 * i + 1] - l[3 * i - 2]); return c; }
/** Le point à `s` mètres du départ. */
export function pointA(l: Float64Array, cum: Float64Array, s: number, r: V3 = [0, 0, 0]): V3 {
  let a = 0, b = cum.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (cum[m] <= s) a = m; else b = m; }
  const t = Math.max(0, Math.min(1, (s - cum[a]) / (cum[b] - cum[a] || 1))); for (let k = 0; k < 3; k++) r[k] = l[3 * a + k] + (l[3 * b + k] - l[3 * a + k]) * t; return r;
}
/** Une couleur ne change que pour 60 m au moins : la trace se lit, elle ne scintille pas. */
function classes(m: Mesure): Uint8Array {
  const n = m.cum.length, c = new Uint8Array(n); for (let i = 0; i < n; i++) c[i] = classePente(m.pente[i] || 0);
  for (let i = 0; i < n; ) { let j = i + 1; while (j < n && c[j] === c[i]) j++; if (i && j < n && m.cum[j] - m.cum[i] < 60) c.fill(c[i - 1], i, j); i = j; }
  return c;
}
export function traitParcours(p: Parcours, cum: Float64Array, m: Mesure | undefined, pente: boolean): Trait {
  const c = pente && m && m.pente.length === cum.length ? classes(m) : null, l = p.libre;
  return { ligne: p.ligne, cum, info: (i) => (c ? T.pentes + c[i] + 1 : 0) | (l?.[i] ? LIBRE : 0) };
}

const vide = { rayon: Infinity, vers: -1, sous: '' };
/** Une borne par km ; celles qui se montrent de loin sont les rondes : 50, 20, 10, 5, 2. */
export function bornes(l: Float64Array, cum: Float64Array): Repere[] {
  const total = cum[cum.length - 1], r: Repere[] = [];
  for (let k = 1; k * 1000 < total - 150 && k < 1500; k++) { const [x, y, z] = pointA(l, cum, k * 1000), pas = [100, 50, 20, 10, 5, 2, 1].find((q) => k % q === 0)!; r.push({ ...vide, cle: `km${k}`, sorte: 'borne', x, y, z, imp: 44 + pas / 10, portee: 60000, rayon: pas * 560, signe: null, teinte: T.halo, texte: String(k) }); }
  return r;
}
export function extremites(l: Float64Array, cum: Float64Array): Repere[] {
  const n = l.length - 3, boucle = Math.hypot(l[0] - l[n], l[1] - l[n + 1]) < 60 && cum[cum.length - 1] > 300;
  const un = (cle: string, i: number, signe: 'debut' | 'arrivee', imp: number): Repere => ({ ...vide, cle, sorte: 'signe', x: l[i], y: l[i + 1], z: l[i + 2], imp, portee: 1e6, signe, teinte: T.trace, texte: '', impose: true });
  return boucle ? [un('boucle', 0, 'arrivee', 2)] : [un('debut', 0, 'debut', 1), un('arrivee', n, 'arrivee', 2)];
}
/** Là où l'on dort : la fin de chaque étape, sauf la dernière. */
export function haltes(e: Etape[], l: Float64Array, cum: Float64Array): Repere[] {
  return e.slice(0, -1).map((q, i) => { const [x, y, z] = pointA(l, cum, q.a); return { ...vide, cle: `etape${i}`, sorte: 'signe', x, y, z, imp: 0, portee: 1e6, signe: 'nuit', teinte: T.trace, texte: '', impose: true }; });
}
/** Les cartouches d'un itinéraire : un tous les kilomètres, de plus en plus rares avec la distance. */
export function cartouches(it: { itineraire: Itineraire; ligne: Float64Array }[], avant: string | null): Repere[] {
  const r: Repere[] = [];
  it.forEach(({ itineraire: i, ligne: l }, q) => {
    if (!i.ref || l.length < 6) return; const cum = abscisses(l), total = cum[cum.length - 1], n = Math.max(1, Math.floor(total / 1000)); if (total < 300) return;
    for (let k = 0; k < n; k++) { const [x, y, z] = pointA(l, cum, total * ((k + 0.5) / n)); let pas = 1; const m = k + 1; while (m % (2 * pas) === 0 && pas < 64) pas *= 2; r.push({ ...vide, cle: `${i.id}/${q}/${k}`, sorte: 'ref', x, y, z, imp: (i.id === avant ? 70 : { international: 52, national: 50, regional: 42, local: 30 }[i.reseau]) + Math.log2(pas), portee: 40000, rayon: pas * 230, signe: null, teinte: T.gr, texte: i.ref.slice(0, 14), itineraire: i }); }
  });
  return r;
}
