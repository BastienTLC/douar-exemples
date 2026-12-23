// Les outils de grille : remplir un polygone, combler les trous, mesurer une distance.

import type { V2 } from '../types';

export interface Cadre { x0: number; y0: number; n: number; pas: number }

/** Appelle `faire(indice)` pour chaque case dont le centre est dans le polygone (anneaux : le tour, puis les trous). */
export function remplir(anneaux: V2[][], g: Cadre, faire: (k: number) => void) {
  const { n, pas } = g;
  let bas = Infinity, haut = -Infinity;
  for (const a of anneaux) for (const p of a) { if (p[1] < bas) bas = p[1]; if (p[1] > haut) haut = p[1]; }
  const j1 = Math.min(n - 1, Math.floor((haut - g.y0) / pas - 0.5)), xs: number[] = [];
  for (let j = Math.max(0, Math.ceil((bas - g.y0) / pas - 0.5)); j <= j1; j++) {
    const y = g.y0 + (j + 0.5) * pas;
    xs.length = 0;
    for (const a of anneaux) for (let i = 0, q = a.length - 1; i < a.length; q = i++) {
      const [ax, ay] = a[q], [bx, by] = a[i];
      if (ay > y !== by > y) xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
    }
    xs.sort((a, b) => a - b);
    for (let s = 0; s + 1 < xs.length; s += 2) {
      const i1 = Math.min(n - 1, Math.floor((xs[s + 1] - g.x0) / pas - 0.5));
      for (let i = Math.max(0, Math.ceil((xs[s] - g.x0) / pas - 0.5)); i <= i1; i++) faire(j * n + i);
    }
  }
}

/** Pour chaque case, la case source la plus proche (propagation de proche en proche, distance presque euclidienne). -1 sans source. */
export function plusProche(l: number, h: number, source: (k: number) => boolean): Int32Array {
  const de = new Int32Array(l * h).fill(-1);
  for (let k = 0; k < de.length; k++) if (source(k)) de[k] = k;
  const d2 = (k: number, s: number) => { const dx = (k % l) - (s % l), dy = Math.floor(k / l) - Math.floor(s / l); return dx * dx + dy * dy; };
  const voir = (k: number, v: number) => { const s = de[v]; if (s >= 0 && (de[k] < 0 || d2(k, s) < d2(k, de[k]))) de[k] = s; };
  // Deux allers-retours sur les huit voisins (Danielsson).
  for (let tour = 0; tour < 2; tour++) {
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < l; i++) { const k = j * l + i; if (i) voir(k, k - 1); if (j) { voir(k, k - l); if (i) voir(k, k - l - 1); if (i < l - 1) voir(k, k - l + 1); } }
      for (let i = l - 2; i >= 0; i--) voir(j * l + i, j * l + i + 1);
    }
    for (let j = h - 1; j >= 0; j--) {
      for (let i = l - 1; i >= 0; i--) { const k = j * l + i; if (i < l - 1) voir(k, k + 1); if (j < h - 1) { voir(k, k + l); if (i) voir(k, k + l - 1); if (i < l - 1) voir(k, k + l + 1); } }
      for (let i = 1; i < l; i++) voir(j * l + i, j * l + i - 1);
    }
  }
  return de;
}

/** Distance (en cases) de chaque case du masque à la première case hors du masque ; le bord de la grille n'en est pas un. */
export function profondeurDans(masque: (k: number) => boolean, n: number): Float32Array {
  const de = plusProche(n, n, (k) => !masque(k)), out = new Float32Array(n * n);
  for (let k = 0; k < out.length; k++) { const s = de[k]; out[k] = s < 0 ? n : Math.hypot((k % n) - (s % n), Math.floor(k / n) - Math.floor(s / n)); }
  return out;
}

export const quantile = (v: number[], q: number) => { const t = [...v].sort((a, b) => a - b); return t[Math.min(t.length - 1, Math.floor(q * t.length))]; };
export const borner = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
