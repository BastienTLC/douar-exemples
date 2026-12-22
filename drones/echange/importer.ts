// Lire les vols des autres : GPX, KML, KMZ (Google Earth et DJI), .plan, .waypoints, GeoJSON, journaux CSV.
// Tout finit en Lambert 93 et IGN69. Quand la référence d'altitude n'est pas écrite dans le fichier, on ne
// devine pas en silence : on garde la valeur, on le dit, et l'on signale ce que le relief contredit.

import { toL93 } from '@parcelx/douar';
import type { V2, V3 } from '../types';
import type { Import } from './index';
import { depuisEgm96, depuisEllipsoide, enFrance, ondulation } from './geoide';
import { fr, lireTexte, nombre, souffler } from './texte';
import { arbre, enfant, parcourir, tous, valeur, type Noeud } from './xml';
import { ouvrirZip } from './zip';

const MAX_OCTETS = 200e6, MAX_POINTS = 20000;
type SolEn = (x: number, y: number) => number | null;

/** Comment lire le z d'un point. « geoide » = hauteur ellipsoïdale refaite depuis ele + geoidheight, « mer » = niveau de la mer EGM96 (GPS, KML, MAVLink), « ? » = non précisé. */
type Repere = 'ign69' | 'ellipsoide' | 'geoide' | 'mer' | 'decollage' | 'sol' | 'aucun' | '?';

interface Brut { lon: number; lat: number; z: number; r: Repere; t?: number }
interface Lu {
  nom?: string;
  genre: Import['genre'];
  points: Brut[];
  /** Point de décollage, pour les hauteurs relatives : position, et altitude en IGN69 si le fichier la donne. */
  depart?: { lon: number; lat: number; ign69?: number };
  zone?: [number, number][];
  vitesse?: number;
  avertissements: string[];
}

const s = (n: number) => (n > 1 ? 's' : '');
const min = (l: number[]) => l.reduce((a, b) => (b < a ? b : a), Infinity), max = (l: number[]) => l.reduce((a, b) => (b > a ? b : a), -Infinity);
const valide = (lon: number, lat: number) => Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 90 && !(Math.abs(lon) < 1e-6 && Math.abs(lat) < 1e-6);

// ---------------------------------------------------------------- GPX

async function lireGpx(x: string): Promise<Lu> {
  const av: string[] = [], listes: Record<'trkpt' | 'rtept' | 'wpt', Brut[]> = { trkpt: [], rtept: [], wpt: [] }, noms: string[] = [];
  let cours: Brut | null = null, geoide = NaN, texte = '', mauvais = 0, segments = 0, dehors = true;
  const pile: string[] = [];
  const complet = await parcourir(x, {
    ouvrir(nom, a) {
      pile.push(nom); texte = '';
      if (nom === 'gpx') dehors = false;
      if (nom === 'trkseg') segments++;
      if (nom === 'trkpt' || nom === 'rtept' || nom === 'wpt') { cours = { lon: nombre(a.lon), lat: nombre(a.lat), z: NaN, r: 'aucun' }; geoide = NaN; }
    },
    texte(t) { texte += t; },
    fermer(nom) {
      pile.pop();
      const parent = pile[pile.length - 1];
      if (cours && (parent === 'trkpt' || parent === 'rtept' || parent === 'wpt')) {
        if (nom === 'ele') { cours.z = nombre(texte); cours.r = Number.isFinite(cours.z) ? '?' : 'aucun'; }
        else if (nom === 'geoidheight') geoide = nombre(texte);
        else if (nom === 'time') { const t = Date.parse(texte.trim()); if (Number.isFinite(t)) cours.t = t / 1000; }
      } else if (nom === 'name' && (parent === 'metadata' || parent === 'trk' || parent === 'rte')) noms.push(texte.trim());
      if (cours && (nom === 'trkpt' || nom === 'rtept' || nom === 'wpt')) {
        // Avec l'ondulation du point, la hauteur ellipsoïdale est connue sans rien supposer.
        if (cours.r === '?' && Number.isFinite(geoide) && Math.abs(geoide) > 1) { cours.z += geoide; cours.r = 'geoide'; }
        if (valide(cours.lon, cours.lat)) listes[nom].push(cours); else mauvais++;
        cours = null;
      }
      texte = '';
    },
  });
  if (dehors) throw new Error('Ce fichier n’est pas un GPX : la balise <gpx> manque.');
  if (!complet) av.push('Le fichier est tronqué ou mal formé : seul son début a été lu.');
  if (mauvais) av.push(`${mauvais} point${s(mauvais)} sans position valable, ignoré${s(mauvais)}.`);
  if (segments > 1) av.push(`${segments} segments de trace, mis bout à bout.`);
  const points = listes.trkpt.length > 1 ? listes.trkpt : listes.rtept.length > 1 ? listes.rtept : listes.wpt;
  return { nom: noms.find(Boolean), genre: points === listes.trkpt ? (points.some((p) => p.t !== undefined) ? 'journal' : 'trace') : 'mission', points, avertissements: av };
}

// ---------------------------------------------------------------- KML et WPML

async function coordonnees(t: string): Promise<number[][]> {
  const r: number[][] = [], tuple = /[^\s]+/g;
  // Certains outils écrivent « lon, lat, alt » avec des espaces après les virgules.
  const propre = /,\s/.test(t) ? t.replace(/\s*,\s+/g, ',') : t;
  for (let m = tuple.exec(propre), n = 0; m; m = tuple.exec(propre)) { r.push(m[0].split(',').map((v) => nombre(v))); if ((++n & 1023) === 0) await souffler(); }
  return r;
}

function modeKml(n: Noeud): Repere {
  const m = valeur(n, 'altitudeMode');
  return m === 'absolute' ? 'mer' : m === 'relativeToGround' || m === 'relativeToSeaFloor' ? 'sol' : 'aucun';
}

const enBrut = (c: number[], r: Repere): Brut => { const z = c[2]; return r === 'aucun' || !Number.isFinite(z) ? { lon: c[0], lat: c[1], z: NaN, r: 'aucun' } : { lon: c[0], lat: c[1], z, r }; };

async function lireKml(x: string): Promise<Lu> {
  const { racine, complet } = await arbre(x), av: string[] = [];
  if (racine.nom !== 'kml' && !tous(racine, 'Placemark').length) throw new Error('Ce fichier n’est pas un KML : la balise <kml> manque.');
  if (tous(racine, 'missionConfig', 'executeHeight', 'waylineCoordinateSysParam').length) return lireWpml(racine, racine);
  if (!complet) av.push('Le fichier est tronqué ou mal formé : seul son début a été lu.');
  const nom = valeur(enfant(racine, 'Document') ?? racine, 'name') || valeur(tous(racine, 'Placemark')[0], 'name') || undefined;
  const lignes: Brut[][] = [];
  for (const p of tous(racine, 'Track')) {
    const quand = p.enfants.filter((e) => e.nom === 'when').map((e) => Date.parse(e.texte.trim()) / 1000), r = modeKml(p);
    lignes.push(p.enfants.filter((e) => e.nom === 'coord').map((e, i) => { const b = enBrut(e.texte.trim().split(/\s+/).map(nombre), r); if (Number.isFinite(quand[i])) b.t = quand[i]; return b; }));
  }
  for (const l of tous(racine, 'LineString')) { const r = modeKml(l); lignes.push((await coordonnees(valeur(l, 'coordinates'))).map((c) => enBrut(c, r))); }
  const longues = lignes.map((l) => l.filter((p) => valide(p.lon, p.lat))).filter((l) => l.length > 1).sort((a, b) => b.length - a.length);
  if (longues.length) {
    if (longues.length > 1) av.push(`${longues.length} lignes dans le fichier : la plus détaillée est gardée.`);
    return { nom, genre: longues[0].some((p) => p.t !== undefined) ? 'journal' : 'trace', points: longues[0], avertissements: av };
  }
  const zones: [number, number][][] = [];
  let trous = 0;
  for (const p of tous(racine, 'Polygon')) {
    trous += p.enfants.filter((e) => e.nom === 'innerBoundaryIs').length;
    const a = tous(enfant(p, 'outerBoundaryIs') ?? p, 'LinearRing')[0];
    if (a) zones.push((await coordonnees(valeur(a, 'coordinates'))).filter((c) => valide(c[0], c[1])).map((c) => [c[0], c[1]]));
  }
  if (zones.some((z) => z.length > 2)) return enZone(zones, trous, nom, av);
  const points: Brut[] = [];
  for (const p of tous(racine, 'Point')) { const c = (await coordonnees(valeur(p, 'coordinates')))[0]; if (c && valide(c[0], c[1])) points.push(enBrut(c, modeKml(p))); }
  return { nom, genre: 'mission', points, avertissements: av };
}

function enZone(zones: [number, number][][], trous: number, nom: string | undefined, av: string[]): Lu {
  const aire = (z: [number, number][]) => Math.abs(z.reduce((a, p, i) => { const q = z[(i + 1) % z.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0));
  const z = zones.filter((l) => l.length > 2).sort((a, b) => aire(b) - aire(a))[0];
  if (zones.length > 1) av.push(`${zones.length} polygones dans le fichier : le plus grand est gardé.`);
  if (trous) av.push('Les trous du polygone sont ignorés.');
  return { nom, genre: 'zone', points: z.map(([lon, lat]) => ({ lon, lat, z: NaN, r: 'aucun' })), zone: z, avertissements: av };
}

/** Une mission DJI : les hauteurs exécutées viennent de waylines.wpml, le décollage prévu de template.kml. */
function lireWpml(route: Noeud, modele: Noeud | undefined): Lu {
  const av: string[] = [], dossiers = tous(route, 'Folder').filter((d) => d.enfants.some((e) => e.nom === 'Placemark'));
  if (dossiers.length > 1) av.push(`${dossiers.length} vols dans cette mission : le premier est gardé.`);
  const d = dossiers[0];
  if (!d) throw new Error('Cette mission DJI ne contient aucun point de passage.');
  const execute = valeur(d, 'executeHeightMode'), mode = execute || valeur(tous(d, 'waylineCoordinateSysParam')[0], 'heightMode');
  const r: Repere = mode === 'WGS84' ? 'ellipsoide' : mode === 'EGM96' ? 'mer' : mode === 'relativeToStartPoint' ? 'decollage' : mode === 'aboveGroundLevel' || mode === 'realTimeFollowSurface' ? 'sol' : '?';
  const commune = nombre(valeur(d, 'globalHeight')), points: Brut[] = [];
  let mauvais = 0;
  for (const p of d.enfants.filter((e) => e.nom === 'Placemark')) {
    const c = valeur(enfant(p, 'Point'), 'coordinates').split(',').map(nombre);
    if (!valide(c[0], c[1])) { mauvais++; continue; }
    const h = [nombre(valeur(p, 'executeHeight')), valeur(p, 'useGlobalHeight') === '1' ? commune : NaN, nombre(valeur(p, 'height'))].find(Number.isFinite) ?? NaN;
    points.push({ lon: c[0], lat: c[1], z: h, r: Number.isFinite(h) ? r : 'aucun' });
  }
  if (mauvais) av.push(`${mauvais} point${s(mauvais)} sans position valable, ignoré${s(mauvais)}.`);
  const poly = modele && tous(modele, 'Polygon')[0];
  if (!points.length && !poly) throw new Error('Cette mission DJI ne contient aucun point de passage.');
  const ref = valeur(tous(modele ?? route, 'missionConfig')[0], 'takeOffRefPoint').split(',').map(nombre), vitesse = nombre(valeur(d, 'autoFlightSpeed'));
  const depart = valide(ref[1], ref[0]) ? { lon: ref[1], lat: ref[0], ign69: Number.isFinite(ref[2]) ? depuisEllipsoide(ref[2], ref[1], ref[0]) : undefined } : undefined;
  if (r === 'decollage' && !depart) av.push('Le point de décollage n’est pas dans le fichier : les hauteurs partent du sol sous le premier point.');
  return { nom: valeur(tous(modele ?? route, 'Folder')[0], 'name') || undefined, genre: 'mission', points, depart, vitesse: vitesse > 0 ? vitesse : undefined, avertissements: av };
}

async function lireKmz(d: Uint8Array): Promise<Lu> {
  const f = ouvrirZip(d), trouver = (r: RegExp) => f.find((e) => r.test(e.nom)), lire = async (e: { lire(): Promise<Uint8Array> }) => lireTexte(await e.lire());
  const route = trouver(/(^|\/)waylines\.wpml$/i), modele = trouver(/(^|\/)template\.kml$/i);
  if (route) {
    const a = (await arbre(await lire(route))).racine, b = modele && (await arbre(await lire(modele))).racine;
    return lireWpml(a, b);
  }
  const kml = trouver(/^doc\.kml$/i) ?? trouver(/\.kml$/i);
  if (!kml) throw new Error('Cette archive ne contient aucun fichier KML.');
  return lireKml(await lire(kml));
}

// ---------------------------------------------------------------- MAVLink

/** Les ordres qui portent une position : points, décollages, atterrissages, attentes, courbes. */
const NAVIGATION = new Set([16, 17, 18, 19, 21, 22, 31, 82, 84, 85]);
const repereMav = (frame: number): Repere => (frame === 0 || frame === 5 ? 'mer' : frame === 3 || frame === 6 ? 'decollage' : frame === 10 || frame === 11 ? 'sol' : '?');

interface OrdreLu { cmd: number; frame: number; p: number[]; h?: number; sol?: boolean }

function depuisOrdres(ordres: OrdreLu[], home: { lon: number; lat: number; alt: number } | null, vitesse: number | undefined, av: string[]): Lu {
  const points: Brut[] = [], h = home && valide(home.lon, home.lat) ? home : null;
  // La vitesse retenue est celle de la plus grande longueur de vol ; un ordre de vitesse vaut jusqu'au suivant.
  const parVitesse = new Map<number, number>();
  let v = vitesse;
  for (const o of ordres) {
    if (o.cmd === 178 && o.p[1] > 0) v = o.p[1];
    if (o.cmd === 20) av.push('La mission finit par un retour automatique (RTL) : ce trajet dépend des réglages de l’appareil, il n’est pas importé.');
    if (!NAVIGATION.has(o.cmd)) continue;
    let [lat, lon] = [o.p[4], o.p[5]];
    // Un décollage ou un atterrissage sans position se fait là où l'on est.
    if (!valide(lon, lat)) { const d = points[points.length - 1] ?? h; if (!d) continue; ({ lon, lat } = d); }
    const z = o.sol ? o.h! : o.p[6];
    points.push({ lon, lat, z: Number.isFinite(z) ? z : NaN, r: Number.isFinite(z) ? (o.sol ? 'sol' : repereMav(o.frame)) : 'aucun' });
    const a = points[points.length - 2];
    if (v && a) parVitesse.set(v, (parVitesse.get(v) ?? 0) + Math.hypot(lat - a.lat, (lon - a.lon) * Math.cos((lat * Math.PI) / 180)));
  }
  if (!points.length) throw new Error('Cette mission ne contient aucun point de passage.');
  v = [...parVitesse].sort((a, b) => b[1] - a[1])[0]?.[0] ?? v;
  if (!h && points.some((p) => p.r === 'decollage')) av.push('Le point de décollage n’est pas dans le fichier : les hauteurs partent du sol sous le premier point.');
  return { genre: 'mission', points, depart: h ? { lon: h.lon, lat: h.lat, ign69: Number.isFinite(h.alt) && h.alt !== 0 ? depuisEgm96(h.alt, h.lon, h.lat) : undefined } : undefined, vitesse: v && v > 0 ? v : undefined, avertissements: av };
}

type Json = any;
const num = (v: unknown) => (typeof v === 'number' ? v : NaN);

function lirePlan(j: Json): Lu {
  const m = j.mission, av: string[] = [], ordres: OrdreLu[] = [];
  if (!m || !Array.isArray(m.items)) throw new Error('Ce plan QGroundControl ne contient pas de mission.');
  let zone: [number, number][] | undefined;
  const simple = (i: Json) => {
    const p = Array.isArray(i.params) ? i.params.map(num) : [];
    if (Array.isArray(i.coordinate)) p.push(...i.coordinate.map(num)); // ancien format : position à part
    const sol = i.AltitudeMode === 3 && Number.isFinite(num(i.Altitude)); // « au-dessus du terrain » calculé par QGC
    ordres.push({ cmd: num(i.command), frame: num(i.frame), p, h: num(i.Altitude), sol });
  };
  for (const i of m.items) {
    if (i?.type !== 'ComplexItem') { if (i) simple(i); continue; }
    const t = i.TransectStyleComplexItem ?? i, dedans = Array.isArray(t.Items) ? t.Items : [];
    if (Array.isArray(i.polygon) && i.polygon.length > 2) zone ??= i.polygon.map((p: Json) => [num(p?.[1]), num(p?.[0])] as [number, number]).filter((p: [number, number]) => valide(...p));
    if (dedans.length) dedans.forEach(simple); else av.push(`Élément « ${String(i.complexItemType ?? 'complexe')} » sans points calculés : ignoré.`);
  }
  const home = Array.isArray(m.plannedHomePosition) ? { lat: num(m.plannedHomePosition[0]), lon: num(m.plannedHomePosition[1]), alt: num(m.plannedHomePosition[2]) } : null;
  const vtol = num(m.vehicleType) >= 19 && num(m.vehicleType) <= 25, v = num(vtol || m.vehicleType === 1 ? m.cruiseSpeed : m.hoverSpeed);
  if (zone && !ordres.some((o) => NAVIGATION.has(o.cmd) && valide(o.p[5], o.p[4]))) return enZone([zone], 0, undefined, av);
  if (j.geoFence?.polygons?.length || j.geoFence?.circles?.length) av.push('Les limites de zone (geofence) du plan ne sont pas importées.');
  return depuisOrdres(ordres, home, Number.isFinite(v) ? v : undefined, av);
}

function lireWaypoints(x: string): Lu {
  const av: string[] = [], ordres: OrdreLu[] = [];
  let home: { lon: number; lat: number; alt: number } | null = null, mauvais = 0, premier = true;
  for (const l of x.split(/\r\n|\n|\r/).slice(1)) {
    if (!l.trim() || l.startsWith('#')) continue;
    const c = l.trim().split(/\s+/).map(nombre);
    if (c.length < 11 || !Number.isFinite(c[3])) { mauvais++; continue; }
    // La première ligne est toujours le « home », en altitude absolue.
    if (premier && c[0] === 0) home = { lat: c[8], lon: c[9], alt: c[10] }; else ordres.push({ cmd: c[3], frame: c[2], p: c.slice(4, 11) });
    premier = false;
  }
  if (mauvais) av.push(`${mauvais} ligne${s(mauvais)} illisible${s(mauvais)}, ignorée${s(mauvais)}.`);
  return depuisOrdres(ordres, home, undefined, av);
}

// ---------------------------------------------------------------- GeoJSON

function lireGeojson(j: Json): Lu {
  const av: string[] = [], lignes: { c: number[][]; p: Json }[] = [], zones: number[][][] = [], points: { c: number[]; p: Json }[] = [];
  let trous = 0;
  const geo = (g: Json, p: Json, prof = 0) => {
    if (!g || prof > 20) return;
    const c = g.coordinates;
    if (g.type === 'GeometryCollection') { for (const e of g.geometries ?? []) geo(e, p, prof + 1); return; }
    if (!Array.isArray(c)) return;
    if (g.type === 'LineString') lignes.push({ c, p });
    else if (g.type === 'MultiLineString') for (const l of c) lignes.push({ c: l, p });
    else if (g.type === 'Polygon') { if (Array.isArray(c[0])) zones.push(c[0]); trous += c.length - 1; }
    else if (g.type === 'MultiPolygon') for (const q of c) { if (Array.isArray(q?.[0])) zones.push(q[0]); trous += (q?.length ?? 1) - 1; }
    else if (g.type === 'Point') points.push({ c, p });
    else if (g.type === 'MultiPoint') for (const q of c) points.push({ c: q, p });
  };
  const liste = j.type === 'FeatureCollection' ? j.features : [j];
  if (!Array.isArray(liste)) throw new Error('Ce GeoJSON ne contient aucun objet.');
  for (const e of liste) if (e?.type === 'Feature') geo(e.geometry, e.properties ?? {}); else geo(e, {});
  // L'ancien GeoJSON permettait un autre système ; on ne reconnaît que le Lambert 93.
  const l93 = /2154/.test(JSON.stringify(j.crs ?? '')), r: Repere = j.altitudes === 'ellipsoide' ? 'ellipsoide' : '?', nom = typeof j.name === 'string' ? j.name : undefined;
  if (l93) throw new Error('Ce GeoJSON est en Lambert 93. La norme veut des longitudes et latitudes : exportez-le en WGS 84 (EPSG:4326).');
  const brut = (c: number[]): Brut => enBrut([num(c?.[0]), num(c?.[1]), num(c?.[2])], r), bons = (l: number[][]) => l.map(brut).filter((p) => valide(p.lon, p.lat));
  const l = lignes.filter((q) => Array.isArray(q.c) && q.c.length > 1).sort((a, b) => b.c.length - a.c.length);
  if (l.length) {
    if (l.length > 1) av.push(`${l.length} lignes dans le fichier : la plus détaillée est gardée.`);
    const p = l[0].c.map(brut), temps = l[0].p?.temps_s ?? l[0].p?.coordTimes ?? l[0].p?.coordinateProperties?.times;
    if (Array.isArray(temps) && temps.length === p.length) temps.forEach((t: unknown, i: number) => { const v = typeof t === 'number' ? t : Date.parse(String(t)) / 1000; if (Number.isFinite(v)) p[i].t = v; });
    return { nom: nom ?? (typeof l[0].p?.name === 'string' ? l[0].p.name : undefined), genre: p.some((q) => q.t !== undefined) ? 'journal' : 'trace', points: p.filter((q) => valide(q.lon, q.lat)), avertissements: av };
  }
  const z = zones.map((q) => q.map((c) => [num(c?.[0]), num(c?.[1])] as [number, number]).filter((c) => valide(...c)));
  if (z.some((q) => q.length > 2)) return enZone(z, trous, nom, av);
  if (!points.length) throw new Error('Ce GeoJSON ne contient ni ligne, ni point, ni polygone.');
  return { nom, genre: 'mission', points: bons(points.map((p) => p.c)), avertissements: av };
}

// ---------------------------------------------------------------- CSV

/** Découpe une ligne CSV, guillemets compris. */
function cellules(l: string, sep: string): string[] {
  if (!l.includes('"')) return l.split(sep);
  const r: string[] = [];
  let c = '', dedans = false;
  for (let i = 0; i < l.length; i++) {
    const k = l[i];
    if (dedans) { if (k === '"') { if (l[i + 1] === '"') { c += '"'; i++; } else dedans = false; } else c += k; } else if (k === '"') dedans = true; else if (k === sep) { r.push(c); c = ''; } else c += k;
  }
  r.push(c);
  return r;
}

const METRES: Record<string, number> = { m: 1, meter: 1, meters: 1, metre: 1, metres: 1, ft: 0.3048, feet: 0.3048, pieds: 0.3048 };
const SECONDES: Record<string, number> = { s: 1, sec: 1, seconds: 1, secondes: 1, ms: 0.001, millisecond: 0.001, milliseconds: 0.001 };
const PAR_SECONDE: Record<string, number> = { ms: 1, 'm/s': 1, mph: 0.44704, 'km/h': 1 / 3.6, kmh: 1 / 3.6, kph: 1 / 3.6, kn: 0.514444, kt: 0.514444, kts: 0.514444 };

/**
 * Les noms de colonnes reconnus, du plus sûr au moins sûr : les nôtres, Airdata (height_above_takeoff(feet)…),
 * Litchi (altitude(m), altitudemode), les CSV de DJI Fly déchiffrés (OSD.height [ft]), DatCon (relativeHeight).
 */
const LAT = ['latitude', 'lat', 'osdlatitude', 'gpslatitude', 'gpslat', 'positionlat', 'ylat'], LON = ['longitude', 'lon', 'lng', 'long', 'osdlongitude', 'gpslongitude', 'gpslong', 'gpslon', 'positionlon', 'xlon'];
const ALT: [string, Repere][] = [
  ['altitudeign69', 'ign69'], ['altign69', 'ign69'], ['ign69', 'ign69'], ['altitudeellipsoide', 'ellipsoide'], ['altitudeellipsoidale', 'ellipsoide'], ['ellipsoidheight', 'ellipsoide'], ['heightellipsoidal', 'ellipsoide'],
  ['heightabovetakeoff', 'decollage'], ['osdheight', 'decollage'], ['relativeheight', 'decollage'], ['relativealtitude', 'decollage'], ['relalt', 'decollage'], ['ascent', 'decollage'],
  ['altitudeabovesealevel', 'mer'], ['osdaltitude', 'mer'], ['altitudemsl', 'mer'], ['altitudeamsl', 'mer'], ['altmsl', 'mer'], ['amsl', 'mer'], ['gpsheightmsl', 'mer'], ['gpsaltitude', 'mer'],
  ['altitude', '?'], ['alt', '?'], ['elevation', '?'], ['ele', '?'], ['height', '?'], ['hauteur', '?'], ['z', '?'],
];
const TEMPS = ['t', 'time', 'temps', 'osdflytime', 'flytime', 'offsettime', 'clockoffsettime', 'elapsedtime', 'seconds', 'timestamp', 'datetime', 'date', 'gpsdatetime', 'customupdatetime'];

async function lireCsv(x: string): Promise<Lu> {
  const av: string[] = [], lignes = x.split(/\r\n|\n|\r/);
  let i = 0, sep = '';
  for (; i < Math.min(lignes.length, 30); i++) {
    const m = /^"?sep=(.)/i.exec(lignes[i]);
    if (m) { sep = m[1]; continue; }
    if (/lat/i.test(lignes[i]) && /lo?ng?/i.test(lignes[i])) break;
  }
  const tete = lignes[i];
  if (tete === undefined || !/lat/i.test(tete)) throw new Error('Colonnes de position introuvables : la première ligne doit nommer « latitude » et « longitude ».');
  sep = [';', '\t', ',', '|'].map((c) => [c, tete.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0] || sep;
  // « height_above_takeoff(feet) », « OSD.height [ft] », « altitude_m » → nom nu et unité.
  const colonnes = cellules(tete, sep).map((c) => {
    const m = /[([]\s*([^)\]]+?)\s*[)\]]\s*$/.exec(c), u = /_(m|ft|s|ms|feet|kmh)$/i.exec(c.trim());
    const nom = (m ? c.slice(0, m.index) : u ? c.trim().slice(0, u.index) : c).normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '');
    return { nom, unite: (m?.[1] ?? u?.[1] ?? '').toLowerCase() };
  });
  const cherche = (noms: string[]) => { for (const n of noms) { const k = colonnes.findIndex((c) => c.nom === n); if (k >= 0) return k; } return -1; };
  const suffixe = (fin: string) => colonnes.findIndex((c) => c.nom.endsWith(fin) && !/(poi|home|rc|app|target|phone|mobile)/.test(c.nom));
  const iLat = cherche(LAT) >= 0 ? cherche(LAT) : suffixe('latitude'), iLon = cherche(LON) >= 0 ? cherche(LON) : suffixe('longitude');
  if (iLat < 0 || iLon < 0) throw new Error('Colonnes de position introuvables : il faut « latitude » et « longitude ».');
  const remplie = (k: number) => { for (let n = i + 1, vus = 0; n < lignes.length && vus < 200; n++, vus++) if (Number.isFinite(nombre(cellules(lignes[n], sep)[k]))) return true; return false; };
  let iAlt = -1, repere: Repere = 'aucun';
  for (const [n, r] of ALT) { const k = colonnes.findIndex((c) => c.nom === n); if (k >= 0 && remplie(k)) { iAlt = k; repere = r; break; } }
  const iMode = cherche(['altitudemode']), litchi = cherche(['curvesize']) >= 0 && cherche(['gimbalmode', 'rotationdir']) >= 0;
  if (litchi && repere === '?') repere = 'decollage';
  const kAlt = METRES[colonnes[iAlt]?.unite ?? ''] ?? 1;
  if (iAlt >= 0 && kAlt !== 1) av.push('Altitudes en pieds, converties en mètres.');
  else if (iAlt >= 0 && !colonnes[iAlt].unite) av.push('Unité d’altitude non précisée : mètres supposés.');
  const iT = litchi ? -1 : cherche(TEMPS), kT = SECONDES[colonnes[iT]?.unite ?? ''] ?? 0, iV = cherche(['speed', 'vitesse', 'osdhspeed', 'gpsspeed', 'hspeed']);
  const heure = (v: string | undefined): number => {
    if (!v) return NaN;
    const n = nombre(v);
    // Sans unité : une horloge Unix en millisecondes se reconnaît à sa taille.
    if (Number.isFinite(n)) return n * (kT || (Math.abs(n) > 1e11 ? 0.001 : 1));
    const m = /^(?:(\d+)h)?\s*(\d+)m\s*([\d.]+)s$/.exec(v.trim());
    return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : Date.parse(v.trim()) / 1000;
  };
  const points: Brut[] = [], vitesses: number[] = [];
  let mauvais = 0, trop = 0;
  for (let n = i + 1; n < lignes.length; n++) {
    if ((n & 255) === 0) await souffler();
    if (!lignes[n].trim()) continue;
    const c = cellules(lignes[n], sep), lon = nombre(c[iLon]), lat = nombre(c[iLat]);
    if (c.length > colonnes.length + 1 && sep === ',') trop++;
    if (!valide(lon, lat)) { mauvais++; continue; }
    const z = iAlt < 0 ? NaN : nombre(c[iAlt]) * kAlt, t = iT < 0 ? NaN : heure(c[iT]);
    const r: Repere = iMode >= 0 && nombre(c[iMode]) === 1 ? 'sol' : repere;
    points.push({ lon, lat, z, r: Number.isFinite(z) ? r : 'aucun', ...(Number.isFinite(t) ? { t } : {}) });
    const v = iV < 0 ? NaN : nombre(c[iV]) * (PAR_SECONDE[colonnes[iV].unite] ?? 1);
    if (v > 0.5) vitesses.push(v);
  }
  if (trop > points.length / 2) throw new Error('Virgules décimales et virgules de séparation se mélangent : réenregistrez le tableau avec des points-virgules.');
  if (mauvais) av.push(`${mauvais} ligne${s(mauvais)} sans position (souvent l’attente du GPS), ignorée${s(mauvais)}.`);
  const temps = points.filter((p) => p.t !== undefined).length > points.length * 0.9;
  if (!temps) for (const p of points) delete p.t;
  vitesses.sort((a, b) => a - b);
  return { genre: litchi ? 'mission' : temps ? 'journal' : 'trace', points, vitesse: vitesses.length ? vitesses[vitesses.length >> 1] : undefined, avertissements: av };
}

// ---------------------------------------------------------------- le reste, commun à tous

/** Réduit à n points en gardant, dans chaque tranche, celui qui s'écarte le plus de sa corde. */
function alleger<T extends { q: V3 }>(l: T[], n: number): T[] {
  if (l.length <= n) return l;
  const r = [l[0]], pas = (l.length - 2) / (n - 2);
  for (let k = 0; k < n - 2; k++) {
    const a = r[r.length - 1].q, de = 1 + Math.floor(k * pas), jusque = Math.max(de + 1, 1 + Math.floor((k + 1) * pas)), b = l[Math.min(l.length - 1, jusque)].q;
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], uu = u[0] ** 2 + u[1] ** 2 + u[2] ** 2 || 1;
    let pire = -1, ou = de;
    for (let i = de; i < jusque; i++) {
      const w = [l[i].q[0] - a[0], l[i].q[1] - a[1], l[i].q[2] - a[2]], c = (w[0] * u[0] + w[1] * u[1] + w[2] * u[2]) / uu;
      const d = (w[0] - c * u[0]) ** 2 + (w[1] - c * u[1]) ** 2 + (w[2] - c * u[2]) ** 2;
      if (d > pire) { pire = d; ou = i; }
    }
    r.push(l[ou]);
  }
  r.push(l[l.length - 1]);
  return r;
}

async function finir(lu: Lu, nom: string, solEn: SolEn): Promise<Import> {
  const av = lu.avertissements;
  if (!lu.points.length) throw new Error('Aucune position valable dans ce fichier.');
  const france = (p: { lon: number; lat: number }) => enFrance(p.lon, p.lat);
  let dedans = lu.points.filter(france).length;
  if (!dedans && lu.points.every((p) => enFrance(p.lat, p.lon))) {
    for (const p of [...lu.points, ...(lu.depart ? [lu.depart] : [])]) [p.lon, p.lat] = [p.lat, p.lon];
    lu.zone?.forEach((p) => p.reverse());
    av.push('Latitude et longitude étaient inversées dans le fichier : elles ont été remises en ordre.');
    dedans = lu.points.length;
  }
  if (!dedans) throw new Error('Ce vol est hors de France métropolitaine : la carte ne va pas jusque-là.');
  if (dedans < lu.points.length) { const n = lu.points.length - dedans; av.push(`${n} point${s(n)} hors de France, ignoré${s(n)}.`); lu.points = lu.points.filter(france); }
  if (lu.zone) {
    const zone = lu.zone.filter(([lon, lat]) => enFrance(lon, lat)).map(([lon, lat]) => toL93(lon, lat) as V2), a = zone[0], b = zone[zone.length - 1];
    if (zone.length > 3 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01) zone.pop();
    if (zone.length < 3) throw new Error('Le polygone de ce fichier a moins de trois sommets.');
    return { nom: lu.nom || nom, genre: 'zone', points: zone.map(([x, y]) => [x, y, NaN]), altitudes: 'absentes', zone, avertissements: av };
  }

  let liste: { q: V3; b: Brut }[] = [];
  for (let i = 0; i < lu.points.length; i++) {
    const b = lu.points[i], [x, y] = toL93(b.lon, b.lat);
    liste.push({ q: [x, y, Number.isFinite(b.z) ? b.z : 0], b });
    if ((i & 1023) === 0) await souffler();
  }
  if (liste.length > MAX_POINTS) { av.push(`${liste.length.toLocaleString('fr-FR')} points dans le fichier, ramenés à ${MAX_POINTS.toLocaleString('fr-FR')} en gardant les virages.`); liste = alleger(liste, MAX_POINTS); }
  if (liste.length === 1) av.push('Un seul point dans ce fichier.');

  // Le zéro des hauteurs relatives : le sol du LiDAR au départ d'abord, sinon l'altitude écrite dans le fichier.
  const d = lu.depart, [dx, dy] = d ? toL93(d.lon, d.lat) : [liste[0].q[0], liste[0].q[1]], carte = solEn(dx, dy), sol0 = carte ?? d?.ign69 ?? null;
  const reperes = new Map<Repere, number>();
  for (const { b } of liste) reperes.set(b.r, (reperes.get(b.r) ?? 0) + 1);
  const relatif = (reperes.get('decollage') ?? 0) > 0;
  if (relatif && carte !== null && d?.ign69 !== undefined && Math.abs(carte - d.ign69) > 3) av.push(`Le fichier place le décollage à ${fr(d.ign69)} m, le LiDAR à ${fr(carte)} m : le LiDAR est retenu.`);
  if (relatif && sol0 === null) av.push('Hauteurs relatives au décollage, mais le sol n’est pas connu à cet endroit : altitudes laissées vides.');

  // Sans référence écrite : au niveau de la mer, sauf si le relief l'exclut (la moitié du vol sous terre).
  let flou: Repere = 'ign69';
  const vagues = liste.filter((l) => l.b.r === '?');
  if (vagues.length) {
    const echantillon = vagues.filter((_, i) => i % Math.ceil(vagues.length / 200) === 0).map((l) => [l.b.z, solEn(l.q[0], l.q[1]), ondulation(l.b.lon, l.b.lat)] as const).filter((e): e is readonly [number, number, number] => e[1] !== null);
    const dessous = echantillon.filter(([z, sol]) => z < sol - 5).length;
    if (echantillon.length && dessous > echantillon.length / 2) {
      if (sol0 !== null && min(vagues.map((l) => l.b.z)) > -150) { flou = 'decollage'; av.push('Référence d’altitude absente, et le vol serait sous terre au niveau de la mer : hauteurs comprises comme relatives au décollage. À vérifier.'); }
      else av.push('Référence d’altitude absente, et une partie du vol passe sous le sol : altitudes à vérifier.');
    } else {
      av.push('Le fichier ne dit pas la référence de ses altitudes : niveau de la mer supposé. À vérifier avant de voler.');
      const [a, z] = [echantillon[0], echantillon[echantillon.length - 1]];
      if (a && [a, z].every(([alt, sol, n]) => Math.abs(alt - sol - n) < 6)) av.push(`Départ et arrivée sont environ ${fr(a[2], 0)} m au-dessus du sol, soit l’écart entre ellipsoïde et niveau de la mer : ce sont peut-être des hauteurs ellipsoïdales, donc ${fr(a[2], 0)} m trop hautes ici.`);
    }
  }
  let sansSol = 0;
  const points = liste.map(({ q: [x, y], b }): V3 => {
    const r = b.r === '?' ? flou : b.r;
    let z = NaN;
    if (r === 'ign69') z = b.z;
    else if (r === 'ellipsoide' || r === 'geoide') z = depuisEllipsoide(b.z, b.lon, b.lat);
    else if (r === 'mer') z = depuisEgm96(b.z, b.lon, b.lat);
    else if (r === 'decollage') z = sol0 === null ? NaN : sol0 + b.z;
    else if (r === 'sol') { const g = solEn(x, y); if (g === null) sansSol++; else z = g + b.z; }
    return [x, y, z];
  });
  if (sansSol) av.push(`Hauteurs au-dessus du sol : ${sansSol} point${s(sansSol)} hors de la zone chargée, laissé${s(sansSol)} sans altitude.`);
  if (reperes.get('sol')) av.push('Hauteurs données au-dessus du sol, posées sur le sol du LiDAR.');
  if (reperes.get('mer')) av.push('Altitudes au niveau de la mer du GPS (EGM96), converties en IGN69.');
  const absents = reperes.get('aucun') ?? 0;
  if (absents === liste.length) av.push('Le fichier ne donne pas d’altitude.'); else if (absents) av.push(`${absents} point${s(absents)} sans altitude.`);
  let enterres = 0;
  for (let i = 0; i < points.length; i += Math.ceil(points.length / 2000)) { const p = points[i], g = Number.isFinite(p[2]) ? solEn(p[0], p[1]) : null; if (g !== null) enterres = Math.max(enterres, g - p[2]); }
  if (enterres > 3) av.push(`Le vol passe jusqu’à ${fr(enterres)} m sous le sol du LiDAR : vérifiez la référence d’altitude.`);

  const a = (r: Repere) => (reperes.get(r) ?? 0) > 0;
  const altitudes: Import['altitudes'] = absents === liste.length ? 'absentes' : a('?') ? (flou === 'decollage' ? 'relatives' : 'inconnues') : relatif || a('sol') ? 'relatives' : a('ellipsoide') ? 'ellipsoide' : 'ign69';
  const r: Import = { nom: lu.nom || nom, genre: lu.genre, points, altitudes, avertissements: av };
  // Des heures toutes égales ne disent rien du vol : on ne les garde pas.
  if (liste.length > 1 && liste.every((l) => l.b.t !== undefined) && liste.some((l) => l.b.t !== liste[0].b.t)) {
    r.temps = liste.map((l) => l.b.t! - liste[0].b.t!);
    if (r.temps.some((t, i) => i > 0 && t < r.temps![i - 1])) av.push('Les heures du fichier reculent par endroits.');
    const duree = max(r.temps);
    if (lu.vitesse === undefined && duree > 1) { let L = 0; for (let i = 1; i < points.length; i++) L += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]); lu.vitesse = L / duree; }
  }
  if (r.genre === 'journal' && !r.temps) r.genre = 'trace';
  if (lu.vitesse !== undefined && lu.vitesse > 0) r.vitesse = Math.round(lu.vitesse * 100) / 100;
  return r;
}

export async function importer(fichier: File | { name: string; data: ArrayBuffer }, o: { solEn(x: number, y: number): number | null }): Promise<Import> {
  const taille = 'data' in fichier ? fichier.data.byteLength : fichier.size, nom = fichier.name.replace(/\.[^.]+$/, '') || 'Vol importé';
  if (!taille) throw new Error('Ce fichier est vide.');
  if (taille > MAX_OCTETS) throw new Error(`Ce fichier est trop gros (${Math.round(taille / 1e6)} Mo, 200 Mo au plus).`);
  const d = new Uint8Array('data' in fichier ? fichier.data : await fichier.arrayBuffer());
  let lu: Lu;
  // On se fie au contenu, pas à l'extension : elles sont souvent changées par les messageries.
  if (d[0] === 0x50 && d[1] === 0x4b) lu = await lireKmz(d);
  else {
    const x = (await lireTexte(d)).replace(/^\ufeff/, ''), tete = x.slice(0, 4000).trimStart();
    if (!tete) throw new Error('Ce fichier est vide.');
    if (tete[0] === '{' || tete[0] === '[') {
      let j: Json;
      try { j = JSON.parse(x); } catch { throw new Error('Ce fichier JSON est abîmé ou tronqué.'); }
      if (j?.fileType === 'Plan' || j?.mission?.items) lu = lirePlan(j);
      else if (j?.type) lu = lireGeojson(j);
      else throw new Error('Ce fichier JSON n’est ni un plan QGroundControl ni un GeoJSON.');
    } else if (tete[0] === '<') lu = /<(\w+:)?gpx[\s>]/i.test(tete) ? await lireGpx(x) : /<(\w+:)?(kml|Placemark|Document)[\s>]/.test(tete) ? await lireKml(x) : (() => { throw new Error('Ce fichier XML n’est ni un GPX ni un KML.'); })();
    else if (/^QGC\s+WPL/i.test(tete)) lu = lireWaypoints(x);
    else if (/[\u0000-\u0008]/.test(tete)) throw new Error('Ce fichier est binaire. Les journaux DJI (.txt, .DAT) et PX4 (.ulg) sont à convertir en CSV d’abord, par exemple avec Airdata.');
    else lu = await lireCsv(x);
  }
  return finir(lu, nom, o.solEn);
}
