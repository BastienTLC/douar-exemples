// Les paliers des vues d'analyse : la légende de la page et les shaders lisent CETTE table, et rien d'autre.
// Chaque suite va du clair au sombre (la luminance seule suffit à la lire) et évite le couple rouge-vert.

import type { Vue } from '../types';

export interface Palier { /** à partir de */ valeur: number; couleur: string; texte?: string }
export const PALETTES: Record<Exclude<Vue, 'eau'>, { titre: string; unite: string; paliers: Palier[] }> = {
  hauteur: {
    titre: 'Hauteur d’eau', unite: 'm',
    paliers: [
      { valeur: 0.02, couleur: '#e3f2c4', texte: 'pellicule' },
      { valeur: 0.1, couleur: '#a5dbb8', texte: 'chaussée sous l’eau' },
      { valeur: 0.3, couleur: '#52bcc4', texte: 'une voiture peut flotter' },
      { valeur: 0.5, couleur: '#2492c0', texte: 'un adulte ne tient plus debout' },
      { valeur: 1, couleur: '#2660a8', texte: 'rez-de-chaussée noyé' },
      { valeur: 2, couleur: '#3a3494', texte: 'au-dessus des portes' },
      { valeur: 4, couleur: '#2a1758' },
    ],
  },
  vitesse: {
    titre: 'Vitesse du courant', unite: 'm/s',
    paliers: [
      { valeur: 0.05, couleur: '#fff0b8' },
      { valeur: 0.25, couleur: '#fdcf74', texte: 'marche lente' },
      { valeur: 0.5, couleur: '#f99b4c', texte: 'on perd pied à mi-cuisse' },
      { valeur: 1, couleur: '#e85f3f', texte: 'emporte une voiture' },
      { valeur: 2, couleur: '#b52a55' },
      { valeur: 3, couleur: '#6f1360', texte: 'arrache les berges' },
      { valeur: 5, couleur: '#2f0a42' },
    ],
  },
  sol: {
    titre: 'Eau bue par le sol', unite: '% de sa réserve',
    paliers: [
      // Une valeur négative : la catégorie à part, hachurée sur la carte.
      { valeur: -1, couleur: '#8b8f96', texte: 'imperméable' },
      { valeur: 0, couleur: '#f4e8c8', texte: 'encore sec' },
      { valeur: 10, couleur: '#d9d492' },
      { valeur: 25, couleur: '#a3c07a' },
      { valeur: 50, couleur: '#5b9f86' },
      { valeur: 75, couleur: '#2b7189' },
      { valeur: 95, couleur: '#26336b', texte: 'plein : tout ruisselle' },
    ],
  },
};

/** Bâtiments touchés, à partir de 10 cm, 50 cm et 1 m d'eau au pied : la famille des enduits et des tuiles, du sable à la brique. */
export const TOUCHES: [string, string, string] = ['#a0947a', '#9c7a4a', '#84463a'];
/** L'eau telle qu'on la voit à l'écran, relevée sur les images : pour la légende. */
export const TEINTES: { ordinaire: string; crue: string } = { ordinaire: '#46595a', crue: '#776856' };

export const PALIERS_MAX = 8;
const hexa = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);

/** 3 vues × 8 paliers : rouge, vert, bleu, seuil (1e9 : rien). Le sol est en parts, pas en %. */
export function palettesGPU(): Float32Array<ArrayBuffer> {
  const f = new Float32Array(3 * PALIERS_MAX * 4).fill(1e9);
  (['hauteur', 'vitesse', 'sol'] as const).forEach((v, k) => PALETTES[v].paliers.forEach((p, i) => f.set([...hexa(p.couleur), v === 'sol' && p.valeur > 0 ? p.valeur / 100 : p.valeur], (k * PALIERS_MAX + i) * 4)));
  return f;
}
