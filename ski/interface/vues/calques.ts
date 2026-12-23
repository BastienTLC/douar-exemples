// Ce que montre la carte : couleurs, usages, pentes, neige qui tombe, heure du jour, mode sobre.
import type { Aspect } from '../../types';
import { COULEURS } from '../../types';
import { disque } from '../balise';
import type { Contexte, Vue } from '../contexte';
import { h, picto } from '../dom';
import { nomSeuil } from '../profil';

/** Usages montrés ensemble : « alpin » compte aussi liaisons, snowparks et jardins d'enfants (rangs de USAGES). */
const USAGES: [string, number, number][] = [['Alpin', 0b11100001, 0], ['Fond', 0b10, 1], ['Rando', 0b100, 2], ['Raquettes', 0b1000, 3], ['Luge', 0b10000, 4]];
export type Vus = Pick<Aspect, 'couleurs' | 'usages' | 'neige' | 'pentes' | 'sobre'> & { heure: number };
const dire = (v: number) => `${Math.floor(v)}\u202fh\u202f${String(Math.round((v % 1) * 60)).padStart(2, '0')}`;

export function calques(c: Contexte, v: Vus): Vue {
  const bit = (cle: 'couleurs' | 'usages', masque: number) => (e: Event) => { v[cle] = v[cle] & masque ? v[cle] & ~masque : v[cle] | masque; (e.currentTarget as HTMLElement).setAttribute('aria-pressed', String(!!(v[cle] & masque))); c.actions.aspect({ [cle]: v[cle] }); };
  const bascule = (nom: string, aide: string, oui: boolean, faire: (b: boolean) => void) => h('label.bascule', null, h('span', null, nom, h('small', null, aide)), h('input', { type: 'checkbox', role: 'switch', checked: oui, onchange: (e: Event) => faire((e.target as HTMLInputElement).checked) }));
  const legende = h('div.legende', { hidden: !v.pentes }, h('ul', null, [3, 4, 5, 6].map((i) => h('li', null, h('i', { 'data-seuil': i }), nomSeuil(i)))), h('p.note', null, picto('alerte'), h('span', null, 'Une pente raide n’est pas un risque mesuré, et une pente douce peut être sous une avalanche. ', h('a', { href: 'https://meteofrance.com/meteo-montagne', target: '_blank', rel: 'noopener' }, 'Lire le bulletin de Météo-France'))));
  const dit = h('b', null, dire(v.heure)), curseur = h('input', { type: 'range', min: 6, max: 22, step: 0.25, value: v.heure, 'aria-label': 'Heure du jour', 'aria-valuetext': dire(v.heure), oninput: (e: Event) => mettre(+(e.target as HTMLInputElement).value) });
  const mettre = (x: number) => { v.heure = x; dit.textContent = dire(x); curseur.setAttribute('aria-valuetext', dire(x)); c.heure(x); };
  return { titre: 'Affichage', sous: 'Ce que montre la carte', cran: 1, corps: [
    h('h2', null, 'Couleurs'), h('div.filtres.filtres--cinq', { role: 'group', 'aria-label': 'Couleurs affichées' }, ([0, 1, 2, 3, 4] as const).map((k) => h('button.filtre', { 'aria-pressed': String(!!(v.couleurs & (1 << k))), onclick: bit('couleurs', 1 << k) }, disque(k), h('small', null, k === 4 ? 'itinér.' : COULEURS[k])))),
    h('h2', null, 'Activités'), h('div.puces.puces--plis', { role: 'group', 'aria-label': 'Activités affichées' }, USAGES.map(([nom, m, u]) => h('button.puce', { 'aria-pressed': String(!!(v.usages & m)), onclick: bit('usages', m) }, u > 0 && disque(-1, '', u), nom))),
    bascule('Pentes de plus de 30°', 'là où une avalanche peut partir', v.pentes, (b) => { v.pentes = b; legende.hidden = !b; c.actions.aspect({ pentes: b }); }), legende,
    h('label.heure', null, h('span', null, 'Heure du jour', dit), curseur), h('button.lien', { onclick: () => { const d = new Date(), x = Math.min(22, Math.max(6, d.getHours() + Math.round(d.getMinutes() / 15) / 4)); curseur.value = String(x); mettre(x); } }, 'Maintenant'),
    bascule('Neige qui tombe', 'pour l’ambiance, sans rapport avec la météo', v.neige > 0, (b) => { v.neige = b ? 0.6 : 0; c.actions.aspect({ neige: v.neige }); }),
    bascule('Économiser la batterie', 'plus rien ne bouge tout seul', v.sobre, (b) => { v.sobre = b; c.actions.aspect({ sobre: b }); }),
  ] };
}
