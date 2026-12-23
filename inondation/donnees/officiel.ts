// Les cartes officielles, pour comparer (service WMS du BRGM pour Géorisques) :
//   - les surfaces inondables de la directive inondation : trois crues, calculées par l'État, dans les seuls
//     territoires à risque important (TRI) ;
//   - le zonage des plans de prévention des risques inondation (PPRI), bien plus répandu. C'est un règlement, tracé
//     d'après une crue de référence (la plus forte connue, ou la centennale si elle est plus forte) mais aussi des
//     zones de précaution et de ruissellement : ni une période de retour, ni une hauteur d'eau. Il est donc rendu à part.

import type { Accord, AleaOfficiel, Grille } from '../types';
import { lirePng } from './images';

export interface AleaDetaille extends AleaOfficiel {
  /** 1 = zone réglementée par un PPRI ; null s'il n'y en a pas ici. Ne correspond à aucune des trois crues. */
  zonage: Uint8Array | null;
  nomZonage: string;
}

/** Débordement de cours d'eau, par classe de hauteur : crue fréquente (décennale environ), moyenne (centennale environ), extrême (millénale environ). */
const COUCHES = ['INOND_01_01', 'INOND_01_02', 'INOND_01_04'] as const;
const PIXEL = 4;   // m : plus fin, le service ne dessine plus ces couches

/** Une couche en masque de la grille ; null si elle est vide ici ou si le service ne répond pas. */
async function masque(couche: string, g: Grille, pixel: number, signal?: AbortSignal): Promise<Uint8Array | null> {
  const { n, pas } = g, cote = n * pas, px = Math.round(cote / Math.max(pixel, pas)), limite = AbortSignal.timeout(25_000);
  try {
    const r = await fetch(`https://mapsref.brgm.fr/wxs/georisques/risques?${new URLSearchParams({
      SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: couche, STYLES: '', CRS: 'EPSG:2154', FORMAT: 'image/png', TRANSPARENT: 'TRUE',
      BBOX: `${g.x0},${g.y0},${g.x0 + cote},${g.y0 + cote}`, WIDTH: String(px), HEIGHT: String(px) })}`, { signal: signal ? AbortSignal.any([signal, limite]) : limite });
    if (!r.ok) return null;
    const im = await lirePng(await r.arrayBuffer()), out = new Uint8Array(n * n);
    let vus = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = Math.floor(((i + 0.5) * px) / n), y = px - 1 - Math.floor(((j + 0.5) * px) / n);
      if (im.rgba[4 * (y * px + x) + 3] > 64) { out[j * n + i] = 1; vus++; }
    }
    return vus ? out : null;
  } catch (e) { if (signal?.aborted) throw e; return null; }
}

/** Ce que l'État dit de la zone, ou null s'il n'y a ni carte de la directive inondation ni PPRI ici. */
export async function chargerAlea(g: Grille, signal?: AbortSignal): Promise<AleaDetaille | null> {
  const [frequent, moyen, extreme, regle] = await Promise.all([...COUCHES.map((c) => masque(c, g, PIXEL, signal)), masque('PPRN_ZONE_INOND', g, 2, signal)]);
  // Un règlement qui couvre toute la commune (ruissellement, précaution) ne dit plus où va l'eau.
  const zonage = regle && regle.reduce((s, v) => s + v, 0) < 0.9 * regle.length ? regle : null;
  if (!frequent && !moyen && !extreme && !zonage) return null;
  return { masques: { frequent, moyen, extreme }, nom: 'Surfaces inondables de la directive inondation (Géorisques, BRGM)', zonage, nomZonage: 'Zonage du plan de prévention du risque inondation (Géorisques, BRGM)' };
}

/**
 * Compare l'eau simulée à un masque officiel. `lit` : les cases à laisser de côté. Y mettre aussi les murs (`lit | bati`) :
 * la carte officielle couvre les bâtiments, le calcul n'y met jamais d'eau.
 */
export function comparer(hauteurMax: Float32Array, masque: Uint8Array, lit: Uint8Array, seuil = 0.1): Accord {
  let deux = 0, manque = 0, exces = 0;
  for (let k = 0; k < masque.length; k++) {
    if (lit[k]) continue;
    const s = hauteurMax[k] > seuil;
    if (s && masque[k]) deux++; else if (masque[k]) manque++; else if (s) exces++;
  }
  const tout = deux + manque + exces || 1;
  return { part: deux / tout, manque: manque / tout, exces: exces / tout };
}
