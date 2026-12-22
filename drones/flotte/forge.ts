// La forge : de quoi modeler un drone en code, sans fichier ni logiciel. Repère du drone : +x à droite,
// +y vers l'avant, +z vers le haut, en mètres. Toutes les pièces ont des faces vers l'extérieur (sens
// trigonométrique vu de dehors), même dans un miroir.

import type { Maillage, Materiau, Rotor, V2, V3 } from '../types';

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Une transformation affine : colonnes x, y, z puis translation. */
type Mat = [V3, V3, V3, V3];
const ID: Mat = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 0]];
const point = (m: Mat, p: V3): V3 => add(add(add(mul(m[0], p[0]), mul(m[1], p[1])), mul(m[2], p[2])), m[3]);
const vecteur = (m: Mat, p: V3): V3 => add(add(mul(m[0], p[0]), mul(m[1], p[1])), mul(m[2], p[2]));
const compose = (a: Mat, b: Mat): Mat => [vecteur(a, b[0]), vecteur(a, b[1]), vecteur(a, b[2]), point(a, b[3])];
const det = (m: Mat) => dot(m[0], cross(m[1], m[2]));

export interface Pose { a?: V3; /** Rotations en degrés, appliquées autour de x, puis y, puis z. */ tourne?: V3; echelle?: number | V3 }

function matrice(p: Pose): Mat {
  const [rx, ry, rz] = (p.tourne ?? [0, 0, 0]).map((d) => (d * Math.PI) / 180);
  const s = typeof p.echelle === 'number' ? [p.echelle, p.echelle, p.echelle] : p.echelle ?? [1, 1, 1];
  const f = (v: V3): V3 => {
    let [x, y, z] = v;
    [y, z] = [y * Math.cos(rx) - z * Math.sin(rx), y * Math.sin(rx) + z * Math.cos(rx)];
    [x, z] = [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)];
    [x, y] = [x * Math.cos(rz) - y * Math.sin(rz), x * Math.sin(rz) + y * Math.cos(rz)];
    return [x, y, z];
  };
  return [f([s[0], 0, 0]), f([0, s[1], 0]), f([0, 0, s[2]]), p.a ?? [0, 0, 0]];
}

export class Forge {
  private pos: number[] = []; private nor: number[] = []; private mat: number[] = []; private idx: number[] = [];
  private pile: Mat[] = [ID];
  private materiaux: Materiau[] = [];
  private rotors: Rotor[] = [];
  private feux: Maillage['feux'] = [];
  private oeil: V3 = [0, 0, 0]; private laser: V3 = [0, 0, 0];

  /** Déclare un matériau ; rend son rang, à donner aux pièces. */
  materiau(m: Materiau) { return this.materiaux.push(m) - 1; }

  private get m() { return this.pile[this.pile.length - 1]; }
  /** Tout ce que `f` pose est placé dans ce repère. */
  dans(p: Pose, f: () => void) { this.pile.push(compose(this.m, matrice(p))); f(); this.pile.pop(); }
  /** Pose `f` telle quelle, puis en miroir gauche-droite (x → -x). `cote` vaut 1 puis -1. */
  symetrie(f: (cote: 1 | -1) => void) {
    f(1);
    this.pile.push(compose(this.m, [[-1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 0]]));
    f(-1);
    this.pile.pop();
  }

  private sommet(p: V3, n: V3, mat: number) {
    this.pos.push(...point(this.m, p));
    // Normale par la cotransposée : juste même sous une échelle non uniforme.
    const m = this.m, c: Mat = [cross(m[1], m[2]), cross(m[2], m[0]), cross(m[0], m[1]), [0, 0, 0]], s = Math.sign(det(m)) || 1;
    this.nor.push(...norm(mul(vecteur(c, n), s)));
    this.mat.push(mat);
    return this.pos.length / 3 - 1;
  }
  private face(a: number, b: number, c: number) { if (det(this.m) < 0) this.idx.push(a, c, b); else this.idx.push(a, b, c); }

  /** Un triangle ou un quadrilatère plat (sens trigonométrique vu de dehors). */
  plat(pts: V3[], mat: number) {
    const n = norm(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0]))), v = pts.map((p) => this.sommet(p, n, mat));
    for (let i = 2; i < v.length; i++) this.face(v[0], v[i - 1], v[i]);
  }

  /** Une nappe lisse entre anneaux de même nombre de points, chacun en sens trigonométrique vu depuis la FIN (dernier anneau vers l'extérieur). */
  loft(anneaux: V3[][], mat: number, o: { ferme?: boolean; bouts?: boolean } = {}) {
    const ferme = o.ferme ?? true, n = anneaux[0].length, r = anneaux.length;
    const P = (i: number, j: number) => anneaux[Math.max(0, Math.min(r - 1, i))][ferme ? (j + n) % n : Math.max(0, Math.min(n - 1, j))];
    const ids: number[][] = [];
    for (let i = 0; i < r; i++) {
      ids.push([]);
      for (let j = 0; j < n; j++) {
        let nn = cross(sub(P(i, j + 1), P(i, j - 1)), sub(P(i + 1, j), P(i - 1, j)));
        if (Math.hypot(...nn) < 1e-12) { const a = anneaux[Math.max(0, i - 1)][0], b = anneaux[Math.min(r - 1, i + 1)][0]; nn = i === 0 ? sub(a, b) : sub(b, a); }
        ids[i].push(this.sommet(P(i, j), nn, mat));
      }
    }
    for (let i = 0; i + 1 < r; i++) for (let j = 0; j < (ferme ? n : n - 1); j++) {
      const k = (j + 1) % n;
      this.face(ids[i][j], ids[i][k], ids[i + 1][k]); this.face(ids[i][j], ids[i + 1][k], ids[i + 1][j]);
    }
    if (o.bouts ?? true) for (const [a, sens] of [[anneaux[0], -1], [anneaux[r - 1], 1]] as [V3[], number][]) {
      const c = mul(a.reduce(add, [0, 0, 0] as V3), 1 / n);
      let nn: V3 = [0, 0, 0];
      for (let j = 0; j < n; j++) nn = add(nn, cross(sub(a[j], c), sub(a[(j + 1) % n], c)));
      if (Math.hypot(...nn) < 1e-12) continue;
      nn = norm(mul(nn, sens));
      const ic = this.sommet(c, nn, mat), v = a.map((p) => this.sommet(p, nn, mat));
      for (let j = 0; j < n; j++) { const k = (j + 1) % n; if (sens > 0) this.face(ic, v[j], v[k]); else this.face(ic, v[k], v[j]); }
    }
  }

  /** Forme de révolution de `a` vers `b` : profil [position 0..1 le long de ab, rayon]. Un même point répété fait une arête vive. */
  revolution(a: V3, b: V3, profil: V2[], mat: number, cotes = 24) {
    const axe = sub(b, a), u = norm(axe), x = norm(cross(Math.abs(u[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1], u)), y = cross(u, x);
    const anneau = ([t, r]: V2) => Array.from({ length: cotes }, (_, j): V3 => {
      const w = (j / cotes) * 2 * Math.PI;
      return add(add(a, mul(axe, t)), add(mul(x, r * Math.cos(w)), mul(y, r * Math.sin(w))));
    });
    // Coupé aux arêtes vives, pour des normales franches.
    let lot: V2[] = [];
    const vider = (dernier: boolean, premier: boolean) => { if (lot.length > 1) this.loft(lot.map(anneau), mat, { bouts: false }); if (premier || dernier) lot = []; };
    const vif = (p: V2, q: V2) => p[0] === q[0] && p[1] === q[1];
    const debut = profil[0], fin = profil[profil.length - 1];
    for (const p of profil) { if (lot.length && vif(lot[lot.length - 1], p)) { vider(true, true); } lot.push(p); }
    vider(true, false);
    if (debut[1] > 1e-6) this.loft([anneau(debut), anneau(debut)], mat, { bouts: true });
    if (fin[1] > 1e-6) this.loft([anneau(fin), anneau(fin)], mat, { bouts: true });
  }

  /** Cylindre plein aux arêtes adoucies. */
  cylindre(a: V3, b: V3, rayon: number, mat: number, cotes = 20, chanfrein = 0.12) {
    const l = Math.hypot(...sub(b, a)), c = Math.min(rayon * chanfrein, l / 3) / l, r = rayon * (1 - chanfrein);
    this.revolution(a, b, [[0, r], [0, r], [c, rayon], [c, rayon], [1 - c, rayon], [1 - c, rayon], [1, r]], mat, cotes);
  }

  /** Tube (bras, patin, câble) le long d'un chemin ; `rayon` constant ou un par point ; `aplati` écrase la section (x, y). */
  tube(chemin: V3[], rayon: number | number[], mat: number, cotes = 14, aplati: V2 = [1, 1]) {
    const anneaux: V3[][] = [];
    let ref: V3 | null = null;
    chemin.forEach((p, i) => {
      const t = norm(sub(chemin[Math.min(chemin.length - 1, i + 1)], chemin[Math.max(0, i - 1)]));
      const base: V3 = ref ?? (Math.abs(t[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1]);
      const x = norm(cross(base, t)), y = cross(t, x);
      ref = y;
      const r = typeof rayon === 'number' ? rayon : rayon[i];
      anneaux.push(Array.from({ length: cotes }, (_, j) => {
        const w = (j / cotes) * 2 * Math.PI;
        return add(p, add(mul(x, r * aplati[0] * Math.cos(w)), mul(y, r * aplati[1] * Math.sin(w))));
      }));
    });
    this.loft(anneaux, mat);
  }

  /**
   * Galet : superellipsoïde, la forme des coques. `carre` = 1 ellipsoïde, 0,3 presque une boîte aux bords
   * ronds ; deux valeurs pour la coupe vue de dessus et la coupe de profil.
   */
  galet(centre: V3, taille: V3, mat: number, carre: number | V2 = 0.5, finesse = 28) {
    const [e2, e1] = typeof carre === 'number' ? [carre, carre] : carre;
    const p = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e;
    const anneaux: V3[][] = [], n = finesse, r = Math.max(8, Math.round(finesse / 1.6));
    for (let i = 0; i <= r; i++) {
      const f = -Math.PI / 2 + (Math.PI * i) / r;
      anneaux.push(Array.from({ length: n }, (_, j) => {
        const w = (j / n) * 2 * Math.PI, c = p(Math.cos(f), e1);
        return [centre[0] + (taille[0] / 2) * c * p(Math.cos(w), e2), centre[1] + (taille[1] / 2) * c * p(Math.sin(w), e2), centre[2] + (taille[2] / 2) * p(Math.sin(f), e1)] as V3;
      }));
    }
    this.loft(anneaux, mat, { bouts: false });
  }

  /** Boîte aux arêtes chanfreinées. */
  boite(centre: V3, taille: V3, mat: number, chanfrein = Math.min(...taille) * 0.12) {
    const h = mul(taille, 0.5), c = Math.min(chanfrein, ...h.map((v) => v * 0.98)), S = [-1, 1];
    // Un coin = trois sommets, un par axe où il touche sa face.
    const q = (sx: number, sy: number, sz: number, axe: number): V3 => {
      const s = [sx, sy, sz];
      return [0, 1, 2].map((i) => centre[i] + s[i] * (i === axe ? h[i] : h[i] - c)) as V3;
    };
    const dehors = (pts: V3[]) => {
      const n = cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])), m = mul(pts.reduce(add, [0, 0, 0] as V3), 1 / pts.length);
      this.plat(dot(n, sub(m, centre)) < 0 ? [...pts].reverse() : pts, mat);
    };
    for (let a = 0; a < 3; a++) for (const s of S) {
      const k = ([u, v]: number[]) => { const t = [0, 0, 0]; t[a] = s; t[(a + 1) % 3] = u; t[(a + 2) % 3] = v; return q(t[0], t[1], t[2], a); };
      dehors([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(k));
    }
    if (c <= 0) return;
    for (let a = 0; a < 3; a++) for (const u of S) for (const v of S) {
      const b = (a + 1) % 3, d = (a + 2) % 3;
      const k = (w: number, axe: number) => { const t = [0, 0, 0]; t[a] = w; t[b] = u; t[d] = v; return q(t[0], t[1], t[2], axe); };
      dehors([k(-1, b), k(1, b), k(1, d), k(-1, d)]);
    }
    for (const x of S) for (const y of S) for (const z of S) dehors([q(x, y, z, 0), q(x, y, z, 1), q(x, y, z, 2)]);
  }

  /** Prisme : contour (x, y) CONVEXE en sens trigonométrique vu du dessus, de z0 à z1. */
  prisme(contour: V2[], z0: number, z1: number, mat: number) {
    this.plat(contour.map(([x, y]) => [x, y, z1]), mat);
    this.plat([...contour].reverse().map(([x, y]) => [x, y, z0]), mat);
    contour.forEach(([x, y], i) => { const [u, v] = contour[(i + 1) % contour.length]; this.plat([[x, y, z0], [u, v, z0], [u, v, z1], [x, y, z1]], mat); });
  }

  /**
   * Aile, dérive ou bras profilé : des sections d'un profil NACA symétrique ou cambré. `bord` = point du
   * bord d'attaque, `corde` vers l'arrière (-y), `epaisseur` relative (0,12), `calage` en degrés,
   * `haut` = direction de l'extrados (par défaut +z ; [1,0,0] pour une dérive).
   */
  voilure(sections: { bord: V3; corde: number; epaisseur: number; calage?: number; cambrure?: number }[], mat: number, haut: V3 = [0, 0, 1], pas = 14) {
    const profil: V2[] = [];
    const ep = (x: number) => 5 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
    for (let i = 0; i <= pas; i++) { const x = 0.5 * (1 + Math.cos((Math.PI * i) / pas)); profil.push([x, ep(x)]); }
    for (let i = 1; i < pas; i++) { const x = 0.5 * (1 - Math.cos((Math.PI * i) / pas)); profil.push([x, -ep(x)]); }
    const anneaux = sections.map((s) => profil.map(([x, z]) => {
      const c = ((s.calage ?? 0) * Math.PI) / 180, zz = z * s.epaisseur + (s.cambrure ?? 0) * 4 * x * (1 - x);
      const y = -(x - 0.25) * Math.cos(c) - zz * Math.sin(c) - 0.25, w = -(x - 0.25) * Math.sin(c) + zz * Math.cos(c);
      return add(add(s.bord, [0, y * s.corde, 0]), mul(haut, w * s.corde));
    }));
    // Le sens de l'anneau dépend du côté où va l'aile : on le retourne au besoin.
    const env = sub(sections[sections.length - 1].bord, sections[0].bord);
    let n: V3 = [0, 0, 0];
    for (let j = 0; j < profil.length; j++) n = add(n, cross(anneaux[0][j], anneaux[0][(j + 1) % profil.length]));
    if (dot(n, env) < 0) anneaux.forEach((a) => a.reverse());
    this.loft(anneaux, mat);
  }

  /**
   * Une hélice et son rotor (elle tournera). `pas` : angle au moyeu (degrés). Le moyeu est à poser à part.
   * Dans un miroir, le sens de rotation s'inverse tout seul.
   */
  helice(o: { centre: V3; axe?: V3; rayon: number; pales?: number; corde: number; pas?: number; sens: 1 | -1; tours: number; mat: number; role?: Rotor['role']; phase?: number }) {
    const axe = norm(o.axe ?? [0, 0, 1]), debut = this.idx.length, n = o.pales ?? 2, coupes = 9;
    const u = norm(cross(Math.abs(axe[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1], axe)), w = cross(axe, u);
    for (let k = 0; k < n; k++) {
      const a0 = (o.phase ?? 0) * Math.PI / 180 + (k / n) * 2 * Math.PI, anneaux: V3[][] = [];
      const e = add(mul(u, Math.cos(a0)), mul(w, Math.sin(a0))), t = cross(axe, e);   // envergure, tangente
      for (let i = 0; i <= coupes; i++) {
        const r = 0.06 + 0.94 * (i / coupes);
        const c = o.corde * (r < 0.3 ? 0.55 + 0.45 * Math.sin(((r / 0.3) * Math.PI) / 2) : 1 - 0.62 * ((r - 0.3) / 0.7) ** 1.7) * (i === coupes ? 0.45 : 1);
        const an = (((o.pas ?? 22) * (1 - 0.62 * r)) * Math.PI) / 180 * -o.sens, ep = c * (0.16 - 0.08 * r);
        const sweep = -o.sens * -1 * o.corde * 0.25 * r * r;
        anneaux.push(Array.from({ length: 10 }, (_, j) => {
          const g = (j / 10) * 2 * Math.PI, x = Math.cos(g) * c / 2, z = Math.sin(g) * ep / 2;
          return add(add(o.centre, mul(e, r * o.rayon)), add(mul(t, x * Math.cos(an) - z * Math.sin(an) + sweep), mul(axe, x * Math.sin(an) + z * Math.cos(an))));
        }));
      }
      this.loft(anneaux, o.mat);
    }
    const miroir = det(this.m) < 0;
    this.rotors.push({
      centre: point(this.m, o.centre), axe: norm(vecteur(this.m, axe)), rayon: o.rayon * Math.hypot(...this.m[0]),
      sens: (miroir ? -o.sens : o.sens) as 1 | -1, tours: o.tours, debut, nombre: this.idx.length - debut, role: o.role ?? 'sustentation',
    });
  }

  feu(position: V3, couleur: string, clignote = false) { this.feux.push({ position: point(this.m, position), couleur, clignote }); }
  camera(p: V3) { this.oeil = point(this.m, p); }
  lidar(p: V3) { this.laser = point(this.m, p); }

  finir(): Maillage {
    if (this.materiaux.length > 32) throw new Error('32 matériaux au plus');
    if (this.rotors.length > 12) throw new Error('12 rotors au plus');
    return {
      positions: new Float32Array(this.pos), normales: new Float32Array(this.nor), matieres: new Uint8Array(this.mat), indices: new Uint32Array(this.idx),
      materiaux: this.materiaux, rotors: this.rotors, feux: this.feux, camera: this.oeil, lidar: this.laser,
    };
  }
}
