// La météo de MET Norway (Locationforecast 2.0), lue depuis la page. Données CC BY 4.0 : la page doit citer
// « MET Norway » et lier la licence (voir `CREDIT`). Hors des pays nordiques, c'est le modèle ECMWF, à mailles de
// 9 km environ, ramené à l'altitude demandée : une crête ventée ou un fond de vallée s'en écartent.
//
// Leurs conditions (api.met.no/doc/TermsOfService), et ce qu'on en fait :
//   - pas plus de 4 décimales : ici 2 (1 km), altitude à 50 m près. Leur journal garde les adresses IP : la position
//     exacte du marcheur n'y part jamais ;
//   - rien redemandé avant `Expires` ; `If-Modified-Since` est ajouté par le navigateur, depuis son propre cache. Le poser
//     nous-mêmes déclencherait une requête préalable, qu'ils refusent ;
//   - pas de rafale : une requête à la fois, espacées ; refusé ou freiné (403, 429), on se tait un quart d'heure.

import type { HeureMeteo } from '../types';

export const CREDIT = { nom: 'MET Norway', licence: 'CC BY 4.0', url: 'https://api.met.no/', lien: 'https://creativecommons.org/licenses/by/4.0/' };
const URL_MET = 'https://api.met.no/weatherapi/locationforecast/2.0/compact', CLE = 'randonnee.meteo.', LIEUX = 40, ESPACE = 350, SILENCE = 15 * 60e3;

interface Gardee { /** heure de la prévision (ms) */ le: number; expire: number; lu: number; heures: HeureMeteo[] }
interface Instant { time: string; data: { instant: { details: Record<string, number> }; next_1_hours?: Suite; next_6_hours?: Suite } }
interface Suite { summary?: { symbol_code?: string }; details?: { precipitation_amount?: number } }

/** Heure par heure sur deux jours et demi, puis de six en six heures, neuf jours en tout. */
export function lirePrevision(j: { properties: { timeseries: Instant[] } }): HeureMeteo[] {
  const O: HeureMeteo[] = [];
  for (const { time, data } of j.properties.timeseries) {
    const d = data.instant.details, une = data.next_1_hours, s = une ?? data.next_6_hours; if (!s || !Number.isFinite(d.air_temperature)) continue;
    const symbole = s.summary?.symbol_code ?? '', pluie = (s.details?.precipitation_amount ?? 0) / (une ? 1 : 6);
    O.push({
      instant: Date.parse(time), temperature: d.air_temperature, vent: d.wind_speed ?? NaN, ventCap: d.wind_from_direction ?? NaN, pluie,
      neige: /snow|sleet/.test(symbole), orage: /thunder/.test(symbole), nuages: d.cloud_area_fraction ?? NaN, symbole,
    });
  }
  return O;
}
/** Altitude (m) vers laquelle la pluie devient neige : là où il ferait 1 °C, à 6,5 °C par 1000 m. Une estimation, à 300 m près. */
export const limiteNeige = (h: HeureMeteo, altitude: number) => Math.max(0, Math.round((altitude + ((h.temperature - 1) / 6.5) * 1000) / 100) * 100);
/** Température ressentie (indice de refroidissement éolien, Environnement Canada) ; la température au-dessus de 10 °C ou sans vent. */
export function ressenti(h: HeureMeteo): number { const v = h.vent * 3.6; if (h.temperature > 10 || !(v >= 5)) return h.temperature; const k = v ** 0.16; return 13.12 + 0.6215 * h.temperature - 11.37 * k + 0.3965 * h.temperature * k; }

export class Meteo {
  /** La dernière réponse est une copie : sans réseau, ou service muet. */
  private file: Promise<unknown> = Promise.resolve(); private encours = new Map<string, Promise<HeureMeteo[]>>(); private silence = 0; private memoire = new Map<string, Gardee>();
  static cle(lon: number, lat: number, altitude: number) { return `${lat.toFixed(2)},${lon.toFixed(2)},${Math.max(0, Math.round((Number.isFinite(altitude) ? altitude : 0) / 50) * 50)}`; }

  lire(lon: number, lat: number, altitude: number): Promise<HeureMeteo[]> {
    const k = Meteo.cle(lon, lat, altitude), deja = this.encours.get(k); if (deja) return deja;
    const g = this.copie(k); if (g && Date.now() < g.expire) return Promise.resolve(g.heures);
    const p = this.file.then(() => this.demander(k)).finally(() => this.encours.delete(k));
    this.encours.set(k, p); this.file = p.then(() => {}, () => {}).then(() => new Promise((r) => setTimeout(r, ESPACE))); return p;
  }
  /** Quand la prévision gardée a été calculée, et si elle est dépassée (à dire à l'écran). */
  etat(lon: number, lat: number, altitude: number): { le: number; perimee: boolean } | null { const g = this.copie(Meteo.cle(lon, lat, altitude)); return g && { le: g.le, perimee: Date.now() > g.expire + 3600e3 }; }

  private copie(k: string): Gardee | null { const m = this.memoire.get(k); if (m) return m; try { const g = JSON.parse(localStorage.getItem(CLE + k) ?? 'null') as Gardee | null; if (g) this.memoire.set(k, g); return g; } catch { return null; } }
  private async demander(k: string): Promise<HeureMeteo[]> {
    const vieille = this.copie(k), secours = (quoi: string) => { if (vieille && vieille.heures.some((h) => h.instant > Date.now())) return vieille.heures; throw new Error(quoi); };
    if (Date.now() < this.silence) return secours('La météo est indisponible pour le moment.');
    const [lat, lon, alt] = k.split(','); let r: Response;
    try { r = await fetch(`${URL_MET}?altitude=${alt}&lat=${lat}&lon=${lon}`); } catch { return secours('Pas de réseau, et aucune prévision gardée pour ce lieu.'); }
    if (r.status === 403 || r.status === 429) this.silence = Date.now() + SILENCE;
    if (!r.ok) return secours('La météo ne répond pas.');
    const j = await r.json() as Parameters<typeof lirePrevision>[0] & { properties: { meta: { updated_at: string } } }, lu = Date.now();
    // Au moins dix minutes, quoi que dise l'en-tête.
    const g: Gardee = { le: Date.parse(j.properties.meta.updated_at) || lu, expire: Math.max(lu + 6e5, Date.parse(r.headers.get('expires') ?? '') || 0), lu, heures: lirePrevision(j) };
    this.memoire.set(k, g); this.ranger(k, g); return g.heures;
  }
  private ranger(k: string, g: Gardee) {
    try {
      const K = Object.keys(localStorage).filter((c) => c.startsWith(CLE)).map((c) => ({ c, lu: (JSON.parse(localStorage.getItem(c) ?? '{}') as Gardee).lu ?? 0 })).sort((a, b) => a.lu - b.lu);
      for (const { c } of K.slice(0, Math.max(0, K.length - LIEUX + 1))) localStorage.removeItem(c);
      localStorage.setItem(CLE + k, JSON.stringify(g));
    } catch { /* téléphone plein : la mémoire suffit pour cette visite */ }
  }
}
