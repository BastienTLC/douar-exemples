// Le parcours, la veille : ses chiffres, son profil, ses heures, puis ce qu'on trouve en chemin. Le bouton jaune part.
import type { Contexte, Onglet, Vue } from '../contexte';
import { h } from '../dom';
import { distance, duree, entier, heure, heureLe, jourCourt, longueur, memeJour, type Mesuree } from '../nombres';
import { EFFORTS } from '../noms';
import { picto } from '../pictos';
import { astres } from './calques';
import { ALERTES, alertes, chemin, etapes, meteo } from './chemin';
import { bouton, chiffre, choix, outil } from './commun';

const metre = (v: number): Mesuree => (Number.isFinite(v) ? [entier(v), 'm'] : ['–', '']);
export function parcours(c: Contexte): Vue {
  const e = c.etat, p = e.parcours!, m = e.mesure; if (!m) return { titre: p.nom, sous: 'Calcul du parcours…', corps: [], cran: 1 };
  const vu = Number.isFinite(m.haut) && Number.isFinite(m.bas), monte = vu ? m.monte : NaN;
  const chiffres = h('dl.chiffres', null, chiffre('Distance', longueur(m.longueur)), chiffre('Montée', metre(monte)), chiffre('Descente', metre(vu ? m.descend : NaN)), chiffre('Marche', [duree(m.duree), '']));
  const heures = h('div.heures'); poserHeures();
  function poserHeures() {
    const arrivee = +e.depart + m!.duree * 1000, s = astres(c, e.depart), coucher = s?.coucher ?? null, long = m!.duree > 14 * 3600, tard = !long && !!coucher && arrivee > +coucher;
    const jours = [...Array(10)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() + i); return d; }); if (!jours.some((d) => memeJour(d, e.depart))) jours.unshift(e.depart);
    const jour = h('select', { 'aria-label': 'Jour du départ' }, ...jours.map((d, i) => h('option', { value: i, selected: memeJour(d, e.depart) }, jourCourt(d))));
    const quand = h('input', { type: 'time', 'aria-label': 'Heure du départ', value: `${String(e.depart.getHours()).padStart(2, '0')}:${String(e.depart.getMinutes()).padStart(2, '0')}` });
    const change = () => { const d = new Date(jours[Number(jour.value)]), [a, b] = quand.value.split(':').map(Number); if (!Number.isFinite(a)) return; d.setHours(a, b, 0, 0); c.partirA(d); };
    jour.addEventListener('change', change); quand.addEventListener('change', change);
    heures.replaceChildren(h('div.heures__depart', null, h('span', null, 'Départ'), h('div', null, jour, quand)),
      long ? h('div', null, h('span', null, `À ${e.heures} h par jour`), h('b', null, `${Math.ceil(m!.duree / 3600 / e.heures)} jours`)) : h('div', { 'data-tard': tard }, h('span', null, 'Arrivée'), h('b', null, heureLe(arrivee, e.depart))),
      h('div', null, h('span', null, 'Soleil couché'), h('b', null, heure(coucher))));
    if (tard) heures.append(h('p.avis', { 'data-gravite': 'attention' }, picto('lune'), h('b', null, `Arrivée ${duree((arrivee - +coucher!) / 1000)} après le coucher du soleil.`)));
  }
  const l = [...(e.autour?.alertes ?? [])].sort((a, b) => ALERTES.indexOf(a.gravite) - ALERTES.indexOf(b.gravite)), pire = l[0];
  const contenu = h('div.onglet', { id: 'onglet', role: 'tabpanel' }), dedans = () => contenu.replaceChildren(...(e.onglet === 'meteo' ? meteo(c) : e.onglet === 'etapes' ? etapes(c) : e.onglet === 'alertes' ? alertes(c, l) : chemin(c))); dedans();
  const reglette = choix('Détails du parcours', [{ id: 'chemin', nom: 'En chemin' }, { id: 'meteo', nom: 'Météo' }, { id: 'etapes', nom: 'Étapes' }, { id: 'alertes', nom: l.length ? `À savoir (${l.length})` : 'À savoir' }], e.onglet, (id) => { e.onglet = id as Onglet; dedans(); }, { class: 'reglette onglets', role: 'tablist' });
  for (const b of reglette.children) { b.setAttribute('role', 'tab'); b.setAttribute('aria-controls', 'onglet'); } const suivre = () => { for (const b of reglette.children) b.setAttribute('aria-selected', b.getAttribute('aria-checked') ?? 'false'); }; suivre(); reglette.addEventListener('click', suivre); reglette.addEventListener('keyup', suivre);
  return {
    titre: p.nom, replie: `${distance(m.longueur)}, ${vu ? `+${entier(monte)}\u202fm` : 'altitudes inconnues'}, ${duree(m.duree)}`, sous: `Effort ${EFFORTS[m.effort]}${m.complete ? '' : vu ? ', altitudes incomplètes' : ', temps sans les montées'}`, cran: 1,
    corps: [
      chiffres, c.profil.racine,
      h('div.partir', null, bouton('suite', 'Partir', () => c.partir(), 'poteau'), h('button.carre', { 'aria-label': 'Voir le parcours entier', onclick: () => c.actions.cadrer() }, picto('cadrer'))),
      heures,
      pire && pire.gravite !== 'info' && h('button.avis', { 'data-gravite': pire.gravite, onclick: () => { (reglette.lastElementChild as HTMLElement).click(); reglette.scrollIntoView({ block: 'start' }); } }, picto('alerte'), h('b', null, pire.titre), l.length > 1 && h('span', null, `et ${l.length - 1} autre${l.length > 2 ? 's' : ''}`)),
      reglette, contenu,
      h('div.gestes', null,
        outil(e.garde ? 'garde' : 'garder', e.garde ? 'Gardé' : 'Garder', async () => { if (await c.tenter(() => c.actions.garder(), 'Impossible de garder ce parcours ici.')) { e.garde = true; c.refaire('parcours'); } }, { 'aria-pressed': String(e.garde) }),
        outil('horsLigne', 'Hors ligne', () => void c.tenter(() => c.actions.preparer(), 'La préparation hors ligne n’a pas abouti.')),
        outil('export', 'Exporter GPX', () => void c.tenter(() => c.actions.exporter(), 'Le fichier n’a pas pu être écrit.')), outil('partager', 'Partager', () => void c.tenter(() => c.actions.partager(), 'Le partage n’a pas abouti.')),
        outil('tracer', 'Modifier', () => c.actions.tracer(true)), outil('inverser', 'Inverser', () => c.actions.inverser()), outil('survoler', 'Survoler', () => c.actions.survoler(true)), outil('renommer', 'Renommer', () => renommer(c, p.nom))),
      h('p.note', null, `Marche sans pause, à ${(e.rythme.plat / 1000).toLocaleString('fr-FR')} km/h sur le plat. `, h('button.lien', { onclick: () => c.aller('reglages', 2) }, 'Régler mon rythme')),
    ].filter((x): x is HTMLElement => !!x),
  };
}
/** Le nom se change à sa place, dans l'en-tête. */
function renommer(c: Contexte, nom: string) {
  const titre = document.querySelector('.feuille__titres h1')!, i = h('input.nom', { value: nom, 'aria-label': 'Nom du parcours', maxlength: 200, enterkeyhint: 'done' }); let fini = false;
  const fin = (oui: boolean) => { if (fini) return; fini = true; const n = i.value.trim(); i.replaceWith(titre); if (oui && n && n !== nom) { c.etat.parcours!.nom = n; c.actions.renommer(n); c.etat.garde = false; } c.refaire('parcours'); };
  i.addEventListener('keydown', (e) => { if (e.key === 'Enter') fin(true); if (e.key === 'Escape') { e.stopPropagation(); fin(false); } }); i.addEventListener('blur', () => fin(true));
  titre.replaceWith(i); i.focus(); i.select();
}
