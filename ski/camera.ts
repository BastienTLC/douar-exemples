// La caméra : suivre le skieur, descendre une piste, cadrer un objet. Elle vise le relief dessiné (pas l'altitude des
// données), reste au-dessus de la neige, et s'endort dès qu'elle est arrivée : au repos, aucune image n'est demandée.

import type { DouarMap } from '@parcelx/douar';
import { pointA } from './donnees/station';
import { vueStation } from './scene';
import type { Objet, Station, V3 } from './types';

const DEG = Math.PI / 180;
const ecart = (a: number, b: number) => ((b - a + 540) % 360) - 180;
/** Garde au-dessus de la neige (m). */
const GARDE = 14;
interface Pose { x: number; y: number; z: number; cap: number; pente: number; distance: number }
type Ligne = { ligne: Float64Array; cum: Float64Array };

export class CameraSki {
  /** Un geste sur la carte a repris la main. */
  surGeste?: () => void;
  /** À chaque image du survol : où l'on en est. */
  surSurvol?: (s: { point: V3; cap: number; metres: number; avance: number; vitesse: number }) => void;
  surFinSurvol?: () => void;
  private but: Pose | null = null;
  private pose: Pose | null = null;
  private vol: { l: Ligne; s: number; v: number; vise: number; total: number } | null = null;
  private raf = 0;
  private avant = 0;
  private fini = new AbortController();

  constructor(private map: DouarMap, private station: Station, private recul = 1, private econome = false) {
    for (const t of ['pointerdown', 'wheel'] as const) map.canvas.addEventListener(t, () => { if (this.but || this.vol) { this.lacher(); this.surGeste?.(); } }, { passive: true, signal: this.fini.signal });
  }

  private sol(x: number, y: number, sinon: number) { return this.map.groundHeight(x, y) ?? sinon; }
  /** D'où part un mouvement continu : la vue du moment. */
  private actuelle(vers: Pose): Pose {
    const c = this.map.camera, o = c.pos, d = Math.min(12000, Math.hypot(vers.x - o[0], vers.y - o[1], vers.z - o[2])), f = c.basis().fwd;
    return { x: o[0] + f[0] * d, y: o[1] + f[1] * d, z: o[2] + f[2] * d, cap: c.heading / DEG, pente: c.pitch / DEG, distance: d };
  }

  /** Le skieur est là, tourné vers `cap` (null : garder le cap). Appelé à chaque mesure ; le mouvement est lissé. */
  suivre(p: V3 | [number, number], cap: number | null, vitesse = 0) {
    this.vol = null;
    const z = this.sol(p[0], p[1], p[2] ?? this.station.alt[0]), avant = this.but;
    // Plus on va vite, plus on regarde loin.
    this.but = { x: p[0], y: p[1], z, cap: cap ?? avant?.cap ?? this.map.camera.heading / DEG, pente: -30, distance: (230 + Math.min(20, vitesse) * 7) * this.recul };
    this.pose ??= this.actuelle(this.but);
    this.lancer();
  }
  get suit() { return !!this.but && !this.vol; }

  /** Descend la ligne à `vitesse` m/s (au moins 12 s, au plus 2 min 30). */
  survoler(l: Ligne) {
    const total = l.cum[l.cum.length - 1], v = Math.max(total / 150, Math.min(total / 12, 22));
    this.vol = { l, s: 0, v: 0, vise: v, total };
    this.viserVol(0); this.pose = this.actuelle(this.but!); this.lancer();
  }
  private viserVol(s: number) {
    const { l, total } = this.vol!, a = pointA(l, s), b = pointA(l, Math.min(total, s + 90)), c = pointA(l, Math.max(0, Math.min(s, total - 90)));
    const dx = b[0] - (s > total - 90 ? c[0] : a[0]), dy = b[1] - (s > total - 90 ? c[1] : a[1]);
    const cap = Math.hypot(dx, dy) > 1 ? Math.atan2(dx, dy) / DEG : this.but?.cap ?? 0;
    this.but = { x: a[0], y: a[1], z: this.sol(a[0], a[1], a[2]), cap, pente: -26, distance: 210 * this.recul };
    return { a, cap };
  }

  lacher() { const v = !!this.vol; this.but = this.pose = this.vol = null; cancelAnimationFrame(this.raf); this.raf = 0; if (v) this.surFinSurvol?.(); }

  private lancer() { if (!this.raf) { this.avant = performance.now(); this.raf = requestAnimationFrame(this.image); } }
  private image = (t: number) => {
    this.raf = 0; if (!this.but || !this.pose) return;
    // Suivre dure des heures : une image sur deux suffit sur un téléphone, et la batterie tient.
    if (this.econome && !this.vol && t - this.avant < 30) { this.raf = requestAnimationFrame(this.image); return; }
    const dt = Math.min(0.1, Math.max(0, (t - this.avant) / 1000)), p = this.pose; this.avant = t;
    const v = this.vol;
    if (v) {
      v.v += (v.vise * Math.min(1, (v.total - v.s) / 60 + 0.15) - v.v) * (1 - Math.exp(-dt * 1.2));
      v.s = Math.min(v.total, v.s + v.v * dt);
      const { a, cap } = this.viserVol(v.s);
      this.surSurvol?.({ point: a, cap, metres: v.s, avance: v.s / v.total, vitesse: v.v });
    }
    const b = this.but, k = 1 - Math.exp(-dt * 3.2), kr = 1 - Math.exp(-dt * 1.7);
    p.x += (b.x - p.x) * k; p.y += (b.y - p.y) * k; p.z += (b.z - p.z) * k; p.cap += ecart(p.cap, b.cap) * kr; p.pente += (b.pente - p.pente) * kr; p.distance += (b.distance - p.distance) * kr;
    this.poser(p);
    if (v && v.s >= v.total - 0.5) { this.lacher(); return; }
    const repos = !v && Math.hypot(b.x - p.x, b.y - p.y, b.z - p.z) < 0.15 && Math.abs(ecart(p.cap, b.cap)) < 0.1 && Math.abs(p.distance - b.distance) < 0.5 && Math.abs(p.pente - b.pente) < 0.1;
    if (!repos) this.raf = requestAnimationFrame(this.image);
  };
  private poser(p: Pose) {
    // Une bosse derrière le skieur : on se redresse jusqu'à passer au-dessus d'elle.
    let pente = p.pente; const s = Math.sin(p.cap * DEG), c = Math.cos(p.cap * DEG);
    for (; pente > -80; pente -= 3) {
      const h = Math.cos(pente * DEG) * p.distance, z = p.z - Math.sin(pente * DEG) * p.distance;
      let libre = true; for (const f of [1, 0.66, 0.33]) if (this.sol(p.x - s * h * f, p.y - c * h * f, -1e4) + GARDE * f > p.z + (z - p.z) * f) { libre = false; break; }
      if (libre) break;
    }
    if (pente !== p.pente) p.pente += (pente - p.pente) * 0.25;
    this.map.jumpTo({ target: [p.x, p.y, p.z + 6], distance: p.distance, bearing: p.cap, pitch: Math.min(p.pente, pente + 6) });
  }

  /** Cadre un objet, de face depuis l'aval ; la feuille couvre le bas de l'écran (`cache`, 0 à 1). */
  cadrer(o: Objet, cache = 0.45) {
    this.lacher();
    const L = o.ligne, n = L.length, a = [L[0], L[1], L[2]], b = [L[n - 3], L[n - 2], L[n - 1]];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (let i = 0; i < n; i += 3) { x0 = Math.min(x0, L[i]); x1 = Math.max(x1, L[i]); y0 = Math.min(y0, L[i + 1]); y1 = Math.max(y1, L[i + 1]); }
    // On regarde vers le haut de la pente : une piste se lit de bas en haut de l'écran.
    const [bas, haut] = o.sorte === 'piste' ? [b, a] : [a, b], cap = Math.atan2(haut[0] - bas[0], haut[1] - bas[1]) / DEG;
    const taille = Math.max(300, Math.hypot(x1 - x0, y1 - y0)), pente = -48, d = taille * 1.75 * this.recul, dec = d * 0.36 * cache;
    return this.map.flyTo({ target: [(x0 + x1) / 2 - Math.sin(cap * DEG) * dec, (y0 + y1) / 2 - Math.cos(cap * DEG) * dec, (o.haut + o.bas) / 2], distance: d, bearing: cap, pitch: pente, duration: 1400 });
  }
  ensemble(cache = 0) { this.lacher(); return this.map.flyTo({ ...vueStation(this.station, cache), duration: 1600 }); }
  /** Nord en haut, puis de dessus, puis de trois quarts. */
  boussole() {
    this.lacher();
    const c = this.map.camera, o = c.pos, f = c.basis().fwd, cap = c.heading / DEG, pente = c.pitch / DEG;
    let d = 0; for (let k = 50; k < 20000; k *= 1.04) if (o[2] + f[2] * k < this.sol(o[0] + f[0] * k, o[1] + f[1] * k, -1e4)) { d = k; break; }
    if (!d) return this.ensemble();
    const target: V3 = [o[0] + f[0] * d, o[1] + f[1] * d, o[2] + f[2] * d], vue = Math.abs(ecart(cap, 0)) > 2 ? { bearing: 0, pitch: Math.max(-80, Math.min(-30, pente)) } : pente > -80 ? { bearing: 0, pitch: -88 } : { bearing: 0, pitch: -42 };
    return this.map.flyTo({ target, distance: d, ...vue, duration: 700 });
  }
  detruire() { this.lacher(); this.fini.abort(); }
}
