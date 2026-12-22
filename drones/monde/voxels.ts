// Du relevé aux voxels : terrain, bâti et points LiDAR deviennent un volume plein ou vide, un bit par voxel.
//   - le sol et les bâtiments sont pleins jusqu'en bas ;
//   - un pont, un câble, une cime sont là où le laser les a touchés, avec du vide dessous ;
//   - un point seul en l'air est du bruit (oiseau, écho parasite), sauf s'il est aligné sur un câble.
// Fonctions pures, appelées dans le fil ouvrier.

import { NATURE, type Batiment, type V2 } from '../types';
import { relierCables } from './cables';
import { altitude, type Bati, type Emprise, type Nuage, type Terrain } from './lecture';

export interface Volume {
  nx: number; ny: number; nz: number; pas: number; pasZ: number; z0: number;
  /** Un bit par voxel, rangées de nx / 32 mots : indice (k * ny + j) * (nx / 32) + (i >> 5), bit i & 31. */
  bits: Uint32Array;
  sol: Float32Array; dessus: Float32Array; nature: Uint8Array;
  batiments: Batiment[];
  /** x, y, z, nature : locaux à la grille. */
  points: Float32Array;
  occupes: number;
  comptes: Comptes;
  /** Portées de câble reconstituées là où le relevé est vide : lignes brisées x, y, z, locales à la grille. */
  portees: Float32Array[];
}

export interface Comptes {
  /** Points lus dans l'emprise, par classe du LiDAR HD. */
  classes: Record<number, number>;
  /** Points de sursol retenus, écartés comme bruit, alignés sur un fil. */
  sursol: number; bruit: number; alignes: number;
  /** Fils : segments entre points voisins, portées reconstituées, et leur longueur (m). */
  segments: number; portees: number; metresPortees: number;
}

const MAX_NZ = 160, MAX_POINTS = 2_000_000;
const CIEL = 130;      // hauteur libre au-dessus du sol le plus haut (m)
const HOUPPE = 4;      // trou vertical comblé dans un feuillage (m)
const SOUS_BOIS = 6;   // sous une cime plus basse que ça, on ne passe pas : troncs et branches que le laser n'a pas vus

export function voxeliser(e: Emprise, pas: number, terrain: Terrain, bati: Bati[], nuages: Nuage[]): Volume {
  const nx = Math.round(e.cote / pas), ny = nx, N = nx * ny;
  const { sol, haut, mer } = sols(e, pas, nx, terrain);
  if (mer) maree(e, pas, nx, nuages, sol, haut, mer);
  const comptes: Comptes = { classes: {}, sursol: 0, bruit: 0, alignes: 0, segments: 0, portees: 0, metresPortees: 0 };

  // ---- trier les points : ce qui dépasse du sol, sa nature, et ce qui se remplit jusqu'en bas
  let total = 0;
  for (const g of nuages) total += g.n;
  const px = new Float32Array(3 * total), pn = new Uint8Array(total), pc = new Uint8Array(total), eau = new Uint8Array(N), vuSol = new Uint8Array(N);
  for (const g of nuages) for (let a = 0; a < g.n; a++) {
    const c = g.classes[a];
    if (c !== 2 && c !== 9) continue;
    const i = Math.floor(g.xyz[3 * a] / pas), j = Math.floor(g.xyz[3 * a + 1] / pas);
    if (i >= 0 && j >= 0 && i < nx && j < ny) (c === 9 ? eau : vuSol)[j * nx + i] = 1;
  }
  mouiller(eau, vuSol, sol, nx, ny);
  let n = 0;
  for (const g of nuages) for (let a = 0; a < g.n; a++) {
    const x = g.xyz[3 * a], y = g.xyz[3 * a + 1], z = g.xyz[3 * a + 2], c = g.classes[a];
    if (x < 0 || y < 0 || x >= e.cote || y >= e.cote) continue;
    comptes.classes[c] = (comptes.classes[c] ?? 0) + 1;
    const o = Math.floor(y / pas) * nx + Math.floor(x / pas), h = z - sol[o];
    if (c === 9 || c === 65 || c === 66 || c === 250) continue;                   // eau, artefacts, points virtuels, modèle de terrain
    let nat: number = NATURE.sursol, mini = 2;                         // sous 2 m, un « non classé » est une voiture, un banc
    if (c >= 3 && c <= 5) { nat = NATURE.vegetation; mini = 1; }
    else if (c === 6 || c === 67) { nat = NATURE.bati; mini = 1; }
    else if (c === 17) { nat = NATURE.pont; mini = 1; }
    else if (c === 2) { nat = NATURE.sol; mini = 1.5; }                // falaise, mur, barrage : au-dessus du terrain lissé
    // Deux passages de l'avion à deux heures de marée : la surface haute flotterait au-dessus de la basse.
    if (mer?.[o] || (eau[o] && sol[o] < 6)) mini = 4;
    if (h < mini) continue;
    // En pente raide, la végétation rase du haut du talus n'est pas un obstacle de la colonne du bas.
    if (z < haut[o]) continue;
    px[3 * n] = x; px[3 * n + 1] = y; px[3 * n + 2] = z; pn[n] = nat; pc[n++] = c;
  }

  // ---- le voisinage : combien de points dans les cases de 4 m autour de chacun
  const cote4 = Math.ceil(e.cote / 4) + 2, zBas = min(sol) - 4, cases = new Map<number, number>();
  const cle = (i: number, dx = 0, dy = 0, dz = 0) => (Math.floor(px[3 * i] / 4) + 1 + dx) + (Math.floor(px[3 * i + 1] / 4) + 1 + dy) * cote4 + (Math.floor((px[3 * i + 2] - zBas) / 4) + 1 + dz) * cote4 * cote4;
  for (let i = 0; i < n; i++) { const c = cle(i); cases.set(c, (cases.get(c) ?? 0) + 1); }
  const entoure = (i: number, seuil: number) => {
    let s = cases.get(cle(i)) ?? 0;
    if (s >= seuil) return true;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) if ((a || b || c) && (s += cases.get(cle(i, a, b, c)) ?? 0) >= seuil) return true;
    return false;
  };

  // ---- les câbles, sur un point par mètre cube de sursol
  const vus = new Map<number, number>(), rang = new Int32Array(n).fill(-1), sx: number[] = [], sc: number[] = [];
  for (let i = 0; i < n; i++) {
    if (pn[i] !== NATURE.sursol) continue;
    const c = Math.floor(px[3 * i]) + Math.floor(px[3 * i + 1]) * 8192 + Math.floor(px[3 * i + 2] - zBas) * 67108864;
    let r = vus.get(c);
    if (r === undefined) { r = sc.length; vus.set(c, r); sx.push(px[3 * i], px[3 * i + 1], px[3 * i + 2]); sc.push(0); }
    if (pc[i] === 64) sc[r] = 1;
    rang[i] = r;
  }
  const cables = relierCables(new Float32Array(sx), new Uint8Array(sc));

  // ---- écarter le bruit
  let m = 0, zMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const fil = rang[i] >= 0 && cables.alignes[rang[i]] === 1;
    if (!fil && !entoure(i, pc[i] === 64 ? 2 : pn[i] === NATURE.sursol ? 4 : 3)) { comptes.bruit++; continue; }
    if (pn[i] === NATURE.sursol) comptes.sursol++;
    if (fil) comptes.alignes++;
    px[3 * m] = px[3 * i]; px[3 * m + 1] = px[3 * i + 1]; px[3 * m + 2] = px[3 * i + 2]; pn[m] = pn[i];
    zMax = Math.max(zMax, px[3 * m++ + 2]);
  }

  // ---- la hauteur de la grille
  const z0 = Math.floor(min(sol)) - 2;
  for (const b of bati) for (const q of b.polygones) if (q.anneaux[0]?.some(([x, y]) => x > e.x0 && y > e.y0 && x < e.x0 + e.cote && y < e.y0 + e.cote)) zMax = Math.max(zMax, q.toit);
  // Au-dessus d'un sommet, il faut pouvoir dire « loin de tout » sans mentir : 64 m de ciel sur le plus haut obstacle.
  const H = Math.max(max(haut) + CIEL, zMax + 64) - z0, pasZ = Math.max(1, Math.ceil((H / MAX_NZ) * 4) / 4), nz = Math.min(MAX_NZ, Math.ceil(H / pasZ));
  const kDe = (z: number) => Math.min(nz - 1, Math.max(0, Math.floor((z - z0) / pasZ)));

  // ---- les colonnes pleines : sol, bâti, falaises
  const plein = Float32Array.from(haut), dessus = Float32Array.from(sol), nature = new Uint8Array(N);
  const monter = (o: number, z: number, nat: number) => { if (z > dessus[o]) { dessus[o] = z; nature[o] = nat; } };
  const batiments: Batiment[] = [];
  for (const b of bati) {
    let dedans = false;
    for (const q of b.polygones) remplir(q.anneaux, e, pas, nx, (o) => { dedans = true; if (q.toit > plein[o]) plein[o] = q.toit; monter(o, q.toit, NATURE.bati); });
    if (dedans) batiments.push({ id: b.id, polygones: b.polygones.map((q) => ({ anneau: q.anneaux[0] ?? [], sol: q.sol, toit: q.toit })) });
  }
  for (let i = 0; i < m; i++) {
    const o = Math.floor(px[3 * i + 1] / pas) * nx + Math.floor(px[3 * i] / pas), z = px[3 * i + 2];
    monter(o, z, pn[i]);
    if ((pn[i] === NATURE.bati || pn[i] === NATURE.sol) && z > plein[o]) plein[o] = z;
  }

  // ---- les voxels
  const mots = nx >> 5, bits = new Uint32Array(mots * ny * nz), feuille = new Uint32Array(bits.length), top = new Uint16Array(N), arbre = new Uint8Array(N);
  for (let o = 0; o < N; o++) top[o] = Math.min(nz, Math.max(1, Math.ceil((plein[o] - z0) / pasZ)));
  for (let k = 0, w = 0; k < nz; k++) for (let o = 0; o < N; o += 32, w++) {
    let b = 0;
    for (let i = 0; i < 32; i++) if (k < top[o + i]) b |= 1 << i;
    bits[w] = b;
  }
  const poser = (v: Uint32Array, x: number, y: number, z: number) => {
    const i = Math.floor(x / pas), j = Math.floor(y / pas);
    if (i < 0 || j < 0 || i >= nx || j >= ny) return -1;
    v[(kDe(z) * ny + j) * mots + (i >> 5)] |= 1 << (i & 31);
    return j * nx + i;
  };
  for (let i = 0; i < m; i++) {
    const veg = pn[i] === NATURE.vegetation, o = poser(veg ? feuille : bits, px[3 * i], px[3 * i + 1], px[3 * i + 2]);
    if (veg && o >= 0) arbre[o] = 1;
  }
  // Le feuillage est poreux : les petits trous d'une cime sont comblés, et le dessous des branches basses aussi.
  const trou = Math.floor(HOUPPE / pasZ), bas = Math.floor(SOUS_BOIS / pasZ);
  for (let o = 0; o < N; o++) {
    if (!arbre[o]) continue;
    const j = Math.floor(o / nx), i = o - j * nx, saut = mots * ny, w = j * mots + (i >> 5), b = 1 << (i & 31), fin = kDe(dessus[o]);
    for (let k = top[o], avant = top[o] - 1, sousCime = true; k <= fin; k++) {
      if (!(feuille[w + k * saut] & b)) continue;
      if (k - avant - 1 <= (sousCime ? bas : trou)) for (let a = avant + 1; a < k; a++) bits[w + a * saut] |= b;
      bits[w + k * saut] |= b;
      avant = k; sousCime = false;
    }
  }
  // Les fils : un voxel tous les demi-pas le long de chaque segment.
  const tirer = (x0: number, y0: number, z0_: number, x1: number, y1: number, z1: number) => {
    const pasT = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0, z1 - z0_) / (0.5 * Math.min(pas, pasZ))));
    for (let t = 0; t <= pasT; t++) {
      const f = t / pasT, z = z0_ + (z1 - z0_) * f, o = poser(bits, x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, z);
      if (o >= 0) monter(o, z, NATURE.sursol);
    }
  };
  for (let a = 0; a < cables.liens.length; a += 6) tirer(cables.liens[a], cables.liens[a + 1], cables.liens[a + 2], cables.liens[a + 3], cables.liens[a + 4], cables.liens[a + 5]);
  const portees: Float32Array[] = [];
  for (const l of cables.ponts) {
    let bon = true, long = 0;
    for (let a = 0; a < l.length; a += 3) if (l[a + 2] < sol[Math.min(ny - 1, Math.max(0, Math.floor(l[a + 1] / pas))) * nx + Math.min(nx - 1, Math.max(0, Math.floor(l[a] / pas)))] + 3) bon = false;
    if (!bon) continue;
    const q = Float32Array.from(l);
    for (let a = 3; a < l.length; a += 3) { tirer(l[a - 3], l[a - 2], l[a - 1], l[a], l[a + 1], l[a + 2]); long += Math.hypot(l[a] - l[a - 3], l[a + 1] - l[a - 2], l[a + 2] - l[a - 1]); }
    for (let a = 2; a < q.length; a += 3) q[a] -= z0;
    portees.push(q); comptes.portees++; comptes.metresPortees += long;
  }
  comptes.segments = cables.liens.length / 6; comptes.metresPortees = Math.round(comptes.metresPortees);

  for (let o = 0; o < N; o++) if ((eau[o] || mer?.[o]) && dessus[o] - sol[o] < 1) nature[o] = NATURE.eau;

  // ---- les points pour l'affichage : tout le sursol, le reste éclairci s'il y en a trop
  let fins = 0;
  for (let i = 0; i < m; i++) if (pn[i] === NATURE.sursol || pn[i] === NATURE.pont) fins++;
  const part = Math.min(1, (MAX_POINTS - fins) / Math.max(1, m - fins)), points = new Float32Array(4 * Math.min(MAX_POINTS, m));
  let q = 0, reste = 0;
  for (let i = 0; i < m && q < points.length; i++) {
    if (pn[i] !== NATURE.sursol && pn[i] !== NATURE.pont) { reste += part; if (reste < 1) continue; reste -= 1; }
    points[q++] = px[3 * i]; points[q++] = px[3 * i + 1]; points[q++] = px[3 * i + 2] - z0; points[q++] = pn[i];
  }

  let occupes = 0;
  for (let w = 0; w < bits.length; w++) { let v = bits[w]; v -= (v >>> 1) & 0x55555555; v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); occupes += Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24; }
  return { nx, ny, nz, pas, pasZ, z0, bits, sol, dessus, nature, batiments, points: points.slice(0, q), occupes, comptes, portees };
}

const min = (a: Float32Array) => { let m = Infinity; for (let i = 0; i < a.length; i++) if (a[i] < m) m = a[i]; return m; };
const max = (a: Float32Array) => { let m = -Infinity; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m; };

/** Le sol de chaque colonne : sa moyenne, et son point le plus haut (une falaise tient dans deux mètres). */
function sols(e: Emprise, pas: number, nx: number, terrain: Terrain): { sol: Float32Array; haut: Float32Array; mer: Uint8Array | null } {
  const N = nx * nx, sol = new Float32Array(N), haut = new Float32Array(N), s = Math.max(1, Math.round(pas)), d = pas / s;
  for (let j = 0; j < nx; j++) {
    for (let i = 0; i < nx; i++) {
      let t = 0, c = 0, h = -Infinity;
      for (let b = 0; b < s; b++) for (let a = 0; a < s; a++) {
        const z = altitude(terrain, e.x0 + i * pas + (a + 0.5) * d, e.y0 + j * pas + (b + 0.5) * d);
        if (z === z) { t += z; c++; if (z > h) h = z; }
      }
      sol[j * nx + i] = c ? t / c : NaN; haut[j * nx + i] = c ? h : NaN;
    }
  }
  return { sol, haut, mer: combler(sol, haut, nx) };
}

/** Les trous du terrain prennent la valeur connue la plus proche ; au bord de la mer, zéro, et la mer est rendue (1). */
function combler(sol: Float32Array, haut: Float32Array, nx: number): Uint8Array | null {
  let bas = Infinity, file: number[] = [];
  for (let o = 0; o < sol.length; o++) if (sol[o] === sol[o]) { if (sol[o] < bas) bas = sol[o]; } else file.push(o);
  if (!file.length) return null;
  if (bas < 3 || bas === Infinity) {
    const mer = new Uint8Array(sol.length);
    for (const o of file) { sol[o] = haut[o] = Math.min(0, bas); mer[o] = 1; }
    return mer;
  }
  while (file.length) {
    const suite: number[] = [], pose: [number, number][] = [];
    for (const o of file) {
      const i = o % nx, v = [i > 0 ? o - 1 : -1, i < nx - 1 ? o + 1 : -1, o - nx, o + nx].find((a) => a >= 0 && a < sol.length && sol[a] === sol[a]);
      if (v === undefined) suite.push(o); else pose.push([o, sol[v]]);
    }
    for (const [o, z] of pose) sol[o] = haut[o] = z;
    file = suite;
  }
  return null;
}

/** La mer au niveau du jour du relevé (la marée fait plusieurs mètres) : l'altitude médiane de ses points. */
function maree(e: Emprise, pas: number, nx: number, nuages: Nuage[], sol: Float32Array, haut: Float32Array, mer: Uint8Array) {
  const z: number[] = [];
  for (const g of nuages) for (let a = 0; a < g.n; a++) {
    const x = g.xyz[3 * a], y = g.xyz[3 * a + 1];
    if (x >= 0 && y >= 0 && x < e.cote && y < e.cote && mer[Math.floor(y / pas) * nx + Math.floor(x / pas)] && Math.abs(g.xyz[3 * a + 2]) < 10) z.push(g.xyz[3 * a + 2]);
  }
  if (z.length < 200) return;
  const niveau = Float32Array.from(z).sort()[z.length >> 1];
  for (let o = 0; o < sol.length; o++) if (mer[o]) sol[o] = haut[o] = niveau;
}

/** Les colonnes que touche un polygone (anneau extérieur, puis cours), sondées tous les mètres au plus. */
function remplir(anneaux: V2[][], e: Emprise, pas: number, nx: number, faire: (o: number) => void) {
  const s = Math.max(1, Math.round(pas)), d = pas / s;
  let y0 = Infinity, y1 = -Infinity;
  for (const [, y] of anneaux[0] ?? []) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  for (let r = Math.max(0, Math.floor((y0 - e.y0) / d)); r <= Math.min(nx * s - 1, Math.floor((y1 - e.y0) / d)); r++) {
    const y = e.y0 + (r + 0.5) * d, xs: number[] = [];
    for (const a of anneaux) for (let i = 0, j = a.length - 1; i < a.length; j = i++) if (a[i][1] > y !== a[j][1] > y) xs.push(a[i][0] + ((y - a[i][1]) / (a[j][1] - a[i][1])) * (a[j][0] - a[i][0]));
    xs.sort((a, b) => a - b);
    for (let c = 0; c + 1 < xs.length; c += 2)
      for (let q = Math.max(0, Math.ceil((xs[c] - e.x0) / d - 0.5)); q <= Math.min(nx * s - 1, Math.floor((xs[c + 1] - e.x0) / d - 0.5)); q++) faire(Math.floor(r / s) * nx + Math.floor(q / s));
  }
}

/** L'eau renvoie peu d'échos : elle gagne les colonnes voisines sans point de sol, à la même altitude. */
function mouiller(eau: Uint8Array, vuSol: Uint8Array, sol: Float32Array, nx: number, ny: number) {
  const file: number[] = [];
  for (let o = 0; o < eau.length; o++) if (eau[o]) file.push(o);
  for (let a = 0; a < file.length; a++) {
    const o = file[a], i = o % nx;
    for (const v of [i > 0 ? o - 1 : -1, i < nx - 1 ? o + 1 : -1, o - nx, o < (ny - 1) * nx ? o + nx : -1])
      if (v >= 0 && !eau[v] && !vuSol[v] && Math.abs(sol[v] - sol[o]) < 0.25) { eau[v] = 1; file.push(v); }
  }
}
