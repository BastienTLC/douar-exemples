// La fiche d'une piste ou d'une remontée. Ne dit que ce que les données savent : un champ inconnu ne s'affiche pas.
import type { Objet } from '../../types';
import { espece, insigne, nomDe } from '../balise';
import type { Contexte, Vue } from '../contexte';
import { degres, distance, duree, entier, h, metres, picto } from '../dom';
import { profil } from '../profil';

export function objet(c: Contexte): Vue {
  const o = c.etat.choix!, s = c.etat.station!, chiffre = (v: string, nom: string) => h('div', null, h('dt', null, nom), h('dd', null, v));
  const actions = h('div.deux', null, h('button.bouton.fort', { onclick: () => { c.etat.arrivee = o; if (c.etat.depart === o) c.etat.depart = null; if (!c.etat.depart && c.etat.gps === 'actif') c.etat.depart = 'moi'; c.aller('trajet'); } }, 'Y aller'),
    h('button.bouton', { onclick: () => c.survoler(o, nomDe(o)) }, picto('lecture'), o.sorte === 'piste' ? (o.usage === 0 || o.usage === 4 ? 'Descendre' : 'Parcourir') : 'Monter'));
  if (o.sorte === 'remontee') return { titre: nomDe(o), sous: espece(o), insigne: insigne(o), cran: 1, corps: [actions,
    h('dl.chiffres', null, chiffre(distance(o.longueur), 'de long'), chiffre(`+${metres(o.haut - o.bas)}`, 'de dénivelé'), o.duree > 0 && chiffre(duree(o.duree * 60), 'de montée')),
    h('dl.faits', null, h('div', null, h('dt', null, 'Départ'), h('dd', null, metres(o.bas))), h('div', null, h('dt', null, 'Arrivée'), h('dd', null, metres(o.haut))), o.places > 0 && h('div', null, h('dt', null, 'Places'), h('dd', null, `${entier(o.places)} par ${o.type === 2 ? 'siège' : o.type >= 5 ? 'agrès' : 'cabine'}`)), o.debit > 0 && h('div', null, h('dt', null, 'Débit'), h('dd', null, `${entier(o.debit)} personnes par heure`)))] };
  // Une piste coupée en tronçons par les carrefours : on passe de l'un à l'autre, du haut vers le bas.
  const freres: Objet[] = o.nomme ? s.pistes.filter((p) => p.nom === o.nom && p.couleur === o.couleur && p.usage === o.usage).sort((a, b) => b.haut - a.haut) : [o], rang = freres.indexOf(o), voisin = (d: number, nom: string, ic: 'retour' | 'suite') => h('button.rond', { 'aria-label': nom, disabled: !freres[rang + d], onclick: () => c.choisir(freres[rang + d]) }, picto(ic));
  const plus = [o.damee && 'Damée', o.eclairee && 'Éclairée le soir', o.canons && 'Enneigeurs', o.couleur === 4 && 'Balisée, non damée'].filter(Boolean) as string[];
  return { titre: nomDe(o), sous: espece(o), insigne: insigne(o), cran: 1, corps: [actions,
    ...(freres.length > 1 ? [h('div.troncons', null, voisin(-1, 'Tronçon plus haut', 'retour'), h('span', { role: 'status' }, `Tronçon ${rang + 1} sur ${freres.length}`), voisin(1, 'Tronçon plus bas', 'suite'))] : []),
    h('dl.chiffres', null, chiffre(distance(o.longueur), 'de long'), chiffre(`${o.usage === 0 ? '−' : ''}${metres(o.haut - o.bas)}`, 'de dénivelé'), chiffre(degres(o.pente), 'en moyenne'), chiffre(degres(o.penteMax), 'au plus raide')),
    profil(o), ...(plus.length ? [h('p.mentions', null, plus.join(' · '))] : [])] };
}
