// Découper en étapes : le plus court chemin (programmation dynamique) d'un point d'arrêt à l'autre, où le coût d'une étape
// est son écart à la durée voulue. Dépasser coûte bien plus que finir tôt. Les arrêts sont les abris donnés, et des points
// sans abri tous les quarts d'heure : ils coûtent assez cher pour ne servir que si aucun abri ne convient, et on le dit.
import type { Etape, Lieu, Mesure, Parcours } from '../types';
import { cumuler, lireA } from './ligne';
import { deniveles } from './mesurer';

type Nuit = { lieu: Lieu; abscisse: number; ecart: number };
interface Arret { s: number; t: number; nuit: Nuit | null; cout: number }

/** Dormir là : 0 un refuge, plus un abri sommaire. null : on n'y dort pas. */
function confort(l: Lieu): number | null {
  if (l.etat === 'ferme' || l.etat === 'detruit' || !['refuge', 'abri', 'camp'].includes(l.famille)) return null;
  const g = { refuge: 0, gite: 0, cabane: 0.02, bivouac: 0.03, camping: 0.03, abri: 0.12, grotte: 0.2 }[l.genre as string] ?? 0.1;
  return g + (l.etat === 'cle' ? 0.15 : 0);
}
const duree = (s: number) => { const m = Math.round(s / 60); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const metres = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);

export function etapes(p: Parcours, m: Mesure, heures: number, nuits: Nuit[]): Etape[] {
  const cum = m.cum.length === p.ligne.length / 3 ? m.cum : cumuler(p.ligne), L = m.longueur, H = 3600 * (heures > 0 ? Math.max(1, heures) : 6), dn = deniveles(p.ligne, cum), temps = (s: number) => lireA(cum, m.temps, s); if (!(L > 0)) return [];
  const A: Arret[] = [{ s: 0, t: 0, nuit: null, cout: 0 }], bons = nuits.filter((n) => confort(n.lieu) !== null && n.abscisse > 200 && n.abscisse < L - 200);
  // Le détour jusqu'à l'abri se marche deux fois (soir et matin), à 3 km/h : il pèse sur le choix, pas sur la durée affichée.
  for (const n of bons) A.push({ s: n.abscisse, t: temps(n.abscisse), nuit: n, cout: confort(n.lieu)! + Math.min(1, n.ecart / 3000) });
  const pas = Math.max(900, m.duree / 600); for (let t = pas, i = 0; t < m.duree - 1800; t += pas) { while (i < cum.length - 2 && m.temps[i + 1] <= t) i++; const e = m.temps[i + 1] - m.temps[i], s = cum[i] + (e > 0 ? ((t - m.temps[i]) / e) * (cum[i + 1] - cum[i]) : 0); A.push({ s, t, nuit: null, cout: 1.2 }); }
  A.sort((a, b) => a.s - b.s); A.push({ s: L, t: m.duree, nuit: null, cout: 0 });
  const n = A.length, C = new Float64Array(n).fill(Infinity), de = new Int32Array(n).fill(-1); C[0] = 0;
  for (let j = 1; j < n; j++) for (let i = j - 1; i >= 0; i--) {
    const d = A[j].t - A[i].t, r = (d + 1200 * ((A[i].nuit?.ecart ?? 0) + (A[j].nuit?.ecart ?? 0)) / 1000) / H - 1; if (d > 3 * H && i < j - 1) break;
    // 5 % de plus passent ; au-delà la note monte vite, au point de préférer dormir sans abri vers 20 % de trop. La dernière étape a le droit d'être courte.
    const c = C[i] + A[j].cout + (r > 0.05 ? 0.3 + 4 * (r - 0.05) + 8 * r * r : r > 0 ? 6 * r : (j === n - 1 ? 0.35 : 1) * r * r) + 0.05;
    if (c < C[j]) { C[j] = c; de[j] = i; }
  }
  const suite: number[] = []; for (let j = n - 1; j > 0; j = de[j]) suite.unshift(j);
  let a = 0; return suite.map((j) => {
    const x = A[a], y = A[j], d = y.t - x.t, longue = d > 1.05 * H, fin = j === n - 1, notes: string[] = []; a = j;
    if (y.nuit) { if (y.nuit.ecart > 150) notes.push(`À ${metres(y.nuit.ecart)} du parcours.`); if (y.nuit.lieu.etat === 'cle') notes.push('Clé à demander avant de partir.'); }
    else if (!fin) {
      const avant = bons.filter((b) => b.abscisse > x.s && b.abscisse <= y.s).sort((p, q) => q.abscisse - p.abscisse)[0], apres = bons.filter((b) => b.abscisse > y.s).sort((p, q) => p.abscisse - q.abscisse)[0];
      const dire = (b: Nuit, ou: string) => `${b.lieu.nom}, ${metres(Math.abs(b.abscisse - y.s))} ${ou} (étape de ${duree(temps(b.abscisse) - x.t)})`;
      notes.push('Aucun abri connu ici.', avant || apres ? `Au plus près : ${[avant && dire(avant, 'avant'), apres && dire(apres, 'après')].filter(Boolean).join(' ; ')}.` : 'Aucun abri connu plus loin sur le parcours.');
    }
    if (longue) notes.push(`Étape longue : ${duree(d)} pour ${duree(H)} voulues${bons.some((b) => b.abscisse > x.s && b.abscisse < y.s) || fin && !bons.length ? '' : ', faute d’abri entre les deux'}.`);
    return { de: x.s, a: y.s, duree: d, monte: lireA(cum, dn.monte, y.s) - lireA(cum, dn.monte, x.s), descend: lireA(cum, dn.descend, y.s) - lireA(cum, dn.descend, x.s), nuit: y.nuit?.lieu ?? null, note: notes.join(' ') };
  });
}
