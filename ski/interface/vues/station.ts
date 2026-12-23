// La station : ses chiffres, puis ses pistes et ses remontées.
import { lireIndex } from '../../donnees/station';
import { COULEURS, type Objet, type Station } from '../../types';
import { disque, repartition } from '../balise';
import type { Contexte, Vue } from '../contexte';
import { departement, entier, h, metres, picto, pluriel } from '../dom';
import { ligneObjet, regrouper } from '../recherche';

const filtre = { slug: '', sorte: 'piste' as 'piste' | 'remontee', couleurs: new Set<number>(), tri: 'nom', texte: '', tout: false };
/** Les pistes et remontées, filtrées sur place : seule la liste se reconstruit. */
function liste(c: Contexte, s: Station): HTMLElement[] {
  if (filtre.slug !== s.slug) Object.assign(filtre, { slug: s.slug, sorte: s.pistes.length ? 'piste' : 'remontee', couleurs: new Set(), texte: '', tout: false });
  const boite = h('div.liste'), nombre = h('p.aide', { role: 'status' });
  const montrer = () => {
    const source: Objet[] = filtre.texte.trim() ? c.actions.chercherObjet(filtre.texte.trim()) : filtre.sorte === 'piste' ? s.pistes : s.remontees;
    const g = regrouper(source.filter((o) => o.sorte === filtre.sorte && (o.nomme || filtre.texte) && (o.sorte === 'remontee' || !filtre.couleurs.size || filtre.couleurs.has(o.couleur))));
    const long = (l: Objet[]) => l.reduce((n, o) => n + o.longueur, 0), raide = (o: Objet) => (o.sorte === 'piste' ? o.penteMax : (o.haut - o.bas) / Math.max(1, o.longueur));
    g.sort((a, b) => (filtre.tri === 'longueur' ? long(b) - long(a) : filtre.tri === 'pente' ? raide(b[0]) - raide(a[0]) : a[0].nom.localeCompare(b[0].nom, 'fr', { numeric: true })));
    const n = filtre.tout ? g.length : 30, muettes = source.filter((o) => o.sorte === filtre.sorte && !o.nomme).length;
    nombre.textContent = g.length ? `${filtre.sorte === 'piste' ? pluriel(g.length, 'piste nommée', 'pistes nommées') : pluriel(g.length, 'remontée')}${muettes && !filtre.texte && !filtre.couleurs.size ? `. ${muettes} autres tracés n’ont pas de nom : touchez-les sur la carte.` : ''}` : 'Rien ne correspond.';
    boite.replaceChildren(...g.slice(0, n).map((l) => ligneObjet(l, () => c.choisir(l[0]))), ...(g.length > n ? [h('button.bouton', { onclick: () => { filtre.tout = true; montrer(); } }, `Voir les ${g.length}`)] : []));
  };
  const champ = h('input.champ', { type: 'search', placeholder: 'Un nom', 'aria-label': 'Filtrer par nom', value: filtre.texte, autocomplete: 'off', autocorrect: 'off', enterkeyhint: 'done', oninput: (e: Event) => { filtre.texte = (e.target as HTMLInputElement).value; montrer(); } });
  const tri = h('select.champ', { 'aria-label': 'Trier', onchange: (e: Event) => { filtre.tri = (e.target as HTMLSelectElement).value; montrer(); } }, [['nom', 'Par nom'], ['longueur', 'Plus longues'], ['pente', 'Plus raides']].map(([v, t]) => h('option', { value: v, selected: v === filtre.tri }, t)));
  const couleurs = h('div.filtres', { role: 'group', 'aria-label': 'Filtrer par couleur' }, ([0, 1, 2, 3] as const).filter((k) => s.couleurs[k]).map((k) => h('button.filtre', { 'aria-pressed': String(filtre.couleurs.has(k)), 'aria-label': `${s.couleurs[k]} ${COULEURS[k]}${s.couleurs[k] > 1 ? 's' : ''}`, onclick: (e: Event) => { const b = e.currentTarget as HTMLElement, on = !filtre.couleurs.delete(k); if (on) filtre.couleurs.add(k); b.setAttribute('aria-pressed', String(on)); montrer(); } }, disque(k), h('b', null, s.couleurs[k]), h('small', null, `${COULEURS[k]}${s.couleurs[k] > 1 ? 's' : ''}`))));
  couleurs.hidden = filtre.sorte !== 'piste';
  const onglet = (v: 'piste' | 'remontee', nom: string) => h('button', { 'aria-pressed': String(filtre.sorte === v), onclick: (e: Event) => { filtre.sorte = v; filtre.tout = false; for (const b of (e.currentTarget as HTMLElement).parentElement!.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); couleurs.hidden = v !== 'piste'; montrer(); } }, nom);
  montrer();
  return [...(s.pistes.length && s.remontees.length ? [h('div.onglets', { role: 'group', 'aria-label': 'Que lister' }, onglet('piste', 'Pistes'), onglet('remontee', `Remontées (${s.remontees.length})`))] : []), couleurs, h('div.deux', null, champ, tri), nombre, boite];
}

/** « www.courchevel.com » : une adresse, seulement si c'en est une. */
export function siteDe(s: Station) { try { const u = new URL(s.site); return /^https?:$/.test(u.protocol) ? u : null; } catch { return null; } }
export function station(c: Contexte): Vue {
  const s = c.etat.station!, site = siteDe(s), domaine = h('div.liste');
  if (s.dans.length) lireIndex().then((l) => domaine.replaceChildren(...l.filter((f) => s.dans.includes(f.slug)).map((f) => h('button.bouton.bouton--large', { onclick: () => c.ouvrirStation(f) }, `Voir tout ${f.nom}`, h('small', null, `${entier(f.km)}\u202fkm`)))), () => {});
  const chiffre = (v: string, nom: string) => h('div', null, h('dt', null, nom), h('dd', null, v));
  return {
    titre: s.nom, sous: `${departement(s.dep)} · ${entier(s.alt[0])} à ${entier(s.alt[1])}\u202fm`, cran: 1,
    outils: [h('button.rond', { 'aria-label': 'Voir toute la station', onclick: () => c.actions.vueEnsemble() }, picto('ensemble'))],
    corps: [
      h('dl.chiffres', null, s.km > 0 && chiffre(`${entier(s.km)}\u202fkm`, 'de pistes'), s.fond > 0 && chiffre(`${entier(s.fond)}\u202fkm`, 'de fond'), s.rm > 0 && chiffre(entier(s.rm), 'remontées'), chiffre(metres(s.alt[1] - s.alt[0]), 'de dénivelé')),
      ...(s.km > 0 ? [repartition(s.couleurs)] : []),
      h('section', null, h('h2', null, 'Pistes et remontées'),
        h('p.note', null, picto('alerte'), h('span', null, 'Ces données ne disent pas ce qui est ouvert aujourd’hui. ', site ? h('a', { href: site.href, target: '_blank', rel: 'noopener' }, `Voir ${site.host.replace(/^www\./, '')}`) : 'Demandez à la station.')),
        ...liste(c, s)),
      domaine,
      h('button.bouton.bouton--large', { onclick: () => c.aller('sortie') }, 'Ma sortie', h('small', null, c.etat.sortie && !c.etat.sortie.fin ? 'en cours' : 'vitesse, dénivelé, GPX')),
      h('div.liens', null, h('button.lien', { onclick: () => c.aller('accueil', 2) }, 'Changer de station'), h('a.lien', { href: 'https://meteofrance.com/meteo-montagne', target: '_blank', rel: 'noopener' }, 'Météo et avalanches'), h('button.lien', { onclick: () => c.aller('sources', 2) }, 'Sources et limites')),
    ],
  };
}
