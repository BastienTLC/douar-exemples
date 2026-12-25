// Des mesures brutes du téléphone à une position calme. Sans navigateur : tout se teste dans Node.
//   - `Filtre` : un Kalman à vitesse constante, en Lambert 93, réglé pour la marche. L'erreur d'un GPS dure (falaise,
//     forêt : dix mètres de côté pendant une minute) : deux mesures à une seconde d'écart ne valent pas deux mesures ;
//   - une mesure impossible est jetée ; un vrai déplacement (des mesures qui se confirment : télécabine, réveil) est suivi ;
//   - à l'arrêt, le point est ancré : sans cela, une pause d'une heure ajoute un kilomètre de tremblement.

import { toL93 } from '@parcelx/douar';
import type { Position, V2 } from '../types';
import { convergence } from './coordonnees';
import { capVers, ecartCap } from './ligne';

/** Une mesure brute, en WGS84. `cap` (nord vrai) et `vitesse` : null si l'appareil ne les donne pas. */
export interface MesureGps { lon: number; lat: number; precision: number; altitude: number | null; cap: number | null; vitesse: number | null; instant: number }

/** Bruit d'accélération (m²/s³) : un marcheur qui tourne dans un lacet. */
const ELAN = 0.12;
/** Durée (s) pendant laquelle l'erreur du GPS se ressemble. */
const MEMOIRE = 5;
/** Au-delà (s), on repart de la mesure : veille, tunnel, poche. */
const TROU = 90;

export class Filtre {
  x = 0; y = 0; vx = 0; vy = 0; instant = 0; pret = false;
  /** Le dernier ajout a repris la position à neuf (premier point, trou, saut confirmé). */
  neuf = false;
  private p = 0; private c = 0; private v = 0; private jetees = 0; private attente: V2 = [Infinity, Infinity]; private jetee = 0; private doute = 0;

  /** Faux : mesure jetée (impossible, trop vague ou en retard). `cap` : du quadrillage. */
  ajouter(x: number, y: number, precision: number, instant: number, vitesse: number | null = null, cap: number | null = null): boolean {
    const dt = (instant - this.instant) / 1000, r = Math.max(3, precision * 0.65) ** 2;
    this.neuf = false;
    if (![x, y, precision, instant].every(Number.isFinite)) return false;
    if (!this.pret || dt > TROU) { if (precision > 120) return false; this.poser(x, y, r, instant); return true; }
    if (dt <= 0 || (precision > 60 && dt < 20)) return false;
    const q = ELAN, p = this.p + 2 * dt * this.c + dt * dt * this.v + (q * dt ** 3) / 3, c = this.c + dt * this.v + (q * dt * dt) / 2, v = this.v + q * dt;
    const rr = r * Math.max(1, MEMOIRE / dt), ex = x - this.x - this.vx * dt, ey = y - this.y - this.vy * dt, e = Math.hypot(ex, ey);
    if (e > Math.max(30, 4 * Math.sqrt(p + r))) {
      // Une mesure aberrante est seule ; un téléphone qui se réveille ailleurs insiste.
      const suit = Math.hypot(x - this.attente[0], y - this.attente[1]) < 25 + 12 * ((instant - this.jetee) / 1000);
      if (suit) this.jetees++; else { this.jetees = 1; this.doute = instant; } this.attente = [x, y]; this.jetee = instant;
      if (this.jetees < 4 && !(this.jetees > 1 && instant - this.doute > 10000)) return false;
      this.poser(x, y, r, instant); return true;
    }
    this.jetees = 0; this.attente = [Infinity, Infinity];
    const s = p + rr, kp = p / s, kv = c / s;
    this.x += this.vx * dt + ex * kp; this.y += this.vy * dt + ey * kp; this.vx += ex * kv; this.vy += ey * kv;
    this.p = p * (1 - kp); this.c = c * (1 - kp); this.v = v - kv * c; this.instant = instant;
    if (vitesse !== null && vitesse >= 0 && (cap !== null || vitesse < 0.3)) {
      // Vitesse mesurée par effet Doppler : bien plus juste que la différence de deux positions.
      const a = ((cap ?? 0) * Math.PI) / 180, fx = vitesse * Math.sin(a) - this.vx, fy = vitesse * Math.cos(a) - this.vy, w = this.v + 0.25, gp = this.c / w, gv = this.v / w;
      this.x += fx * gp; this.y += fy * gp; this.vx += fx * gv; this.vy += fy * gv; this.p -= gp * this.c; this.c *= 1 - gv; this.v *= 1 - gv;
    }
    return true;
  }
  private poser(x: number, y: number, r: number, instant: number) {
    this.x = x; this.y = y; this.vx = this.vy = 0; this.p = r; this.c = 0; this.v = 2; this.instant = instant; this.jetees = 0; this.pret = this.neuf = true;
  }
  get vitesse() { return Math.hypot(this.vx, this.vy); }
}

/** Fenêtres (ms) où l'on juge si le marcheur s'est arrêté. */
const COURTE = 24000, LONGUE = 75000;
/** Des mesures aux positions : filtre, arrêt, altitude du relief, cap. */
export class Marcheur {
  readonly filtre = new Filtre();
  arret = false;
  private vues: { x: number; y: number; t: number }[] = []; private ancre: V2 = [0, 0]; private cap: number | null = null; private hors = 0;
  /** `biais` : décalage de l'altitude de l'appareil. iOS la donne au niveau de la mer ; Android souvent sur l'ellipsoïde,
   *  45 à 55 m trop haut en France : inconnu tant que le relief ne l'a pas dit. */
  constructor(private sol: (x: number, y: number) => number | null, private biais: number | null = null) {}

  /** null : mesure jetée. */
  ajouter(m: MesureGps, simulee = false): Position | null {
    const f = this.filtre, [x, y] = toL93(m.lon, m.lat), cap = m.cap === null ? null : m.cap - convergence(m.lon);
    if (!f.ajouter(x, y, m.precision, m.instant, m.vitesse, cap)) return null;
    if (f.neuf) { this.vues.length = 0; this.arret = false; this.cap = null; }
    this.juger(m);
    const p: V2 = this.arret ? [this.ancre[0], this.ancre[1]] : [f.x, f.y], v = this.arret ? 0 : f.vitesse;
    if (v > 0.45) { const c = capVers(f.vx, f.vy); this.cap = this.cap === null ? c : (this.cap + ecartCap(this.cap, c) * 0.35 + 360) % 360; } else if (this.arret) this.cap = null;
    return { point: p, z: this.altitude(p, m.altitude), precision: m.precision, cap: this.cap, vitesse: v, instant: m.instant, simulee };
  }
  private juger(m: MesureGps) {
    const f = this.filtre, V = this.vues, t = m.instant; V.push({ x: f.x, y: f.y, t });
    while (V.length > 3 && t - V[1].t >= LONGUE) V.shift();
    if (this.arret) {
      // Repartir : sortir du rond pour de bon (trois mesures), ou marcher franchement d'après le Doppler.
      const rond = Math.max(10, Math.min(35, m.precision * 2.2)), d = Math.hypot(f.x - this.ancre[0], f.y - this.ancre[1]); this.hors = d > rond ? this.hors + 1 : 0;
      if (this.hors >= 3 || (d > rond / 3 && (m.vitesse ?? 0) > 0.7)) { this.arret = false; this.hors = 0; V.splice(0, V.length - 1); }
      else { this.ancre[0] += (f.x - this.ancre[0]) * 0.01; this.ancre[1] += (f.y - this.ancre[1]) * 0.01; }
      return;
    }
    if ((m.vitesse ?? 0) > 0.5) return;
    // Arrêté : on n'a presque pas avancé en 24 s, ou, si le GPS se promène, pas plus que son erreur en 75 s.
    const va = (duree: number) => {
      let i = V.length - 1; while (i > 0 && t - V[i].t < duree) i--; const n = V.length - i; if (t - V[i].t < duree * 0.85 || n < 3) return null;
      const k = Math.max(1, Math.floor(n / 4)); let ax = 0, ay = 0, bx = 0, by = 0, cx = 0, cy = 0; for (let j = 0; j < n; j++) { const q = V[i + j]; cx += q.x / n; cy += q.y / n; if (j < k) { ax += q.x / k; ay += q.y / k; } if (j >= n - k) { bx += q.x / k; by += q.y / k; } }
      return { d: Math.hypot(bx - ax, by - ay), c: [cx, cy] as V2 };
    };
    const court = va(COURTE), long = va(LONGUE), a = court && court.d < 3 ? court : long && long.d < Math.max(8, Math.min(18, m.precision * 1.2)) ? long : null;
    if (a) { this.arret = true; this.hors = 0; this.ancre = a.c; }
  }
  /** L'altitude du relief ; à défaut celle de l'appareil, si son décalage est connu ; sinon rien. */
  private altitude(p: V2, brute: number | null): number | null {
    const z = this.sol(p[0], p[1]);
    if (z !== null && Number.isFinite(z)) { if (brute !== null) this.biais = this.biais === null ? brute - z : this.biais + (brute - z - this.biais) * 0.05; return z; }
    return brute !== null && this.biais !== null ? brute - this.biais : null;
  }
}

/** Temps de marche. Dans une pente raide on avance de dix centimètres par seconde : aucun GPS ne le distingue d'un arrêt.
 *  Un arrêt de moins de quatre minutes compte donc comme de la marche ; plus long, c'est une pause, retirée en entier. */
export class Horloge {
  private attente = 0;
  /** Secondes à compter pour cet intervalle. */
  ajouter(dt: number, vitesse: number): number {
    if (vitesse === 0) { this.attente += dt; return 0; }
    const a = this.attente < 240 ? this.attente : 0; this.attente = 0; return dt + a;
  }
}
