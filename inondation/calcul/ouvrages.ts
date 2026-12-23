// Digues et fossés : le fond du lieu, corrigé le long d'une ligne.

import type { Grille, Ouvrage } from '../types';

/** Rend un nouveau fond ; l'original n'est pas touché. Une digue suit le sol : sa crête est à `hauteur` au-dessus de lui. */
export function modeler(g: Grille, fond: Float32Array, bati: Uint8Array, liste: Ouvrage[]): Float32Array {
  const z = Float32Array.from(fond);
  for (const o of liste) {
    // Au moins une case et demie de large : l'eau ne passe pas en diagonale entre deux cases de la crête.
    const demi = Math.max(o.largeur / 2, 0.75 * g.pas), signe = o.sorte === 'digue' ? 1 : -1;
    const touche = new Set<number>();
    for (let s = 0; s + 1 < o.ligne.length; s++) {
      const [ax, ay] = o.ligne[s], [bx, by] = o.ligne[s + 1], ux = bx - ax, uy = by - ay, l2 = ux * ux + uy * uy || 1;
      const de = (v: number, o0: number) => Math.min(g.n - 1, Math.max(0, Math.floor((v - o0) / g.pas)));
      for (let j = de(Math.min(ay, by) - demi, g.y0); j <= de(Math.max(ay, by) + demi, g.y0); j++) for (let i = de(Math.min(ax, bx) - demi, g.x0); i <= de(Math.max(ax, bx) + demi, g.x0); i++) {
        const x = g.x0 + (i + 0.5) * g.pas, y = g.y0 + (j + 0.5) * g.pas, t = Math.min(1, Math.max(0, ((x - ax) * ux + (y - ay) * uy) / l2));
        if (Math.hypot(x - ax - t * ux, y - ay - t * uy) <= demi && !bati[j * g.n + i]) touche.add(j * g.n + i);
      }
    }
    for (const c of touche) z[c] = signe > 0 ? Math.max(z[c], fond[c] + o.hauteur) : Math.min(z[c], fond[c] - o.hauteur);
  }
  return z;
}
