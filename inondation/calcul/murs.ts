// Des murs posés sur une grille retiennent de l'eau qui, en vrai, s'en va. Une façade en biais devient un escalier dont
// chaque marche, en pente, fait une cuvette ; une cour fermée perd son porche et sa grille d'égout. Sans correction, l'eau
// des toits y stagne et les trois quarts des bâtiments « touchés » par un orage le sont par ces flaques-là.

import type { Lieu } from '../types';

/** Une cuvette de moins de tant (m) n'en est pas une. */
const NEGLIGEABLE = 0.02;
/** Ce que l'on accepte de relever dans un recoin (m), sans dépasser le dénivelé que la case ignore déjà. */
const RELEVE_MAX = 0.6;
/** Le bâti le plus épais qu'un porche ou une conduite traverse (m). */
const TRAVERSEE_MAX = 40;

/**
 * Le niveau où l'eau déborde de chaque case (Barnes et al. 2014), les bords et les rivières servant de sorties ; Infinity
 * si elle ne peut pas sortir. `vers` : la case suivante sur le chemin de la sortie. Rangé par centimètres : une file par
 * niveau au lieu d'un tas, dix fois plus vite.
 */
export function deborder(n: number, fond: Float32Array, lit: Uint8Array, bati: Uint8Array | null, vers?: Int32Array): Float32Array {
  const N = n * n, s = new Float32Array(N).fill(Infinity); let bas = Infinity, haut = -Infinity;
  for (let k = 0; k < N; k++) { const z = fond[k]; if (z < bas) bas = z; if (z > haut) haut = z; }
  const nb = Math.ceil((haut - bas) * 100) + 2, tetes = new Int32Array(nb).fill(-1), suite = new Int32Array(N);
  const mettre = (k: number, z: number, de: number) => { s[k] = z; if (vers) vers[k] = de; const r = Math.floor((z - bas) * 100); suite[k] = tetes[r]; tetes[r] = k; };
  for (let k = 0; k < N; k++) { const i = k % n; if (!bati?.[k] && (lit[k] || i === 0 || i === n - 1 || k < n || k >= N - n)) mettre(k, fond[k], -1); }
  for (let r = 0; r < nb; r++) while (tetes[r] >= 0) {
    const k = tetes[r], i = k % n; tetes[r] = suite[k];
    for (let q = 0; q < 4; q++) {
      const v = q === 0 ? (i ? k - 1 : -1) : q === 1 ? (i < n - 1 ? k + 1 : -1) : q === 2 ? k - n : k + n;
      if (v >= 0 && v < N && s[v] === Infinity && !bati?.[v]) mettre(v, Math.max(s[k], fond[v]), k);
    }
  }
  return s;
}

export interface Degage {
  fond: Float32Array;
  /** Les murs du calcul : ceux du lieu, moins les passages. */
  murs: Uint8Array;
  recoins: number; passages: number;
}

/**
 * Rend un fond et des murs où l'eau n'est plus retenue par la seule grille. Les creux du terrain ne changent pas.
 *   - petit recoin : son fond est relevé jusqu'au niveau où il déborde, l'eau longe le mur ;
 *   - cour fermée ou grand recoin : un passage d'une case s'ouvre sous le bâtiment, là où l'eau sortirait s'il n'existait pas.
 */
export function degager(lieu: Lieu): Degage {
  const { n, pas } = lieu.grille, N = n * n, { lit, bati } = lieu, fond = Float32Array.from(lieu.fond), murs = Uint8Array.from(bati), vers = new Int32Array(N);
  const libre = deborder(n, fond, lit, null, vers); let recoins = 0, passages = 0;
  if (!bati.includes(1)) return { fond, murs, recoins, passages };
  const relief = (k: number) => { let m = 0; const i = k % n, j = (k - i) / n; for (let b = Math.max(0, j - 1); b <= Math.min(n - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(n - 1, i + 1); a++) m = Math.max(m, Math.abs(lieu.fond[b * n + a] - lieu.fond[k])); return m; };
  // Un passage peut donner sur un autre recoin : deux tours en viennent à bout.
  for (let tour = 0; tour < 3; tour++) {
    const s = deborder(n, fond, lit, murs), vu = new Uint8Array(N), pile: number[] = []; let ouverts = 0;
    const retenu = (k: number) => !murs[k] && !lit[k] && s[k] - Math.max(fond[k], libre[k]) > NEGLIGEABLE;
    for (let k0 = 0; k0 < N; k0++) {
      if (vu[k0] || !retenu(k0)) continue;
      pile.length = 0; pile.push(k0); vu[k0] = 1; let petit = true, creux = k0;
      for (let q = 0; q < pile.length; q++) {
        const k = pile[q], i = k % n; if (fond[k] < fond[creux]) creux = k;
        if (petit && s[k] - lieu.fond[k] > Math.min(RELEVE_MAX, relief(k))) petit = false;
        for (const v of [i ? k - 1 : -1, i < n - 1 ? k + 1 : -1, k - n, k + n]) if (v >= 0 && v < N && !vu[v] && retenu(v)) { vu[v] = 1; pile.push(v); }
      }
      if (petit) { for (const k of pile) fond[k] = s[k]; recoins++; continue; }
      const perces: number[] = []; let k = creux, dehors = false; const dedans = new Set(pile);
      while (vers[k] >= 0) { k = vers[k]; if (murs[k]) perces.push(k); else if (!dedans.has(k) && perces.length) { dehors = true; break; } }
      if (dehors && perces.length * pas <= TRAVERSEE_MAX) { for (const c of perces) murs[c] = 0; passages++; ouverts++; }
    }
    if (!ouverts) break;
  }
  return { fond, murs, recoins, passages };
}
