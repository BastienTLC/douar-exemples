// Les codes des fichiers figés, partagés par la page et par outils/ : l'ordre fait foi, on n'ajoute qu'à la fin.
import type { Famille, Genre, Lieu } from '../types';

export const GENRES: Genre[] = ['refuge', 'gite', 'cabane', 'bivouac', 'abri', 'grotte', 'source', 'fontaine', 'sommet', 'col', 'belvedere', 'lac', 'cascade', 'passage', 'camping', 'parking', 'gare', 'bus', 'toilettes', 'ravitaillement', 'viaferrata'];
/** Un lac n'est pas une eau à boire, une via ferrata n'est pas un danger du sentier : repères et services. */
export const FAMILLE: Record<Genre, Famille> = {
  refuge: 'refuge', gite: 'refuge', cabane: 'abri', bivouac: 'abri', abri: 'abri', grotte: 'abri', source: 'eau', fontaine: 'eau',
  sommet: 'sommet', belvedere: 'sommet', lac: 'sommet', cascade: 'sommet', col: 'col', passage: 'danger', camping: 'camp',
  parking: 'depart', gare: 'depart', bus: 'depart', toilettes: 'service', ravitaillement: 'service', viaferrata: 'service',
};
/** Le nom de ce qui n'en a pas. */
export const SANS_NOM: Record<Genre, string> = {
  refuge: 'Refuge sans nom', gite: 'Gîte d’étape', cabane: 'Cabane sans nom', bivouac: 'Bivouac sans nom', abri: 'Abri', grotte: 'Abri sous roche', source: 'Source', fontaine: 'Eau potable',
  sommet: 'Sommet sans nom', col: 'Col sans nom', belvedere: 'Point de vue', lac: 'Lac', cascade: 'Cascade', passage: 'Passage équipé', camping: 'Camping', parking: 'Parking', gare: 'Gare', bus: 'Arrêt de bus',
  toilettes: 'Toilettes', ravitaillement: 'Commerce alimentaire', viaferrata: 'Via ferrata',
};
/** Un commerce sans enseigne porte sa sorte : ce n'est pas un nom. */
export const COMMERCES = new Set(['Boulangerie', 'Supermarché', 'Épicerie', 'Magasin général']);
export const ETATS: Lieu['etat'][] = ['', 'ferme', 'detruit', 'cle'];
/** Côté d'une case, m (Lambert 93). */
export const CASE = 40000;
export const cleCase = (x: number, y: number) => `${Math.floor(x / CASE)}_${Math.floor(y / CASE)}`;

/** Une case d'une source, en colonnes. Les colonnes presque vides (z, places, drapeaux) sont des listes [rang, valeur, rang, valeur…]. */
export interface FichierCase {
  /** genres par plages : [genre, combien, genre, combien…] */ g: number[];
  /** x, y depuis le coin de la case, m ; y en différences dans une même plage. */ x: number[]; y: number[]; n: string[];
  /** refuges.info : numéro ; OSM : nœud positif, chemin négatif, relation en texte. */ i: (number | string)[];
  z: number[]; p: number[]; /** base 3 (0 inconnu, 1 non, 2 oui), puis l'état ; 0 omis */ f: number[];
}
export const idFichier = (id: string): number | string => (id[0] === 'w' ? -Number(id.slice(1)) : id[0] === 'o' ? id : Number(id.slice(1)));
export const idLieu = (i: number | string, osm: boolean): string => (typeof i === 'string' ? i : osm ? (i < 0 ? `w${-i}` : `n${i}`) : `r${i}`);
/** Les identifiants triés, tous genres confondus, pour les ranger par tranches. */
export const cleId = (id: string) => Number(id.slice(1)) * 3 + (id[0] === 'w' ? 1 : id[0] === 'o' ? 2 : 0);
const OUI = ['poele', 'eau', 'matelas', 'couvertures', 'latrines'] as const;
export function drapeaux(l: Pick<Lieu, (typeof OUI)[number] | 'etat'>): number {
  let f = ETATS.indexOf(l.etat); for (const k of OUI) f = f * 3 + (l[k] === null ? 0 : l[k] ? 2 : 1); return f;
}
export function lireDrapeaux(f: number, l: Lieu) {
  for (let i = OUI.length - 1; i >= 0; i--) { const v = f % 3; l[OUI[i]] = v === 0 ? null : v === 2; f = (f - v) / 3; } l.etat = ETATS[f] ?? '';
}
export const plat = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/œ/g, 'oe').replace(/[^a-z0-9]+/g, ' ').trim();
/** Mots qui ne distinguent rien ; et ceux qui ne disent que le genre : ils ne rangent un nom que s'il n'a rien d'autre. */
export const VIDES = new Set('de du des la le les l d et a au aux en sur sous un une'.split(' '));
export const GENERIQUES = new Set('refuge cabane col pic mont pointe source fontaine gite etape lac lacs abri parking gare camping cascade bivouac chalet tete aiguille roc roche rocher puy serre signal grand grande petit petite haut haute bas basse saint sainte st ste point passage belvedere etang sommet crete croix ferme maison bergerie buron municipal'.split(' '));
/** Les débuts de mots (2 lettres) sous lesquels un nom est rangé. */
export function rayons(nom: string): string[] {
  const m = plat(nom).split(' ').filter((s) => s.length > 1 && !VIDES.has(s)), forts = m.filter((s) => !GENERIQUES.has(s));
  return [...new Set((forts.length ? forts : m).map((s) => s.slice(0, 2)))];
}

const MOTS: Record<string, string> = { Jan: 'janvier', Feb: 'février', Mar: 'mars', Apr: 'avril', May: 'mai', Jun: 'juin', Jul: 'juillet', Aug: 'août', Sep: 'septembre', Oct: 'octobre', Nov: 'novembre', Dec: 'décembre', Mo: 'lundi', Tu: 'mardi', We: 'mercredi', Th: 'jeudi', Fr: 'vendredi', Sa: 'samedi', Su: 'dimanche', PH: 'jours fériés', SH: 'vacances scolaires', off: 'fermé', closed: 'fermé', open: 'ouvert', easter: 'Pâques', sunrise: 'lever du soleil', sunset: 'coucher du soleil' };
/** « Jun 15-Sep 30: Mo-Su 08:00-19:00 » → en français, sans rien interpréter. */
export function horaires(s: string): string {
  if (!s) return ''; if (s === '24/7') return 'Toujours ouvert';
  return s.replace(/[A-Za-z]+/g, (m) => MOTS[m] ?? m).replace(/([a-zéûà]+)\s+(\d{1,2})(?!\d|:)/g, (m, mot: string, j: string) => (Object.values(MOTS).slice(0, 12).includes(mot) ? `${j} ${mot}` : m)).replace(/\s*-\s*/g, ' – ').replace(/;\s*/g, ' ; ').replace(/,\s*/g, ', ').replace(/ +/g, ' ').trim();
}

/** Un nom dans l'index de recherche, en un entier : genre, note de 0 à 9, position au km dans la case de 40 km. */
export const codeNom = (genre: number, note: number, dx: number, dy: number) => (genre * 10 + note) * 1600 + Math.floor(dx / 1000) * 40 + Math.floor(dy / 1000);
export const lireNom = (k: number) => ({ genre: Math.floor(k / 16000), note: Math.floor(k / 1600) % 10, dx: Math.floor((k % 1600) / 40) * 1000 + 500, dy: (k % 40) * 1000 + 500 });
