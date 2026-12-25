// Le calque de mesure de la carte Pro : sa légende posée sur la carte, et les seuls réglages qui agissent sur lui.
import { LEGENDES, type Legende } from '../modes/pro/legendes';
import type { Option } from '../types';
import { attribut, h, memoire, texte } from './dom';
import { entier } from './nombres';
import { picto } from './pictos';

const valeur = (l: Option[], cle: string) => l.find((o) => o.cle === cle)?.valeur;
const nomDe = (l: Option[], cle: string) => { const o = l.find((x) => x.cle === cle); return o?.sorte === 'choix' ? (o.choix.find((c) => c.id === o.valeur)?.nom ?? '') : ''; };
export const legendeDe = (l: Option[]): Legende | null => (LEGENDES as Record<string, Legende | undefined>)[String(valeur(l, 'calque') ?? '')] ?? null;

/** Ce qui sert au calque choisi. Versants et tranche d'altitude filtrent tous les calques, pas seulement l'exposition
 *  (modes/pro/passe.ts) : les cacher laisserait un filtre actif sans que rien ne le dise. */
export function utiles(l: Option[]): Option[] {
  const calque = valeur(l, 'calque'); if (calque === undefined) return l;
  const colore = calque !== 'aucun', tranche = colore && (calque === 'altitude' || valeur(l, 'filtrer') === true);
  const sert: Record<string, boolean> = { opacite: colore, secteurDe: colore, secteurA: colore && valeur(l, 'secteurDe') !== 'tous', filtrer: colore && calque !== 'altitude', bas: tranche, haut: tranche, fixe: calque === 'visible' };
  return l.filter((o) => sert[o.cle] ?? true);
}
/** « Versants N à E, 2 000 à 2 600 m » : ce qui est écarté du calque ; vide si rien ne l'est. */
function filtre(l: Option[]) {
  const s = valeur(l, 'secteurDe'), a = Number(valeur(l, 'bas')), b = Number(valeur(l, 'haut')), dits: string[] = [];
  if (s !== undefined && s !== 'tous') { const de = nomDe(l, 'secteurDe'), fin = nomDe(l, 'secteurA'); dits.push(de === fin ? `versant ${de}` : `versants ${de} à ${fin}`); }
  if (valeur(l, 'filtrer') === true || valeur(l, 'calque') === 'altitude') dits.push(`${entier(Math.min(a, b))} à ${entier(Math.max(a, b))}\u202fm`);
  const t = dits.join(', '); return t.charAt(0).toUpperCase() + t.slice(1);
}

/** La légende compacte. Toute la pièce est un bouton : ouverte, les seuils ; repliée, les couleurs et le titre. */
export class LegendeCarte {
  private titre = h('b'); private filtre = h('small'); private bande = h('span.mesure__bande', { 'aria-hidden': 'true' }); private lue = h('span.sr');
  readonly racine = h('button.mesure', { hidden: true, onclick: () => this.plier(this.ouverte) }, h('span.mesure__tete', null, this.titre, picto('bas')), this.bande, this.lue, this.filtre);
  private ouverte = memoire.lire('legende', true); private cle = '';
  /** La place prise a changé. */
  constructor(private surTaille: () => void) { this.plier(!this.ouverte, false); }
  private plier(oui: boolean, garder = true) { this.ouverte = !oui; attribut(this.racine, 'aria-expanded', String(!oui)); this.racine.title = oui ? 'Ouvrir la légende' : 'Replier la légende'; if (garder) { memoire.ecrire('legende', !oui); this.surTaille(); } }
  montrer(l: Option[] | null) {
    const m = l && legendeDe(l); this.racine.hidden = !m; if (!m || !l) { this.cle = ''; return; }
    const f = filtre(l), altitude = valeur(l, 'calque') === 'altitude'; texte(this.filtre, altitude ? '' : f);
    if (this.cle !== m.titre) {
      this.cle = m.titre; texte(this.titre, m.titre);
      // Des seuils sous les bords quand les classes se suivent ; sinon le nom de chaque classe sous sa couleur.
      const suite = m.unite === '°' && m.classes[0].de === 30 || m.unite === 'h', u = m.unite === '°' ? '°' : `\u202f${m.unite}`;
      this.bande.toggleAttribute('data-suite', suite);
      this.bande.replaceChildren(...m.classes.map((c) => h('i', { style: `--c:${c.couleur}` }, h('small', null, suite ? (c.de ? c.de + u : '') : c.libelle))));
    }
    if (altitude) { const s = this.bande.querySelector('small'); if (s) texte(s, f); }
    texte(this.lue, ` : ${altitude ? f : m.classes.map((c) => c.libelle).join(', ')}.`);
  }
}
