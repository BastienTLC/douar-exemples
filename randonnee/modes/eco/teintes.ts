// Les quatre teintes du mode. Une seule encre par carte : le fond, le trait, l'eau, et ce que l'on pose dessus.
//   nuit       trait pâle sur noir pur                 rouge   la même en rouge seul : l'œil reste habitué au noir
//   contraste  trait blanc plus épais, sur noir        papier  trait noir sur blanc : le plus lisible en plein soleil,
//                                                              et le seul qui allume tout l'écran

import type { Famille, Palette } from '../../types';

export type Teinte = 'nuit' | 'rouge' | 'contraste' | 'papier';
export interface Encre { fond: string; trait: string; eau: string; /** Épaisseur des courbes (px). */ gras: number; /** Force du trait le plus fin, 0 à 1. */ fin: number; /** Force des crêtes. */ crete: number; /** Écart de force entre versant au jour et versant à l'ombre ; négatif sur papier, où c'est l'ombre qui se dessine. */ relief: number }

export const ENCRES: Record<Teinte, Encre> = {
  nuit: { fond: '#000000', trait: '#cfe3d6', eau: '#4fa3c7', gras: 1.1, fin: 0.8, crete: 0.7, relief: 0.35 },
  rouge: { fond: '#000000', trait: '#e8321a', eau: '#8a1c0c', gras: 1.1, fin: 0.8, crete: 0.8, relief: 0.3 },
  contraste: { fond: '#000000', trait: '#ffffff', eau: '#7fd0ff', gras: 1.6, fin: 0.85, crete: 0.7, relief: 0.24 },
  papier: { fond: '#ffffff', trait: '#1a1a1a', eau: '#0b5c8f', gras: 1.25, fin: 0.9, crete: 0.8, relief: -0.22 },
};

const lieux = (tous: string, sauf: Partial<Record<Famille, string>> = {}): Record<Famille, string> =>
  ({ refuge: tous, abri: tous, eau: tous, sommet: tous, col: tous, danger: tous, camp: tous, depart: tous, service: tous, ...sauf });
const commun = { repere: 'contour', reperesMax: 18, tracePente: false } as const;

export const PALETTES: Record<Teinte, Palette> = {
  nuit: { ...commun, trace: '#ffb000', traceBord: '#000000', traceFaite: '#6b4a00', gr: '#c96a52', grBord: '#000000', brouillon: '#ffffff', position: '#ffffff', precision: '#8a8a8a', texte: '#e6efe9', halo: '#000000', lieux: lieux('#cfe3d6', { refuge: '#ffd27a', abri: '#ffd27a', eau: '#7cc6e6', danger: '#ff6b4a' }), largeurTrace: 3.5 },
  rouge: { ...commun, trace: '#ff3a1c', traceBord: '#000000', traceFaite: '#6b1408', gr: '#a8200e', grBord: '#000000', brouillon: '#ff6a4d', position: '#ff6a4d', precision: '#7a1a0c', texte: '#ff4a2c', halo: '#000000', lieux: lieux('#e0301a'), largeurTrace: 3.5 },
  contraste: { ...commun, trace: '#ffd400', traceBord: '#000000', traceFaite: '#8f7700', gr: '#ff7a5c', grBord: '#000000', brouillon: '#ffffff', position: '#ffffff', precision: '#bdbdbd', texte: '#ffffff', halo: '#000000', lieux: lieux('#ffffff', { refuge: '#ffe08a', abri: '#ffe08a', eau: '#8fd8ff', danger: '#ff8a6b' }), largeurTrace: 5 },
  papier: { ...commun, trace: '#c4006a', traceBord: '#ffffff', traceFaite: '#9a7a8a', gr: '#b3260f', grBord: '#ffffff', brouillon: '#0b3fc4', position: '#0b3fc4', precision: '#0b3fc4', texte: '#000000', halo: '#ffffff', lieux: lieux('#1a1a1a', { refuge: '#7a2e00', abri: '#7a2e00', eau: '#0b5c8f', danger: '#b3140a' }), largeurTrace: 5 },
};
