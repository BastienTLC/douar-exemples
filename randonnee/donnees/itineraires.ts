// Les itinéraires balisés d'OpenStreetMap : la liste, le fond simplifié par cases, le tracé complet à la demande.
import type { Itineraire, TraceItineraire } from '../types';
import type { Emprise, Magasin } from './magasin';

const RESEAU = ['national', 'regional', 'international', 'local'] as const;
type Ligne = [id: string, ref: string, nom: string, reseau: number, longueur: number, balisage: string, emprise: Emprise, trous: number, marque: number, cases: number[]];
interface IndexGr { date: string; cote: number; cases: string[]; liste: Ligne[] }
export interface Fiche { itineraire: Itineraire; variante: boolean; trous: number; cases: Set<number> }
/** Pas des cases où passe chaque itinéraire. */
const PAS = 20000;
/** Au-delà, un réseau de sentiers n'est plus qu'une tache. */
const TROP_LARGE = 330_000;

/** Entiers en différences → x, y, z ; l'altitude n'est pas dans OpenStreetMap. */
function deplier(p: number[], de = 0): Float64Array {
  const n = (p.length - de) / 2, o = new Float64Array(3 * n); let x = 0, y = 0;
  for (let i = 0; i < n; i++) { x += p[de + 2 * i]; y += p[de + 2 * i + 1]; o[3 * i] = x; o[3 * i + 1] = y; o[3 * i + 2] = NaN; } return o;
}
export class Itineraires {
  private liste: Promise<{ fiches: Fiche[]; parId: Map<string, Fiche>; cote: number; cases: Set<string> }> | null = null;
  private fonds = new Map<string, Promise<{ n: number; ligne: Float64Array; e: Emprise }[]>>();
  constructor(private m: Magasin) {}
  toutes() {
    this.liste ??= this.m.fichier<IndexGr>('osm/gr/index.json').then((x) => {
      const fiches = x.liste.map(([id, ref, nom, r, longueur, balisage, emprise, trous, marque, cases]): Fiche => {
        let s = 0; return { itineraire: { id, ref, nom: nom || ref, reseau: RESEAU[r], longueur, balisage, emprise }, variante: !!(marque & 1), trous, cases: new Set(cases.map((d) => (s += d))) };
      });
      return { fiches, parId: new Map(fiches.map((f) => [f.itineraire.id, f])), cote: x.cote, cases: new Set(x.cases) };
    });
    this.liste.catch(() => (this.liste = null)); return this.liste;
  }
  async dans(e: Emprise): Promise<Itineraire[]> {
    const { fiches } = await this.toutes(), k: number[] = [];
    for (let i = Math.floor(e[0] / PAS); i <= Math.floor(e[2] / PAS); i++) for (let j = Math.floor(e[1] / PAS); j <= Math.floor(e[3] / PAS); j++) k.push(i * 1000 + j);
    return fiches.filter((f) => { const a = f.itineraire.emprise; return a[0] <= e[2] && a[2] >= e[0] && a[1] <= e[3] && a[3] >= e[1] && k.some((c) => f.cases.has(c)); }).map((f) => f.itineraire);
  }
  async trace(id: string): Promise<TraceItineraire> {
    const f = (await this.toutes()).parId.get(id); if (!f) throw new Error('Itinéraire inconnu.');
    const p = await this.m.fichier<number[][]>(`osm/gr/traces/${id}.json`); return { ...f.itineraire, morceaux: p.map((l) => deplier(l)), trous: f.trous };
  }
  async reseau(e: Emprise): Promise<{ itineraire: Itineraire; ligne: Float64Array }[]> {
    if (e[2] - e[0] > TROP_LARGE || e[3] - e[1] > TROP_LARGE) return [];
    const { fiches, cote, cases } = await this.toutes(), o: { itineraire: Itineraire; ligne: Float64Array }[] = [], lots = [];
    for (let i = Math.floor(e[0] / cote); i <= Math.floor(e[2] / cote); i++) for (let j = Math.floor(e[1] / cote); j <= Math.floor(e[3] / cote); j++) { const k = `${i}_${j}`; if (cases.has(k)) lots.push(this.fond(k)); }
    for (const r of await Promise.allSettled(lots)) if (r.status === 'fulfilled') for (const l of r.value) if (l.e[0] <= e[2] && l.e[2] >= e[0] && l.e[1] <= e[3] && l.e[3] >= e[1]) o.push({ itineraire: fiches[l.n].itineraire, ligne: l.ligne });
    return o;
  }
  private fond(k: string) {
    let p = this.fonds.get(k);
    if (!p) {
      p = this.m.fichier<number[][]>(`osm/gr/fond/${k}.json`).then((L) => L.map((b) => {
        const ligne = deplier(b, 1), e: Emprise = [Infinity, Infinity, -Infinity, -Infinity];
        for (let i = 0; i < ligne.length; i += 3) { e[0] = Math.min(e[0], ligne[i]); e[1] = Math.min(e[1], ligne[i + 1]); e[2] = Math.max(e[2], ligne[i]); e[3] = Math.max(e[3], ligne[i + 1]); } return { n: b[0], ligne, e };
      }));
      this.fonds.set(k, p); p.catch(() => this.fonds.delete(k));
    }
    return p;
  }
}
