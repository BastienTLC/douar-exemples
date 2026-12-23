// Ce qui est sous le doigt : la piste ou la remontée la plus proche à l'écran, à 22 px CSS près, parmi celles qu'on
// voit (filtres, et rien de ce qu'une crête cache). Tout se calcule sur le processeur, sans attendre le GPU.
import type { Objet, Remontee, Scene } from '../types';
import { affichee } from './commun';
import { hauteurCable } from './remontees';
import { masque } from './sol';

const TOLERANCE = 22;
const auSol = new Float32Array(0), hauteurs = new WeakMap<Remontee, Float32Array>();
const cables = (r: Remontee) => { let h = hauteurs.get(r); if (!h) hauteurs.set(r, (h = Float32Array.from(r.cum, (s) => hauteurCable(r, s)))); return h; };

/** `x`, `y` : pixels CSS dans le canevas de la carte. */
export async function cibler(scene: Scene, x: number, y: number): Promise<Objet | null> {
  const { map, station, aspect } = scene, vp = map.camera.viewProj(), o = map.camera.pos, L = map.canvas.clientWidth, H = map.canvas.clientHeight;
  const trouves: { objet: Objet; d: number; p: [number, number, number] }[] = [];
  const voir = (objet: Objet, h: Float32Array) => {
    const l = objet.ligne; let ax = 0, ay = 0, aw = 0, d = TOLERANCE; const p: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < l.length; i += 3) {
      const X = l[i] - o[0], Y = l[i + 1] - o[1], Z = l[i + 2] + (h[i / 3] ?? 0) - o[2], w = vp[3] * X + vp[7] * Y + vp[11] * Z + vp[15];
      const bx = w > 1 ? (((vp[0] * X + vp[4] * Y + vp[8] * Z + vp[12]) / w) * 0.5 + 0.5) * L : 0, by = w > 1 ? (0.5 - ((vp[1] * X + vp[5] * Y + vp[9] * Z + vp[13]) / w) * 0.5) * H : 0;
      if (i && w > 1 && aw > 1) {
        const ux = bx - ax, uy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * ux + (y - ay) * uy) / (ux * ux + uy * uy || 1))), e = Math.hypot(ax + ux * t - x, ay + uy * t - y);
        // t est mesuré à l'écran : ramené dans l'espace, avec la perspective.
        if (e < d) { const k = (t * aw) / (w + (aw - w) * t); d = e; for (let c = 0; c < 3; c++) p[c] = l[i - 3 + c] + (l[i + c] - l[i - 3 + c]) * k; if (h.length) p[2] += h[i / 3 - 1] + (h[i / 3] - h[i / 3 - 1]) * k; }
      }
      ax = bx; ay = by; aw = w;
    }
    if (d < TOLERANCE) trouves.push({ objet, d, p });
  };
  for (const p of station.pistes) if (affichee(p, aspect)) voir(p, auSol);
  for (const r of station.remontees) voir(r, cables(r));
  trouves.sort((a, b) => a.d - b.d);
  for (const { objet, p } of trouves) { const w = Math.hypot(p[0] - o[0], p[1] - o[1], p[2] - o[2]); if (!masque(map, o, p[0], p[1], p[2], 5 + 0.004 * w)) return objet; }
  return null;
}
