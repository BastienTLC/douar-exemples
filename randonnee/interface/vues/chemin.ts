// Les quatre lectures du parcours : ce qu'on croise, le temps qu'il fera, les étapes, ce qu'il faut savoir.
import type { Alerte, HeureMeteo, Meteo } from '../../types';
import type { Contexte } from '../contexte';
import { h } from '../dom';
import { distance, duree, entier, heure, heureLe, km, metres, vent } from '../nombres';
import { picto, type Picto } from '../pictos';
import { aCote, glissiere, ligneLieu, note, pourDormir } from './commun';
import { passage } from './lieu';

export function chemin(c: Contexte): HTMLElement[] {
  const a = c.etat.autour; if (!a) return [note('Recherche des refuges et des points d’eau…')];
  const l = [...a.lieux].sort((x, y) => x.abscisse - y.abscisse); if (!l.length) return [note('Aucun refuge, abri ni point d’eau connu le long de ce parcours. Prenez de l’eau au départ.')];
  const eau = l.some((x) => x.lieu.famille === 'eau');
  return [h('ol.lignes.lignes--chemin', null, ...l.map((x) => ligneLieu(c, x.lieu, [x.lieu.famille === 'eau' ? '' : pourDormir(x.lieu), aCote(x.ecart)].filter(Boolean).join(', ') || 'Sur le chemin', [km(x.abscisse), heureLe(passage(c, x.abscisse), c.etat.depart)], { onpointerenter: (e: PointerEvent) => { if (e.pointerType === 'mouse') { c.profil.curseur(x.abscisse); c.actions.curseur(x.abscisse); } }, onpointerleave: (e: PointerEvent) => { if (e.pointerType === 'mouse') { c.profil.curseur(null); c.actions.curseur(null); } } }))), ...(eau ? [] : [note('Aucun point d’eau connu en chemin.')])];
}

const signe = (x: HeureMeteo): Picto => (x.orage ? 'orage' : x.pluie >= 0.1 ? (x.neige ? 'neige' : 'pluie') : x.nuages > 70 ? 'nuages' : x.nuages > 25 ? 'eclaircie' : /night/.test(x.symbole) ? 'lune' : 'soleil');
const ciel = (x: HeureMeteo) => (x.orage ? 'orage' : x.pluie >= 0.1 ? (x.neige ? 'neige' : 'pluie') : x.nuages > 70 ? 'couvert' : x.nuages > 25 ? 'nuages et éclaircies' : 'ciel clair');
const T = (v: number) => `${entier(v)}°`;
export function meteo(c: Contexte): HTMLElement[] {
  const a = c.etat.autour; if (!a) return [note('Lecture de la météo…')];
  const l = a.meteo.filter((m) => m.heures.length); if (!l.length) return [note(c.etat.enLigne ? 'Pas de prévision pour ce jour : elle va jusqu’à 9 jours.' : 'Sans réseau, pas de météo. Lisez-la avant de partir.')];
  return [h('ol.meteo', null, ...l.map((m) => point(c, m))), note('Prévision MET Norway à l’altitude de chaque point, à l’heure où vous y passez. En montagne le temps change vite.')];
}
function point(c: Contexte, m: Meteo) {
  const i = m.heures.reduce((b, x, k) => (Math.abs(x.instant - m.passage) < Math.abs(m.heures[b].instant - m.passage) ? k : b), 0), x = m.heures[i], suite = m.heures.slice(i + 1, i + 5), loin = Math.abs(x.instant - m.passage) > 4 * 3600e3;
  if (loin) return h('li', null, h('div.meteo__ou', null, h('b', null, m.titre), h('small', null, `${metres(m.altitude)}, ${heureLe(m.passage, c.etat.depart)}`)), h('p.note', null, 'Pas encore de prévision pour cette heure.'));
  return h('li', { 'data-orage': x.orage }, h('div.meteo__ou', null, h('b', null, m.titre), h('small', null, `${metres(m.altitude)}, ${heureLe(m.passage, c.etat.depart)}`)),
    h('div.meteo__la', null, picto(signe(x)), h('b', null, T(x.temperature)), h('span', null, ciel(x)[0].toUpperCase() + ciel(x).slice(1), x.pluie >= 0.1 ? `, ${x.pluie.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} mm/h` : ''), h('span.meteo__vent', null, h('i', { style: `transform:rotate(${Math.round(x.ventCap + 180)}deg)`, 'aria-hidden': 'true' }, picto('fleche')), vent(x.vent))),
    suite.length > 0 && h('ol.meteo__suite', null, ...suite.map((s) => h('li', { 'aria-label': `${heure(s.instant)} : ${ciel(s)}, ${T(s.temperature)}` }, h('small', null, heure(s.instant)), picto(signe(s)), h('span', null, T(s.temperature))))));
}

export function etapes(c: Contexte): HTMLElement[] {
  const e = c.etat, liste = h('div.attend', { 'aria-live': 'polite' }); let tour = 0, attente = 0;
  const calculer = async () => {
    const n = ++tour; try { const l = await c.actions.etapes(e.heures); if (n !== tour) return; e.etapes = l; c.profil.etapes(l.length > 1 ? l : null); peindre(); } catch { if (n === tour) liste.replaceChildren(note('Le découpage n’a pas abouti.')); }
  };
  const peindre = () => {
    const l = e.etapes; if (!l) { liste.replaceChildren(note('Découpage…')); return; }
    if (l.length < 2) { liste.replaceChildren(note(`Le parcours tient dans une journée de ${e.heures} h.`)); return; }
    liste.replaceChildren(h('ol.etapes', null, ...l.map((x, i) => h('li', null,
      h('button.ligne', { onclick: () => { c.profil.curseur(x.a); c.actions.curseur(x.a); } }, h('b.etapes__jour', null, `J${i + 1}`), h('span.deux', null, h('b', null, i === l.length - 1 ? 'Arrivée' : x.nuit ? x.nuit.nom : 'Pas de toit pour la nuit'), h('small', null, [x.nuit && pourDormir(x.nuit), x.note].filter(Boolean).join('. ') || (i === l.length - 1 ? 'Fin du parcours' : ''))), h('span.bout', null, h('b', null, distance(x.a - x.de)), h('small', null, `${duree(x.duree)}, +${entier(x.monte)}\u202fm`)))))), note('Places à réserver auprès des refuges : la carte ne connaît pas les disponibilités.'));
  };
  peindre(); if (!e.etapes) void calculer();
  return [glissiere('Marche par jour', { valeur: e.heures, min: 3, max: 12, pas: 1 }, (v) => `${v}\u202fh`, (v) => { e.heures = v; clearTimeout(attente); attente = window.setTimeout(() => void calculer(), 180); }), liste];
}

export const ALERTES: Alerte['gravite'][] = ['danger', 'attention', 'info'];
export function alertes(c: Contexte, l: Alerte[]): HTMLElement[] {
  const limites = note('Ces points viennent du tracé, de l’heure et de la météo. Ils ne disent rien de la neige, de l’état des sentiers ni de la difficulté technique.');
  if (!c.etat.autour) return [note('Vérification du parcours…')];
  if (!l.length) return [note('Rien de particulier relevé sur ce parcours.'), limites];
  return [h('ul.alertes', null, ...l.map((a) => { const t = [picto(a.gravite === 'info' ? 'info' : 'alerte'), h('span.deux', null, h('b', null, a.titre), h('span', null, a.texte)), a.abscisse !== undefined && h('small', null, km(a.abscisse))]; return h('li', { 'data-gravite': a.gravite }, a.abscisse === undefined ? h('div.ligne', null, ...t) : h('button.ligne', { onclick: () => { c.profil.curseur(a.abscisse!); c.actions.curseur(a.abscisse!); } }, ...t)); })), limites];
}
