// Le pilote automatique : une « carotte » qui avance sur la trajectoire à la vitesse du plan, et une boucle
// position, vitesse, accélération qui y ramène le drone. Aussi les routes de secours (retour, pose), tracées
// ici sans attendre le planificateur.

import { colonne, dedans, distance, hauteur } from '../monde/grille';
import type { Contraintes, FicheDrone, Monde, PointPassage, PointVol, Trajectoire, V3 } from '../types';
import { G, puissance, ventA } from './energie';
import { borne, doux, encombre, RAD, tourner } from './physique';

type Phase = PointVol['phase'];

/** Ce que la carotte montre au pilote. */
export interface Repere { p: V3; tan: V3; courbe: V3; v: number; cap: number; nacelle: number; phase: Phase; degagement: number;
  /** Vitesse que le virage permet, quoi que dise le plan. */
  virage: number }

const repere = (): Repere => ({ p: [0, 0, 0], tan: [0, 0, 1], courbe: [0, 0, 0], v: 0, cap: 0, nacelle: 0, phase: 'transit', degagement: 63, virage: 0 });

/** Une trajectoire prête à suivre : lissée entre ses points, avec un profil de vitesse que l'appareil sait tenir. */
export class Chemin {
  readonly n: number; readonly longueur: number;
  /** Vrai si la fin du chemin est une pose. */
  readonly pose: boolean;
  readonly s: Float64Array;
  private xyz: Float64Array; private tan: Float64Array; private courbe: Float64Array; private v: Float64Array; private virage: Float64Array;
  private cap: Float64Array; private nac: Float64Array; private deg: Float64Array; private wh: Float64Array;
  /** Secondes d'attente à chaque point. */
  readonly attente: Float64Array;
  private phases: Phase[]; private i = 0;

  /** `depuis` : position du drone ; un tronçon droit est ajouté si la trajectoire commence plus loin. */
  constructor(readonly source: Trajectoire, f: FicheDrone, aFrein: number, depuis: V3 | null, seuil = 8) {
    const pts: PointVol[] = [], att: number[] = [];
    const t0 = source.points[0];
    if (depuis && t0) {
      const d = Math.hypot(t0.p[0] - depuis[0], t0.p[1] - depuis[1], t0.p[2] - depuis[2]), n = Math.ceil(d / 2);
      if (d > seuil) for (let i = 0; i < n; i++) {
        const k = i / n;
        pts.push({ ...t0, p: [depuis[0] + (t0.p[0] - depuis[0]) * k, depuis[1] + (t0.p[1] - depuis[1]) * k, depuis[2] + (t0.p[2] - depuis[2]) * k], v: Math.min(4, f.monteeMax), t: 0 });
        att.push(0);
      }
    }
    for (const q of source.points) {
      const a = pts[pts.length - 1];
      // Des points confondus sont une attente (ou un demi-tour sur place) : on garde la durée et le dernier cap.
      if (a && Math.hypot(q.p[0] - a.p[0], q.p[1] - a.p[1], q.p[2] - a.p[2]) < 0.05) { att[att.length - 1] += Math.max(0, q.t - a.t); pts[pts.length - 1] = { ...q, p: a.p, v: Math.min(q.v, a.v) }; continue; }
      pts.push(q); att.push(0);
    }
    const n = (this.n = pts.length), F = () => new Float64Array(n);
    this.s = F(); this.v = F(); this.virage = F(); this.cap = F(); this.nac = F(); this.deg = F(); this.wh = F(); this.attente = Float64Array.from(att);
    this.xyz = new Float64Array(n * 3); this.tan = new Float64Array(n * 3); this.courbe = new Float64Array(n * 3);
    this.phases = pts.map((q) => q.phase);
    pts.forEach((q, i) => {
      this.xyz.set(q.p, i * 3); this.nac[i] = q.nacelle; this.deg[i] = q.degagement; this.wh[i] = q.wh;
      this.cap[i] = i ? this.cap[i - 1] + tourner(q.cap * RAD - this.cap[i - 1]) : q.cap * RAD;
      if (i) this.s[i] = this.s[i - 1] + Math.hypot(...([0, 1, 2].map((k) => q.p[k] - pts[i - 1].p[k]) as V3));
    });
    this.longueur = n ? this.s[n - 1] : 0;
    this.pose = n > 0 && this.phases[n - 1] === 'atterrissage';
    const X = this.xyz, T = this.tan, K = this.courbe;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), l = Math.hypot(X[b * 3] - X[a * 3], X[b * 3 + 1] - X[a * 3 + 1], X[b * 3 + 2] - X[a * 3 + 2]) || 1;
      for (let k = 0; k < 3; k++) T[i * 3 + k] = (X[b * 3 + k] - X[a * 3 + k]) / l;
    }
    for (let i = 0; i < n; i++) {
      // La courbure sur 3 m de part et d'autre au moins : plus court, on dériverait le bruit du tracé.
      let a = i, b = i;
      while (a > 0 && this.s[i] - this.s[a] < 3) a--;
      while (b < n - 1 && this.s[b] - this.s[i] < 3) b++;
      const l = Math.max(1, this.s[b] - this.s[a]);
      for (let k = 0; k < 3; k++) K[i * 3 + k] = (T[b * 3 + k] - T[a * 3 + k]) / l;
    }
    const aLat = Math.max(1, 0.65 * G * Math.tan(Math.max(f.inclinaisonMax, f.famille === 'vtol' ? 40 : 0) * RAD)), fin = n ? X[n * 3 - 1] : 0;
    for (let i = 0; i < n; i++) {
      const c = Math.hypot(K[i * 3], K[i * 3 + 1], K[i * 3 + 2]), tz = T[i * 3 + 2];
      const vir = (this.virage[i] = Math.sqrt((aLat * (1 - 0.6 * doux(0.08, 0.3, c))) / Math.max(1e-4, c)));
      let v = Math.min(Math.max(0.6, pts[i].v), f.vitesseMax, vir);
      if (tz > 0.05) v = Math.min(v, f.monteeMax / tz); else if (tz < -0.05) v = Math.min(v, f.descenteMax / -tz);
      if (this.phases[i] === 'atterrissage' && this.pose) v = Math.min(v, 0.45 + 0.45 * Math.max(0, X[i * 3 + 2] - fin));
      if (att[i] > 0) v = 0;
      this.v[i] = v;
    }
    // Un angle vif (moins de 10 m de rayon) se prend au pas ; on en ressort sans bondir.
    if (n) this.v[n - 1] = 0;
    for (let i = 1; i < n; i++) if (Math.hypot(K[i * 3 - 3], K[i * 3 - 2], K[i * 3 - 1]) > 0.1) this.v[i] = Math.min(this.v[i], Math.sqrt(this.v[i - 1] ** 2 + 2 * aFrein * (this.s[i] - this.s[i - 1])));
    for (const v of [this.v, this.virage]) for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * aFrein * (this.s[i + 1] - this.s[i])));
  }

  private rang(s: number) {
    let i = this.i;
    if (!(s >= this.s[i] && s <= this.s[i + 1])) {
      let a = 0, b = this.n - 1;
      while (b - a > 1) { const m = (a + b) >> 1; if (this.s[m] <= s) a = m; else b = m; }
      i = this.i = a;
    }
    return i;
  }

  /** Position seule, pour les tests de route. */
  point(s: number, r: V3): V3 {
    const i = this.rang(borne(s, 0, this.longueur)), l = this.s[i + 1] - this.s[i] || 1, t = borne((s - this.s[i]) / l, 0, 1), X = this.xyz, T = this.tan, o = i * 3;
    const a = (1 + 2 * t) * (1 - t) ** 2, b = t * (1 - t) ** 2 * l, c = t * t * (3 - 2 * t), d = t * t * (t - 1) * l;
    for (let k = 0; k < 3; k++) r[k] = a * X[o + k] + b * T[o + k] + c * X[o + 3 + k] + d * T[o + 3 + k];
    return r;
  }

  lire(s: number, r: Repere): Repere {
    s = borne(s, 0, this.longueur);
    this.point(s, r.p);
    const i = this.rang(s), o = i * 3, t = borne((s - this.s[i]) / (this.s[i + 1] - this.s[i] || 1), 0, 1), u = 1 - t, T = this.tan, K = this.courbe;
    const x = T[o] * u + T[o + 3] * t, y = T[o + 1] * u + T[o + 4] * t, z = T[o + 2] * u + T[o + 5] * t, l = Math.sqrt(x * x + y * y + z * z) || 1;
    r.tan[0] = x / l; r.tan[1] = y / l; r.tan[2] = z / l;
    for (let k = 0; k < 3; k++) r.courbe[k] = K[o + k] * u + K[o + 3 + k] * t;
    r.v = Math.sqrt(this.v[i] ** 2 * u + this.v[i + 1] ** 2 * t);
    r.virage = Math.min(this.virage[i], this.virage[i + 1]);
    r.cap = this.cap[i] * u + this.cap[i + 1] * t; r.nacelle = this.nac[i] * u + this.nac[i + 1] * t;
    r.phase = this.phases[t > 0.5 ? i + 1 : i]; r.degagement = Math.min(this.deg[i], this.deg[i + 1]);
    return r;
  }

  /** Énergie que le plan prévoit encore à partir de `s` (Wh). */
  reste(s: number) { const i = this.rang(borne(s, 0, this.longueur)); return this.wh[this.n - 1] - this.wh[i]; }
  /** Le premier point d'attente entre deux abscisses, ou -1. */
  arret(a: number, b: number) { for (let i = this.rang(borne(a, 0, this.longueur)); i < this.n && this.s[i] <= b; i++) if (this.attente[i] > 0 && this.s[i] >= a) return i; return -1; }
  /** Abscisse la plus proche d'un point, cherchée entre `a` et `b`. */
  proche(p: V3, a = 0, b = this.longueur) {
    let s = borne(a, 0, this.longueur), m = Infinity;
    for (let i = 0; i < this.n - 1; i++) {
      if (this.s[i + 1] < a || this.s[i] > b) continue;
      const o = i * 3, X = this.xyz, x = X[o + 3] - X[o], y = X[o + 4] - X[o + 1], z = X[o + 5] - X[o + 2], l = x * x + y * y + z * z || 1;
      const t = borne(((p[0] - X[o]) * x + (p[1] - X[o + 1]) * y + (p[2] - X[o + 2]) * z) / l, 0, 1), d = (X[o] + x * t - p[0]) ** 2 + (X[o + 1] + y * t - p[1]) ** 2 + (X[o + 2] + z * t - p[2]) ** 2;
      if (d < m) { m = d; s = this.s[i] + t * Math.sqrt(l); }
    }
    return { s: borne(s, a, b), ecart: Math.sqrt(m) };
  }
}

/** La carotte : où le drone devrait être maintenant, et à quelle vitesse. */
export class Carotte {
  s = 0; v = 0;
  readonly ici = repere(); private readonly devant = repere();
  /** Accélération que demande la route (virage et changement de vitesse), lue un peu en avance. */
  readonly elan: V3 = [0, 0, 0];
  /** Raccord après un changement de route : décalage de la carotte, qui s'éteint sans saut de vitesse. */
  readonly decalage: V3 = [0, 0, 0]; readonly derive: V3 = [0, 0, 0];
  private force = 2; private attend = 0; private servi = -1;
  constructor(readonly chemin: Chemin, s: number) { this.s = s; chemin.lire(s, this.ici); }

  get finie() { return this.s >= this.chemin.longueur - 0.02; }

  /** Reprend la course d'une carotte (ou d'un drone) qui était en `p` à la vitesse `v`. */
  raccorder(p: V3, v: V3, a: number) {
    const r = this.ici, d = this.decalage, e = this.derive;
    this.v = Math.max(0, v[0] * r.tan[0] + v[1] * r.tan[1] + v[2] * r.tan[2]);
    for (let k = 0; k < 3; k++) { d[k] = p[k] - r.p[k]; e[k] = v[k] - this.v * r.tan[k]; }
    // Amortissement critique : l'accélération demandée au départ vaut 2 force |dérive|, on la garde faisable.
    this.force = borne(a / (2 * Math.hypot(...e) + 0.1), 0.35, 1.6);
  }

  /**
   * @param cible vitesse maxi imposée (obstacle, pause, vent) ; @param retard mètres dont le drone traîne ;
   * @param tau avance de lecture du virage (s), pour compenser le temps de s'incliner.
   */
  avancer(h: number, cible: number, retard: number, aPlus: number, aMoins: number, tau: number, mini = 0) {
    const c = this.chemin, avant = this.v;
    let but = Math.min(cible, Math.max(mini, this.ici.v));
    // Le drone peine (vent, rafale) : la carotte l'attend.
    but *= borne(1 - (retard - 0.8 - 0.12 * this.v) / (3 + 0.4 * this.v), 0, 1);
    const i = c.arret(this.s - 1e-6, this.s + Math.max(0.3, this.v * h * 2));
    if (i >= 0 && i !== this.servi && c.s[i] - this.s < 0.05) {
      but = 0; this.attend += h;
      if (this.attend >= c.attente[i]) { this.servi = i; this.attend = 0; }
    } else if (cible > 0.3 && !this.finie) but = Math.max(but, 0.3);
    this.v = borne(but, this.v - aMoins * h, this.v + aPlus * h);
    this.s = Math.min(c.longueur, this.s + this.v * h);
    if (this.finie) this.v = 0;
    c.lire(this.s, this.ici); c.lire(this.s + this.v * tau, this.devant);
    const acc = borne((this.v - avant) / h, -aMoins, aPlus), v2 = this.v * this.v, d = this.decalage, e = this.derive, f = this.force;
    for (let k = 0; k < 3; k++) {
      const r = -f * f * d[k] - 2 * f * e[k];
      e[k] += r * h; d[k] += e[k] * h;
      this.elan[k] = v2 * this.devant.courbe[k] + acc * this.ici.tan[k] + r;
    }
  }
}

// ------------------------------------------------------------------ routes de secours

export interface Etape { p: V3; v: number; phase: Phase; nacelle?: number }

/** Vent moyen (m/s, est nord) à une hauteur au-dessus du sol. */
export const ventMoyen = (c: Contraintes, h: number): [number, number] => { const v = ventA(c.vent.vitesse, h), a = c.vent.cap * RAD; return [-Math.sin(a) * v, -Math.cos(a) * v]; };

/** Vitesse sol que l'appareil tient dans un vent `w` dont `face` est la part dans le sens de la marche. */
export const vitesseTenue = (f: FicheDrone, w: ArrayLike<number>, face: number) => face + Math.sqrt(Math.max(0, (0.96 * f.vitesseMax) ** 2 - (w[0] ** 2 + w[1] ** 2 - face * face)));

/**
 * Une trajectoire en lignes droites, avec arrêt à chaque sommet : la route simple et sûre du retour. `v` et
 * `phase` d'une étape valent pour le tronçon qui y mène.
 */
export function tracer(m: Monde, f: FicheDrone, c: Contraintes, etapes: Etape[], elan = 0): Trajectoire {
  const pts: PointVol[] = [], g = m.grille, a = Math.max(0.8, 0.5 * f.accelMax);
  let t = 0, s = 0, wh = 0, cap = 0, vA = elan;
  for (let e = 1; e < etapes.length; e++) {
    const A = etapes[e - 1].p, B = etapes[e].p, L = Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]);
    if (L < 0.05) continue;
    const plat = Math.hypot(B[0] - A[0], B[1] - A[1]);
    if (plat > 1) cap = (Math.atan2(B[0] - A[0], B[1] - A[1]) / RAD + 360) % 360;
    const n = Math.max(2, Math.ceil(L / 2)), w = ventMoyen(c, Math.max(A[2], B[2]) - hauteur(g, m.sol, A[0], A[1]));
    const face = (w[0] * (B[0] - A[0]) + w[1] * (B[1] - A[1])) / L, tient = Math.max(0.6, vitesseTenue(f, w, face));
    for (let i = pts.length ? 1 : 0; i <= n; i++) {
      const k = i / n, d = L * k, p: V3 = [A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k, A[2] + (B[2] - A[2]) * k];
      const v = Math.max(i === n ? 0 : 0.3, Math.min(etapes[e].v, tient, Math.sqrt(vA * vA + 2 * a * d), Math.sqrt(2 * a * (L - d))));
      const q = pts[pts.length - 1];
      if (q) {
        const ds = L / n, dt = ds / Math.max(0.3, (q.v + v) / 2), u = ds / dt;
        t += dt; s += ds;
        wh += (puissance(f, Math.hypot((u * (B[0] - A[0])) / L - w[0], (u * (B[1] - A[1])) / L - w[1]), (u * (B[2] - A[2])) / L) * dt) / 3600;
      }
      pts.push({ p, t, s, v, cap, nacelle: etapes[e].nacelle ?? -20, sol: hauteur(g, m.sol, p[0], p[1]), degagement: distance(g, p), phase: etapes[e].phase, wh });
    }
    vA = 0;
  }
  const passages: PointPassage[] = etapes.map((e, i) => ({ p: e.p, vitesse: e.v, cap, nacelle: e.nacelle ?? -20, action: i === etapes.length - 1 && e.phase === 'atterrissage' ? 'atterrissage' : 'passage' }));
  let deg = 63.75, haut = 0;
  for (const q of pts) { if (q.phase !== 'atterrissage') deg = Math.min(deg, q.degagement); haut = Math.max(haut, q.p[2] - q.sol); }
  return { points: pts, passages, photos: [], longueur: s, duree: t, energie: wh, degagementMin: deg, hauteurMax: haut, alertes: [], calcul: { noeuds: 0, ms: 0 } };
}

/** Une droite est-elle libre, à `marge` mètres près ? `voir` : distance à tout ce qui est connu. */
export function libre(voir: (p: V3) => number, a: V3, b: V3, marge: number): boolean {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), p: V3 = [0, 0, 0];
  for (let d = 0; ;) {
    const k = L ? Math.min(1, d / L) : 1;
    for (let i = 0; i < 3; i++) p[i] = a[i] + (b[i] - a[i]) * k;
    const D = voir(p);
    if (D < marge) return false;
    if (k >= 1) return true;
    d += Math.max(1, D - marge);   // la distance dit elle-même jusqu'où l'on peut sauter
  }
}

/** Altitude à laquelle une ligne droite est libre d'ici à là-bas, en montant aussi peu que possible ; null si aucune. */
export function altitudeRetour(m: Monde, c: Contraintes, voir: (p: V3) => number, de: V3, vers: [number, number], marge: number): number | null {
  const g = m.grille, sol = Math.max(hauteur(g, m.sol, de[0], de[1]), hauteur(g, m.sol, vers[0], vers[1])), sommet = Math.max(de[2], sol + c.plafond);
  for (let z = Math.max(de[2], sol + Math.max(c.plancher, 15)); z <= sommet + 0.01; z += 2) {
    if (!libre(voir, [de[0], de[1], z], [vers[0], vers[1], z], marge) || interdit(m, c, de, vers)) continue;
    // Monter droit, puis redescendre droit chez soi (les trois derniers mètres sont ceux de la pose).
    const bas = hauteur(g, m.sol, vers[0], vers[1]) + marge + 1;
    if (libre(voir, de, [de[0], de[1], z], Math.min(marge, Math.max(0.5, voir(de) - 0.5))) && libre(voir, [vers[0], vers[1], bas], [vers[0], vers[1], z], marge * 0.6)) return z;
  }
  return null;
}

/** La ligne droite traverse-t-elle une zone interdite de survol ? */
function interdit(m: Monde, c: Contraintes, a: V3, b: [number, number]) {
  if (!c.zones) return false;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(L / m.grille.pas);
  for (let i = 0; i <= n; i++) if (c.zones[colonne(m.grille, a[0] + ((b[0] - a[0]) * i) / Math.max(1, n), a[1] + ((b[1] - a[1]) * i) / Math.max(1, n))] === 1) return true;
  return false;
}

/** Le terrain dégagé le plus proche où se poser : sol nu, plat, sans rien au-dessus. Au pire, droit dessous. */
export function terrain(m: Monde, voir: (p: V3) => number, p: V3, rayon: number): V3 {
  const g = m.grille, r = Math.max(1.5, rayon);
  for (let d = 0; d <= 80; d += 4) {
    const n = Math.max(1, Math.round((2 * Math.PI * d) / 5));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * Math.PI, x = p[0] + Math.sin(a) * d, y = p[1] + Math.cos(a) * d, z = hauteur(g, m.sol, x, y);
      if (!dedans(g, [x, y, z], 4)) continue;
      let bon = m.nature[colonne(g, x, y)] !== 5;
      for (let u = -1; u <= 1 && bon; u++) for (let v = -1; v <= 1; v++) if (encombre(m, x + u * r, y + v * r) > 0.6 || Math.abs(hauteur(g, m.sol, x + u * r, y + v * r) - z) > 0.35 * r) { bon = false; break; }
      if (bon && (d < 1 || libre(voir, p, [x, y, p[2]], Math.min(r, Math.max(0.5, voir(p) - 0.5)))) && libre(voir, [x, y, p[2]], [x, y, Math.min(p[2], z + r + 1.5)], r * 0.8)) return [x, y, z];
    }
  }
  return [p[0], p[1], hauteur(g, m.sol, p[0], p[1])];
}
