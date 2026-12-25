// La carte : laquelle des trois, ce qu'on y pose, la lumière, les réglages du mode, et la légende.
import type { Famille, Mode, Option } from '../../types';
import type { Contexte, Vue } from '../contexte';
import { h, memoire } from '../dom';
import { heure, lonLat } from '../nombres';
import { FAMILLES, MODES } from '../noms';
import { balise, repereFamille, signe, vignette } from '../pictos';
import { legende } from '../profil';
import { legendeDe, utiles } from '../calque';
import { bloc, choix, coche, glissiere, note } from './commun';

export async function changerMode(c: Contexte, m: Mode) { if (m !== c.etat.mode) await c.tenter(() => c.actions.mode(m), 'Cette carte ne s’est pas ouverte.'); }

export function calques(c: Contexte): Vue {
  const e = c.etat;
  const cartes = h('div.modes', { role: 'radiogroup', 'aria-label': 'Carte' }, ...MODES.map((m) => h('button', { role: 'radio', 'aria-checked': String(m.id === e.mode), onclick: () => void changerMode(c, m.id) }, vignette(m.id), h('b', null, m.nom), h('small', null, m.pour))));
  const poser = (f: Famille, oui: boolean) => { e.familles = oui ? [...e.familles, f] : e.familles.filter((x) => x !== f); memoire.ecrire('familles', e.familles); c.actions.familles(e.familles); };
  const lieux = h('div.familles', null, ...FAMILLES.map((f) => { const b = h('button', { 'aria-pressed': String(e.familles.includes(f.id)), onclick: () => { const oui = !e.familles.includes(f.id); b.setAttribute('aria-pressed', String(oui)); poser(f.id, oui); } }, repereFamille(f.id), h('span', null, f.nom)); return b; }));
  const gr = coche('Sentiers balisés', e.gr, (v) => { e.gr = v; memoire.ecrire('gr', v); c.actions.gr(v); }, 'GR, GR de pays, tours', balise('national'));

  const min = e.lumiere.getHours() * 60 + e.lumiere.getMinutes(), dire = (v: number) => heure(new Date(2000, 0, 1, Math.floor(v / 60), v % 60)), soleil = joursSoleil(c, e.lumiere);
  const lumiere = glissiere('Heure', { valeur: Math.round(min / 10) * 10, min: 0, max: 1430, pas: 10 }, dire, (v) => { const d = new Date(e.lumiere); d.setHours(Math.floor(v / 60), v % 60, 0, 0); c.eclairer(d); }, soleil);
  return {
    titre: 'Carte', corps: [cartes, ...(e.options.length ? [bloc(`Réglages de la carte ${MODES.find((m) => m.id === e.mode)!.nom}`, ...utiles(e.options).flatMap((o) => { const l = o.cle === 'calque' ? legendeDe(e.options) : null; return l ? [reglage(c, o), note(l.note)] : [reglage(c, o)]; }))] : []), bloc('Lieux affichés', lieux, gr), bloc('Soleil et ombres', lumiere),
      bloc('Légende', h('ul.legende', null, ...([['debut', 'Départ'], ['arrivee', 'Arrivée'], ['nuit', 'Nuit prévue']] as const).flatMap(([s, nom]) => { const e = signe(s); return e ? [h('li', null, e, nom)] : []; }), h('li', null, h('i.trait', { 'data-trait': 'trace' }), 'Votre parcours'), h('li', null, h('i.trait', { 'data-trait': 'faite' }), 'Déjà parcouru'), h('li', null, h('i.trait', { 'data-trait': 'gr' }), 'Sentier balisé'), h('li', null, balise('national'), 'GR'), h('li', null, balise('regional'), 'GR de pays'), h('li', null, balise('local'), 'Itinéraire local'), h('li.legende__pente', null, legende(), 'Pente du chemin')))],
    cran: 1,
  };
}
/** « Lever 8:32, coucher 17:28 » là où l'on regarde ; vide si l'endroit est inconnu. */
export function joursSoleil(c: Contexte, jour: Date) {
  const s = astres(c, jour); return s && (s.lever || s.coucher) ? `Lever ${heure(s.lever)}, coucher ${heure(s.coucher)}` : undefined;
}
export function astres(c: Contexte, jour: Date) {
  const l = c.etat.parcours?.ligne, p = l && l.length > 2 ? ([l[l.length - 3], l[l.length - 2]] as [number, number]) : c.etat.centre; if (!p) return null;
  try { return c.services.terrain.soleil(...lonLat(p), jour); } catch { return null; }
}
/** Un réglage du mode, rendu selon sa sorte : le mode n'écrit pas d'interface. */
export function reglage(c: Contexte, o: Option): HTMLElement {
  const dire = (v: number | boolean | string) => c.regler(o.cle, v);
  if (o.sorte === 'coche') return coche(o.nom, o.valeur, dire, o.aide);
  if (o.sorte === 'glissiere') { const dec = (String(o.pas).split('.')[1] ?? '').length; return glissiere(o.nom, o, (v) => `${v.toLocaleString('fr-FR', { minimumFractionDigits: dec, maximumFractionDigits: dec })}${o.unite ? (o.unite === '°' ? '' : '\u202f') + o.unite : ''}`, dire, o.aide); }
  return h('div.reglage', null, h('span', null, o.nom), o.choix.length > 4 ? liste(o, dire) : choix(o.nom, o.choix, o.valeur, dire), o.aide && h('small', null, o.aide));
}
function liste(o: Extract<Option, { sorte: 'choix' }>, dire: (v: string) => void) { const s = h('select', { 'aria-label': o.nom }, ...o.choix.map((x) => h('option', { value: x.id, selected: x.id === o.valeur }, x.nom))); s.addEventListener('change', () => dire(s.value)); return s; }
