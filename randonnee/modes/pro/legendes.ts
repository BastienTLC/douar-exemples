// Les couleurs des mesures : une seule source, pour le shader (constantes WGSL) et pour la légende de l'interface.

export type Calque = 'aucun' | 'pentes' | 'exposition' | 'altitude' | 'visible' | 'ensoleillement';
/** Une classe : `de` compris, `a` non compris ; Infinity : sans fin. Exposition : azimuts en degrés, le nord passe par 0. */
export interface Classe { libelle: string; couleur: string; de: number; a: number }
export interface Legende { titre: string; unite: string; classes: Classe[]; /** ce qu'il faut savoir pour ne pas mal lire */ note: string }

export const ROSE = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'] as const;
const TEINTES = ['#5a8bea', '#3fb0c4', '#5fb574', '#b5bd4c', '#efb540', '#e97f3d', '#d6556d', '#9768c8'];

export const LEGENDES: Record<Exclude<Calque, 'aucun'>, Legende> = {
  pentes: {
    titre: 'Pente', unite: '°',
    classes: [
      { libelle: '30 à 35°', couleur: '#f0cf45', de: 30, a: 35 }, { libelle: '35 à 40°', couleur: '#ee8b2d', de: 35, a: 40 },
      { libelle: '40 à 45°', couleur: '#d63f30', de: 40, a: 45 }, { libelle: 'plus de 45°', couleur: '#9a62c6', de: 45, a: Infinity },
    ],
    note: 'Calculée sur le relief à 8 m : un ressaut plus court ne se voit pas. Hachures : au loin, relief à 31 m, pentes sous-estimées. La neige change la pente réelle.',
  },
  exposition: {
    titre: 'Exposition', unite: '°', classes: ROSE.map((libelle, k) => ({ libelle, couleur: TEINTES[k], de: (k * 45 + 337.5) % 360, a: k * 45 + 22.5 })),
    note: 'Direction de la descente, depuis le nord géographique, sur le relief à 8 m. Sous 5° de pente elle ne veut rien dire : le sol reste gris.',
  },
  altitude: { titre: 'Tranche d’altitude', unite: 'm', classes: [{ libelle: 'dans la tranche', couleur: '#79b8a4', de: 0, a: Infinity }], note: 'Altitudes IGN69.' },
  visible: {
    titre: 'Visible d’ici', unite: '', classes: [{ libelle: 'visible', couleur: '#f0dfa8', de: 1, a: 2 }, { libelle: 'caché', couleur: '#29272a', de: 0, a: 1 }],
    note: 'Depuis le point visé, relief nu : ni arbres, ni bâtiments, ni brume. Rondeur de la Terre et réfraction moyenne comprises. Hors de France, le relief peut manquer et ne rien cacher.',
  },
  ensoleillement: {
    titre: 'Heures au soleil', unite: 'h',
    classes: [
      { libelle: 'moins de 1 h', couleur: '#322a5c', de: 0, a: 1 }, { libelle: '1 à 3 h', couleur: '#64408a', de: 1, a: 3 }, { libelle: '3 à 5 h', couleur: '#a94c80', de: 3, a: 5 },
      { libelle: '5 à 7 h', couleur: '#dd6f54', de: 5, a: 7 }, { libelle: '7 à 9 h', couleur: '#efa842', de: 7, a: 9 }, { libelle: 'plus de 9 h', couleur: '#f6e08c', de: 9, a: Infinity },
    ],
    note: 'Soleil direct possible sur toute la journée affichée, par ciel clair, d’après le relief seul (ni nuages, ni arbres). Hors de France, le relief peut manquer et ne pas faire d’ombre.',
  },
};

export const vec3 = (h: string) => `vec3f(${[1, 3, 5].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255).toFixed(4)).join(', ')})`;
const table = (nom: string, c: Classe[]) => `const ${nom} = array<vec3f, ${c.length}>(${c.map((x) => vec3(x.couleur)).join(', ')});`;
const seuils = (nom: string, c: Classe[]) => `const ${nom} = array<f32, ${c.length}>(${c.map((x) => x.de.toFixed(1)).join(', ')});`;
export const COULEURS_WGSL = [
  table('C_PENTE', LEGENDES.pentes.classes), seuils('S_PENTE', LEGENDES.pentes.classes), table('C_ROSE', LEGENDES.exposition.classes), table('C_ALTITUDE', LEGENDES.altitude.classes),
  table('C_VU', LEGENDES.visible.classes), table('C_HEURES', LEGENDES.ensoleillement.classes), seuils('S_HEURES', LEGENDES.ensoleillement.classes),
].join('\n');
