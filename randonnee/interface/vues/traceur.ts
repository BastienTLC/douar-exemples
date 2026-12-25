// Le traceur : une phrase, les chiffres en direct, et une barre d'outils au pouce, visible même feuille baissée.
import type { Traceur } from '../../types';
import type { Contexte, Vue } from '../contexte';
import { attribut, h, texte } from '../dom';
import { duree, entier, longueur } from '../nombres';
import { picto } from '../pictos';
import { bouton, chiffre, ecrire, outil } from './commun';

const PHRASES: Record<Exclude<Traceur['etat'], 'pret'>, string> = { cherche: 'Recherche du chemin…', 'sans-chemin': 'Aucun chemin trouvé ici : ligne droite.', 'hors-ligne': 'Sans réseau, le tracé va tout droit.' };
export function traceur(c: Contexte): Vue {
  const t = c.etat.traceur!, dit = h('p.traceur__dit', { role: 'status' }), fin = bouton('valider', 'Terminer', () => terminer(), 'bouton fort') as HTMLButtonElement;
  const D = chiffre('Distance', ['0', 'km']), M = chiffre('Montée', ['0', 'm']), B = chiffre('Descente', ['0', 'm']), H = chiffre('Marche', ['–', '']);
  const aimant = outil('aimant', 'Chemins', () => { t.aimant = !t.aimant; vivre(); }, { title: 'Suivre les chemins, ou aller tout droit (M)' });
  const annuler = outil('annuler', 'Annuler', () => t.annuler()), refaire = outil('refaire', 'Refaire', () => t.refaire()), boucle = outil('boucle', 'Boucle', () => void c.tenter(() => t.boucler(), 'Le retour au départ n’a pas été trouvé.'), { title: 'Revenir au départ' });
  const ar = outil('allerRetour', 'Retour', () => t.allerRetour(), { title: 'Revenir par le même chemin' }), effacer = outil('corbeille', 'Effacer', () => { t.effacer(); c.dire('Tracé effacé. « Annuler » le rend.'); });
  // Abandonner perd le tracé : on le redemande dès qu'il existe.
  const haut = h('div.traceur__haut'), quitter = () => c.actions.tracer(false), barre = () => haut.replaceChildren(h('button.rond', { 'aria-label': 'Abandonner le tracé', onclick: () => (t.points.length < 2 ? quitter() : demander()) }, picto('fermer')), dit, fin);
  const demander = () => { const non = bouton(null, 'Non', barre); haut.replaceChildren(h('p.traceur__dit', null, 'Abandonner ce tracé ?'), non, bouton(null, 'Oui', quitter, 'bouton danger')); non.focus({ preventScroll: true }); };
  const terminer = () => { if (t.points.length < 2) c.dire('Posez au moins deux points.'); else c.actions.tracer(false, true); };
  const vivre = () => {
    const n = t.points.length, m = c.etat.mesureTrace, deux = n > 1;
    texte(dit, t.etat !== 'pret' ? PHRASES[t.etat] : n === 0 ? 'Touchez la carte pour poser le départ.' : !t.aimant ? 'Lignes droites, hors des chemins.' : n === 1 ? 'Touchez plus loin : la ligne suit les chemins.' : 'Continuez ou glissez un point.');
    dit.dataset.etat = t.etat; attribut(aimant, 'aria-pressed', String(t.aimant));
    annuler.disabled = !t.peutAnnuler; refaire.disabled = !t.peutRefaire; boucle.disabled = ar.disabled = !deux; effacer.disabled = !n; fin.disabled = !deux;
    ecrire(D, longueur(m?.longueur ?? 0)); ecrire(M, [m ? entier(m.monte) : '0', 'm']); ecrire(B, [m ? entier(m.descend) : '0', 'm']); ecrire(H, [m ? duree(m.duree) : '–', '']);
  };
  vivre(); barre();
  return {
    titre: 'Tracer', cran: 0, vivre, sansRetour: true,
    tete: [h('div.traceur', null, haut, h('dl.chiffres', null, D, M, B, H), h('div.gestes.gestes--six', { role: 'toolbar', 'aria-label': 'Outils de tracé' }, aimant, annuler, refaire, boucle, ar, effacer))],
    corps: [c.profil.racine],
  };
}
