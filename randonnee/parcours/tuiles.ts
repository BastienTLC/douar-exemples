// Les tuiles de routes de Douar (500 m), demandées avec parcimonie : quatre à la fois, reprises quand le serveur souffle,
// gardées en mémoire. Une tuile jamais vue par le serveur peut prendre une minute ; une demande que plus personne n'attend
// est abandonnée.
//
// `fit=0` : la géométrie de la BD TOPO, sans le calage sur le LiDAR. Les tronçons s'y touchent exactement ; calés, leurs
// bouts s'écartent de 0,2 à 6 m et le réseau se troue (mesuré sur la vallée de Gaube, voir les essais).
import { apiClient } from '@parcelx/douar';
import { attente, pause, raison } from './altitudes';
import { lireTuile, type Morceau } from './drd1';

const COTE = 500, SUD = 6_000_000, ENSEMBLE = 4, ESSAIS = 5, PATIENCE = 90_000, GARDEES = 600;
export const cle = (x: number, y: number) => `${Math.floor(x / COTE)}/${Math.floor((y - SUD) / COTE)}`;
export const centre = (c: string): [number, number] => { const [x, y] = c.split('/').map(Number); return [(x + 0.5) * COTE, SUD + (y + 0.5) * COTE]; };
export const chemin = (c: string) => `/api/v1/roads/12/${c}?fit=0`;

/** Le serveur ne répond pas (réseau coupé, trop de reprises, clé refusée). */
export class Injoignable extends Error {}
interface Demande { c: string; attendent: number; fini: AbortController; promesse: Promise<Morceau[]>; partir: () => void; partie: boolean }

export class Tuiles {
  private url: (c: string) => string; private cache = new Map<string, Morceau[]>(); private file = new Map<string, Demande>(); private enCours = 0;
  constructor(api: string | undefined, key: string) { const u = apiClient(api, key); this.url = (c) => u(chemin(c)); }

  connue(c: string): Morceau[] | undefined { const m = this.cache.get(c); if (m) { this.cache.delete(c); this.cache.set(c, m); } return m; }
  poser(c: string, m: Morceau[]) { this.cache.set(c, m); if (this.cache.size > GARDEES) this.cache.delete(this.cache.keys().next().value!); }

  /** Rejette avec la raison du signal, ou Injoignable. */
  async demander(c: string, signal?: AbortSignal): Promise<Morceau[]> {
    if (signal?.aborted) throw raison(signal); const m = this.connue(c); if (m) return m;
    const d = this.file.get(c) ?? this.creer(c); d.attendent++;
    return new Promise((ok, non) => {
      const lacher = () => { signal?.removeEventListener('abort', partir); if (!--d.attendent && this.file.get(c) === d) { this.file.delete(c); d.fini.abort(); } }, partir = () => { lacher(); non(raison(signal!)); };
      signal?.addEventListener('abort', partir, { once: true });
      d.promesse.then((v) => { signal?.removeEventListener('abort', partir); ok(v); }, (e) => { signal?.removeEventListener('abort', partir); non(e); });
    });
  }
  private creer(c: string): Demande {
    const fini = new AbortController(); let partir!: () => void; const tour = new Promise<void>((ok) => { partir = ok; });
    const d: Demande = { c, attendent: 0, fini, partir, partie: false, promesse: tour.then(() => this.charger(c, fini.signal)).then((m) => { this.poser(c, m); return m; }) };
    d.promesse.catch(() => {}).finally(() => { if (this.file.get(c) === d) this.file.delete(c); this.enCours--; this.suivante(); });
    this.file.set(c, d); queueMicrotask(() => this.suivante()); return d;
  }
  private suivante() { for (const d of this.file.values()) { if (this.enCours >= ENSEMBLE) return; if (!d.partie) { d.partie = true; this.enCours++; d.partir(); } } }

  private async charger(c: string, signal: AbortSignal): Promise<Morceau[]> {
    for (let essai = 0; ; essai++) {
      let r: Response | null = null, trop = false; const patience = new AbortController(), t = setTimeout(() => { trop = true; patience.abort(); }, PATIENCE);
      try {
        r = await fetch(this.url(c), { signal: AbortSignal.any ? AbortSignal.any([signal, patience.signal]) : signal });
        if (r.ok) return lireTuile(await r.arrayBuffer());
      } catch (e) { if (signal.aborted) throw raison(signal); if (r?.ok && !trop) throw new Injoignable((e as Error).message); } finally { clearTimeout(t); }
      if (r && (r.status === 404 || r.status === 204)) return []; // hors de France
      if (r && !r.ok && r.status !== 429 && r.status < 500) throw new Injoignable(`tuile refusée (${r.status})`);
      if (essai + 1 >= (r || trop ? ESSAIS : globalThis.navigator?.onLine === false ? 1 : 3)) throw new Injoignable('serveur injoignable');
      await pause(attente(r, essai), signal);
    }
  }
}
