// L'itinéraire : d'où, jusqu'où, avec quelles limites. Le résultat se recalcule à chaque réglage, sans bouton « calculer ».
import type { Objet, Trajet } from '../../types';
import { COULEURS } from '../../types';
import { disque, espece, insigne, insigneTroncon, nomDe } from '../balise';
import type { Contexte, Vue } from '../contexte';
import { distance, duree, entier, h, metres, picto } from '../dom';
import { ligneObjet, regrouper } from '../recherche';

let cote: 'depart' | 'arrivee' = 'depart';
const hors = (c: Contexte) => c.etat.gps === 'loin' || c.etat.gps === 'refuse' || c.etat.gps === 'absent';
export function etapes(c: Contexte, t: Trajet): HTMLElement {
  const s = c.etat.station!;
  return h('ol.etapes', null, t.troncons.map((x) => h('li', null, insigneTroncon(x.i < 0 ? undefined : x.sorte === 'remontee' ? s.remontees[x.i] : s.pistes[x.i]), h('span.ligne__texte', null, h('b', null, x.nom), h('small', null, `${x.sorte === 'remontee' ? 'monter' : x.sorte === 'liaison' ? 'rejoindre' : COULEURS[x.couleur as 0] ?? 'piste'} · ${distance(x.longueur)}${Math.abs(x.denivele) >= 5 ? ` · ${x.denivele < 0 ? '−' : '+'}${entier(Math.abs(x.denivele))}\u202fm` : ''}`)), h('span.ligne__cote', null, h('small', null, duree(x.duree))))));
}
function resultat(c: Contexte): HTMLElement[] {
  const { depart: d, arrivee: a, reglages: r } = c.etat; c.etat.trajet = null;
  if (!d) return [h('p.vide', null, 'D’où partez-vous ?'), h('div.deux', null, h('button.bouton', { onclick: () => { c.etat.depart = 'moi'; c.allumerGps(); c.refaire(); } }, picto('ici'), 'De ma position'), h('button.bouton', { onclick: () => { cote = 'depart'; c.aller('choisir', 2); } }, 'D’une piste'))];
  if (!a) return [h('p.vide', null, 'Choisissez l’arrivée.')];
  if (d === 'moi' && c.etat.gps !== 'actif') return [h('p.vide', { role: 'status' }, hors(c) ? 'Votre position n’est pas utilisable ici. Partez plutôt d’une piste ou d’une remontée.' : 'Recherche de votre position…'), ...(hors(c) ? [h('button.bouton.bouton--large', { onclick: () => { cote = 'depart'; c.aller('choisir', 2); } }, 'Choisir un départ')] : [])];
  const t = c.actions.itineraire(d, a, r); c.etat.trajet = t;
  if (!t || !t.troncons.length) return [h('p.vide', { role: 'status' }, c.actions.raison(d, a, r) || 'Aucun chemin trouvé avec ces limites.')];
  const visite = () => c.survoler(t, `vers ${nomDe(a)}`), direct = d === 'moi';
  return [h('dl.chiffres', { role: 'status' }, [[duree(t.duree), 'environ'], [distance(t.longueur), 'de trajet'], [`−${metres(t.descente)}`, 'à skis'], [`+${metres(t.montee)}`, 'en montée']].map(([v, n]) => h('div', null, h('dt', null, n), h('dd', null, v)))),
    h('div.deux', null, direct && h('button.bouton.fort', { onclick: () => { c.actions.suivre(true); c.aller('guide', 0); } }, 'C’est parti'), h(direct ? 'button.bouton' : 'button.bouton.fort', { onclick: visite }, picto('lecture'), 'Survoler')),
    h('p.aide', null, 'Vérifiez sur place que chaque piste est ouverte.'), etapes(c, t)];
}
export function trajet(c: Contexte): Vue {
  const { depart: d, arrivee: a, reglages: r } = c.etat;
  const bout = (nom: string, o: 'moi' | Objet | null, q: typeof cote) => h('button.bout', { onclick: () => { cote = q; c.aller('choisir', 2); } }, h('small', null, nom), o === 'moi' ? picto('ici') : o ? insigne(o) : h('span.plaque.plaque--vide'), h('b', null, o === 'moi' ? 'Ma position' : o ? nomDe(o) : 'Choisir'));
  const change = () => c.refaire();
  return { titre: 'Itinéraire', sous: a ? `vers ${nomDe(a)}` : '', cran: 1, corps: [
    h('div.bouts', null, bout('De', d, 'depart'), bout('À', a, 'arrivee'), h('button.rond', { 'aria-label': 'Échanger le départ et l’arrivée', disabled: !d || d === 'moi' || !a, onclick: () => { [c.etat.depart, c.etat.arrivee] = [c.etat.arrivee, c.etat.depart as Objet]; change(); } }, picto('echange'))),
    h('div.reglages', null, h('div.niveauMax', { role: 'group', 'aria-label': 'Jamais plus difficile que' }, ([0, 1, 2, 3] as const).map((k) => h('button', { 'aria-pressed': String(r.couleurMax === k), 'aria-label': COULEURS[k], onclick: () => { r.couleurMax = k; change(); } }, disque(k)))),
      h('button.puce', { 'aria-pressed': String(r.sansTeleski), onclick: () => { r.sansTeleski = !r.sansTeleski; change(); } }, 'Sans téléski')),
    ...resultat(c)] };
}
/** Choisir un bout du trajet, dans la liste ou en touchant la carte. */
export function choisir(c: Contexte): Vue {
  const s = c.etat.station!, boite = h('div.liste'), poser = (o: 'moi' | Objet) => { if (cote === 'depart') c.etat.depart = o; else if (o !== 'moi') c.etat.arrivee = o; if (o === 'moi') c.allumerGps(); c.retour(); };
  const montrer = (q: string) => { const l = regrouper(q.trim() ? c.actions.chercherObjet(q.trim()) : [...s.remontees].filter((r) => r.nomme).sort((a, b) => b.debit - a.debit || b.longueur - a.longueur).slice(0, 20)); boite.replaceChildren(...(l.length ? l.slice(0, 30).map((g) => ligneObjet(g, () => poser(g[0]))) : [h('p.vide', { role: 'status' }, 'Rien à ce nom.')])); };
  montrer(''); const autre = cote === 'depart' ? c.etat.arrivee : null;
  return { titre: cote === 'depart' ? 'D’où partez-vous ?' : 'Où allez-vous ?', sous: 'Dans la liste, ou sur la carte', cran: 2, corps: [h('input.champ', { type: 'search', placeholder: 'Piste ou remontée', 'aria-label': 'Piste ou remontée', autocomplete: 'off', autocorrect: 'off', enterkeyhint: 'search', oninput: (e: Event) => montrer((e.target as HTMLInputElement).value) }),
    ...(cote === 'depart' && !hors(c) ? [h('button.ligne', { onclick: () => poser('moi') }, h('span.plaque', { 'aria-hidden': 'true' }, picto('ici')), h('span.ligne__texte', null, h('b', null, 'Ma position'), h('small', null, 'par le GPS du téléphone')))] : []),
    h('h2', null, autre ? `Pour rejoindre ${nomDe(autre)}` : 'Remontées principales'), boite] };
}
/** La carte a désigné un objet pendant `choisir`. */
export function designer(c: Contexte, o: Objet) { if (cote === 'depart') c.etat.depart = o; else c.etat.arrivee = o; }
export function guide(c: Contexte): Vue {
  const t = c.etat.trajet, a = c.etat.arrivee;
  return { titre: t ? `${duree(t.duree)} · ${distance(t.longueur)}` : 'Itinéraire', sous: a ? `jusqu’à ${nomDe(a)}, ${espece(a).toLowerCase()}` : '', cran: 0, outils: [h('button.bouton', { onclick: () => { c.actions.arreterTrajet(); c.base(1); } }, 'Arrêter')], corps: t ? [etapes(c, t)] : [] };
}
