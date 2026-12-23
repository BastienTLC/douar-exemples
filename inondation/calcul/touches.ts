// Un bâtiment est-il touché par une inondation, ou seulement mouillé au pied d'un mur ?

import type { Lieu } from '../types';

const SEUIL = 0.1;
/** Une étendue d'eau d'un seul tenant plus petite (m²), sans lien avec une rivière, est une flaque. */
const ETENDUE_MIN = 400;
/** La longueur de façade mouillée qui suffit (m), même si c'est moins d'un tiers du pourtour d'un grand bâtiment. */
const FACADE = 20;

/** `h` : hauteur d'eau par case (m). La réponse est la hauteur atteinte ou dépassée sur toute la part exigée du pourtour. */
export function toucher(l: Lieu, h: Float32Array): Uint8Array {
  const { n, pas } = l.grille, N = n * n, out = new Uint8Array(l.batiments.length), vu = new Uint8Array(N), assez = ETENDUE_MIN / (pas * pas), pile = new Int32Array(N);
  // 1 : flaque ; 2 : étendue. Suivie seulement depuis les bâtiments, et en huit voisins : un mur en biais ne coupe pas la nappe.
  const etendue = (k0: number) => {
    let m = 1, eau = false; pile[0] = k0; vu[k0] = 1;
    for (let q = 0; q < m; q++) {
      const k = pile[q], i = k % n; if (l.lit[k]) { eau = true; continue; }
      for (let b = -n; b <= n; b += n) for (let a = i ? -1 : 0; a <= (i < n - 1 ? 1 : 0); a++) { const v = k + a + b; if (v >= 0 && v < N && !vu[v] && h[v] > SEUIL && !l.bati[v]) { vu[v] = 1; pile[m++] = v; } }
    }
    if (eau || m >= assez) for (let q = 0; q < m; q++) vu[pile[q]] = 2;
  };
  l.batiments.forEach((b, x) => {
    const P = b.pourtour, vues: number[] = []; let libres = 0;
    for (const k of P) { if (l.lit[k]) continue; libres++; if (h[k] > SEUIL) { if (!vu[k]) etendue(k); if (vu[k] === 2) vues.push(h[k]); } }
    const faut = Math.max(Math.min(2, libres), Math.min(Math.ceil(libres / 3), Math.ceil(FACADE / pas)));
    if (!faut || vues.length < faut) return;
    const v = vues.sort((a, c) => c - a)[faut - 1]; out[x] = v > 1 ? 3 : v > 0.5 ? 2 : 1;
  });
  return out;
}
