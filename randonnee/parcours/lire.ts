// Lire une trace : GPX, KML ou GeoJSON, tels qu'on les trouve vraiment (espaces de noms, virgules, altitudes à 0, fichiers
// coupés, 100 000 points). `parseGeoFile` du SDK jette l'altitude d'un KML posé au sol et passe par du GeoJSON : ici, une
// seule lecture en flux donne des Lambert 93 et garde les repères.
import { toL93 } from '@parcelx/douar';
import type { Parcours, V3 } from '../types';
import { densifier, identifiant, nommer } from './ligne';
import { parcourir } from './xml';

const POINTS_MAX = 30_000, OCTETS_MAX = 80e6;
interface Brut { nom: string; segments: number[][]; }
interface Lu { traces: Brut[]; reperes: { nom: string; point: V3 }[]; dehors: { n: number; lon: number; lat: number }; points: number }

/** La métropole et ses voisins immédiats (une trace peut passer la frontière). */
const ici = (lon: number, lat: number) => lon >= -5.8 && lon <= 10.2 && lat >= 41 && lat <= 51.6;
const nombre = (t: string | null | undefined) => { const s = (t ?? '').trim(); return s ? Number(s.includes(',') && !s.includes('.') ? s.replace(',', '.') : s) : NaN; };
const altitude = (z: number) => (z > -100 && z < 5000 ? z : NaN);

class Pose {
  readonly r: Lu = { traces: [], reperes: [], dehors: { n: 0, lon: 0, lat: 0 }, points: 0 };
  /** Un point lisible, en Lambert 93 ; null s'il est faux ou hors de France. */
  point(lon: number, lat: number, z: number): V3 | null {
    if (!(Math.abs(lon) <= 180 && Math.abs(lat) <= 90) || (lon === 0 && lat === 0)) return null;
    this.r.points++;
    if (!ici(lon, lat)) { if (!this.r.dehors.n++) { this.r.dehors.lon = lon; this.r.dehors.lat = lat; } return null; }
    const [x, y] = toL93(lon, lat); return [x, y, altitude(z)];
  }
  dans(s: number[], p: V3 | null) { if (p) s.push(p[0], p[1], p[2]); }
}

export function lire(texte: string, nomFichier: string): Parcours[] {
  const t = texte.replace(/^[\s\ufeff\u0000]+/, ''), base = nommer(nomFichier.replace(/^.*[\\/]/, '').replace(/\.(gpx|kml|geojson|json|xml|txt)$/i, '').replace(/_+/g, ' '), 'Trace importée');
  if (!t) throw new Error('Ce fichier est vide.');
  if (t.length > OCTETS_MAX) throw new Error('Ce fichier est trop gros (plus de 80 Mo).');
  if (t.startsWith('PK')) throw new Error('C’est une archive (KMZ ou ZIP) : décompressez-la, puis ouvrez le fichier .kml ou .gpx qu’elle contient.');
  if (t.slice(0, 16).includes('.FIT')) throw new Error('C’est un fichier de montre (.fit) : exportez la sortie au format GPX depuis l’application de la montre.');
  const pose = new Pose(), debut = t.slice(0, 4000).toLowerCase();
  if (t[0] === '{' || t[0] === '[') geojson(t, pose);
  else if (/<(\w+:)?gpx[\s>]/.test(debut) || (!/<(\w+:)?kml[\s>]/.test(debut) && /<(\w+:)?(trkpt|rtept|wpt)[\s>]/i.test(t.slice(0, 1e5)))) gpx(t, pose);
  else if (/<(\w+:)?(kml|placemark)[\s>]/.test(debut)) kml(t, pose);
  else if (/<!doctype html|<html[\s>]/.test(debut)) throw new Error('C’est une page web, pas une trace : téléchargez le fichier GPX lui-même.');
  else if (/<trainingcenterdatabase/.test(debut)) throw new Error('Le format TCX n’est pas lu : exportez la sortie en GPX.');
  else throw new Error('Format inconnu : il faut un fichier GPX, KML ou GeoJSON.');
  return assembler(pose.r, base);
}

function assembler(r: Lu, base: string): Parcours[] {
  const lignes: { nom: string; l: Float64Array }[] = [];
  for (const t of r.traces) {
    // Les segments d'une trace se suivent (GPS coupé, pause) : on les relie, sauf s'ils sont à plus d'un kilomètre.
    const bouts: number[][] = [];
    for (const s of t.segments) {
      if (!s.length) continue; const a = bouts[bouts.length - 1], k = a?.length;
      if (a && Math.hypot(a[k - 3] - s[0], a[k - 2] - s[1]) < 1000) for (let i = 0; i < s.length; i++) a.push(s[i]); else bouts.push(s.slice());
    }
    const nets = bouts.map(nettoyer).filter((l): l is Float64Array => l !== null);
    nets.forEach((l, i) => lignes.push({ nom: nets.length > 1 && t.nom ? `${t.nom} (${i + 1})` : t.nom, l }));
  }
  if (!lignes.length) {
    const d = r.dehors;
    if (d.n && d.n * 2 > r.points) throw new Error(`Cette trace est hors de France métropolitaine (vers ${Math.abs(d.lat).toFixed(1)}° ${d.lat < 0 ? 'S' : 'N'}, ${Math.abs(d.lon).toFixed(1)}° ${d.lon < 0 ? 'O' : 'E'}) : la carte ne couvre que la métropole et la Corse.`);
    if (r.reperes.length) throw new Error(`Ce fichier ne contient que des points de repère (${r.reperes.length}), aucune trace à suivre.`);
    throw new Error('Aucune trace dans ce fichier.');
  }
  const creeLe = Date.now(), P = lignes.map(({ nom, l }, i): Parcours => ({ id: identifiant(), nom: nommer(nom, lignes.length > 1 ? `${base} (${i + 1})` : base), ligne: densifier(l).ligne, reperes: [], origine: 'fichier', creeLe }));
  // Chaque repère va à la trace la plus proche (lue à gros pas : 2 000 points au plus).
  for (const w of r.reperes.slice(0, 2000)) {
    let b = P[0], d = Infinity; if (P.length > 1) for (const p of P) for (let i = 0, k = 3 * Math.ceil(p.ligne.length / 6000); i < p.ligne.length; i += k) { const e = Math.hypot(p.ligne[i] - w.point[0], p.ligne[i + 1] - w.point[1]); if (e < d) { d = e; b = p; } }
    b.reperes.push(w);
  }
  return P;
}

/** Points doublés, altitudes fantômes, traces énormes. null : moins de deux points distincts. */
function nettoyer(s: number[]): Float64Array | null {
  const n = s.length / 3; let L = 0, nuls = 0, connus = 0;
  for (let i = 0; i < n; i++) { if (i) L += Math.hypot(s[3 * i] - s[3 * i - 3], s[3 * i + 1] - s[3 * i - 2]); if (s[3 * i + 2] === 0) nuls++; if (s[3 * i + 2] === s[3 * i + 2]) connus++; }
  // Au-delà de 30 000 points, on espace : une trace à 1 point par seconde n'en est pas moins juste.
  const pas = n > POINTS_MAX ? Math.max(0.05, L / POINTS_MAX) : 0.05, r: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = s[3 * i], y = s[3 * i + 1], z = s[3 * i + 2], k = r.length;
    if (k && Math.hypot(x - r[k - 3], y - r[k - 2]) < pas) { if (r[k - 1] !== r[k - 1]) r[k - 1] = z; if (i === n - 1 && k > 3 && Math.hypot(x - r[k - 3], y - r[k - 2]) > 0.05) { r[k - 3] = x; r[k - 2] = y; r[k - 1] = z; } continue; }
    r.push(x, y, z);
  }
  if (r.length < 6) return null;
  // 0 m partout, ou un 0 isolé en pleine montagne : le logiciel ne savait pas.
  if (nuls) { const tous = nuls >= 0.95 * connus; let avant = NaN; for (let i = 2; i < r.length; i += 3) { if (r[i] !== 0) { if (r[i] === r[i]) avant = r[i]; continue; } let j = i + 3; while (j < r.length && !(r[j] !== 0 && r[j] === r[j])) { j += 3; if (j - i > 300) break; } const apres = j < r.length ? r[j] : NaN; if (tous || Math.abs(avant) > 40 || Math.abs(apres) > 40) r[i] = NaN; } }
  return new Float64Array(r);
}

// ---------------------------------------------------------------- GPX
function gpx(t: string, pose: Pose) {
  const r = pose.r, routes: Brut[] = []; let trace: Brut | null = null, seg: number[] = [], lon = NaN, lat = NaN, z = NaN, nomPoint = '', dansPoint = '', ext = 0, poseEn = -1;
  parcourir(t, {
    ouvre(n, a) {
      if (n === 'trk' || n === 'rte') { trace = { nom: '', segments: [] }; if (n === 'rte') trace.segments.push((seg = [])); (n === 'trk' ? r.traces : routes).push(trace); }
      else if (n === 'trkseg') { seg = []; if (!trace) r.traces.push((trace = { nom: '', segments: [] })); trace.segments.push(seg); }
      else if (n === 'trkpt' || n === 'rtept' || n === 'wpt') { lon = nombre(a('lon')); lat = nombre(a('lat')); z = NaN; nomPoint = ''; dansPoint = n; poseEn = -1; if (n === 'trkpt' && !trace) { seg = []; r.traces.push((trace = { nom: '', segments: [seg] })); } }
      // Garmin : le vrai chemin entre deux points de route est dans les extensions. Le point de route passe d'abord.
      else if (n === 'rpt' && dansPoint === 'rtept') { if (poseEn < 0) { poseEn = seg.length; pose.dans(seg, pose.point(lon, lat, z)); } pose.dans(seg, pose.point(nombre(a('lon')), nombre(a('lat')), NaN)); }
      else if (n === 'extensions') ext++;
    },
    ferme(n, texte) {
      if (n === 'extensions') ext--;
      else if (n === 'ele' && dansPoint && !ext) z = nombre(texte);
      else if (n === 'name' && !ext) { if (dansPoint) nomPoint = texte; else if (trace && !trace.nom) trace.nom = nommer(texte, ''); }
      else if (n === dansPoint) {
        dansPoint = '';
        if (n === 'wpt') { const p = pose.point(lon, lat, z); if (p) r.reperes.push({ nom: nommer(nomPoint, 'Repère', 80), point: p }); }
        else if (poseEn < 0) pose.dans(seg, pose.point(lon, lat, z));
      } else if (n === 'trk' || n === 'rte') trace = null;
    },
  });
  r.traces.push(...routes);
}

// ---------------------------------------------------------------- KML
function kml(t: string, pose: Pose) {
  const r = pose.r; let nom = '', mode = '', polygone = 0, points: V3[] = [], segments: number[][] = [], coords = '', piste: number[] | null = null;
  const finir = () => { // la fin d'un Placemark : ses lignes forment une trace, ses points des repères
    if (segments.length) r.traces.push({ nom, segments }); for (const point of points) r.reperes.push({ nom: nom || 'Repère', point }); nom = ''; segments = []; points = [];
  };
  /** « relativeToGround » : une hauteur au-dessus du sol, pas une altitude. */
  const sansSol = (s: number[]) => { if (mode === 'relativetoground') for (let i = 2; i < s.length; i += 3) s[i] = NaN; return s; };
  parcourir(t, {
    ouvre(n) {
      if (n === 'placemark') finir(); else if (n === 'polygon') polygone++;
      else if (n === 'linestring' || n === 'linearring' || n === 'point') { coords = ''; mode = ''; } else if (n === 'track') { piste = []; mode = ''; }
    },
    ferme(n, x) {
      if (n === 'name') nom ||= nommer(x.replace(/<[^>]*>/g, ' '), '');
      else if (n === 'placemark') finir(); else if (n === 'polygon') polygone--;
      else if (n === 'altitudemode') mode = x.trim().toLowerCase(); else if (n === 'coordinates') coords = x;
      else if (n === 'coord' && piste) { const v = x.trim().split(/[\s,]+/).map(Number); pose.dans(piste, pose.point(v[0], v[1], v[2])); }
      else if (n === 'track' && piste) { segments.push(sansSol(piste)); piste = null; }
      else if ((n === 'linestring' || n === 'linearring' || n === 'point') && !polygone) {
        const s: number[] = []; for (const m of coords.replace(/\s*,\s*/g, ',').split(/\s+/)) if (m) { const v = m.split(','); pose.dans(s, pose.point(parseFloat(v[0]), parseFloat(v[1]), v[2] ? parseFloat(v[2]) : NaN)); }
        sansSol(s); if (n !== 'point') segments.push(s); else if (s.length) points.push([s[0], s[1], s[2] === 0 ? NaN : s[2]]);
      }
    },
  });
  finir();
}

// ---------------------------------------------------------------- GeoJSON
function geojson(t: string, pose: Pose) {
  let o: unknown; try { o = JSON.parse(t); } catch { throw new Error('Ce fichier GeoJSON est illisible (il est peut-être coupé).'); }
  type J = { type?: unknown; features?: unknown; geometry?: unknown; geometries?: unknown; coordinates?: unknown; properties?: Record<string, unknown> | null };
  const r = pose.r, l93 = /2154/.test(JSON.stringify((o as { crs?: unknown })?.crs ?? '')), titre = (g: J) => { const p = g.properties, n = p?.name ?? p?.nom ?? p?.title ?? p?.Name; return typeof n === 'string' ? nommer(n, '') : ''; };
  const point = (c: unknown): V3 | null => {
    if (!Array.isArray(c) || typeof c[0] !== 'number' || typeof c[1] !== 'number') return null; const z = typeof c[2] === 'number' ? c[2] : NaN;
    // Lambert 93 annoncé, ou évident : des mètres là où il faudrait des degrés.
    if (l93 || (c[0] > 1e5 && c[0] < 1.3e6 && c[1] > 6e6 && c[1] < 7.2e6)) { r.points++; return c[0] > 0 && c[0] < 1.4e6 && c[1] > 5.9e6 && c[1] < 7.3e6 ? [c[0], c[1], altitude(z)] : null; }
    return pose.point(c[0], c[1], z);
  };
  const segment = (c: unknown) => { const s: number[] = []; if (Array.isArray(c)) for (const p of c) pose.dans(s, point(p)); return s; };
  const lireObjet = (g: J | null, nom: string, fond: number): void => {
    if (!g || typeof g !== 'object' || fond > 20) return; const liste = (v: unknown) => (Array.isArray(v) ? (v as J[]) : []);
    switch (g.type) {
      case 'FeatureCollection': for (const f of liste(g.features)) lireObjet(f, '', fond + 1); break;
      case 'Feature': lireObjet(g.geometry as J, titre(g), fond + 1); break;
      case 'GeometryCollection': for (const f of liste(g.geometries)) lireObjet(f, nom, fond + 1); break;
      case 'LineString': r.traces.push({ nom, segments: [segment(g.coordinates)] }); break;
      case 'MultiLineString': r.traces.push({ nom, segments: liste(g.coordinates).map(segment) }); break;
      case 'Point': case 'MultiPoint': for (const c of g.type === 'Point' ? [g.coordinates] : liste(g.coordinates)) { const p = point(c); if (p) r.reperes.push({ nom: nom || 'Repère', point: p[2] === 0 ? [p[0], p[1], NaN] : p }); } break;
    }
  };
  if (Array.isArray(o)) lireObjet({ type: 'LineString', coordinates: o }, '', 0); else lireObjet(o as J, '', 0);
}
