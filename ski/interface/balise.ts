// La balise : le disque de couleur planté au bord des pistes françaises. Dans l'interface, un disque est TOUJOURS une
// piste ; une remontée est une plaque carrée, un bouton un rectangle. La couleur n'est jamais seule : le disque porte
// un numéro ou l'initiale de sa couleur, et le nom de la couleur est écrit à côté.
import { COULEURS, REMONTEES, type Couleur, type Fiche, type Objet, type Piste, type TypeRemontee } from '../types';
import { h, picto, type Picto } from './dom';

export const TEINTES = ['verte', 'bleue', 'rouge', 'noire', 'itineraire'] as const;
const LETTRES = ['V', 'B', 'R', 'N', 'I'], ACTIVITES: Partial<Record<number, [string, Picto]>> = { 1: ['fond', 'fond'], 2: ['rando', 'rando'], 3: ['raquettes', 'raquette'], 4: ['luge', 'luge'] };
const PICTO_REMONTEE: Record<TypeRemontee, Picto> = { 0: 'cabine', 1: 'cabine', 2: 'siege', 3: 'cabine', 4: 'rail', 5: 'teleski', 6: 'teleski', 7: 'tapis' };
const maj = (s: string) => s[0].toUpperCase() + s.slice(1);

/** Hors du ski alpin, la carte teinte par activité : le disque prend la même couleur, et un pictogramme. */
export function disque(couleur: Couleur, contenu?: string, usage = 0): HTMLElement {
  const a = ACTIVITES[usage], e = h('span.disque', { 'data-couleur': a?.[0] ?? TEINTES[couleur as 0] ?? 'inconnue', 'aria-hidden': 'true' });
  e.append(a && !contenu ? picto(a[1]) : contenu || LETTRES[couleur] || '–'); if ((contenu?.length ?? 0) > 2) e.classList.add('disque--serre');
  return e;
}
export const plaque = (type: TypeRemontee) => h('span.plaque', { 'aria-hidden': 'true' }, picto(PICTO_REMONTEE[type]));
/** Un numéro ne tient dans le disque que s'il est court : « 4, 10, 13 » redevient l'initiale. */
const numero = (p: Piste) => (p.ref.length <= 3 && p.usage < 2 ? p.ref : '');
export const insigne = (o: Objet) => (o.sorte === 'piste' ? disque(o.couleur, numero(o), o.usage) : plaque(o.type));
export const insigneTroncon = (o: Objet | undefined) => (o ? insigne(o) : h('span.plaque.plaque--liaison', { 'aria-hidden': 'true' }, picto('suite')));

const SANS_COULEUR = ['Piste', 'Ski de fond', 'Ski de rando', 'Raquettes et piétons', 'Luge', 'Liaison', 'Snowpark', 'Jardin d’enfants'];
/** « Rouge », « Fond, bleue », « Télésiège ». */
export function espece(o: Objet): string {
  if (o.sorte === 'remontee') return maj(REMONTEES[o.type]);
  const c: string | undefined = COULEURS[o.couleur as 0]; return o.usage === 0 ? (o.couleur === 4 ? 'Itinéraire non damé' : c ? maj(c) : 'Couleur inconnue') : SANS_COULEUR[o.usage] + (c && o.usage !== 7 ? `, ${c}` : '');
}
/** Une piste dont le seul nom est son numéro se dit « Piste 12 ». */
export const nomDe = (o: Objet) => (o.sorte === 'piste' && o.ref && o.nom === o.ref ? `${o.usage === 1 ? 'Piste de fond' : 'Piste'} ${o.ref}` : o.nom);

/** La part de chaque couleur, en nombre de pistes nommées. */
export function repartition(c: Fiche['couleurs']): HTMLElement {
  const noms = ['vertes', 'bleues', 'rouges', 'noires'], total = c[0] + c[1] + c[2] + c[3];
  const barre = h('span.repartition', { role: 'img', 'aria-label': total ? c.map((n, i) => `${n} ${noms[i]}`).join(', ') : 'Aucune piste alpine nommée' });
  c.forEach((n, i) => { if (n) { const s = h('i', { 'data-couleur': TEINTES[i] }); s.style.flexGrow = String(n); barre.append(s); } });
  return barre;
}
