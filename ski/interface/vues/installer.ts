// Les gestes à faire sur iPhone et iPad, où une page ne peut pas s'installer elle-même.
import type { Vue } from '../contexte';
import { h, picto, type Picto } from '../dom';

const GESTES: [Picto, string, string][] = [
  ['partager', 'Touchez Partager', 'Dans la barre du navigateur, ou dans son menu «\u00a0…\u00a0»'],
  ['ajouter', 'Choisissez «\u00a0Sur l’écran d’accueil\u00a0»', 'Plus bas dans la liste, parfois sous «\u00a0En voir plus\u00a0»'],
  ['valider', 'Touchez Ajouter', 'L’icône Ski rejoint vos applications'],
];
export function installer(): Vue {
  return { titre: 'Installer l’application', sous: 'Trois gestes, sans passer par l’App Store', cran: 1, corps: [
    h('ol.etapes.etapes--gestes', null, GESTES.map(([p, quoi, ou]) => h('li', null, picto(p), h('span.ligne__texte', null, h('b', null, quoi), h('small', null, ou))))),
    // Safari et l'application installée ne partagent pas leur stockage.
    h('p.aide', null, 'Avant de partir skier, ouvrez votre station une fois dans l’application installée : ce que vous y aurez vu se rouvrira sans réseau.'),
  ] };
}
