// Les restrictions de l'espace aérien pour les drones : la carte de l'IGN et de la DGAC (catégorie ouverte et
// aéromodélisme), lue par son service WFS public. Elle est INFORMATIVE : ni NOTAM ni zones temporaires, des
// contours d'agglomération indicatifs, et une édition qui date (voir EDITION).

import type { Grille, V2 } from '../types';

export interface ZoneDrone {
  /** Lambert 93, extérieurs et trous mêlés (règle pair-impair), coupés un peu au-delà de la zone demandée. */
  anneaux: V2[][];
  /** Mètres au-dessus du sol ; 0 = interdit ; 120 = pas de plafond propre (notification seulement). */
  plafond: number;
  texte: string;
  /**
   * « agglomeration » : interdit au-dessus de l'espace PUBLIC, avec des exceptions pour les professionnels.
   * « aerodrome » : plafond compté depuis l'altitude de la piste. « notification » : à annoncer, sans plafond.
   */
  sorte: 'agglomeration' | 'aerodrome' | 'autre' | 'notification';
  /** Altitude (m) d'où se compte le plafond près d'un aérodrome ; null : le sol, ou une altitude non publiée. */
  reference: number | null;
  /** Vol à notifier avant, au-delà de 900 g. */
  notification: boolean;
}

export interface LectureZones {
  zones: ZoneDrone[];
  /** Édition des données ; null si le service n'a pas répondu : on ne sait alors RIEN des restrictions. */
  date: string | null;
  source: string;
  /** Pourquoi la lecture a échoué, en français ; null si tout va bien. */
  panne: string | null;
}

export const SOURCE_ZONES = 'https://cartes.gouv.fr/explorer-les-cartes/?l=TRANSPORTS.DRONES.RESTRICTIONS%24GEOPORTAIL:OGC:WMTS(2;0.9;1;0),ORTHOIMAGERY.ORTHOPHOTOS%24GEOPORTAIL:OGC:WMTS(1;1;1;1)&permalink=yes';
const WFS = 'https://data.geopf.fr/wfs/ows', COUCHE = 'TRANSPORTS.DRONES.RESTRICTIONS:carte_restriction_drones_lf';
/** Édition annoncée par le GetCapabilities du service (5 Mo : lu une fois, le 2026-12-22). L'image de la même carte est de juin 2026. */
const EDITION = '2025-07-01';
const MARGE = 300, PAGE = 1000;

/** Les listes vraiment lues : `bilan` ne dit « aucune restriction » que pour elles, jamais pour une panne. */
const lues = new WeakSet<ZoneDrone[]>();
export const zonesLues = (z: ZoneDrone[]) => lues.has(z);

export async function zonesDrones(g: { x0: number; y0: number; cote: number }, signal?: AbortSignal): Promise<LectureZones> {
  const a = [g.x0 - MARGE, g.y0 - MARGE, g.x0 + g.cote + MARGE, g.y0 + g.cote + MARGE] as const, [u, v, w, h] = a.map((n) => n.toFixed(1));
  // INTERSECTS et non BBOX : le service compare des boîtes, et rend alors des zones de 2 Mo qui couvrent la
  // moitié de la France sans toucher la nôtre.
  const base = { SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: COUCHE, OUTPUTFORMAT: 'application/json', SRSNAME: 'EPSG:2154', COUNT: String(PAGE),
    CQL_FILTER: `INTERSECTS(geom,SRID=2154;POLYGON((${u} ${v},${w} ${v},${w} ${h},${u} ${h},${u} ${v})))` };
  const zones: ZoneDrone[] = [];
  try {
    for (let debut = 0; ; debut += PAGE) {
      const f = await page(`${WFS}?${new URLSearchParams({ ...base, STARTINDEX: String(debut) })}`, signal);
      for (const e of f) zones.push(...lire(e, a));
      if (f.length < PAGE) break;
    }
  } catch (e) {
    if (signal?.aborted) throw signal.reason;
    return { zones: [], date: null, source: SOURCE_ZONES, panne: `La carte des restrictions de l’IGN n’a pas pu être lue (${e instanceof Error ? e.message : 'réseau'}).` };
  }
  lues.add(zones);
  return { zones, date: EDITION, source: SOURCE_ZONES, panne: null };
}

interface Entite { geometry: { type: string; coordinates: unknown } | null; properties: { limite?: string | null; remarque?: string | null } }

async function page(url: string, signal?: AbortSignal): Promise<Entite[]> {
  for (let essai = 0; ; essai++) {
    let refus = 'réseau', definitif = false;
    try {
      const delai = AbortSignal.timeout(20_000), r = await fetch(url, { signal: signal ? AbortSignal.any([signal, delai]) : delai });
      if (r.ok) {
        const j = await r.json().catch(() => null) as { features?: Entite[] } | null;
        if (Array.isArray(j?.features)) return j.features;
        refus = 'réponse illisible';
      } else { refus = `erreur ${r.status}`; definitif = r.status < 500 && r.status !== 429; }
    } catch (e) { if (signal?.aborted) throw e; }
    if (essai === 2 || definitif) throw new Error(refus);
    await new Promise((ok) => setTimeout(ok, 1100 * (essai + 1)));   // le service admet peu de requêtes par seconde
  }
}

/** Une entité du service devient une zone par polygone, coupée à la boîte. */
function lire(e: Entite, boite: readonly [number, number, number, number]): ZoneDrone[] {
  if (!e.geometry) return [];
  const limite = e.properties.limite?.replace(/\s*\*\s*$/, '').trim() ?? '', remarque = e.properties.remarque?.trim() ?? '';
  const haut = /(\d+)\s*m\b/.exec(limite), notification = /notification/i.test(remarque), alt = /altitude de référence[^:]*:\s*(-?\d+(?:[.,]\d+)?)\s*m/i.exec(remarque);
  const sorte: ZoneDrone['sorte'] = !limite && notification ? 'notification' : /agglomération/i.test(remarque) ? 'agglomeration' : /altitude de référence/i.test(remarque) ? 'aerodrome' : 'autre';
  // Une limite qu'on ne comprend pas se lit comme une interdiction : le doute ne profite pas au vol.
  const z = { plafond: sorte === 'notification' ? 120 : haut ? +haut[1] : 0, sorte, notification, reference: alt ? +alt[1].replace(',', '.') : null, texte: [limite, remarque].filter(Boolean).join('. ') || 'Restriction sans précision' };
  const polys = (e.geometry.type === 'Polygon' ? [e.geometry.coordinates] : e.geometry.coordinates) as V2[][][];
  return polys.map((p) => ({ ...z, anneaux: p.map((r) => couper(r, boite)).filter((r) => r.length > 2) })).filter((q) => q.anneaux.length);
}

/** Sutherland et Hodgman : un anneau coupé par un rectangle. */
function couper(r: V2[], [x0, y0, x1, y1]: readonly [number, number, number, number]): V2[] {
  let l: V2[] = r.map((p) => [p[0], p[1]]);
  if (l.length > 1 && l[0][0] === l[l.length - 1][0] && l[0][1] === l[l.length - 1][1]) l.pop();
  for (const [axe, lim, sens] of [[0, x0, 1], [0, x1, -1], [1, y0, 1], [1, y1, -1]] as const) {
    const s = l; l = [];
    for (let i = 0, a = s[s.length - 1]; i < s.length; a = s[i++]) {
      const b = s[i], da = (a[axe] - lim) * sens, db = (b[axe] - lim) * sens;
      if (da >= 0 !== db >= 0) { const t = da / (da - db); l.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
      if (db >= 0) l.push(b);
    }
  }
  return l;
}

/** Le point est-il dans la zone (règle pair-impair sur tous les anneaux) ? */
export function dansZone(z: ZoneDrone, x: number, y: number): boolean {
  let d = false;
  for (const r of z.anneaux) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [ax, ay] = r[i], [bx, by] = r[j];
    if (ay > y !== by > y && x < ax + ((bx - ax) * (y - ay)) / (by - ay)) d = !d;
  }
  return d;
}

/**
 * Hauteur permise au-dessus du sol. Près d'un aérodrome, l'arrêté compte le plafond depuis l'altitude de la
 * piste : sur une colline voisine, il reste moins. Dans un creux on garde le chiffre de la carte, par prudence.
 */
export const plafondIci = (z: ZoneDrone, sol: number) => (z.plafond && z.reference !== null ? Math.max(0, Math.min(z.plafond, z.reference + z.plafond - sol)) : z.plafond);

/**
 * Une valeur par colonne : 0 = libre, 1 = interdit, sinon hauteur maxi (m, au plus 255). Voir Contraintes.zones.
 * `sol` (Monde.sol) : à donner pour que les plafonds d'aérodrome suivent le relief.
 * `agglomeration: false` laisse passer les villes : l'interdiction n'y vise que l'espace public, et un
 * professionnel peut y voler sous conditions. Le bilan le dit de toute façon.
 */
export function masqueZones(z: ZoneDrone[], g: Grille, o: { sol?: Float32Array; agglomeration?: boolean } = {}): Uint8Array {
  const out = new Uint8Array(g.nx * g.ny), xs: number[] = [];
  for (const q of z) {
    if (q.sorte === 'notification' || (q.sorte === 'agglomeration' && o.agglomeration === false)) continue;
    for (let j = 0; j < g.ny; j++) {
      const y = g.y0 + (j + 0.5) * g.pas;
      xs.length = 0;
      for (const r of q.anneaux) for (let i = 0, k = r.length - 1; i < r.length; k = i++) {
        const [ax, ay] = r[i], [bx, by] = r[k];
        if (ay > y !== by > y) xs.push(ax + ((bx - ax) * (y - ay)) / (by - ay));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const a = Math.max(0, Math.ceil((xs[k] - g.x0) / g.pas - 0.5)), b = Math.min(g.nx - 1, Math.ceil((xs[k + 1] - g.x0) / g.pas - 0.5) - 1);
        for (let i = a; i <= b; i++) {
          const c = j * g.nx + i, h = o.sol ? plafondIci(q, o.sol[c]) : q.plafond, v = h < 2 ? 1 : Math.min(255, Math.floor(h));
          if (!out[c] || v < out[c]) out[c] = v;
        }
      }
    }
  }
  return out;
}
