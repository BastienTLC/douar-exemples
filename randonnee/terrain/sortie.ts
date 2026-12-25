// La sortie du jour : ce qu'on a marché, et la trace. Tout reste sur le téléphone, écrit au fil de l'eau dans
// `localStorage` (le seul stockage qui s'écrit d'un coup quand la page se ferme), par paquets de 200 points.
//
// Les chiffres se veulent honnêtes : une distance ne compte que si l'on a bougé, un dénivelé qu'au-delà du bruit.
// UNE PAGE WEB N'A PLUS DE GPS ÉCRAN ÉTEINT. Un trou d'enregistrement se comble en ligne droite (un minimum : le vrai
// chemin est plus long) et se compte à part, dans `trous`.

import type { Position, Sortie } from '../types';
import { Horloge } from './filtre';

const CLE = 'randonnee.sortie', PAQUET = 200, REPRISE = 14 * 3600e3;
const SEUIL_Z = 6, TROU = 60, TROU_MAX = 4 * 3600;
interface Etat { debut: number; fin: number | null; pause: boolean; distance: number; monte: number; descend: number; enMouvement: number; trous: number; paquets: number; /** x ×10, y ×10, z ×10, s depuis le début */ points: number[] }

const ecrire = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const lire = <T>(k: string): T | null => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') as T | null; } catch { return null; } };
export function effacer() { try { const n = lire<Etat>(CLE)?.paquets ?? 0; for (let i = 0; i < n; i++) localStorage.removeItem(`${CLE}.${i}`); localStorage.removeItem(CLE); } catch { /* stockage fermé */ } }

export class Enregistreur {
  /** Faux : l'appareil refuse d'écrire (navigation privée, téléphone plein) ; la sortie tient en mémoire. */
  gardee = true;
  private L = new Float64Array(3 * 512); private T = new Float64Array(512); private n = 0;
  private corde: { x: number; y: number; t: number } | null = null; private zRef: number | null = null; private zLisse: number | null = null; private sauve = 0; private suite = true;
  /** Dernière position vue (ms), et secondes de marche depuis la dernière corde. */
  private vu = 0; private bouge = 0; private horloge = new Horloge();
  private constructor(private e: Etat) {}

  static commencer(instant = Date.now()): Enregistreur {
    effacer(); const r = new Enregistreur({ debut: instant, fin: null, pause: false, distance: 0, monte: 0, descend: 0, enMouvement: 0, trous: 0, paquets: 0, points: [] }); r.garder(); return r;
  }
  /** La sortie laissée ouverte (page fermée, batterie vide). Trop vieille : elle est rendue terminée, à sa dernière heure. */
  static reprendre(instant = Date.now()): Enregistreur | null {
    const e = lire<Etat>(CLE); if (!e || e.fin !== null || !Array.isArray(e.points)) return null;
    const r = new Enregistreur(e);
    for (let i = 0; i < e.paquets; i++) r.relire(lire<number[]>(`${CLE}.${i}`) ?? []);
    r.relire(e.points);
    if (r.n) { r.corde = { x: r.L[3 * r.n - 3], y: r.L[3 * r.n - 2], t: r.T[r.n - 1] }; const z = r.L[3 * r.n - 1]; r.zRef = r.zLisse = Number.isFinite(z) ? z : null; }
    const dernier = r.n ? r.T[r.n - 1] : e.debut; if (instant - dernier > REPRISE) r.finir(dernier);
    return r;
  }
  private relire(P: number[]) { for (let i = 0; i + 3 < P.length; i += 4) this.poser(P[i] / 10, P[i + 1] / 10, P[i + 2] === -99999 ? NaN : P[i + 2] / 10, this.e.debut + 1000 * P[i + 3]); }
  private poser(x: number, y: number, z: number, t: number) {
    if (this.n === this.T.length) { const L = new Float64Array(6 * this.n), T = new Float64Array(2 * this.n); L.set(this.L); T.set(this.T); this.L = L; this.T = T; }
    this.L.set([x, y, z], 3 * this.n); this.T[this.n++] = t;
  }

  get sortie(): Sortie { const { debut, fin, pause, distance, monte, descend, enMouvement } = this.e; return { debut, fin, pause, distance, monte, descend, enMouvement, ligne: this.L.subarray(0, 3 * this.n) }; }
  /** Heure de chaque point de `ligne` (ms), pour le GPX. */
  get instants(): Float64Array { return this.T.subarray(0, this.n); }
  /** Secondes sans GPS, comblées en ligne droite. */
  get trous() { return this.e.trous; }

  ajouter(p: Position): void {
    const e = this.e, t = p.instant, c = this.corde; if (e.fin !== null || e.pause || (c && t <= c.t)) return;
    const [x, y] = p.point, l = c ? Math.hypot(x - c.x, y - c.y) : 0, dt = c ? (t - c.t) / 1000 : 0;
    if (!c || !this.suite) { this.vu = t; this.corde = { x, y, t }; this.zRef = this.zLisse = p.z; this.suite = true; this.noter(p); return; }
    // Une position vague n'ajoute rien ; on attend la suivante.
    if (p.precision > 60) return;
    const saut = (t - this.vu) / 1000, trou = saut > TROU; this.vu = t; if (!trou) this.bouge += this.horloge.ajouter(saut, p.vitesse);
    if (trou && l >= 25) {
      e.trous += dt; if (l / dt < 3 && dt < TROU_MAX) { e.distance += l; e.enMouvement += Math.min(dt, l / 0.6); } this.zLisse = p.z; this.bouge = 0;
      this.corde = { x, y, t }; this.lever(p.z); this.noter(p);
    } else if (l >= Math.max(10, Math.min(30, 2 * p.precision))) {
      // De proche en proche, d'autant plus loin que le GPS est vague : point à point, son tremblement ajouterait un
      // dixième de la distance.
      e.distance += l; e.enMouvement += this.bouge; this.bouge = 0; this.corde = { x, y, t };
      if (p.z !== null) this.zLisse = this.zLisse === null || Math.abs(p.z - this.zLisse) > 60 ? p.z : this.zLisse + (p.z - this.zLisse) * 0.5;
      this.lever(this.zLisse); this.noter(p);
    }
    if (t - this.sauve > 10000 || t < this.sauve) { this.sauve = t; this.garder(); }
  }
  private lever(z: number | null) {
    if (z === null) return; if (this.zRef === null) { this.zRef = z; return; }
    const dz = z - this.zRef; if (Math.abs(dz) < SEUIL_Z) return; if (dz > 0) this.e.monte += dz; else this.e.descend -= dz; this.zRef = z;
  }
  private noter(p: Position) {
    const e = this.e, P = e.points; this.poser(p.point[0], p.point[1], p.z ?? NaN, p.instant);
    P.push(Math.round(p.point[0] * 10), Math.round(p.point[1] * 10), p.z === null ? -99999 : Math.round(p.z * 10), Math.round((p.instant - e.debut) / 1000));
    if (P.length >= PAQUET * 4 && ecrire(`${CLE}.${e.paquets}`, P)) { e.paquets++; e.points = []; this.garder(); }
  }
  pauser(oui: boolean) { this.e.pause = oui; this.suite = false; this.garder(); }
  /** À appeler aussi quand la page se cache. */
  garder() { this.gardee = ecrire(CLE, this.e); }
  finir(instant = Date.now()) { this.e.fin ??= Math.max(this.e.debut, instant); this.e.pause = false; this.garder(); }
}
