// Les cases de lieux : chargées une fois, dédoublonnées entre les deux sources, gardées en mémoire.
import { CASE, COMMERCES, FAMILLE, GENRES, SANS_NOM, cleCase, cleId, horaires, idFichier, idLieu, lireDrapeaux, type FichierCase } from './codes';
import { RAYON_DOUBLON, completer, memeLieu } from './doublons';
import type { FicheLieu, Lieu, Source } from '../types';

export type Lire = <T>(chemin: string) => Promise<T>;
export interface Index { date: string; cases: string[]; noms: string[]; tranches: number[]; comptes: Record<string, number>; total: number }
type Fiches = Record<string, string[]>;
export const SOURCES = [{ dossier: 'refuges-info', source: 'refuges.info' as Source }, { dossier: 'osm', source: 'osm' as Source }];
export type Emprise = [number, number, number, number];
/** Au-delà de cette largeur, seulement les refuges et les grands sommets. */
export const LARGE = 170_000;

export class Magasin {
  private promesses = new Map<string, Promise<unknown>>();
  readonly cases = new Map<string, Lieu[]>(); private enCours = new Map<string, Promise<Lieu[]>>();
  readonly parId = new Map<string, Lieu>();
  /** Lieu d'OpenStreetMap absorbé → celui de refuges.info ; et l'inverse. */
  readonly jumeau = new Map<string, string>(); private absorbes = new Map<string, Lieu>();
  constructor(private lire: Lire) {}

  /** Un fichier, demandé une fois ; un échec (hors ligne) ne reste pas en mémoire. */
  fichier<T>(f: string): Promise<T> {
    let p = this.promesses.get(f) as Promise<T> | undefined;
    if (!p) { p = this.lire<T>(f); this.promesses.set(f, p); p.catch(() => this.promesses.delete(f)); } return p;
  }
  index(dossier: string) { return this.fichier<Index>(`${dossier}/index.json`); }

  private decoder(o: FichierCase, source: Source, cx: number, cy: number): Lieu[] {
    const L: Lieu[] = [], osm = source === 'osm';
    for (let p = 0, k = 0; p < o.g.length; p += 2) {
      const genre = GENRES[o.g[p]], famille = FAMILLE[genre];
      for (let j = 0, y = cy; j < o.g[p + 1]; j++, k++) { y += o.y[k]; const nom = o.n[k]; L.push({ id: idLieu(o.i[k], osm), genre, famille, nom: nom || SANS_NOM[genre], nomme: !!nom && !COMMERCES.has(nom), x: o.x[k] + cx, y, z: NaN, source, places: -1, poele: null, eau: null, matelas: null, couvertures: null, latrines: null, etat: '' }); }
    }
    for (let k = 0; k < o.z.length; k += 2) L[o.z[k]].z = o.z[k + 1]; for (let k = 0; k < o.p.length; k += 2) L[o.p[k]].places = o.p[k + 1]; for (let k = 0; k < o.f.length; k += 2) lireDrapeaux(o.f[k + 1], L[o.f[k]]);
    return L;
  }
  /** Les lieux d'une case, sans doublon ; vide si la case n'existe pas. */
  case(cle: string): Promise<Lieu[]> {
    let p = this.enCours.get(cle); if (p) return p;
    const [cx, cy] = cle.split('_').map((v) => +v * CASE);
    p = (async () => {
      const lots = await Promise.all(SOURCES.map(async ({ dossier, source }) => {
        if (!(await this.index(dossier)).cases.includes(cle)) return [];
        return this.decoder(await this.fichier<FichierCase>(`${dossier}/cases/${cle}.json`), source, cx, cy);
      }));
      this.ranger(cle, lots[0], lots[1]); return this.cases.get(cle)!;
    })();
    this.enCours.set(cle, p); p.catch(() => this.enCours.delete(cle)); return p;
  }
  /** Rapproche les deux sources, y compris avec les cases voisines déjà là (un refuge peut tomber de part et d'autre d'un bord). */
  private ranger(cle: string, R: Lieu[], O: Lieu[]) {
    const voisins = this.autour(cle), rs = [...R, ...voisins.flatMap((v) => v.filter((l) => l.source === 'refuges.info' && this.auBord(l, cle)))], os = [...O, ...voisins.flatMap((v) => v.filter((l) => l.source === 'osm' && this.auBord(l, cle)))];
    const morts = this.dedoublonner(rs, os);
    for (const l of [...R, ...O]) this.parId.set(l.id, l);
    this.cases.set(cle, [...R, ...O.filter((l) => !morts.has(l))]);
    for (const v of voisins) for (let i = v.length - 1; i >= 0; i--) if (morts.has(v[i])) v.splice(i, 1);
  }
  private autour(cle: string) { const [a, b] = cle.split('_').map(Number), o: Lieu[][] = []; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) { const v = (i || j) && this.cases.get(`${a + i}_${b + j}`); if (v) o.push(v); } return o; }
  private auBord(l: Lieu, cle: string) { const [a, b] = cle.split('_').map((v) => +v * CASE), r = RAYON_DOUBLON; return l.x > a - r && l.x < a + CASE + r && l.y > b - r && l.y < b + CASE + r; }
  /** Rend les lieux d'OpenStreetMap déjà dits par refuges.info, et complète ces derniers. */
  dedoublonner(R: Lieu[], O: Lieu[]): Set<Lieu> {
    const c = RAYON_DOUBLON, g = new Map<string, Lieu[]>(), morts = new Set<Lieu>();
    for (const r of R) { const k = `${Math.floor(r.x / c)}_${Math.floor(r.y / c)}`, l = g.get(k); if (l) l.push(r); else g.set(k, [r]); }
    for (const o of O) {
      if (o.famille !== 'refuge' && o.famille !== 'abri' && o.famille !== 'eau') continue;
      const a = Math.floor(o.x / c), b = Math.floor(o.y / c); let m = Infinity, r0: Lieu | null = null;
      for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const r of g.get(`${a + i}_${b + j}`) ?? []) { const d = Math.hypot(r.x - o.x, r.y - o.y); if (d < m && d <= c && memeLieu(r, o, d)) { m = d; r0 = r; } }
      if (r0) { morts.add(o); this.jumeau.set(o.id, r0.id); if (!this.absorbes.has(r0.id)) { this.absorbes.set(r0.id, { ...o }); completer(r0, o); } }
    }
    return morts;
  }
  clesDe(e: Emprise): string[] { const o: string[] = []; for (let i = Math.floor(e[0] / CASE); i <= Math.floor(e[2] / CASE); i++) for (let j = Math.floor(e[1] / CASE); j <= Math.floor(e[3] / CASE); j++) o.push(`${i}_${j}`); return o; }
  /** Charge ce qu'il faut. Sans réseau, rend ce qui est lisible ; n'échoue que si rien ne l'est. */
  async couvrir(cles: string[]): Promise<Lieu[]> {
    const r = await Promise.allSettled(cles.map((k) => this.case(k)));
    if (r.length && r.every((x) => x.status === 'rejected')) throw new Error('Les données de ces montagnes ne sont pas sur l’appareil, et il n’y a pas de réseau.');
    return cles.flatMap((k) => this.cases.get(k) ?? []);
  }
  private large: Promise<Lieu[]> | null = null;
  apercu(): Promise<Lieu[]> {
    this.large ??= Promise.all(SOURCES.map(async ({ dossier, source }) => this.decoder(await this.fichier<FichierCase>(`${dossier}/apercu.json`), source, 0, 0))).then(([R, O]) => { const m = new Magasin(this.lire).dedoublonner(R, O); return [...R, ...O.filter((l) => !m.has(l))].map((l) => this.parId.get(l.id) ?? l); });
    this.large.catch(() => (this.large = null)); return this.large;
  }
  async lieu(id: string): Promise<Lieu | null> {
    const suivi = () => { const l = this.parId.get(id); if (!l) return null; const j = this.jumeau.get(l.id); return j ? this.parId.get(j) ?? l : l; };
    const vu = suivi(); if (vu) return vu; if (!/^[rnwo]\d+$/.test(id)) return null;
    const { dossier } = SOURCES[id[0] === 'r' ? 0 : 1], ix = await this.index(dossier), v = cleId(id); let n = ix.tranches.length - 1; while (n > 0 && ix.tranches[n] > v) n--;
    const t = await this.fichier<{ i: number[]; c: number[] }>(`${dossier}/ids/${n}.json`); let s = 0;
    for (let k = 0; k < t.i.length && s < v; k++) { s += t.i[k]; if (s === v) { await this.case(ix.cases[t.c[k]]); return suivi(); } } return null;
  }
  async fiche(l: Lieu): Promise<FicheLieu> {
    const une = async (a: Lieu): Promise<string[]> => { const d = a.source === 'osm' ? 'osm' : 'refuges-info', f = await this.fichier<Fiches>(`${d}/fiches/${cleCase(a.x, a.y)}.json`); return f[idFichier(a.id)] ?? []; };
    const j = this.absorbes.get(l.id), [a, b] = await Promise.all([une(l), j ? une(j).catch(() => []) : []]), ouvre = l.source === 'osm' ? horaires(a[5] ?? '') : a[5] || horaires(b[5] ?? '');
    const osm = l.source === 'osm', gite = l.famille === 'refuge', v = (k: number) => a[k] ?? '', w = (k: number) => a[k] || b[k] || '';
    const boire = l.famille !== 'eau' ? '' : l.eau === null ? 'Potabilité non renseignée.' : l.eau ? 'Indiquée potable.' : 'Indiquée NON potable.';
    return {
      acces: v(0), remarque: [boire, v(1)].filter(Boolean).join('\n'), telephone: gite ? w(2) : '', site: gite ? w(3) : '', majLe: v(4), ouverture: ouvre,
      lien: osm ? `https://www.openstreetmap.org/${l.id[0] === 'n' ? 'node' : l.id[0] === 'w' ? 'way' : 'relation'}/${l.id.slice(1)}` : `https://www.refuges.info/point/${l.id.slice(1)}/`,
      credit: osm ? '© contributeurs OpenStreetMap, ODbL' : `© les contributeurs de refuges.info, CC BY-SA 2.0${j ? ' ; complété par © contributeurs OpenStreetMap, ODbL' : ''}`,
    };
  }
}
