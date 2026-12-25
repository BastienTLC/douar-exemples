// La caméra : cadrer un parcours, aller voir un lieu, suivre le marcheur, survoler la trace. Elle vise le relief dessiné,
// passe toujours au-dessus, tient compte des panneaux (`marges`), et s'endort dès qu'elle est arrivée. Un geste reprend
// la main aussitôt.
import type { DouarMap } from '@parcelx/douar';
import type { Couverture, Lieu, V2, V3 } from '../types';
import { pointA } from './trace';

const DEG = Math.PI / 180, RIEN: Couverture = { haut: 0, bas: 0, gauche: 0, droite: 0 };
const ecart = (a: number, b: number) => ((((b - a + 540) % 360) + 360) % 360) - 180, borne = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** Un point visé, d'où (cap, pente, distance), et où il tombe à l'écran (-1 à 1). */
interface Pose { x: number; y: number; z: number; cap: number; pente: number; distance: number; nx: number; ny: number }
const CHAMPS = ['x', 'y', 'z', 'pente', 'distance', 'nx', 'ny'] as const;

export class CameraRando {
  /** Un geste sur la carte a repris la main (suivi ou survol arrêté). */
  surGeste: (() => void) | null = null;
  /** Bandes couvertes par l'interface (px CSS) : ce que l'on vise tombe au milieu du reste. */
  marges: Couverture = RIEN;
  private but: Pose | null = null; private pose: Pose | null = null; private serre = 1;
  private vol: { l: Float64Array; cum: Float64Array; s: number; v: number; vise: number; sur: (s: number) => void; fin: () => void } | null = null;
  private raf = 0; private avant = 0; private tactile = matchMedia('(pointer: coarse)').matches; private fini = new AbortController();

  /** `econome` : vrai en économie d'énergie ; le suivi va alors droit au but, une image par mesure. */
  constructor(private map: DouarMap, private econome: () => boolean = () => false) {
    for (const t of ['pointerdown', 'wheel'] as const) map.canvas.addEventListener(t, () => { if (this.but) { this.lacher(); this.surGeste?.(); } }, { passive: true, signal: this.fini.signal });
  }
  get suit() { return !!this.but && !this.vol; }
  get survole() { return !!this.vol; }

  private sol(x: number, y: number, sinon: number) { return this.map.groundHeight(x, y) ?? sinon; }
  private get L() { return this.map.canvas.clientWidth || 1; } private get H() { return this.map.canvas.clientHeight || 1; }
  /** Milieu de la partie libre de l'écran ; `v` : plus bas (0,5 au milieu, 0,67 au tiers bas). */
  private milieu(m: Couverture, v = 0.5): V2 { const y = m.haut + (this.H - m.haut - m.bas) * v; return [(m.gauche - m.droite) / this.L, 1 - (2 * y) / this.H]; }
  private axes(cap: number, pente: number): [V3, V3, V3] { const a = cap * DEG, b = pente * DEG, s = Math.sin(a), c = Math.cos(a), p = Math.sin(b), q = Math.cos(b); return [[s * q, c * q, p], [c, -s, 0], [-s * p, -c * p, q]]; }
  /** Où se tient la caméra pour cette pose. */
  private oeil(p: Pose, pente = p.pente): V3 {
    const [f, d, h] = this.axes(p.cap, pente), ty = Math.tan(this.map.camera.fovY / 2), a = p.nx * ty * this.map.camera.aspect, b = p.ny * ty, D = p.distance;
    return [p.x - (f[0] + d[0] * a + h[0] * b) * D, p.y - (f[1] + d[1] * a + h[1] * b) * D, p.z - (f[2] + d[2] * a + h[2] * b) * D];
  }
  /** Le relief laisse-t-il voir le point visé, avec de la marge sous la caméra ? */
  private libre(p: Pose, pente: number) {
    const o = this.oeil(p, pente), garde = 12 + 0.06 * p.distance;
    for (const t of [1, 0.8, 0.6, 0.42, 0.26, 0.14]) if (this.sol(p.x + (o[0] - p.x) * t, p.y + (o[1] - p.y) * t, -1e4) + garde * t > p.z + (o[2] - p.z) * t) return false;
    return true;
  }
  /** La pente la plus douce, à partir de celle voulue, d'où rien ne cache le point. */
  private degager(p: Pose) { let q = p.pente; while (q > -84 && !this.libre(p, q)) q -= 3; return Math.max(q, -86); }
  private envoler(p: Pose, duree: number) {
    const o = this.oeil(p), sol = this.sol(o[0], o[1], -1e4) + 30; if (o[2] < sol) o[2] = sol;
    return this.map.flyTo({ position: o, bearing: p.cap, pitch: p.pente, duration: this.econome() ? 0 : duree });
  }
  /** Ce que la caméra regarde : le sol au centre, sa distance. */
  private regard(): { p: V3; d: number } {
    const c = this.map.camera, o = c.pos, f = c.basis().fwd; let d = 0;
    for (let k = 40; k < 40000; k *= 1.03) if (o[2] + f[2] * k < this.sol(o[0] + f[0] * k, o[1] + f[1] * k, -1e4)) { d = k; break; }
    d ||= 2000; return { p: [o[0] + f[0] * d, o[1] + f[1] * d, o[2] + f[2] * d], d };
  }

  /** Le parcours entier, dans la partie libre de l'écran. Garde le cap. */
  cadrer(ligne: Float64Array, marges: Couverture = this.marges): Promise<void> {
    this.lacher(); const n = ligne.length / 3; if (n < 1) return Promise.resolve();
    const pas = Math.max(1, Math.floor(n / 300)), P: V3[] = []; let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = 0;
    for (let i = 0; i < n; i += i + pas < n || i === n - 1 ? pas : n - 1 - i) { const x = ligne[3 * i], y = ligne[3 * i + 1], z = this.sol(x, y, ligne[3 * i + 2]) || 0; P.push([x, y, z]); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); z0 += z; }
    const taille = Math.max(250, Math.hypot(x1 - x0, y1 - y0)), portee = this.map.settings.viewDistance;
    // Plus c'est grand, plus on regarde de haut : le relief ne doit rien cacher, ni la fin sortir de la vue.
    const cap = this.map.camera.heading / DEG, pente = -borne(48 + 34 * (taille / (portee * 1.1)), 48, 82), [f, d, h] = this.axes(cap, pente);
    const L = this.L, H = this.H, ty = Math.tan(this.map.camera.fovY / 2), pix = (2 * ty) / H, b = 34, gx = marges.gauche + b, gy = marges.haut + b, l = Math.max(80, L - marges.droite - b - gx), t = Math.max(80, H - marges.bas - b - gy);
    let D = taille * 1.4; const o: V3 = [(x0 + x1) / 2 - f[0] * D, (y0 + y1) / 2 - f[1] * D, z0 / P.length - f[2] * D];
    for (let k = 0; k < 24; k++) {
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity, derriere = false, moyen = 0;
      for (const [x, y, z] of P) { const X = x - o[0], Y = y - o[1], Z = z - o[2], w = X * f[0] + Y * f[1] + Z * f[2]; if (w < 20) { derriere = true; continue; } moyen += w; const u = (X * d[0] + Y * d[1]) / (w * pix) + L / 2, v = H / 2 - (X * h[0] + Y * h[1] + Z * h[2]) / (w * pix); a0 = Math.min(a0, u); a1 = Math.max(a1, u); b0 = Math.min(b0, v); b1 = Math.max(b1, v); }
      if (derriere) { for (let i = 0; i < 3; i++) o[i] -= f[i] * D * 0.4; D *= 1.4; continue; }
      D = moyen / P.length; const e = Math.max((a1 - a0) / l, (b1 - b0) / t, 420 / D), dx = ((a0 + a1) / 2 - gx - l / 2) * pix * D, dy = (gy + t / 2 - (b0 + b1) / 2) * pix * D;
      for (let i = 0; i < 3; i++) o[i] += d[i] * dx + h[i] * dy - f[i] * D * (e - 1) * 0.8;
    }
    o[2] = Math.max(o[2], this.sol(o[0], o[1], -1e4) + 60); return this.map.flyTo({ position: o, bearing: cap, pitch: pente, duration: this.econome() ? 0 : 1300 });
  }
  /** Va voir un lieu, d'assez près pour le situer, sans rien devant. */
  versLieu(l: Pick<Lieu, 'x' | 'y' | 'z'>): Promise<void> {
    this.lacher(); const c = this.map.camera, [nx, ny] = this.milieu(this.marges), loin = Math.hypot(l.x - c.pos[0], l.y - c.pos[1]);
    const p: Pose = { x: l.x, y: l.y, z: this.sol(l.x, l.y, l.z || 1500), cap: c.heading / DEG, pente: borne(c.pitch / DEG, -60, -34), distance: borne(loin, 700, 2200), nx, ny }; p.pente = this.degager(p);
    return this.envoler(p, borne(700 + loin / 12, 800, 2200));
  }

  /** Le marcheur est là, tourné vers `cap` (null : garder le cap). À chaque mesure ; la carte tourne dans le sens de la marche. */
  suivre(position: V2 | V3, cap: number | null) {
    if (this.vol) this.lacher(); const la = this.but, [nx, ny] = this.milieu(this.marges, 0.68), eco = this.econome();
    // La distance d'où l'on regardait, si elle convient à la marche.
    const distance = la?.distance ?? borne(this.regard().d, 260, 1100), actuel = la?.cap ?? this.map.camera.heading / DEG, but: Pose = { x: position[0], y: position[1], z: this.sol(position[0], position[1], position[2] ?? 1500), cap: cap !== null && Math.abs(ecart(actuel, cap)) > (eco ? 12 : 7) ? cap : actuel, pente: -44, distance, nx, ny };
    // On marche des heures : la carte ne se redessine que tous les quelques pas, le point, lui, avance à chaque mesure.
    if (la && Math.hypot(la.x - but.x, la.y - but.y) < Math.max(2.5, distance * (eco ? 0.02 : 0.012)) && la.cap === but.cap && la.nx === nx && la.ny === ny) return;
    but.pente = this.degager(but); this.but = but; this.serre = 1; this.pose ??= this.actuelle(but);
    if (eco) { Object.assign(this.pose, but); this.poser(but); } else this.lancer();
  }
  /** Survole le parcours, de 45 s à 2 min 30. `surAvance` à chaque image ; la promesse se résout à l'arrivée ou au premier geste. */
  survoler(ligne: Float64Array, cum: Float64Array, surAvance: (abscisse: number) => void, depuis = 0): Promise<void> {
    this.lacher(); const total = cum[cum.length - 1] ?? 0; if (total < 20) return Promise.resolve();
    return new Promise((fin) => { this.vol = { l: ligne, cum, s: depuis, v: 0, vise: borne(total / borne(total / 160, 45, 150), 12, 600), sur: surAvance, fin }; this.but = this.viserVol(depuis); this.pose = this.actuelle(this.but); this.serre = 0.45; this.lancer(); });
  }
  private viserVol(s: number): Pose {
    const { l, cum, vise } = this.vol!, total = cum[cum.length - 1], D = borne(vise * 6, 420, 2600), [nx, ny] = this.milieu(this.marges, 0.58), q: V3 = [0, 0, 0]; let x = 0, y = 0, z = 0, m = 0;
    // On vise la moyenne d'un bout de trace : les lacets ne secouent pas l'image.
    const a = pointA(l, cum, s, [0, 0, 0]); for (let k = -2; k <= 4; k++) { pointA(l, cum, borne(s + k * D * 0.06, 0, total), q); const p = 3 - Math.abs(k - 1) * 0.7; x += q[0] * p; y += q[1] * p; z += this.sol(q[0], q[1], q[2] || 1500) * p; m += p; }
    x /= m; y /= m; z /= m; let vx = 0, vy = 0; for (const k of [0.5, 0.9, 1.4]) { pointA(l, cum, Math.min(total, s + D * k), q); vx += q[0] - a[0]; vy += q[1] - a[1]; }
    const cap = Math.hypot(vx, vy) > D * 0.15 ? Math.atan2(vx, vy) / DEG : this.but?.cap ?? this.map.camera.heading / DEG, p: Pose = { x, y, z, cap, pente: -31, distance: D, nx, ny }; p.pente = this.degager(p); return p;
  }

  /** Rend la main : plus rien ne bouge. */
  lacher() { const v = this.vol; this.but = this.pose = this.vol = null; cancelAnimationFrame(this.raf); this.raf = 0; v?.fin(); }

  /** D'où part un mouvement continu : la vue du moment, exprimée autour du point visé. */
  private actuelle(b: Pose): Pose {
    const c = this.map.camera, { p, d } = this.regard(); return { x: p[0], y: p[1], z: p[2], cap: c.heading / DEG, pente: c.pitch / DEG, distance: borne(d, b.distance * 0.3, b.distance * 8), nx: 0, ny: 0 };
  }
  private lancer() { if (!this.raf) { this.avant = performance.now(); this.raf = requestAnimationFrame(this.image); } }
  private image = (t: number) => {
    this.raf = 0; const v = this.vol, p = this.pose; if (!this.but || !p) return;
    if (!v && this.tactile && t - this.avant < 30) { this.raf = requestAnimationFrame(this.image); return; }
    const dt = borne((t - this.avant) / 1000, 0, 0.06); this.avant = t;
    if (v) {
      const total = v.cum[v.cum.length - 1]; v.v += (v.vise * Math.min(1, (total - v.s) / (v.vise * 3) + 0.12) - v.v) * (1 - Math.exp(-dt * 0.9)); v.s = Math.min(total, v.s + v.v * dt); this.but = this.viserVol(v.s); v.sur(v.s); if (!this.vol) return;
      // On démarre en douceur, puis on colle à la trace.
      this.serre = Math.min(1.5, this.serre + dt * 0.5);
    }
    const b = this.but, k = 1 - Math.exp(-dt * 3 * this.serre), kc = 1 - Math.exp(-dt * (v ? 0.75 : 1.8));
    // Se redresser devant une bosse presse ; se recoucher ensuite, non.
    for (const c of CHAMPS) p[c] += (b[c] - p[c]) * (c === 'pente' ? 1 - Math.exp(-dt * (b.pente < p.pente ? 2.6 : 0.5)) : k); p.cap += ecart(p.cap, b.cap) * kc; this.poser(p);
    if (v && v.s >= v.cum[v.cum.length - 1] - 0.5) { this.lacher(); return; }
    if (v || CHAMPS.some((c) => Math.abs(b[c] - p[c]) > (c[0] === 'n' ? 0.002 : c === 'pente' ? 0.1 : 0.0008 * b.distance)) || Math.abs(ecart(p.cap, b.cap)) > 0.1) this.raf = requestAnimationFrame(this.image);
  };
  private poser(p: Pose) {
    const o = this.oeil(p), mini = this.sol(o[0], o[1], -1e4) + 10 + 0.03 * p.distance; if (o[2] < mini) o[2] = mini;
    this.map.jumpTo({ position: o, bearing: ((p.cap % 360) + 360) % 360, pitch: p.pente });
  }

  /** Le nord en haut ; déjà fait, vu de dessus ; déjà fait, de trois quarts. */
  boussole(): Promise<void> {
    const suivi = this.but; if (suivi) { this.lacher(); this.surGeste?.(); } const c = this.map.camera, { p, d } = this.regard(), pente = c.pitch / DEG, nord = Math.abs(ecart(c.heading / DEG, 0)) < 2;
    const but: Pose = { x: p[0], y: p[1], z: p[2], cap: 0, pente: !nord ? pente : pente > -80 ? -88 : -42, distance: d, nx: 0, ny: 0 }; if (but.pente > -80) but.pente = this.degager(but); return this.envoler(but, 700);
  }
  detruire() { this.lacher(); this.fini.abort(); }
}
