// Suivre un parcours : où l'on en est, ce qui reste, et si l'on s'en est écarté.
//
// Une trace de randonnée se recoupe, fait des lacets serrés, monte et redescend par le même sentier : « le point le plus
// proche » s'y trompe. Ici, tous les passages voisins restent en lice ; chacun accumule un coût, tous les dix mètres
// marchés : distance à la trace, sens de marche, et chemin parcouru depuis la mesure d'avant (changer de passage coûte).
// Un demi-tour sur un aller-retour finit donc par basculer sur le retour, un croisement ne fait jamais sauter.

import type { Guidage, Lieu, Mesure, Parcours, Position } from '../types';
import { Horloge } from './filtre';
import { capDe, capVers, cumuler, denivele, ecartCap, lireA, pointA, pose, poser, type Pose } from './ligne';

/** Hors trace : au-delà de SORTIR m (plus l'imprécision) pendant PATIENCE s et DERIVE m de marche ; revenu : sous RENTRER m. */
const SORTIR = 45, RENTRER = 28, PATIENCE = 8, DERIVE = 12;
/** On cherche des passages à moins de VOISIN m ; PAS : mètres marchés entre deux jugements. */
const VOISIN = 70, PAS = 10, SAUT = 6, OUBLI = 9, ARRIVEE = 30;
/** Rythme réel : poids (s) du rythme prévu, et mémoire (s) de ce qu'on a observé. */
const PRIOR = 900, MEMOIRE = 2700;

interface Piste { s: number; L: number }

export class Guide {
  /** m depuis le départ ; temps réel / temps prévu se lit dans `allure` (1 : comme prévu, 0,8 : plus lent). */
  abscisse = 0; allure = 1;
  /** On marche à rebours de la trace depuis plus de 150 m, et elle n'a pas de retour par là. */
  contresens = false;
  private L: Float64Array; private cum: Float64Array; private temps: ArrayLike<number>; private monte: Float64Array; private descend: Float64Array;
  private pistes: Piste[] = []; private ici: [number, number] | null = null; private jugeA = 0; private marche = 0;
  private hors = false; private depuis: number | null = null; private derive = 0; private instant = 0; private arrive = false; private rebours = 0;
  private prevu = 0; private reel = 0; private bouge = 0; private horloge = new Horloge(); private sDernier = 0;
  private o: Pose = pose(); private pres: Pose = pose();

  constructor(readonly parcours: Parcours, mesure?: Mesure, private lieux: { lieu: Lieu; abscisse: number }[] = []) {
    this.L = parcours.ligne; const n = Math.floor(this.L.length / 3), bon = mesure && mesure.cum.length === n;
    this.cum = bon ? mesure.cum : cumuler(this.L);
    const d = denivele(this.L), fin = Math.max(0, n - 1);
    // Mêmes totaux que ceux affichés pour le parcours.
    const caler = (c: Float64Array, total: number | undefined) => { const k = total && c[fin] > 0 ? total / c[fin] : 1; return k === 1 ? c : c.map((v) => v * k); };
    this.monte = caler(d.monte, bon ? mesure.monte : undefined); this.descend = caler(d.descend, bon ? mesure.descend : undefined);
    this.temps = bon && mesure.temps[fin] > 0 ? mesure.temps : this.din();
    this.lieux = [...lieux].sort((a, b) => a.abscisse - b.abscisse);
  }
  /** Sans mesure : la norme DIN 33466, 4 km/h, 300 m/h en montée, 500 m/h en descente. */
  private din() {
    const t = new Float64Array(this.cum.length);
    for (let i = 1; i < t.length; i++) { const p = (this.cum[i] - this.cum[i - 1]) / 4000, v = (this.monte[i] - this.monte[i - 1]) / 300 + (this.descend[i] - this.descend[i - 1]) / 500; t[i] = t[i - 1] + 3600 * (Math.max(p, v) + Math.min(p, v) / 2); }
    return t;
  }
  /** Même parcours, autre rythme ou autres lieux : on n'en perd pas le fil. */
  reprendre(g: Guide) { this.pistes = g.pistes.map((p) => ({ ...p })); this.abscisse = this.sDernier = g.abscisse; this.allure = g.allure; this.prevu = g.prevu; this.reel = g.reel; this.marche = this.jugeA = g.marche; this.ici = g.ici; this.instant = g.instant; this.arrive = g.arrive; this.hors = g.hors; }
  altitude(s: number): number | null { const z = pointA(this.L, this.cum, s)[2]; return Number.isFinite(z) ? z : null; }
  get longueur() { return this.cum[this.cum.length - 1] ?? 0; }

  /** `maintenant` : l'horloge de l'heure d'arrivée. */
  avancer(p: Position, maintenant = p.instant): Guidage {
    const [x, y] = p.point, neuf = !this.ici, dt = this.instant ? Math.max(0, (p.instant - this.instant) / 1000) : 0; this.instant = p.instant;
    const pas = this.ici ? Math.hypot(x - this.ici[0], y - this.ici[1]) : 0; this.marche += pas; this.ici = [x, y];
    this.plusPres(x, y);
    if (neuf || this.marche - this.jugeA >= PAS || dt > 60) { this.juger(x, y, p); this.jugeA = this.marche; } else this.glisser(x, y);
    this.situer();
    this.sortir(p, dt, pas);
    this.rythmer(p, dt, pas);
    const s = this.abscisse, total = this.longueur;
    if (total - s < ARRIVEE && this.pres.d < 45 && this.marche > Math.min(60, total / 2)) this.arrive = true; else if (total - s > 150) this.arrive = false;
    const suite = this.lieux.find((l) => l.abscisse > s + 10), T = (a: number) => (lireA(this.cum, this.temps, a) - lireA(this.cum, this.temps, s)) / this.allure;
    const dureeReste = Math.max(0, T(total)), M = this.monte, D = this.descend, f = M.length - 1;
    return {
      abscisse: s, reste: Math.max(0, total - s), resteMonte: Math.max(0, M[f] - lireA(this.cum, M, s)), resteDescend: Math.max(0, D[f] - lireA(this.cum, D, s)),
      dureeReste, arrivee: maintenant + dureeReste * 1000, ecart: this.pres.d, horsTrace: this.hors,
      capRetour: this.pres.d > 8 ? capVers(this.pres.x - x, this.pres.y - y) : null, arrive: this.arrive,
      prochain: suite ? { lieu: suite.lieu, distance: suite.abscisse - s, duree: Math.max(0, T(suite.abscisse)) } : null,
    };
  }

  /** Le point de toute la trace le plus proche : l'écart, et par où revenir. */
  private plusPres(x: number, y: number) {
    this.pres.d = Infinity;
    for (let k = 0; k + 1 < this.cum.length; k++) if (poser(this.L, this.cum, k, x, y, this.o).d < this.pres.d) { const o = this.pres; this.pres = this.o; this.o = o; }
  }
  /** Les passages voisins : chaque minimum local de la distance le long de la trace. */
  private passages(x: number, y: number): Pose[] {
    const O: Pose[] = [], n = this.cum.length - 1, d = new Float64Array(n); let q = pose();
    for (let k = 0; k < n; k++) d[k] = poser(this.L, this.cum, k, x, y, q).d;
    for (let k = 0; k < n; k++) if (d[k] <= VOISIN && (k === 0 || d[k] < d[k - 1]) && (k === n - 1 || d[k] <= d[k + 1])) { q = poser(this.L, this.cum, k, x, y, pose()); O.push(q); }
    return O;
  }
  private juger(x: number, y: number, p: Position) {
    const pas = this.marche - this.jugeA, P = this.passages(x, y); if (!P.length) return;
    const sigma = 10 + Math.min(25, p.precision * 0.5), cap = p.vitesse > 0.4 && p.cap !== null ? p.cap : null, avant = this.pistes, suite: Piste[] = [];
    for (const q of P) {
      let e = 0.5 * (q.d / sigma) ** 2;
      if (cap !== null) e += 1.1 * (1 - Math.cos((ecartCap(cap, capDe(this.L, q.seg)) * Math.PI) / 180));
      let L: number;
      // Au départ : le début de la trace l'emporte (une boucle finit où elle commence).
      if (!avant.length) L = q.s < 60 ? 0 : 1.5 + (1.5 * q.s) / Math.max(1, this.longueur);
      else {
        L = Infinity;
        for (const a of avant) { const ds = q.s - a.s, faux = (Math.abs(ds) - pas) / (12 + 0.6 * pas); L = Math.min(L, a.L + Math.min(SAUT + (ds < 0 ? 0.5 : 0), 0.5 * faux * faux + (ds < -15 ? 0.4 : 0))); }
      }
      suite.push({ s: q.s, L: L + e });
    }
    const min = Math.min(...suite.map((q) => q.L)); this.pistes = suite.map((q) => ({ s: q.s, L: Math.min(OUBLI, q.L - min) }));
  }
  /** Entre deux jugements : chaque piste glisse avec le marcheur, sans changer de passage. */
  private glisser(x: number, y: number) {
    for (const a of this.pistes) {
      let mieux = Infinity, s = a.s;
      for (let k = 0; k + 1 < this.cum.length; k++) { if (this.cum[k + 1] < a.s - 25) continue; if (this.cum[k] > a.s + 25) break; const q = poser(this.L, this.cum, k, x, y, this.o); if (Math.abs(q.s - a.s) <= 25 && q.d < mieux) { mieux = q.d; s = q.s; } }
      a.s = s;
    }
  }
  /** L'abscisse affichée ne tremble pas : elle ne recule qu'après 15 m. */
  private situer() {
    if (!this.pistes.length) return;
    const s = this.pistes.reduce((a, b) => (b.L < a.L ? b : a)).s, d = s - this.abscisse;
    if (d > 0 || d < -15) { this.rebours = d < 0 && d > -200 ? this.rebours - d : d > 5 ? 0 : this.rebours; this.abscisse = s; }
    this.contresens = this.rebours > 150;
  }
  private sortir(p: Position, dt: number, pas: number) {
    const d = this.pres.d, flou = Math.min(40, p.precision);
    if (this.hors) { if (d < RENTRER + flou * 0.3) { this.hors = false; this.depuis = null; } return; }
    // Une position à 80 m près ne prouve pas qu'on s'est perdu.
    if (d < SORTIR + flou * 0.7 || p.precision > 60) { this.depuis = null; this.derive = 0; return; }
    this.depuis ??= 0; this.depuis += dt; this.derive += pas;
    if (this.depuis >= PATIENCE && this.derive >= DERIVE) this.hors = true;
  }
  private rythmer(p: Position, dt: number, pas: number) {
    if (dt < 60) this.bouge += this.horloge.ajouter(dt, p.vitesse); else if (pas / dt > 0.3) this.bouge += dt;
    const ds = this.abscisse - this.sDernier; if (Math.abs(ds) < 100) return;
    // Un tronçon ne compte que marché dans le sens de la trace, sans raccourci ni saut.
    if (ds > 0 && ds < 1500 && !this.hors && this.bouge > ds / 3) {
      const k = Math.exp(-this.bouge / MEMOIRE), t = lireA(this.cum, this.temps, this.abscisse) - lireA(this.cum, this.temps, this.sDernier);
      this.prevu = this.prevu * k + t; this.reel = this.reel * k + this.bouge;
      this.allure = Math.min(2, Math.max(0.5, (PRIOR + this.prevu) / (PRIOR + this.reel)));
    }
    this.bouge = 0; this.sDernier = this.abscisse;
  }
}
