// La frise : la pluie tombe du haut, la rivière monte du bas, sur les mêmes heures. Ce qui est passé est plein,
// ce qui vient est estompé. Deux bandes séparées, chacune à son échelle : elles ne se croisent jamais.

import type { Forcage } from '../types';
import { debit, heures, lire, nombre } from './textes';
import { el, T, toile } from './toile';

const DROITE = 18, AXE = 18;

export class Frise {
  temps = 0;
  /** La plus forte crue connue sous la pointe, pour la situer : « crue de 10 ans », 320 m³/s. */
  seuil: { nom: string; debit: number } | null = null;
  private f: Forcage | null = null; private total: Float32Array = new Float32Array(0); private pas = 1; private pointe = { h: 0, q: 0 }; private forte = { h: 0, i: 0 };
  private survol: number | null = null;

  constructor(private c: HTMLCanvasElement, private bulle: HTMLElement) {
    const gauche = () => this.gauche(c.clientWidth);
    c.addEventListener('pointermove', (e) => { if (!this.f) return; const r = c.getBoundingClientRect(), k = (e.clientX - r.left - gauche()) / (r.width - gauche() - DROITE); this.survol = Math.min(1, Math.max(0, k)) * this.f.duree; this.dessiner(); });
    const fin = () => { this.survol = null; this.dessiner(); };
    c.addEventListener('pointerleave', fin); c.addEventListener('blur', fin);
    c.addEventListener('keydown', (e) => {
      const s = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!this.f || !s) return;
      e.preventDefault();
      this.survol = Math.min(this.f.duree, Math.max(0, (this.survol ?? this.temps) + (s * this.f.duree) / 48)); this.dessiner();
    });
    new ResizeObserver(() => this.dessiner()).observe(c);
  }

  get aRiviere() { return this.total.length > 0; }
  get crete() { return this.pointe; }
  private gauche = (w: number) => (w < 520 ? 58 : 76);

  montrer(f: Forcage | null) {
    this.f = f; this.temps = 0; this.survol = null;
    // Plusieurs cours d'eau : la frise montre leur somme, sur le pas le plus fin.
    const d = f?.debits ?? [];
    this.pas = Math.min(...d.map((c) => c.pas), f ? f.duree / 120 : 1);
    this.total = f && d.length ? Float32Array.from({ length: Math.ceil(f.duree / this.pas) + 1 }, (_, i) => d.reduce((s, c) => s + lire(c, i * this.pas), 0)) : new Float32Array(0);
    this.pointe = { h: 0, q: 0 }; this.total.forEach((q, i) => { if (q > this.pointe.q * 1.0001) this.pointe = { h: i * this.pas, q }; });
    this.forte = { h: 0, i: 0 }; f?.pluie.valeurs.forEach((v, i) => { if (v > this.forte.i) this.forte = { h: i * f.pluie.pas, i: v }; });
    this.c.setAttribute('aria-label', !f ? 'En attente du lieu' : `${this.forte.i > 0 ? `Pluie la plus forte vers ${heures(this.forte.h)}, ${nombre(this.forte.i)} mm par heure.` : 'Pas de pluie.'} ${this.aRiviere ? `Rivière au plus haut vers ${heures(this.pointe.h)}, ${debit(this.pointe.q)}.` : 'Aucune rivière.'}`);
    this.dessiner();
  }

  private q = (h: number) => lire({ pas: this.pas, valeurs: this.total }, h);

  dessiner() {
    const o = toile(this.c), f = this.f;
    if (!o || !f) { this.bulle.hidden = true; return; }
    const { x, w, h } = o, g = this.gauche(w), larg = w - g - DROITE, bas = h - AXE, X = (t: number) => g + (t / f.duree) * larg;
    const riv = this.aRiviere, hPluie = Math.round((bas - 8) * (riv ? 0.36 : 0.8)), y0 = 6, yR = y0 + hPluie + 22;
    x.font = `400 11.5px ${T.texte}`; x.textBaseline = 'middle'; x.textAlign = 'left'; x.fillStyle = T.doux;
    x.fillText('Pluie', 14, y0 + 9); if (riv) x.fillText('Rivière', 14, yR + 8);
    x.font = `400 10.5px ${T.mono}`;

    // Les heures : un repère tous les 1, 2, 3, 6, 12 ou 24 h, sans se toucher.
    const pas = [0.25, 0.5, 1, 2, 3, 6, 12, 24, 48].find((p) => (p / f.duree) * larg > 54) ?? 72;
    x.textAlign = 'center'; x.strokeStyle = T.filet; x.lineWidth = 1;
    for (let t = 0; t <= f.duree + 1e-6; t += pas) {
      const a = Math.round(X(t)) + 0.5;
      x.beginPath(); x.moveTo(a, y0); x.lineTo(a, bas); x.stroke();
      x.fillStyle = T.doux; x.fillText(pas < 1 ? heures(t) : `${nombre(t)} h`, Math.min(a, w - 16), h - 8);
    }

    // La pluie : une barre par tranche, assez large pour être vue ; sa longueur est la moyenne de la tranche.
    const nb = Math.max(1, Math.min(Math.round(f.duree / f.pluie.pas), Math.floor(larg / 7))), tr = f.duree / nb, b = larg / nb, moy: number[] = [];
    for (let i = 0; i < nb; i++) { let s = 0; for (let k = 0; k < 8; k++) { const t = (i + (k + 0.5) / 8) * tr, j = Math.floor(t / f.pluie.pas); s += f.pluie.valeurs[j] ?? 0; } moy.push(s / 8); }
    const mx = Math.max(...moy, 1), lb = Math.min(24, b - 2);
    moy.forEach((v, i) => { if (v < mx * 0.004) return; x.globalAlpha = (i + 0.5) * tr <= this.temps || !this.temps ? 1 : 0.38; x.fillStyle = T.pluie; x.fillRect(X(i * tr) + (b - lb) / 2, y0, lb, Math.max(1, (v / mx) * hPluie)); });
    x.globalAlpha = 1;
    x.fillStyle = T.filet; x.fillRect(g, y0 - 1, larg, 1);
    if (riv) {
      const qx = this.pointe.q || 1, Y = (q: number) => bas - (q / qx) * (bas - yR);
      const trait = (de: number, a: number) => { x.beginPath(); for (let i = Math.floor(X(de)); i <= Math.ceil(X(a)); i += 2) { const t = Math.min(a, Math.max(de, ((i - g) / larg) * f.duree)); x[i === Math.floor(X(de)) ? 'moveTo' : 'lineTo'](X(t), Y(this.q(t))); } x.lineTo(X(a), Y(this.q(a))); };
      const aire = (de: number, a: number, op: number) => { if (a <= de) return; trait(de, a); x.lineTo(X(a), bas); x.lineTo(X(de), bas); x.closePath(); x.globalAlpha = op; x.fillStyle = T.riviere; x.fill(); x.globalAlpha = 1; };
      aire(0, this.temps, 0.42); aire(this.temps, f.duree, 0.12);
      x.lineWidth = 2; x.lineJoin = 'round'; x.strokeStyle = T.riviere;
      x.globalAlpha = 0.55; trait(this.temps, f.duree); x.stroke(); x.globalAlpha = 1;
      if (this.temps > 0) { trait(0, this.temps); x.stroke(); }
      // La pointe : le seul débit écrit, sauf si la rivière ne bouge pas.
      const plat = Math.min(...this.total) > this.pointe.q * 0.97, t = debit(this.pointe.q), a = X(this.pointe.h), y = Y(this.pointe.q);
      if (!plat) { x.beginPath(); x.arc(a, y, 5.5, 0, 7); x.fillStyle = '#070d11'; x.fill(); x.beginPath(); x.arc(a, y, 3.5, 0, 7); x.fillStyle = T.riviere; x.fill(); }
      // Au-dessus du point, et du côté où il reste de la place : la courbe ne traverse pas le chiffre.
      const z = this.seuil, suite = z && !plat && larg > 520 ? (this.pointe.q / z.debit < 1.04 ? `, la ${z.nom}` : `, plus que la ${z.nom}`) : '', lt = x.measureText(t).width;
      const x0 = plat ? g + 4 : Math.min(w - lt - 6, Math.max(g + 4, a - lt / 2)); x.fillStyle = T.encre; x.textAlign = 'left'; x.fillText(t, x0, y - 11);
      x.font = `400 11.5px ${T.texte}`; x.fillStyle = T.doux; x.fillText(suite, x0 + lt, y - 11.5); x.font = `400 10.5px ${T.mono}`;
    }

    const ligne = (t: number, coul: string) => { x.fillStyle = coul; x.fillRect(Math.round(X(t)) - 0.75, y0, 1.5, bas - y0); if (riv) { const y = bas - (this.q(t) / (this.pointe.q)) * (bas - yR); x.beginPath(); x.arc(X(t), y, 6, 0, 7); x.fillStyle = '#070d11'; x.fill(); x.beginPath(); x.arc(X(t), y, 4, 0, 7); x.fillStyle = coul; x.fill(); } };
    if (this.temps > 0) ligne(Math.min(this.temps, f.duree), T.citron);
    // La pluie la plus forte, écrite en dernier : la tête de lecture passe derrière.
    if (this.forte.i > 0) {
      const i = moy.indexOf(mx), t = `${nombre(this.forte.i)} mm/h`, lt = x.measureText(t).width;
      // À droite de la plus longue barre, au premier endroit où les voisines sont assez courtes ; sinon à gauche.
      let k = i + 1; while (k < nb && moy[k] > mx * 0.62) k++;
      const droite = X(k * tr) + 6, xa = droite + lt < w - 4 ? droite : X(i * tr) - lt - 7;
      x.fillStyle = 'rgba(7,13,17,0.85)'; x.fillRect(xa - 3, y0 + hPluie - 12, lt + 6, 14); x.fillStyle = T.encre; x.textAlign = 'left'; x.fillText(t, xa, y0 + hPluie - 5);
    }
    if (this.survol == null) { this.bulle.hidden = true; return; }
    ligne(this.survol, T.encre);
    this.bulle.hidden = false;
    const i = f.pluie.valeurs[Math.floor(this.survol / f.pluie.pas)] ?? 0;
    this.bulle.replaceChildren(el('b', '', heures(this.survol)), el('span', '', `Pluie ${nombre(i)} mm/h`), ...(riv ? [el('span', '', `Rivière ${debit(this.q(this.survol))}`)] : []));
    const l = this.bulle.offsetWidth;
    this.bulle.style.transform = `translate(${Math.round(Math.min(w - l - 6, Math.max(6, X(this.survol) - l / 2)))}px, calc(-100% - 4px))`;
  }
}
