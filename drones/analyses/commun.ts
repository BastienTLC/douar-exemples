// Ce que partagent les trois analyses : céder la main au fil principal, échantillonner une trajectoire, et
// quelques valeurs tirées du monde une seule fois.

import { NATURE, type Monde, type PointVol } from '../types';

/** Laisse passer une image ou un clic. Un message, et non un délai : le navigateur bride les délais à 4 ms. */
export const respirer = () => new Promise<void>((ok) => {
  const c = new MessageChannel();
  c.port1.onmessage = () => { c.port1.close(); ok(); };
  c.port2.postMessage(0);
});

/** Applique `f` de 0 à n - 1 sans tenir le fil principal plus de `ms` millisecondes d'affilée. */
export async function parTranches(n: number, f: (i: number) => void, ms = 4): Promise<void> {
  let t = performance.now();
  for (let i = 0; i < n; i++) {
    f(i);
    if (performance.now() - t > ms) { await respirer(); t = performance.now(); }
  }
}

/** Rangs des points gardés, un tous les `pas` mètres au moins ; le premier et le dernier toujours. */
export function echantillons(points: PointVol[], pas: number): number[] {
  const out: number[] = [];
  let s = -Infinity;
  for (let i = 0; i < points.length; i++) if (points[i].s - s >= pas || i === points.length - 1) { out.push(i); s = points[i].s; }
  return out;
}

/** Hauteur du sursol qui arrête vraiment la vue ou les ondes : un câble ne compte pas, un pylône plein si. */
export function opaque(m: Monde, o: number): number {
  const n = m.nature[o];
  if (n === NATURE.vegetation) return m.sol[o];
  if (n !== NATURE.sursol) return m.dessus[o];
  const g = m.grille, k = Math.floor(((m.sol[o] + m.dessus[o]) / 2 - g.z0) / g.pasZ);
  return k >= 0 && k < g.nz && g.dist[k * g.nx * g.ny + o] === 0 ? m.dessus[o] : m.sol[o];
}

const sommets = new WeakMap<Monde, number>();
/** Le point le plus haut de la zone : au-delà, plus rien ne peut cacher le ciel. */
export function sommet(m: Monde): number {
  let h = sommets.get(m);
  if (h === undefined) { h = -Infinity; for (const z of m.dessus) if (z > h) h = z; sommets.set(m, h); }
  return h;
}

/** 1 234 → « 1,2 km », 87 → « 87 m ». */
export const metres = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1).replace('.', ',')} km` : `${Math.round(v)} m`);
export const dec = (v: number, n = 1) => v.toFixed(n).replace('.', ',');
