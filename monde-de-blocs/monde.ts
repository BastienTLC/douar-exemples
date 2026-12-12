// Des données Douar au monde de blocs. L'échelle est la plus simple : un bloc = un mètre. Le joueur
// fait 1,8 bloc, une maison une dizaine de blocs de côté, un étage trois blocs : les proportions du
// vrai lieu sont celles du jeu, sans réglage.
//
// Repère du jeu : x vers l'est, z vers le sud (la ligne 0 des grilles est au nord), y vers le haut.
// Le bloc y couvre les altitudes [base + y, base + y + 1[ : l'altitude IGN69 des pieds du joueur est base + y.

import { NATURE, type Donnees } from './douar';

/** Les numéros de bloc du jeu (`Blockworld.BLOCK`). */
export type Blocs = Record<
  'AIR' | 'GRASS' | 'DIRT' | 'STONE' | 'SAND' | 'WATER' | 'LOG' | 'LEAVES' | 'SNOW' | 'PLANK' | 'GLASS' | 'BRICK' | 'PINELOG' |
  'PINELEAVES' | 'GRAVEL' | 'COAL' | 'GOLD' | 'BEDROCK' | 'LAMP' | 'COBBLE' | 'TALLGRASS' | 'ROSE' | 'DANDELION' | 'SNOWGRASS' |
  'ASPHALT' | 'SLATE' | 'ROOFTILE' | 'PLASTER' | 'CONCRETE', number>;

export interface Monde {
  /** Taille en blocs (wx = wz = le côté de l'emprise, wy un multiple de 16). */
  wx: number; wy: number; wz: number;
  /** Altitude IGN69 du bas du bloc y = 0. */
  base: number;
  /** Où poser le joueur : x, y des pieds, z. */
  depart: [number, number, number];
  /** Remplit la grille du jeu ; `idx(x, y, z)` donne la place d'un bloc. */
  remplir(vox: Uint8Array, idx: (x: number, y: number, z: number) => number): void;
  compte: { batiments: number; arbres: number };
}

const SOUS_SOL = 10;      // blocs de roche sous le point le plus bas : de quoi creuser
const ETAGE = 3;          // un plancher tous les 3 blocs
const HAUT_MAX = 176;     // plafond du monde, en blocs (au-delà, les sommets sont écrêtés)

/** Un tirage fixe par maille : le même monde à chaque visite. */
function hasard(x: number, z: number, s: number): number {
  let h = (x * 374761393 + z * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function monde(d: Donnees, B: Blocs): Monde {
  const n = d.emprise.cote, { x0, y0 } = d.emprise;
  const at = (x: number, z: number) => z * n + x;

  // ---------- le sol : une hauteur de bloc par maille
  let zMin = Infinity, zMax = -Infinity, mer = false;
  for (const z of d.sol) {
    if (Number.isNaN(z)) mer = true;
    else {
      zMin = Math.min(zMin, z);
      zMax = Math.max(zMax, z);
    }
  }
  if (!Number.isFinite(zMin)) zMin = zMax = 0;      // rien que de la mer
  if (mer) zMin = Math.min(zMin, -4);               // le fond, là où le terrain n'a pas de valeur
  const base = Math.floor(zMin) - SOUS_SOL;
  /** Le bloc dont le dessus est à l'altitude z. */
  const bloc = (z: number) => Math.round(z - base) - 1;

  let haut = bloc(zMax) + 12;
  for (const b of d.batiments) for (const p of b.polygones) haut = Math.max(haut, bloc(p.toit) + 6);
  const wy = Math.min(HAUT_MAX, Math.ceil((haut + 14) / 16) * 16);
  const plafond = wy - 4;

  const h = new Int16Array(n * n);                  // dernier bloc plein de la colonne
  const eau = new Int16Array(n * n).fill(-1);       // niveau de l'eau (bloc), -1 : pas d'eau
  for (let i = 0; i < n * n; i++) h[i] = Math.min(plafond - 8, Number.isNaN(d.sol[i]) ? bloc(-4) : bloc(d.sol[i]));

  // ---------- l'eau : chaque étendue à plat, à son niveau le plus fréquent
  {
    const vue = new Uint8Array(n * n), pile: number[] = [];
    const mouille = (i: number) => Number.isNaN(d.sol[i]) || d.nature[i] === NATURE.eau || d.nature[i] === NATURE.piscine;
    for (let i0 = 0; i0 < n * n; i0++) {
      if (vue[i0] || !mouille(i0)) continue;
      const mailles: number[] = [];
      const niveaux = new Map<number, number>();
      let sale = false;
      vue[i0] = 1;
      pile.push(i0);
      while (pile.length) {
        const i = pile.pop()!;
        mailles.push(i);
        if (Number.isNaN(d.sol[i])) sale = true;
        else niveaux.set(h[i], (niveaux.get(h[i]) ?? 0) + 1);
        const x = i % n, z = (i - x) / n;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= n || nz >= n) continue;
          const j = at(nx, nz);
          if (!vue[j] && mouille(j)) {
            vue[j] = 1;
            pile.push(j);
          }
        }
      }
      // La mer est à l'altitude 0 ; une rivière, un étang : au niveau que le LiDAR y a vu le plus souvent.
      const niveau = sale ? bloc(0) : [...niveaux].sort((a, b) => b[1] - a[1])[0][0];
      const fond = sale ? 3 : d.nature[i0] === NATURE.piscine ? 1 : 2;
      for (const i of mailles) {
        eau[i] = niveau;
        h[i] = niveau - fond;
      }
    }
  }

  // ---------- le bâti : emprises tramées, un plancher et un toit par maille
  const bati = new Int32Array(n * n);               // numéro du bâtiment + 1
  const plancher = new Int16Array(n * n), toit = new Int16Array(n * n);
  d.batiments.forEach((b, bi) => {
    for (const p of b.polygones) {
      let xa = Infinity, xb = -Infinity, ya = Infinity, yb = -Infinity;
      for (const [x, y] of p.anneaux[0] ?? []) {
        xa = Math.min(xa, x);
        xb = Math.max(xb, x);
        ya = Math.min(ya, y);
        yb = Math.max(yb, y);
      }
      const sol = bloc(p.sol), dessus = Math.min(plafond, Math.max(sol + 3, bloc(p.toit)));
      for (let z = Math.max(0, Math.floor(y0 + n - yb)); z <= Math.min(n - 1, Math.floor(y0 + n - ya)); z++) {
        const py = y0 + n - z - 0.5;
        for (let x = Math.max(0, Math.floor(xa - x0)); x <= Math.min(n - 1, Math.floor(xb - x0)); x++) {
          const px = x0 + x + 0.5;
          // Dedans si une demi-droite coupe les anneaux un nombre impair de fois (les cours ressortent).
          let dedans = false;
          for (const a of p.anneaux) for (let i = 0, j = a.length - 1; i < a.length; j = i++) {
            const [x1, y1] = a[i], [x2, y2] = a[j];
            if ((y1 > py) !== (y2 > py) && px < ((x2 - x1) * (py - y1)) / (y2 - y1) + x1) dedans = !dedans;
          }
          if (!dedans) continue;
          const i = at(x, z);
          if (bati[i] && toit[i] >= dessus) continue;
          bati[i] = bi + 1;
          plancher[i] = sol;
          toit[i] = dessus;
          eau[i] = -1;
        }
      }
    }
  });
  const idBati = (x: number, z: number) => (x < 0 || z < 0 || x >= n || z >= n ? 0 : bati[at(x, z)]);

  // Les matériaux de la BD TOPO : un chiffre par matériau, le premier qui dit quelque chose.
  const murDe = (code: string | null) => {
    switch ((code ?? '').replace(/0/g, '')[0]) {
      case '1': case '2': return B.COBBLE;      // pierre, meulière
      case '3': return B.CONCRETE;              // béton
      case '4': return B.BRICK;                 // briques
      case '6': return B.PLANK;                 // bois
      default: return B.PLASTER;                // aggloméré, autre, inconnu : un enduit clair
    }
  };
  const toitDe = (code: string | null) => {
    switch ((code ?? '').replace(/0/g, '')[0]) {
      case '1': return B.ROOFTILE;              // tuiles
      case '2': return B.SLATE;                 // ardoises
      case '3': case '4': return B.CONCRETE;    // zinc, béton
      // Sans renseignement : l'ardoise au nord de la Loire, la tuile au sud.
      default: return y0 > 6_650_000 ? B.SLATE : B.ROOFTILE;
    }
  };

  // ---------- le départ : la maille libre la plus proche du centre, une chaussée de préférence
  let depart: [number, number, number] = [n / 2, h[at(n >> 1, n >> 1)] + 2, n / 2];
  {
    let mieux = Infinity;
    for (let z = 8; z < n - 8; z++) for (let x = 8; x < n - 8; x++) {
      const i = at(x, z);
      if (bati[i] || eau[i] >= 0) continue;
      const cout = Math.hypot(x - n / 2, z - n / 2) + (d.nature[i] === NATURE.route ? 0 : 25);
      if (cout < mieux) {
        mieux = cout;
        depart = [x + 0.5, h[i] + 1, z + 0.5];
      }
    }
  }

  const dansLEmprise = (a: { x: number; y: number }) => a.x >= x0 && a.x < x0 + n && a.y > y0 && a.y <= y0 + n;
  const arbres = d.arbres.filter(dansLEmprise);

  function remplir(vox: Uint8Array, idx: (x: number, y: number, z: number) => number) {
    const pose = (x: number, y: number, z: number, b: number, seulementDansLAir = false) => {
      if (x < 0 || z < 0 || x >= n || z >= n || y < 1 || y >= wy) return;
      const i = idx(x, y, z);
      if (!seulementDansLAir || vox[i] === B.AIR) vox[i] = b;
    };
    const H = (x: number, z: number) => h[at(Math.min(n - 1, Math.max(0, x)), Math.min(n - 1, Math.max(0, z)))];

    // ----- les colonnes de sol, coiffées d'après la nature du sol
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
      const i = at(x, z), top = h[i], nat = d.nature[i], sousLEau = eau[i] >= 0;
      const pente = Math.max(Math.abs(H(x + 1, z) - top), Math.abs(H(x - 1, z) - top), Math.abs(H(x, z + 1) - top), Math.abs(H(x, z - 1) - top));
      const altitude = base + top + 1;
      let dessus = B.GRASS, sous = B.DIRT;
      if (sousLEau) dessus = sous = eau[i] - top > 2 ? B.GRAVEL : B.SAND;
      else if (nat === NATURE.route) dessus = B.ASPHALT, sous = B.GRAVEL;
      else if (nat === NATURE.impermeable || nat === NATURE.batiment) dessus = B.CONCRETE, sous = B.GRAVEL;
      else if (nat === NATURE.permeable || nat === NATURE.autre) dessus = B.GRAVEL;
      else if (nat === NATURE.solNu) dessus = sous = altitude < 6 ? B.SAND : B.DIRT;   // au bord de la mer : la plage
      else if (nat === NATURE.labour || nat === NATURE.coupe) dessus = B.DIRT;
      else if (nat === NATURE.neige) dessus = B.SNOW;
      else if (nat === NATURE.serre) dessus = B.GLASS;
      else if (pente > 3) dessus = sous = B.STONE;                                     // une falaise, une paroi
      for (let y = 0; y <= top; y++) {
        let b = B.STONE;
        if (y === 0) b = B.BEDROCK;
        else if (y === top) b = dessus;
        else if (y > top - 3) b = sous;
        else {
          // Un peu de minerai dans la roche, pour qui creuse.
          const r = hasard(x * 31 + y, z * 17 - y, 4);
          if (r < 0.006) b = B.COAL;
          else if (r > 0.9985 && y < SOUS_SOL) b = B.GOLD;
        }
        vox[idx(x, y, z)] = b;
      }
      for (let y = top + 1; y <= eau[i]; y++) vox[idx(x, y, z)] = B.WATER;
      if (sousLEau || bati[i] || dessus !== B.GRASS) continue;

      // Les plantes : selon ce que la carte dit du sol.
      const r = hasard(x, z, 2), fleur = hasard(x, z, 3) < 0.5 ? B.ROSE : B.DANDELION;
      let plante = 0;
      if (nat === NATURE.culture) plante = r < 0.6 ? B.TALLGRASS : 0;
      else if (nat === NATURE.broussaille) plante = r < 0.07 ? B.LEAVES : r < 0.45 ? B.TALLGRASS : 0;
      else if (nat === NATURE.vigne) plante = x % 3 === 0 ? B.LEAVES : 0;
      else if (nat === NATURE.pelouse) plante = r < 0.05 ? B.TALLGRASS : r > 0.99 ? fleur : 0;
      else plante = r < 0.12 ? B.TALLGRASS : r > 0.985 ? fleur : 0;
      if (plante) vox[idx(x, top + 1, z)] = plante;
    }

    // ----- les bâtiments : des murs, des fenêtres, un plancher par étage, un toit plat (LOD1), une porte
    const porte = new Map<number, { x: number; z: number; note: number }>();
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
      const i = at(x, z), id = bati[i];
      if (!id) continue;
      const b = d.batiments[id - 1], sol = plancher[i], dessus = toit[i];
      const dehors = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dz]) => idBati(x + dx, z + dz) !== id);
      const mur = dehors.length > 0, matiere = murDe(b.murs);
      // Sous le plancher : une fondation jusqu'au terrain. Au-dessus : le terrain est retiré.
      for (let y = h[i] + 1; y < sol; y++) pose(x, y, z, matiere);
      for (let y = sol + 1; y <= h[i]; y++) pose(x, y, z, B.AIR);
      pose(x, sol, z, mur ? matiere : B.PLANK);
      for (let y = sol + 1; y < dessus; y++) {
        const k = y - sol;
        if (mur) {
          // Une fenêtre sur deux, à hauteur d'yeux de chaque étage, jamais dans un angle.
          const vitre = k % ETAGE === 2 && dehors.length === 1 && (x + z) % 2 === 0 && !b.leger;
          pose(x, y, z, vitre ? B.GLASS : matiere);
        } else pose(x, y, z, k % ETAGE === 0 && dessus - y > 2 ? B.PLANK : B.AIR);
      }
      pose(x, dessus, z, toitDe(b.toiture));
      // La porte : un mur droit dont le dehors est libre, de plain-pied, le plus près d'une chaussée.
      if (dehors.length === 1) {
        const [dx, dz] = dehors[0], ex = x + dx, ez = z + dz;
        if (ex < 0 || ez < 0 || ex >= n || ez >= n || bati[at(ex, ez)] || eau[at(ex, ez)] >= 0 || idBati(x - dx, z - dz) !== id) continue;
        const e = at(ex, ez);
        const note = Math.abs(h[e] - sol) * 10 + (d.nature[e] === NATURE.route ? 0 : d.nature[e] === NATURE.impermeable ? 2 : 5) + hasard(x, z, 7);
        if (note < (porte.get(id)?.note ?? 30)) porte.set(id, { x, z, note });
      }
    }
    for (const [id, { x, z }] of porte) {
      const sol = plancher[at(x, z)];
      if (toit[at(x, z)] - sol < 3 || d.batiments[id - 1].leger) continue;
      pose(x, sol + 1, z, B.AIR);
      pose(x, sol + 2, z, B.AIR);
    }

    // ----- les arbres : à leur place, à leur taille (pied, hauteur et houppier lus dans le LiDAR HD)
    for (const a of arbres) {
      const x = Math.floor(a.x - x0), z = Math.floor(y0 + n - a.y), i = at(x, z);
      if (bati[i] || eau[i] >= 0) continue;
      const pied = h[i] + 1;
      const taille = Math.max(2, Math.min(34, Math.round(a.hauteur))), rayon = Math.max(1, Math.min(6, Math.round(a.rayon)));
      const conifere = a.sorte === 1, feuilles = conifere ? B.PINELEAVES : B.LEAVES;
      if (a.sorte === 2 || taille < 3) {             // un arbuste : une touffe
        for (let dy = 0; dy < Math.min(2, taille); dy++) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++)
          if (Math.abs(dx) + Math.abs(dz) + dy < 2) pose(x + dx, pied + dy, z + dz, feuilles, true);
        continue;
      }
      const bas = Math.max(1, Math.min(taille - 2, Math.round(a.base * taille)));
      for (let dy = 0; dy < taille - 1; dy++) pose(x, pied + dy, z, conifere ? B.PINELOG : B.LOG);
      const mi = (taille - bas) / 2;
      for (let dy = bas; dy <= taille; dy++) {
        // Un feuillu : un ellipsoïde. Un conifère : un cône.
        const t = (dy - bas) / (taille - bas);
        const r = conifere ? rayon * (1 - t) + 0.4 : rayon * Math.sqrt(Math.max(0, 1 - ((dy - bas - mi) / (mi + 0.5)) ** 2)) + 0.3;
        const rr = Math.ceil(r);
        for (let dz = -rr; dz <= rr; dz++) for (let dx = -rr; dx <= rr; dx++) {
          if (dx * dx + dz * dz > r * r) continue;
          // Le bord du houppier est un peu ajouré.
          if (dx * dx + dz * dz > (r - 1) * (r - 1) && hasard(x + dx, z + dz, dy) < 0.25) continue;
          pose(x + dx, pied + dy, z + dz, feuilles, true);
        }
      }
    }
  }

  return { wx: n, wy, wz: n, base, depart, remplir, compte: { batiments: new Set(bati).size - (bati.includes(0) ? 1 : 0), arbres: arbres.length } };
}
