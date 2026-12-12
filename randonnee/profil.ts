// Le profil en long : l'altitude au fil de la distance, dessiné sur un canvas. Le survol rend la
// distance pointée (pour la montrer sur la carte), et `curseur()` montre celle que pointe la carte.

import { classeDePente, km, penteA, PENTES, pointA, type Mesure, type Trace } from './trace';

const MARGE = { haut: 14, droite: 14, bas: 22, gauche: 46 };

/** Un pas « rond » (1, 2, 5 × 10ⁿ) qui donne à peu près `combien` graduations sur `etendue`. */
function pas(etendue: number, combien: number): number {
  const brut = etendue / Math.max(1, combien), p = 10 ** Math.floor(Math.log10(brut)), r = brut / p;
  return (r < 1.5 ? 1 : r < 3.5 ? 2 : r < 7.5 ? 5 : 10) * p;
}

export class Profil {
  private ctx: CanvasRenderingContext2D;
  private trace: Trace | null = null;
  private mesure: Mesure | null = null;
  private s: number | null = null;       // distance sous le curseur
  private fond: HTMLCanvasElement | null = null;   // le profil sans le curseur, redessiné seulement quand il change
  private l = 0;
  private h = 0;
  private z0 = 0;
  private z1 = 1;

  constructor(
    private toile: HTMLCanvasElement,
    rappels: { survol: (s: number | null) => void; clic: (s: number) => void },
  ) {
    this.ctx = toile.getContext('2d')!;
    new ResizeObserver(() => this.tailler()).observe(toile);
    const distance = (e: PointerEvent) => {
      const m = this.mesure;
      if (!m || !m.longueur) return null;
      const u = (e.offsetX - MARGE.gauche) / (this.l - MARGE.gauche - MARGE.droite);
      return Math.min(1, Math.max(0, u)) * m.longueur;
    };
    toile.addEventListener('pointermove', (e) => { const s = distance(e); this.curseur(s); rappels.survol(s); });
    toile.addEventListener('pointerleave', () => { this.curseur(null); rappels.survol(null); });
    toile.addEventListener('click', (e) => { const s = distance(e as PointerEvent); if (s !== null) rappels.clic(s); });
    this.tailler();
  }

  definir(trace: Trace | null, mesure: Mesure | null) {
    this.trace = trace; this.mesure = mesure; this.s = null; this.fond = null;
    this.dessiner();
  }

  /** Montre la distance `s` (ou rien). */
  curseur(s: number | null) {
    if (s === this.s) return;
    this.s = s;
    this.dessiner();
  }

  private tailler() {
    const r = this.toile.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (!r.width || !r.height) return;
    this.l = r.width; this.h = r.height;
    this.toile.width = Math.round(r.width * dpr); this.toile.height = Math.round(r.height * dpr);
    this.fond = null;
    this.dessiner();
  }

  private X = (d: number) => MARGE.gauche + (d / (this.mesure!.longueur || 1)) * (this.l - MARGE.gauche - MARGE.droite);
  private Y = (z: number) => this.h - MARGE.bas - ((z - this.z0) / (this.z1 - this.z0)) * (this.h - MARGE.haut - MARGE.bas);

  private dessinerFond(): HTMLCanvasElement {
    const fond = document.createElement('canvas');
    fond.width = this.toile.width; fond.height = this.toile.height;
    const c = fond.getContext('2d')!, t = this.trace!, m = this.mesure!;
    const echelle = fond.width / this.l, style = getComputedStyle(this.toile);
    const encre = style.color, mono = style.getPropertyValue('--mono') || 'monospace';
    c.scale(echelle, echelle);
    // L'échelle des altitudes laisse un peu d'air, et au moins 50 m d'étendue : un chemin plat reste plat.
    const milieu = (m.zMin + m.zMax) / 2, demi = Math.max(25, (m.zMax - m.zMin) * 0.56);
    this.z0 = milieu - demi; this.z1 = milieu + demi;
    const bas = this.h - MARGE.bas, n = t.x.length;

    // Graduations.
    c.font = `500 10px ${mono}`; c.fillStyle = encre; c.strokeStyle = encre; c.lineWidth = 1;
    c.textAlign = 'right'; c.textBaseline = 'middle';
    const pz = pas(this.z1 - this.z0, (this.h - MARGE.haut - MARGE.bas) / 34);
    for (let z = Math.ceil(this.z0 / pz) * pz; z <= this.z1; z += pz) {
      c.globalAlpha = 0.1; c.beginPath(); c.moveTo(MARGE.gauche, this.Y(z)); c.lineTo(this.l - MARGE.droite, this.Y(z)); c.stroke();
      c.globalAlpha = 0.6; c.fillText(`${Math.round(z)}`, MARGE.gauche - 8, this.Y(z));
    }
    c.textAlign = 'center'; c.textBaseline = 'top';
    const pd = pas(m.longueur, (this.l - MARGE.gauche - MARGE.droite) / 90);
    for (let d = 0; d <= m.longueur; d += pd) {
      c.globalAlpha = 0.6;
      c.fillText(d === 0 ? '0' : pd >= 1000 ? `${d / 1000} km` : pd >= 100 ? `${(d / 1000).toFixed(1).replace('.', ',')} km` : `${d} m`, this.X(d), bas + 7);
    }
    c.globalAlpha = 1;

    // L'aire sous le profil, puis le trait, coloré selon la pente. Un trou d'altitude coupe le dessin.
    const morceaux: [number, number][] = [];
    for (let i = 0, debut = -1; i <= n; i++) {
      const trou = i === n || Number.isNaN(t.z[i]);
      if (!trou && debut < 0) debut = i;
      if (trou && debut >= 0) { if (i - debut > 1) morceaux.push([debut, i - 1]); debut = -1; }
    }
    for (const [a, b] of morceaux) {
      c.beginPath(); c.moveTo(this.X(m.d[a]), bas);
      for (let i = a; i <= b; i++) c.lineTo(this.X(m.d[i]), this.Y(t.z[i]));
      c.lineTo(this.X(m.d[b]), bas); c.closePath();
      c.globalAlpha = 0.1; c.fillStyle = encre; c.fill(); c.globalAlpha = 1;
      c.lineWidth = 2; c.lineJoin = 'round'; c.lineCap = 'round';
      let classe = -1;
      for (let i = a; i < b; i++) {
        const k = classeDePente(penteA(t, m, i));
        if (k !== classe) {
          if (classe >= 0) c.stroke();
          classe = k; c.strokeStyle = PENTES[k].couleur;
          c.beginPath(); c.moveTo(this.X(m.d[i]), this.Y(t.z[i]));
        }
        c.lineTo(this.X(m.d[i + 1]), this.Y(t.z[i + 1]));
      }
      if (classe >= 0) c.stroke();
    }
    return fond;
  }

  private dessiner() {
    const c = this.ctx, t = this.trace, m = this.mesure;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.toile.width, this.toile.height);
    if (!t || !m || !this.l || t.x.length < 2 || !Number.isFinite(m.zMin)) return;
    this.fond ??= this.dessinerFond();
    c.drawImage(this.fond, 0, 0);
    if (this.s === null) return;
    const echelle = this.toile.width / this.l, style = getComputedStyle(this.toile);
    c.scale(echelle, echelle);
    const p = pointA(t, m, this.s), x = this.X(this.s), pente = penteA(t, m, p.i);
    c.strokeStyle = style.color; c.globalAlpha = 0.5; c.lineWidth = 1;
    c.beginPath(); c.moveTo(x, MARGE.haut - 6); c.lineTo(x, this.h - MARGE.bas); c.stroke();
    c.globalAlpha = 1;
    if (!Number.isNaN(p.z)) {
      c.beginPath(); c.arc(x, this.Y(p.z), 4.5, 0, 2 * Math.PI);
      c.fillStyle = '#fff'; c.fill(); c.lineWidth = 2.5; c.strokeStyle = PENTES[classeDePente(pente)].couleur; c.stroke();
    }
    // L'étiquette : distance, altitude, pente ; elle passe à gauche du curseur près du bord droit.
    const texte = `${km(this.s)} · ${Number.isNaN(p.z) ? '–' : `${Math.round(p.z)} m`} · ${pente > 0 ? '+' : pente < 0 ? '−' : ''}${Math.abs(Math.round(pente))} %`;
    c.font = `500 11px ${style.getPropertyValue('--mono') || 'monospace'}`;
    const large = c.measureText(texte).width + 14, aGauche = x + 8 + large > this.l - 4;
    const bx = aGauche ? x - 8 - large : x + 8;
    c.fillStyle = style.color; c.fillRect(bx, 4, large, 20);
    c.fillStyle = style.getPropertyValue('--papier-plein') || '#fff'; c.textAlign = 'left'; c.textBaseline = 'middle';
    c.fillText(texte, bx + 7, 14.5);
  }
}
