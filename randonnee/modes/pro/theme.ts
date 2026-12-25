// La carte pro, côté Douar : le relief nu, l'eau, les bâtiments. Le terrain n'écrit pas une couleur mais sa NORMALE, sur
// 2 × 12 bits, que la planche relit pour éclairer le grain du LiDAR (planche-wgsl.ts). `post` en tire la même estompe grise,
// sans mesure : c'est ce qu'on voit la première seconde, et ce qui reste si la planche ne peut pas se faire.
//
// Aucun shader ne lit l'heure : rien ne se redessine tant que la vue ne bouge pas. Les noms maison commencent par pr.

import type { MapStyle, Settings } from '@parcelx/douar';
import type { Niveau, Palette } from '../../types';
import { vec3 } from './legendes';
import { PAPIER } from './planche-wgsl';

const TERRAIN = /* wgsl */ `
fn surface(s: Surface) -> vec3f {
  let q = vec2u(round((normalize(s.normal).xy * 0.5 + 0.5) * 4095.0));
  return vec3f(vec3u(q.x >> 4u, ((q.x & 15u) << 4u) | (q.y >> 8u), q.y & 255u)) / 255.0;
}`;
const BATIMENTS = /* wgsl */ `
fn surface(s: Surface) -> vec3f {
  let n = normalize(s.normal); let t = 0.42 + 0.58 * max(dot(n, vec3f(-0.5417, 0.5417, 0.6428)), 0.0);
  return ${vec3(PAPIER.trait)} * t * select(0.55, 0.92, s.kind == 2u);
}`;
const POST = /* wgsl */ `
fn post(p: Pixel) -> vec3f {
  if (p.kind == 0u) { return mix(${vec3(PAPIER.horizon)}, ${vec3(PAPIER.ciel)}, smoothstep(0.0, 0.42, normalize(p.ray).z)); }
  if (p.kind == 9u) { return ${vec3(PAPIER.eau)}; }
  // sceneColor, pas p.color : sur téléphone le SDK noircit p.color contre le ciel, ce qui fausserait la normale.
  let brut = sceneColor(p.pixel); if (p.kind != 2u) { return brut; }
  let o = vec3u(round(brut * 255.0)); let q = vec2f(vec2u((o.x << 4u) | (o.y >> 4u), ((o.y & 15u) << 8u) | o.z)) / 4095.0 * 2.0 - 1.0;
  let n = vec3f(q, sqrt(max(1.0 - dot(q, q), 0.0025)));
  let l = 0.62 * max(dot(n, vec3f(-0.5417, 0.5417, 0.6428)), 0.0) + 0.38 * max(dot(n, vec3f(-0.7660, 0.0, 0.6428)), 0.0);
  return mix(${vec3(PAPIER.sombre)}, ${vec3(PAPIER.clair)}, clamp((l / 0.6428 - 0.16) / 1.36, 0.0, 1.0));
}`;

const REGLAGES: Partial<Settings> = {
  terrain: 'mesh', buildings: 'mesh', vegetation: 'hidden', roads: 'hidden', water: 'mesh', labels: 'hidden',
  colorMode: 'shaded', terrainColors: 'custom', terrainColor: '#808080', terrainShading: 0,
  buildingColors: 'custom', buildingRoofColor: '#ffffff', buildingWallColor: '#ffffff', buildingShading: 0, buildingEdges: false, buildingHideLight: true, buildingMinHeight: 2,
  waterColors: 'custom', waterColor: PAPIER.eau, waterOpacity: 1, waterStreams: true, waterSea: false,
  distanceFog: true, viewHeight: 0, fogDepth: 0.1, fogColor: PAPIER.horizon, skyColor: PAPIER.horizon, fog: 0,
  // La planche lisse et souligne elle-même ses crêtes ; un FXAA brouillerait les normales.
  edl: false, contours: false, exposure: 1, adaptive: false, antialias: 'none', appearFx: 'none', retroPixel: 1,
};
export const STYLE: MapStyle = { label: 'Pro', description: 'Une planche d’analyse du terrain : pentes, expositions, soleil, champ de vision.', animated: false, settings: REGLAGES, shaders: { terrain: TERRAIN, buildings: BATIMENTS, post: POST } };

export function reglages(n: Niveau): Partial<Settings> {
  return {
    quality: (['low', 'medium', 'high'] as const)[n], maxDpr: [1.5, 2, 2][n], budgetMB: [128, 224, 512][n],
    viewDistance: [12_000, 18_000, 26_000][n], buildingsRadius: [400, 700, 1200][n], waterRadius: [800, 1500, 3000][n],
  };
}

/** Ce qui est posé dessus : ivoire et contours. Les couleurs vives restent aux mesures, sauf la position et le danger. */
export const PALETTE: Palette = {
  trace: '#f7f1e4', traceBord: '#12100f', traceFaite: '#857e74', gr: '#cdbfa6', grBord: '#12100f', brouillon: '#7fd4e6',
  position: '#4aa8ff', precision: '#4aa8ff', texte: '#efe6d6', halo: '#151312',
  lieux: { refuge: '#ffd9a0', abri: '#d9c4a5', eau: '#8ecbf0', sommet: '#efe6d6', col: '#c9c0b1', danger: '#ff8064', camp: '#a9d6ac', depart: '#b9c6e8', service: '#b3aca1' },
  repere: 'contour', largeurTrace: 4, reperesMax: 60, tracePente: false,
};
