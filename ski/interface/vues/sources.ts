// D'où viennent les données, et ce qu'elles ne disent pas.
import type { Vue } from '../contexte';
import { h } from '../dom';

const SOURCES: [string, string, string][] = [
  ['Relief, bâtiments, forêts', 'IGN', 'https://geoservices.ign.fr/'],
  ['Pistes et remontées', '© contributeurs OpenStreetMap, via OpenSkiMap (ODbL)', 'https://openskimap.org/'],
  ['Carte 3D', 'Douar', 'https://douar.parcelx.fr/'],
];
export function sources(): Vue {
  return { titre: 'Sources et limites', cran: 2, corps: [
    h('dl.sources', null, SOURCES.map(([quoi, qui, ou]) => h('div', null, h('dt', null, quoi), h('dd', null, h('a', { href: ou, target: '_blank', rel: 'noopener' }, qui))))),
    h('h2', null, 'À savoir sur les pistes'),
    h('ul.points', null, ['L’ouverture des pistes et des remontées n’est pas connue ici.', 'Les tracés sont relevés par des bénévoles : un nom ou une couleur peut manquer ou avoir changé.', 'L’itinéraire est une aide. Le balisage sur place et les pisteurs passent avant.', 'Hors des pistes, lisez le bulletin d’avalanche et ne partez pas seul.'].map((t) => h('li', null, t))),
    h('p.phrase', null, 'Secours en montagne : ', h('a.appel', { href: 'tel:112' }, '112')),
  ] };
}
