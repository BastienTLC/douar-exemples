// Le mode économie d'énergie : une carte au trait sur noir pur (sur un écran OLED, un pixel noir est éteint), dessinée le
// moins souvent, sur le moins de pixels et avec le moins de tuiles possible. Voir terrain.ts (le dessin), cadence.ts (les
// images qu'on ne dessine pas), teintes.ts (nuit, nuit rouge, contraste, papier).
//
// La teinte change la palette et le thème : `ECO.palette`, `ECO.theme` et `ECO.style` rendent toujours ceux du moment.

import { DEFAULT_SETTINGS, type MapStyle, type Settings } from '@parcelx/douar';
import type { Branche, Habillage, MoteurCommun, Niveau, Option } from '../../types';
import { retenir } from './cadence';
import { CRETES, EAU, TERRAIN, encrer } from './terrain';
import { ENCRES, PALETTES, type Teinte } from './teintes';

const CADENCE = 30, /** Hauteur au-dessus du sol où l'eau s'arrête (m). */ EAU_MAX = 3500;
const etat = { teinte: 'nuit' as Teinte };

const dessin = (): Partial<Settings> => {
  const fond = ENCRES[etat.teinte].fond;
  return {
    terrain: 'mesh', buildings: 'hidden', vegetation: 'hidden', roads: 'hidden', labels: 'hidden',
    // Des lacs et des ruisseaux légers de près ; trop de petites tuiles vus de haut, où `brancher` les retire.
    water: 'hidden', waterRadius: 5000, waterColors: 'custom', waterColor: ENCRES[etat.teinte].eau,
    // La couleur unie évite au SDK la lecture de sa rampe : le trait vient du shader.
    colorMode: 'shaded', terrainColors: 'custom', terrainColor: fond, terrainShading: 0,
    // Le lointain fond dans le noir : au-delà, rien n'est demandé ni dessiné.
    sky: false, skyColor: fond, fogColor: fond, fog: 0, distanceFog: true, fogDepth: 0.35, viewDistance: 8000, viewHeight: 3,
    edl: false, contours: false, exposure: 1, appearFx: 'none', appearMs: 0,
  };
};
const style = (): MapStyle => {
  const e = encrer(ENCRES[etat.teinte]);
  return { label: 'Économie', description: 'Courbes de niveau sur noir pur.', animated: false, settings: dessin(), shaders: { terrain: { code: TERRAIN, params: e.terrain }, water: { code: EAU, params: e.water }, post: { code: CRETES, params: e.post } } };
};
const reglages = (n: Niveau): Partial<Settings> => ({ quality: 'low', adaptive: false, antialias: 'none', renderScale: 1, maxDpr: [1.25, 1.5, 1][n], budgetMB: [96, 128, 256][n] });

const options = (): Option[] => [
  { sorte: 'choix', cle: 'teinte', nom: 'Teinte', aide: 'Le papier se lit le mieux en plein soleil, mais il allume tout l’écran : à garder pour un coup d’œil.', valeur: etat.teinte,
    choix: [{ id: 'nuit', nom: 'Nuit' }, { id: 'rouge', nom: 'Nuit rouge' }, { id: 'contraste', nom: 'Contraste fort' }, { id: 'papier', nom: 'Papier' }] },
];

function brancher(m: MoteurCommun): Branche {
  const { map } = m, retenue = retenir(map, CADENCE);
  // L'eau vient par carrés de 500 m : de haut, ce serait plus de requêtes (et autant d'octets) que tout le relief.
  // Le réglage est posé APRÈS l'image en cours (jamais pendant : la carte peut se figer).
  let parti = false;
  const doser = () => {
    if (parti || !map.center) return;   // le point visé n'est connu qu'après les premières images : d'ici là, pas d'eau
    const eau = map.settings.water === 'mesh', voulue = map.camera.pos[2] - map.center.pos[2] < EAU_MAX * (eau ? 1 : 0.9);
    if (voulue !== eau) map.set({ water: voulue ? 'mesh' : 'hidden' });
  };
  const surImage = () => queueMicrotask(doser);
  map.on('render', surImage);
  return {
    get options() { return options(); },
    regler(cle, valeur) {
      if (cle === 'teinte' && String(valeur) in ENCRES) {
        etat.teinte = String(valeur) as Teinte; const e = encrer(ENCRES[etat.teinte]);
        map.setTheme(ECO.theme === 'clair' ? 'light' : 'dark'); map.set({ ...dessin(), water: map.settings.water });
        for (const couche of ['terrain', 'water', 'post'] as const) map.setShaderParams(couche, e[couche]);
      }
      m.redessiner();
    },
    // Le relief est ici trop grossier pour donner une pente : on ne dit que l'altitude.
    lire: (x, y) => ({ altitude: map.groundHeight(x, y), pente: null, exposition: null, soleil: null }),
    retirer() {
      parti = true; map.off('render', surImage); retenue.retirer();
      // `setStyle` ne remet pas les réglages de qualité : sans cela le mode suivant hériterait de notre basse densité.
      const { maxDpr, antialias, adaptive, renderScale, budgetMB } = DEFAULT_SETTINGS; map.set({ maxDpr, antialias, adaptive, renderScale, budgetMB });
    },
  };
}

export const ECO: Habillage = {
  id: 'eco', cadence: CADENCE, finesse: 0.8, reglages, brancher,
  get style() { return style(); }, get palette() { return PALETTES[etat.teinte]; }, get theme() { return etat.teinte === 'papier' ? 'clair' : 'sombre'; },
};
