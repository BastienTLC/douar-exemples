// La fiche d'un lieu : ce qu'on y trouve, comment on y va, qui le dit et de quand cela date. Inconnu reste « inconnu ».
import type { Contexte, Vue } from '../contexte';
import { h, lienVers } from '../dom';
import { dateLongue, distance, entier, heureLe, metres } from '../nombres';
import { couche, ETATS, GENRES, SOURCES } from '../noms';
import { picto, repere } from '../pictos';
import { aCote, bouton } from './commun';

export function lieu(c: Contexte): Vue {
  const l = c.etat.lieu!, dort = couche(l), su = (v: boolean | null) => (v === null ? 'inconnu' : v ? 'oui' : 'non'), corps: HTMLElement[] = [];
  const surTrace = c.etat.autour?.lieux.find((x) => x.lieu.id === l.id), ici = c.etat.position;
  const quand = surTrace && c.etat.mesure ? h('p.situe', null, `Sur votre parcours à ${distance(surTrace.abscisse)}, vers ${heureLe(passage(c, surTrace.abscisse), c.etat.depart)}`, aCote(surTrace.ecart) && `, ${aCote(surTrace.ecart)}`, '.') : ici ? h('p.situe', null, `À ${distance(Math.hypot(ici.point[0] - l.x, ici.point[1] - l.y))} de vous, à vol d’oiseau.`) : null;
  if (l.etat) corps.push(h('p.avis', { 'data-gravite': l.etat === 'cle' ? 'attention' : 'danger' }, picto('alerte'), h('b', null, l.etat === 'cle' ? 'Fermé à clé : clé à demander avant de monter.' : `${ETATS[l.etat]}, d’après ${SOURCES[l.source]}.`)));
  if (quand) corps.push(quand);
  corps.push(bouton('suite', 'Y aller', () => void c.tenter(() => c.actions.yAller(l), 'Aucun chemin trouvé jusque-là.'), 'poteau'));
  if (dort) corps.push(h('dl.faits', null, ...([
    ['Places', l.places > 0 ? entier(l.places) : 'inconnu'], ['Poêle', su(l.poele)], ['Eau', su(l.eau)], ['Matelas', su(l.matelas)], ['Couvertures', su(l.couvertures)], ['Latrines', su(l.latrines)],
  ] as const).map(([n, v]) => h('div', { 'data-su': v === 'inconnu' ? 'non' : null }, h('dt', null, n), h('dd', null, v)))));
  const plus = h('div.fiche', { 'aria-live': 'polite' }, h('p.note', null, 'Lecture de la fiche…')); corps.push(plus);
  const source = `Source : ${SOURCES[l.source]}`;
  c.actions.fiche(l).then((f) => {
    if (!plus.isConnected && c.etat.lieu !== l) return;
    if (!f) { plus.replaceChildren(h('p.note', null, dort || l.famille === 'eau' ? `Rien de plus n’est connu. ${source}.` : `${source}.`)); return; }
    const appel = f.telephone.replace(/[^\d+]/g, ''), para = (t: string, x: string) => (x.trim() ? h('section', null, h('h2', null, t), ...x.trim().split(/\n+/).map((s) => h('p', null, s))) : null);
    plus.replaceChildren(...[
      appel.length >= 6 && h('a.bouton', { href: `tel:${appel}` }, picto('telephone'), h('span', null, `Appeler le ${f.telephone}`)),
      para('Ouverture', f.ouverture), para('Accès', f.acces), para('À savoir', f.remarque),
      h('p.note', null, f.majLe ? `Mis à jour le ${dateLongue(f.majLe)}. ` : 'Date de mise à jour inconnue. ', f.credit || source, '. ', ...[f.lien && lienVers(f.lien, 'Fiche complète'), f.site && lienVers(f.site, 'Site du lieu')].filter((x): x is HTMLAnchorElement => !!x).flatMap((a) => [a, ' '])),
    ].filter((x): x is HTMLElement => !!x));
  }).catch(() => plus.replaceChildren(h('p.note', null, `${c.etat.enLigne ? 'La fiche ne s’est pas chargée.' : 'Sans réseau, la fiche complète n’est pas disponible.'} ${source}.`)));
  if (l.famille === 'eau') corps.push(h('p.note', null, 'Une source peut être à sec ou non potable.'));
  return { titre: l.nom, sous: `${l.nomme || l.nom !== GENRES[l.genre] ? `${GENRES[l.genre]}, ` : ''}${Number.isFinite(l.z) ? metres(l.z) : 'altitude inconnue'}`, repere: repere(l.genre), corps, cran: 1 };
}
/** Heure de passage à cette abscisse, au rythme choisi, sans pause (ms). */
export function passage(c: Contexte, abs: number): number {
  const m = c.etat.mesure; if (!m) return NaN; let b = 0, k = m.cum.length - 1; while (k - b > 1) { const i = (b + k) >> 1; if (m.cum[i] <= abs) b = i; else k = i; }
  const f = m.cum[k] > m.cum[b] ? (abs - m.cum[b]) / (m.cum[k] - m.cum[b]) : 0; return +c.etat.depart + (m.temps[b] + (m.temps[k] - m.temps[b]) * Math.max(0, Math.min(1, f))) * 1000;
}
