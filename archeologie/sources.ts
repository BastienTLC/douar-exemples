// Le croisement : ce que les bases publiques savent déjà du carré.
//   - BD TOPO (Géoplateforme de l'IGN, WFS) : les vestiges recensés, les noms de lieux, et ce qui est
//     moderne (bâtiments, routes, plans d'eau), pour écarter les fausses pistes ;
//   - Wikidata : les sites et monuments décrits, dont les monuments historiques (base Mérimée) ;
//   - les cartes de Cassini (XVIIIe siècle) et d'état-major (XIXe), en image, à lire soi-même.
// Rien n'est exhaustif : la carte archéologique nationale, tenue par les services régionaux de
// l'archéologie, n'est pas publique. « Non répertorié ici » ne veut pas dire inconnu.

import { toL93, toWgs84 } from '@parcelx/douar';
import type { Anomalie } from './detecteur';
import type { Carre } from './terrain';

type P2 = [number, number];
export interface Lieu { nom: string; genre: string; x: number; y: number; source: string; lien?: string }
export interface Contexte {
  /** Vestiges et monuments recensés. */
  sites: Lieu[];
  /** Noms de lieux qui évoquent un ouvrage ancien. */
  noms: Lieu[];
  batiments: P2[]; routes: P2[]; eaux: P2[][];
  /** Les sources qui n'ont pas répondu. */
  absentes: string[];
}

const ANCIEN = /(?<!\p{L})(mottes?|ch[aâ]tel\p{L}*|ch[aâ]teau\p{L}*|castel\p{L}*|castéra\p{L}*|c[aâ]teli\p{L}*|castellum|kastell?\p{L}*|camp|enceinte|oppidum|forteresse|ferté|tombes?|tumulus|tombelles?|tertre|fossés?|redoute|retranchements?|remparts?|vieille cour|césar|romaine?s?|gaulois\p{L}*|sarrasins?)(?!\p{L})/iu;
const VESTIGE = /vestige|mégalithe|ruines/i;
const SITE = /arch[ée]olog|motte|enceinte|oppidum|tumulus|château|camp|fort|m[ée]galith|dolmen|menhir|villa|n[ée]cropole|abbaye|prieur[ée]|ruine|cromlech|castrum|manoir/i;

const WFS = 'https://data.geopf.fr/wfs/ows';
interface Entite { properties: Record<string, string | null>; geometry: { type: string; coordinates: unknown } }

async function bdtopo(couche: string, c: Carre, marge: number, signal: AbortSignal): Promise<Entite[]> {
  const q = new URLSearchParams({
    SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', OUTPUTFORMAT: 'application/json', SRSNAME: 'EPSG:2154', COUNT: '4000',
    TYPENAMES: `BDTOPO_V3:${couche}`, BBOX: `${c.x0 - marge},${c.y0 - marge},${c.x0 + c.cote + marge},${c.y0 + c.cote + marge},EPSG:2154`,
  });
  const r = await fetch(`${WFS}?${q}`, { signal });
  if (!r.ok) throw new Error(`IGN ${r.status}`);
  return (await r.json()).features;
}

/** Les sommets d'une géométrie GeoJSON, à plat. */
function sommets(g: Entite['geometry']): P2[] {
  const out: P2[] = [];
  const lire = (v: unknown) => { if (Array.isArray(v)) typeof v[0] === 'number' ? out.push([v[0], v[1] as number]) : v.forEach(lire); };
  lire(g.coordinates);
  return out;
}
const milieu = (p: P2[]): P2 => [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];

async function wikidata(c: Carre, signal: AbortSignal): Promise<Lieu[]> {
  const [lon, lat] = toWgs84(c.x0 + c.cote / 2, c.y0 + c.cote / 2);
  const sparql = `SELECT ?i ?iLabel ?c ?mh (GROUP_CONCAT(DISTINCT ?tl;separator=", ") AS ?t) WHERE {
    SERVICE wikibase:around { ?i wdt:P625 ?c. bd:serviceParam wikibase:center "Point(${lon.toFixed(5)} ${lat.toFixed(5)})"^^geo:wktLiteral; wikibase:radius "${(c.cote * 0.00085).toFixed(2)}". }
    OPTIONAL { ?i wdt:P380 ?mh } OPTIONAL { ?i wdt:P31/rdfs:label ?tl FILTER(LANG(?tl) = "fr") }
    SERVICE wikibase:label { bd:serviceParam wikibase:language "fr,en". }
  } GROUP BY ?i ?iLabel ?c ?mh LIMIT 200`;
  const r = await fetch(`https://query.wikidata.org/sparql?${new URLSearchParams({ query: sparql, format: 'json' })}`, { signal });
  if (!r.ok) throw new Error(`Wikidata ${r.status}`);
  const lignes = (await r.json()).results.bindings as Record<string, { value: string }>[];
  return lignes.flatMap((l) => {
    const m = /Point\((\S+) (\S+)\)/.exec(l.c.value), genre = l.t?.value ?? '';
    if (!m || !(l.mh || SITE.test(genre))) return [];
    const [x, y] = toL93(+m[1], +m[2]);
    return [{ nom: l.iLabel.value, genre: l.mh ? 'monument historique' : genre, x, y, source: 'Wikidata', lien: l.i.value.replace('http:', 'https:') }];
  });
}

/** Interroge toutes les sources à la fois ; celle qui ne répond pas est signalée, les autres servent. */
export async function croiser(c: Carre, signal: AbortSignal): Promise<Contexte> {
  const ctx: Contexte = { sites: [], noms: [], batiments: [], routes: [], eaux: [], absentes: [] };
  const limite = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
  const essai = (nom: string, p: Promise<void>) => p.catch(() => { if (!ctx.absentes.includes(nom)) ctx.absentes.push(nom); });
  await Promise.all([
    essai('BD TOPO', bdtopo('zone_d_activite_ou_d_interet', c, 150, limite).then((l) => l.forEach((f) => {
      const p = f.properties, [x, y] = milieu(sommets(f.geometry));
      if (VESTIGE.test(p.nature ?? '')) ctx.sites.push({ nom: p.toponyme ?? p.nature_detaillee ?? p.nature!, genre: (p.nature_detaillee ?? p.nature!).toLowerCase(), x, y, source: 'IGN BD TOPO' });
    }))),
    essai('BD TOPO', bdtopo('toponymie', c, 300, limite).then((l) => l.forEach((f) => {
      const nom = f.properties.graphie_du_toponyme ?? '', [x, y] = milieu(sommets(f.geometry));
      // Les noms de rues, d'équipements et de cours d'eau (« fossé 01 de la commune de… ») ne disent rien du terrain.
      if (ANCIEN.test(nom) && !/route|voie|[ée]quipement|transport|activité|hydro|eau/i.test(f.properties.classe_de_l_objet ?? '') && !ctx.noms.some((n) => n.nom === nom)) ctx.noms.push({ nom, genre: 'nom de lieu', x, y, source: 'IGN BD TOPO' });
    }))),
    essai('BD TOPO', bdtopo('batiment', c, 20, limite).then((l) => { ctx.batiments = l.map((f) => milieu(sommets(f.geometry))); })),
    essai('BD TOPO', bdtopo('troncon_de_route', c, 20, limite).then((l) => l.forEach((f) => {
      if (/sentier|escalier/i.test(f.properties.nature ?? '')) return;
      // La route en points tous les 4 m : il suffit alors de compter ceux qui longent le tour.
      const p = sommets(f.geometry);
      for (let i = 1; i < p.length; i++) {
        const d = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
        for (let s = 0; s < d; s += 4) ctx.routes.push([p[i - 1][0] + ((p[i][0] - p[i - 1][0]) * s) / d, p[i - 1][1] + ((p[i][1] - p[i - 1][1]) * s) / d]);
      }
    }))),
    essai('BD TOPO', bdtopo('plan_d_eau', c, 20, limite).then((l) => { ctx.eaux = l.map((f) => sommets(f.geometry)); })),
    essai('Wikidata', wikidata(c, limite).then((l) => { ctx.sites.push(...l); })),
  ]);
  signal.throwIfAborted();
  return ctx;
}

// ---------------------------------------------------------------- une anomalie devient une piste
export interface Piste {
  id: number;
  /** Centre et tour, en Lambert 93. */
  x: number; y: number; contour: P2[];
  titre: string; idee: string;
  note: number; fermeture: number; diametre: number; hauteur: number;
  /** Ce que chaque vue du relief apporte à la note, de 0 à 1. */
  vues: Anomalie['vues'];
  /** Le site recensé à cet endroit, s'il y en a un. */
  connu: Lieu | null;
  /** Un nom de lieu parlant à moins de 400 m. */
  indice: Lieu | null;
  /** Pourquoi la forme pourrait être moderne. */
  doute: string | null;
}

function nommer(a: Anomalie): [string, string] {
  if (a.forme === 'butte') {
    return a.hauteur >= 2.5 ? ['Butte', 'Motte castrale, tumulus ou remblai'] : ['Petite butte', 'Tumulus, plateforme ou déblais'];
  }
  const plan = a.plan === 'quadrangle' ? ' carrée' : a.plan === 'rond' ? ' ronde' : '';
  return a.forme === 'fosse' ? [`Enceinte${plan} à fossé`, 'Enclos, maison forte ou parcelle fossoyée'] : [`Enceinte${plan} à talus`, 'Camp, enclos ou parcellaire ancien'];
}

function dedans(p: P2, poly: P2[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[j];
    if ((ay > p[1]) !== (by > p[1]) && p[0] < ((bx - ax) * (p[1] - ay)) / (by - ay) + ax) c = !c;
  }
  return c;
}
/** Distance d'un point au tracé fermé. */
function auTrace(p: P2, poly: P2[]): number {
  let d = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j], ux = poly[i][0] - ax, uy = poly[i][1] - ay, L = ux * ux + uy * uy || 1;
    const t = Math.min(1, Math.max(0, ((p[0] - ax) * ux + (p[1] - ay) * uy) / L));
    d = Math.min(d, Math.hypot(p[0] - ax - t * ux, p[1] - ay - t * uy));
  }
  return d;
}

/** Range les anomalies en pistes : le connu, le possible, et ce que le monde moderne explique (écarté). */
export function pister(anomalies: Anomalie[], c: Carre, ctx: Contexte, seuil = 0.6, max = 24): Piste[] {
  const pistes: Piste[] = [];
  for (const a of anomalies) {
    const x = c.x0 + a.x, y = c.y0 + c.cote - a.y;
    const contour = a.contour.map(([u, v]): P2 => [c.x0 + u, c.y0 + c.cote - v]);
    const R = Math.max(...contour.map((p) => Math.hypot(p[0] - x, p[1] - y))), loin = (p: P2) => Math.hypot(p[0] - x, p[1] - y);
    const tour = contour.reduce((s, p, i) => { const q = contour[(i + 1) % contour.length]; return s + Math.hypot(p[0] - q[0], p[1] - q[1]); }, 0);
    const proche = (l: Lieu[], d: number) => l.filter((s) => loin([s.x, s.y]) < d).sort((p, q) => loin([p.x, p.y]) - loin([q.x, q.y]))[0] ?? null;

    const connu = proche(ctx.sites, Math.max(60, R + 30));
    const batis = ctx.batiments.filter((b) => loin(b) < R + 4 && dedans(b, contour)).length;
    const borde = (ctx.routes.filter((r) => loin(r) < R + 10 && auTrace(r, contour) < 8).length * 4) / tour;
    const eau = ctx.eaux.some((e) => { const m = milieu(e); return loin(m) < R && dedans(m, contour); });
    const doute = batis ? 'bâtiment sur place' : borde > 0.3 ? 'bordée par une route' : eau ? 'plan d’eau' : null;
    // Un site recensé reste, quoi qu'il en soit ; une forme qui a une explication moderne perd des points.
    const note = Math.min(1, a.note) * (doute && !connu ? 0.55 : 1);
    if (note < (connu ? 0.4 : seuil)) continue;
    const [titre, idee] = nommer(a);
    pistes.push({ id: 0, x, y, contour, titre, idee, note, fermeture: a.fermeture, diametre: a.diametre, hauteur: a.hauteur, vues: a.vues, connu, indice: proche(ctx.noms, 400), doute });
  }
  // Un site recensé ne nomme que la forme la plus nette qui l'entoure.
  const pris = new Set<Lieu>();
  pistes.sort((p, q) => q.note - p.note);
  for (const p of pistes) if (p.connu) { if (pris.has(p.connu)) p.connu = null; else pris.add(p.connu); }
  // Le même ouvrage vu deux fois : on garde le site recensé, sinon la forme la mieux notée. Une petite motte dans
  // une grande enceinte, elle, reste.
  const rang = [...pistes].sort((p, q) => Number(!!q.connu) - Number(!!p.connu));
  const double = new Set(rang.filter((p, i) => rang.slice(0, i).some((q) => p.diametre > 0.5 * q.diametre && p.diametre < 2 * q.diametre && (dedans([p.x, p.y], q.contour) || dedans([q.x, q.y], p.contour)))));
  return pistes.filter((p) => !double.has(p) && (p.connu || p.note >= seuil)).slice(0, max).map((p, i) => ({ ...p, id: i + 1 }));
}

/** Une image de l'IGN centrée sur la piste : photo aérienne, état-major ou Cassini. */
export function imageIgn(couche: 'photo' | 'etatmajor' | 'cassini', p: { x: number; y: number }, cote: number, px = 240): string {
  const noms = { photo: 'ORTHOIMAGERY.ORTHOPHOTOS', etatmajor: 'GEOGRAPHICALGRIDSYSTEMS.ETATMAJOR40', cassini: 'AN-IGNF_GEOGRAPHICALGRIDSYSTEMS.CASSINI' };
  const d = cote / 2;
  return `https://data.geopf.fr/wms-r/wms?${new URLSearchParams({
    SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: noms[couche], STYLES: '', CRS: 'EPSG:2154', FORMAT: 'image/jpeg',
    BBOX: `${Math.round(p.x - d)},${Math.round(p.y - d)},${Math.round(p.x + d)},${Math.round(p.y + d)}`, WIDTH: String(px), HEIGHT: String(px),
  })}`;
}
