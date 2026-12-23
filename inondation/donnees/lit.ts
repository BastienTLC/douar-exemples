// Les lits des cours d'eau. Le LiDAR ne traverse pas l'eau : sur une rivière il donne la surface du jour du vol. Et il
// voit les remblais, pas les buses dessous. Pour que l'eau s'écoule comme en vrai il faut donc, le long de chaque
// tronçon de la BD TOPO :
//   1. un profil en long de la surface qui ne remonte jamais vers l'aval (régression isotone sur un quantile bas : un
//      pont ou un remblai, court et haut, ne pèse pas) ;
//   2. une profondeur ESTIMÉE : personne n'a publié la bathymétrie. Le débit ordinaire vient de la largeur en eau
//      (géométrie hydraulique), la profondeur vient de ce débit et de la pente de la surface (Manning) ;
//   3. un fond = surface - profondeur, là où le sol est plus haut. Dans un bief plat il est plus creux que le seuil qui
//      le ferme, comme en vrai ; ce qui ne remonte jamais, c'est la surface de l'eau, donc rien ne barre l'écoulement.
// Les canaux et les plans d'eau, eux, sont des bassins à niveau, fermés par leur berge.

import type { Entree, V2 } from '../types';
import { borner, plusProche, profondeurDans, quantile, remplir, type Cadre } from './grille';
import type { Surface, Troncon } from './lecture';

/** Longueur couverte (m) que l'on ouvre en tranchée : une route, une voie ferrée ; plus long pour une vraie rivière. */
const COUVERT = (ordre: number) => (ordre >= 4 ? 300 : 80);
const CHERCHE = 8;      // m : écart admis entre l'axe BD TOPO d'un ruisseau et son fil d'eau dans le relief
const BERGE = 0.4;      // m au-dessus de la surface : une case plus haute est un banc ou une berge (estimé)
const PONT = 30;        // m : largeur d'un tablier, dans le sens du courant (estimé)
const ENFOUI = 1.5;     // m : un sol plus haut que cela au-dessus du fil d'eau est un ouvrage (estimé)
const MANNING = 0.035;  // lit naturel propre et droit, pierres et herbes (Chow 1959, tableau 5-6)
const RUISSEAU = 0.045; // petit cours d'eau sinueux, herbes et pierres (Chow 1959)
const MAX_ENTREES = 6;

/**
 * Géométrie hydraulique vers l'aval : largeur = 7,2 Q^0,50 et profondeur moyenne = 0,27 Q^0,39 (m, m³/s ; Moody et
 * Troutman, Earth Surf. Process. Landforms 27, 1251-1266, 2002). À un facteur 2 ou 3 près sur le débit.
 */
const debitDe = (largeur: number) => (largeur / 7.2) ** 2;
const profondeurDe = (debit: number) => 0.27 * debit ** 0.39;

export interface Lit {
  fond: Float32Array; lit: Uint8Array; eau0: Float32Array;
  /** 0 : à sec ; 1 : filet d'eau ; 2 : rivière, canal ou plan d'eau. */
  eau: Uint8Array;
  entrees: Entree[]; niveauAval: number | null; reserves: string[];
  /** Pour contrôler : les profils en long. */
  profils: Profil[];
}
export interface Profil { nom: string; entre: boolean; debit: number; cases: Int32Array; brut: Float32Array; surface: Float32Array; fond: Float32Array; largeur: Float32Array }

interface Station { cases: number[]; c: number; t: Troncon; grand: boolean; cache?: boolean }
interface Bief {
  pts: { x: number; y: number; c: number; t: Troncon }[];
  entre: boolean; sort: boolean; bras: boolean; rang: number; nom: string;
  st: Station[]; brut: number[]; z: number[]; w: number[]; q: number[]; h: number[]; actif: boolean[];
  debit: number;
}

const rang = (t: Troncon) => 10 * t.ordre + (t.principal ? 3 : 0) + (t.permanent ? 2 : 0) + (t.nom ? 1 : 0) + t.largeur / 50;
const cle = (p: V2) => `${Math.round(p[0])}/${Math.round(p[1])}`;

/** Le meilleur profil qui ne remonte jamais, au sens d'un quantile (blocs fusionnés tant qu'un bloc aval est plus haut). */
export function descendre(v: number[], q = 0.3): number[] {
  const blocs: { t: number[]; z: number }[] = [];
  const val = (t: number[]) => t[Math.min(t.length - 1, Math.floor(q * t.length))];
  for (const x of v) {
    let b = { t: [x], z: x };
    while (blocs.length && blocs[blocs.length - 1].z < b.z) {
      const a = blocs.pop()!.t, c = b.t, t = new Array<number>(a.length + c.length);
      for (let i = 0, j = 0, k = 0; k < t.length; k++) t[k] = j >= c.length || (i < a.length && a[i] <= c[j]) ? a[i++] : c[j++];
      b = { t, z: val(t) };
    }
    blocs.push(b);
  }
  return blocs.flatMap((b) => b.t.map(() => b.z));
}

/** Moyenne glissante sur ± r valeurs, coupée aux bouts. */
function lisser(v: number[], r: number): number[] {
  const s = [0];
  for (const x of v) s.push(s[s.length - 1] + x);
  return v.map((_, i) => { const m = Math.min(r, i, v.length - 1 - i), a = Math.max(0, i - Math.max(m, Math.min(r, 1))), b = Math.min(v.length, i + Math.max(m, Math.min(r, 1)) + 1); return (s[b] - s[a]) / (b - a); });
}

export function creuser(g: Cadre, sol: Float32Array, troncons: Troncon[], surfaces: Surface[], mer: Uint8Array | null): Lit {
  const { n, pas } = g, N = n * n, fond = sol.slice(), lit = new Uint8Array(N), eau0 = new Float32Array(N), eau = new Uint8Array(N), reserves: string[] = [];
  const caseDe = (x: number, y: number) => { const i = Math.floor((x - g.x0) / pas), j = Math.floor((y - g.y0) / pas); return i < 0 || j < 0 || i >= n || j >= n ? -1 : j * n + i; };
  const auBord = (k: number) => k % n === 0 || k % n === n - 1 || k < n || k >= N - n;
  const voisins = (k: number, huit: boolean) => {
    const i = k % n, j = (k - i) / n, v: number[] = [];
    if (i) v.push(k - 1); if (i < n - 1) v.push(k + 1); if (j) v.push(k - n); if (j < n - 1) v.push(k + n);
    if (huit) { if (i && j) v.push(k - n - 1); if (i < n - 1 && j) v.push(k - n + 1); if (i && j < n - 1) v.push(k + n - 1); if (i < n - 1 && j < n - 1) v.push(k + n + 1); }
    return v;
  };

  // ---- les surfaces d'eau : 1 rivière, 2 banc ou lit à sec, 3 canal, 4 plan d'eau, 5 bassin à sec
  const surf = new Uint8Array(N), aires = new Float32Array(N);
  const peindre = (v: number, garde: (s: Surface) => boolean) => { for (const s of surfaces) if (garde(s)) for (const p of s.polygones) remplir(p, g, (k) => { surf[k] = v; aires[k] = s.aire; }); };
  peindre(5, (s) => s.genre === 'plan' && !s.permanent); peindre(4, (s) => s.genre === 'plan' && s.permanent);
  peindre(3, (s) => s.genre === 'canal'); peindre(2, (s) => s.genre === 'riviere' && !s.permanent); peindre(1, (s) => s.genre === 'riviere' && s.permanent);
  if (mer) for (let k = 0; k < N; k++) if (mer[k]) surf[k] = 0;

  // ---- le réseau → des biefs : des suites de tronçons, de l'amont vers l'aval, la plus grosse rivière d'abord
  const reseau = troncons.filter((t) => !t.canal).sort((a, b) => rang(b) - rang(a)), sortants = new Map<string, Troncon[]>(), entrants = new Map<string, Troncon[]>();
  const ranger = (m: Map<string, Troncon[]>, k: string, t: Troncon) => { const l = m.get(k); if (l) l.push(t); else m.set(k, [t]); };
  for (const t of reseau) { ranger(sortants, cle(t.pts[0]), t); ranger(entrants, cle(t.pts[t.pts.length - 1]), t); }
  const pris = new Set<Troncon>(), noeuds = new Set<string>(), biefs: Bief[] = [], couverts = new Map<string, number>();
  let retournes = 0;
  for (const depart of reseau) {
    if (pris.has(depart)) continue;
    const suite = [depart];
    pris.add(depart);
    const meilleur = (l: Troncon[] | undefined, nom: string) => (l ?? []).filter((t) => !pris.has(t)).sort((a, b) => rang(b) + (nom && b.nom === nom ? 8 : 0) - rang(a) - (nom && a.nom === nom ? 8 : 0))[0];
    for (let k = cle(depart.pts[depart.pts.length - 1]); !noeuds.has(k);) { const t = meilleur(sortants.get(k), suite[suite.length - 1].nom); if (!t) break; suite.push(t); pris.add(t); k = cle(t.pts[t.pts.length - 1]); }
    for (let k = cle(depart.pts[0]); !noeuds.has(k);) { const t = meilleur(entrants.get(k), suite[0].nom); if (!t) break; suite.unshift(t); pris.add(t); k = cle(t.pts[0]); }
    const bras = noeuds.has(cle(suite[0].pts[0]));
    for (const t of suite) { noeuds.add(cle(t.pts[0])); noeuds.add(cle(t.pts[t.pts.length - 1])); }

    // Les passages couverts, d'un bout à l'autre : courts, on les ouvre ; longs, l'eau s'arrête à l'entrée.
    const ferme = new Set<Troncon>();
    for (let a = 0; a < suite.length;) {
      if (!suite[a].sousSol) { a++; continue; }
      let b = a, long = 0;
      while (b < suite.length && suite[b].sousSol) { const p = suite[b].pts; for (let i = 1; i < p.length; i++) long += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); b++; }
      if (long > COUVERT(suite[a].ordre)) { for (let i = a; i < b; i++) ferme.add(suite[i]); if (suite.slice(a, b).some((t) => t.pts.some((p) => caseDe(...p) >= 0))) couverts.set(suite[a].nom, (couverts.get(suite[a].nom) ?? 0) + long); }
      a = b;
    }

    // Échantillonner tous les `pas` mètres, couper là où l'on sort de la zone et aux longs passages couverts.
    let pts: Bief['pts'] = [], entre = false, dehors = true, premier = true;
    const finir = (sort: boolean) => {
      if (pts.length > 2) {
        const t = pts.map((p) => p.t).sort((a, b) => rang(b) - rang(a))[0];
        const b: Bief = { pts, entre, sort, bras: bras && !entre, rang: rang(t), nom: pts.map((p) => p.t.nom).find((x) => x) ?? '', st: [], brut: [], z: [], w: [], q: [], h: [], actif: [], debit: 0 };
        // Sens inconnu ou double : c'est le relief qui tranche. Un sens saisi, lui, est gardé (l'eau est alors sous terre, voir plus bas).
        const bout = Math.max(1, Math.round(b.pts.length * 0.1)), bas = (l: Bief['pts']) => quantile(l.map((p) => sol[p.c]), 0.3);
        if (!t.oriente && pts.length * pas > 100 && bas(pts.slice(-bout)) > bas(pts.slice(0, bout)) + 1.5) { b.pts.reverse(); [b.entre, b.sort] = [b.sort, b.entre]; retournes++; }
        biefs.push(b);
      }
      pts = []; premier = false;
    };
    for (const t of suite) for (let i = 1; i < t.pts.length; i++) {
      const [ax, ay] = t.pts[i - 1], [bx, by] = t.pts[i], d = Math.hypot(bx - ax, by - ay), m = Math.max(1, Math.ceil(d / pas));
      for (let s = i === 1 && t === suite[0] ? 0 : 1; s <= m; s++) {
        const x = ax + ((bx - ax) * s) / m, y = ay + ((by - ay) * s) / m, c = ferme.has(t) ? -1 : caseDe(x, y);
        if (c < 0) { if (pts.length) finir(caseDe(x, y) < 0); dehors = caseDe(x, y) < 0; premier = false; continue; }
        if (!pts.length) entre = dehors && !premier;   // il vient d'ailleurs, au lieu de naître ici
        pts.push({ x, y, c, t });
      }
    }
    if (pts.length) finir(false);
  }
  biefs.sort((a, b) => b.rang - a.rang || b.pts.length - a.pts.length);

  // ---- là où la surface BD TOPO manque sous un pont, un aqueduc : la prolonger à la même largeur
  const pres = (k: number) => surf[k] === 1 || voisins(k, true).some((v) => surf[v] === 1);
  const demi = profondeurDans((k) => surf[k] === 1, n);
  for (const b of biefs) {
    const grand = b.pts.map((p) => pres(p.c)), part = grand.filter(Boolean).length / grand.length;
    const largeur = (i: number) => { let m = 0; for (let a = Math.max(0, i - 8); a <= Math.min(b.pts.length - 1, i + 8); a++) m = Math.max(m, demi[b.pts[a].c]); return m; };
    for (let i = 0; i < grand.length;) {
      if (grand[i]) { i++; continue; }
      let f = i;
      while (f < grand.length && !grand[f]) f++;
      const amont = i > 0, aval = f < grand.length, long = (f - i) * pas;
      if ((amont || aval) && long < 400 && (part > 0.5 || b.pts[i].t.ordre >= 5 || b.pts[i].t.largeur > 5) && ((amont && aval) || part > 0.5)) {
        const r = Math.max(0.5, Math.max(amont ? largeur(i - 1) : 0, aval ? largeur(f) : 0));
        for (let a = i; a < f; a++) { const c = b.pts[a].c, ci = c % n, cj = (c - ci) / n, R = Math.ceil(r); for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) if (x * x + y * y < r * r + 0.1 && ci + x >= 0 && ci + x < n && cj + y >= 0 && cj + y < n) surf[(cj + y) * n + ci + x] = 1; }
      }
      i = f;
    }
    // L'axe lui-même, en marches d'escalier : le calcul ne passe l'eau que par les côtés des cases, pas par les coins.
    for (let i = 1; i < b.pts.length; i++) if (pres(b.pts[i].c) && pres(b.pts[i - 1].c)) {
      const a = b.pts[i - 1].c, c = b.pts[i].c;
      if (a !== c) { surf[a] = surf[c] = 1; if (a % n !== c % n && Math.floor(a / n) !== Math.floor(c / n)) { const u = Math.floor(a / n) * n + (c % n), v = Math.floor(c / n) * n + (a % n); surf[sol[u] < sol[v] ? u : v] = 1; } }
    }
  }

  // ---- à chaque case de rivière, le point d'axe le plus proche EN SUIVANT L'EAU (deux bras ne se mélangent pas)
  const maitre = new Int32Array(N).fill(-1), file = new Int32Array(N), qui: [Bief, number][] = [];
  let tete = 0, queue = 0;
  for (const b of biefs) b.pts.forEach((p, i) => { if (surf[p.c] === 1 && maitre[p.c] < 0) { maitre[p.c] = qui.length; file[queue++] = p.c; } qui.push([b, i]); });
  while (tete < queue) { const k = file[tete++]; for (const v of voisins(k, true)) if (surf[v] === 1 && maitre[v] < 0) { maitre[v] = maitre[k]; file[queue++] = v; } }
  const sections = new Map<number, number[]>();
  for (let k = 0; k < N; k++) if (maitre[k] >= 0) { const l = sections.get(maitre[k]); if (l) l.push(k); else sections.set(maitre[k], [k]); } else if (surf[k] === 1) surf[k] = 4;   // de l'eau sans cours d'eau : un plan d'eau

  // ---- les ruisseaux : le fil d'eau du relief, au plus près de l'axe BD TOPO, trouvé par plus court chemin
  const deja = new Int32Array(N).fill(-1), cout = new Float64Array(N), d2axe = new Float32Array(N), bas = new Float32Array(N), vient = new Int32Array(N), marque = new Int32Array(N);
  let tour = 0;
  const R = Math.max(2, Math.ceil(CHERCHE / pas));
  const tracer = (axe: number[], but: (k: number) => boolean, depart: number): number[] => {
    tour++;
    const zone: number[] = [];
    for (const c of axe) { const ci = c % n, cj = (c - ci) / n; for (let y = Math.max(0, cj - R); y <= Math.min(n - 1, cj + R); y++) for (let x = Math.max(0, ci - R); x <= Math.min(n - 1, ci + R); x++) { const k = y * n + x, d = Math.hypot(x - ci, y - cj) / R; if (d > 1) continue; if (marque[k] !== tour) { marque[k] = tour; zone.push(k); d2axe[k] = d; cout[k] = Infinity; } else if (d < d2axe[k]) d2axe[k] = d; } }
    const r = Math.max(1, R >> 1);
    for (const k of zone) { let m = Infinity; const i = k % n, j = (k - i) / n; for (let y = Math.max(0, j - r); y <= Math.min(n - 1, j + r); y++) for (let x = Math.max(0, i - r); x <= Math.min(n - 1, i + r); x++) m = Math.min(m, sol[y * n + x]); bas[k] = m; }
    // Un pas coûte 1, plus la hauteur au-dessus du point bas voisin (le chemin colle au creux), plus un peu l'écart à l'axe.
    const prix = (k: number) => 1 + 4 * Math.min(4, (sol[k] - bas[k]) / 0.25) + 0.5 * d2axe[k] * d2axe[k];
    const tas: [number, number][] = [[0, depart]];
    cout[depart] = 0; vient[depart] = -1;
    while (tas.length) {
      const [c, k] = tas[0], fin = tas.pop()!;
      if (tas.length) { let i = 0; for (;;) { let a = 2 * i + 1; if (a >= tas.length) break; if (a + 1 < tas.length && tas[a + 1][0] < tas[a][0]) a++; if (tas[a][0] >= fin[0]) break; tas[i] = tas[a]; i = a; } tas[i] = fin; }
      if (c > cout[k]) continue;
      if (but(k)) { const l: number[] = []; for (let q = k; q >= 0; q = vient[q]) l.push(q); return l.reverse(); }
      for (const v of voisins(k, false)) {
        if (marque[v] !== tour) continue;
        const d = c + prix(v);
        if (d < cout[v]) { cout[v] = d; vient[v] = k; let i = tas.length; tas.push([d, v]); while (i) { const p = (i - 1) >> 1; if (tas[p][0] <= d) break; tas[i] = tas[p]; i = p; } tas[i] = [d, v]; }
      }
    }
    return axe;
  };
  let base = 0;
  biefs.forEach((b, ib) => {
    const grand = b.pts.map((p) => surf[p.c] === 1), dernier = b.pts.length - 1;
    for (let i = 0; i <= dernier;) {
      if (grand[i]) { const s = sections.get(base + i); if (s) b.st.push({ cases: s, c: b.pts[i].c, t: b.pts[i].t, grand: true }); i++; continue; }
      let f = i;
      while (f < dernier && !grand[f + 1]) f++;
      const axe = b.pts.slice(i, f + 1).map((p) => p.c), creux = (c: number, ok: (k: number) => boolean) => { let m = c, z = Infinity; const ci = c % n, cj = (c - ci) / n; for (let y = Math.max(0, cj - R); y <= Math.min(n - 1, cj + R); y++) for (let x = Math.max(0, ci - R); x <= Math.min(n - 1, ci + R); x++) { const k = y * n + x; if (ok(k) && sol[k] + 0.02 * Math.hypot(x - ci, y - cj) * pas < z) { z = sol[k] + 0.02 * Math.hypot(x - ci, y - cj) * pas; m = k; } } return m; };
      // Le départ : la rivière d'où il part, le creux du bord s'il entre, sinon son premier point.
      const depart = i > 0 ? b.pts[i - 1].c : b.entre ? creux(axe[0], auBord) : b.bras ? plusPres(axe[0]) ?? axe[0] : axe[0];
      const fin = axe[axe.length - 1], joint = f === dernier && !b.sort ? plusPres(fin) : null, sortie = f === dernier && b.sort ? creux(fin, auBord) : -1;
      const but = f < dernier ? (k: number) => surf[k] === 1 && maitre[k] >= 0 && qui[maitre[k]][0] === b && qui[maitre[k]][1] > f : joint !== null ? (k: number) => k === joint : sortie >= 0 ? (k: number) => k === sortie : (k: number) => k === fin;
      if (f < dernier) axe.push(b.pts[f + 1].c);
      if (joint !== null) axe.push(joint);
      let e = 0;
      const chemin = tracer(i > 0 ? [b.pts[i - 1].c, ...axe] : [depart, ...axe], but, depart);
      for (const c of chemin) {
        while (e < f - i && Math.hypot((b.pts[i + e + 1].c % n) - (c % n), Math.floor(b.pts[i + e + 1].c / n) - Math.floor(c / n)) <= Math.hypot((b.pts[i + e].c % n) - (c % n), Math.floor(b.pts[i + e].c / n) - Math.floor(c / n))) e++;
        if (surf[c] !== 1) b.st.push({ cases: [c], c, t: b.pts[i + e].t, grand: false });
      }
      i = f + 1;
    }
    for (const s of b.st) for (const c of s.cases) if (deja[c] < 0) deja[c] = ib;
    base += b.pts.length;
  });
  /** La case d'un bief déjà tracé la plus proche, à moins de `CHERCHE` mètres. */
  function plusPres(c: number): number | null {
    let m: number | null = null, d = R * R + 1;
    const ci = c % n, cj = (c - ci) / n;
    for (let y = Math.max(0, cj - R); y <= Math.min(n - 1, cj + R); y++) for (let x = Math.max(0, ci - R); x <= Math.min(n - 1, ci + R); x++) { const e = (x - ci) ** 2 + (y - cj) ** 2, k = y * n + x; if (e < d && (deja[k] >= 0 || surf[k] === 1)) { d = e; m = k; } }
    return m;
  }

  // ---- la surface de l'eau : le bas de chaque section, puis un profil qui ne remonte pas
  const mouille = new Uint8Array(N), fil = new Uint8Array(N);   // cases de rivière vraiment en eau (ni banc ni berge) ; fil d'eau des ruisseaux
  for (const b of biefs) {
    if (!b.st.length) continue;
    b.brut = b.st.map((s) => (s.grand ? quantile(s.cases.map((k) => sol[k]), 0.2) : sol[s.c]));
    // Une tranche d'un pas de large voit surtout le bruit du relevé : médiane sur ± 6 m de rivière.
    const v = b.brut, m = Math.ceil(6 / pas);
    b.brut = v.map((z, i) => (b.st[i].grand ? quantile(v.slice(Math.max(0, i - m), i + m + 1).filter((_, a) => b.st[Math.max(0, i - m) + a].grand), 0.5) : z));
    b.z = descendre(b.brut);
    // Toute la section plus haute que l'eau : un tablier ou un remblai dans le relief, on creuse dessous.
    b.actif = b.brut.map((z, i) => z > b.z[i] + 0.3);
    // Sauf si c'est plus long qu'un ouvrage : l'eau passe alors sous terre sans que la BD TOPO le dise. On n'éventre pas la rue.
    for (let i = 0; i < b.st.length;) {
      let f = i;
      while (f < b.st.length && !b.st[f].grand && b.brut[f] > b.z[f] + ENFOUI) f++;
      if ((f - i) * pas > COUVERT(b.st[i].t.ordre)) { for (let a = i; a < f; a++) b.st[a].cache = true; couverts.set(b.nom, (couverts.get(b.nom) ?? 0) + (f - i) * pas); }
      i = f + 1;
    }
    b.st.forEach((s, i) => { if (s.grand) for (const k of s.cases) if (b.actif[i] || sol[k] <= b.z[i] + BERGE) mouille[k] = 1; });
  }
  // Une bosse courte dans le sens du courant, avec de l'eau devant et derrière, est une pile ou un tablier resté dans le
  // relief : l'eau passe. Une bosse longue est un banc : on la garde.
  const passe: number[] = [];
  for (const b of biefs) b.st.forEach((s, i) => {
    if (!s.grand) return;
    const a = b.st[Math.max(0, i - 4)].c, c = b.st[Math.min(b.st.length - 1, i + 4)].c, dx = (c % n) - (a % n), dy = Math.floor(c / n) - Math.floor(a / n), l = Math.hypot(dx, dy) || 1;
    for (const k of s.cases) {
      if (mouille[k]) continue;
      let long = 0, eaux = 0;
      for (const q of [1, -1]) for (let r = 1; r * pas <= PONT; r++) {
        const x = (k % n) + Math.round((q * r * dx) / l), y = Math.floor(k / n) + Math.round((q * r * dy) / l), v = y * n + x;
        if (x < 0 || y < 0 || x >= n || y >= n || surf[v] !== 1) break;
        if (mouille[v]) { eaux++; break; }
        long++;
      }
      if (eaux === 2 && long * pas <= PONT) passe.push(k);
    }
  });
  for (const k of passe) mouille[k] = 1;
  const dedans = profondeurDans((k) => mouille[k] === 1, n);

  // ---- les entrées : tout bief qui vient d'ailleurs ; deux bras dans le même lit n'en font qu'une
  interface Candidat { biefs: Bief[]; cases: Set<number>; rang: number }
  const candidats: Candidat[] = [], duLac: Bief[] = [];
  for (const b of biefs) {
    if (!b.entre || !b.st.length) continue;
    const s0 = b.st[0], cases = new Set<number>();
    if (surf[s0.c] === 4 || mer?.[s0.c]) { duLac.push(b); continue; }   // il sort d'un lac : c'est le niveau du lac qui le nourrit
    if (s0.grand) {   // tout le lit mouillé au bord, d'un seul tenant autour du premier point
      const pile = b.st.slice(0, 1 + Math.ceil(30 / pas)).flatMap((s) => s.cases).filter((k) => auBord(k) && mouille[k]);
      while (pile.length) { const k = pile.pop()!; if (cases.has(k)) continue; cases.add(k); for (const v of voisins(k, true)) if (auBord(v) && mouille[v]) pile.push(v); }
    }
    if (!cases.size) cases.add(s0.c);
    const meme = candidats.find((c) => [...cases].some((k) => c.cases.has(k)) || (b.nom && c.biefs[0].nom === b.nom && Math.hypot(((c.biefs[0].st[0].c % n) - (s0.c % n)) * pas, (Math.floor(c.biefs[0].st[0].c / n) - Math.floor(s0.c / n)) * pas) < 15));
    if (meme) { meme.biefs.push(b); for (const k of cases) meme.cases.add(k); } else candidats.push({ biefs: [b], cases, rang: b.rang });
  }
  candidats.sort((a, b) => b.rang - a.rang || b.cases.size - a.cases.size);
  const gardes = candidats.slice(0, MAX_ENTREES);

  // ---- le débit des jours ordinaires, d'après la largeur en eau, puis ajouté vers l'aval aux confluences
  for (const b of biefs) {
    b.w = lisser(b.st.map((s) => (s.grand ? s.cases.reduce((a, k) => a + mouille[k], 0) * pas : s.t.largeur || 2)), Math.ceil(30 / pas));
    const large = b.w.filter((_, i) => b.st[i].grand), t = b.st[0]?.t;
    b.debit = !t ? 0 : large.length > b.st.length * 0.3 ? debitDe(quantile(large, 0.5)) : b.st.filter((s) => s.t.permanent).length > b.st.length / 2 ? debitDe(quantile(b.w, 0.5)) : 0;
  }
  const nourris = new Set<Bief>(duLac);
  for (const c of gardes) {
    const total = Math.max(...c.biefs.map((b) => b.debit)), w = c.biefs.reduce((s, b) => s + (b.w[0] || 1), 0);
    for (const b of c.biefs) { nourris.add(b); b.debit = (total * (b.w[0] || 1)) / w; }
  }
  // Sans entrée rien ne le nourrit dans le calcul : le laisser à sec plutôt que de le voir se vider.
  for (const b of biefs) if (!nourris.has(b) && !b.bras) b.debit = 0;
  const rejoint = (b: Bief): [Bief, number] | null => {
    const c = b.st[b.st.length - 1].c, ci = c % n, cj = (c - ci) / n;
    let m: [Bief, number] | null = null, d = (R + 2) ** 2;
    for (const a of biefs) if (a !== b && a.rang >= b.rang) a.st.forEach((s, i) => { const e = ((s.c % n) - ci) ** 2 + (Math.floor(s.c / n) - cj) ** 2; if (e < d) { d = e; m = [a, i]; } });
    if (m || !b.st[b.st.length - 1].grand) return m;
    for (const v of voisins(c, true)) { const q = maitre[v] >= 0 ? qui[maitre[v]] : null; if (q && q[0] !== b) { const i = q[0].st.findIndex((s) => s.cases.includes(v)); if (i >= 0) return [q[0], i]; } }
    return m;
  };
  const jonction = new Map<Bief, [Bief, number]>();
  for (const b of biefs) { b.q = b.st.map(() => b.debit); if (b.st.length && !b.sort) { const j = rejoint(b); if (j) jonction.set(b, j); } }
  for (const b of [...biefs].reverse()) { const j = jonction.get(b); if (j && !b.bras && b.st.length) for (let i = j[1], q = b.q[b.q.length - 1]; i < j[0].q.length; i++) j[0].q[i] += q; }

  // ---- la profondeur et le fond
  const profils: Profil[] = [];
  for (const b of biefs) {
    const m = b.st.length;
    if (!m) continue;
    // La pente de la SURFACE est la pente d'énergie d'un écoulement lent : Manning avec elle donne la profondeur, dans
    // un courant comme dans la retenue d'un seuil. Au-delà de 3 % sur une rivière c'est une chute : elle ne compte pas.
    const doux = lisser(b.z, Math.ceil(10 / pas)), chute = b.st.map((_, i) => (i ? Math.min(doux[i - 1] - doux[i], (b.st[i].grand ? 0.03 : 0.5) * pas) : 0)), cumul = [0];
    for (const d of chute) cumul.push(cumul[cumul.length - 1] + Math.max(0, d));
    const brut = b.st.map((s, i) => {
      const q = b.q[i];
      if (q <= 0) return 0;
      const K = Math.ceil(Math.max(50, 3 * b.w[i]) / pas), a = Math.max(0, i - K), c = Math.min(m - 1, i + K), pente = Math.max(1e-4, (cumul[c + 1] - cumul[a + 1]) / Math.max(1, (c - a) * pas));
      // Section en parabole : elle passe 0,575 fois ce que passerait un rectangle de même largeur et de même creux.
      const large = s.grand ? 0.575 * Math.max(pas, b.w[i]) : Math.max(pas, b.w[i]), h = (((s.grand ? MANNING : RUISSEAU) * q) / (large * Math.sqrt(pente))) ** 0.6;
      // Un bief presque plat donnerait des abîmes : pas plus de trois fois la profondeur moyenne attendue pour ce débit.
      return borner(h, 0.05, Math.max(0.3, 3 * profondeurDe(q)));
    });
    b.h = lisser(brut, Math.ceil(15 / pas));
    // Un affluent est tenu par le niveau de la rivière où il se jette.
    const j = jonction.get(b), niveau = j && j[0].h[j[1]] > 0 ? j[0].z[j[1]] : -Infinity;
    b.st.forEach((s, i) => {
      const z = b.z[i], h = b.h[i];
      if (s.cache) return;
      if (s.grand) {
        let demiL = 0;
        for (const k of s.cases) if (mouille[k]) demiL = Math.max(demiL, dedans[k]);
        for (const k of s.cases) {
          lit[k] = 1;
          if (!mouille[k]) continue;
          const u = 1 - borner((dedans[k] - 0.5) / Math.max(0.5, demiL - 0.5), 0, 1), p = h * Math.max(0.2, 1 - u * u);
          fond[k] = Math.min(fond[k], z - p);
          if (h > 0) { eau0[k] = Math.max(0, z - fond[k]); eau[k] = 2; }
        }
      } else {
        // Un ruisseau plus large que la case : on l'élargit, sans mordre dans la berge.
        const r = s.t.largeur / 2 / pas, ci = s.c % n, cj = (s.c - ci) / n, D = Math.floor(r);
        for (let y = -D; y <= D; y++) for (let x = -D; x <= D; x++) {
          if ((x || y) && (x * x + y * y > r * r || ci + x < 0 || ci + x >= n || cj + y < 0 || cj + y >= n)) continue;
          const k = (cj + y) * n + ci + x;
          if (surf[k] === 1 || ((x || y) && !b.actif[i] && sol[k] > z + BERGE)) continue;
          fond[k] = Math.min(fond[k], z - h); lit[k] = fil[k] = 1;
          const e = Math.max(z, niveau - z < 1 ? niveau : z) - fond[k];
          if (h > 0 && e > 0.005) { eau0[k] = Math.max(eau0[k], e); eau[k] = Math.max(eau[k], 1); }
        }
      }
    });
    profils.push({ nom: b.nom, entre: nourris.has(b), debit: b.debit, cases: Int32Array.from(b.st, (s) => s.c), brut: Float32Array.from(b.brut), surface: Float32Array.from(b.z), fond: Float32Array.from(b.st, (s) => Math.min(...s.cases.map((k) => fond[k]))), largeur: Float32Array.from(b.w) });
  }
  for (let k = 0; k < N; k++) if (surf[k] === 2) lit[k] = 1;

  // ---- canaux et plans d'eau : des bassins de niveau, séparés là où le niveau change (écluse, digue)
  let niveauAval: number | null = null;
  const vu = new Uint8Array(N);
  let canal = false;
  for (let k0 = 0; k0 < N; k0++) {
    if (surf[k0] < 3 || vu[k0]) continue;
    const sorte = surf[k0], groupe = [k0];
    vu[k0] = 1;
    for (let a = 0; a < groupe.length; a++) for (const v of voisins(groupe[a], false)) if (!vu[v] && surf[v] === sorte && Math.abs(sol[v] - sol[groupe[a]]) < 0.2) { vu[v] = 1; groupe.push(v); }
    for (const k of groupe) lit[k] = 1;
    if (sorte === 5 || groupe.length * pas * pas < 60) continue;
    const niveau = quantile(groupe.map((k) => sol[k]), 0.5), dans = new Set(sorte === 3 ? groupe.filter((k) => !fil[k]) : groupe), bord = groupe.filter(auBord).length * pas;
    // Un grand plan d'eau qui sort de la zone tient le niveau au bord ; un petit est fermé par sa rive.
    const ouvert = sorte === 4 && bord > 0.1 * n * pas;
    if (ouvert && (niveauAval === null || niveau < niveauAval)) niveauAval = niveau;
    canal ||= sorte === 3;
    // Creux ESTIMÉ : 1,8 m pour un canal (mouillage courant d'un canal Freycinet ou du Midi), sinon une loi en aire^¼ (1,5 m pour 1 000 m², 8 m pour 1 km²).
    const creux = sorte === 3 ? 1.8 : 0.27 * Math.max(aires[k0], groupe.length * pas * pas) ** 0.25;
    const rive = new Set(groupe.filter((k) => !dans.has(k) || (auBord(k) && !ouvert) || voisins(k, false).some((v) => !dans.has(v))));
    const loin = plusPresDe(groupe, rive);
    for (const k of dans) {
      if (rive.has(k)) { if (!fil[k]) { fond[k] = Math.max(fond[k], niveau + 0.05); eau0[k] = 0; } continue; }   // la berge ferme le bassin, sauf là où un ruisseau y entre ou en sort
      const p = Math.min(creux, 0.4 + (loin.get(k)! * pas) / 3);   // rives à 1 pour 3 (estimé)
      fond[k] = Math.min(fond[k], niveau - p); eau0[k] = Math.max(0, niveau - fond[k]); eau[k] = 2;
    }
  }
  /** Distance en cases à la rive, de proche en proche. */
  function plusPresDe(groupe: number[], rive: Set<number>): Map<number, number> {
    const d = new Map<number, number>(), f = [...rive], g0 = new Set(groupe);
    for (const k of f) d.set(k, 0);
    for (let a = 0; a < f.length; a++) for (const v of voisins(f[a], false)) if (g0.has(v) && !d.has(v)) { d.set(v, d.get(f[a])! + 1); f.push(v); }
    for (const k of groupe) if (!d.has(k)) d.set(k, 9);
    return d;
  }

  // ---- la mer, puis l'estuaire : un niveau tenu au bord
  if (mer) {
    niveauAval = 0;   // le zéro IGN69 est le niveau moyen de la mer à Marseille
    const cote = plusProche(n, n, (k) => !mer[k]);
    for (let k = 0; k < N; k++) if (mer[k]) { const s = cote[k], d = s < 0 ? 99 : Math.hypot((k % n) - (s % n), Math.floor(k / n) - Math.floor(s / n)) * pas; fond[k] = -Math.min(8, 0.5 + d / 20); eau0[k] = -fond[k]; eau[k] = 2; lit[k] = 1; }
    reserves.push('La marée et les vagues ne sont pas simulées : la mer reste à son niveau moyen, avec un fond estimé.');
  } else {
    const p = biefs.find((b) => b.sort && b.st.length && b.st[b.st.length - 1].grand);
    if (p && p.z[p.z.length - 1] < 2) { const z = p.z[p.z.length - 1]; niveauAval = niveauAval === null ? z : Math.min(niveauAval, z); reserves.push(`${p.nom || 'La rivière'} subit ici la marée : son niveau aval est tenu à celui du relevé (${z.toFixed(1).replace('.', ',')} m), sans marée ni surcote.`); }
  }

  // ---- les entrées, telles que le calcul les attend
  const entrees = gardes.map((c, id): Entree => {
    const b = c.biefs[0], s0 = b.pts[0], loin = b.pts[Math.min(b.pts.length - 1, Math.ceil(Math.max(20, 2 * b.w[0]) / pas))];
    let dx = loin.x - s0.x, dy = loin.y - s0.y;
    const cx = g.x0 + (n * pas) / 2 - s0.x, cy = g.y0 + (n * pas) / 2 - s0.y, l = Math.hypot(dx, dy);
    if (l < pas) { dx = cx; dy = cy; }
    const m = Math.hypot(dx, dy) || 1, cases = new Set(c.cases);
    if (!b.st[0].grand) for (const v of voisins(b.st[0].c, false)) if (auBord(v) && lit[v] && fond[v] <= fond[b.st[0].c] + 0.1) cases.add(v);
    return { id, nom: b.nom || 'Ruisseau sans nom', cases: Uint32Array.from(cases).sort(), direction: [dx / m, dy / m], point: [s0.x, s0.y], debitBase: c.biefs.reduce((s, x) => s + x.debit, 0) };
  });

  if (biefs.some((b) => b.h.some((h) => h > 0))) reserves.push('Personne n’a mesuré le fond des rivières pour une carte publique : leur profondeur est estimée d’après leur largeur et leur pente.');
  for (const [nom, l] of couverts) reserves.push(`${nom ? `${nom} passe` : 'Des ruisseaux sans nom passent'} sous terre sur ${Math.round(l / 10) * 10} m : ce parcours n’est pas simulé, l’eau s’arrête à son entrée.`);
  if (passe.length || biefs.some((b) => b.actif.some((v) => v)) || troncons.some((t) => t.sousSol && !t.canal && t.pts.some((p) => caseDe(...p) >= 0))) reserves.push('Les ponts et les buses courtes sont ouverts en grand : ici ils ne se bouchent pas et ne freinent pas l’eau.');
  if (canal) reserves.push('Les canaux restent à leur niveau : leurs écluses et leurs vannes ne sont pas simulées.');
  const reste = candidats.length - MAX_ENTREES;
  if (reste > 0) reserves.push(`${reste > 1 ? `${reste} petits cours d’eau de plus entrent` : 'Un petit cours d’eau de plus entre'} dans la zone : seule la pluie tombée ici ${reste > 1 ? 'les' : 'l’'}${reste > 1 ? ' ' : ''}alimente.`);
  if (retournes) reserves.push('Le sens d’un cours d’eau n’est pas connu de la BD TOPO : il est déduit du relief.');
  return { fond, lit, eau0, eau, entrees, niveauAval, reserves, profils };
}
