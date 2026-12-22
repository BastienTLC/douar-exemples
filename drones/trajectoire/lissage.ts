// Du chemin brisé à la courbe volable : on tend et on déplace les sommets, puis chaque angle devient un arc de
// cercle, le plus large qui garde la marge. Un angle qu'on ne peut pas arrondir devient un arrêt.

import type { FicheDrone, PointVol, V3 } from '../types';
import type { Champ } from './champ';

/** Un sommet du chemin (repère local). Phase, ligne, vmax et `hors` valent pour le segment qui part d'ici. */
export interface Sommet {
  p: V3;
  phase: PointVol['phase'];
  /** Cap imposé (degrés), ou null : dans le sens de la marche. */
  cap: number | null;
  nacelle: number;
  /** Rang de la ligne de photos, -1 hors ligne. */
  ligne: number;
  vmax: number;
  /** Le lissage ne le déplace pas. */
  fige: boolean;
  /** Sommet d'un décollage ou d'un atterrissage : il ne bouge qu'en hauteur, au-dessus de cette altitude. */
  pied?: number;
  /** Étape d'une aile : le sommet reste, mais glisse jusqu'à `r` mètres (et `rz` en hauteur) pour ouvrir le virage. */
  etape?: { p: V3; r: number; rz: number };
  /** Segment où la marge ne peut pas être tenue (décollage, atterrissage, dégagement). */
  hors?: boolean;
  /** Écart maximal (m) entre l'angle et son arc : une trace importée reste fidèle. */
  tol?: number;
  /** Point d'une courbe déjà lissée (reprise en vol) : on y repasse, sans nouvel arc. */
  lisse?: boolean;
  /** Rang du tronçon recalculé dont ce segment fait partie. */
  reprise?: number;
}

/** La courbe échantillonnée finement. `seg`, `f` : segment d'origine et part parcourue. `arret` : vitesse nulle. */
export interface Courbe { x: number[]; y: number[]; z: number[]; k: number[]; seg: number[]; f: number[]; arret: number[]; /** Virages plus serrés que ce que l'aile permet. */ serres: number }

export interface Reglage { vitesse: number; lateral: number; freinage: number; rayonMini: number }
/** Accélération de virage d'une aile : elle s'incline, et tient son rayon mini à sa vitesse de croisière. */
export const lateralAile = (f: FicheDrone) => f.vitesseCroisiere ** 2 / Math.max(1, f.rayonVirage);
export function reglage(ch: Champ, f: FicheDrone): Reglage {
  return { vitesse: ch.vitesse, lateral: f.famille === 'vtol' ? lateralAile(f) : 0.6 * ch.accel, freinage: 0.5 * ch.accel, rayonMini: f.famille === 'vtol' ? f.rayonVirage * 1.02 : 0 };
}
const ideal = (r: Reglage) => Math.max(r.rayonMini, (1.15 * r.vitesse ** 2) / r.lateral);

/** Rayon qu'une aile suit vraiment sur un angle léger : couper de 15 cm suffit à l'ouvrir. */
const ouvert = (th: number) => 1.2 / (th * th);

const moins = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norme = (a: V3) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
const ecart = (a: V3, b: V3) => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
/** Virage en B (radians) : 0 = tout droit. */
export function virage(a: V3, b: V3, c: V3): number {
  const u = moins(b, a), v = moins(c, b), n = norme(u) * norme(v);
  return n < 1e-9 ? 0 : Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / n)));
}

/** Tend le chemin : retire les sommets inutiles, puis déplace les autres pour raccourcir ET ouvrir les virages. */
export function optimiser(ch: Champ, s: Sommet[], r: Reglage, coussin: number): Sommet[] {
  const marge = ch.marge + coussin, R = ideal(r), V = r.vitesse;
  const troncon = (a: Sommet, b: Sommet) => {
    if (a.hors) return ecart(a.p, b.p) + ch.denivele(b.p[2] - a.p[2], ecart(a.p, b.p));
    const c = ch.cout(a.p[0], a.p[1], a.p[2], b.p[0], b.p[1], b.p[2], marge); return c < 0 ? Infinity : c;
  };
  // Ce qu'un virage fait perdre, en mètres : freiner puis relancer. Le rayon possible dépend de la place.
  const coin = (l: Sommet[], i: number) => {
    if (i <= 0 || i >= l.length - 1) return 0;
    const a = l[i - 1], b = l[i], c = l[i + 1], th = virage(a.p, b.p, c.p);
    if (th < 0.02) return 0;
    if (th > 2.7) return (V * V) / r.freinage + (r.rayonMini ? 150 : 0);
    const L1 = b.pied !== undefined && a.hors ? Math.max(0, b.p[2] - b.pied) : ecart(a.p, b.p) / 2, L2 = b.pied !== undefined && b.hors ? Math.max(0, b.p[2] - b.pied) : ecart(b.p, c.p) / 2;
    const jeu = Math.max(0.02, ch.d(b.p[0], b.p[1], b.p[2]) - ch.marge);
    const rayon = Math.min(R, Math.min(L1, L2) / Math.tan(th / 2), jeu / (1 / Math.cos(th / 2) - 1));
    const v = Math.min(V, Math.sqrt(r.lateral * rayon));
    return (V - v) ** 2 / r.freinage + (r.rayonMini && rayon < r.rayonMini && b.pied === undefined ? 150 : 0);
  };
  const l = s.slice();
  const memes = (a: Sommet, b: Sommet) => a.phase === b.phase && a.ligne === b.ligne && !a.hors && !b.hors && a.cap === b.cap;
  const local = (i: number) => troncon(l[i - 1], l[i]) + troncon(l[i], l[i + 1]) + coin(l, i - 1) + coin(l, i) + coin(l, i + 1);
  const elaguer = () => {
    for (let i = 1; i < l.length - 1; i++) {
      const b = l[i];
      if (b.fige || b.etape || b.pied !== undefined || !memes(l[i - 1], b)) continue;
      const avant = local(i), m = [...l.slice(Math.max(0, i - 2), i), ...l.slice(i + 1, i + 3)], q = Math.min(i, 2) - 1;
      const sans = troncon(m[q], m[q + 1]) + coin(m, q) + coin(m, q + 1);
      if (Number.isFinite(sans) && sans <= avant + 0.5) { l.splice(i, 1); i = Math.max(0, i - 2); }
    }
  };
  elaguer();
  const essais: V3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (const pas of [6, 3, 1.5, 0.75]) for (let tour = 0; tour < 5; tour++) {
    let bouge = false;
    for (let i = 1; i < l.length - 1; i++) {
      const b = l[i];
      if (b.fige) continue;
      let c = local(i);
      const dirs = essais.slice();
      if (b.pied === undefined) {
        // Vers l'extérieur du virage : ce qui ouvre l'arc.
        const u = moins(b.p, l[i - 1].p), v = moins(l[i + 1].p, b.p), nu = norme(u) || 1, nv = norme(v) || 1;
        const e: V3 = [u[0] / nu - v[0] / nv, u[1] / nu - v[1] / nv, u[2] / nu - v[2] / nv], n = norme(e);
        if (n > 0.02) dirs.push([e[0] / n, e[1] / n, e[2] / n], [-e[0] / n, -e[1] / n, -e[2] / n]);
      }
      for (const e of dirs) {
        if (b.pied !== undefined && (e[0] || e[1])) continue;
        const p0 = b.p, q: V3 = [p0[0] + e[0] * pas, p0[1] + e[1] * pas, p0[2] + e[2] * pas];
        if (b.pied !== undefined && q[2] < b.pied) continue;
        if (b.etape && (Math.hypot(q[0] - b.etape.p[0], q[1] - b.etape.p[1]) > b.etape.r || Math.abs(q[2] - b.etape.p[2]) > b.etape.rz)) continue;
        l[i] = { ...b, p: q };
        const n = local(i);
        if (n < c - 0.05) { c = n; bouge = true; break; }
        l[i] = b;
      }
    }
    if (!bouge) break;
  }
  elaguer();
  return l;
}

/** Remplace chaque angle par un arc et échantillonne la courbe. */
export function arrondir(ch: Champ, s: Sommet[], r: Reglage): Courbe {
  const n = s.length, R = ideal(r), th = new Float64Array(n), T = new Float64Array(n), L = new Float64Array(n), marge = ch.marge + 0.15;
  for (let i = 0; i < n - 1; i++) L[i] = ecart(s[i].p, s[i + 1].p);
  for (let i = 1; i < n - 1; i++) { th[i] = virage(s[i - 1].p, s[i].p, s[i + 1].p); T[i] = th[i] < 0.004 || th[i] > 2.75 || (s[i].lisse && th[i] < 0.6) ? 0 : Math.min(R, s[i].tol === undefined ? R : s[i].tol! / (1 / Math.cos(th[i] / 2) - 1)) * Math.tan(th[i] / 2); }
  // La longueur d'un segment se partage entre ses deux virages, selon leur besoin.
  for (let i = 0; i < n - 1; i++) {
    let l = L[i] * 0.999;
    if (s[i].hors && (s[i].pied !== undefined || s[i + 1].pied !== undefined)) { // l'arc ne mord pas sur la partie où la marge n'est pas tenue
      const h = Math.max(s[i].pied !== undefined ? s[i].p[2] - s[i].pied! : 0, s[i + 1].pied !== undefined ? s[i + 1].p[2] - s[i + 1].pied! : 0); l = Math.min(l, Math.max(0, h));
    }
    if (T[i] + T[i + 1] <= l) continue;
    if (T[i] < l / 2) T[i + 1] = l - T[i]; else if (T[i + 1] < l / 2) T[i] = l - T[i + 1]; else T[i] = T[i + 1] = l / 2;
  }
  const c: Courbe = { x: [], y: [], z: [], k: [], seg: [], f: [], arret: [], serres: 0 };
  const poser = (p: V3, k: number, seg: number, f: number) => {
    const q = c.x.length - 1;
    if (q >= 0 && Math.abs(c.x[q] - p[0]) + Math.abs(c.y[q] - p[1]) + Math.abs(c.z[q] - p[2]) < 1e-4) { if (k > c.k[q]) c.k[q] = k; c.seg[q] = seg; c.f[q] = f; return; }
    c.x.push(p[0]); c.y.push(p[1]); c.z.push(p[2]); c.k.push(k); c.seg.push(seg); c.f.push(f);
  };
  const droite = (a: V3, b: V3, seg: number, fa: number, fb: number) => {
    const l = ecart(a, b), m = Math.max(1, Math.ceil(l / 1.5));
    for (let i = 0; i <= m; i++) { const f = i / m; poser([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f], 0, seg, fa + (fb - fa) * f); }
  };
  let fin: V3 = s[0].p, ff = 0;
  for (let i = 1; i < n; i++) {
    const v = s[i].p;
    if (i === n - 1 || th[i] < 0.004) { droite(fin, v, i - 1, ff, 1); fin = v; ff = 0; continue; }
    if (s[i].lisse && th[i] < 0.6) {
      // Entre deux points d'un même virage, la courbure est la leur : sinon la vitesse ondule.
      const q0 = c.k.length, doux = r.rayonMini > 0 && i > 2 && i < n - 3 && th[i - 1] < 0.6 && th[i + 1] < 0.6, // sur trois sommets pour une aile : elle ne sent pas l'irrégularité des points
        kv = doux ? (th[i - 1] + th[i] + th[i + 1]) / (L[i - 2] / 2 + L[i - 1] + L[i] + L[i + 1] / 2) : (2 * th[i]) / (L[i - 1] + L[i]), ka = q0 ? c.k[q0 - 1] : 0;
      droite(fin, v, i - 1, ff, 1);
      if (s[i - 1].lisse) for (let q = q0; q < c.k.length - 1; q++) c.k[q] = Math.min(ka, kv);
      c.k[c.k.length - 1] = kv; fin = v; ff = 0; continue;
    }
    const a = moins(v, s[i - 1].p), b = moins(s[i + 1].p, v), u: V3 = [a[0] / L[i - 1], a[1] / L[i - 1], a[2] / L[i - 1]], w: V3 = [b[0] / L[i], b[1] / L[i], b[2] / L[i]], ct = Math.cos(th[i]), sn = Math.sin(th[i]);
    const e: V3 = [(w[0] - u[0] * ct) / sn, (w[1] - u[1] * ct) / sn, (w[2] - u[2] * ct) / sn];
    const surArc = (rr: number, t: number, phi: number): V3 => { const q = rr * Math.sin(phi) - t, m = rr * (1 - Math.cos(phi)); return [v[0] + u[0] * q + e[0] * m, v[1] + u[1] * q + e[1] * m, v[2] + u[2] * q + e[2] * m]; };
    let t = T[i], rr = 0;
    // Là où l'arc couperait la marge, on resserre.
    for (let essai = 0; essai < 12 && t > 0.05; essai++, t *= 0.7) {
      rr = t / Math.tan(th[i] / 2);
      const m = Math.max(4, Math.ceil((rr * th[i]) / 1.5));
      let bon = true;
      for (let q = 1; q < m && bon; q++) {
        const p = surArc(rr, t, (th[i] * q) / m), d = ch.d(p[0], p[1], p[2]);
        // Le long d'un segment hors marge, ou déjà frôlant, l'arc doit seulement ne pas faire pire que l'angle.
        if (d < marge && (d < ch.d(v[0], v[1], v[2]) - 0.02 || !(s[i].hors || s[i - 1].hors || ch.d(v[0], v[1], v[2]) < marge))) bon = false;
        if (bon && !ch.permis(p[0], p[1], p[2]) && ch.permis(v[0], v[1], v[2])) bon = false;
      }
      if (bon) break;
      rr = 0;
    }
    if (rr <= 0) {
      droite(fin, v, i - 1, ff, 1);
      // Une cassure légère se prend en ralentissant, comme un petit arc ; un vrai angle est un arrêt.
      if (th[i] > 0.35) c.arret.push(c.x.length - 1); else c.k[c.k.length - 1] = r.rayonMini ? 1 / ouvert(th[i]) : th[i] / 3;
      fin = v; ff = 0; continue;
    }
    const k = 1 / Math.max(rr, r.rayonMini ? ouvert(th[i]) : 0);
    if (r.rayonMini && 1 / k < r.rayonMini / 1.03 && th[i] > 0.05 && s[i].pied === undefined) c.serres++;
    const f1 = 1 - t / L[i - 1], f2 = t / L[i], m = Math.max(2, Math.ceil(rr * th[i] / Math.min(1.5, Math.max(0.15, rr * 0.12))));
    droite(fin, surArc(rr, t, 0), i - 1, ff, f1);
    for (let q = 0; q <= m; q++) { const x = q / m; if (x < 0.5) poser(surArc(rr, t, th[i] * x), k, i - 1, f1 + (1 - f1) * 2 * x); else poser(surArc(rr, t, th[i] * x), k, i, f2 * (2 * x - 1)); }
    fin = surArc(rr, t, th[i]); ff = f2;
  }
  return c;
}
