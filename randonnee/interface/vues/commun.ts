// Les pièces dont sont faits les écrans.
import type { Lieu } from '../../types';
import type { Contexte } from '../contexte';
import { h } from '../dom';
import { distance, pluriel, type Mesuree } from '../nombres';
import { nature } from '../noms';
import { picto, repere, type Picto } from '../pictos';

export const bouton = (signe: Picto | null, nom: string, onclick: () => void, classe = 'bouton') => { const b = h('button', { onclick }, signe && picto(signe), h('span', null, nom)); b.className = classe; return b; };
/** Un outil : le signe, et son nom dessous. */
export const outil = (signe: Picto, nom: string, onclick: () => void, a: Record<string, unknown> = {}) => h('button.geste', { onclick, ...a }, picto(signe), h('span', null, nom));
/** Une grandeur : son nom, sa valeur, son unité plus petite. */
export function chiffre(nom: string, [v, u]: Mesuree, a: Record<string, unknown> = {}) { return h('div', a, h('dt', null, nom), h('dd', null, h('b', null, v), u && h('small', null, u))); }
export function ecrire(e: Element, [v, u]: Mesuree) {
  const dd = e.querySelector('dd')!, b = dd.querySelector('b')!; if (b.textContent !== v) { b.textContent = v; e.toggleAttribute('data-long', v.length + (u ? 2 : 0) > 7); }
  let s = dd.querySelector('small'); if (u && !s) { s = h('small'); dd.append(s); } if (s && s.textContent !== u) s.textContent = u;
}
export const bloc = (titre: string, ...n: (Node | string | false | null)[]) => h('section.bloc', null, h('h2', null, titre), ...n);
export const note = (t: string) => h('p.note', null, t);

/** Une coche en toutes lettres : la ligne entière se touche. */
export function coche(nom: string, valeur: boolean, change: (v: boolean) => void, aide?: string, signe?: Node) {
  const i = h('input', { type: 'checkbox', role: 'switch', checked: valeur, onchange: () => change(i.checked) });
  return h('label.coche', null, signe, h('span.deux', null, h('span', null, nom), aide && h('small', null, aide)), i);
}
/** Un choix parmi quelques-uns, en réglette. */
export function choix(nom: string, l: { id: string; nom: string }[], valeur: string, change: (id: string) => void, a: Record<string, unknown> = {}) {
  const r = h('div.reglette', { role: 'radiogroup', 'aria-label': nom, ...a });
  const mettre = (id: string, foc = false) => { for (const b of r.children as Iterable<HTMLElement>) { const la = b.dataset.id === id; b.setAttribute('aria-checked', String(la)); b.tabIndex = la ? 0 : -1; if (la && foc) b.focus(); } };
  r.append(...l.map((x) => h('button', { role: 'radio', 'data-id': x.id, onclick: () => { mettre(x.id); change(x.id); } }, x.nom)));
  r.addEventListener('keydown', (e) => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); const i = l.findIndex((x) => x.id === (document.activeElement as HTMLElement).dataset.id), n = l[(i + d + l.length) % l.length]; mettre(n.id, true); change(n.id); });
  mettre(l.some((x) => x.id === valeur) ? valeur : l[0]?.id); return r;
}
/** Une glissière qui dit sa valeur pendant qu'on la tire. */
export function glissiere(nom: string, o: { valeur: number; min: number; max: number; pas: number }, dire: (v: number) => string, change: (v: number) => void, aide?: string) {
  const dit = h('output', null, dire(o.valeur)), i = h('input', { type: 'range', min: o.min, max: o.max, step: o.pas, 'aria-label': nom });
  const peindre = () => { const v = Number(i.value); dit.textContent = dire(v); i.setAttribute('aria-valuetext', dire(v)); i.style.setProperty('--part', `${((v - o.min) / (o.max - o.min || 1)) * 100}%`); return v; };
  i.value = String(o.valeur); peindre(); i.addEventListener('input', () => change(peindre()));
  return h('div.glissiere', null, h('span.glissiere__nom', null, nom), dit, i, aide && h('small', null, aide));
}
/** Une ligne de lieu. `droite` : ce qui se lit au bout (temps, distance). */
export function ligneLieu(c: Contexte, l: Lieu, detail: string, droite: [string, string?], a: Record<string, unknown> = {}) {
  return h('li', null, h('button.ligne', { onclick: () => c.choisirLieu(l), 'data-etat': l.etat || null, ...a }, repere(l.genre), h('span.deux', null, h('b', null, l.nom), h('small', null, detail)), h('span.bout', null, h('b', null, droite[0]), droite[1] && h('small', null, droite[1]))));
}
/** « Cabane non gardée, 12 places » : ce qui compte pour dormir, et « places inconnues » quand on ne sait pas. */
export const pourDormir = (l: Lieu) => `${nature(l)}${l.famille === 'refuge' || l.famille === 'abri' ? (l.places > 0 ? `, ${pluriel(l.places, 'place')}` : ', places inconnues') : ''}`;
export const aCote = (m: number) => (m < 30 ? '' : `à ${distance(m)} du chemin`);
