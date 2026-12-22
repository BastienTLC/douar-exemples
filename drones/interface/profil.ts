// Le profil du vol : le sol, ce qui dépasse, et la trajectoire colorée par son dégagement. Dessous, deux
// bandes à leur propre échelle : la réception GNSS et la liaison radio. Survoler lit, glisser parcourt.

import { hauteur } from '../monde/grille';
import type { Monde, Trajectoire } from '../types';
import { metres, nombre, parDegagement, T, toile } from './toile';

const GAUCHE = 46, DROITE = 14, HAUT = 14, BANDES = 34;

export interface Bandes { gnss?: { s: Float32Array; hdop: Float32Array }; liaison?: { s: Float32Array; vue: Uint8Array; margeDb: Float32Array } }

export class Profil {
  t: Trajectoire | null = null; marge = 3; plafond = 120; s = 0; bandes: Bandes = {};
  /** Le survol ou le glissement montre un point de la trajectoire (null : la souris est partie). */
  surPoint: ((i: number | null, glisse: boolean) => void) | null = null;
  private monde: Monde | null = null; private dessus: number[] = []; private survol: number | null = null; private base: HTMLCanvasElement | null = null; private sale = true; private z0 = 0; private z1 = 1;

  constructor(private c: HTMLCanvasElement, private bulle: HTMLElement) {
    let tient = false;
    const lire = (e: PointerEvent) => {
      if (!this.t) return;
      const r = c.getBoundingClientRect(), k = Math.min(1, Math.max(0, (e.clientX - r.left - GAUCHE) / (r.width - GAUCHE - DROITE)));
      this.survol = this.indice(k * this.t.longueur);
      this.surPoint?.(this.survol, tient);
      this.dessiner();
    };
    c.addEventListener('pointerdown', (e) => { tient = true; c.setPointerCapture(e.pointerId); lire(e); });
    c.addEventListener('pointermove', lire);
    c.addEventListener('pointerup', () => (tient = false));
    c.addEventListener('pointerleave', () => { this.survol = null; this.surPoint?.(null, false); this.dessiner(); });
    // Le clavier aussi parcourt le vol.
    c.tabIndex = 0;
    c.addEventListener('keydown', (e) => {
      if (!this.t || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      this.survol = Math.min(this.t.points.length - 1, Math.max(0, (this.survol ?? this.indice(this.s)) + (e.key === 'ArrowRight' ? 4 : -4)));
      this.surPoint?.(this.survol, true); this.dessiner();
    });
    new ResizeObserver(() => { this.sale = true; this.dessiner(); }).observe(c);
  }

  indice(s: number) { const p = this.t!.points; let a = 0, b = p.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (p[m].s <= s) a = m; else b = m; } return s - p[a].s < p[b].s - s ? a : b; }

  montrer(t: Trajectoire | null, monde: Monde | null, marge: number, plafond: number) {
    this.t = t; this.monde = monde; this.marge = marge; this.plafond = plafond; this.bandes = {}; this.s = 0; this.survol = null; this.sale = true;
    this.dessus = t && monde ? t.points.map((q) => hauteur(monde.grille, monde.dessus, q.p[0], q.p[1])) : [];
    this.dessiner();
  }
  rafraichir() { this.sale = true; this.dessiner(); }

  private x = (s: number, w: number) => GAUCHE + (s / Math.max(1, this.t!.longueur)) * (w - GAUCHE - DROITE);
  private y = (z: number, h: number) => HAUT + (1 - (z - this.z0) / (this.z1 - this.z0)) * (h - HAUT - BANDES - 6);

  /** Le fond ne change qu'avec la trajectoire : dessiné une fois, recopié ensuite. */
  private fond(w: number, h: number) {
    const b = (this.base ??= document.createElement('canvas')), r = this.c.width / w;
    b.width = this.c.width; b.height = this.c.height;
    const x = b.getContext('2d')!, p = this.t!.points;
    x.setTransform(r, 0, 0, r, 0, 0);
    this.z0 = Math.min(...p.map((q) => q.sol)) - 4;
    this.z1 = Math.max(...p.map((q) => q.p[2]), ...this.dessus) + 10;
    if (this.z1 - this.z0 < 50) this.z1 = this.z0 + 50;
    const bas = h - BANDES - 6;
    x.font = `10px ${T.mono}`; x.textBaseline = 'middle';
    // Graduations : quatre altitudes au plus, rondes.
    const pas = [10, 20, 25, 50, 100, 200, 500].find((k) => (this.z1 - this.z0) / k <= 4.5) ?? 1000;
    x.fillStyle = T.doux; x.strokeStyle = T.filet; x.lineWidth = 1; x.textAlign = 'right';
    for (let z = Math.ceil(this.z0 / pas) * pas; z < this.z1; z += pas) { const y = Math.round(this.y(z, h)) + 0.5; if (y > bas - 5) continue; x.beginPath(); x.moveTo(GAUCHE, y); x.lineTo(w - DROITE, y); x.stroke(); x.fillText(nombre(z), GAUCHE - 8, y); }
    const aire = (f: (i: number) => number, coul: string) => { x.beginPath(); x.moveTo(this.x(0, w), bas); p.forEach((q, i) => x.lineTo(this.x(q.s, w), this.y(f(i), h))); x.lineTo(this.x(this.t!.longueur, w), bas); x.closePath(); x.fillStyle = coul; x.fill(); };
    aire((i) => this.dessus[i], T.obstacle);
    aire((i) => p[i].sol, T.sol);
    x.beginPath(); p.forEach((q, i) => x[i ? 'lineTo' : 'moveTo'](this.x(q.s, w), this.y(q.sol, h))); x.strokeStyle = T.solTrait; x.stroke();
    // Le plafond légal, au-dessus du sol.
    x.save(); x.beginPath(); x.rect(GAUCHE, HAUT - 8, w - GAUCHE - DROITE, bas - HAUT + 8); x.clip(); x.setLineDash([3, 4]); x.strokeStyle = T.sombre; x.beginPath(); p.forEach((q, i) => x[i ? 'lineTo' : 'moveTo'](this.x(q.s, w), this.y(q.sol + this.plafond, h))); x.stroke(); x.restore();
    // La trajectoire, par tronçons de même couleur.
    x.lineWidth = 2; x.lineJoin = 'round';
    for (let i = 0; i + 1 < p.length;) {
      const vert = (k: number) => p[k].phase === 'decollage' || p[k].phase === 'atterrissage';
      const coul = (k: number) => (vert(k) ? T.citron : parDegagement(p[k].degagement, this.marge)), c0 = coul(i);
      x.strokeStyle = c0; x.beginPath(); x.moveTo(this.x(p[i].s, w), this.y(p[i].p[2], h));
      do { i++; x.lineTo(this.x(p[i].s, w), this.y(p[i].p[2], h)); } while (i + 1 < p.length && coul(i) === c0);
      x.stroke();
    }
    // Les bandes : une ligne par mesure, son nom à gauche.
    const bande = (rang: number, nom: string, s: Float32Array | undefined, coul: (i: number) => string) => {
      const y = bas + 9 + rang * 13;
      x.fillStyle = T.doux; x.textAlign = 'right'; x.fillText(nom, GAUCHE - 8, y + 3);
      if (!s) { x.fillStyle = T.filet; x.fillRect(GAUCHE, y, w - GAUCHE - DROITE, 6); return; }
      for (let i = 0; i < s.length; i++) { const a = this.x(s[i], w), z = i + 1 < s.length ? this.x(s[i + 1], w) : w - DROITE; x.fillStyle = coul(i); x.fillRect(a, y, Math.max(0.6, z - a + 0.4), 6); }
    };
    const { gnss: g, liaison: l } = this.bandes;
    bande(0, 'GNSS', g?.s, (i) => (g!.hdop[i] > 4 ? T.rouge : g!.hdop[i] > 1.8 ? T.ambre : '#4d6b2a'));
    bande(1, 'radio', l?.s, (i) => (l!.margeDb[i] < 6 ? T.rouge : l!.vue[i] ? '#4d6b2a' : T.ambre));
  }

  dessiner() {
    const o = toile(this.c);
    if (!o || !this.t || !this.monde || this.t.points.length < 2) { this.bulle.hidden = true; return; }
    const { x, w, h } = o;
    if (this.sale || this.base?.width !== this.c.width || this.base?.height !== this.c.height) { this.fond(w, h); this.sale = false; }
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(this.base!, 0, 0); x.restore();
    const curseur = (i: number, coul: string, plein: boolean) => {
      const q = this.t!.points[i], a = this.x(q.s, w), b = this.y(q.p[2], h);
      x.strokeStyle = coul; x.lineWidth = 1; x.globalAlpha = 0.6; x.beginPath(); x.moveTo(a, HAUT - 6); x.lineTo(a, h - 4); x.stroke(); x.globalAlpha = 1;
      x.beginPath(); x.arc(a, b, 5, 0, 7); x.fillStyle = T.fond; x.fill(); x.beginPath(); x.arc(a, b, 3.5, 0, 7); x.fillStyle = plein ? coul : T.fond; x.fill(); x.lineWidth = 1.5; x.strokeStyle = coul; x.stroke();
    };
    if (this.s > 0) curseur(this.indice(this.s), T.encre, true);
    if (this.survol == null) { this.bulle.hidden = true; return; }
    const q = this.t.points[this.survol];
    curseur(this.survol, T.bleu, false);
    this.bulle.hidden = false;
    this.bulle.innerHTML = `<b>${nombre(q.p[2] - q.sol)} m</b> au-dessus du sol<br><b>${nombre(q.degagement, 1)}${q.degagement >= 63 ? '+' : ''} m</b> de l’obstacle le plus proche<br>${nombre(q.v * 3.6)} km/h · ${metres(q.s)}`;
    const gauche = this.x(q.s, w), l = this.bulle.offsetWidth;
    this.bulle.style.transform = `translate(${Math.round(Math.min(w - l - 6, Math.max(6, gauche - l / 2)))}px, calc(-100% - 6px))`;
  }
}
