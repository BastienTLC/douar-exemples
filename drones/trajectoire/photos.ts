// Les photos : où tombe leur image au sol, et ce que le relevé couvre vraiment.

import type { FicheDrone, Trajectoire, V2, V3 } from '../types';
import type { Champ } from './champ';

type Photo = Trajectoire['photos'][number];
type Camera = NonNullable<FicheDrone['camera']>;
const RAD = Math.PI / 180;

/** Emprise d'une photo prise en `p` (Lambert 93) : coins haut gauche, haut droit, bas droit, bas gauche de l'image. */
export function emprise(ch: Champ, p: V3, cap: number, nacelle: number, k: Camera, loin: number): V3[] {
  const sc = Math.sin(cap * RAD), cc = Math.cos(cap * RAD), sn = Math.sin(nacelle * RAD), cn = Math.cos(nacelle * RAD), o = ch.vers(p);
  return ([[-1, 1], [1, 1], [1, -1], [-1, -1]] as V2[]).map(([a, b]) => {
    const u = (a * k.capteurL) / 2 / k.focale, v = (b * k.capteurH) / 2 / k.focale;
    const d: V3 = [sc * cn + cc * u - sc * sn * v, cc * cn - sc * u - cc * sn * v, sn + cn * v], n = Math.hypot(...d); d[0] /= n; d[1] /= n; d[2] /= n;
    let t = 0;
    if (nacelle < -60 && d[2] < -0.2) { // vers le bas : le terrain, par approches successives
      for (let q = 0; q < 12; q++) { const h = o[2] + d[2] * t - ch.sol(o[0] + d[0] * t, o[1] + d[1] * t); if (Math.abs(h) < 0.05) break; t = Math.max(0, t - (h / d[2]) * 0.9); }
    } else { // de côté : le premier obstacle touché, ou `loin`
      for (t = 1; t < loin * 3; ) { const e = ch.d(o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t); if (e < 0.6) break; t += Math.max(0.5, Math.min(4, e * 0.9)); }
      if (t >= loin * 3) t = loin;
    }
    return ch.monde([o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t]);
  });
}

const dansQuad = (q: V3[], x: number, y: number) => { let s = 0; for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4], c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]); if (c > 0) s++; else if (c < 0) s--; } return Math.abs(s) === 4; };
export function dansPolygone(z: V2[], x: number, y: number): boolean {
  let d = false;
  for (let i = 0, j = z.length - 1; i < z.length; j = i++) if (z[i][1] > y !== z[j][1] > y && x < ((z[j][0] - z[i][0]) * (y - z[i][1])) / (z[j][1] - z[i][1]) + z[i][0]) d = !d;
  return d;
}

export interface Couverture { /** Part de la zone vue au moins une, trois, cinq fois. */ une: number; trois: number; cinq: number; /** Nombre moyen de photos par point. */ moyenne: number; surface: number }

/** Combien de photos voient chaque point de la zone (Lambert 93), sur une trame de `pas` mètres. */
export function couverture(photos: Photo[], zone: V2[], pas = 4): Couverture {
  const xs = zone.map((p) => p[0]), ys = zone.map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), L = Math.max(...xs) - x0, H = Math.max(...ys) - y0;
  pas = Math.max(pas, Math.sqrt((L * H) / 40000));
  const nx = Math.max(1, Math.ceil(L / pas)), ny = Math.max(1, Math.ceil(H / pas)), n = new Uint16Array(nx * ny);
  for (const f of photos) {
    const q = f.emprise, a = Math.max(0, Math.floor((Math.min(q[0][0], q[1][0], q[2][0], q[3][0]) - x0) / pas)), b = Math.min(nx - 1, Math.ceil((Math.max(q[0][0], q[1][0], q[2][0], q[3][0]) - x0) / pas));
    const c = Math.max(0, Math.floor((Math.min(q[0][1], q[1][1], q[2][1], q[3][1]) - y0) / pas)), d = Math.min(ny - 1, Math.ceil((Math.max(q[0][1], q[1][1], q[2][1], q[3][1]) - y0) / pas));
    for (let j = c; j <= d; j++) for (let i = a; i <= b; i++) if (dansQuad(q, x0 + (i + 0.5) * pas, y0 + (j + 0.5) * pas)) n[j * nx + i]++;
  }
  let t = 0, u = 0, tr = 0, cq = 0, s = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (dansPolygone(zone, x0 + (i + 0.5) * pas, y0 + (j + 0.5) * pas)) { const v = n[j * nx + i]; t++; s += v; if (v) u++; if (v > 2) tr++; if (v > 4) cq++; }
  t = Math.max(1, t);
  return { une: u / t, trois: tr / t, cinq: cq / t, moyenne: s / t, surface: t * pas * pas };
}
