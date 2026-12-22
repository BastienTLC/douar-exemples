// Le corps du drone : un solide à six degrés de liberté simplifié. Le pilote demande une accélération et un
// cap ; ici elle devient une inclinaison (second ordre, bornée), une poussée, des régimes de rotors, et le
// vent pousse. Une aile (VTOL) porte à la place des rotors dès que l'air défile assez vite.

import { colonne, distance, hauteur } from '../monde/grille';
import type { Contraintes, FicheDrone, Monde, Rotor, V3 } from '../types';
import { G, RHO, ventA } from './energie';

export const borne = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const doux = (a: number, b: number, v: number) => { const t = borne((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const RAD = Math.PI / 180;
/** Écart d'angle ramené entre -π et π. */
export const tourner = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

/** Régime d'un rotor de sustentation en stationnaire : la poussée va comme son carré, d'où 2,8 fois le poids à fond. */
const STATIONNAIRE = 0.6;
const RACINE_2_LN = (u: number) => Math.sqrt(-2 * Math.log(u + 1e-12));

/**
 * Le vent au point du drone : moyen selon la hauteur (loi puissance), abrité au pied des obstacles, plus des
 * rafales de Dryden réduites à un filtre du premier ordre par axe (écarts types et longueurs de la norme
 * MIL-F-8785C à basse altitude). L'abri, tiré du seul dégagement, est une approximation : pas de sillage ni
 * d'accélération aux angles des immeubles. Le hasard est semé : deux vols pareils se ressemblent.
 */
export class Vent {
  readonly moyen: V3 = [0, 0, 0];
  readonly rafale: V3 = [0, 0, 0];
  private graine = 0x2f6e2b1;
  constructor(private monde: Monde, private c: Contraintes) {}

  private alea() { let t = (this.graine = (this.graine + 0x6d2b79f5) | 0); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
  private gauss() { return RACINE_2_LN(this.alea()) * Math.cos(2 * Math.PI * this.alea()); }

  pas(h: number, p: V3, vAir: number) {
    const g = this.monde.grille, w = this.c.vent, haut = Math.max(1, p[2] - hauteur(g, this.monde.sol, p[0], p[1]));
    const abri = 0.45 + 0.55 * doux(1, 18, distance(g, p)), v = ventA(w.vitesse, haut) * abri, a = w.cap * RAD;
    this.moyen[0] = -Math.sin(a) * v; this.moyen[1] = -Math.cos(a) * v;
    if (w.vitesse < 0.05) { this.rafale.fill(0); return; }
    // La norme parle en pieds ; sigma vertical = un dixième du vent à 6 m.
    const pieds = borne(haut * 3.281, 10, 1000), k = 0.177 + 0.000823 * pieds, sw = 0.1 * w.vitesse * abri, su = sw / k ** 0.4, lw = pieds / 3.281, lu = lw / k ** 1.2;
    for (let i = 0; i < 3; i++) {
      const r = Math.min(0.5, (Math.max(vAir, 2) * h) / (i < 2 ? lu : lw));
      this.rafale[i] += -this.rafale[i] * r + (i < 2 ? su : sw) * Math.sqrt(2 * r) * this.gauss();
    }
  }
}

/** Ce que le pilote demande au corps. */
export interface Ordre {
  /** Accélération voulue (m/s²), est nord haut. */
  a: V3;
  /** Cap voulu (radians) ; sur l'aile, le nez suit l'air. */
  cap: number;
  /** Vrai : l'hélice de croisière et l'aile prennent le relais (VTOL). */
  aile: boolean;
  /** Moteurs en marche. */
  moteurs: boolean;
}

export class Corps {
  readonly p: V3 = [0, 0, 0];
  readonly v: V3 = [0, 0, 0];
  cap = 0; tangage = 0; roulis = 0;              // radians
  /** Incidence et pente, pour l'affichage d'un VTOL sur l'aile : le nez n'est pas dans l'axe de la force. */
  incidence = 0;
  readonly regimes: number[];
  readonly vent: Vent;
  /** Vitesse air (m/s). */
  vAir = 0;
  /** Part du poids portée par l'aile, 0 à 1. */
  portee = 0;
  /** Vrai si les patins touchent. */
  auSol = true;
  readonly vtol: boolean;
  /** Pulsation propre de l'attitude (rad/s) : un petit drone est vif, un gros est lent. */
  readonly vivacite: number;
  /** Accélération horizontale que l'inclinaison permet (m/s²). */
  readonly aMax: number;
  private dCap = 0; private dT = 0; private dR = 0;
  private poussee = 0; private portance = 0; private helice = 0; private chauffe = 0;
  private trainee: V3 = [0, 0, 0];                // accélération estimée du vent et de la traînée, à compenser
  private readonly bras: { x: number; y: number; sens: number; porte: boolean }[];
  private readonly heliceMax: number; private readonly inertie: number; private readonly giteMax: number;

  constructor(private f: FicheDrone, rotors: Rotor[], monde: Monde, c: Contraintes, readonly pied: number) {
    this.vent = new Vent(monde, c);
    this.vtol = f.famille === 'vtol' && f.vitesseMin > 0;
    this.vivacite = borne(9 / Math.sqrt(f.envergure), 4.5, 14);
    this.aMax = Math.min(f.accelMax, 0.9 * G * Math.tan(f.inclinaisonMax * RAD));
    this.regimes = rotors.map(() => 0);
    const portent = rotors.filter((r) => r.role === 'sustentation'), l = Math.max(0.05, ...portent.map((r) => Math.hypot(r.centre[0], r.centre[1])));
    this.bras = rotors.map((r) => ({ x: r.centre[0] / l, y: r.centre[1] / l, sens: r.sens, porte: r.role === 'sustentation' }));
    // Écart de poussée relatif qu'il faut pour 1 rad/s² : I = m (0,45 l)², couple = m g l / 2. Doublé, pour que
    // la réaction de chaque hélice se lise à l'écran ; l'attitude, elle, n'en dépend pas.
    this.inertie = (2 * 0.45 * 0.45 * l * 2) / G;
    this.heliceMax = Math.max(1.5, f.accelMax) + (this.vtol ? (1.6 * G) / (f.finesse ?? 8) : 0);
    this.giteMax = this.vtol ? Math.max(f.inclinaisonMax * RAD, Math.min(50 * RAD, 1.2 * Math.atan(f.vitesseCroisiere ** 2 / (Math.max(5, f.rayonVirage) * G)))) : f.inclinaisonMax * RAD;
  }

  get tangageVu() { return this.tangage + this.incidence; }
  /** Vitesse de rotation des moteurs lancés, 0 à 1. */
  get lance() { return this.chauffe; }

  poser(p: V3, cap: number) {
    this.p[0] = p[0]; this.p[1] = p[1]; this.p[2] = p[2]; this.v.fill(0); this.trainee.fill(0); this.cap = cap;
    this.tangage = this.roulis = this.dCap = this.dT = this.dR = this.incidence = this.poussee = this.portance = this.helice = this.portee = 0; this.auSol = true;
  }

  pas(h: number, o: Ordre, zSol: number) {
    const f = this.f, p = this.p, v = this.v, w = this.vent;
    w.pas(h, p, this.vAir);
    const ax = v[0] - w.moyen[0] - w.rafale[0], ay = v[1] - w.moyen[1] - w.rafale[1], az = v[2] - w.rafale[2], va = Math.sqrt(ax * ax + ay * ay + az * az);
    this.vAir = va;
    this.chauffe = borne(this.chauffe + (o.moteurs ? h / 1.2 : -h / 1.8), 0, 1);
    const sc = Math.sin(this.cap), cc = Math.cos(this.cap);
    let dr = 0, dt = 0, dl = 0;
    if (this.auSol && !(o.moteurs && this.chauffe >= 1 && o.a[2] > 0)) {
      v.fill(0); this.tangage *= 1 - 6 * h; this.roulis *= 1 - 6 * h; this.incidence *= 1 - 6 * h; this.poussee = this.portance = this.helice = 0; this.dCap = this.dT = this.dR = 0;
      p[2] = zSol + this.pied;
    } else {
      // --- l'effort demandé : accélération voulue, moins la traînée déjà ressentie, plus le poids.
      const t = this.trainee, nz = borne(o.a[2] - t[2] + G, 0.3 * G, G + Math.max(f.accelMax, 3));
      let hx = o.a[0] - t[0], hy = o.a[1] - t[1];
      let avant = hx * sc + hy * cc, droite = hx * cc - hy * sc;
      const defile = Math.max(0, ax * sc + ay * cc), sigma = this.vtol ? doux(0.55 * f.vitesseMin, f.vitesseMin, defile) : 0;
      if (this.vtol) {
        const voulue = o.aile ? borne(avant, 0, this.heliceMax) : 0;
        this.helice += (voulue - this.helice) * Math.min(1, h / 0.25);
        avant -= this.helice;
      }
      const inc = f.inclinaisonMax * RAD, gite = inc + (this.giteMax - inc) * sigma, freine = this.vtol ? inc * (1 - 0.35 * sigma) : inc;
      // L'altitude d'abord : ce qui reste d'inclinaison va à l'horizontale.
      const m = Math.hypot(avant, droite), lim = nz * Math.tan(Math.max(gite, freine));
      if (m > lim) { avant *= lim / m; droite *= lim / m; }
      const tC = borne(Math.atan2(-avant, nz), -freine, freine), rC = borne(Math.atan2(droite, Math.hypot(nz, avant)), -gite, gite);
      // --- l'attitude : second ordre, bousculée par les rafales.
      const w0 = this.vivacite * (1 - 0.45 * sigma), z = 1.7 * w0, sec = 0.006 * w0 * w0, rA = w.rafale[0] * sc + w.rafale[1] * cc, rD = w.rafale[0] * cc - w.rafale[1] * sc;
      dt = borne(w0 * w0 * (tC - this.tangage) - z * this.dT + sec * rA * 0.5, -60, 60); this.dT += dt * h; this.tangage += this.dT * h;
      dr = borne(w0 * w0 * (rC - this.roulis) - z * this.dR + sec * rD * 0.5, -60, 60); this.dR += dr * h; this.roulis += this.dR * h;
      // --- le cap : le nez dans l'air sur l'aile (virage coordonné, dérive), sinon celui du pilote.
      const capC = sigma > 0.02 ? o.cap + tourner(Math.atan2(ax, ay) - o.cap) * sigma : o.cap, wc = this.vtol ? 2 : 3, taux = (f.envergure > 1.2 ? 60 : 100) * RAD;
      const veut = borne(tourner(capC - this.cap) * wc, -taux, taux) + (sigma * G * Math.tan(this.roulis)) / Math.max(5, va);
      dl = borne((veut - this.dCap) * 6, -6, 6); this.dCap += dl * h; this.cap = tourner(this.cap + this.dCap * h);
      // --- les forces.
      const st = Math.sin(this.tangage), ct = Math.cos(this.tangage), sr = Math.sin(this.roulis), cr = Math.cos(this.roulis);
      const n = Math.min(nz / Math.max(0.5, ct * cr), 2.6 * G);
      const plein = this.vtol ? G * Math.min(2.5, (defile / f.vitesseMin) ** 2) * sigma : 0;
      this.portance += (Math.min(n, plein) - this.portance) * Math.min(1, h / 0.12);
      this.poussee += (Math.max(0, n - this.portance) * this.chauffe - this.poussee) * Math.min(1, h / 0.06);
      this.portee = this.vtol ? borne(this.portance / G, 0, 1) : 0;
      const N = this.poussee + this.portance;
      // Traînée : surface CdA sur les rotors ; sur l'aile, la polaire tirée de la finesse, minimale en croisière.
      const plate = (0.5 * RHO * f.trainee * va) / f.masse, q = Math.max(0.5, va / f.vitesseCroisiere);
      const kd = sigma > 0 ? plate * (1 - sigma) + (sigma * 0.5 * (G / (f.finesse ?? 8)) * (q * q + 1 / (q * q))) / Math.max(1, va) : plate;
      const tx = -kd * ax, ty = -kd * ay, tz = -kd * az, k = Math.min(1, h / 0.5);
      t[0] += (tx - t[0]) * k; t[1] += (ty - t[1]) * k; t[2] += (tz - t[2]) * k;
      const hA = -st * cr, H = this.helice * ct;
      v[0] += (N * (sc * hA + cc * sr) + H * sc + tx) * h;
      v[1] += (N * (cc * hA - sc * sr) + H * cc + ty) * h;
      v[2] += (N * ct * cr + this.helice * st - G + tz) * h;
      p[0] += v[0] * h; p[1] += v[1] * h; p[2] += v[2] * h;
      const pente = Math.atan2(v[2], Math.max(1, defile)), alpha = 6 * RAD * Math.min(1.6, (f.vitesseMin / Math.max(1, defile)) ** 2 * (N / G));
      this.incidence += (sigma * (pente + alpha) - this.incidence) * Math.min(1, h / 0.3);
      this.auSol = false;
      if (p[2] <= zSol + this.pied) { p[2] = zSol + this.pied; if (v[2] < 0) { v.fill(0); this.auSol = true; } }
    }
    this.melanger(h, dt, dr, dl, va);
  }

  /** Régime de chaque rotor : sa part de la poussée, plus ce qu'il faut pour tourner le drone. */
  private melanger(h: number, dt: number, dr: number, dl: number, va: number) {
    const k = Math.min(1, h / 0.07), base = this.poussee / G, souffle = this.vtol ? 0 : Math.min(0.14, 0.009 * va), incline = Math.hypot(this.tangage, this.roulis) + 1e-6;
    for (let i = 0; i < this.bras.length; i++) {
      const b = this.bras[i];
      let r: number;
      if (!b.porte) r = this.helice > 0.02 ? 0.3 + 0.7 * Math.sqrt(this.helice / this.heliceMax) : 0;
      else {
        // Nez vers le haut : les rotors avant forcent. À droite : ceux de gauche. Lacet à droite : les antihoraires.
        // En avançant, le vent relatif cabre les hélices : celles du côté opposé à la marche compensent.
        const e = this.inertie * (dt * b.y - dr * b.x) - 0.03 * dl * b.sens + souffle * ((this.tangage * b.y - this.roulis * b.x) / incline);
        r = this.auSol ? 0.22 * this.chauffe : base < 0.03 ? 0 : borne(STATIONNAIRE * Math.sqrt(Math.max(0.02, base * (1 + borne(e, -0.7, 0.9)))), 0.12, 1);
      }
      this.regimes[i] += (r - this.regimes[i]) * (r === 0 ? Math.min(1, h / 0.5) : k);
      if (this.regimes[i] < 1e-3) this.regimes[i] = 0;
    }
  }
}

/** Nature et relief sous un point : utile pour choisir où se poser. */
export const encombre = (m: Monde, x: number, y: number) => { const o = colonne(m.grille, x, y); return m.dessus[o] - m.sol[o]; };
