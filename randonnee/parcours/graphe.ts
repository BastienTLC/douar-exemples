// Le réseau à pied des tuiles chargées, et le plus court chemin (A*). Le coût est un TEMPS de marche (DIN 33466, donc la
// pente, dans le sens où l'on va), multiplié par un désagrément : le sentier d'abord, la route quand il faut.
import type { V2, V3 } from '../types';
import { Nature, type Morceau } from './drd1';
import { coller, cumuler, droit, lireA, projeter } from './ligne';
import { deniveles, din } from './mesurer';
import { centre, cle } from './tuiles';

/** À pied ? Ni autoroute, ni chaussées séparées, ni bretelle, ni tunnel. */
export const marchable = (m: Morceau) => !m.tunnel && m.nature !== Nature.Autoroute && m.nature !== Nature.DeuxChaussees && m.nature !== Nature.Bretelle;
function desagrement(m: Morceau): number {
  const f = m.nature === Nature.Sentier || m.nature === Nature.Chemin || m.nature === Nature.Escalier ? 1 : m.nature === Nature.Empierree || m.nature === Nature.Cyclable ? 1.08
    : m.importance > 0 && m.importance <= 3 ? 2.6 : m.importance === 4 ? 1.7 : 1.3;
  return m.prive ? 3 * f : f;
}
/** Hors chemin, on va deux fois moins vite, au mieux. */
const HORS = 2.2, SINUEUX = 1.25, RACCORD = 3, IMPASSE = 12, CARREFOUR = 15;

interface Prepare { m: Morceau; cum: Float64Array; monte: Float64Array; descend: Float64Array; f: number; boite: [number, number, number, number]; coupes: Coupe[] }
/** Un endroit d'un morceau où l'on peut entrer ou sortir. */
interface Coupe { s: number; i: number; u: number; noeud: number }
interface Arete { vers: number; cout: number; /** hors chemin */ libre: boolean; p: Prepare | null; a: Coupe | null; b: Coupe | null }
const prets = new WeakMap<Morceau, Prepare>();
function preparer(m: Morceau): Prepare {
  let p = prets.get(m); if (p) { p.coupes = []; return p; }
  const cum = cumuler(m.ligne), d = deniveles(m.ligne, cum), b: Prepare['boite'] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.ligne.length; i += 3) { b[0] = Math.min(b[0], m.ligne[i]); b[1] = Math.min(b[1], m.ligne[i + 1]); b[2] = Math.max(b[2], m.ligne[i]); b[3] = Math.max(b[3], m.ligne[i + 1]); }
  p = { m, cum, ...d, f: desagrement(m), boite: b, coupes: [] }; prets.set(m, p); return p;
}
const ecartBoite = (b: Prepare['boite'], x: number, y: number) => Math.hypot(Math.max(0, b[0] - x, x - b[2]), Math.max(0, b[1] - y, y - b[3]));

export interface Trouve { cout: number; ligne: Float64Array; libre: Uint8Array }
export interface Recherche {
  trouve: Trouve | null;
  /** Aucun chemin assez près du départ, de l'arrivée. */
  loin: [boolean, boolean];
  /** Tuiles non chargées où un chemin entre, et le temps probable en y passant (un chemin fait au moins un quart de plus que la ligne droite). */
  bords: { c: string; f: number }[];
}

/** Le point le plus proche sur un chemin, à moins de `rayon`. */
export function accrocher(tuiles: Map<string, Morceau[]>, p: V2, rayon: number): V3 | null {
  let d = rayon, r: V3 | null = null;
  for (const T of tuiles.values()) for (const m of T) if (marchable(m) && ecartBoite(preparer(m).boite, p[0], p[1]) < d) { const q = projeter(m.ligne, p[0], p[1]); if (q.d < d) { d = q.d; r = q.point; } }
  return r;
}

export function chercher(tuiles: Map<string, Morceau[]>, a: V2 | V3, b: V2 | V3, rayon: number, deja?: (x: number, y: number) => boolean): Recherche {
  const P: Prepare[] = []; for (const T of tuiles.values()) for (const m of T) if (marchable(m)) P.push(preparer(m));
  // --- les nœuds : bouts de morceaux confondus à 50 cm près
  const X: number[] = [], Y: number[] = [], Z: number[] = [], cases = new Map<number, number[]>(), degre: number[] = [], coupe: number[] = [], K = (i: number, j: number) => i * 4_194_304 + j;
  const poser = (x: number, y: number, z: number) => { X.push(x); Y.push(y); Z.push(z); degre.push(0); coupe.push(0); return X.length - 1; };
  const case_ = 4, noeud = (x: number, y: number, z: number) => {
    const ci = Math.floor(x / case_), cj = Math.floor((y - 5.9e6) / case_);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) for (const k of cases.get(K(i, j)) ?? []) if (Math.hypot(X[k] - x, Y[k] - y) < 0.5 && Math.abs(Z[k] - z) < 4) return k;
    const n = poser(x, y, z), c = K(ci, cj), v = cases.get(c); if (v) v.push(n); else cases.set(c, [n]); return n;
  };
  for (const p of P) {
    const l = p.m.ligne, k = l.length - 3, n = p.cum.length, u = noeud(l[0], l[1], l[2]), v = noeud(l[k], l[k + 1], l[k + 2]); degre[u]++; degre[v]++; if (p.m.coupe & 1) coupe[u] = 1; if (p.m.coupe & 2) coupe[v] = 1;
    p.coupes = [{ s: 0, i: 0, u: 0, noeud: u }, { s: p.cum[n - 1], i: n - 2, u: 1, noeud: v }];
  }
  const N = X.length, liens: { a: number; b: number; f: number; libre: boolean }[] = [], entrer = (p: Prepare, q: ReturnType<typeof projeter>) => {
    const s = p.cum[q.i] + q.u * (p.cum[q.i + 1] - p.cum[q.i]), proche = p.coupes.find((c) => Math.abs(c.s - s) < 0.5); if (proche) return proche.noeud;
    const n = poser(...q.point); p.coupes.push({ s, i: q.i, u: q.u, noeud: n }); return n;
  };
  const manque = (n: number) => { for (const [dx, dy] of [[0.02, 0], [-0.02, 0], [0, 0.02], [0, -0.02]]) { const c = cle(X[n] + dx, Y[n] + dy); if (!tuiles.has(c)) return c; } return null; };
  // Les morceaux rangés par cases de 60 m : en ville, chaque bout de rue cherche ses voisins de carrefour.
  const voisins = new Map<number, Prepare[]>(), G60 = (v: number) => Math.floor(v / 60);
  for (const p of P) for (let i = G60(p.boite[0] - CARREFOUR); i <= G60(p.boite[2] + CARREFOUR); i++) for (let j = G60(p.boite[1] - 5.9e6 - CARREFOUR); j <= G60(p.boite[3] - 5.9e6 + CARREFOUR); j++) { const c = K(i, j), v = voisins.get(c); if (v) v.push(p); else voisins.set(c, [p]); }
  // --- les bouts qui ne touchent rien : raccordés au plus proche (3 m ; 12 m pour une impasse, 15 m à un carrefour dessiné)
  for (let n = 0; n < N; n++) if ((degre[n] === 1 || coupe[n]) && !manque(n)) {
    const r = coupe[n] ? CARREFOUR : IMPASSE, vus: { d: number; p: Prepare; q: ReturnType<typeof projeter> }[] = [];
    for (const p of voisins.get(K(G60(X[n]), G60(Y[n] - 5.9e6))) ?? []) if (!p.coupes.some((c) => c.noeud === n) && ecartBoite(p.boite, X[n], Y[n]) < r) { const q = projeter(p.m.ligne, X[n], Y[n]); if (q.d < r && Math.abs(q.point[2] - Z[n]) < 1.5 + 0.7 * q.d) vus.push({ d: q.d, p, q }); }
    vus.sort((u, v) => u.d - v.d); for (const v of vus.slice(0, coupe[n] ? 4 : 1)) { const libre = v.d >= RACCORD && !coupe[n]; liens.push({ a: n, b: entrer(v.p, v.q), f: libre ? HORS : 1, libre }); }
  }
  // --- le départ et l'arrivée : au plus quatre entrées, en ligne droite jusqu'au chemin
  const loin: [boolean, boolean] = [true, true], bouts = [a, b].map((p, k) => {
    const n = poser(p[0], p[1], p[2] ?? NaN); let max = rayon; const vus: { d: number; p: Prepare; q: ReturnType<typeof projeter> }[] = [];
    for (const m of P) if (ecartBoite(m.boite, p[0], p[1]) <= max) { const q = projeter(m.m.ligne, p[0], p[1]); if (q.d <= max) { vus.push({ d: q.d, p: m, q }); max = Math.min(max, 1.5 * q.d + 40); } }
    vus.sort((u, v) => u.d - v.d); if (vus.length) loin[k as 0 | 1] = false;
    for (const v of vus.filter((v) => v.d <= max && (vus[0].d > 1 || v.d <= 1)).slice(0, 4)) liens.push({ a: n, b: entrer(v.p, v.q), f: HORS, libre: v.d > 1 }); return n;
  }), [A, B] = bouts;
  if (loin[0] || loin[1]) return { trouve: null, loin, bords: [] };
  // --- les arêtes
  const V: Arete[][] = Array.from(X, () => []), pos = (v: number) => (v > 0 ? v : 0);
  for (const p of P) {
    p.coupes.sort((u, v) => u.s - v.s);
    for (let k = 0; k + 1 < p.coupes.length; k++) {
      const u = p.coupes[k], v = p.coupes[k + 1], d = v.s - u.s, dz = Z[v.noeud] - Z[u.noeud], mo = Math.max(lireA(p.cum, p.monte, v.s) - lireA(p.cum, p.monte, u.s), pos(dz)), de = Math.max(lireA(p.cum, p.descend, v.s) - lireA(p.cum, p.descend, u.s), pos(-dz));
      let f = p.f; if (deja) { const s = (u.s + v.s) / 2, i = Math.min(p.cum.length - 1, p.cum.findIndex((c) => c >= s)); if (deja(p.m.ligne[3 * i], p.m.ligne[3 * i + 1])) f *= 2; }
      V[u.noeud].push({ vers: v.noeud, cout: f * din(d, mo, de), libre: false, p, a: u, b: v }); V[v.noeud].push({ vers: u.noeud, cout: f * din(d, de, mo), libre: false, p, a: v, b: u });
    }
  }
  for (const l of liens) if (l.a !== l.b) { const d = Math.hypot(X[l.a] - X[l.b], Y[l.a] - Y[l.b]), dz = Z[l.b] - Z[l.a] || 0, e = (de: number, vers: number, h: number) => V[de].push({ vers, cout: l.f * din(d, pos(h), pos(-h)), libre: l.libre, p: null, a: null, b: null }); e(l.a, l.b, dz); e(l.b, l.a, -dz); }
  // --- A* : l'espoir est le temps en ligne droite, jamais plus long que le vrai
  const n = X.length, G = new Float64Array(n).fill(Infinity), clos = new Uint8Array(n), de = new Int32Array(n).fill(-1), par: (Arete | null)[] = new Array(n).fill(null), espoir = (k: number) => { const dz = Z[B] - Z[k] || 0; return din(Math.hypot(X[k] - X[B], Y[k] - Y[B]), pos(dz), pos(-dz)); };
  const T = new Tas(), bords = new Map<string, number>(); G[A] = 0; T.mettre(A, espoir(A));
  for (let k = T.prendre(); k >= 0; k = T.prendre()) {
    if (clos[k]) continue; clos[k] = 1; if (k === B) break;
    if (k < N) { const c = manque(k); if (c) bords.set(c, Math.min(bords.get(c) ?? Infinity, G[k] + SINUEUX * espoir(k))); }
    for (const e of V[k]) { const g = G[k] + e.cout; if (g < G[e.vers]) { G[e.vers] = g; de[e.vers] = k; par[e.vers] = e; T.mettre(e.vers, g + espoir(e.vers)); } }
  }
  const R = [...bords].map(([c, f]) => ({ c, f })).sort((u, v) => u.f - v.f); if (!clos[B]) return { trouve: null, loin, bords: R };
  const suite: number[] = []; for (let k = B; k !== A; k = de[k]) suite.unshift(k);
  const l = coller(suite.map((k) => { const e = par[k]!, m = e.p ? portion(e.p, e.a!, e.b!) : droit([X[de[k]], Y[de[k]], Z[de[k]]], [X[k], Y[k], Z[k]]); return { ligne: m, libre: new Uint8Array(m.length / 3).fill(e.libre ? 1 : 0) }; }));
  return { trouve: { cout: G[B], ...l }, loin, bords: R };
}

function portion(p: Prepare, a: Coupe, b: Coupe): Float64Array {
  const [u, v] = a.s <= b.s ? [a, b] : [b, a], l = p.m.ligne, r: number[] = [], pt = (c: Coupe) => { for (let t = 0; t < 3; t++) { const q = l[3 * c.i + t]; r.push(c.u === 0 ? q : c.u === 1 ? l[3 * c.i + 3 + t] : q + (l[3 * c.i + 3 + t] - q) * c.u); } };
  pt(u); for (let i = u.i + 1; i <= v.i; i++) if (p.cum[i] > u.s + 0.01 && p.cum[i] < v.s - 0.01) r.push(l[3 * i], l[3 * i + 1], l[3 * i + 2]); pt(v);
  if (a.s > b.s) { const n = r.length / 3; return Float64Array.from(r, (_, k) => r[3 * (n - 1 - Math.floor(k / 3)) + (k % 3)]); } return new Float64Array(r);
}

/** Tas binaire (le plus petit d'abord). */
class Tas {
  private k: number[] = []; private v: number[] = [];
  mettre(k: number, v: number) { let i = this.k.length; while (i) { const p = (i - 1) >> 1; if (this.v[p] <= v) break; this.k[i] = this.k[p]; this.v[i] = this.v[p]; i = p; } this.k[i] = k; this.v[i] = v; }
  /** -1 : vide. */
  prendre(): number {
    if (!this.k.length) return -1; const r = this.k[0], k = this.k.pop()!, v = this.v.pop()!, n = this.k.length; if (!n) return r;
    let i = 0; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && this.v[c + 1] < this.v[c]) c++; if (this.v[c] >= v) break; this.k[i] = this.k[c]; this.v[i] = this.v[c]; i = c; }
    this.k[i] = k; this.v[i] = v; return r;
  }
}

/** Les tuiles que touche une bande de `large` m de part et d'autre du segment. */
export function couloir(a: V2 | V3, b: V2 | V3, large: number): string[] {
  const r = new Set<string>(), n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 100) || 1;
  for (let i = 0; i <= n; i++) { const x = a[0] + ((b[0] - a[0]) * i) / n, y = a[1] + ((b[1] - a[1]) * i) / n; for (const dx of [0, -large, large]) for (const dy of [0, -large, large]) r.add(cle(x + dx, y + dy)); }
  return [...r];
}
/** Détour par le centre d'une tuile, en mètres. */
export function detour(a: V2 | V3, b: V2 | V3, c: string): number { const [x, y] = centre(c); return Math.hypot(x - a[0], y - a[1]) + Math.hypot(x - b[0], y - b[1]); }
