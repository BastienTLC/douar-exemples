// D'un point à un autre par les chemins, en demandant le moins de tuiles possible : d'abord la bande étroite entre les
// deux, puis seulement les tuiles où un chemin sort et par où l'on pourrait encore gagner du temps. Au-delà de 6 km, le
// relais d'itinéraire de Douar (graphe piéton de l'IGN) : un seul appel, mais sans tenir compte de la pente.
import { apiClient, fetchRoute, RouteError, type ApiUrl } from '@parcelx/douar';
import type { V2, V3 } from '../types';
import { raison } from './altitudes';
import type { Morceau } from './drd1';
import { accrocher, chercher, couloir, detour, type Trouve } from './graphe';
import { choisir, coller, densifier, droit, simplifier } from './ligne';
import { Injoignable, type Tuiles } from './tuiles';

export interface Trajet { etat: 'ok' | 'sans-chemin' | 'hors-ligne'; ligne: Float64Array; libre: Uint8Array }
const LOIN = 6000, PRES = 300, ECART = 1000, LOT = 8, /** tours de plus une fois un chemin trouvé, pour un meilleur */ RETOUCHES = 3;

export class Chemins {
  private relais: ApiUrl;
  constructor(readonly tuiles: Tuiles, api: string | undefined, key: string) { this.relais = apiClient(api, key); }

  /** Ramène un point sur le chemin le plus proche, à moins de `rayon` m ; null s'il n'y en a pas (ou pas de réseau). */
  async accrocher(p: V2, rayon: number, signal?: AbortSignal): Promise<V3 | null> {
    const T = new Map<string, Morceau[]>(); await this.charger(couloir(p, p, rayon), T, signal); return accrocher(T, p, rayon);
  }
  /** Charge ce qui manque ; rend le nombre d'échecs. */
  private async charger(c: string[], T: Map<string, Morceau[]>, signal?: AbortSignal): Promise<number> {
    let echecs = 0; await Promise.all(c.filter((k) => !T.has(k)).map(async (k) => { try { T.set(k, await this.tuiles.demander(k, signal)); } catch (e) { if (signal?.aborted) throw raison(signal); if (!(e instanceof Injoignable)) console.warn('tuile de routes', k, e); echecs++; } }));
    return echecs;
  }

  /** Rejette seulement si `signal` est coupé. `mieux` reçoit un premier chemin quand la recherche continue autour. */
  async relier(a: V2 | V3, b: V2 | V3, o: { signal?: AbortSignal; deja?: (x: number, y: number) => boolean; mieux?: (t: Trajet) => void } = {}): Promise<Trajet> {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]); if (d < 1) return { etat: 'ok', ...finir(droit(a, b)) };
    if (d > LOIN) { const r = await this.parRelais(a, b, o.signal); if (r || d > 1.6 * LOIN) return r ?? this.rien(a, b, 'sans-chemin'); }
    const T = new Map<string, Morceau[]>(), budget = Math.round(24 + d / 60), rates = new Set<string>(); let trouve: Trouve | null = null, rayon = PRES, echecs = 0, retouches = 0;
    const charger = async (c: string[]) => { const v = c.filter((k) => !T.has(k) && !rates.has(k)); echecs += await this.charger(v, T, o.signal); for (const k of v) if (!T.has(k)) rates.add(k); if (o.signal?.aborted) throw raison(o.signal); return v.length; };
    await charger(couloir(a, b, 120)); if (!T.size) return this.rien(a, b, 'hors-ligne');
    for (let tour = 0; tour < 40; tour++) {
      const r = chercher(T, a, b, rayon, o.deja);
      if (r.loin[0] || r.loin[1]) { // personne ne passe près d'un bout : on regarde autour, puis plus loin
        const autour = [...(r.loin[0] ? couloir(a, a, 500) : []), ...(r.loin[1] ? couloir(b, b, 500) : [])];
        if (await charger(autour)) continue; if (rayon < ECART) { rayon = ECART; continue; } break;
      }
      trouve = r.trouve; if (trouve && tour < 39) o.mieux?.({ etat: 'ok', ...finir(trouve.ligne, trouve.libre) });
      if (trouve && ++retouches > RETOUCHES) break; const max = trouve ? 1.2 * d + 900 : 2.2 * d + 2500, utiles = r.bords.filter((x) => !rates.has(x.c) && (!trouve || x.f < trouve.cout) && detour(a, b, x.c) < max).slice(0, Math.min(LOT, budget - T.size));
      if (!utiles.length) break; await charger(utiles.map((x) => x.c));
    }
    if (trouve) return { etat: 'ok', ...finir(trouve.ligne, trouve.libre) };
    if (echecs) return this.rien(a, b, 'hors-ligne');
    return (d > 1500 ? await this.parRelais(a, b, o.signal) : null) ?? this.rien(a, b, 'sans-chemin');
  }
  /** Tout droit, faute de mieux : à main levée, et on dit pourquoi. */
  private rien(a: V2 | V3, b: V2 | V3, etat: Trajet['etat']): Trajet { const l = densifier(droit(a, b), new Uint8Array([1, 0])); return { etat, ligne: l.ligne, libre: l.libre! }; }

  /** null : pas d'itinéraire ; un relais muet se dit `hors-ligne`. */
  private async parRelais(a: V2 | V3, b: V2 | V3, signal?: AbortSignal): Promise<Trajet | null> {
    try {
      const l = (await fetchRoute(this.relais, { points: [[a[0], a[1]], [b[0], b[1]]], crs: 'EPSG:2154', profile: 'pedestrian', avoid: ['tunnel'], signal })).line, n = l.length; if (signal?.aborted) throw raison(signal); if (n < 6) return null;
      const q0 = Math.hypot(l[0] - a[0], l[1] - a[1]), q1 = Math.hypot(l[n - 3] - b[0], l[n - 2] - b[1]); if (q0 > ECART || q1 > ECART) return null;
      const bout = (u: V2 | V3, v: V3, q: number) => ({ ligne: droit(u, v), libre: new Uint8Array([q > 3 ? 1 : 0, 0]) }), t = coller([bout(a, [l[0], l[1], l[2]], q0), { ligne: l }, { ligne: droit([l[n - 3], l[n - 2], l[n - 1]], b), libre: new Uint8Array([q1 > 3 ? 1 : 0, 0]) }]);
      return { etat: 'ok', ...finir(t.ligne, t.libre) };
    } catch (e) { if (signal?.aborted) throw raison(signal); return e instanceof RouteError && (e.status === 404 || e.status === 400) ? null : this.rien(a, b, 'hors-ligne'); }
  }
}

/** Les tuiles ont un point par mètre : on garde ce qui se voit (40 cm en plan, 80 cm en altitude), au plus 25 m entre deux. */
function finir(l: Float64Array, libre: Uint8Array = new Uint8Array(l.length / 3)): { ligne: Float64Array; libre: Uint8Array } {
  const k = simplifier(l, 0.4, 0.8, (i) => libre[i] !== libre[i - 1] || Number.isNaN(l[3 * i + 2]) !== Number.isNaN(l[3 * i - 1])), d = densifier(choisir(l, k), Uint8Array.from(k, (i) => libre[i]), 25); return { ligne: d.ligne, libre: d.libre! };
}
