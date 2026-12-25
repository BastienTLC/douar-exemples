// Les mots de l'application pour les codes des données.
import type { Famille, Genre, Itineraire, Lieu, Mesure, Mode } from '../types';

export const GENRES: Record<Genre, string> = {
  refuge: 'Refuge gardé', gite: 'Gîte d’étape', cabane: 'Cabane non gardée', bivouac: 'Bivouac', abri: 'Abri', grotte: 'Abri naturel', source: 'Source', fontaine: 'Fontaine',
  sommet: 'Sommet', col: 'Col', belvedere: 'Point de vue', lac: 'Lac', cascade: 'Cascade', passage: 'Passage délicat', camping: 'Camping', parking: 'Parking', gare: 'Gare', bus: 'Arrêt de bus',
  toilettes: 'Toilettes', ravitaillement: 'Ravitaillement', viaferrata: 'Via ferrata',
};
export const FAMILLES: { id: Famille; nom: string }[] = [
  { id: 'refuge', nom: 'Refuges gardés' }, { id: 'abri', nom: 'Cabanes et abris' }, { id: 'eau', nom: 'Eau' }, { id: 'sommet', nom: 'Sommets' }, { id: 'col', nom: 'Cols' },
  { id: 'danger', nom: 'Passages délicats' }, { id: 'camp', nom: 'Campings' }, { id: 'depart', nom: 'Parkings, bus' }, { id: 'service', nom: 'Services' },
];
export const DEFAUT: Famille[] = ['refuge', 'abri', 'eau', 'sommet', 'col', 'danger'];
export const MODES: { id: Mode; nom: string; pour: string }[] = [
  { id: 'simple', nom: 'Simple', pour: 'Claire, pour tous les jours' }, { id: 'eco', nom: 'Éco', pour: 'Noire, pour la batterie' }, { id: 'pro', nom: 'Pro', pour: 'Pentes, versants, relief' },
];
export const ETATS: Record<Lieu['etat'], string> = { '': '', ferme: 'Fermé', detruit: 'Détruit', cle: 'Clé à demander' };
export const EFFORTS: Record<Mesure['effort'], string> = { 1: 'facile', 2: 'modéré', 3: 'soutenu', 4: 'exigeant', 5: 'très exigeant' };
export const RESEAUX: Record<Itineraire['reseau'], string> = { international: 'Itinéraire international', national: 'Grande randonnée', regional: 'Grande randonnée de pays', local: 'Itinéraire local' };
export const SOURCES: Record<Lieu['source'], string> = { 'refuges.info': 'refuges.info', osm: 'OpenStreetMap', ign: 'IGN' };
/** « Cabane non gardée, clé à demander ». */
export const nature = (l: Lieu) => GENRES[l.genre] + (l.etat ? `, ${ETATS[l.etat].toLowerCase()}` : '');
export const couche = (l: Lieu) => l.famille === 'refuge' || l.famille === 'abri';
