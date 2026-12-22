// Les câbles électriques, le vrai piège d'un vol de drone. Le LiDAR en voit un point tous les un à huit
// mètres, et souvent RIEN au-dessus de l'eau, là où l'écho du sol manque : au milieu d'un fleuve, la ligne
// disparaît du relevé. Mis tels quels en voxels, ils seraient pleins de trous. Ici :
//   1. les points de sursol alignés avec leurs voisins reçoivent une direction (un pylône n'en a pas) ;
//   2. chacun est relié au suivant sur le même fil ;
//   3. les deux bouts d'un fil coupé (jusqu'à 260 m) sont rejoints s'ils tiennent sur UNE même droite vue de
//      dessus et UNE même parabole vue de côté, la forme d'un câble qui pend entre deux pylônes.

/** Des segments x0, y0, z0, x1, y1, z1. */
export interface Cables {
  /** Par point : 1 s'il est aligné avec ses voisins. */
  alignes: Uint8Array;
  /** Fils : points voisins reliés. */
  liens: number[];
  /** Portées rejointes par la parabole, une ligne brisée par fil : aucun point mesuré à cet endroit. */
  ponts: number[][];
}

const CASE = 12, FIL = 0.45;        // côté des cases ; écart toléré à l'axe du fil (m)
const PRES = 12, LOIN = 30;         // rayon de recherche, et second essai pour les fils peu fournis en points
const LIEN_FAIBLE = 5;              // plus grand trou relié entre points « non classés » : une façade n'est pas un câble
const PORTEES = [40, 110, 260];     // coupures rejointes, des plus courtes aux plus longues
const FENETRE = 110;                // longueur de fil qui sert à ajuster la parabole

/** `p` : x, y, z de chaque point (un par mètre cube au plus) ; `sur` : 1 = classé « sursol pérenne » par l'IGN. */
export function relierCables(p: Float32Array, sur: Uint8Array): Cables {
  const n = sur.length, alignes = new Uint8Array(n), dir = new Float32Array(3 * n), liens: number[] = [], ponts: number[][] = [];
  // Les points rangés par cases.
  const cases = new Map<number, number[]>(), cle = (x: number, y: number, z: number) => (x + 4) + (y + 4) * 4096 + (z + 512) * 16777216;
  for (let i = 0; i < n; i++) {
    const c = cle(Math.floor(p[3 * i] / CASE), Math.floor(p[3 * i + 1] / CASE), Math.floor(p[3 * i + 2] / CASE)), l = cases.get(c);
    if (l) l.push(i); else cases.set(c, [i]);
  }
  const rayon = new Uint8Array(n).fill(PRES), MAX = 200, vi = new Int32Array(MAX), vx = new Float32Array(MAX), vy = new Float32Array(MAX), vz = new Float32Array(MAX), vd = new Float32Array(MAX);
  /** Les voisins de i dans la boule de rayon R : vecteurs et distances. */
  const voisins = (i: number) => {
    const R = rayon[i], q = Math.ceil(R / CASE), x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2], cx = Math.floor(x / CASE), cy = Math.floor(y / CASE), cz = Math.floor(z / CASE);
    let k = 0;
    for (let a = -q; a <= q; a++) for (let b = -q; b <= q; b++) for (let c = -q; c <= q; c++) {
      const l = cases.get(cle(cx + a, cy + b, cz + c));
      if (l) for (const j of l) {
        if (k === MAX) return k;
        const dx = p[3 * j] - x, dy = p[3 * j + 1] - y, dz = p[3 * j + 2] - z, d = Math.hypot(dx, dy, dz);
        if (j !== i && d < R) { vi[k] = j; vx[k] = dx; vy[k] = dy; vz[k] = dz; vd[k++] = d; }
      }
    }
    return k;
  };

  const orienter = (i: number) => {
    const k = voisins(i);
    let meilleur = 0, ux = 0, uy = 0, uz = 0;
    // Chaque voisin propose une direction ; gagne celle qui aligne le plus de points. Un câble pend : jamais raide.
    for (let a = 0; a < k; a++) {
      const d = vd[a];
      if (d < 1.5 || Math.abs(vz[a]) > 0.6 * d) continue;
      const x = vx[a] / d, y = vy[a] / d, z = vz[a] / d;
      let s = 0;
      for (let b = 0; b < k; b++) {
        const t = vx[b] * x + vy[b] * y + vz[b] * z, e = vd[b] * vd[b] - t * t;
        if (e < FIL * FIL) s++;
      }
      if (s > meilleur) { meilleur = s; ux = x; uy = y; uz = z; }
    }
    // Trois points de plus sur l'axe, et l'axe porte une bonne part du voisinage proche : sinon c'est un pylône, une façade.
    let proches = 0, axe = 0;
    for (let b = 0; b < k; b++) if (vd[b] < 5) { proches++; const t = vx[b] * ux + vy[b] * uy + vz[b] * uz; if (vd[b] * vd[b] - t * t < 1) axe++; }
    if (meilleur < 3 || axe < 0.45 * proches) return k;
    alignes[i] = 1; dir[3 * i] = ux; dir[3 * i + 1] = uy; dir[3 * i + 2] = uz;
    return k;
  };
  for (let i = 0; i < n; i++) if (orienter(i) < 12 && !alignes[i] && sur[i]) { rayon[i] = LOIN; orienter(i); }

  // Le suivant sur le fil, devant et derrière.
  const suite = new Int32Array(2 * n).fill(-1);
  for (let i = 0; i < n; i++) {
    if (!alignes[i]) continue;
    const k = voisins(i), ux = dir[3 * i], uy = dir[3 * i + 1], uz = dir[3 * i + 2];
    for (let cote = 0; cote < 2; cote++) {
      const s = cote ? -1 : 1;
      let bon = -1, dBon = 1e9;
      for (let b = 0; b < k; b++) {
        const j = vi[b], t = s * (vx[b] * ux + vy[b] * uy + vz[b] * uz), d = vd[b];
        if (t < 0.3 || d >= dBon || d * d - t * t > (FIL + 0.03 * d) ** 2) continue;
        if (d > (sur[i] && sur[j] ? rayon[i] : LIEN_FAIBLE)) continue;
        // Loin, il faut que l'autre point suive la même direction ; tout près, il peut être l'attache au pylône.
        if (d > 4 && (!alignes[j] || Math.abs(ux * dir[3 * j] + uy * dir[3 * j + 1] + uz * dir[3 * j + 2]) < 0.985)) continue;
        bon = j; dBon = d;
      }
      suite[2 * i + cote] = bon;
      if (bon >= 0 && (bon > i || suite[2 * bon] !== i && suite[2 * bon + 1] !== i))
        liens.push(p[3 * i], p[3 * i + 1], p[3 * i + 2], p[3 * bon], p[3 * bon + 1], p[3 * bon + 2]);
    }
  }

  for (const portee of PORTEES) rejoindre(p, sur, alignes, dir, suite, portee, ponts);
  return { alignes, liens, ponts };
}

/**
 * Prolonge les fils coupés, sur `portee` mètres au plus : au bout d'un morceau assez long pour en connaître la
 * forme, le premier point plus loin dont le fil tient avec lui sur la même parabole. Ajoute les lignes à `ponts`.
 */
function rejoindre(p: Float32Array, sur: Uint8Array, alignes: Uint8Array, dir: Float32Array, suite: Int32Array, portee: number, ponts: number[][]) {
  /** Les points du fil depuis i, du côté (u, v), tant qu'il file droit vu de dessus (il tourne au pylône). */
  const suivre = (i: number, u: number, v: number): number[] => {
    const fil = [i];
    for (let a = i; fil.length < 400;) {
      const c = suite[2 * a + (dir[3 * a] * u + dir[3 * a + 1] * v > 0 ? 0 : 1)];
      if (c < 0 || !alignes[c]) break;
      const dx = p[3 * c] - p[3 * i], dy = p[3 * c + 1] - p[3 * i + 1], t = dx * u + dy * v;
      if (t > FENETRE || Math.abs(dx * v - dy * u) > 1 + 0.06 * t) break;
      fil.push(c); a = c;
    }
    return fil;
  };
  const cables: number[] = [], bout = (i: number) => (suite[2 * i] < 0) !== (suite[2 * i + 1] < 0);
  for (let i = 0; i < sur.length; i++) if (alignes[i] && sur[i]) cables.push(i);
  for (const i of cables) {
    if (!bout(i)) continue;
    const s = suite[2 * i] < 0 ? 1 : -1, l = Math.hypot(dir[3 * i], dir[3 * i + 1]), x = p[3 * i], y = p[3 * i + 1];
    const fil = suivre(i, (-s * dir[3 * i]) / l, (-s * dir[3 * i + 1]) / l), f = fil[fil.length - 1];
    let u = x - p[3 * f], v = y - p[3 * f + 1];
    const long = Math.hypot(u, v);
    if (fil.length < 5 || long < Math.min(25, portee / 4)) continue;
    u /= long; v /= long;
    // Devant, dans l'axe, les points d'un fil de même direction ; du plus proche au plus lointain.
    const devant: [number, number][] = [];
    for (const j of cables) {
      const dx = p[3 * j] - x, dy = p[3 * j + 1] - y, t = dx * u + dy * v;
      if (t > 2 && t < portee && Math.abs(dx * v - dy * u) < 0.6 + 0.02 * t && Math.abs(dir[3 * j] * u + dir[3 * j + 1] * v) > 0.98 * Math.hypot(dir[3 * j], dir[3 * j + 1])) devant.push([t, j]);
    }
    devant.sort((a, b) => a[0] - b[0]);
    for (const [t, j] of devant) {
      const autre = suivre(j, u, v), g = autre[autre.length - 1];
      if (autre.length < 3 || Math.hypot(p[3 * g] - p[3 * j], p[3 * g + 1] - p[3 * j + 1]) < 5) continue;
      const q = parabole(p, [...fil, ...autre], i, j);
      // Le bon morceau tombe à quelques centimètres ; le fil d'à côté, à plusieurs décimètres.
      if (!q || q.plan > 0.3 || q.haut > 0.3 || (t > 40 && q.creux < 0)) continue;
      ponts.push(q.ligne);
      // Le fil continue : la coupure suivante s'ajustera sur les deux morceaux.
      suite[2 * i + (s > 0 ? 0 : 1)] = j;
      const c = 2 * j + (dir[3 * j] * u + dir[3 * j + 1] * v > 0 ? 1 : 0);
      if (suite[c] < 0) suite[c] = i;
      break;
    }
  }
}

/** Droite (vue de dessus) et parabole (vue de côté) au plus près des points ; écarts moyens, et la ligne de `a` à `b`. */
function parabole(p: Float32Array, pts: number[], a: number, b: number): { plan: number; haut: number; creux: number; ligne: number[] } | null {
  const n = pts.length;
  let mx = 0, my = 0, sxx = 0, sxy = 0, syy = 0;
  for (const i of pts) { mx += p[3 * i] / n; my += p[3 * i + 1] / n; }
  for (const i of pts) { const x = p[3 * i] - mx, y = p[3 * i + 1] - my; sxx += x * x; sxy += x * y; syy += y * y; }
  const t = 0.5 * Math.atan2(2 * sxy, sxx - syy), u = Math.cos(t), v = Math.sin(t);
  // Moindres carrés z = c0 + c1 s + c2 s², s en centaines de mètres pour rester bien conditionné.
  const S = [0, 0, 0, 0, 0], Z = [0, 0, 0];
  let plan = 0;
  for (const i of pts) {
    const x = p[3 * i] - mx, y = p[3 * i + 1] - my, s = (x * u + y * v) / 100, z = p[3 * i + 2];
    plan += (x * v - y * u) ** 2 / n;
    for (let k = 0, q = 1; k < 5; k++, q *= s) { S[k] += q; if (k < 3) Z[k] += q * z; }
  }
  const det = (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const D = det(S[0], S[1], S[2], S[1], S[2], S[3], S[2], S[3], S[4]);
  if (Math.abs(D) < 1e-9) return null;
  const c0 = det(Z[0], S[1], S[2], Z[1], S[2], S[3], Z[2], S[3], S[4]) / D, c1 = det(S[0], Z[0], S[2], S[1], Z[1], S[3], S[2], Z[2], S[4]) / D, c2 = det(S[0], S[1], Z[0], S[1], S[2], Z[1], S[2], S[3], Z[2]) / D;
  if (c2 < -0.3) return null;   // un câble pend, il ne fait pas le dos rond
  let haut = 0;
  for (const i of pts) { const s = ((p[3 * i] - mx) * u + (p[3 * i + 1] - my) * v) / 100; haut += (c0 + c1 * s + c2 * s * s - p[3 * i + 2]) ** 2 / n; }
  const s0 = (p[3 * a] - mx) * u + (p[3 * a + 1] - my) * v, s1 = (p[3 * b] - mx) * u + (p[3 * b + 1] - my) * v, m = Math.max(2, Math.ceil(Math.abs(s1 - s0) / 4)), ligne: number[] = [];
  for (let k = 0; k <= m; k++) { const s = s0 + ((s1 - s0) * k) / m, q = s / 100; ligne.push(mx + s * u, my + s * v, c0 + c1 * q + c2 * q * q); }
  return { plan: Math.sqrt(plan), haut: Math.sqrt(haut), creux: c2, ligne };
}
