// Où est le skieur. Le GPS d'un téléphone sous un télésiège se trompe de 6 à 30 m, saute, se tait ; d'ici sort une
// position calme, posée sur la piste ou la remontée la plus probable. Trois étages, dont deux sans navigateur (testables) :
//   - `Filtre` : un Kalman à vitesse constante, en Lambert 93 ; une mesure impossible est jetée, un vrai déplacement
//     (quatre mesures qui se confirment) est suivi ;
//   - `Collage` : toutes les traces proches concourent à chaque mesure (distance, sens de marche, altitude) et le score
//     s'accumule. On ne monte dans un télésiège qu'en bas et on n'en descend qu'en haut : c'est ce qui sépare la piste de
//     la remontée qui la survole ;
//   - `Gps` : l'appareil (géolocalisation, boussole, écran allumé), ou une source simulée du même type.
//
// Aucune position ne quitte le téléphone. Caps en degrés du quadrillage Lambert 93, celui de la caméra : dans les Alpes,
// il ne diffère du nord magnétique de la boussole que d'un degré environ.

import { toL93, toWgs84 } from '@parcelx/douar';
import type { EtatGps, Objet, Position, Station, Trajet, V2 } from '../types';
import { doubleSens } from './graphe';
import { capDe, cumuler, ecart, point, poser, type Pose } from './ligne';

/** Une mesure brute, en WGS84. `cap` et `vitesse` : null si l'appareil ne les donne pas. */
export interface Mesure { lon: number; lat: number; precision: number; altitude: number | null; cap: number | null; vitesse: number | null; instant: number }
/** D'où viennent les mesures : le téléphone, ou une simulation. `demarrer` rend de quoi arrêter. */
export interface Source { readonly simulee: boolean; demarrer(mesure: (m: Mesure) => void, erreur: (e: 'refuse' | 'absent') => void): () => void }

// ---------------------------------------------------------------- le filtre
/** Bruit d'accélération (m²/s³) : un skieur qui tourne et freine. */
const ELAN = 2.5;
export class Filtre {
  x = 0; y = 0; vx = 0; vy = 0; instant = 0; pret = false;
  private p = 0; private c = 0; private v = 0; private jetees = 0; private attente: V2 = [0, 0];

  /** Faux : mesure jetée (impossible, trop vague ou en retard). */
  ajouter(x: number, y: number, precision: number, instant: number, vitesse: number | null = null, cap: number | null = null): boolean {
    const r = Math.max(3, precision * 0.65) ** 2, dt = (instant - this.instant) / 1000;
    if (!this.pret || dt > 180) { if (precision > 150) return false; this.poser(x, y, r, instant); return true; }
    if (dt <= 0 || (precision > 80 && dt < 12)) return false;
    const p = this.p + 2 * dt * this.c + dt * dt * this.v + (ELAN * dt ** 3) / 3, c = this.c + dt * this.v + (ELAN * dt * dt) / 2, v = this.v + ELAN * dt;
    const ex = x - this.x - this.vx * dt, ey = y - this.y - this.vy * dt, e = Math.hypot(ex, ey), s = p + r;
    if (e > Math.max(25, 4.5 * Math.sqrt(s))) {
      // Une mesure aberrante est seule ; un téléphone qui se réveille ailleurs insiste.
      this.jetees = Math.hypot(x - this.attente[0], y - this.attente[1]) < 60 ? this.jetees + 1 : 1; this.attente = [x, y];
      if (this.jetees < 4) return false; this.poser(x, y, r, instant); return true;
    }
    this.jetees = 0; this.attente = [Infinity, Infinity];
    const kp = p / s, kv = c / s;
    this.x += this.vx * dt + ex * kp; this.y += this.vy * dt + ey * kp; this.vx += ex * kv; this.vy += ey * kv;
    this.p = p * (1 - kp); this.c = c * (1 - kp); this.v = v - kv * c; this.instant = instant;
    if (vitesse !== null && vitesse >= 0 && (cap !== null || vitesse < 0.4)) {
      // Vitesse mesurée par effet Doppler : bien plus juste que la différence de deux positions.
      const a = ((cap ?? 0) * Math.PI) / 180, fx = vitesse * Math.sin(a) - this.vx, fy = vitesse * Math.cos(a) - this.vy, q = this.v + 1.2, gp = this.c / q, gv = this.v / q;
      this.x += fx * gp; this.y += fy * gp; this.vx += fx * gv; this.vy += fy * gv; this.p -= gp * this.c; this.c *= 1 - gv; this.v *= 1 - gv;
    }
    return true;
  }
  private poser(x: number, y: number, r: number, instant: number) { this.x = x; this.y = y; this.vx = this.vy = 0; this.p = r; this.c = 0; this.v = 25; this.instant = instant; this.jetees = 0; this.pret = true; }
  get vitesse() { return Math.hypot(this.vx, this.vy); }
  /** Écart-type de la position (m). */
  get flou() { return Math.sqrt(this.p); }
}

// ---------------------------------------------------------------- le collage
interface Candidat { o: Objet; x0: number; y0: number; x1: number; y1: number; deux: boolean; /** Coût accumulé, abscisse et distance courantes. */ L: number; s: number; d: number; vu: number; pose: Pose }
const LOIN = 60, CHANGER = 3, IMPOSSIBLE = 9, OUBLI = 14;
/** Un chemin piéton ou un itinéraire de rando ne vole pas la place d'une piste. */
const RESERVE = [0, 0.4, 1.2, 1.2, 0.6, 0, 0.4, 0.8];

export class Collage {
  private C: Candidat[]; private hors = 0; private tour = 0; private actuel: Candidat | null = null; private essai: Pose = { d: 0, s: 0, x: 0, y: 0, z: 0, seg: 0 };
  private passe: { x: number; y: number; z: number | null; t: number }[] = [];
  constructor(station: Station) {
    this.C = [...station.pistes, ...station.remontees].filter((o) => o.longueur > 5).map((o) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (let i = 0; i < o.ligne.length; i += 3) { x0 = Math.min(x0, o.ligne[i]); x1 = Math.max(x1, o.ligne[i]); y0 = Math.min(y0, o.ligne[i + 1]); y1 = Math.max(y1, o.ligne[i + 1]); }
      return { o, x0, y0, x1, y1, deux: o.sorte === 'remontee' && doubleSens(o), L: 0, s: 0, d: 0, vu: -1, pose: { ...this.essai } };
    });
  }
  /** `flou` : l'erreur possible, y compris celle qui dure (le Kalman ne la voit pas). Rend ce sur quoi on est, sa pose et son objet ; null hors piste. */
  ajouter(x: number, y: number, flou: number, vitesse: number, z: number | null, t: number): { o: Objet; pose: Pose } | null {
    const P = this.passe, neuf = !P.length || t - P[P.length - 1].t > 90000; if (neuf) { P.length = 0; this.actuel = null; }
    P.push({ x, y, z, t }); while (P.length > 2 && t - P[0].t > 25000) P.shift();
    // Le sens de marche se lit sur une dizaine de mètres au moins : un virage de slalom n'est pas un demi-tour.
    let cap: number | null = null, monte = 0;
    if (vitesse > 0.8) for (let i = P.length - 2; i >= 0; i--) { const d = Math.hypot(x - P[i].x, y - P[i].y); if (d > 18 && t - P[i].t >= 4000) { cap = (Math.atan2(x - P[i].x, y - P[i].y) * 180) / Math.PI; break; } }
    if (z !== null && P[0].z !== null && t - P[0].t > 12000) monte = z - P[0].z;
    const dt = P.length > 1 ? (t - P[P.length - 2].t) / 1000 : 1, marge = 60 + Math.max(3, vitesse) * dt * 1.5, avant = this.actuel, base = avant && avant.vu === this.tour ? avant.L : 0; this.tour++;
    let mieux: Candidat | null = null, min = Infinity;
    for (const c of this.C) {
      if (x < c.x0 - LOIN || x > c.x1 + LOIN || y < c.y0 - LOIN || y > c.y1 + LOIN) continue;
      const o = c.o, suivi = !neuf && c.vu === this.tour - 1; let val = Infinity, q = this.essai;
      for (let k = 0; k + 1 < o.cum.length; k++) { poser(o.ligne, o.cum, k, x, y, q); const v = q.d + (suivi ? Math.min(25, 0.08 * Math.abs(q.s - c.s)) : 0); if (v < val) { val = v; const u = c.pose; c.pose = q; this.essai = q = u; } }
      const p = c.pose; if (p.d > LOIN) continue;
      const lift = o.sorte === 'remontee', sigma = Math.hypot(lift ? 5 : 9, Math.max(4, flou)), d = lift ? p.d : Math.max(0, p.d - 8);
      let e = 0.5 * (d / sigma) ** 2 + (lift ? 0 : RESERVE[(o as { usage: number }).usage] * 0.5);
      if (cap !== null) { let a = Math.abs(ecart(cap, capDe(o.ligne, p.seg))); if (c.deux && a > 90) a = 180 - a; const plat = !lift && Math.abs(o.haut - o.bas) < 0.03 * o.longueur; e += (plat ? 0.8 : 3) * (1 - Math.cos((a * Math.PI) / 180)) * 0.5; }
      if (Math.abs(monte) > 14) e += (monte > 0) === lift || c.deux ? 0 : 1;
      if (lift && vitesse > 9 && o.type !== 1 && o.type !== 4) e += 1.5;
      // Venir d'une autre trace coûte ; monter en cours de route dans un télésiège, ou en sauter, ne se fait pas.
      const milieu = (k: Candidat) => k.o.sorte === 'remontee' && k.pose.s > marge && k.o.longueur - k.pose.s > marge, entree = c.o.sorte === 'remontee' && !c.deux && p.s > marge;
      const venir = neuf ? 0 : (avant && avant !== c ? base : this.hors) + (entree || milieu(c) || (avant && avant !== c && milieu(avant)) ? IMPOSSIBLE : CHANGER);
      c.L = (suivi ? Math.min(c.L, venir) : venir) + e; c.s = p.s; c.d = p.d; c.vu = this.tour;
      if (c.L < min) { min = c.L; mieux = c; }
    }
    this.hors = neuf ? 2 : Math.min(this.hors, (avant ? base : this.hors) + CHANGER) + 1.6;
    const plancher = Math.min(min, this.hors); this.hors = Math.min(OUBLI, this.hors - plancher);
    for (const c of this.C) if (c.vu === this.tour) c.L = Math.min(OUBLI, c.L - plancher);
    this.actuel = mieux && min <= plancher + 1e-9 ? mieux : null;
    return this.actuel && { o: this.actuel.o, pose: this.actuel.pose };
  }
}

/** Des mesures aux positions, sans navigateur. */
export class Pisteur {
  readonly filtre = new Filtre(); private collage: Collage | null; private biais: number | null = null; private z: number | null = null; private cap: number | null = null;
  constructor(private station: Station | null, private sol?: (x: number, y: number) => number | null) { this.collage = station && new Collage(station); }
  /** Distance (m) au domaine ; 0 dedans. */
  distance(x: number, y: number) { const s = this.station; return s ? Math.hypot(Math.max(s.x0 - x, 0, x - s.x0 - s.largeur), Math.max(s.y0 - y, 0, y - s.y0 - s.hauteur)) : 0; }
  /** null : mesure jetée. */
  ajouter(m: Mesure, simulee = false): Position | null {
    const brute = toL93(m.lon, m.lat), f = this.filtre; if (!f.ajouter(brute[0], brute[1], m.precision, m.instant, m.vitesse, m.cap)) return null;
    const v = f.vitesse, c = this.collage && this.distance(f.x, f.y) < 2000 ? this.collage.ajouter(f.x, f.y, Math.hypot(f.flou, m.precision * 0.5), v, m.altitude, m.instant) : null;
    const pt: V2 = [f.x, f.y]; let z: number | null = null, sur: Position['sur'] = null;
    if (c) {
      const p = c.pose; sur = { sorte: c.o.sorte, i: c.o.i, distance: p.d, abscisse: p.s }; z = p.z;
      // Tout à fait collé à 15 m et moins, libre à 45 : une piste est large, on ne saute pas de l'un à l'autre.
      const k = Math.min(1, Math.max(0, (45 - p.d) / 30)); pt[0] += (p.x - f.x) * k; pt[1] += (p.y - f.y) * k;
      // L'altitude d'un téléphone est décalée (jusqu'à 50 m sous Android) : l'écart se mesure sur les pistes.
      if (m.altitude !== null) { const b = m.altitude - p.z; this.biais = this.biais === null ? b : this.biais + (b - this.biais) * 0.05; }
    } else z = this.sol?.(f.x, f.y) ?? (m.altitude === null ? null : this.z === null ? m.altitude - (this.biais ?? 0) : this.z + (m.altitude - (this.biais ?? 0) - this.z) * 0.2);
    this.z = z;
    if (v > 1.2) { const a = (Math.atan2(f.vx, f.vy) * 180) / Math.PI; this.cap = this.cap === null ? a : this.cap + ecart(this.cap, a) * 0.6; } else if (v < 0.5) this.cap = null;
    return { brute, point: pt, z, precision: m.precision, cap: this.cap === null ? null : (this.cap + 360) % 360, vitesse: v, sur, instant: m.instant, simulee };
  }
}

// ---------------------------------------------------------------- l'appareil
export const geolocalisation: Source = {
  simulee: false,
  demarrer(mesure, erreur) {
    if (!('geolocation' in navigator) || !isSecureContext) { erreur('absent'); return () => {}; }
    const id = navigator.geolocation.watchPosition(({ coords: c, timestamp }) => mesure({ lon: c.longitude, lat: c.latitude, precision: c.accuracy, altitude: c.altitude, cap: Number.isFinite(c.heading) ? c.heading : null, vitesse: Number.isFinite(c.speed) ? c.speed : null, instant: timestamp }),
      (e) => { if (e.code === e.PERMISSION_DENIED) erreur('refuse'); }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
    return () => navigator.geolocation.clearWatch(id);
  },
};

/** La boussole : iOS la donne toute faite, ailleurs elle se calcule de l'orientation. À appeler DANS un geste (iOS). */
async function ecouterBoussole(dire: (cap: number) => void): Promise<() => void> {
  const D = window.DeviceOrientationEvent as (typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> }) | undefined; if (!D) return () => {};
  if (D.requestPermission && (await D.requestPermission().catch(() => 'denied')) !== 'granted') return () => {};
  const lire = (e: DeviceOrientationEvent & { webkitCompassHeading?: number }) => {
    let cap: number; const ecran = screen.orientation?.angle ?? 0;
    if (typeof e.webkitCompassHeading === 'number') cap = e.webkitCompassHeading + ecran;
    else if (e.absolute && e.alpha !== null && e.beta !== null && e.gamma !== null) {
      const r = Math.PI / 180, a = e.alpha * r, b = e.beta * r, g = e.gamma * r, sa = Math.sin(a), ca = Math.cos(a), sb = Math.sin(b), cb = Math.cos(b), sg = Math.sin(g), cg = Math.cos(g);
      // À plat, on vise avec le haut de l'écran ; tenu droit devant soi, avec le dos du téléphone.
      cap = Math.abs(cb * cg) > 0.5 ? Math.atan2(-sa * cb, ca * cb) / r + ecran : Math.atan2(-ca * sg - sa * sb * cg, -sa * sg + ca * sb * cg) / r;
    } else return;
    dire((cap + 720) % 360);
  };
  const nom = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
  addEventListener(nom, lire as EventListener); return () => removeEventListener(nom, lire as EventListener);
}

/** Plus loin (m) du domaine : on le dit, et on ne colle à rien. */
const AILLEURS = 4000;
export class Gps {
  etat: EtatGps = 'eteint'; position: Position | null = null;
  /** Une sortie s'enregistre : le GPS reste allumé même page cachée (là où le téléphone le permet). */
  enregistre = false;
  private pisteur = new Pisteur(null); private station: Station | null = null; private source: Source | null = null;
  private stop: (() => void) | null = null; private stopBoussole: (() => void) | null = null; private verrou: WakeLockSentinel | null = null;
  private garde = 0; private recu = 0; private boussole: number | null = null; private dit = 0; private marche = 0;

  /** `dire` : à chaque mesure retenue, à chaque changement d'état, et quand la boussole tourne à l'arrêt. `sol` : l'altitude de la carte. */
  constructor(private dire: (p: Position | null, e: EtatGps) => void, private sol?: (x: number, y: number) => number | null) {}

  ouvrir(station: Station | null) { this.station = station; this.pisteur = new Pisteur(station, this.sol); if (this.stop) this.changer('cherche', null); }

  /** À appeler depuis un geste : iOS n'accorde la boussole que là. */
  demarrer(source: Source = geolocalisation) {
    this.arreter(); this.source = source; const n = ++this.marche; this.pisteur = new Pisteur(this.station, this.sol); this.changer('cherche', null);
    if (!source.simulee) void ecouterBoussole(this.tourner).then((s) => { if (this.marche === n) this.stopBoussole = s; else s(); });
    this.brancher(); void this.veiller(); document.addEventListener('visibilitychange', this.visibilite);
    this.garde = window.setInterval(() => { if (this.etat === 'actif' && this.stop && performance.now() - this.recu > 15000) this.changer('cherche', this.position); }, 5000);
  }
  arreter() {
    this.marche++; this.debrancher(); this.stopBoussole?.(); this.stopBoussole = null; this.boussole = null; clearInterval(this.garde); void this.verrou?.release().catch(() => {}); this.verrou = null; this.source = null;
    document.removeEventListener('visibilitychange', this.visibilite); if (this.etat !== 'eteint') this.changer('eteint', null);
  }
  private brancher() { if (!this.stop && this.source) { let fini = false; const s = this.source.demarrer(this.mesurer, (e) => { fini = true; this.debrancher(); this.changer(e, null); }); if (fini) s(); else this.stop = s; } }
  private debrancher() { this.stop?.(); this.stop = null; }
  private changer(e: EtatGps, p: Position | null) { this.etat = e; this.position = p; this.dire(p, e); }

  private mesurer = (m: Mesure) => {
    const p = this.pisteur.ajouter(m, this.source?.simulee); if (!p) return; this.recu = performance.now();
    if (p.cap === null) p.cap = this.boussole; this.changer(this.pisteur.distance(p.point[0], p.point[1]) > AILLEURS ? 'loin' : 'actif', p);
  };
  private tourner = (cap: number) => {
    this.boussole = this.boussole === null ? cap : (this.boussole + ecart(this.boussole, cap) * 0.25 + 360) % 360;
    const p = this.position, t = performance.now(); if (!p || p.vitesse > 1.2 || document.hidden || t - this.dit < 120 || (p.cap !== null && Math.abs(ecart(p.cap, this.boussole)) < 2)) return;
    this.dit = t; this.position = { ...p, cap: this.boussole }; this.dire(this.position, this.etat);
  };
  /** Écran allumé tant qu'on suit ; le verrou tombe seul quand la page se cache. */
  private async veiller() { const n = this.marche; try { const v = await navigator.wakeLock?.request('screen'); if (n === this.marche && v) this.verrou = v; else void v?.release(); } catch { /* refusé (batterie faible) : l'écran s'éteindra */ } }
  private visibilite = () => { if (document.hidden) { if (!this.enregistre && !this.source?.simulee) this.debrancher(); } else { this.brancher(); void this.veiller(); } };

}

// ---------------------------------------------------------------- la simulation
export interface ReglagesSimulation { /** m, écart-type par axe */ bruit?: number; /** fois le temps réel */ acceleration?: number; /** ms */ debut?: number; graine?: number }
/** Une mesure par seconde le long d'une ligne ; `vitesse` : m/s, ou selon la distance parcourue. */
export function* mesurer(ligne: Float64Array, vitesse: number | ((s: number) => number), r: ReglagesSimulation = {}): Generator<Mesure> {
  const cum = cumuler(ligne), fin = cum[cum.length - 1], n = 3 * (cum.length - 1); let g = r.graine ?? 1, t = r.debut ?? Date.now();
  const hasard = () => { g = (g + 0x6d2b79f5) | 0; let u = Math.imul(g ^ (g >>> 15), 1 | g); u = (u + Math.imul(u ^ (u >>> 7), 61 | u)) ^ u; return ((u ^ (u >>> 14)) >>> 0) / 4294967296; };
  const gauss = () => Math.sqrt(-2 * Math.log(1 - hasard())) * Math.cos(2 * Math.PI * hasard()) * (r.bruit ?? 0);
  for (let s = 0; ;) {
    const v = typeof vitesse === 'number' ? vitesse : vitesse(s), p = s >= fin ? [ligne[n], ligne[n + 1], ligne[n + 2]] : point(ligne, cum, s), [lon, lat] = toWgs84(p[0] + gauss(), p[1] + gauss());
    yield { lon, lat, precision: Math.max(4, (r.bruit ?? 0) * 1.5), altitude: p[2] + gauss() * 1.5, cap: null, vitesse: null, instant: t };
    if (s >= fin) return; s = Math.min(fin, s + Math.max(0.3, v)); t += 1000;
  }
}
/** Une source du même type que le téléphone, pour les essais et la démonstration. */
export function simuler(ligne: Float64Array, vitesse: number | ((s: number) => number), r: ReglagesSimulation = {}): Source {
  return { simulee: true, demarrer(mesure) { const g = mesurer(ligne, vitesse, r), pas = () => { const m = g.next(); if (m.done) clearInterval(id); else mesure(m.value); }, id = setInterval(pas, 1000 / (r.acceleration ?? 1)); pas(); return () => clearInterval(id); } };
}
/** Un trajet joué à ses propres vitesses : à skis, puis assis. */
export function simulerTrajet(t: Trajet, r: ReglagesSimulation = {}): Source { return simuler(t.ligne, vitesseSur(t), r); }
export function vitesseSur(t: Trajet): (s: number) => number {
  const fins: number[] = []; let c = 0; for (const x of t.troncons) fins.push((c += x.longueur));
  return (s) => { const i = fins.findIndex((f) => s < f), x = t.troncons[i < 0 ? t.troncons.length - 1 : i]; return Math.min(12, Math.max(0.7, x.longueur / Math.max(1, x.duree))); };
}
