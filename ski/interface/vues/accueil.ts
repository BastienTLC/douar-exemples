// L'accueil : on cherche en haut, on reprend une station récente, ou l'on choisit parmi les grandes de chaque massif.
import { lireIndex } from '../../donnees/station';
import type { Fiche } from '../../types';
import { repartition } from '../balise';
import type { Contexte, Vue } from '../contexte';
import { departement, entier, h, memoire, picto } from '../dom';

type Recente = Pick<Fiche, 'slug' | 'nom' | 'dep'>;
export const recentes = () => memoire.lire<Recente[]>('recentes', []);
export function retenir(f: Fiche) { memoire.ecrire('recentes', [{ slug: f.slug, nom: f.nom, dep: f.dep }, ...recentes().filter((r) => r.slug !== f.slug)].slice(0, 5)); }
export function listeRecentes(ouvrir: Contexte['ouvrirStation']): HTMLElement[] {
  const l = recentes(); return l.length ? [h('h2', null, 'Ouvertes récemment'), ...l.map((r) => h('button.ligne', { onclick: () => ouvrir(r) }, h('span.ligne__texte', null, h('b', null, r.nom), h('small', null, departement(r.dep))), h('span.ligne__cote', null, picto('suite'))))] : [];
}

const MASSIFS: [string, string][] = [['Alpes du Nord', '73 74 38'], ['Alpes du Sud', '05 04 06 26 84'], ['Pyrénées', '65 09 66 64 31 11'], ['Jura', '39 25 01'], ['Vosges', '88 68 67 90'], ['Massif central', '63 15 43 48 12 42 03 07 71'], ['Corse', '2A 2B']];
let massif = 0;
export function accueil(c: Contexte): Vue {
  const onglets = h('div.puces', { role: 'group', 'aria-label': 'Massif' }), liste = h('div.liste');
  const peindre = (index: Fiche[]) => {
    // Un domaine relié répète ses stations et pèse lourd : il se trouve par la recherche, ou depuis l'une d'elles.
    const relies = new Set(index.flatMap((f) => f.dans));
    onglets.replaceChildren(...MASSIFS.map(([nom], i) => h('button.puce', { 'aria-pressed': String(i === massif), onclick: (e: Event) => { massif = i; for (const b of onglets.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); montrer(); } }, nom)));
    const montrer = () => liste.replaceChildren(...index.filter((f) => MASSIFS[massif][1].includes(f.dep) && !relies.has(f.slug)).slice(0, 8).map((f) => h('button.ligne', { onclick: () => c.ouvrirStation(f) },
      h('span.ligne__texte', null, h('b', null, f.nom), h('small', null, `${departement(f.dep)} · ${entier(f.alt[0])} à ${entier(f.alt[1])}\u202fm`), f.km > 0 && repartition(f.couleurs)), h('span.ligne__cote', null, h('b', null, entier(f.km || f.fond)), h('small', null, f.km ? 'km' : 'km de fond')))));
    montrer();
  };
  const charger = () => { liste.replaceChildren(h('p.vide', { role: 'status' }, 'Lecture de la liste…')); lireIndex().then(peindre, () => liste.replaceChildren(h('p.vide', { role: 'alert' }, 'La liste des stations n’est pas arrivée.'), h('button.bouton', { onclick: charger }, 'Réessayer'))); };
  charger();
  return { titre: 'Où skiez-vous\u00a0?', sous: 'Près de 300 stations et sites nordiques en France', cran: 1, outils: [c.installation], corps: [...listeRecentes(c.ouvrirStation), h('h2', null, 'Les plus grandes'), onglets, liste, h('button.lien', { onclick: () => c.aller('sources', 2) }, 'Sources et limites')] };
}
