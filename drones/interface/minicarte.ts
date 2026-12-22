// La minicarte : le relief et le sursol de la zone vus de dessus, tirés des mêmes mesures LiDAR que le
// calcul (pas une image de fond), avec la trajectoire, le poste du télépilote et le drone.

import { NATURE, type Monde, type Trajectoire, type V2, type V3 } from '../types';
import { parDegagement, T, toile } from './toile';

export class Minicarte {
  trajectoire: Trajectoire | null = null; marge = 3; drone: { p: V3; cap: number } | null = null; pilote: V3 | null = null; surprises: V2[] = [];
  surClic: ((p: V2) => void) | null = null;
  private fond: HTMLCanvasElement | null = null; private g: Monde['grille'] | null = null;
  constructor(private c: HTMLCanvasElement) {
    c.addEventListener('click', (e) => { if (!this.g) return; const r = c.getBoundingClientRect(), k = this.cadre(r.width, r.height); this.surClic?.([this.g.x0 + (e.clientX - r.left - k.ox) / k.e, this.g.y0 + this.g.ny * this.g.pas - (e.clientY - r.top - k.oy) / k.e]); });
  }
  private cadre(w: number, h: number) { const g = this.g!, e = Math.min(w / (g.nx * g.pas), h / (g.ny * g.pas)); return { e, ox: (w - g.nx * g.pas * e) / 2, oy: (h - g.ny * g.pas * e) / 2 }; }

  charger(m: Monde) {
    const { nx, ny, pas } = (this.g = m.grille), f = (this.fond = document.createElement('canvas'));
    f.width = nx; f.height = ny;
    const x = f.getContext('2d')!, im = x.createImageData(nx, ny), z = m.dessus;
    const tons: Record<number, number[]> = { [NATURE.sol]: [38, 48, 54], [NATURE.vegetation]: [36, 62, 50], [NATURE.bati]: [92, 104, 112], [NATURE.sursol]: [255, 176, 32], [NATURE.pont]: [80, 88, 94], [NATURE.eau]: [20, 52, 78] };
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const o = j * nx + i, a = z[j * nx + Math.min(nx - 1, i + 1)] - z[j * nx + Math.max(0, i - 1)], b = z[Math.min(ny - 1, j + 1) * nx + i] - z[Math.max(0, j - 1) * nx + i];
      // Soleil au nord-ouest, convention des cartes.
      const l = (2 * pas + 0.75 * (a - b)) / Math.hypot(a, b, 2 * pas) / 1.45, k = 0.45 + 0.75 * Math.max(0, Math.min(1.5, l)), t = tons[m.nature[o]] ?? tons[0], q = ((ny - 1 - j) * nx + i) * 4;
      im.data[q] = t[0] * k; im.data[q + 1] = t[1] * k; im.data[q + 2] = t[2] * k; im.data[q + 3] = 255;
    }
    x.putImageData(im, 0, 0);
    this.dessiner();
  }

  /** Entre deux lieux : plus rien de l'ancien. */
  vider() { this.g = this.fond = this.trajectoire = this.drone = this.pilote = null; this.surprises = []; toile(this.c); }

  dessiner() {
    const o = this.g && this.fond ? toile(this.c) : null;
    if (!o) return;
    const { x, w, h } = o, g = this.g!, k = this.cadre(w, h), X = (v: number) => k.ox + (v - g.x0) * k.e, Y = (v: number) => k.oy + (g.y0 + g.ny * g.pas - v) * k.e;
    x.imageSmoothingQuality = 'high'; x.drawImage(this.fond!, k.ox, k.oy, g.nx * g.pas * k.e, g.ny * g.pas * k.e);
    const t = this.trajectoire;
    if (t) { x.lineWidth = 1.6; x.lineJoin = 'round'; for (let i = 0; i + 3 < t.points.length; i += 3) { const a = t.points[i], b = t.points[i + 3]; x.strokeStyle = a.phase === 'decollage' || a.phase === 'atterrissage' ? T.citron : parDegagement(a.degagement, this.marge); x.beginPath(); x.moveTo(X(a.p[0]), Y(a.p[1])); x.lineTo(X(b.p[0]), Y(b.p[1])); x.stroke(); } }
    for (const s of this.surprises) { x.strokeStyle = T.rouge; x.lineWidth = 1.5; const a = X(s[0]), b = Y(s[1]); x.beginPath(); x.moveTo(a - 4, b - 4); x.lineTo(a + 4, b + 4); x.moveTo(a + 4, b - 4); x.lineTo(a - 4, b + 4); x.stroke(); }
    if (this.pilote) { x.fillStyle = T.fond; x.strokeStyle = T.encre; x.lineWidth = 1.5; x.beginPath(); x.arc(X(this.pilote[0]), Y(this.pilote[1]), 3.5, 0, 7); x.fill(); x.stroke(); }
    if (this.drone) { x.save(); x.translate(X(this.drone.p[0]), Y(this.drone.p[1])); x.rotate((this.drone.cap * Math.PI) / 180); x.fillStyle = '#fff'; x.strokeStyle = T.fond; x.lineWidth = 1.5; x.beginPath(); x.moveTo(0, -8); x.lineTo(5.5, 6); x.lineTo(0, 3); x.lineTo(-5.5, 6); x.closePath(); x.stroke(); x.fill(); x.restore(); }
  }
}
