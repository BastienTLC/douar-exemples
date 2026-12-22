// La vitesse le long de la courbe : bornes locales, puis une passe avant (accélérer) et une passe arrière
// (freiner). De là viennent le temps, l'énergie et les points de vol.

import type { Contraintes, FicheDrone, PointVol } from '../types';
import { puissance, ventA } from '../vol/energie';
import type { Champ } from './champ';
import { lateralAile, type Courbe, type Sommet } from './lissage';

const RAD = Math.PI / 180;
export interface Vol { points: PointVol[]; /** Ligne de photos de chaque point, -1 hors ligne. */ lignes: Int32Array; /** Tronçon recalculé de chaque point, -1 sinon. */ reprises: Int32Array; ventContraire: boolean; energie: number }

/** Vitesse sol possible dans la direction (ux, uy) quand l'appareil ne dépasse pas `vAir` dans ce vent. */
export function vitesseSol(vAir: number, ux: number, uy: number, wx: number, wy: number): number {
  const face = ux * wx + uy * wy, travers2 = wx * wx + wy * wy - face * face;
  return travers2 >= vAir * vAir ? 0 : Math.sqrt(vAir * vAir - travers2) + face;
}

export function cadencer(ch: Champ, k: Courbe, s: Sommet[], c: Contraintes, f: FicheDrone, v0 = 0): Vol {
  const n = k.x.length, v = new Float64Array(n), ds = new Float64Array(n), A = ch.accel * 0.9, lat = 0.6 * ch.accel, lon = 0.5 * ch.accel;
  const vx = -Math.sin(c.vent.cap * RAD), vy = -Math.cos(c.vent.cap * RAD); // vers où souffle le vent
  const aile = f.famille === 'vtol' && f.vitesseMin > 0;
  let contraire = false;
  for (let i = 0; i < n; i++) {
    const a = i ? i - 1 : 0, b = i < n - 1 ? i + 1 : i;
    const dx = k.x[b] - k.x[a], dy = k.y[b] - k.y[a], dz = k.z[b] - k.z[a], L = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1, H = Math.sqrt(dx * dx + dy * dy);
    if (i < n - 1) ds[i] = Math.sqrt((k.x[i + 1] - k.x[i]) ** 2 + (k.y[i + 1] - k.y[i]) ** 2 + (k.z[i + 1] - k.z[i]) ** 2);
    const S = s[k.seg[i]], h = k.z[i] - ch.sol(k.x[i], k.y[i]), d = ch.d(k.x[i], k.y[i], k.z[i]);
    let m = Math.min(ch.vitesse, S.vmax);
    if (H > 0.2 * L) {
      const w = ventA(c.vent.vitesse, h), ux = dx / H, uy = dy / H, possible = vitesseSol(f.vitesseMax, ux, uy, vx * w, vy * w) * (L / H);
      if (possible < 1) contraire = true;
      // Sur l'aile, il faut garder assez d'air : par vent arrière, on vole plus vite au sol.
      if (aile && m >= f.vitesseMin * 0.9) m = Math.min(S.vmax, Math.max(m, Math.min(f.vitesseMax, vitesseSol(f.vitesseMin * 1.1, ux, uy, vx * w, vy * w))));
      m = Math.min(m, Math.max(1, possible));
    }
    // Pente de part et d'autre du point : la plus forte commande.
    for (const j of [a, i]) { const e = j < n - 1 ? k.z[j + 1] - k.z[j] : 0; if (e) { const l = Math.hypot(k.x[j + 1] - k.x[j], k.y[j + 1] - k.y[j], e); m = Math.min(m, ((e > 0 ? f.monteeMax : f.descenteMax) * l) / Math.abs(e)); } }
    // Près d'un obstacle : pouvoir s'arrêter dans la place qui reste.
    let pres = Math.max(1.5, Math.sqrt(2 * 0.8 * f.accelMax * d) * (1.15 - 0.4 * c.prudence));
    // Une aile ne freine pas sous sa vitesse mini pour longer un obstacle : la marge tenue suffit.
    if (aile) pres = Math.max(pres, d > c.marge * 1.5 ? f.vitesseCroisiere : d > c.marge * 0.5 ? f.vitesseMin * 1.08 : 0);
    m = Math.min(m, pres);
    if (k.k[i] > 0) {
      // L'aile s'incline pour virer ; bien plus serré que son rayon, il faut repasser sur les rotors. Un peu plus
      // serré (une courbe reprise en vol ondule), elle ralentit à inclinaison égale.
      const large = aile && 1 / k.k[i] >= f.rayonVirage * 0.8;
      m = Math.min(m, large ? Math.sqrt(lateralAile(f) / k.k[i]) : Math.sqrt(lat / k.k[i]), aile && !large ? f.vitesseMin * 0.6 : Infinity);
    }
    // Les derniers mètres se descendent doucement.
    if (S.phase === 'atterrissage' && h < 12) m = Math.min(m, Math.max(0.5, 0.3 * h));
    v[i] = m;
  }
  v[0] = v0; v[n - 1] = 0;
  for (const i of k.arret) v[i] = 0;
  // Ce qu'il reste d'accélération quand on tourne.
  const reste = (i: number) => { if (aile && v[i] >= f.vitesseMin) return lon; const l = v[i] * v[i] * k.k[i]; return Math.min(lon, Math.sqrt(Math.max(0.04 * A * A, A * A - l * l))); };
  for (let i = 1; i < n; i++) v[i] = Math.min(v[i], Math.sqrt(v[i - 1] ** 2 + 2 * Math.min(reste(i - 1), reste(i)) * ds[i - 1]));
  for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * Math.min(reste(i + 1), reste(i)) * ds[i]));
  // En vol, la vitesse de départ est un fait : s'il faut freiner plus fort que prévu, on freine au maximum.
  if (v0 > v[0] + 0.05) {
    let w = v0;
    for (let i = 0; i < n && w > v[i]; i++) { v[i] = w; w = Math.sqrt(Math.max(0, w * w - 2 * A * ds[i])); }
  }

  // Temps, puis points tous les 0,45 s et 2,8 m au plus.
  const pts: PointVol[] = [], lignes: number[] = [], reprises: number[] = [];
  let t = 0, dist = 0;
  const g = ch.m.grille;
  const poser = (i: number, q: number, tt: number, ss: number, vv: number) => {
    const j = Math.min(n - 1, i + 1), x = k.x[i] + (k.x[j] - k.x[i]) * q, y = k.y[i] + (k.y[j] - k.y[i]) * q, z = k.z[i] + (k.z[j] - k.z[i]) * q;
    const e = q < 0.5 ? i : j, S = s[k.seg[e]], S2 = s[Math.min(s.length - 1, k.seg[e] + 1)], fr = k.f[e];
    // Cap imposé aux deux bouts : il tourne régulièrement de l'un à l'autre.
    let cap = NaN; if (S.cap !== null) cap = S2.cap === null ? S.cap : S.cap + (((S2.cap - S.cap + 540) % 360) - 180) * fr;
    const nac = S2.cap !== null && S.cap !== null ? S.nacelle + (S2.nacelle - S.nacelle) * fr : S.nacelle;
    pts.push({ p: [x + g.x0, y + g.y0, z + g.z0], t: tt, s: ss, v: vv, cap, nacelle: nac, sol: ch.sol(x, y) + g.z0, degagement: ch.d(x, y, z), phase: S.phase, wh: 0 });
    lignes.push(S.ligne); reprises.push(S.reprise ?? -1);
  };
  poser(0, 0, 0, 0, v[0]);
  let tp = 0, sp = 0;
  for (let i = 0; i < n - 1; i++) {
    const a = v[i], b = v[i + 1], L = ds[i], dt = a + b > 1e-6 ? (2 * L) / (a + b) : 0, acc = dt > 0 ? (b - a) / dt : 0;
    // Un tronçon peut être plus long qu'un pas de sortie : on le coupe dans le temps.
    const m = Math.max(1, Math.ceil(Math.max(dt / 0.45, L / 2.8)));
    for (let q = 1; q <= m; q++) {
      const u = (dt * q) / m, x = a * u + (acc * u * u) / 2, fin = i === n - 2 && q === m, suite = q < m ? dt / m : i < n - 2 ? (2 * ds[i + 1]) / Math.max(1e-6, v[i + 1] + v[i + 2]) : 0, sl = q < m ? L / m : i < n - 2 ? ds[i + 1] : 0;
      if (t + u - tp < 1e-4) continue;
      if (fin || t + u - tp + suite > 0.48 || dist + x - sp + sl > 2.95) { poser(i, L > 0 ? Math.min(1, x / L) : 1, t + u, dist + x, a + acc * u); tp = t + u; sp = dist + x; }
    }
    t += dt; dist += L;
  }

  orienter(pts);
  let wh = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dt = b.t - a.t;
    if (dt > 0) {
      const w = ventA(c.vent.vitesse, (a.p[2] + b.p[2]) / 2 - (a.sol + b.sol) / 2), ax = (b.p[0] - a.p[0]) / dt - vx * w, ay = (b.p[1] - a.p[1]) / dt - vy * w;
      wh += (puissance(f, Math.sqrt(ax * ax + ay * ay), (b.p[2] - a.p[2]) / dt) * dt) / 3600;
    }
    b.wh = wh;
  }
  return { points: pts, lignes: Int32Array.from(lignes), reprises: Int32Array.from(reprises), ventContraire: contraire, energie: wh };
}

/** Cap dans le sens de la marche là où rien n'est imposé, puis cap et nacelle tournés sans à-coup. */
function orienter(pts: PointVol[]): void {
  const n = pts.length, cap = new Float64Array(n);
  let dernier = NaN;
  for (let i = 0; i < n; i++) {
    let v = pts[i].cap;
    if (Number.isNaN(v)) {
      const a = pts[Math.max(0, i - 1)].p, b = pts[Math.min(n - 1, i + 1)].p, dx = b[0] - a[0], dy = b[1] - a[1];
      v = Math.hypot(dx, dy) > 0.15 * Math.abs(b[2] - a[2]) + 0.02 ? Math.atan2(dx, dy) / RAD : dernier;
    }
    dernier = cap[i] = v;
  }
  for (let i = n - 2; i >= 0; i--) if (Number.isNaN(cap[i])) cap[i] = cap[i + 1];
  for (let i = 0; i < n; i++) if (Number.isNaN(cap[i])) cap[i] = 0;
  for (let i = 1; i < n; i++) cap[i] = cap[i - 1] + (((cap[i] - cap[i - 1]) % 360) + 540) % 360 - 180;
  // Filtre dans les deux sens : pas de retard, le nez commence à tourner avant le virage.
  const doux = (l: Float64Array, tau: number) => {
    for (let i = 1; i < n; i++) l[i] = l[i - 1] + (l[i] - l[i - 1]) * (1 - Math.exp(-(pts[i].t - pts[i - 1].t) / tau));
    for (let i = n - 2; i >= 0; i--) l[i] = l[i + 1] + (l[i] - l[i + 1]) * (1 - Math.exp(-(pts[i + 1].t - pts[i].t) / tau));
  };
  const nac = Float64Array.from(pts, (p) => p.nacelle);
  doux(cap, 0.5); doux(nac, 0.4);
  // Et jamais plus vite que `w` degrés par seconde : la moyenne de deux limites, vers l'avant et vers l'arrière.
  const borner = (l: Float64Array, w: number) => {
    const a = l.slice(), b = l.slice(), d = (i: number) => w * (pts[i].t - pts[i - 1].t);
    for (let i = 1; i < n; i++) a[i] = Math.max(a[i - 1] - d(i), Math.min(a[i - 1] + d(i), l[i]));
    for (let i = n - 2; i >= 0; i--) b[i] = Math.max(b[i + 1] - d(i + 1), Math.min(b[i + 1] + d(i + 1), l[i]));
    for (let i = 0; i < n; i++) l[i] = (a[i] + b[i]) / 2;
  };
  borner(cap, 60); borner(nac, 60);
  for (let i = 0; i < n; i++) { pts[i].cap = ((cap[i] % 360) + 360) % 360; pts[i].nacelle = nac[i]; }
}
