// Quand la position ne vient pas : pourquoi, et quoi faire. Et l'écran du survol, qui n'a qu'un bouton.
import type { Contexte, Vue } from '../contexte';
import { h, texte } from '../dom';
import { km } from '../nombres';
import { bouton } from './commun';

export function gps(c: Contexte): Vue {
  const refus = c.etat.gps === 'refuse';
  return { titre: refus ? 'Position refusée' : 'Pas de position', cran: 1, corps: [
    h('p', null, refus ? 'Le navigateur n’a pas le droit de lire votre position. Autorisez-la pour ce site dans ses réglages, puis réessayez.' : 'Aucun signal reçu. Allez à découvert, loin d’une paroi ou d’un bâtiment, et attendez une minute.'),
    bouton('ici', 'Réessayer', () => { c.actions.gps(true); c.actions.suivre(true); }, 'bouton fort pleine')] };
}
export function survol(c: Contexte): Vue {
  const ou = h('p.survol__ou'), vivre = () => texte(ou, km(c.etat.survol.abscisse)); vivre();
  return { titre: 'Survol', cran: 0, sansRetour: true, vivre, tete: [h('div.survol', null, h('h1', { tabindex: -1 }, 'Survol'), ou, bouton('arret', 'Arrêter', () => c.actions.survoler(false)))], corps: [c.profil.racine] };
}
