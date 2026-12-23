// L'averse dans le temps : un cumul et une durée ne disent pas quand il pleut le plus fort, et c'est cela qui inonde.
//   orage     double triangle précoce (Desbordes, 1978) : une averse longue et faible, un pic court par-dessus ;
//   cevenol   des salves qui se reforment au même endroit pendant des heures, les plus fortes aux deux tiers ;
//   continue  la pluie d'hiver : presque égale, à peine ondulée.

import type { Courbe, Pluie } from '../types';

/** Pas du hyétogramme (h) : 5 minutes. */
export const PAS_PLUIE = 1 / 12;

/** Triangle de surface 1 sur [a, b], sommet en s. */
const triangle = (t: number, a: number, s: number, b: number) => (t <= a || t >= b ? 0 : (2 / (b - a)) * (t < s ? (t - a) / (s - a) : (b - t) / (b - s)));

/**
 * Orage : sommet à 30 % de la durée. Le pic étroit (un quart de la durée, un quart de l'eau) fait tomber 58 % du cumul
 * dans le quart d'heure le plus fort d'une heure : ce que donne la loi de Montana i = a·t^-b avec b = 0,6.
 */
const SOMMET = 0.3, PIC = 0.25, LARGEUR = 0.25;
/** Cévenol : une salve toutes les 3 h environ, sur un fond continu qui fait 35 % de l'eau (estimé). */
const FOND = 0.35, ENTRE_SALVES = 3;

/** Part du cumul par unité de durée, t de 0 à 1. */
function forme(p: Pluie): (t: number) => number {
  if (p.forme === 'orage') return (t) => (1 - PIC) * triangle(t, 0, SOMMET, 1) + PIC * triangle(t, SOMMET * (1 - LARGEUR), SOMMET, SOMMET + LARGEUR * (1 - SOMMET));
  if (p.forme === 'continue') return (t) => Math.min(1, 10 * t, 10 * (1 - t)) * (1 + 0.2 * Math.sin(2 * Math.PI * 3 * t) + 0.12 * Math.sin(2 * Math.PI * 7.3 * t + 1));
  const n = Math.max(2, Math.min(7, Math.round(p.duree / ENTRE_SALVES))), poids = Array.from({ length: n }, (_, k) => 1 - 0.65 * Math.abs((k + 0.5) / n - 0.66) / 0.66 - 0.12 * (k % 2)), total = poids.reduce((s, v) => s + v, 0);
  return (t) => {
    if (t <= 0 || t >= 1) return 0;
    const k = Math.min(n - 1, Math.floor(t * n)), u = t * n - k;
    // Chaque salve monte vite et retombe lentement.
    return FOND * Math.min(1, 15 * t, 15 * (1 - t)) + (1 - FOND) * n * (poids[k] / total) * triangle(u, 0.05, 0.4, 0.95);
  };
}

/** Intensités en mm/h, moyennes par pas de 5 min ; la dernière valeur est un zéro, pour qui prolonge la courbe. */
export function hyetogramme(p: Pluie): Courbe {
  const duree = Math.max(PAS_PLUIE, p.duree), cumul = Math.max(0, p.cumul), n = Math.ceil(duree / PAS_PLUIE - 1e-9), f = forme({ ...p, duree }), valeurs = new Float32Array(n + 1);
  const brut = Array.from({ length: n }, (_, i) => { let s = 0; for (let k = 0; k < 20; k++) s += Math.max(0, f(((i + (k + 0.5) / 20) * PAS_PLUIE) / duree)); return s; });
  const total = brut.reduce((s, v) => s + v, 0) || 1;
  let somme = 0, fort = 0;
  for (let i = 0; i < n; i++) { valeurs[i] = (brut[i] / total) * (cumul / PAS_PLUIE); somme += valeurs[i]; if (valeurs[i] > valeurs[fort]) fort = i; }
  valeurs[fort] += cumul / PAS_PLUIE - somme;   // l'arrondi des nombres courts, rendu au plus fort
  return { pas: PAS_PLUIE, valeurs };
}
