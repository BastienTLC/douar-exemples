// Entrées et sorties : la trajectoire vers les outils des télépilotes, et leurs fichiers vers le monde.
// Aucune dépendance. Références d'altitude : geoide.ts. Missions : mission.ts. Import : importer.ts.

import type { FicheDrone, Trajectoire, V2, V3 } from '../types';
import { versPlan, versWaypoints } from './autopilotes';
import { versDji } from './dji';
import { enFrance } from './geoide';
import { NOTE_RELATIF } from './mission';
import { nomFichier } from './texte';
import { versCsv, versGeojson, versGpx, versKml } from './traces';
import { toWgs84 } from '@parcelx/douar';

export { importer } from './importer';
export { ondulation, ondulationEgm96, versEllipsoide, versEgm96, depuisEllipsoide, depuisEgm96 } from './geoide';
export { codesDji } from './dji';
export { NOTE_RELATIF };

export type Format = 'gpx' | 'kml' | 'kmz-dji' | 'plan-qgc' | 'waypoints' | 'geojson' | 'csv';

export interface Import {
  nom: string;
  genre: 'trace' | 'mission' | 'journal' | 'zone';
  /** Lambert 93, IGN69 (IGN78 en Corse) ; z NaN si le fichier n'en donne pas. */
  points: V3[];
  /** La référence trouvée dans le fichier ; `points` est toujours converti en IGN69 quand elle est connue. */
  altitudes: 'ign69' | 'ellipsoide' | 'relatives' | 'absentes' | 'inconnues';
  zone?: V2[];
  /** Secondes depuis le premier point. */
  temps?: number[];
  vitesse?: number;
  avertissements: string[];
}

export const FORMATS: { id: Format; nom: string; pour: string; extension: string }[] = [
  { id: 'plan-qgc', nom: 'Mission QGroundControl', pour: 'QGroundControl, PX4 (ArduPilot aussi)', extension: '.plan' },
  { id: 'kmz-dji', nom: 'Mission DJI (WPML)', pour: 'DJI Pilot 2, FlightHub 2 : Mavic 3 Enterprise, Matrice', extension: '.kmz' },
  { id: 'waypoints', nom: 'Mission ArduPilot', pour: 'Mission Planner, ArduPilot, QGroundControl', extension: '.waypoints' },
  { id: 'gpx', nom: 'Trace GPX', pour: 'GPS, Géoportail, QGIS, applications de randonnée', extension: '.gpx' },
  { id: 'kml', nom: 'Trace KML', pour: 'Google Earth, dossiers de demande d’autorisation', extension: '.kml' },
  { id: 'geojson', nom: 'GeoJSON 3D', pour: 'SIG, cartes web, scripts', extension: '.geojson' },
  { id: 'csv', nom: 'Tableau CSV', pour: 'Tableur, Python, rapport de vol', extension: '.csv' },
];

const TYPES: Record<Format, string> = {
  gpx: 'application/gpx+xml', kml: 'application/vnd.google-earth.kml+xml', 'kmz-dji': 'application/vnd.google-earth.kmz', 'plan-qgc': 'application/json', waypoints: 'text/plain', geojson: 'application/geo+json', csv: 'text/csv',
};

export async function exporter(format: Format, t: Trajectoire, f: FicheDrone, meta: { nom: string; solDepart: number; vitesse: number }): Promise<{ nom: string; blob: Blob; notes: string[] }> {
  if (!t.points.length) throw new Error('Rien à exporter : la trajectoire est vide.');
  if (!Number.isFinite(meta.solDepart)) throw new Error('L’altitude du point de décollage est inconnue : export refusé, les hauteurs seraient fausses.');
  if ([...t.points, ...t.passages].some((q) => !q.p.every(Number.isFinite))) throw new Error('La trajectoire contient une position invalide : export refusé.');
  if (!enFrance(...toWgs84(t.points[0].p[0], t.points[0].p[1]))) throw new Error('Ce vol est hors de France métropolitaine : les altitudes ne peuvent pas être converties.');
  let contenu: string | Uint8Array, notes: string[];
  if (format === 'kmz-dji') ({ octets: contenu, notes } = await versDji(t, f, meta));
  else ({ texte: contenu, notes } = await (format === 'gpx' ? versGpx(t, f, meta) : format === 'kml' ? versKml(t, f, meta) : format === 'plan-qgc' ? versPlan(t, f, meta)
    : format === 'waypoints' ? versWaypoints(t, f, meta) : format === 'geojson' ? versGeojson(t, f, meta) : versCsv(t)));
  if (t.alertes.length) notes = [notes[0], `Le calcul a laissé des alertes : ${t.alertes.join(' ')}`, ...notes.slice(1)];
  return { nom: nomFichier(meta.nom) + FORMATS.find((x) => x.id === format)!.extension, blob: new Blob([contenu as BlobPart], { type: TYPES[format] }), notes };
}
