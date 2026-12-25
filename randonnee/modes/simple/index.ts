// Le mode simple : une carte de randonnée peinte, en plein jour, qu'on lit sans avoir appris. Tout est dans les shaders des
// couches de Douar ; la seule passe ajoutée ne dessine rien, elle fait suivre la nuit.

import type { MapStyle, Settings } from '@parcelx/douar';
import type { Branche, Habillage, MoteurCommun, Niveau } from '../../types';
import { CIEL, PALETTE, entre, porter } from './couleurs';
import { BATIMENTS, EAU, IMAGE, TERRAIN } from './peinture-wgsl';

/** Ce qui change avec l'heure et les options, en réglages de couleur. */
function teintes(nuit: number, courbes: boolean, n: Niveau): Partial<Settings> {
  const jour = nuit < 0.5;
  return {
    terrainColor: porter(nuit, courbes ? 1 : 0, n / 2), waterColor: porter(nuit), buildingRoofColor: porter(nuit), buildingWallColor: porter(nuit),
    fogColor: entre(CIEL.horizon[0], CIEL.horizon[1], nuit), skyColor: entre(CIEL.zenith[0], CIEL.zenith[1], nuit),
    labelColor: jour ? '#2a2430' : '#f3ecdf', labelNatureColor: jour ? '#4a3a45' : '#e6dccb', labelWaterColor: jour ? '#1b5f8c' : '#a9d3ea', labelHaloColor: jour ? '#fffaf0' : '#141b30',
  };
}

const REGLAGES: Partial<Settings> = {
  terrain: 'mesh', buildings: 'mesh', vegetation: 'hidden', roads: 'hidden', water: 'mesh',
  colorMode: 'shaded', terrainColors: 'custom', terrainShading: 0,
  buildingColors: 'custom', buildingShading: 0, buildingEdges: false, buildingHideLight: true, buildingMinHeight: 2,
  waterColors: 'custom', waterIntermittent: false,
  edl: false, contours: false, fog: 0, exposure: 1, distanceFog: true, viewHeight: 9, fogDepth: 0.35, adaptive: false, antialias: 'fxaa', appearFx: 'dither',
  labels: '2d', labelKinds: ['relief', 'water', 'hamlet', 'city'], labelFont: 'system-ui, sans-serif', labelWeight: 600, labelSize: 1.1, labelHalo: 2, labelDensity: 0.2,
  ...teintes(0, true, 2),
};
const STYLE: MapStyle = { label: 'Simple', description: 'Une carte de randonnée peinte, en plein jour.', animated: false, settings: REGLAGES, shaders: { terrain: TERRAIN, water: EAU, buildings: BATIMENTS, post: IMAGE } };

/** Selon l'appareil : 0 téléphone modeste, 1 téléphone, 2 ordinateur. */
const reglages = (n: Niveau): Partial<Settings> => ({
  quality: n === 2 ? 'high' : 'medium', maxDpr: [1.5, 2, 2][n], budgetMB: [128, 224, 512][n],
  viewDistance: [14_000, 22_000, 34_000][n], buildingsRadius: [500, 800, 1500][n], waterRadius: [2000, 2800, 4000][n],
  labelSize: n === 2 ? 1.05 : 1.15,
  ...teintes(0, true, n),
});

function brancher(m: MoteurCommun): Branche {
  const NOM = 'simple-nuit';
  let courbes = true, noms = true, sommets = true, nuit = -1, attend = false, fini = false;
  // Les noms prennent la police de la page (`--police`, sinon celle du corps) : un canevas ne connaît pas les variables CSS.
  const police = getComputedStyle(document.documentElement).getPropertyValue('--police').trim() || getComputedStyle(document.body).fontFamily;
  let voulu: Partial<Settings> = {};
  const poser = () => { voulu = { ...teintes(nuit, courbes, m.niveau), labels: noms ? '2d' : 'hidden', labelKinds: sommets ? ['relief', 'water', 'hamlet', 'city'] : ['hamlet', 'city'], ...(police && { labelFont: police }) }; m.map.set(voulu); };
  // À l'ouverture, le SDK repose ses réglages de création une fois les shaders compilés : on compare à ce qui est en place.
  const suivre = () => {
    const v = Math.round(Math.min(1, Math.max(0, m.aspect.nuit)) * 32) / 32, r = m.map.settings;
    if (v !== nuit || r.terrainColor !== voulu.terrainColor || r.labels !== voulu.labels || r.labelFont !== voulu.labelFont) {
      nuit = v; if (attend) return; attend = true;
      // Hors de l'image en cours : un réglage posé pendant qu'elle se dessine ne ferait pas redessiner la carte.
      queueMicrotask(() => { attend = false; if (!fini) poser(); });
    }
  };
  suivre();
  m.ajouter(NOM, { visible: true, preparer: suivre, detruire() { /* rien au GPU */ } }, 0);
  return {
    options: [
      { sorte: 'coche', cle: 'courbes', nom: 'Courbes de niveau', aide: 'Un trait fort tous les 100 m d’altitude, un trait fin tous les 20 m de près.', valeur: courbes },
      { sorte: 'coche', cle: 'noms', nom: 'Noms des lieux', aide: 'Sommets, cols, lacs et villages.', valeur: noms },
    ],
    regler(cle, valeur) {
      if (cle === 'courbes') courbes = !!valeur; else if (cle === 'noms') noms = !!valeur; else if (cle === 'sommets') sommets = !!valeur; // hors réglages : la page l'éteint quand elle pose ses propres repères de sommets et de lacs
      poser();
    },
    retirer() { fini = true; m.retirer(NOM); },
  };
}

export const SIMPLE: Habillage = { id: 'simple', theme: 'clair', style: STYLE, reglages, palette: PALETTE, cadence: 0, finesse: 1, brancher };
