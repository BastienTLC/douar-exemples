// Ce que la page dit d'elle-même : à celle qui l'affiche dans un cadre, et à l'utilisateur quand la carte ne vient pas.
import { h } from './dom';
import { picto } from './pictos';

/** Dit à la page parente (le site Douar montre l'exemple dans un cadre) que l'application est là, ou ne démarrera pas. */
export function annoncer(etat: 'pret' | 'erreur') { if (window.parent !== window) window.parent.postMessage({ source: 'douar-exemple', etat }, '*'); }

/** Les pannes prévues, à passer à `panne(...PANNES.webgpu)`. */
export const PANNES = {
  webgpu: ['Ce navigateur ne peut pas dessiner la carte', 'La montagne est calculée par la puce graphique, avec WebGPU. Il faut Chrome ou Edge à jour (ordinateur, Android 12 et plus), ou Safari 26 sur iPhone, iPad et Mac.'],
  cle: ['La carte est refusée', 'La clé d’accès à la carte manque, a expiré ou ne vaut pas pour cette adresse. Rechargez la page ; si cela dure, le problème vient de nous.'],
  reseau: ['Pas de réseau', 'Le relief se télécharge à la première visite. Cherchez du réseau puis réessayez, ou ouvrez un parcours préparé hors ligne.'],
} as const satisfies Record<string, readonly [string, string]>;

/** La carte manque, mais l'urgence reste à portée. */
export function ecranPanne(titre: string, texte: string, urgence: () => void): HTMLElement {
  return h('section.panne', { role: 'alert' }, h('h1', { tabindex: -1 }, titre), h('p', null, texte), h('button.bouton.fort', { onclick: () => location.reload() }, 'Réessayer'), h('button.bouton', { onclick: urgence }, picto('telephone'), h('span', null, 'Urgence')));
}
