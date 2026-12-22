// L'évitement, en deux couches. La mémoire garde ce que le LiDAR embarqué a vu et que la carte ignore ; elle
// dit si la route est coupée (freiner, demander un autre chemin). Le bouclier, lui, corrige chaque ordre de
// vitesse : jamais plus vite vers un obstacle que ce que l'on sait encore arrêter.

import { distance } from '../monde/grille';
import type { Grille, V3 } from '../types';
import type { Chemin } from './pilote';

const CASE = 0.75, OUBLI = 40, PLACES = 4096;

export class Memoire {
  n = 0;
  private xyz = new Float64Array(PLACES * 3); private vu = new Float64Array(PLACES); private fois = new Uint8Array(PLACES);
  private cases = new Map<string, number>(); private suivant = 0;

  /** Ajoute les impacts inconnus reçus à l'instant `t` ; ceux qu'on n'a plus revus depuis longtemps s'effacent. */
  ajouter(pts: V3[], t: number) {
    const neufs = new Set<number>();
    for (const p of pts) {
      if (!(Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]))) continue;
      const cle = `${Math.floor(p[0] / CASE)},${Math.floor(p[1] / CASE)},${Math.floor(p[2] / CASE)}`;
      let i = this.cases.get(cle);
      if (i === undefined) {
        // Pleine, elle recouvre les plus anciens.
        if (this.n < PLACES) i = this.n++; else { i = this.suivant; this.suivant = (this.suivant + 1) % PLACES; for (const [c, k] of this.cases) if (k === i) { this.cases.delete(c); break; } }
        this.cases.set(cle, i); this.fois[i] = 0;
      }
      this.xyz.set(p, i * 3); this.vu[i] = t;
      if (!neufs.has(i)) { neufs.add(i); if (this.fois[i] < 255) this.fois[i]++; }
    }
  }
  /**
   * Oublie ce qui n'a plus été vu : une nacelle s'en va, un ballon passe. Ce qui est entré dans la carte entre
   * temps reste : le LiDAR ne le signale plus comme inconnu, il n'a pas disparu pour autant.
   */
  nettoyer(t: number, g: Grille) {
    if (!this.n) return;
    let garde = 0;
    for (let i = 0; i < this.n; i++) if (t - this.vu[i] < OUBLI || distance(g, [this.xyz[i * 3], this.xyz[i * 3 + 1], this.xyz[i * 3 + 2]]) < 1.5 * g.pas) {
      if (garde !== i) { this.xyz.copyWithin(garde * 3, i * 3, i * 3 + 3); this.vu[garde] = this.vu[i]; this.fois[garde] = this.fois[i]; }
      garde++;
    }
    if (garde === this.n) return;
    this.n = garde; this.suivant = 0; this.cases.clear();
    for (let i = 0; i < garde; i++) this.cases.set([0, 1, 2].map((k) => Math.floor(this.xyz[i * 3 + k] / CASE)).join(','), i);
  }
  vider() { this.n = 0; this.cases.clear(); this.suivant = 0; }

  distance(p: V3): number {
    let m = Infinity;
    for (let i = 0, o = 0; i < this.n; i++, o += 3) { const x = this.xyz[o] - p[0], y = this.xyz[o + 1] - p[1], z = this.xyz[o + 2] - p[2], d = x * x + y * y + z * z; if (d < m) m = d; }
    return Math.sqrt(m);
  }
  /** Les points connus à moins de `r` mètres. */
  autour(p: V3, r: number): V3[] {
    const l: V3[] = [];
    for (let o = 0; o < this.n * 3; o += 3) if (Math.hypot(this.xyz[o] - p[0], this.xyz[o + 1] - p[1], this.xyz[o + 2] - p[2]) < r) l.push([this.xyz[o], this.xyz[o + 1], this.xyz[o + 2]]);
    return l;
  }
  /** Le plus proche du point, dans une direction assez différente de celles déjà prises. */
  menace(p: V3, r: number, deja: Menace[]): Menace | null {
    let m = r * r, k = -1;
    for (let i = 0, o = 0; i < this.n; i++, o += 3) {
      const x = p[0] - this.xyz[o], y = p[1] - this.xyz[o + 1], z = p[2] - this.xyz[o + 2], d = x * x + y * y + z * z;
      if (d >= m) continue;
      const l = Math.sqrt(d) || 1e-6;
      if (deja.some((q) => (q.n[0] * x + q.n[1] * y + q.n[2] * z) / l > 0.75)) continue;
      m = d; k = o;
    }
    if (k < 0) return null;
    const d = Math.sqrt(m) || 1e-6;
    return { n: [(p[0] - this.xyz[k]) / d, (p[1] - this.xyz[k + 1]) / d, (p[2] - this.xyz[k + 2]) / d], d, mini: 0, a: 1 };
  }

  /**
   * La route passe-t-elle à moins de `rayon` d'un point inconnu entre `s0` et `s1` ? Rend l'abscisse où elle
   * entre dans cette zone, et le plus court écart. Il faut deux échos : un impact seul peut être du bruit.
   */
  coupe(c: Chemin, s0: number, s1: number, rayon: number): { s: number; ecart: number } | null {
    if (!this.n) return null;
    const p: V3 = [0, 0, 0], pas = Math.max(0.5, Math.min(1.5, rayon * 0.5)), fin = Math.min(c.longueur, s1), r = rayon + (s1 - s0);
    c.point(s0, p);
    const pres: number[] = [];
    for (let o = 0; o < this.n * 3; o += 3) if (Math.abs(this.xyz[o] - p[0]) < r && Math.abs(this.xyz[o + 1] - p[1]) < r) pres.push(o);
    let entree = -1, ecart = Infinity, echos = 0;
    if (pres.length) for (let s = s0; ; s = Math.min(fin, s + pas)) {
      c.point(s, p);
      for (const o of pres) {
        const d = (this.xyz[o] - p[0]) ** 2 + (this.xyz[o + 1] - p[1]) ** 2 + (this.xyz[o + 2] - p[2]) ** 2;
        if (d < rayon * rayon) { if (entree < 0) entree = s; echos += this.fois[o / 3]; }
        if (d < ecart) ecart = d;
      }
      if (s >= fin) break;
    }
    return entree >= 0 && echos >= 2 ? { s: entree, ecart: Math.sqrt(ecart) } : null;
  }
  /** Le plus court écart entre la route et les inconnus, et l'abscisse où il est atteint. */
  ecart(c: Chemin, s0: number, s1: number): { d: number; s: number } {
    const p: V3 = [0, 0, 0], r = { d: Infinity, s: s0 };
    if (this.n) for (let s = s0; s <= Math.min(s1, c.longueur); s += 1) { const d = this.distance(c.point(s, p)); if (d < r.d) { r.d = d; r.s = s; } }
    return r;
  }
}

/** Un obstacle proche : direction qui s'en éloigne (unitaire), distance, distance à ne pas franchir, freinage possible (m/s²). */
export interface Menace { n: V3; d: number; mini: number; a: number }

/** Vitesse d'approche que l'on sait encore annuler en `d` mètres : temps de réaction `tau`, freinage `a`. */
export const approche = (d: number, a: number, tau: number) => (d <= 0 ? 0 : Math.sqrt(a * a * tau * tau + 2 * a * d) - a * tau);

/** Direction qui s'éloigne de l'obstacle de la carte le plus proche ; null si le point est loin de tout. */
export function pente(g: Grille, p: V3, n: V3): boolean {
  const e = g.pas, q: V3 = [p[0], p[1], p[2]];
  for (let k = 0; k < 3; k++) { q[k] = p[k] + e; const a = distance(g, q); q[k] = p[k] - e; n[k] = a - distance(g, q); q[k] = p[k]; }
  const l = Math.hypot(n[0], n[1], n[2]);
  if (l < 0.05 * e) return false;
  n[0] /= l; n[1] /= l; n[2] /= l;
  return true;
}

/**
 * Corrige une vitesse voulue pour respecter toutes les menaces. Sous la distance mini, elle repousse. Rend la
 * correction faite (m/s). Deux passes suffisent : on n'a jamais plus de quelques menaces à la fois.
 */
export function bouclier(v: V3, menaces: Menace[], tau: number): number {
  const x = v[0], y = v[1], z = v[2];
  for (let passe = 0; passe < 2; passe++) for (const m of menaces) {
    const vn = v[0] * m.n[0] + v[1] * m.n[1] + v[2] * m.n[2], d = m.d - m.mini;
    const lim = d > 0 ? -approche(d, m.a, tau) : Math.min(2.5, -1.6 * d);
    if (vn < lim) for (let k = 0; k < 3; k++) v[k] += (lim - vn) * m.n[k];
  }
  return Math.hypot(v[0] - x, v[1] - y, v[2] - z);
}
