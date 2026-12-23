// Du relief aux bassins versants : où va chaque goutte, et combien de temps elle met. Du code pur, sans réseau ni DOM.
//   1. le réseau de la BD TOPO est creusé dans la grille (« stream burning ») : une rivière de 20 m ne se voit
//      pas dans des cases de 50 m, et ses gorges encore moins ;
//   2. les cuvettes sont comblées par inondation depuis le bord (priority-flood : Barnes, Lehman et Mulla, 2014,
//      Computers & Geosciences 62, algorithme 2), qui donne du même coup un ordre de l'aval vers l'amont ;
//   3. chaque case coule vers sa voisine la plus basse (D8 : O'Callaghan et Mark, 1984) ;
//   4. la première fois qu'un chemin entre dans la zone fine, il désigne l'entrée qui reçoit cette eau.

import type { Entree, Grille, V2 } from '../types';

export interface Trait { ordre: number; nom: string; points: number[][] }
/** Altitudes en NaN : la mer, où l'eau s'arrête. */
export interface Terrain { grille: Grille; z: Float32Array }
export interface Drainage {
  /** Case suivante vers l'aval, -1 : sort du cadre ou se jette en mer. */
  vers: Int32Array;
  /** Les cases de l'aval vers l'amont. */
  ordre: Int32Array;
  /** Altitude comblée, lits au niveau de l'eau (m). */
  z: Float32Array;
  /** Surface drainée, la case comprise (km²). */
  cumul: Float32Array;
}

/** Profondeur dont on creuse le réseau (m) : plus que l'erreur du relief moyenné, sans autre effet que le tracé. */
const CREUX = 60;
const DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1];

/** Le niveau de l'eau sur les cases que le réseau traverse, NaN ailleurs. */
export function tracer({ grille: g, z: sol }: Terrain, traits: Trait[]): Float32Array {
  const lit = new Float32Array(g.n * g.n).fill(NaN);
  const poser = (x: number, y: number, z: number) => {
    const i = Math.floor((x - g.x0) / g.pas), j = Math.floor((y - g.y0) / g.pas);
    if (i < 0 || j < 0 || i >= g.n || j >= g.n) return;
    const c = j * g.n + i;
    // Altitude inconnue (-1000 : buse, conduite d'un barrage) : celle du sol. Laisser un trou ferait un barrage.
    if (z < -100) z = sol[c];
    if (!(lit[c] <= z)) lit[c] = z;
  };
  for (const { points: p } of traits) for (let k = 1; k < p.length; k++) {
    const [ax, ay, az = -1000] = p[k - 1], [bx, by, bz = -1000] = p[k], za = az > -100 ? az : bz, zb = bz > -100 ? bz : za;
    const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (g.pas / 3)));
    for (let s = 0; s <= m; s++) poser(ax + ((bx - ax) * s) / m, ay + ((by - ay) * s) / m, za + ((zb - za) * s) / m);
  }
  return lit;
}

export function drainer({ grille: g, z: sol }: Terrain, lit: Float32Array): Drainage {
  const { n, pas } = g, N = n * n, f = new Float32Array(N), vers = new Int32Array(N).fill(-1), ordre = new Int32Array(N), vu = new Uint8Array(N);
  for (let c = 0; c < N; c++) f[c] = lit[c] === lit[c] && sol[c] === sol[c] ? Math.min(lit[c], sol[c] + 20) - CREUX : sol[c];

  // Un tas binaire dans des tableaux typés : un million de cases en moins d'une demi-seconde.
  const cle = new Float32Array(N + 1), tas = new Int32Array(N + 1), attente = new Int32Array(N);
  let taille = 0, tete = 0, queue = 0, rang = 0;
  const pousser = (c: number, k: number) => {
    let i = taille++;
    while (i > 0) { const p = (i - 1) >> 1; if (cle[p] <= k) break; cle[i] = cle[p]; tas[i] = tas[p]; i = p; }
    cle[i] = k; tas[i] = c;
  };
  const tirer = () => {
    const haut = tas[0], k = cle[--taille], c = tas[taille];
    let i = 0;
    for (;;) {
      let e = 2 * i + 1;
      if (e >= taille) break;
      if (e + 1 < taille && cle[e + 1] < cle[e]) e++;
      if (cle[e] >= k) break;
      cle[i] = cle[e]; tas[i] = tas[e]; i = e;
    }
    cle[i] = k; tas[i] = c;
    return haut;
  };

  for (let c = 0; c < N; c++) {
    const i = c % n, j = (c / n) | 0;
    if (f[c] !== f[c]) { vu[c] = 1; continue; }
    let bord = i === 0 || j === 0 || i === n - 1 || j === n - 1;
    for (let d = 0; d < 8 && !bord; d++) bord = Number.isNaN(f[c + DY[d] * n + DX[d]]);
    if (bord) { vu[c] = 1; pousser(c, f[c]); }
  }
  while (tete < queue || taille > 0) {
    const c = tete < queue ? attente[tete++] : tirer(), i = c % n, j = (c / n) | 0, zc = f[c];
    ordre[rang++] = c;
    let pente = 0;
    for (let d = 0; d < 8; d++) {
      const u = i + DX[d], v = j + DY[d];
      if (u < 0 || v < 0 || u >= n || v >= n) continue;
      const q = v * n + u;
      if (!vu[q]) {
        vu[q] = 1; vers[q] = c;   // à défaut de mieux (fond d'une cuvette) : par où l'eau est venue
        if (f[q] <= zc) { f[q] = zc; attente[queue++] = q; } else pousser(q, f[q]);
      } else if (vers[c] >= 0) {
        const s = (zc - f[q]) / (d & 1 ? Math.SQRT2 : 1);
        if (s > pente) { pente = s; vers[c] = q; }
      }
    }
  }

  const cumul = new Float32Array(N), a = (pas * pas) / 1e6;
  for (let k = rang - 1; k >= 0; k--) { const c = ordre[k]; cumul[c] += a; if (vers[c] >= 0) cumul[vers[c]] += cumul[c]; }
  for (let c = 0; c < N; c++) if (lit[c] === lit[c]) f[c] += CREUX;
  return { vers, ordre: ordre.subarray(0, rang), z: f, cumul };
}

// ---------------------------------------------------------------- à quelle entrée va l'eau

export const nomSimple = (s: string | null | undefined) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f’']/g, ' ').toLowerCase()
  .replace(/\b(l|la|le|les|d|de|du|des|ruisseau|riviere|torrent|fleuve|ravin|vallat|sans|nom)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

export interface Partage {
  versant: Uint8Array;
  /** Par entrée : touche le bord du cadre, et de quels côtés (ouest, est, sud, nord). */
  touche: [boolean, boolean, boolean, boolean][];
  /** Surface qui entre dans la zone loin de toute entrée (km²), et la plus grosse arrivée ignorée. */
  perdu: number; perduMax: number;
}

const dansZone = (g: Grille, zone: Grille) => {
  const m = new Uint8Array(g.n * g.n), cote = zone.n * zone.pas;
  for (let j = 0, c = 0; j < g.n; j++) for (let i = 0; i < g.n; i++, c++) {
    const x = g.x0 + (i + 0.5) * g.pas - zone.x0, y = g.y0 + (j + 0.5) * g.pas - zone.y0;
    m[c] = +(x > 0 && y > 0 && x < cote && y < cote);
  }
  return m;
};

export function partager(g: Grille, zone: Grille, d: Drainage, entrees: Entree[], ordres: number[], traits: Trait[]): Partage {
  const { n, pas } = g, N = n * n, dedans = dansZone(g, zone), versant = new Uint8Array(N), choix = new Map<number, number>(), force = new Map<number, number>();
  const centre = (c: number): V2 => [g.x0 + ((c % n) + 0.5) * pas, g.y0 + (((c / n) | 0) + 0.5) * pas];

  // Les passages du bord, du plus gros au plus petit. Le tracé grossier dévie d'une case ou deux du vrai lit : on
  // rapproche par la distance ; le nom et l'ordre de la rivière départagent les entrées voisines (un bras, un canal).
  const passages: number[] = [];
  for (let c = 0; c < N; c++) if (!dedans[c] && d.vers[c] >= 0 && dedans[d.vers[c]]) passages.push(c);
  passages.sort((a, b) => d.cumul[b] - d.cumul[a]);
  const noms = entrees.map((e) => nomSimple(e.nom)), fort = Math.max(0, ...ordres), plein = Math.max(1e-6, ...entrees.map((e) => e.debitBase));
  // Écart d'importance avec la plus grande entrée : son ordre, et son débit ordinaire s'il est connu.
  const moindre = entrees.map((e, i) => 0.7 * (fort - ordres[i]) + Math.min(2, 0.5 * Math.log2(plein / Math.max(1e-6, e.debitBase))));
  const autour = (p: V2) => new Set(traits.filter((t) => t.nom && t.points.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1.5 * pas + 25)).map((t) => nomSimple(t.nom)));
  const pris = new Set<number>(), loin = Math.max(4 * pas, 250), diffus = Math.max(8 * pas, 600);
  let perdu = 0, perduMax = 0;
  for (const c of passages) {
    const p = centre(c), gros = d.cumul[c] > Math.max(0.5, 60 * pas * pas / 1e6), voisins = gros ? autour(p) : null;
    let k = -1, cout = Infinity;
    entrees.forEach((e, i) => {
      const dist = Math.hypot(e.point[0] - p[0], e.point[1] - p[1]);
      const v = dist * (voisins?.has(noms[i]) ? 0.4 : 1) + (gros ? (pris.has(i) ? 2 * pas : 0) + pas * moindre[i] : 0);
      if (dist < (gros ? loin : diffus) && v < cout) { cout = v; k = i; }
    });
    if (k < 0) { perdu += d.cumul[c]; perduMax = Math.max(perduMax, d.cumul[c]); continue; }
    choix.set(c, k); if (gros) pris.add(k);
  }

  const etiqueter = () => {
    for (let r = 0; r < d.ordre.length; r++) {
      const c = d.ordre[r], v = d.vers[c];
      versant[c] = dedans[c] ? 0 : force.has(c) ? force.get(c)! + 1 : v < 0 ? 0 : dedans[v] ? (choix.get(c) ?? -1) + 1 : versant[v];
    }
  };
  etiqueter();
  // Une entrée sans arrivée : la grille passe à côté du bord. On prend le plus gros lit libre tout près d'elle.
  const surfaces = new Float64Array(entrees.length + 1);
  for (let c = 0; c < N; c++) surfaces[versant[c]] += (pas * pas) / 1e6;
  entrees.forEach((e, k) => {
    if (pris.has(k)) return;
    let c0 = -1, a = Math.max(surfaces[k + 1], 3 * pas * pas / 1e6);
    const i0 = Math.floor((e.point[0] - g.x0) / pas), j0 = Math.floor((e.point[1] - g.y0) / pas), R = 3;
    for (let j = j0 - R; j <= j0 + R; j++) for (let i = i0 - R; i <= i0 + R; i++) {
      if (i < 1 || j < 1 || i >= n - 1 || j >= n - 1) continue;
      const c = j * n + i, v = d.vers[c];
      // Seulement un lit que personne ne réclame, et qui vient vers la zone (sinon c'est la rivière en aval).
      if (dedans[c] || versant[c] || v < 0 || d.cumul[c] <= a || amontDeZone(c, d, dedans)) continue;
      const [x, y] = centre(v), [x1, y1] = centre(c);
      if ((x - x1) * e.direction[0] + (y - y1) * e.direction[1] > 0) { a = d.cumul[c]; c0 = c; }
    }
    if (c0 >= 0) force.set(c0, k);
  });
  if (force.size) etiqueter();

  const touche = entrees.map((): [boolean, boolean, boolean, boolean] => [false, false, false, false]);
  for (let k = 1; k < n - 1; k++) for (const [c, cote] of [[k * n + 1, 0], [k * n + n - 2, 1], [n + k, 2], [(n - 2) * n + k, 3]]) if (versant[c]) touche[versant[c] - 1][cote] = true;
  return { versant, touche, perdu, perduMax };
}

/** Cette case reçoit-elle de l'eau déjà passée par la zone ? Remonter coûterait cher : on suit les lits de la zone vers l'aval. */
let suivis: { d: Drainage; cases: Set<number> } | null = null;
function amontDeZone(c: number, d: Drainage, dedans: Uint8Array): boolean {
  if (suivis?.d !== d) {
    const cases = new Set<number>();
    for (let q = 0; q < dedans.length; q++) if (dedans[q]) for (let v = d.vers[q], k = 0; v >= 0 && !dedans[v] && !cases.has(v) && k < 5000; v = d.vers[v], k++) cases.add(v);
    suivis = { d, cases };
  }
  return suivis.cases.has(c);
}

// ---------------------------------------------------------------- le temps de trajet

/**
 * Débit de la crue de référence pour laquelle les temps de trajet sont calculés (m³/s, surface en km²). L'exposant
 * 0,8 est celui de la méthode Crupedix (CTGREF, 1980 : Q10 = R · S^0,8 · (P10 / 80)²) ; 2, pour une crue forte,
 * deux fois la décennale d'une région ordinaire. `crue.ts` corrige les temps quand la crue simulée est autre.
 */
export const debitReference = (s: number) => 2 * s ** 0.8;

/**
 * Vitesse de l'eau (m/s) en crue de référence, versant ou rivière selon la surface drainée.
 * Largeur du lit : W = 3,5 √Q (rivières à graviers, Hey et Thorne, 1986, coefficients 2,7 à 4,3).
 * Frottement : Manning, avec le n des cours d'eau pentus, n = 0,32 S^0,38 h^-0,16 (Jarrett, 1984, J. Hydraulic
 * Eng. 110), et jamais moins de 0,035 (rivière naturelle propre, Chow, 1959). Lit large : rayon hydraulique = h.
 */
export function vitesse(surface: number, pente: number): number {
  const Q = debitReference(surface), q = Q / (3.5 * Math.sqrt(Q)), s = Math.min(0.6, Math.max(2e-4, pente));
  const jarrett = ((0.32 * q) / s ** 0.12) ** (1 / 1.8267), doux = ((q * 0.035) / Math.sqrt(s)) ** 0.6;
  return q / Math.max(jarrett, doux);
}

/** Heures jusqu'à la zone fine, NaN hors du bassin. La pente est lue sur un tronçon : d'une case à l'autre, elle n'est que bruit. */
export function trajets(g: Grille, d: Drainage, versant: Uint8Array): Float32Array {
  const { n, pas } = g, t = new Float32Array(n * n).fill(NaN);
  const pasDe = (a: number, b: number) => { const k = Math.abs(a - b); return k === 1 || k === n ? pas : pas * Math.SQRT2; };
  for (let r = 0; r < d.ordre.length; r++) {
    const c = d.ordre[r];
    if (!versant[c]) continue;
    const v = d.vers[c], but = Math.min(3000, 400 * Math.sqrt(d.cumul[c]));
    let L = 0, q = c;
    do { const s = d.vers[q]; if (s < 0) break; L += pasDe(q, s); q = s; } while (L < but);
    t[c] = (versant[v] === versant[c] ? t[v] : 0) + pasDe(c, v) / vitesse(d.cumul[c], L ? (d.z[c] - d.z[q]) / L : 0) / 3600;
  }
  return t;
}
