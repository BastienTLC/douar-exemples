// Atelier : la carte et le moteur, sans mode. Modèle à copier pour les autres (un atelier = un .html et un .ts).
import { Scene } from '../scene';
import type { Habillage, Palette } from '../types';

export const PALETTE: Palette = { trace: '#d6246e', traceBord: '#ffffff', traceFaite: '#8a8f98', gr: '#d23b2e', grBord: '#ffffff', brouillon: '#1d5bd6', position: '#1d5bd6', precision: '#1d5bd6', texte: '#1b221d', halo: '#ffffff', lieux: { refuge: '#8c3b12', abri: '#5b4a35', eau: '#1a73c9', sommet: '#39423b', col: '#5d6b60', danger: '#c22a1c', camp: '#2f7d46', depart: '#3b5bb5', service: '#5f6470' }, repere: 'plein', largeurTrace: 5, reperesMax: 60, tracePente: false };
export const NU: Habillage = {
  id: 'simple', theme: 'clair', palette: PALETTE, cadence: 0, finesse: 1,
  style: { label: 'Nu', description: '', animated: false, settings: { terrain: 'mesh', buildings: 'hidden', vegetation: 'hidden', roads: 'hidden', water: 'hidden', labels: 'hidden', colorMode: 'shaded', terrainColors: 'custom', terrainColor: '#dfe4d8', viewDistance: 14000, edl: false }, shaders: {} },
  reglages: (n) => ({ quality: (['low', 'medium', 'high'] as const)[n] }),
};
if (location.pathname.endsWith('/base.html')) {
  const s = await Scene.ouvrir('carte', NU);
  Object.assign(window, { scene: s });
  s.map.on('idle', () => { (window as unknown as { pret: boolean }).pret = true; });
}
