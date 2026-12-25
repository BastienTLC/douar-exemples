// Les couleurs du mode simple, une seule fois : la gouache du sol, de l'air et de l'eau (pour les shaders, de jour et de nuit)
// et ce que la page pose dessus. Le fond reste entre 55 et 95 % de clarté, sans rouge ni bleu vif : eux sont au tracé.

import type { Palette, V3 } from '../../types';

const lire = (h: string): V3 => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as V3;
const ecrire = (c: V3) => `#${c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')}`;
/** Une couleur en WGSL. */
export const wgsl = (h: string) => `vec3f(${lire(h).map((v) => v.toFixed(4)).join(', ')})`;
/** Entre le jour et la nuit. */
export const entre = (a: string, b: string, t: number) => { const p = lire(a), q = lire(b); return ecrire([0, 1, 2].map((i) => p[i] + (q[i] - p[i]) * t) as V3); };
/** Un réglage de couleur de Douar qui porte trois valeurs de 0 à 1 jusqu'aux shaders, sans les recompiler. */
export const porter = (a: number, b = 0, c = 0) => ecrire([a, b, c]);

export const TEINTES = {
  // Le sol à plat, du vallon au sommet.
  vallon: '#a4c596', alpage: '#bcd09a', pelouse: '#d3d6a6', pierrier: '#e7d8ba', haut: '#efe7da', cime: '#fbf8f2',
  // La roche au soleil, son creux, l'encre des arêtes.
  roche: '#d2c0ae', falaise: '#a8949a', encre: '#4c4058',
  lac: '#62abc8', lacClair: '#a9d5dc', ruisseau: '#4b9cc2', rive: '#2f6f93',
  toit: '#b8583c', toitSombre: '#7d5a4e', mur: '#f3e6cf', bois: '#a9764c',
};
export const CIEL = { horizon: ['#e9eee6', '#2b3858'], zenith: ['#7fb6d4', '#0e1630'] } as const;

export const PALETTE: Palette = {
  trace: '#d0125f', traceBord: '#ffffff', traceFaite: '#8f7f8b',
  gr: '#b04a2c', grBord: '#fff8ec', brouillon: '#5b34c9',
  position: '#1464f0', precision: '#1464f0',
  texte: '#2a2430', halo: '#fffaf0',
  lieux: { refuge: '#a63a1d', abri: '#7a5230', eau: '#1470b8', sommet: '#4a3f55', col: '#6b5a74', danger: '#c81e1e', camp: '#2e7a45', depart: '#2f4fae', service: '#5b6070' },
  repere: 'plein', largeurTrace: 6, reperesMax: 24, tracePente: false,
};
