// En marche : quatre nombres lisibles à bout de bras, deux gros boutons. Le reste est dessous, feuille tirée.
import type { Contexte, Vue } from '../contexte';
import { h } from '../dom';
import { distance, duree, entier, heure, heureLe, kmh, longueur, type Mesuree } from '../nombres';
import { bloc, bouton, chiffre, coche, ecrire, ligneLieu, note, outil, pourDormir } from './commun';

const metre = (v: number | null | undefined): Mesuree => (typeof v === 'number' && Number.isFinite(v) ? [entier(v), 'm'] : ['–', '']);
export function marche(c: Contexte): Vue {
  const e = c.etat, guide = !!e.guidage || !!e.parcours;
  const [A, B, C, D] = guide ? [chiffre('Reste', ['–', '']), chiffre('Monte encore', ['–', '']), chiffre('Arrivée', ['–', '']), chiffre('Écart à la trace', ['–', ''])] : [chiffre('Distance', ['–', '']), chiffre('Montée', ['–', '']), chiffre('Durée', ['–', '']), chiffre('Altitude', ['–', ''])];
  const tableau = h('dl.tableau', null, A, B, C, D);
  const pause = h('div.marche__boutons'), barre = () => pause.replaceChildren(
    e.sortie && !e.sortie.fin ? (e.sortie.pause ? bouton('lecture', 'Reprendre', () => c.services.terrain.enregistrer('reprendre')) : bouton('pause', 'Pause', () => c.services.terrain.enregistrer('pause'))) : bouton('lecture', 'Enregistrer', () => c.services.terrain.enregistrer('demarrer')),
    bouton('arret', 'Arrêter', () => { pause.replaceChildren(bouton(null, 'Continuer', barre), bouton('arret', 'Oui, arrêter', () => c.arreter(), 'bouton danger')); (pause.firstChild as HTMLElement).focus({ preventScroll: true }); }));
  const plus = { bas: chiffre('Descend encore', ['–', '']), alt: chiffre('Altitude', ['–', '']), vit: chiffre('Vitesse', ['–', '']), pre: chiffre('Précision', ['–', '']) }, fait = { d: chiffre('Parcouru', ['–', '']), m: chiffre('Monté', ['–', '']), t: chiffre('En marche', ['–', '']) };
  const suite = h('ol.lignes.lignes--grandes'), blocSuite = bloc('Devant vous', suite), blocFait = bloc('Votre sortie', h('dl.chiffres', null, fait.d, fait.m, fait.t)); let cle = '', clePause = '';
  const vivre = () => {
    const g = e.guidage, p = e.position, s = e.sortie, k = `${!!s}${s?.pause}${s?.fin}`; if (k !== clePause) { clePause = k; barre(); }
    // Sans position fraîche, ces nombres datent : ils pâlissent.
    tableau.dataset.vieux = String(guide && e.gps !== 'actif');
    if (guide) {
      ecrire(A, g ? longueur(g.reste) : ['–', '']); ecrire(B, metre(g?.resteMonte)); ecrire(C, [g ? (g.dureeReste > 20 * 3600 ? duree(g.dureeReste) : heure(g.arrivee)) : '–', '']); ecrire(D, g ? longueur(g.ecart) : ['–', '']); D.dataset.hors = String(!!g?.horsTrace);
      c.profil.avance(g ? g.abscisse : null);
    } else { ecrire(A, s ? longueur(s.distance) : ['0', 'm']); ecrire(B, metre(s?.monte ?? 0)); ecrire(C, [s ? duree(((s.fin ?? Date.now()) - s.debut) / 1000) : '–', '']); ecrire(D, metre(p?.z)); }
    ecrire(plus.bas, metre(g?.resteDescend)); ecrire(plus.alt, metre(p?.z)); ecrire(plus.vit, [p ? kmh(p.vitesse) : '–', p ? 'km/h' : '']); ecrire(plus.pre, p ? ['± ' + entier(p.precision), 'm'] : ['–', '']);
    blocFait.hidden = !s || !guide; if (s) { ecrire(fait.d, longueur(s.distance)); ecrire(fait.m, metre(s.monte)); ecrire(fait.t, [duree(s.enMouvement), '']); }
    const devant = g ? (e.autour?.lieux ?? []).filter((x) => x.abscisse > g.abscisse + 20).sort((a, b) => a.abscisse - b.abscisse).slice(0, 6) : [], ck = devant.map((x) => x.lieu.id + Math.round((x.abscisse - g!.abscisse) / 100)).join(); blocSuite.hidden = !devant.length;
    if (ck !== cle) { cle = ck; const m = e.mesure, t = (a: number) => { const i = m ? m.cum.findIndex((v) => v >= a) : -1; return i < 0 ? NaN : m!.temps[i]; }; suite.replaceChildren(...devant.map((x) => ligneLieu(c, x.lieu, x.lieu.famille === 'eau' ? 'Eau' : pourDormir(x.lieu), [duree(t(x.abscisse) - t(g!.abscisse)), distance(x.abscisse - g!.abscisse)]))); }
  };
  vivre();
  const reglages = bloc('Pendant la marche', guide && coche('Me prévenir si je m’écarte', e.alerte, (v) => { e.alerte = c.services.terrain.alerte = v; }, 'Vibration et son'), coche('Garder l’écran allumé', e.eveil, (v) => { e.eveil = v; c.services.terrain.eveil(v); }, 'Use la batterie'), bouton('calques', 'Changer de carte', () => c.aller('calques'), 'bouton pleine'));
  return {
    titre: 'En marche', cran: 0, vivre, sansRetour: true, tete: [h('div.marche', null, tableau, pause)],
    corps: [guide && c.profil.racine, h('dl.chiffres', null, ...(guide ? [plus.bas, plus.alt] : []), plus.vit, plus.pre), blocSuite, blocFait, reglages].filter((x): x is HTMLElement => !!x),
  };
}

/** La sortie finie : ce qu'on a fait, et quoi en garder. */
export function bilan(c: Contexte): Vue {
  const s = c.etat.sortie, P = c.services.parcours; if (!s) return { titre: 'Sortie finie', corps: [note('Rien n’a été enregistré.')], cran: 1 };
  const nom = `Sortie du ${new Date(s.debut).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`, p = { id: `sortie-${s.debut}`, nom, ligne: s.ligne, reperes: [], origine: 'sortie' as const, creeLe: s.debut };
  return {
    titre: nom, sous: `De ${heure(s.debut)} à ${heureLe(s.fin ?? Date.now(), s.debut)}`, cran: 1, corps: [
      h('dl.chiffres', null, chiffre('Distance', longueur(s.distance)), chiffre('Montée', metre(s.monte)), chiffre('Descente', metre(s.descend)), chiffre('En marche', [duree(s.enMouvement), ''])),
      s.ligne.length < 6 ? note('Trop peu de points pour garder une trace.') : h('div.gestes.gestes--deux', null, outil('garder', 'Garder la trace', async () => { if (await c.tenter(() => P.garder(p), 'Impossible de garder cette sortie ici.')) { c.dire('Sortie gardée dans Mes parcours.'); c.base(); } }), outil('export', 'Exporter GPX', () => void c.tenter(() => P.exporter(p), 'Le fichier n’a pas pu être écrit.'))),
    ],
  };
}
