// Le graphe du domaine : par où descendre, par quoi remonter, et le plus court en temps entre deux objets.
//
// Les traces d'OpenStreetMap se croisent sans toujours partager un point, et une remontée s'arrête souvent à 50 m de la
// piste qu'elle dessert. Les jonctions sont donc retrouvées par la géométrie ET l'altitude :
//   - deux pistes qui se croisent ou se longent à moins de 22 m ;
//   - le bout d'une piste et ce qui passe à moins de 60 m (150 m s'il ne mène à rien d'autre) ;
//   - les gares et les pistes ou les autres gares à moins de 120 m (200 m pour une gare isolée).
// Une liaison qui remonte vraiment, ou qui plonge plus raide qu'une piste (une barre rocheuse), n'existe pas : mieux
// vaut répondre « pas d'itinéraire » qu'envoyer quelqu'un dans un trou.
//
// Une piste se descend. On ne la remonte que là où elle est plate. Départ et arrivée d'un objet = son départ : le haut
// d'une piste, le bas d'une remontée ; deux trajets s'enchaînent donc sans trou.

import { COULEURS, type Couleur, type Objet, type Piste, type Position, type ReglagesTrajet, type Remontee, type Station, type Trajet, type Troncon, type V2 } from '../types';
import { point, poser, type Pose } from './ligne';

const LONGE = 22, BOUT = 60, BOUT_SEUL = 150, GARE = 120, GARE_SEULE = 200;
/** Au-delà (m), rejoindre une piste n'est plus notre affaire. En deçà de SUR, on est dessus. */
const HORS = 250, SUR = 40;
const CASE = 60;

// ---------------------------------------------------------------- les temps
/** m/s, ski tranquille, petites pauses comprises : verte, bleue, rouge, noire, itinéraire. */
const VITESSE = [4.5, 6, 6.5, 5, 3.5];
/** Par type de remontée : m/s et attente (s) un jour ordinaire. */
const REMONTE: [number, number][] = [[5.5, 180], [9, 480], [2.6, 150], [5, 180], [9, 420], [3, 90], [1.5, 45], [0.7, 30]];
/** Secondes pour `d` m sur une piste de cette difficulté, avec `chute` m de dénivelé perdu. */
function tempsSki(d: number, chute: number, durete: number) {
  const p = chute / Math.max(1, d);
  return p < -0.01 ? d / 1.1 - chute * 3 : d / (VITESSE[durete] * Math.min(1, Math.max(0.35, p / 0.1)));
}
const tempsLiaison = (d: number, dz: number) => (dz > 0.02 * d ? d / 1.1 + dz * 4 : d / (dz < -0.06 * d ? 3 : 1.6));
/** Secondes de trajet, puis d'attente. */
export function tempsRemontee(r: Remontee): [number, number] {
  let [v, attente] = REMONTE[r.type]; const L = Math.hypot(r.longueur, r.haut - r.bas);
  // Un télésiège débrayable va deux fois plus vite : il se reconnaît à ses places et à son débit.
  if (r.type === 2 && (r.places >= 6 || r.debit >= 2300)) v = 5;
  const dit = r.duree * 60, vDit = dit ? L / dit : 0;
  return [vDit > 0.4 && vDit < 13 ? dit : L / v, attente];
}

/** Une cabine entre deux versants (Vanoise Express, Brévent-Flégère) se prend dans les deux sens. */
export const doubleSens = (r: Remontee) => { const p = Math.abs(r.ligne[2] - r.ligne[r.ligne.length - 1]) / Math.max(1, r.longueur); return r.type < 5 && (p < 0.03 || (r.type !== 2 && r.type !== 3 && p < 0.12)); };

/** La difficulté retenue. Couleur inconnue : lue dans la pente, sans indulgence. */
export function durete(p: Piste): 0 | 1 | 2 | 3 | 4 {
  return p.couleur >= 0 ? (p.couleur as 0 | 1 | 2 | 3 | 4) : p.penteMax < 9 ? 0 : p.penteMax < 15 ? 1 : p.penteMax < 23 ? 2 : 3;
}
/** Peut-on passer de l'un à l'autre à skis, `d` m plus loin et `dz` m plus haut, hors piste ? Une gare est un bâtiment à
 *  étages, parfois au-dessus d'un trou : tout près d'elle, dix mètres d'écart ne disent rien. */
const passable = (d: number, dz: number, gare = false) => (dz > 0 ? dz <= 2 + 0.07 * d : -dz <= 3 + 0.2 * d) || (gare && d <= 60 && Math.abs(dz) <= 10);

// ---------------------------------------------------------------- le graphe
interface Voie { o: Objet; durete: number; ligne: Float64Array; cum: Float64Array; /** Nœuds, du départ au bout. */ noeuds: number[]; coupes: number[] }
interface Lien { a: number; sa: number; b: number; sb: number; d: number; dz: number; retour: boolean; gare: boolean }
/** Un pas du trajet : un bout de voie parcouru de s0 à s1, ou une liaison (voie -1). */
interface Pas { de: number; vers: number; voie: number; s0: number; s1: number; temps: number; cout: number; ligne?: Float64Array; /** Déjà dessus : permis quels que soient les réglages. */ libre?: boolean }
type Depart = V2 | Objet | Position;
type Refus = { trajet: null; raison: string };

const skiable = (p: Piste) => p.usage === 0 || p.usage === 5 || p.usage === 6;
const deFond = (o: Objet) => o.sorte === 'piste' && o.usage === 1;
const estObjet = (d: Depart): d is Objet => 'sorte' in d;
const estPosition = (d: Depart): d is Position => 'brute' in d;

export class Reseau {
  private voies: Voie[] = [];
  private voieDe = new Map<Objet, number>();
  private grille = new Map<number, number[]>();
  private nx: number[] = []; private ny: number[] = []; private nz: number[] = []; private nv: number[] = []; private ns: number[] = [];
  private pas: Pas[] = [];
  private debut!: Int32Array; private sortants!: Int32Array;
  private pose: Pose = { d: 0, s: 0, x: 0, y: 0, z: 0, seg: 0 };
  /** Nombre de nœuds, de pas et de liaisons, pour les essais. */
  readonly taille: { noeuds: number; pas: number; liaisons: number };

  /** `fond` : le réseau du ski de fond, sans remontée, parcouru dans les deux sens. */
  constructor(station: Station, private fond = false) {
    for (const o of [...station.pistes.filter((p) => (fond ? p.usage === 1 || p.usage === 5 : skiable(p))), ...(fond ? [] : station.remontees)]) {
      if (o.ligne.length < 6 || o.longueur < 5) continue;
      this.voieDe.set(o, this.voies.length);
      this.voies.push({ o, durete: o.sorte === 'piste' ? durete(o) : 0, ligne: o.ligne, cum: o.cum, noeuds: [], coupes: [0, o.longueur] });
    }
    this.voies.forEach((v, i) => { if (v.o.sorte === 'piste') this.ranger(v, i); });
    const liens = this.jonctions();
    for (const l of liens) { this.voies[l.a].coupes.push(l.sa); this.voies[l.b].coupes.push(l.sb); }
    this.voies.forEach((v, i) => this.couper(v, i));
    let liaisons = 0;
    for (const l of liens) {
      const a = this.noeudA(l.a, l.sa), b = this.noeudA(l.b, l.sb); if (a === b) continue;
      if (passable(l.d, l.dz, l.gare)) { this.lier(a, b, l.d, l.dz); liaisons++; }
      if (l.retour && passable(l.d, -l.dz)) this.lier(b, a, l.d, -l.dz);
    }
    const n = this.nx.length; this.debut = new Int32Array(n + 1); this.sortants = new Int32Array(this.pas.length);
    for (const p of this.pas) this.debut[p.de + 1]++;
    for (let i = 0; i < n; i++) this.debut[i + 1] += this.debut[i];
    const k = this.debut.slice(); this.pas.forEach((p, i) => { this.sortants[k[p.de]++] = i; });
    this.taille = { noeuds: n, pas: this.pas.length, liaisons };
  }

  private ranger(v: Voie, i: number) {
    const L = v.ligne;
    for (let k = 0; k + 1 < v.cum.length; k++) {
      const xa = Math.floor(Math.min(L[3 * k], L[3 * k + 3]) / CASE), xb = Math.floor(Math.max(L[3 * k], L[3 * k + 3]) / CASE), ya = Math.floor(Math.min(L[3 * k + 1], L[3 * k + 4]) / CASE), yb = Math.floor(Math.max(L[3 * k + 1], L[3 * k + 4]) / CASE);
      for (let x = xa; x <= xb; x++) for (let y = ya; y <= yb; y++) { const c = x * 200000 + y, l = this.grille.get(c); if (l) l.push(i, k); else this.grille.set(c, [i, k]); }
    }
  }
  /** Chaque bout de piste à moins de `r` m : la voie, et la pose du point dessus (réutilisée d'un appel à l'autre). */
  private autour(x: number, y: number, r: number, f: (voie: number, p: Pose) => void) {
    const p = this.pose;
    for (let cx = Math.floor((x - r) / CASE); cx <= Math.floor((x + r) / CASE); cx++) for (let cy = Math.floor((y - r) / CASE); cy <= Math.floor((y + r) / CASE); cy++) {
      const l = this.grille.get(cx * 200000 + cy); if (!l) continue;
      for (let k = 0; k < l.length; k += 2) { const v = this.voies[l[k]]; poser(v.ligne, v.cum, l[k + 1], x, y, p); if (p.d <= r) f(l[k], p); }
    }
  }
  /** Le meilleur point de chaque piste d'où (ou vers où) passer au point donné, par ordre de coût. */
  private approches(x: number, y: number, z: number, r: number, versLePoint: boolean, sauf = -1, gare = false) {
    const m = new Map<number, { voie: number; s: number; d: number; dz: number; cout: number }>();
    this.autour(x, y, r, (voie, p) => {
      if (voie === sauf) return; const dz = versLePoint ? z - p.z : p.z - z; if (!passable(p.d, dz, gare)) return;
      const cout = p.d + Math.max(0, dz) * 6, a = m.get(voie); if (!a || cout < a.cout) m.set(voie, { voie, s: p.s, d: p.d, dz, cout });
    });
    return [...m.values()].sort((a, b) => a.cout - b.cout);
  }

  private jonctions(): Lien[] {
    const liens: Lien[] = [], V = this.voies, sort = new Uint8Array(V.length), entre = new Uint8Array(V.length);
    const lien = (a: number, sa: number, b: number, sb: number, d: number, dz: number, retour: boolean) => {
      const gare = V[a].o.sorte === 'remontee' || V[b].o.sorte === 'remontee'; liens.push({ a, sa, b, sb, d, dz, retour, gare });
      // Un bout est desservi si la jonction est près de lui, pas à l'autre extrémité.
      if (passable(d, dz, gare)) { if (V[a].o.longueur - sa < 30) sort[a] = 1; if (sb < 30) entre[b] = 1; }
      if (retour && passable(d, -dz)) { if (V[b].o.longueur - sb < 30) sort[b] = 1; if (sa < 30) entre[a] = 1; }
    };
    // 1. Les pistes qui se croisent ou se longent : au plus près, à l'entrée, à la sortie, et tous les 150 m entre les deux.
    interface Cote { vu: number; dernier: number; s0: number; t0: number; d0: number; z0: number; sm: number; tm: number; dm: number; zm: number; sf: number; tf: number; df: number; zf: number }
    const pres = new Map<number, { d: number; s: number; z: number }>();
    V.forEach((va, a) => {
      if (va.o.sorte !== 'piste') return;
      const cotes = new Map<number, Cote>(), L = va.ligne, n = va.cum.length; let tour = 0;
      const clore = (b: number, c: Cote) => {
        lien(a, c.sm, b, c.tm, c.dm, c.zm, true);
        if (Math.abs(c.s0 - c.sm) > 25) lien(a, c.s0, b, c.t0, c.d0, c.z0, true);
        if (Math.abs(c.sf - c.sm) > 25) lien(a, c.sf, b, c.tf, c.df, c.zf, true);
      };
      const point = (s: number, x: number, y: number, z: number) => {
        tour++; pres.clear();
        this.autour(x, y, LONGE, (b, p) => { if (b <= a) return; const q = pres.get(b); if (!q || p.d < q.d) pres.set(b, { d: p.d, s: p.s, z: p.z }); });
        for (const [b, q] of pres) {
          const dz = q.z - z; let c = cotes.get(b);
          if (c && s - c.dernier > 150) { clore(b, c); c = undefined; }
          if (!c) cotes.set(b, (c = { vu: tour, dernier: s, s0: s, t0: q.s, d0: q.d, z0: dz, sm: s, tm: q.s, dm: q.d, zm: dz, sf: s, tf: q.s, df: q.d, zf: dz }));
          c.vu = tour; c.sf = s; c.tf = q.s; c.df = q.d; c.zf = dz; if (q.d < c.dm) { c.sm = s; c.tm = q.s; c.dm = q.d; c.zm = dz; }
        }
        for (const [b, c] of cotes) if (c.vu !== tour) { clore(b, c); cotes.delete(b); }
      };
      for (let i = 0; i < n; i++) {
        const k = i + 1 < n ? Math.max(1, Math.ceil((va.cum[i + 1] - va.cum[i]) / 12)) : 1;
        for (let j = 0; j < k; j++) { const t = j / k, e = i + 1 < n ? 3 : 0; point(va.cum[i] + (i + 1 < n ? (va.cum[i + 1] - va.cum[i]) * t : 0), L[3 * i] + (L[3 * i + e] - L[3 * i]) * t, L[3 * i + 1] + (L[3 * i + 1 + e] - L[3 * i + 1]) * t, L[3 * i + 2] + (L[3 * i + 2 + e] - L[3 * i + 2]) * t); }
      }
      for (const [b, c] of cotes) clore(b, c);
    });
    // 2. Les gares : pistes autour du bas et du haut, puis les autres gares.
    const bout = (v: Voie, fin: boolean) => { const k = fin ? v.ligne.length - 3 : 0; return [v.ligne[k], v.ligne[k + 1], v.ligne[k + 2]] as const; };
    const gares = V.map((_, i) => i).filter((i) => V[i].o.sorte === 'remontee');
    // Un bout de remontée : on y embarque, on y débarque, ou les deux.
    const monteA = (i: number, fin: boolean) => !fin || doubleSens(V[i].o as Remontee), descendA = (i: number, fin: boolean) => fin || doubleSens(V[i].o as Remontee);
    const relier = (i: number, fin: boolean, r: number) => {
      const s = fin ? V[i].o.longueur : 0, [x, y, z] = bout(V[i], fin);
      if (monteA(i, fin)) for (const q of this.approches(x, y, z, r, true, -1, true)) lien(q.voie, q.s, i, s, q.d, q.dz, false);
      if (descendA(i, fin)) for (const q of this.approches(x, y, z, r, false, -1, true)) lien(i, s, q.voie, q.s, q.d, q.dz, false);
      for (const j of gares) if (j !== i) for (const autre of [false, true]) if (monteA(j, autre)) {
        const [u, w, h] = bout(V[j], autre), d = Math.hypot(u - x, w - y); if (d <= r) lien(i, s, j, autre ? V[j].o.longueur : 0, d, h - z, false);
      }
    };
    for (const i of gares) for (const fin of [false, true]) relier(i, fin, GARE);
    for (const i of gares) { const e = !entre[i], o = !sort[i]; if (e) relier(i, false, GARE_SEULE); if (o) relier(i, true, GARE_SEULE); }
    // 3. Les bouts des pistes ; plus loin pour ceux qui ne mènent à rien ou que rien ne dessert.
    for (const large of [false, true]) V.forEach((v, i) => {
      if (v.o.sorte !== 'piste') return; const r = large ? BOUT_SEUL : BOUT;
      if (!large || !sort[i]) for (const q of this.approches(...bout(v, true), r, false, i)) lien(i, v.o.longueur, q.voie, q.s, q.d, q.dz, this.fond);
      // Un bout de piste sans suite : la remontée du coin, même un peu loin.
      if (large && !sort[i]) for (const j of gares) for (const fin of [false, true]) if (monteA(j, fin)) { const [x, y, z] = bout(v, true), [u, w, h] = bout(V[j], fin), d = Math.hypot(u - x, w - y); if (d <= GARE_SEULE) lien(i, v.o.longueur, j, fin ? V[j].o.longueur : 0, d, h - z, false); }
      if (!large || !entre[i]) for (const q of this.approches(...bout(v, false), r, true, i)) lien(q.voie, q.s, i, 0, q.d, q.dz, this.fond);
    });
    return liens;
  }

  /** Les nœuds d'une voie (deux jonctions à moins de 4 m n'en font qu'une) et les pas entre eux. */
  private couper(v: Voie, i: number) {
    const fin = v.o.longueur;
    if (v.o.sorte === 'remontee') v.coupes = [0, fin];
    v.coupes.sort((a, b) => a - b);
    let avant = -1e9; const S: number[] = [];
    for (const s of v.coupes) if (s - avant > 4 && (s === 0 || fin - s > 4 || s === fin)) { S.push(s); avant = s; }
    if (fin - S[S.length - 1] > 1e-6) S.push(fin);
    v.coupes = S;
    for (const s of S) { const [x, y, z] = point(v.ligne, v.cum, s); v.noeuds.push(this.nx.length); this.nx.push(x); this.ny.push(y); this.nz.push(z); this.nv.push(i); this.ns.push(s); }
    for (let k = 0; k + 1 < S.length; k++) for (const p of this.troncon(i, S[k], S[k + 1])) this.pas.push({ ...p, de: p.s0 < p.s1 ? v.noeuds[k] : v.noeuds[k + 1], vers: p.s0 < p.s1 ? v.noeuds[k + 1] : v.noeuds[k] });
  }
  /** Aller de sa à sb (sa < sb) sur une voie, et en revenir si c'est assez plat. */
  private troncon(i: number, sa: number, sb: number): Pas[] {
    const v = this.voies[i], o = v.o, base = { de: -1, vers: -1, voie: i };
    if (o.sorte === 'remontee') { const [t, w] = tempsRemontee(o), k = (sb - sa) / o.longueur, pas = (s0: number, s1: number, gare: boolean): Pas => ({ ...base, s0, s1, temps: t * k + (gare ? w : 0), cout: t * k + (gare ? w + 30 : 0) }); return [pas(sa, sb, sa === 0), ...(doubleSens(o) ? [pas(sb, sa, sb === o.longueur)] : [])]; }
    const L = extrait(v, sa, sb), n = L.length / 3; let aller = 0, retour = 0, rampe = 0, z0 = L[2], s0 = 0, s = 0;
    for (let k = 1; k < n; k++) {
      const d = Math.hypot(L[3 * k] - L[3 * k - 3], L[3 * k + 1] - L[3 * k - 2]), dz = L[3 * k - 1] - L[3 * k + 2];
      aller += tempsSki(d, dz, v.durete); retour += tempsSki(d, -dz, v.durete); s += d;
      // La pente à remonter, sur 30 m au moins : un point faux ne ferme pas un plat.
      if (s - s0 >= 30 || k === n - 1) { rampe = Math.max(rampe, (z0 - L[3 * k + 2]) / Math.max(30, s - s0)); s0 = s; z0 = L[3 * k + 2]; }
    }
    const pas: Pas[] = [{ ...base, s0: sa, s1: sb, temps: aller, cout: aller }];
    if (rampe <= (this.fond ? 1 : o.sensUnique ? 0.02 : 0.05)) pas.push({ ...base, s0: sb, s1: sa, temps: retour, cout: retour * (this.fond ? 1 : 1.2) });
    return pas;
  }
  private noeudA(voie: number, s: number) {
    const v = this.voies[voie], C = v.coupes; let a = 0, b = C.length - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (C[m] <= s) a = m; else b = m; }
    return v.noeuds[s - C[a] <= C[b] - s ? a : b];
  }
  /** Une liaison coûte plus que son temps : à durée proche, on préfère rester sur les pistes. */
  private lier(de: number, vers: number, d: number, dz: number) { const temps = tempsLiaison(d, dz); this.pas.push({ de, vers, voie: -1, s0: 0, s1: d, temps, cout: temps + 2 + (d > LONGE ? 10 + d * 0.4 : 0) }); }

  // ---------------------------------------------------------------- chercher
  private permis(p: Pas, r: ReglagesTrajet) {
    if (p.voie < 0) return true; const v = this.voies[p.voie];
    return v.o.sorte === 'remontee' ? !(r.sansTeleski && (v.o.type === 5 || v.o.type === 6)) : v.durete <= r.couleurMax;
  }
  /** Deux liaisons de suite n'en font qu'une : elle doit passer d'un seul tenant. `k` : le pas précédent. */
  private enchaine(k: number, p: Pas) {
    const q = k >= 0 ? this.pas[k] : null; if (!q || q.voie >= 0) return true;
    return passable(q.s1 + p.s1, this.nz[p.vers] - this.nz[q.de]);
  }
  /** Les premiers pas depuis le départ (leur `de` vaut -1), ou pourquoi il n'y en a pas. */
  private partir(depart: Depart): Pas[] | string {
    if (estObjet(depart)) { const i = this.voieDe.get(depart); return i === undefined ? `Pas d'itinéraire depuis « ${depart.nom} ».` : [{ de: -1, vers: this.voies[i].noeuds[0], voie: -1, s0: 0, s1: 0, temps: 0, cout: 0 }]; }
    let x: number, y: number, z: number | null = null;
    if (estPosition(depart)) {
      [x, y] = depart.point; z = depart.z; const sur = depart.sur;
      // Assis sur un télésiège, on n'en descend qu'en haut.
      if (sur?.sorte === 'remontee' && !this.fond) for (const v of this.voies) if (v.o.sorte === 'remontee' && v.o.i === sur.i && sur.abscisse > 15) return this.depuis(this.voieDe.get(v.o)!, sur.abscisse).map((p) => ({ ...p, libre: true }));
    } else [x, y] = depart;
    const pres = new Map<number, { s: number; d: number; z: number }>(); let proche = Infinity, zp = 0;
    this.autour(x, y, HORS, (i, p) => { if (p.d < proche) { proche = p.d; zp = p.z; } const a = pres.get(i); if (!a || p.d < a.d) pres.set(i, { s: p.s, d: p.d, z: p.z }); });
    z = z !== null && Math.abs(z - zp) < 60 ? z : zp;
    const ici = new Float64Array([x, y, z]), pas: Pas[] = [];
    for (const [i, q] of pres) if (q.d <= Math.max(SUR, proche + 60) && passable(q.d, q.z - z)) {
      const t = q.d > 15 ? tempsLiaison(q.d, q.z - z) : 0;
      for (const p of this.depuis(i, q.s)) pas.push({ ...p, temps: p.temps + t, cout: p.cout + t + q.d * 0.4, ligne: Float64Array.from([...(q.d > 15 ? ici : []), ...p.ligne!]) });
    }
    for (const v of this.voies) if (v.o.sorte === 'remontee') {
      const d = Math.hypot(v.ligne[0] - x, v.ligne[1] - y); if (d < proche && d > HORS) proche = d;
      if (d <= GARE && passable(d, v.ligne[2] - z)) { const t = tempsLiaison(d, v.ligne[2] - z); pas.push({ de: -1, vers: v.noeuds[0], voie: -1, s0: 0, s1: d, temps: t, cout: t, ligne: Float64Array.from([...ici, v.ligne[0], v.ligne[1], v.ligne[2]]) }); }
    }
    if (pas.length) return pas;
    if (proche === Infinity) for (const v of this.voies) for (let k = 0; k < v.ligne.length; k += 3) proche = Math.min(proche, Math.hypot(v.ligne[k] - x, v.ligne[k + 1] - y));
    return `Vous êtes trop loin des pistes : la plus proche est à ${proche < 1000 ? `${Math.round(proche / 10) * 10} m` : `${(proche / 1000).toFixed(proche < 10000 ? 1 : 0).replace('.', ',')} km`}.`;
  }
  /** Depuis l'abscisse s d'une voie : jusqu'au prochain nœud, et au précédent si c'est plat. */
  private depuis(i: number, s: number): Pas[] {
    const v = this.voies[i], pas: Pas[] = []; let k = 0; while (k + 1 < v.coupes.length && v.coupes[k + 1] <= s) k++;
    if (k + 1 < v.coupes.length) {
      if (v.coupes[k + 1] - s < 0.5) return [{ de: -1, vers: v.noeuds[k + 1], voie: -1, s0: 0, s1: 0, temps: 0, cout: 0, ligne: new Float64Array(0) }];
      const a = this.troncon(i, s, v.coupes[k + 1]).find((p) => p.s0 < p.s1)!; pas.push({ ...a, vers: v.noeuds[k + 1], ligne: extrait(v, a.s0, a.s1) });
      if (s - v.coupes[k] > 0.5) { const r = this.troncon(i, v.coupes[k], s).find((p) => p.s0 > p.s1); if (r) pas.push({ ...r, vers: v.noeuds[k], ligne: extrait(v, r.s0, r.s1) }); }
    } else pas.push({ de: -1, vers: v.noeuds[k], voie: -1, s0: 0, s1: 0, temps: 0, cout: 0, ligne: new Float64Array(0) });
    return pas;
  }

  private chercher(depart: Depart, arrivee: Objet, r: ReglagesTrajet): Pas[] | Refus {
    const refus = (raison: string): Refus => ({ trajet: null, raison }), b = this.voieDe.get(arrivee);
    if (b === undefined) return refus(`Pas d'itinéraire à skis vers « ${arrivee.nom} ».`);
    const V = this.voies[b], premiers = this.partir(depart); if (typeof premiers === 'string') return refus(premiers);
    // Arriver à une piste, c'est arriver en haut ; à défaut, le plus haut possible dans sa première moitié.
    const but = new Map<number, number>();
    V.noeuds.forEach((n, k) => { if (k === 0) but.set(n, 0); else if (arrivee.sorte === 'remontee') { if (doubleSens(arrivee)) but.set(n, 0); } else if (V.coupes[k] < V.o.longueur * 0.5) but.set(n, V.coupes[k] / 2); });
    if (arrivee.sorte === 'piste' && !estObjet(depart) && premiers.some((p) => p.voie === b && p.s0 < p.s1 && p.s0 < V.o.longueur * 0.5)) return refus(`Vous êtes déjà sur « ${arrivee.nom} ».`);
    const n = this.nx.length, cout = new Float64Array(n).fill(Infinity), par = new Int32Array(n).fill(-1), fait = new Uint8Array(n), tas = new Tas();
    // `par` : rang du pas dans `this.pas`, ou -2 - k pour le k-ième premier pas.
    premiers.forEach((p, k) => { if ((p.libre || this.permis(p, r)) && p.cout < cout[p.vers]) { cout[p.vers] = p.cout; par[p.vers] = -2 - k; tas.mettre(p.cout, p.vers); } });
    let mieux = Infinity, fin = -1;
    for (let u; (u = tas.prendre()) >= 0;) {
      if (fait[u]) continue; fait[u] = 1; const c = cout[u]; if (c >= mieux) break;
      const g = but.get(u); if (g !== undefined && c + g < mieux) { mieux = c + g; fin = u; }
      for (let k = this.debut[u]; k < this.debut[u + 1]; k++) { const i = this.sortants[k], p = this.pas[i], d = c + p.cout; if (d < cout[p.vers] && this.permis(p, r) && (p.voie >= 0 || this.enchaine(par[u], p))) { cout[p.vers] = d; par[p.vers] = i; tas.mettre(d, p.vers); } }
    }
    if (fin < 0) return refus('');
    const chemin: Pas[] = []; for (let u = fin; ;) { const k = par[u]; if (k <= -2) { chemin.push(premiers[-2 - k]); break; } chemin.push(this.pas[k]); u = this.pas[k].de; }
    return chemin.reverse();
  }

  /** Le plus court en temps, jamais plus dur que demandé ; null si rien n'y mène (voir `raison`). */
  trajet(depart: Depart, arrivee: Objet, r: ReglagesTrajet): Trajet | null {
    if (arrivee.sorte === 'piste' && Math.min(3, durete(arrivee)) > r.couleurMax) return null;
    const c = this.chercher(depart, arrivee, r); return 'raison' in c ? null : this.assembler(c, arrivee);
  }

  /** Pourquoi `trajet` rend null, en une phrase. */
  raison(depart: Depart, arrivee: Objet, r: ReglagesTrajet): string {
    const noms = ['les vertes', 'les bleues', 'les rouges', 'les noires'], d = arrivee.sorte === 'piste' ? Math.min(3, durete(arrivee)) : 0;
    const c0 = this.chercher(depart, arrivee, { couleurMax: 3, sansTeleski: false });
    if ('raison' in c0) return c0.raison || (estObjet(depart) ? `Aucune piste ne relie « ${depart.nom} » à « ${arrivee.nom} ».` : `Aucune piste ne mène d'ici à « ${arrivee.nom} ».`);
    if (d > r.couleurMax) return `« ${arrivee.nom} » est une ${(arrivee as Piste).couleur === 4 ? 'descente non damée' : `piste ${COULEURS[d]}`} : autorisez ${noms[d]}.`;
    for (let k = r.couleurMax + 1; k <= 3; k++) if (!('raison' in this.chercher(depart, arrivee, { ...r, couleurMax: k as 1 | 2 | 3 }))) return `Il faut passer par une piste ${COULEURS[k]} : autorisez ${noms[k]}.`;
    if (r.sansTeleski && !('raison' in this.chercher(depart, arrivee, { ...r, sansTeleski: false }))) return 'Il faut prendre un téléski pour y aller.';
    return r.sansTeleski ? 'Il faut une piste plus difficile et un téléski pour y aller.' : `Aucune piste ne mène à « ${arrivee.nom} ».`;
  }

  // ---------------------------------------------------------------- raconter
  private assembler(chemin: Pas[], arrivee: Objet): Trajet {
    interface Bout { voie: number; pas: Pas[]; ligne: number[]; longueur: number; temps: number }
    let bouts: Bout[] = [];
    const meme = (a: number, b: number) => { if (a === b) return true; if (a < 0 || b < 0) return false; const p = this.voies[a].o, q = this.voies[b].o; return p.sorte === 'piste' && q.sorte === 'piste' && p.nom === q.nom && p.couleur === q.couleur; };
    const coller = (a: Bout, b: Bout) => { a.pas.push(...b.pas); a.ligne.push(...b.ligne); a.longueur += b.longueur; a.temps += b.temps; };
    const fondre = () => { const o: Bout[] = []; for (const b of bouts) { const a = o[o.length - 1]; if (a && meme(a.voie, b.voie)) coller(a, b); else o.push(b); } bouts = o; };
    for (const p of chemin) {
      const L = p.ligne ?? (p.voie >= 0 ? extrait(this.voies[p.voie], p.s0, p.s1) : new Float64Array([this.nx[p.de], this.ny[p.de], this.nz[p.de], this.nx[p.vers], this.ny[p.vers], this.nz[p.vers]]));
      let l = 0; for (let k = 3; k < L.length; k += 3) l += Math.hypot(L[k] - L[k - 3], L[k + 1] - L[k - 2]);
      if (l > 0) bouts.push({ voie: p.voie, pas: [p], ligne: [...L], longueur: l, temps: p.temps });
    }
    fondre();
    // Cent mètres sans nom, une piste qu'on traverse : pas une consigne. Ces bouts vont, du plus court au plus long, dans
    // le voisin à skis (une piste, de préférence aussi dure), ou deviennent une liaison entre deux remontées. La ligne, les
    // temps et `couleurMax` n'en savent rien : une rouge traversée reste comptée.
    const monte = (b?: Bout) => !!b && b.voie >= 0 && this.voies[b.voie].o.sorte === 'remontee';
    const petit = (b: Bout) => { const o = b.voie >= 0 ? this.voies[b.voie].o : null; return !monte(b) && b.longueur < (!o ? 40 : o.nomme ? 60 : 150); };
    const accueil = (b: Bout, c?: Bout) => (!c || monte(c) ? -1 : c.voie < 0 ? 0 : (petit(c) ? 1 : 2) + (b.voie < 0 || this.voies[c.voie].durete >= this.voies[b.voie].durete ? 2 : 0));
    for (;;) {
      let k = -1; bouts.forEach((b, i) => { if (petit(b) && (k < 0 || b.longueur < bouts[k].longueur) && Math.max(accueil(b, bouts[i - 1]), accueil(b, bouts[i + 1])) >= 0) k = i; });
      if (k < 0) break; const b = bouts[k], a = bouts[k - 1], c = bouts[k + 1];
      if (accueil(b, c) >= accueil(b, a)) { coller(b, c); b.voie = c.voie; bouts.splice(k + 1, 1); } else { coller(a, b); bouts.splice(k, 1); }
      fondre();
    }
    if (bouts.length > 1) for (const b of bouts) if (petit(b)) b.voie = -1;
    let max: number = -1, descente = 0, montee = 0; const tout: number[] = [];
    for (const p of chemin) if (p.voie >= 0 && this.voies[p.voie].o.sorte === 'piste') max = Math.max(max, this.voies[p.voie].durete);
    const troncons = bouts.map((b, k): Troncon => {
      const L = sansDouble(b.ligne), o = b.voie >= 0 ? this.voies[b.voie].o : null, suite = bouts[k + 1], vers = suite ? (suite.voie >= 0 ? this.voies[suite.voie].o.nom : '') : arrivee.nom;
      for (let i = 3; i < L.length; i += 3) { const dz = L[i + 2] - L[i - 1]; if (dz > 0) montee += dz; else descente -= dz; }
      let longueur = 0; for (let i = 3; i < L.length; i += 3) longueur += Math.hypot(L[i] - L[i - 3], L[i + 1] - L[i - 2]);
      tout.push(...L);
      return { sorte: o ? o.sorte : 'liaison', i: o ? o.i : -1, nom: o ? o.nom : vers ? `Vers ${vers}` : 'Liaison', couleur: o?.sorte === 'piste' ? o.couleur : -1, ligne: L, longueur, denivele: L.length ? L[L.length - 1] - L[2] : 0, duree: b.temps };
    });
    const ligne = sansDouble(tout);
    return { ligne, troncons, longueur: troncons.reduce((s, t) => s + t.longueur, 0), descente, montee, duree: troncons.reduce((s, t) => s + t.duree, 0), couleurMax: max as Couleur };
  }
}

// ---------------------------------------------------------------- lignes
/** La voie de s0 à s1, à rebours si s1 < s0. */
function extrait(v: Voie, s0: number, s1: number): Float64Array {
  const a = Math.min(s0, s1), b = Math.max(s0, s1), o: number[] = [...point(v.ligne, v.cum, a)];
  for (let i = 0; i < v.cum.length; i++) if (v.cum[i] > a + 0.01 && v.cum[i] < b - 0.01) o.push(v.ligne[3 * i], v.ligne[3 * i + 1], v.ligne[3 * i + 2]);
  o.push(...point(v.ligne, v.cum, b));
  if (s1 < s0) { const r: number[] = []; for (let i = o.length - 3; i >= 0; i -= 3) r.push(o[i], o[i + 1], o[i + 2]); return Float64Array.from(r); }
  return Float64Array.from(o);
}
function sansDouble(L: number[]): Float64Array {
  const o: number[] = []; for (let i = 0; i < L.length; i += 3) { const n = o.length; if (n && Math.hypot(L[i] - o[n - 3], L[i + 1] - o[n - 2]) < 0.05) continue; o.push(L[i], L[i + 1], L[i + 2]); }
  return Float64Array.from(o);
}
/** Un tas binaire (coût, nœud). */
class Tas {
  private c: number[] = []; private v: number[] = [];
  mettre(c: number, v: number) { const C = this.c, V = this.v; let i = C.length; C.push(c); V.push(v); while (i > 0) { const p = (i - 1) >> 1; if (C[p] <= c) break; C[i] = C[p]; V[i] = V[p]; i = p; } C[i] = c; V[i] = v; }
  prendre(): number {
    const C = this.c, V = this.v; if (!C.length) return -1; const r = V[0], c = C.pop()!, v = V.pop()!, n = C.length; if (!n) return r;
    let i = 0; for (;;) { let k = 2 * i + 1; if (k >= n) break; if (k + 1 < n && C[k + 1] < C[k]) k++; if (C[k] >= c) break; C[i] = C[k]; V[i] = V[k]; i = k; } C[i] = c; V[i] = v; return r;
  }
}

// ---------------------------------------------------------------- pour la page
const alpins = new WeakMap<Station, Reseau>(), nordiques = new WeakMap<Station, Reseau>();
/** Le réseau d'une station, construit une fois : celui du ski de fond pour une piste de fond, sinon l'alpin. */
export function reseau(station: Station, vers?: Objet): Reseau {
  const fond = !!vers && deFond(vers), m = fond ? nordiques : alpins; let r = m.get(station); if (!r) m.set(station, (r = new Reseau(station, fond))); return r;
}
export const trajet = (s: Station, depart: Depart, arrivee: Objet, r: ReglagesTrajet) => reseau(s, arrivee).trajet(depart, arrivee, r);
export const raison = (s: Station, depart: Depart, arrivee: Objet, r: ReglagesTrajet) => reseau(s, arrivee).raison(depart, arrivee, r);
