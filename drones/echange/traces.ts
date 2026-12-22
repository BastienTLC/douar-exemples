// Les formats de trace : GPX, KML, GeoJSON, CSV. Chacun attend sa propre référence d'altitude.

import type { FicheDrone, PointVol, Trajectoire } from '../types';
import { toWgs84 } from '@parcelx/douar';
import type { Meta } from './mission';
import { ondulation, versEgm96, versEllipsoide } from './geoide';
import { chaque, court, fr } from './texte';
import { echapper } from './xml';

const ACTIONS = { decollage: 'Décollage', passage: 'Passage', photo: 'Photo', stationnaire: 'Stationnaire', atterrissage: 'Atterrissage' } as const;
const pos = (p: PointVol) => { const [lon, lat] = toWgs84(p.p[0], p.p[1]); return { lon, lat }; };
const resume = (t: Trajectoire, f: FicheDrone) => `Vol calculé par Douar pour ${f.nom} (${f.reference.nom}) : ${fr(t.longueur / 1000, 2)} km, ${fr(t.duree / 60)} min, dégagement minimal ${fr(t.degagementMin)} m.`;
export const ACCORD = 'Les coordonnées sont en RGF93. Un GPS sans correction s’en écarte d’environ un mètre, en plus de sa propre erreur.';

export async function versGpx(t: Trajectoire, f: FicheDrone, meta: Meta) {
  const debut = Date.now(), pt = (balise: string, lon: number, lat: number, z: number, dedans = '', apres = '') =>
    `<${balise} lat="${court(lat, 8)}" lon="${court(lon, 8)}"><ele>${court(z, 2)}</ele>${dedans}<geoidheight>${court(ondulation(lon, lat), 2)}</geoidheight>${apres}</${balise}>`;
  // L'ordre des éléments (ele, time, geoidheight, name, cmt, sym) est imposé par le schéma.
  const passages = async (balise: string) => (await chaque(t.passages, (q, i) => {
    const [lon, lat] = toWgs84(q.p[0], q.p[1]);
    return pt(balise, lon, lat, q.p[2], '', `<name>${String(i + 1).padStart(3, '0')} ${ACTIONS[q.action]}</name><cmt>${court(q.vitesse, 1)} m/s, cap ${court(q.cap, 0)}°, caméra ${court(q.nacelle, 0)}°</cmt>`);
  })).join('\n');
  const nom = echapper(meta.nom), route = await passages('rtept');
  const texte = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Douar" xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">
<metadata><name>${nom}</name><desc>${echapper(resume(t, f))} Altitudes IGN69 (IGN78 en Corse) ; geoidheight : ondulation RAF20.</desc><time>${new Date(debut).toISOString()}</time></metadata>
${await passages('wpt')}
${route ? `<rte><name>${nom}</name>\n${route}\n</rte>` : ''}
<trk><name>${nom}</name><trkseg>
${(await chaque(t.points, (p) => { const { lon, lat } = pos(p); return pt('trkpt', lon, lat, p.p[2], `<time>${new Date(debut + p.t * 1000).toISOString()}</time>`); })).join('\n')}
</trkseg></trk>
</gpx>
`;
  return { texte, notes: ['Altitudes au-dessus du niveau de la mer (IGN69), comme le GPX l’attend, avec l’écart à l’ellipsoïde dans geoidheight.', 'L’heure de départ est celle de l’export : le vol n’a pas encore eu lieu.', 'Un GPX est une trace : aucune consigne de caméra ni de vitesse n’est exécutée par un autopilote.', ACCORD] };
}

export async function versKml(t: Trajectoire, f: FicheDrone, meta: Meta) {
  const c = (lon: number, lat: number, z: number) => `${court(lon, 8)},${court(lat, 8)},${court(versEgm96(z, lon, lat), 2)}`;
  const texte = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
<name>${echapper(meta.nom)}</name>
<description>${echapper(resume(t, f))} Altitudes EGM96, comme le veut le KML.</description>
<Style id="vol"><LineStyle><color>ff53f0bc</color><width>3</width></LineStyle><PolyStyle><color>3353f0bc</color></PolyStyle></Style>
<Style id="passage"><IconStyle><scale>0.6</scale></IconStyle><LabelStyle><scale>0.7</scale></LabelStyle></Style>
<Placemark><name>${echapper(meta.nom)}</name><styleUrl>#vol</styleUrl><LineString><extrude>1</extrude><tessellate>0</tessellate><altitudeMode>absolute</altitudeMode><coordinates>
${(await chaque(t.points, (p) => { const { lon, lat } = pos(p); return c(lon, lat, p.p[2]); })).join('\n')}
</coordinates></LineString></Placemark>
<Folder><name>Points de passage</name>
${(await chaque(t.passages, (q, i) => { const [lon, lat] = toWgs84(q.p[0], q.p[1]); return `<Placemark><name>${i + 1} ${ACTIONS[q.action]}</name><description>${court(q.vitesse, 1)} m/s, cap ${court(q.cap, 0)}°, caméra ${court(q.nacelle, 0)}°</description><styleUrl>#passage</styleUrl><Point><extrude>1</extrude><altitudeMode>absolute</altitudeMode><coordinates>${c(lon, lat, q.p[2])}</coordinates></Point></Placemark>`; })).join('\n')}
</Folder>
</Document>
</kml>
`;
  return { texte, notes: ['Altitudes absolues converties en EGM96, la référence du KML. Dans Google Earth, le relief affiché peut différer de quelques mètres du LiDAR : la ligne peut sembler plus haute ou plus basse que prévu.', ACCORD] };
}

export async function versGeojson(t: Trajectoire, f: FicheDrone, meta: Meta) {
  const r = (v: number, n: number) => Number(v.toFixed(n)), c = (x: number, y: number, z: number) => { const [lon, lat] = toWgs84(x, y); return [r(lon, 8), r(lat, 8), r(versEllipsoide(z, lon, lat), 2)]; };
  const tete = JSON.stringify({ type: 'FeatureCollection', name: meta.nom, generator: 'Douar', altitudes: 'ellipsoide' });
  const lignes = await chaque(t.points, (p) => JSON.stringify(c(...p.p)));
  // Objet par objet : tout sérialiser d'un coup figerait l'image sur un long relevé.
  const ligne = JSON.stringify({ type: 'Feature', id: 'trajectoire', geometry: { type: 'LineString', coordinates: [] }, properties: { nom: meta.nom, drone: f.nom, longueur_m: r(t.longueur, 1), duree_s: r(t.duree, 1), degagement_min_m: r(t.degagementMin, 2), temps_s: t.points.map((p) => r(p.t, 2)), altitudes_ign69_m: t.points.map((p) => r(p.p[2], 2)) } }).replace('"coordinates":[]', () => `"coordinates":[${lignes.join(',')}]`);
  const objets = [ligne,
    ...await chaque(t.points, (p, i) => JSON.stringify({ type: 'Feature', id: `p${i}`, geometry: { type: 'Point', coordinates: c(...p.p) }, properties: { t_s: r(p.t, 2), altitude_ign69_m: r(p.p[2], 2), hauteur_sol_m: r(p.p[2] - p.sol, 2), vitesse_ms: r(p.v, 2), cap_deg: r(p.cap, 1), nacelle_deg: r(p.nacelle, 1), degagement_m: r(p.degagement, 2), phase: p.phase } })),
    ...await chaque(t.passages, (q, i) => JSON.stringify({ type: 'Feature', id: `passage${i + 1}`, geometry: { type: 'Point', coordinates: c(...q.p) }, properties: { passage: i + 1, action: q.action, altitude_ign69_m: r(q.p[2], 2), vitesse_ms: r(q.vitesse, 2), cap_deg: r(q.cap, 1), nacelle_deg: r(q.nacelle, 1), attente_s: q.attente ?? 0 } })),
  ];
  return { texte: `${tete.slice(0, -1)},"features":[\n${objets.join(',\n')}\n]}`, notes: ['Troisième coordonnée : hauteur au-dessus de l’ellipsoïde WGS 84, comme la norme GeoJSON (RFC 7946) l’impose, soit 42 à 56 m de plus que l’altitude IGN69. Celle-ci est dans les propriétés de chaque point.', ACCORD] };
}

export const COLONNES = ['t_s', 'latitude', 'longitude', 'altitude_ign69_m', 'altitude_ellipsoide_m', 'hauteur_sol_m', 'vitesse_ms', 'cap_deg', 'nacelle_deg', 'degagement_m', 'phase'];

export async function versCsv(t: Trajectoire) {
  const lignes = await chaque(t.points, (p) => {
    const { lon, lat } = pos(p), z = p.p[2];
    return [court(p.t), court(lat, 8), court(lon, 8), court(z), court(versEllipsoide(z, lon, lat)), court(z - p.sol), court(p.v), court(p.cap, 1), court(p.nacelle, 1), court(p.degagement), p.phase].join(',');
  });
  return { texte: [COLONNES.join(','), ...lignes].join('\r\n') + '\r\n', notes: ['Séparateur virgule, décimales au point. Dans un tableur en français, importez le fichier en choisissant l’anglais comme langue.', ACCORD] };
}
