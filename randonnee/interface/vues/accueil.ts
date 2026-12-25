// L'accueil tient dans l'en-tête de la feuille : la carte d'abord. Tirée, elle montre les parcours gardés.
import type { Contexte, Vue } from '../contexte';
import { h } from '../dom';
import { dateLongue, distance, metres } from '../nombres';
import { picto } from '../pictos';
import { bloc, note, outil } from './commun';

const ORIGINES = { fichier: 'Fichier', trace: 'Tracé ici', itineraire: 'Itinéraire balisé', sortie: 'Sortie faite', lien: 'Reçu par un lien' } as const;

export function accueil(c: Contexte): Vue {
  const gestes = h('div.gestes.gestes--trois', null, outil('tracer', 'Tracer', () => c.actions.tracer(true)), outil('fichier', 'Ouvrir un GPX', () => c.ouvrirFichier()), outil('lecture', 'Enregistrer', () => { c.actions.gps(true); c.actions.suivre(true); c.services.terrain.enregistrer('demarrer'); c.aller('marche', 0); }));
  const liste = h('ul.lignes'), zone = bloc('Mes parcours', liste);
  void remplir();
  async function remplir() {
    let l: Awaited<ReturnType<typeof c.services.parcours.gardes>> = [], prets = new Set<string>();
    try { l = await c.services.parcours.gardes(); } catch { zone.append(note('Ce navigateur ne laisse pas garder de parcours ici.')); return; }
    try { prets = new Set((await c.services.terrain.prepares()).map((p) => p.id)); } catch { /* rien de préparé */ }
    if (!l.length) { zone.append(note('Rien de gardé pour l’instant. Tracez un parcours, ouvrez un GPX ou cherchez un GR.')); return; }
    liste.append(...l.sort((a, b) => b.creeLe - a.creeLe).map((p) => {
      const li = h('li.avec-geste', null,
        h('button.ligne', { onclick: () => void c.tenter(() => c.actions.ouvrirGarde(p.id), `« ${p.nom} » ne s’est pas ouvert.`) }, h('span.deux', null, h('b', null, p.nom), h('small', null, [ORIGINES[p.origine], dateLongue(p.creeLe), prets.has(p.id) && 'prêt hors ligne'].filter(Boolean).join(', '))), h('span.bout', null, h('b', null, distance(p.longueur)), h('small', null, `+${metres(p.monte)}`))),
        h('button.rond', { 'aria-label': `Oublier ${p.nom}`, onclick: () => confirmer(li, p) }, picto('corbeille')));
      return li;
    }));
  }
  function confirmer(li: HTMLElement, p: { id: string; nom: string }) {
    const avant = [...li.childNodes], non = h('button.bouton', { onclick: () => li.replaceChildren(...avant) }, 'Garder');
    li.replaceChildren(h('p.confirme', null, `Oublier « ${p.nom} » ?`), h('span.confirme__choix', null, non, h('button.bouton.danger', { onclick: async () => { if (await c.tenter(() => c.services.parcours.oublier(p.id), 'Impossible de l’oublier.')) c.refaire('accueil'); } }, 'Oublier')));
    non.focus();
  }
  return { titre: 'Randonnée', tete: [gestes], corps: [zone], cran: 0 };
}
