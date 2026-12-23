// De la matière brute au `Lieu` prêt pour le calcul. Pur calcul, sans réseau : il tourne dans le fil ouvrier.

import type { Batiment, Lieu, V2 } from '../types';
import { plusProche, remplir, type Cadre } from './grille';
import type { Bati, Surface, Troncon } from './lecture';
import { creuser, type Profil } from './lit';
import { comportement, type Coins, type Texture } from './sol';

export interface Brut {
  cadre: Cadre; coins: Coins; sol: Float32Array; lidar: boolean; bati: Bati[];
  nature: { nature: Uint8Array; edition: string } | null; texture: Texture;
  troncons: Troncon[]; surfaces: Surface[]; reserves: string[];
}

const EAU = 6, BATIMENT = 1;

export function assembler(b: Brut): { lieu: Lieu; profils: Profil[] } {
  const { cadre: g, sol } = b, { n, pas } = g, N = n * n, reserves = [...b.reserves], nature = b.nature?.nature ?? new Uint8Array(N);

  // Les trous du relief : la mer s'ils sont grands, touchent le bord et bas ; sinon le voisin le plus proche.
  let mer: Uint8Array | null = null;
  const trous: number[] = [];
  for (let k = 0; k < N; k++) if (sol[k] !== sol[k]) trous.push(k);
  if (trous.length === N) throw new Error('Pas de relief ici.');
  if (trous.length) {
    const de = plusProche(n, n, (k) => sol[k] === sol[k]);
    if (trous.length > 0.02 * N) { mer = new Uint8Array(N); for (const k of trous) if (sol[de[k]] < 5) mer[k] = 1; if (!mer.some((v) => v)) mer = null; }
    const z = trous.map((k) => (mer?.[k] ? 0 : sol[de[k]]));
    trous.forEach((k, i) => { sol[k] = z[i]; });
    if (trous.length > 0.001 * N && !mer) reserves.push('Le relief a des trous ici : ils sont comblés avec le terrain voisin.');
  }
  // La mer relevée à plat (vagues comprises, moins de 0,8 m), en eau pour CoSIA ou hors de sa carte, d'un seul tenant depuis le bord.
  const plat = (k: number) => (nature[k] === EAU || (!nature[k] && !!b.nature)) && sol[k] < 0.8, pile: number[] = [], vu = new Uint8Array(N);
  for (let i = 0; i < n; i++) for (const k of [i, N - n + i, i * n, i * n + n - 1]) if (plat(k) && !vu[k]) { vu[k] = 1; pile.push(k); }
  let large = 0;
  while (pile.length) { const k = pile.pop()!, i = k % n; large++; for (const v of [i ? k - 1 : k, i < n - 1 ? k + 1 : k, k >= n ? k - n : k, k < N - n ? k + n : k]) if (!vu[v] && plat(v)) { vu[v] = 1; pile.push(v); } }
  if (large > 0.08 * N) { mer ??= new Uint8Array(N); for (let k = 0; k < N; k++) if (vu[k]) mer[k] = 1; }

  const { fond, lit, eau0, eau, entrees, niveauAval, reserves: r, profils } = creuser(g, sol, b.troncons, b.surfaces, mer);
  reserves.push(...r);

  // Les murs. Un bâtiment léger (préau, hangar ouvert sur un côté) laisse passer l'eau ; un bâtiment qui enjambe la
  // rivière aussi : c'est une arche ou un moulin.
  const bati = new Uint8Array(N), batiments: Batiment[] = [], emprises: number[][] = [];
  for (const x of b.bati) {
    const cases: number[] = [];
    let cx = 0, cy = 0, m = 0, bas = Infinity, haut = -Infinity;
    for (const p of x.polygones) {
      remplir(p.anneaux, g, (k) => cases.push(k));
      for (const q of p.anneaux[0]) { cx += q[0]; cy += q[1]; m++; }
      bas = Math.min(bas, p.sol); haut = Math.max(haut, p.toit);
    }
    const centre: V2 = [cx / m, cy / m], i = Math.floor((centre[0] - g.x0) / pas), j = Math.floor((centre[1] - g.y0) / pas);
    if (!cases.length && i >= 0 && j >= 0 && i < n && j < n) cases.push(-1 - (j * n + i));   // plus petit qu'une case : pas de mur
    if (!cases.length) continue;
    for (const k of cases) if (k >= 0) { nature[k] = BATIMENT; if (!x.leger && !lit[k]) bati[k] = 1; }
    batiments.push({ id: x.id, centre, sol: bas, toit: haut, pourtour: new Uint32Array(0) }); emprises.push(cases);
  }
  batiments.forEach((x, q) => {
    const tour = new Set<number>();
    for (const c of emprises[q]) {
      const k = c < 0 ? -1 - c : c, i = k % n;
      if (!bati[k]) { tour.add(k); continue; }
      for (const v of [i ? k - 1 : k, i < n - 1 ? k + 1 : k, k >= n ? k - n : k, k < N - n ? k + n : k]) if (!bati[v]) tour.add(v);
    }
    x.pourtour = Uint32Array.from(tour).sort();
  });
  for (let k = 0; k < N; k++) if (eau[k] === 2) nature[k] = EAU;

  let z0 = Infinity;
  for (let k = 0; k < N; k++) if (fond[k] < z0) z0 = fond[k];
  if (!b.nature) reserves.push('La carte de nature du sol (CoSIA) n’a pas répondu : tout le terrain est traité comme un champ.');
  if (b.texture.source === 'defaut') reserves.push('SoilGrids n’a pas répondu : le sol est supposé être un limon moyen.');
  else if (b.texture.combles > 0.3) reserves.push('Le sol n’est pas décrit en ville : on prend celui des champs les plus proches.');
  if (!b.lidar) reserves.push('Le LiDAR HD ne couvre pas encore ce lieu : le relief vient du RGE ALTI, moins fin.');
  const c = comportement({ n, pas, coins: b.coins, texture: b.texture, nature, bati, sol, eau, lit });
  return { lieu: { grille: { ...g, z0: Math.floor(z0) }, fond, sol, bati, nature, lit, eau0, ...c, batiments, entrees, niveauAval, lidar: b.lidar, reserves }, profils };
}
