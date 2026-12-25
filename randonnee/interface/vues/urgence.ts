// Urgence : tout est ici, sans réseau. L'appel d'abord, puis ce qu'on dicte, puis ce qu'on fait quand rien ne passe.
import type { Contexte, Vue } from '../contexte';
import { copier, h, lienVers } from '../dom';
import { entier, ilYA, metres } from '../nombres';
import { picto } from '../pictos';
import { bloc, bouton } from './commun';

export function urgence(c: Contexte): Vue {
  const zone = h('div.ou'); let cle = '';
  const vivre = () => {
    const i = c.ici(), p = c.etat.position, k = i ? `${i.sur}|${i.point.map(Math.round)}|${c.etat.gps}|${p ? ilYA(p.instant) : ''}` : c.etat.gps; if (k === cle) return; cle = k;
    const demander = c.etat.gps === 'actif' ? null : bouton('ici', c.etat.gps === 'cherche' ? 'Recherche de la position…' : 'Trouver ma position', () => { c.actions.gps(true); c.actions.suivre(true); });
    if (!i) { zone.replaceChildren(h('p', null, 'Position inconnue.'), ...(demander ? [demander] : [])); return; }
    const o = c.services.terrain.coordonnees(i.point), alt = i.z !== null && Number.isFinite(i.z) ? `${metres(i.z)} d’altitude` : 'altitude inconnue';
    zone.replaceChildren(
      h('p.ou__quoi', { 'data-sur': i.sur ? 'oui' : 'non' }, i.sur && p ? `Votre position, à ${entier(p.precision)} m près, ${ilYA(p.instant)}` : 'Centre de la carte : ce n’est pas forcément là où vous êtes'),
      h('p.ou__degres', null, ...o.degres.split(/,\s+/).map((x) => h('span', null, x))), h('p.ou__alt', null, alt),
      bouton('copier', 'Copier', async () => c.dire((await copier(`${o.degres} (${alt})`)) ? 'Coordonnées copiées.' : 'La copie est refusée ici. Dictez-les.', 'info')),
      h('dl.ou__autres', null, ...([['Degrés, minutes, secondes', o.dms], ['UTM', o.utm], ['Lambert 93', o.lambert]] as const).map(([n, v]) => h('div', null, h('dt', null, n), h('dd', null, v)))), ...(demander ? [demander] : []));
  };
  vivre();
  const geste = (s: 'oui' | 'non', t: string, d: string) => h('div', null, picto(s), h('b', null, t), h('small', null, d));
  return {
    titre: 'Urgence', cran: 2, vivre, corps: [
      h('a.appel', { href: 'tel:112' }, picto('telephone'), h('span', null, h('b', null, 'Appeler le 112'), h('small', null, 'Gratuit, passe par tous les opérateurs'))),
      h('a.bouton.pleine', { href: 'sms:114' }, picto('sms'), h('span', null, 'SMS au 114')), h('p.note', null, 'Le 114 est réservé aux personnes sourdes, malentendantes, ou qui ne peuvent pas parler.'),
      bloc('Où je suis', zone),
      bloc('Quoi dire', h('ol.dire', null, ...['Où vous êtes, et votre altitude', 'Ce qui s’est passé, et quand', 'Combien de blessés, et leur état', 'Le temps sur place : vent, nuages, visibilité', 'Votre numéro. Ne raccrochez pas en premier'].map((t) => h('li', null, t)))),
      bloc('Sans réseau', h('p', null, h('b', null, 'Six signaux par minute'), ', au sifflet ou à la lampe, puis une minute de silence. On recommence. ', h('b', null, 'Trois par minute'), ' : on vous a vu ou entendu.'), h('div.bras', null, geste('oui', 'Oui, à l’aide', 'Les deux bras levés'), geste('non', 'Non, tout va bien', 'Un bras levé, l’autre baissé')), h('p.note', null, 'À l’approche de l’hélicoptère : dos au vent, immobile, rien qui s’envole.')),
      bloc('Avant de partir', h('ul.liens', null, ...[lienVers('https://meteofrance.com/meteo-montagne', 'Bulletins montagne et avalanche, Météo-France'), lienVers('https://vigilance.meteofrance.fr/fr', 'Carte de vigilance, Météo-France')].map((a) => h('li', null, a!)))),
    ],
  };
}
