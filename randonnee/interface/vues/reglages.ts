// Le rythme de marche, ce qui est prêt hors ligne, les limites dites en clair, les sources et leurs licences.
import type { Contexte, Vue } from '../contexte';
import { h, lienVers, memoire } from '../dom';
import { dateLongue, octets } from '../nombres';
import { bloc, bouton, glissiere, note } from './commun';

/** La norme DIN 33466, tout en mètres par heure comme dans parcours/. */
export const DIN = { plat: 4000, montee: 300, descente: 500 };
const TOUCHES: [string, string][] = [['/', 'Chercher'], ['T', 'Tracer'], ['O', 'Ouvrir un GPX'], ['A', 'Où m’abriter ?'], ['C', 'Carte et calques'], ['1 2 3', 'Simple, Éco, Pro'], ['G', 'Ma position'], ['N', 'Nord en haut'], ['F', 'Voir le parcours entier'], ['Ctrl Z', 'Annuler, en traçant'], ['M', 'Suivre les chemins ou non, en traçant'], ['Échap', 'Fermer']];
export function reglages(c: Contexte): Vue {
  const r = c.etat.rythme; let attente = 0;
  const regler = (k: keyof typeof r) => (v: number) => { r[k] = v; memoire.ecrire('rythme', r); clearTimeout(attente); attente = window.setTimeout(() => c.actions.rythme({ ...r }), 200); };
  const rythme = bloc('Rythme de marche', glissiere('Sur le plat', { valeur: r.plat, min: 2000, max: 8000, pas: 500 }, (v) => `${(v / 1000).toLocaleString('fr-FR')}\u202fkm/h`, regler('plat')), glissiere('En montée', { valeur: r.montee, min: 100, max: 1000, pas: 50 }, (v) => `${v}\u202fm/h`, regler('montee')), glissiere('En descente', { valeur: r.descente, min: 200, max: 1500, pas: 50 }, (v) => `${v}\u202fm/h`, regler('descente')),
    note('Départ : la norme des panneaux de sentier, 4 km/h, 300 m/h en montée, 500 m/h en descente. Les pauses ne sont jamais comptées.'), bouton('annuler', 'Revenir à la norme', () => { Object.assign(r, DIN); memoire.ecrire('rythme', r); c.actions.rythme({ ...r }); c.refaire('reglages'); }));
  const zone = h('div', null), pret = bloc('Prêt hors ligne', zone);
  c.services.terrain.prepares().then((l) => {
    if (!l.length) { zone.replaceChildren(note('Aucun parcours préparé. Ouvrez-en un, puis « Hors ligne ».')); return; }
    zone.replaceChildren(h('ul.lignes', null, ...l.map((p) => h('li.avec-geste', null, h('div.ligne', null, h('span.deux', null, h('b', null, p.nom), h('small', null, `Préparé le ${dateLongue(p.le)}`)), h('span.bout', null, h('b', null, octets(p.octets)))), h('button.bouton', { 'aria-label': `Effacer ${p.nom} du hors ligne`, onclick: async () => { if (await c.tenter(() => c.services.terrain.oublierPrepare(p.id), 'Impossible de l’effacer.')) c.refaire('reglages'); } }, 'Effacer')))));
  }).catch(() => zone.replaceChildren(note('Ce navigateur ne permet pas la préparation hors ligne ici.')));
  const source = (nom: string, licence: string, url: string, date = '') => h('li', null, lienVers(url, nom) ?? h('b', null, nom), h('small', null, [licence, date && `données du ${dateLongue(date)}`].filter(Boolean).join(', ')));
  const credits = c.services.donnees.credits.map((x) => source(x.nom, x.licence, x.url, x.date));
  return {
    titre: 'Réglages et sources', cran: 1, corps: [rythme, pret,
      bloc('Ce que cette carte ne sait pas', h('ul.limites', null, ...['La neige, la glace, les éboulements, les ponts emportés.', 'Si un refuge est plein, si une cabane est ouverte, si une source coule.', 'La difficulté technique d’un passage.', 'Les horaires sont des estimations, les prévisions aussi.'].map((t) => h('li', null, t))), note('Gardez une carte papier et prévenez quelqu’un de votre itinéraire.')),
      bloc('Sources', h('ul.sources', null, source('Carte 3D Douar', 'relief LiDAR HD et altitudes de l’IGN, licence ouverte Etalab', 'https://douar.parcelx.fr/commencer/?de=randonnee&utm_source=douar-exemples&utm_medium=sources&utm_campaign=randonnee'), ...credits, source('MET Norway', 'prévisions météo, CC BY 4.0', 'https://api.met.no/'), source('Encode Sans', 'police, licence SIL OFL 1.1', 'https://github.com/thundernixon/Encode-Sans'))),
      h('section.bloc.touches', null, h('h2', null, 'Raccourcis clavier'), h('dl', null, ...TOUCHES.map(([t, n]) => h('div', null, h('dt', null, h('kbd', null, t)), h('dd', null, n)))))],
  };
}
