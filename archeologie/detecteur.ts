// Le détecteur : il cherche, dans un carré de sol nu (une altitude par mètre), des formes fermées que
// la nature fait rarement seule : un talus, un fossé ou une butte qui fait le tour d'un point.
//
//   1. les vues          le même sol regardé de quatre façons : relief local (l'altitude moins le versant),
//                        courbure (bosse ou creux), ouverture (combien de ciel, combien de sol on voit d'un
//                        point) et pente. Une forme n'est nette que si plusieurs vues la montrent ;
//   2. le bruit          chaque mesure est comparée à celle des environs : un talus de 30 cm compte dans une
//                        forêt plate, pas dans un pierrier ;
//   3. les tours libres  autour de chaque centre possible, le chemin fermé qui suit le mieux la mesure
//                        (programmation dynamique en coordonnées polaires) ;
//   4. les quadrangles   des segments droits de talus ou de fossé, deux côtés parallèles, deux côtés qui les
//                        ferment, et des lignes qui s'arrêtent aux coins (sinon, c'est du parcellaire) ;
//   5. la note           la part du tour où la forme est nette, sa hauteur, et l'accord des vues.
//
// Aucun apprentissage, aucune dépendance : chaque note s'explique. Le code travaille sur une dalle (un
// morceau du carré et ses marges), pour que plusieurs fils se partagent le terrain (moteur.ts), et tourne
// tel quel dans Node (c'est ainsi qu'il a été mesuré sur des ouvrages connus, voir le README).

export type Forme = 'butte' | 'fosse' | 'talus';
/** Le plan de l'ouvrage : un rond (ou un ovale), un quadrangle, ou un tour libre. */
export type Plan = 'rond' | 'quadrangle' | 'libre';

export interface Anomalie {
  /** Centre, en mètres depuis le coin nord-ouest du carré (y vers le sud). */
  x: number; y: number;
  forme: Forme; plan: Plan;
  /** De 0 à 1. */
  note: number;
  /** Part du tour où la forme est nette, de 0 à 1. */
  fermeture: number;
  /** Diamètre équivalent (m) et hauteur médiane du talus, du fossé ou de la butte (m). */
  diametre: number; hauteur: number;
  /** Le tour, dans le même repère que le centre ; le premier point n'est pas répété. */
  contour: [number, number][];
  /** Ce que dit chaque vue du relief, de 0 à 1. */
  vues: { nom: string; valeur: number }[];
}

/** Un morceau du terrain : sa place dans le carré, et la partie où chercher des centres (le reste est marge). */
export interface Dalle { x0: number; y0: number; w: number; h: number; cx0: number; cy0: number; cx1: number; cy1: number }

const borne = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

// ---------------------------------------------------------------- lissage
/** Moyenne glissante de demi-largeur r, sur les lignes puis les colonnes ; trois passages valent une gaussienne. */
export function flou(src: Float32Array, w: number, h: number, r: number, passages = 3): Float32Array {
  let a = Float32Array.from(src), b = new Float32Array(src.length);
  const inv = 1 / (2 * r + 1), somme = new Float64Array(w);
  for (let p = 0; p < passages; p++) {
    for (let j = 0; j < h; j++) {
      const o = j * w;
      let s = a[o] * r;
      for (let i = 0; i <= r; i++) s += a[o + Math.min(w - 1, i)];
      for (let i = 0; i < w; i++) {
        b[o + i] = s * inv;
        s += a[o + (i + r + 1 < w ? i + r + 1 : w - 1)] - a[o + (i > r ? i - r : 0)];
      }
    }
    // Les colonnes, ligne à ligne : la mémoire se lit dans l'ordre.
    somme.fill(0);
    for (let j = -r; j <= r; j++) { const o = borne(j, 0, h - 1) * w; for (let i = 0; i < w; i++) somme[i] += b[o + i]; }
    for (let j = 0; j < h; j++) {
      const o = j * w, plus = Math.min(h - 1, j + r + 1) * w, moins = Math.max(0, j - r) * w;
      for (let i = 0; i < w; i++) { a[o + i] = somme[i] * inv; somme[i] += b[plus + i] - b[moins + i]; }
    }
  }
  return a;
}

/** Les trous (mer, bord du LiDAR) prennent l'altitude valable la plus proche : pas de fausse falaise. */
export function boucher(z: Float32Array, w: number, h = w): { z: Float32Array; vides: number } {
  let trous = 0;
  for (let k = 0; k < z.length; k++) if (z[k] !== z[k]) trous++;
  if (!trous) return { z, vides: 0 };
  const out = Float32Array.from(z), vides = trous / z.length;
  if (trous === z.length) return { z: out.fill(0), vides };
  const loin = new Float32Array(z.length);
  for (let k = 0; k < z.length; k++) loin[k] = z[k] === z[k] ? 0 : 1e9;
  const voir = (k: number, v: number) => { if (loin[v] + 1 < loin[k]) { loin[k] = loin[v] + 1; out[k] = out[v]; } };
  for (let tour = 0; tour < 2; tour++) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = j * w + i; if (i) voir(k, k - 1); if (j) voir(k, k - w); }
    for (let j = h - 1; j >= 0; j--) for (let i = w - 1; i >= 0; i--) { const k = j * w + i; if (i < w - 1) voir(k, k + 1); if (j < h - 1) voir(k, k + w); }
  }
  return { z: out, vides };
}

/** Le relief local (m) : ce qui dépasse, ou manque, par rapport au terrain lissé sur une cinquantaine de mètres. */
export function reliefLocal(z: Float32Array, w: number, h = w, rayon = 14): Float32Array {
  const large = flou(z, w, h, rayon), out = flou(z, w, h, 1, 1);
  for (let k = 0; k < out.length; k++) out[k] -= large[k];
  return out;
}

// ---------------------------------------------------------------- le grain de la végétation
const TRAIT = 4;   // demi-longueur (m) du trait qui doit tenir dans une bosse pour qu'elle reste

/**
 * Le MNT est déjà sans arbres, mais sous un couvert dense il garde des bosses de 2 à 5 m : souches, ronces,
 * buissons pris pour le sol. Une ouverture morphologique par des traits de 9 m, dans huit directions, les
 * rabote : une bosse où aucun trait ne tient disparaît ; un talus, long dans un sens au moins, reste entier.
 */
function nettoyer(z: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(z.length).fill(-1e9), creuse = new Float32Array(z.length);
  for (let d = 0; d < 8; d++) {
    const t = (d * Math.PI) / 8, o: number[] = [];
    for (let e = 1; e <= TRAIT; e++) o.push(Math.round(e * Math.sin(t)) * w + Math.round(e * Math.cos(t)));
    const [o1, o2, o3, o4] = o, m = TRAIT, m2 = 2 * TRAIT;
    for (let j = m; j < h - m; j++) for (let k = j * w + m, f = j * w + w - m; k < f; k++) {
      let v = z[k], q = z[k + o1]; if (q < v) v = q;
      q = z[k - o1]; if (q < v) v = q; q = z[k + o2]; if (q < v) v = q; q = z[k - o2]; if (q < v) v = q;
      q = z[k + o3]; if (q < v) v = q; q = z[k - o3]; if (q < v) v = q; q = z[k + o4]; if (q < v) v = q; q = z[k - o4]; if (q < v) v = q;
      creuse[k] = v;
    }
    for (let j = m2; j < h - m2; j++) for (let k = j * w + m2, f = j * w + w - m2; k < f; k++) {
      let v = creuse[k], q = creuse[k + o1]; if (q > v) v = q;
      q = creuse[k - o1]; if (q > v) v = q; q = creuse[k + o2]; if (q > v) v = q; q = creuse[k - o2]; if (q > v) v = q;
      q = creuse[k + o3]; if (q > v) v = q; q = creuse[k - o3]; if (q > v) v = q; q = creuse[k + o4]; if (q > v) v = q; q = creuse[k - o4]; if (q > v) v = q;
      if (v > out[k]) out[k] = v;
    }
  }
  for (let k = 0; k < z.length; k++) if (out[k] < -1e8) out[k] = z[k];
  return out;
}

// ---------------------------------------------------------------- les vues
interface Vues {
  w: number; h: number;
  z: Float32Array;                       // sol lissé sur 3 m
  gx: Float32Array; gy: Float32Array;    // pente du relief local
  // Courbure et ouverture rapportées au bruit des environs : 1 = bien plus fort que lui.
  xx: Float32Array; yy: Float32Array; xy: Float32Array; ouv: Float32Array;
  grain: Float32Array;                   // bosses isolées rabotées (m, moyenne locale)
}
const D = 5;           // la courbure se lit sur 2 × 5 m : la largeur d'un talus ou d'un fossé
const BORD = 8;        // rien à moins de 8 m d'un bord ou d'un trou

function regarder(brut: Float32Array, w: number, h: number): Vues {
  const { z: plein, vides } = boucher(brut, w, h), n = w * h;
  const propre = nettoyer(plein, w, h);
  // Le grain : ce que le nettoyage a raboté, en moyenne sur une vingtaine de mètres.
  const grain = new Float32Array(n);
  for (let k = 0; k < n; k++) grain[k] = plein[k] - propre[k];
  const z = flou(propre, w, h, 1, 2), large = flou(z, w, h, 22);
  const gx = new Float32Array(n), gy = new Float32Array(n);
  const xx = new Float32Array(n), yy = new Float32Array(n), xy = new Float32Array(n), ouv = new Float32Array(n);
  const l = large; for (let k = 0; k < n; k++) l[k] = z[k] - large[k];

  // Où rien ne se mesure : les bords et les abords des trous.
  let sain: Uint8Array | null = null;
  if (vides > 0) {
    const t = new Float32Array(n);
    for (let k = 0; k < n; k++) t[k] = brut[k] !== brut[k] ? 1 : 0;
    const f = flou(t, w, h, BORD, 1);
    sain = new Uint8Array(n);
    for (let k = 0; k < n; k++) sain[k] = f[k] > 1e-5 ? 0 : 1;
  }

  // L'ouverture : dans huit directions, l'angle du plus haut obstacle vers le ciel et vers le sol, jusqu'à 12 m.
  const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1]], pas = [3, 6, 9, 12];
  const bruitC = new Float32Array(n), bruitO = new Float32Array(n);
  for (let j = BORD; j < h - BORD; j++) for (let i = BORD; i < w - BORD; i++) {
    const k = j * w + i;
    if (sain && !sain[k]) continue;
    gx[k] = (l[k + 2] - l[k - 2]) / 4;
    gy[k] = (l[k + 2 * w] - l[k - 2 * w]) / 4;
    // En mètres : de combien le point dépasse la moyenne de ses voisins à 5 m, dans chaque direction.
    const a = xx[k] = l[k] - (l[k + D] + l[k - D]) / 2;
    const b = yy[k] = l[k] - (l[k + D * w] + l[k - D * w]) / 2;
    const c = xy[k] = -(l[k + D * w + D] - l[k - D * w + D] - l[k + D * w - D] + l[k - D * w - D]) / 4;
    bruitC[k] = Math.sqrt(a * a + b * b + c * c / 2);
  }
  const M = 13;
  for (let j = M; j < h - M; j++) for (let i = M; i < w - M; i++) {
    const k = j * w + i, z0 = z[k];
    if (sain && !sain[k]) continue;
    let s = 0;
    for (let d = 0; d < 4; d++) {
      const dx = dirs[d][0], dy = dirs[d][1], e = d & 1 ? 0.7071 : 1, o = dy * w + dx;
      let ha = -9, hb = -9, ba = 9, bb = 9;
      for (let q = 0; q < 4; q++) {
        const p = d & 1 ? Math.round(pas[q] * 0.7071) : pas[q], inv = e / p;
        const a = (z[k + o * p] - z0) * inv, b = (z[k - o * p] - z0) * inv;
        if (a > ha) ha = a; if (a < ba) ba = a;
        if (b > hb) hb = b; if (b < bb) bb = b;
      }
      s -= ha + ba + hb + bb;          // ciel dégagé et sol plus bas : positif (bosse) ; l'inverse : négatif (creux)
    }
    ouv[k] = s / 8;
    bruitO[k] = Math.abs(ouv[k]);
  }
  // Rapporté au bruit : la moyenne des environs sur ~120 m, entre un plancher (la précision du LiDAR) et un plafond.
  const fc = flou(bruitC, w, h, 30, 2), fo = flou(bruitO, w, h, 30, 2);
  for (let k = 0; k < n; k++) {
    const c = 1 / borne(3.4 * fc[k], 0.13, 0.62), o = 1 / borne(3.4 * fo[k], 0.035, 0.16);
    xx[k] *= c; yy[k] *= c; xy[k] *= c; ouv[k] *= o;
  }
  return { w, h, z, gx, gy, xx, yy, xy, ouv, grain: flou(grain, w, h, 7, 2) };
}

// ---------------------------------------------------------------- une forme candidate
/** Un tour échantillonné : des points et, pour chacun, la direction qui va vers le dehors. */
interface Tour { x: number; y: number; forme: Forme; plan: Plan; note: number; fermeture: number; diametre: number; hauteur: number; pts: number[]; vues: Anomalie['vues'] }

/** La mesure fondue d'un talus (signe 1) ou d'un fossé (signe -1) qui court perpendiculairement à (c, s). */
function crete(v: Vues, k: number, c: number, s: number, signe: number): number {
  const q = signe * (v.xx[k] * c * c + v.yy[k] * s * s + v.xy[k] * c * s), o = signe * v.ouv[k];
  const m = 0.7 * (q > 1 ? 1 : q) + 0.3 * (o > 1 ? 1 : o < 0 ? 0 : o);
  return m < 0.12 ? 0 : (m - 0.12) / 0.88;
}

export const DIRECTIONS = 48;
const COS = Array.from({ length: DIRECTIONS }, (_, a) => Math.cos((2 * Math.PI * a) / DIRECTIONS));
const SIN = Array.from({ length: DIRECTIONS }, (_, a) => Math.sin((2 * Math.PI * a) / DIRECTIONS));

interface Reglage { r0: number; r1: number; pasR: number; pasC: number; vite: number }
const REGLAGES: Record<Forme, Reglage> = {
  butte: { r0: 5, r1: 34, pasR: 1, pasC: 4, vite: 0.55 },
  fosse: { r0: 8, r1: 92, pasR: 2, pasC: 6, vite: 0.62 },
  talus: { r0: 8, r1: 92, pasR: 2, pasC: 6, vite: 0.62 },
};
const PENTE0 = 0.1, PENTE1 = 0.42;

/** Les tours libres d'une forme : ronds, ovales, enclos irréguliers. */
function toursLibres(v: Vues, d: Dalle, forme: Forme): Tour[] {
  const g = REGLAGES[forme], { w, h } = v;
  const nr = Math.floor((g.r1 - g.r0) / g.pasR) + 1, signe = forme === 'fosse' ? -1 : 1;
  const mesure = forme === 'butte'
    ? (k: number, c: number, s: number) => borne((-(v.gx[k] * c + v.gy[k] * s) - PENTE0) / (PENTE1 - PENTE0))
    : (k: number, c: number, s: number) => crete(v, k, c, s, signe);
  // Les rayons, en décalages d'indices.
  const dx = new Int32Array(DIRECTIONS * nr), dy = new Int32Array(DIRECTIONS * nr);
  for (let a = 0; a < DIRECTIONS; a++) for (let r = 0; r < nr; r++) {
    dx[a * nr + r] = Math.round((g.r0 + r * g.pasR) * COS[a]); dy[a * nr + r] = Math.round((g.r0 + r * g.pasR) * SIN[a]);
  }
  const i0 = Math.ceil((d.x0 + d.cx0) / g.pasC), i1 = Math.ceil((d.x0 + d.cx1) / g.pasC), j0 = Math.ceil((d.y0 + d.cy0) / g.pasC), j1 = Math.ceil((d.y0 + d.cy1) / g.pasC);
  const nc = i1 - i0, mc = j1 - j0;
  // D'abord vite : dans chaque direction la meilleure mesure, sans demander qu'elles se suivent.
  const vite = new Float32Array(nc * mc);
  for (let j = 0; j < mc; j++) for (let i = 0; i < nc; i++) {
    const cx = (i + i0) * g.pasC - d.x0, cy = (j + j0) * g.pasC - d.y0;
    let s = 0;
    const plafond = DIRECTIONS / 2;
    for (let a = 0, reste = plafond; a < DIRECTIONS; a += 2, reste--) {
      let b = 0;
      for (let r = a & 2 ? 1 : 0; r < nr; r += 2) {
        const e = a * nr + r, x = cx + dx[e], y = cy + dy[e];
        if (x < BORD || y < BORD || x >= w - BORD || y >= h - BORD) break;
        const m = mesure(y * w + x, COS[a], SIN[a]);
        if (m > b) { b = m; if (b >= 1) break; }
      }
      s += b;
      if (s + reste - 1 < g.vite * plafond) { s = 0; break; }   // plus aucune chance d'y arriver
    }
    vite[j * nc + i] = s / plafond;
  }
  // Puis bien : le tour fermé, là où le premier passage y croit.
  const out: Tour[] = [], carte = new Float32Array(DIRECTIONS * nr), dp = new Programme(nr, g);
  for (let j = 0; j < mc; j++) for (let i = 0; i < nc; i++) {
    const q = vite[j * nc + i];
    if (q < g.vite) continue;
    const cx = (i + i0) * g.pasC - d.x0, cy = (j + j0) * g.pasC - d.y0;
    for (let a = 0; a < DIRECTIONS; a++) for (let r = 0; r < nr; r++) {
      const e = a * nr + r, x = cx + dx[e], y = cy + dy[e];
      carte[e] = x < BORD || y < BORD || x >= w - BORD || y >= h - BORD ? 0 : mesure(y * w + x, COS[a], SIN[a]);
    }
    const t = dp.tour(carte);
    if (t.note < 0.45) continue;
    out.push(tourPolaire(cx, cy, forme, t.note, t.fermeture, dp.chemin.map((r) => g.r0 + r * g.pasR)));
  }
  return out;
}

/** Le chemin fermé le mieux noté dans une carte (direction, rayon) : programmation dynamique, deux tours pour fermer. */
class Programme {
  readonly chemin = new Array<number>(DIRECTIONS).fill(0);
  private cout: Float32Array; private avant: Int16Array; private peine: Float32Array; private portee: Int32Array;
  private nr: number; private g: Reglage;
  constructor(nr: number, g: Reglage) {
    this.nr = nr; this.g = g;
    this.cout = new Float32Array(2 * DIRECTIONS * nr); this.avant = new Int16Array(2 * DIRECTIONS * nr);
    // Un carré vu de son centre : le rayon change au plus d'à peu près un pas d'arc.
    this.peine = new Float32Array(nr * 9); this.portee = new Int32Array(nr);
    for (let r = 0; r < nr; r++) {
      const R = g.r0 + r * g.pasR;
      this.portee[r] = borne(Math.ceil((R * 2 * Math.PI) / DIRECTIONS / g.pasR), 1, 4);
      for (let q = -4; q <= 4; q++) { const e = (q * g.pasR) / R; this.peine[r * 9 + q + 4] = 6 * e * e + 0.15 * Math.abs(e); }
    }
  }
  tour(carte: Float32Array) {
    const { nr, g, cout, avant, peine, portee, chemin } = this, T = 2 * DIRECTIONS;
    for (let r = 0; r < nr; r++) cout[r] = carte[r];
    for (let t = 1; t < T; t++) {
      const a = (t % DIRECTIONS) * nr, p = (t - 1) * nr, o = t * nr;
      for (let r = 0; r < nr; r++) {
        const K = portee[r], q1 = Math.min(nr - 1, r + K);
        let mieux = -1e9, d = r;
        for (let q = Math.max(0, r - K); q <= q1; q++) {
          const c = cout[p + q] - peine[r * 9 + q - r + 4];
          if (c > mieux) { mieux = c; d = q; }
        }
        cout[o + r] = mieux + carte[a + r];
        avant[o + r] = d;
      }
    }
    let r = 0;
    for (let q = 1; q < nr; q++) if (cout[(T - 1) * nr + q] > cout[(T - 1) * nr + r]) r = q;
    for (let t = T - 1; t >= DIRECTIONS / 2; t--) {
      if (t < DIRECTIONS * 1.5) chemin[t % DIRECTIONS] = r;
      r = avant[t * nr + r];
    }
    let nets = 0, somme = 0, ecart = 0;
    for (let a = 0; a < DIRECTIONS; a++) {
      const m = carte[a * nr + chemin[a]];
      somme += m;
      if (m > 0.35) nets++;
      const R = g.r0 + chemin[a] * g.pasR, S = g.r0 + chemin[(a + 1) % DIRECTIONS] * g.pasR;
      ecart += Math.abs(R - S) / Math.min(R, S);
    }
    const fermeture = nets / DIRECTIONS;
    // La forme nette sur tout le tour, moins ce que le tracé a de tremblé (un carré reste sous 0,1).
    return { fermeture, note: Math.max(0, 0.5 * fermeture + 0.5 * (somme / DIRECTIONS) - 1.2 * Math.max(0, ecart / DIRECTIONS - 0.08)) };
  }
}

function tourPolaire(cx: number, cy: number, forme: Forme, note: number, fermeture: number, rayons: number[]): Tour {
  const pts: number[] = [];
  let x = 0, y = 0;
  for (let a = 0; a < DIRECTIONS; a++) { x += cx + rayons[a] * COS[a]; y += cy + rayons[a] * SIN[a]; }
  x /= DIRECTIONS; y /= DIRECTIONS;
  for (let a = 0; a < DIRECTIONS; a++) pts.push(cx + rayons[a] * COS[a], cy + rayons[a] * SIN[a], COS[a], SIN[a]);
  return { x, y, forme, plan: planDe(pts, x, y), note, fermeture, diametre: 2 * Math.sqrt(aire(pts) / Math.PI), hauteur: 0, pts, vues: [] };
}

function aire(p: number[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i += 4) { const j = (i + 4) % p.length; s += p[i] * p[j + 1] - p[j] * p[i + 1]; }
  return Math.abs(s) / 2;
}

/** Rond ou ovale si le tour colle à l'ellipse de mêmes moments (un carré s'en écarte de plus de 10 %). */
function planDe(p: number[], x: number, y: number): Plan {
  let a = 0, b = 0, c = 0;
  const n = p.length / 4;
  for (let i = 0; i < p.length; i += 4) { const u = p[i] - x, v = p[i + 1] - y; a += u * u / n; b += v * v / n; c += u * v / n; }
  const det = a * b - c * c;
  if (det <= 0) return 'libre';
  let e = 0;
  for (let i = 0; i < p.length; i += 4) {
    const u = p[i] - x, v = p[i + 1] - y, r = Math.sqrt((b * u * u - 2 * c * u * v + a * v * v) / det / 2);
    e += (r - 1) ** 2 / n;
  }
  return Math.sqrt(e) < 0.085 && Math.min(a, b) / Math.max(a, b) > 0.35 ? 'rond' : 'libre';
}

// ---------------------------------------------------------------- les quadrangles
const M2 = 2;                         // une maille de 2 m suffit pour des côtés de 30 m et plus
const COTE_MIN = 28, COTE_MAX = 220;
const ANGLES = 20;                    // un quart de tour en 20 pas de 4,5°

interface Segment { v: number; u0: number; u1: number; force: number }

/**
 * Pour chaque orientation, la dalle est tournée : les côtés deviennent des lignes et des colonnes, et des
 * sommes cumulées disent d'un coup la part nette de n'importe quel côté.
 */
function quadrangles(v: Vues, d: Dalle): Tour[] {
  const { w, h } = v, out: Tour[] = [];
  const N = Math.ceil(Math.hypot(w, h) / M2) | 1, mid = N / 2;
  const L = new Float32Array(N * N), C = new Float32Array(N * N);     // mesure signée des lignes, des colonnes
  const SL = new Float32Array((N + 1) * N), SC = new Float32Array((N + 1) * N);
  for (let t = 0; t < ANGLES; t++) {
    const th = (t * Math.PI) / 2 / ANGLES, c = Math.cos(th), s = Math.sin(th);
    L.fill(0); C.fill(0);
    for (let q = 0; q < N; q++) for (let p = 0; p < N; p++) {
      const u = (p + 0.5 - mid) * M2, r = (q + 0.5 - mid) * M2;
      const x = Math.round(w / 2 + u * c - r * s), y = Math.round(h / 2 + u * s + r * c);
      if (x < BORD || y < BORD || x >= w - BORD || y >= h - BORD) continue;
      const k = y * w + x, a = v.xx[k], b = v.yy[k], e = v.xy[k], o = v.ouv[k];
      const ligne = a * s * s + b * c * c - e * s * c, col = a * c * c + b * s * s + e * s * c;
      const oo = borne(o, -1, 1) * 0.3, f = q * N + p;
      const ml = 0.7 * borne(ligne, -1, 1) + (oo * ligne > 0 ? oo : 0), mc = 0.7 * borne(col, -1, 1) + (oo * col > 0 ? oo : 0);
      L[f] = Math.abs(ml) < 0.12 ? 0 : ml; C[f] = Math.abs(mc) < 0.12 ? 0 : mc;
    }
    for (const signe of [1, -1]) {
      // Tolérance de 2 m de part et d'autre : un côté n'est jamais tout à fait droit.
      for (let q = 0; q < N; q++) {
        SL[q * (N + 1)] = 0;
        for (let p = 0; p < N; p++) {
          const f = q * N + p;
          SL[q * (N + 1) + p + 1] = SL[q * (N + 1) + p] + net(signe * L[f], q ? signe * L[f - N] : 0, q < N - 1 ? signe * L[f + N] : 0);
        }
      }
      for (let p = 0; p < N; p++) {
        SC[p * (N + 1)] = 0;
        for (let q = 0; q < N; q++) {
          const f = q * N + p;
          SC[p * (N + 1) + q + 1] = SC[p * (N + 1) + q] + net(signe * C[f], p ? signe * C[f - 1] : 0, p < N - 1 ? signe * C[f + 1] : 0);
        }
      }
      const part = (S: Float32Array, i: number, a: number, b: number) => {
        if (i < 0 || i >= N) return 0;
        const e = a < 0 ? 0 : a, f = b > N ? N : b;
        return f <= e ? 0 : (S[i * (N + 1) + f] - S[i * (N + 1) + e]) / (b - a);
      };
      const lignes = segments(SL, N);
      for (let i = 0; i < lignes.length; i++) for (let j = 0; j < lignes.length; j++) {
        const A = lignes[i], B = lignes[j], H = B.v - A.v;
        if (H * M2 < COTE_MIN) continue;
        if (H * M2 > COTE_MAX) break;               // les segments sont rangés par v
        const a = Math.max(A.u0, B.u0), b = Math.min(A.u1, B.u1);
        if ((b - a) * M2 < COTE_MIN * 0.6) continue;
        // Les deux côtés qui ferment, au plus net, près des bouts.
        const g = meilleur(SC, part, Math.min(A.u0, B.u0) - 5, a + 6, A.v, B.v), f = meilleur(SC, part, b - 6, Math.max(A.u1, B.u1) + 5, A.v, B.v);
        if (g.part < 0.42 || f.part < 0.42) continue;
        const W = f.i - g.i;
        if (W * M2 < COTE_MIN || W * M2 > COTE_MAX || W > 3 * H || H > 3 * W) continue;
        const haut = part(SL, A.v, g.i, f.i), bas = part(SL, B.v, g.i, f.i), pire = Math.min(haut, bas, g.part, f.part);
        if (pire < 0.42) continue;
        const moyen = ((haut + bas) * W + (g.part + f.part) * H) / (2 * (W + H));
        // Un enclos s'arrête à ses coins ; une limite de parcelle continue.
        const E = 9, z = 2;
        const suite = (part(SL, A.v, g.i - z - E, g.i - z) + part(SL, A.v, f.i + z, f.i + z + E) + part(SL, B.v, g.i - z - E, g.i - z) + part(SL, B.v, f.i + z, f.i + z + E)
          + part(SC, g.i, A.v - z - E, A.v - z) + part(SC, g.i, B.v + z, B.v + z + E) + part(SC, f.i, A.v - z - E, A.v - z) + part(SC, f.i, B.v + z, B.v + z + E)) / 8;
        const note = 0.75 * moyen + 0.25 * pire - 0.9 * Math.max(0, suite - 0.12);
        if (note < 0.45) continue;
        const cu = ((g.i + f.i + 1) / 2 - mid) * M2, cv = ((A.v + B.v + 1) / 2 - mid) * M2;
        const x = w / 2 + cu * c - cv * s, y = h / 2 + cu * s + cv * c;
        if (x < d.cx0 || y < d.cy0 || x >= d.cx1 || y >= d.cy1) continue;
        const coin = (p: number, q: number): [number, number] => { const m = (p + 0.5 - mid) * M2, r = (q + 0.5 - mid) * M2; return [w / 2 + m * c - r * s, h / 2 + m * s + r * c]; };
        out.push(quadrangle([coin(g.i, A.v), coin(f.i, A.v), coin(f.i, B.v), coin(g.i, B.v)], signe > 0 ? 'talus' : 'fosse', note, moyen));
      }
    }
  }
  return out;
}

const net = (a: number, b: number, c: number) => { const m = a > b ? (a > c ? a : c) : b > c ? b : c; return m <= 0.2 ? 0 : m >= 0.55 ? 1 : (m - 0.2) / 0.35; };

function meilleur(S: Float32Array, part: (S: Float32Array, i: number, a: number, b: number) => number, i0: number, i1: number, a: number, b: number) {
  let i = i0, m = -1;
  for (let q = i0; q <= i1; q++) { const p = part(S, q, a, b); if (p > m) { m = p; i = q; } }
  return { i, part: m };
}

/** Les segments nets de chaque ligne : des suites qui tolèrent une brèche (une entrée), au plus fort d'abord. */
function segments(S: Float32Array, N: number): Segment[] {
  const tous: Segment[] = [], min = (COTE_MIN * 0.6) / M2, BRECHE = 5;
  for (let v = 0; v < N; v++) {
    const o = v * (N + 1);
    if (S[o + N] < min * 0.6) continue;
    let debut = -1, fin = -1;
    for (let u = 0; u <= N; u++) {
      const m = u < N ? S[o + u + 1] - S[o + u] : 0;
      if (m > 0.3) { if (debut < 0) debut = u; fin = u + 1; }
      else if (debut >= 0 && (u - fin >= BRECHE || u === N)) {
        const force = S[o + fin] - S[o + debut];
        if (fin - debut >= min && force > 0.55 * (fin - debut)) tous.push({ v, u0: debut, u1: fin, force });
        debut = -1;
      }
    }
  }
  tous.sort((a, b) => b.force - a.force);
  const gardes: Segment[] = [];
  for (const a of tous) {
    if (gardes.length >= 260) break;
    if (!gardes.some((b) => Math.abs(a.v - b.v) <= 3 && Math.min(a.u1, b.u1) - Math.max(a.u0, b.u0) > 0.5 * (a.u1 - a.u0))) gardes.push(a);
  }
  return gardes.sort((a, b) => a.v - b.v);
}

function quadrangle(coins: [number, number][], forme: Forme, note: number, fermeture: number): Tour {
  const x = coins.reduce((s, p) => s + p[0], 0) / 4, y = coins.reduce((s, p) => s + p[1], 0) / 4, pts: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = coins[i], [bx, by] = coins[(i + 1) % 4], l = Math.hypot(bx - ax, by - ay), n = Math.max(6, Math.round(l / 4));
    let nx = (by - ay) / l, ny = -(bx - ax) / l;
    if (nx * (ax - x) + ny * (ay - y) < 0) { nx = -nx; ny = -ny; }
    for (let q = 0; q < n; q++) pts.push(ax + ((bx - ax) * q) / n, ay + ((by - ay) * q) / n, nx, ny);
  }
  return { x, y, forme, plan: 'quadrangle', note, fermeture, diametre: 2 * Math.sqrt(aire(pts) / Math.PI), hauteur: 0, pts, vues: [] };
}

// ---------------------------------------------------------------- la note
/** Pèse un tour : sa hauteur, son accord entre les vues, et ce qui l'entoure. */
function peser(v: Vues, t: Tour) {
  const { w, h, z } = v, n = t.pts.length / 4, signe = t.forme === 'fosse' ? -1 : 1;
  const lire = (i: number, e: number) => {
    const x = Math.round(t.pts[i * 4] + e * t.pts[i * 4 + 2]), y = Math.round(t.pts[i * 4 + 1] + e * t.pts[i * 4 + 3]);
    return x < 0 || y < 0 || x >= w || y >= h ? NaN : z[y * w + x];
  };
  const hauteurs: number[] = [];
  let courbure = 0, ouverture = 0, pente = 0, relief = 0, flanc = 0, agitation = 0, ka = 0, dedans = 0, dehors = 0;
  for (let i = 0; i < n; i++) {
    const nx = t.pts[i * 4 + 2], ny = t.pts[i * 4 + 3];
    const loin = Math.hypot(t.pts[i * 4] - t.x, t.pts[i * 4 + 1] - t.y), k = Math.round(t.pts[i * 4 + 1]) * w + Math.round(t.pts[i * 4]);
    let hh: number;
    if (t.forme === 'butte') {
      hh = lire(i, -Math.min(7, loin)) - lire(i, 7);
      const p = -(v.gx[k] * nx + v.gy[k] * ny);
      pente += borne(p / PENTE1) / n;
      ouverture += borne(0.5 + (v.ouv[clef(t, i, -5, w, h)] - v.ouv[clef(t, i, 6, w, h)]) / 2) / n;
      courbure += borne(0.5 + (iso(v, clef(t, i, -5, w, h)) - iso(v, clef(t, i, 6, w, h))) / 2) / n;
    } else {
      hh = signe * (lire(i, 0) - (lire(i, -6) + lire(i, 6)) / 2);
      courbure += borne(signe * (v.xx[k] * nx * nx + v.yy[k] * ny * ny + v.xy[k] * nx * ny)) / n;
      ouverture += borne(signe * v.ouv[k]) / n;
      pente += borne((Math.abs(lire(i, -3) - lire(i, 0)) + Math.abs(lire(i, 3) - lire(i, 0))) / 6 / 0.14) / n || 0;
    }
    if (hh === hh) hauteurs.push(hh);
    relief += (hh > 0.12 ? 1 : 0) / n;
    flanc += Math.abs(lire(i, -2) - lire(i, 2)) / 4 / n || 0;
    for (let e = 12; e < 40; e += 7) { const q = Math.abs(lire(i, e) - lire(i, e + 4)) / 4; if (q === q) { agitation += q; ka++; } }
    const a = lire(i, -0.6 * loin), b = lire(i, 10);
    if (a === a && b === b) { dedans += a; dehors += b; }
  }
  hauteurs.sort((a, b) => a - b);
  t.hauteur = Math.max(0, hauteurs[hauteurs.length >> 1] ?? 0);
  agitation /= Math.max(1, ka); dedans /= n; dehors /= n;
  t.vues = [{ nom: 'Relief local', valeur: relief }, { nom: 'Courbure', valeur: courbure }, { nom: 'Ouverture', valeur: ouverture }, { nom: 'Pente', valeur: pente }];
  // « Sol net » : la part du relief du tour qui ne doit rien aux bosses isolées de la végétation.
  let g = 0;
  for (let i = 0; i < n; i++) g += v.grain[clef(t, i, 0, w, h)] / n;
  const solNet = 1 - borne((g / Math.max(0.15, t.hauteur) - 0.01) / 0.06);
  t.vues.push({ nom: 'Sol net', valeur: solNet });
  t.note *= 0.6 + 0.4 * solNet;
  const accord = 0.75 + 0.25 * borne((relief + courbure + ouverture + pente) / 4 / 0.7);
  if (t.forme === 'butte') {
    // Une butte faite de main d'homme se détache d'un terrain calme ; un piton parmi les rochers, non.
    const detache = borne((flanc / Math.max(0.05, agitation) - 1.2) / 1.6);
    // Et elle domine de tous les côtés : une bosse au bord d'une falaise se raccorde au plateau.
    const partout = borne((hauteurs[Math.floor(hauteurs.length * 0.2)] ?? 0) / Math.max(0.3, 0.3 * t.hauteur));
    t.note *= accord * (0.45 + 0.55 * borne((t.hauteur - 0.8) / 3)) * (0.3 + 0.7 * detache) * (0.45 + 0.55 * partout);
    return;
  }
  // Un creux de versant ou un confluent : le tour penche, et il n'est relevé que d'un côté.
  let deux = 0;
  for (let i = 0; i < n; i++) { const a = signe * (lire(i, 0) - lire(i, -7)), b = signe * (lire(i, 0) - lire(i, 7)); if (a > 0.1 && b > 0.1) deux += 1 / n; }
  const versant = borne((penchant(t, lire) - 0.08) / 0.2) * (1 - borne(deux / 0.6));
  const trou = borne((dehors - dedans) / Math.max(0.5, t.hauteur) - 0.5);          // carrière, mare, trou d'obus
  const petit = borne((26 - t.diametre) / 12);
  const calme = 1 - 0.55 * borne((agitation - 0.16) / 0.2);                         // rochers et ravines
  // Un quadrangle fermé et droit se passe de hauteur ; un tour libre, moins.
  const haut = t.plan === 'quadrangle' ? 0.72 + 0.28 * borne((t.hauteur - 0.15) / 0.5) : 0.4 + 0.5 * borne((t.hauteur - 0.2) / 0.8);
  t.note *= accord * calme * haut * (1 - 0.5 * versant) * (1 - 0.45 * trou) * (1 - 0.35 * petit);
}
/** La pente (m/m) du plan qui passe au mieux par le tour. */
function penchant(t: Tour, lire: (i: number, e: number) => number): number {
  const n = t.pts.length / 4;
  let a = 0, b = 0, c = 0, d = 0, e = 0, mu = 0, mv = 0, mz = 0, k = 0;
  for (let i = 0; i < n; i++) { const q = lire(i, 0); if (q === q) { mu += t.pts[i * 4]; mv += t.pts[i * 4 + 1]; mz += q; k++; } }
  if (k < 3) return 0;
  mu /= k; mv /= k; mz /= k;
  for (let i = 0; i < n; i++) {
    const q = lire(i, 0), u = t.pts[i * 4] - mu, v = t.pts[i * 4 + 1] - mv;
    if (q === q) { a += u * u; b += v * v; c += u * v; d += u * (q - mz); e += v * (q - mz); }
  }
  const det = a * b - c * c;
  return det > 0 ? Math.hypot(d * b - e * c, e * a - d * c) / det : 0;
}
const iso = (v: Vues, k: number) => (v.xx[k] + v.yy[k]) / 2;
function clef(t: Tour, i: number, e: number, w: number, h: number): number {
  const x = borne(Math.round(t.pts[i * 4] + e * t.pts[i * 4 + 2]), 0, w - 1), y = borne(Math.round(t.pts[i * 4 + 1] + e * t.pts[i * 4 + 3]), 0, h - 1);
  return y * w + x;
}

// ---------------------------------------------------------------- une dalle
/** Un même anneau se voit depuis plusieurs centres : le mieux noté reste. */
function trier(l: Tour[]): Tour[] {
  const out: Tour[] = [];
  l.sort((a, b) => b.note - a.note);
  for (const a of l) if (!out.some((b) => b.forme === a.forme && Math.hypot(a.x - b.x, a.y - b.y) < Math.max(10, 0.4 * Math.max(a.diametre, b.diametre)))) out.push(a);
  return out;
}

/** Cherche les formes dont le centre est dans la partie utile de la dalle. `brut` : ses altitudes, marges comprises. */
export function chercher(brut: Float32Array, d: Dalle, avancer: (part: number) => void = () => {}): Anomalie[] {
  const v = regarder(brut, d.w, d.h);
  avancer(0.25);
  const tous: Tour[] = [];
  (['butte', 'fosse', 'talus'] as Forme[]).forEach((f, i) => { tous.push(...trier(toursLibres(v, d, f))); avancer(0.25 + 0.18 * (i + 1)); });
  tous.push(...trier(quadrangles(v, d)));
  for (const t of tous) peser(v, t);
  avancer(1);
  return tous.filter((t) => t.note > 0.2).map(({ pts, ...t }) => {
    const contour: [number, number][] = [];
    for (let i = 0; i < pts.length; i += 4) contour.push([pts[i] + d.x0, pts[i + 1] + d.y0]);
    return { ...t, x: t.x + d.x0, y: t.y + d.y0, contour };
  });
}

// ---------------------------------------------------------------- tout ensemble
/** Marge autour de la partie utile : le plus long rayon, et ce qu'il faut au lissage. */
export const MARGE = 190;

/** Partage le carré en `fils` dalles, marges comprises. */
export function partager(n: number, fils: number): Dalle[] {
  const ny = Math.max(1, Math.round(Math.sqrt(fils))), nx = Math.max(1, Math.ceil(fils / ny)), out: Dalle[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = Math.round((i * n) / nx), b = Math.round(((i + 1) * n) / nx), c = Math.round((j * n) / ny), e = Math.round(((j + 1) * n) / ny);
    const x0 = Math.max(0, a - MARGE), y0 = Math.max(0, c - MARGE), x1 = Math.min(n, b + MARGE), y1 = Math.min(n, e + MARGE);
    out.push({ x0, y0, w: x1 - x0, h: y1 - y0, cx0: a - x0, cy0: c - y0, cx1: b - x0, cy1: e - y0 });
  }
  return out;
}

export function decouper(z: Float32Array, n: number, d: Dalle): Float32Array {
  const out = new Float32Array(d.w * d.h);
  for (let j = 0; j < d.h; j++) out.set(z.subarray((d.y0 + j) * n + d.x0, (d.y0 + j) * n + d.x0 + d.w), j * d.w);
  return out;
}

/** Part des points de `a` à moins de `ecart` mètres du tour de `b`. */
function longe(a: Anomalie, b: Anomalie, ecart: number): number {
  let k = 0;
  for (const p of a.contour) if (b.contour.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < ecart)) k++;
  return k / a.contour.length;
}

/** Réunit ce que les dalles ont trouvé : une motte et son fossé, un talus et le fossé qui le borde ne font qu'une piste. */
export function reunir(liste: Anomalie[]): Anomalie[] {
  const out: Anomalie[] = [], vues = new Map<Anomalie, Set<Forme>>();
  for (const a of [...liste].sort((p, q) => q.note - p.note)) {
    const b = out.find((o) => {
      const e = Math.hypot(o.x - a.x, o.y - a.y), g = Math.max(o.diametre, a.diametre), p = Math.min(o.diametre, a.diametre);
      if (e < 0.3 * g + 4 && p > 0.45 * g) return true;                                      // le même ouvrage
      if (a.forme === o.forme && e < Math.max(12, 0.4 * g)) return true;
      return a.diametre < o.diametre && !(a.forme === 'butte' && a.hauteur > 2.2) && e < 0.6 * o.diametre + 0.5 * a.diametre && longe(a, o, 9) > 0.3;
    });
    if (!b) { const c = { ...a }; out.push(c); vues.set(c, new Set([a.forme])); continue; }
    const dit = vues.get(b)!;
    if (!dit.has(a.forme) && a.diametre > 0.45 * b.diametre && Math.hypot(b.x - a.x, b.y - a.y) < 0.3 * Math.max(a.diametre, b.diametre) + 4) {
      dit.add(a.forme);
      const note = b.note + 0.3 * a.note * (1 - b.note);
      // Une motte dans son fossé : c'est la motte qui nomme l'ensemble.
      if (a.forme === 'butte' && a.hauteur > 2.2 && a.note > 0.7 * b.note) Object.assign(b, a);
      b.note = note;
    }
  }
  // Une petite forme mieux notée, mais collée au tour d'un grand ouvrage, n'en est qu'un morceau.
  return out.filter((a) => (a.forme === 'butte' && a.hauteur > 2.2) || vues.get(a)!.size > 1 || !out.some((b) => b.note > 0.5 && b.note > 0.7 * a.note && b.diametre > 1.8 * a.diametre
    && Math.hypot(a.x - b.x, a.y - b.y) < 0.6 * b.diametre + 0.5 * a.diametre && longe(a, b, 9) > 0.3))
    .map((a) => ({ ...a, note: Math.min(1, a.note) })).sort((p, q) => q.note - p.note);
}

/** Tout le carré dans un seul fil : pour Node, et quand les workers manquent. */
export function detecter(z: Float32Array, n: number, avancer?: (part: number) => void): Anomalie[] {
  return reunir(chercher(z, { x0: 0, y0: 0, w: n, h: n, cx0: 0, cy0: 0, cx1: n, cy1: n }, avancer));
}
