// Une trace de randonnée : la lire dans un fichier (GPX, KML, GeoJSON), la mesurer, lui trouver ses
// altitudes, l'écrire en GPX. Tout est en Lambert 93 (mètres) et en IGN69, comme la carte.

import { parseGeoFile, toL93, toWgs84, type GeoJSONFeature, type Position } from '@parcelx/douar';

export interface Trace {
  nom: string;
  x: Float64Array;
  y: Float64Array;
  /** Altitude de chaque point ; NaN tant qu'elle n'est pas connue. */
  z: Float64Array;
  /** Pour chaque point, 1 si le segment qui en part est hors des chemins (tracé à main levée). */
  libre?: Uint8Array;
}

export interface Repere { nom: string; x: number; y: number; z: number }

export interface Mesure {
  /** Distance parcourue à chaque point, à plat (m). */
  d: Float64Array;
  longueur: number;
  monte: number;
  descend: number;
  zMin: number;
  zMax: number;
  /** Temps de marche estimé (s), sans les pauses. */
  duree: number;
  /** Faux si des altitudes manquent. */
  complete: boolean;
}

// ---------------------------------------------------------------- lecture
const ECART_MAX = 40;   // au-delà, on ajoute des points : le profil suit le relief entre deux points éloignés (m)

export function creerTrace(nom: string, points: [number, number, number][], libres?: boolean[]): Trace {
  // Les points confondus sont retirés, les longs segments recoupés.
  const xs: number[] = [], ys: number[] = [], zs: number[] = [], ls: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const [x, y, z] = points[i], n = xs.length;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (n) {
      const d = Math.hypot(x - xs[n - 1], y - ys[n - 1]);
      if (d < 0.3) continue;
      const libre = libres?.[i - 1] ? 1 : 0;
      ls[n - 1] = libre;
      const morceaux = Math.ceil(d / ECART_MAX);
      for (let k = 1; k < morceaux; k++) {
        const t = k / morceaux;
        xs.push(xs[n - 1] + (x - xs[n - 1]) * t); ys.push(ys[n - 1] + (y - ys[n - 1]) * t);
        // Sur un chemin, l'altitude se lit entre ses deux sommets ; hors chemin, elle reste à chercher.
        zs.push(libre ? NaN : zs[n - 1] + (z - zs[n - 1]) * t); ls.push(libre);
      }
    }
    xs.push(x); ys.push(y); zs.push(z); ls.push(0);
  }
  return { nom, x: Float64Array.from(xs), y: Float64Array.from(ys), z: Float64Array.from(zs), libre: libres ? Uint8Array.from(ls) : undefined };
}

/** Les traces et les repères d'un fichier GPX, KML ou GeoJSON (lu par le SDK). */
export function lireFichier(texte: string, nomFichier: string): { traces: Trace[]; reperes: Repere[] } {
  const lu = parseGeoFile(texte, null, nomFichier);
  const entites: GeoJSONFeature[] = lu.type === 'FeatureCollection' ? lu.features : lu.type === 'Feature' ? [lu] : [{ type: 'Feature', geometry: lu, properties: {} }];
  const traces: Trace[] = [], reperes: Repere[] = [];
  const point = (c: Position): [number, number, number] => [...toL93(c[0], c[1]), c[2] ?? NaN] as [number, number, number];
  const base = nomFichier.replace(/^.*[\\/]/, '').replace(/\.[a-z0-9]+$/i, '') || 'Trace';
  for (const e of entites) {
    const g = e.geometry, nom = String(e.properties?.name ?? '').trim();
    if (!g) continue;
    if (g.type === 'Point') reperes.push({ nom, x: point(g.coordinates)[0], y: point(g.coordinates)[1], z: g.coordinates[2] ?? NaN });
    // Les segments d'une même trace (pauses du GPS) sont mis bout à bout.
    const lignes = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    const points = lignes.flat().map(point);
    if (points.length > 1) traces.push(creerTrace(nom || (traces.length ? `${base} ${traces.length + 1}` : base), points));
  }
  if (!traces.length) throw new Error('Ce fichier ne contient pas de trace.');
  return { traces, reperes };
}

// ---------------------------------------------------------------- mesure
const SEUIL = 3;   // une montée ou une descente ne compte qu'au-delà (m) : le bruit de l'altitude ne fait pas de dénivelé

/** Durée de marche (s) selon la norme DIN 33466 : 4 km/h à plat, 300 m/h en montée, 500 m/h en descente. */
export function dureeDeMarche(longueur: number, monte: number, descend: number): number {
  const plat = longueur / 4000, pente = monte / 300 + descend / 500;
  return (Math.max(plat, pente) + Math.min(plat, pente) / 2) * 3600;
}

export function mesurer(t: Trace): Mesure {
  const n = t.x.length, d = new Float64Array(n);
  let monte = 0, descend = 0, zMin = Infinity, zMax = -Infinity, repere = NaN, complete = true;
  for (let i = 0; i < n; i++) {
    if (i) d[i] = d[i - 1] + Math.hypot(t.x[i] - t.x[i - 1], t.y[i] - t.y[i - 1]);
    const z = t.z[i];
    if (Number.isNaN(z)) { complete = false; continue; }
    zMin = Math.min(zMin, z); zMax = Math.max(zMax, z);
    if (Number.isNaN(repere)) repere = z;
    else if (z - repere > SEUIL) { monte += z - repere; repere = z; }
    else if (repere - z > SEUIL) { descend += repere - z; repere = z; }
  }
  const longueur = n ? d[n - 1] : 0;
  return { d, longueur, monte, descend, zMin, zMax, duree: dureeDeMarche(longueur, monte, descend), complete };
}

/** Le point de la trace à la distance `s` : sa position, et l'indice du point qui le précède. */
export function pointA(t: Trace, m: Mesure, s: number): { x: number; y: number; z: number; i: number } {
  const n = t.x.length;
  let a = 0, b = n - 1;
  while (b - a > 1) { const c = (a + b) >> 1; if (m.d[c] <= s) a = c; else b = c; }
  const l = m.d[b] - m.d[a], u = l > 0 ? Math.min(1, Math.max(0, (s - m.d[a]) / l)) : 0;
  const za = t.z[a], zb = t.z[b];
  return { x: t.x[a] + (t.x[b] - t.x[a]) * u, y: t.y[a] + (t.y[b] - t.y[a]) * u, z: Number.isNaN(za) ? zb : Number.isNaN(zb) ? za : za + (zb - za) * u, i: a };
}

/** Pente (%) autour du point `i`, lue sur `fenetre` mètres pour ne pas suivre le bruit. */
export function penteA(t: Trace, m: Mesure, i: number, fenetre = 60): number {
  let a = i, b = i;
  while (a > 0 && m.d[i] - m.d[a] < fenetre / 2) a--;
  while (b < t.x.length - 1 && m.d[b] - m.d[i] < fenetre / 2) b++;
  const l = m.d[b] - m.d[a];
  return l > 1 && !Number.isNaN(t.z[a]) && !Number.isNaN(t.z[b]) ? ((t.z[b] - t.z[a]) / l) * 100 : 0;
}

/** Classes de pente, en valeur absolue : la couleur du tracé et du profil. */
export const PENTES: { max: number; couleur: string; nom: string }[] = [
  { max: 6, couleur: '#3fa34d', nom: 'moins de 6 %' },
  { max: 12, couleur: '#b8c22a', nom: '6 à 12 %' },
  { max: 20, couleur: '#f0a202', nom: '12 à 20 %' },
  { max: 30, couleur: '#e4572e', nom: '20 à 30 %' },
  { max: Infinity, couleur: '#a4133c', nom: 'plus de 30 %' },
];
export const classeDePente = (pente: number) => PENTES.findIndex((p) => Math.abs(pente) < p.max);

// ---------------------------------------------------------------- altitudes
const ALTI = 'https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json';
const PAR_DEMANDE = 120, POINTS_MAX = 1800;
const ESSAIS = 6;   // le service de l'IGN limite son débit (429) : on attend, puis on redemande

async function demander(url: string, signal?: AbortSignal): Promise<number[]> {
  for (let essai = 1; ; essai++) {
    const r = await fetch(url, { signal });
    if (r.ok) return ((await r.json()) as { elevations?: number[] }).elevations ?? [];
    if (essai === ESSAIS || (r.status !== 429 && r.status < 500)) throw new Error(`Altimétrie : ${r.status}`);
    // Un peu de hasard : les demandes refusées ensemble ne reviennent pas ensemble.
    await new Promise((fini) => setTimeout(fini, 700 * essai * (1 + Math.random())));
  }
}

/**
 * Donne une altitude aux points qui n'en ont pas. `sol(x, y)` la lit d'abord dans le relief que la carte a
 * déjà chargé (`map.groundHeight`) ; le reste est demandé au service d'altimétrie de l'IGN (RGE ALTI),
 * par lots. Une très longue trace n'est sondée qu'un point sur k, les autres sont interpolés.
 */
export async function completerAltitudes(t: Trace, sol: (x: number, y: number) => number | null, signal?: AbortSignal): Promise<void> {
  const manquants: number[] = [];
  for (let i = 0; i < t.z.length; i++) {
    if (!Number.isNaN(t.z[i])) continue;
    const z = sol(t.x[i], t.y[i]);
    if (z !== null) t.z[i] = z; else manquants.push(i);
  }
  if (!manquants.length) return;
  const un = Math.ceil(manquants.length / POINTS_MAX);
  const sondes = manquants.filter((_, k) => k % un === 0 || k === manquants.length - 1);
  const lots: number[][] = [];
  for (let k = 0; k < sondes.length; k += PAR_DEMANDE) lots.push(sondes.slice(k, k + PAR_DEMANDE));
  let suivant = 0;
  const ouvrier = async () => {
    while (suivant < lots.length) {
      const lot = lots[suivant++];
      const ll = lot.map((i) => toWgs84(t.x[i], t.y[i]));
      const url = `${ALTI}?lon=${ll.map((p) => p[0].toFixed(6)).join('|')}&lat=${ll.map((p) => p[1].toFixed(6)).join('|')}&resource=ign_rge_alti_wld&delimiter=|&zonly=true`;
      try {
        const elevations = await demander(url, signal);
        // −99999 : pas de donnée (hors de France).
        lot.forEach((i, k) => { const z = elevations[k]; if (typeof z === 'number' && z > -1000) t.z[i] = z; });
      } catch { /* ce lot reste sans altitude : la mesure le dira incomplète */ }
    }
  };
  await Promise.all([ouvrier(), ouvrier(), ouvrier()]);
  // Les points non sondés : entre leurs deux voisins connus.
  if (un > 1) for (let k = 0; k < manquants.length; k++) {
    const i = manquants[k];
    if (!Number.isNaN(t.z[i])) continue;
    let a = i - 1, b = i + 1;
    while (a >= 0 && Number.isNaN(t.z[a])) a--;
    while (b < t.z.length && Number.isNaN(t.z[b])) b++;
    if (a >= 0 && b < t.z.length) t.z[i] = t.z[a] + ((t.z[b] - t.z[a]) * (i - a)) / (b - a);
    else if (a >= 0) t.z[i] = t.z[a];
    else if (b < t.z.length) t.z[i] = t.z[b];
  }
}

// ---------------------------------------------------------------- écriture
const xml = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);

/** La trace en GPX 1.1 : les repères en `<wpt>`, les points avec leur altitude. */
export function ecrireGpx(t: Trace, m: Mesure, reperes: Repere[] = []): string {
  const lignes = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Douar · exemple randonnée" xmlns="http://www.topografix.com/GPX/1/1">',
    '  <metadata>',
    `    <name>${xml(t.nom)}</name>`,
    `    <desc>${xml(`${(m.longueur / 1000).toFixed(1)} km · +${Math.round(m.monte)} m / −${Math.round(m.descend)} m`)}</desc>`,
    `    <time>${new Date().toISOString()}</time>`,
    '  </metadata>',
  ];
  const ele = (z: number) => (Number.isNaN(z) ? '' : `<ele>${z.toFixed(1)}</ele>`);
  for (const r of reperes) {
    const [lon, lat] = toWgs84(r.x, r.y);
    lignes.push(`  <wpt lat="${lat.toFixed(7)}" lon="${lon.toFixed(7)}">${ele(r.z)}<name>${xml(r.nom)}</name></wpt>`);
  }
  lignes.push('  <trk>', `    <name>${xml(t.nom)}</name>`, '    <trkseg>');
  for (let i = 0; i < t.x.length; i++) {
    const [lon, lat] = toWgs84(t.x[i], t.y[i]);
    lignes.push(`      <trkpt lat="${lat.toFixed(7)}" lon="${lon.toFixed(7)}">${ele(t.z[i])}</trkpt>`);
  }
  lignes.push('    </trkseg>', '  </trk>', '</gpx>', '');
  return lignes.join('\n');
}

/** Un nom de fichier sans accents ni espaces. */
export const nomDeFichier = (nom: string) =>
  `${nom.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'trace'}.gpx`;

// ---------------------------------------------------------------- écriture des nombres
export const km = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10_000 ? 2 : 1).replace('.', ',')} km`);
export const metres = (m: number) => (Number.isFinite(m) ? `${Math.round(m).toLocaleString('fr-FR')} m` : '–');
export function heures(s: number): string {
  const min = Math.round(s / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}
