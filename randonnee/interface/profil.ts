// Le profil altimétrique, lié à la carte : le doigt (ou la souris) le parcourt, la carte montre le point. La couleur dit
// la raideur du chemin, avec les classes de la carte. Deux canevas : le dessin, refait quand les données ou la taille
// changent, et le curseur par-dessus. Le geste vertical reste à la feuille.
import type { Etape, Lieu, Mesure, Parcours } from '../types';
import type { AuLong } from './contexte';
import { attribut, h, texte } from './dom';
import { heureLe, km, metres, pourcent } from './nombres';
import { repere } from './pictos';

/** Limites des classes de pente du chemin, en %, et leurs noms. */
let PENTES = [6, 14, 24, 36], NOMS = ['presque plat', 'doux', 'soutenu', 'raide', 'très raide'];
/** Les classes et les couleurs de la trace sur la carte, pour que le profil dise la même chose qu'elle.
 *  À appeler avant `creerInterface`, comme `definirPictos`. La nuit rouge garde ses rouges (teintes.css). */
export function definirPentes(l: { max: number; couleur: string; nom?: string }[]) {
  PENTES = l.slice(0, -1).map((p) => p.max); NOMS = l.map((p, i) => p.nom ?? NOMS[i] ?? ''); l.forEach((p, i) => document.documentElement.style.setProperty(`--pente-${i}`, p.couleur));
}
const classe = (p: number) => { const a = Math.abs(p); let i = 0; while (i < PENTES.length && a > PENTES[i]) i++; return i; };
const GAUCHE = 44, DROITE = 10, BAS = 20;
const IMPORTANCE = ['refuge', 'abri', 'eau', 'col', 'sommet'];
/** Un pas « rond » donnant au plus `n` traits. */
function pasRond(etendue: number, n: number) { const b = 10 ** Math.floor(Math.log10(etendue / n)); return [1, 2, 5, 10].map((k) => k * b).find((k) => etendue / k <= n) ?? 10 * b; }

export class Profil {
  private fond = h('canvas', { 'aria-hidden': 'true' }); private dessus = h('canvas', { 'aria-hidden': 'true' });
  private dit = h('p.profil__dit', { 'aria-hidden': 'true' }); private lieuxDiv = h('div.profil__lieux');
  private zone = h('div.profil__zone', { role: 'slider', tabindex: 0, 'aria-label': 'Profil : se déplacer le long du parcours', 'data-glisse': '', 'aria-valuemin': 0 }, this.fond, this.lieuxDiv, this.dessus);
  readonly racine = h('figure.profil', { hidden: true }, h('figcaption.profil__tete', null, this.dit, legende()), this.zone);
  private p: Parcours | null = null; private m: Mesure | null = null; private lx: AuLong[] = []; private et: Etape[] = [];
  private depart = new Date(); private fait: number | null = null; private abs: number | null = null;
  private w = 0; private hh = 0; private haut = 8; private z0 = 0; private z1 = 1; private prevu = 0; private zcol = new Float32Array(0);

  constructor(private surCurseur: (a: number | null) => void, private surLieu: (l: Lieu) => void) {
    new ResizeObserver(() => this.redessiner(true)).observe(this.zone); this.gestes();
  }
  donnees(p: Parcours | null, m: Mesure | null) {
    this.p = p && m && p.ligne.length >= 6 ? p : null; this.m = this.p ? m : null; this.racine.hidden = !this.p; this.abs = null;
    attribut(this.zone, 'aria-valuemax', String(Math.round(m?.longueur ?? 0))); this.redessiner(); this.dire();
  }
  lieux(l: AuLong[]) { this.lx = l; this.redessiner(); }
  etapes(e: Etape[] | null) { this.et = e ?? []; this.redessiner(); }
  partirA(d: Date) { this.depart = d; this.dire(); }
  avance(a: number | null) { if (a === this.fait) return; this.fait = a; this.peindre(); }
  curseur(a: number | null) { if (a === this.abs) return; this.abs = a; this.peindre(); this.dire(); }
  /** Les couleurs viennent de la feuille de style : à relire quand le mode change. */
  redessiner(net = false) { if (net) { this.dessiner(); return; } if (!this.prevu) this.prevu = requestAnimationFrame(() => { this.prevu = 0; this.dessiner(); }); }

  /** Rang du point à cette abscisse, et part vers le suivant. */
  private a(abs: number): [number, number] {
    const c = this.m!.cum; let b = 0, h = c.length - 1; while (h - b > 1) { const k = (b + h) >> 1; if (c[k] <= abs) b = k; else h = k; }
    return [b, c[h] > c[b] ? Math.min(1, Math.max(0, (abs - c[b]) / (c[h] - c[b]))) : 0];
  }
  private x(abs: number) { return GAUCHE + (abs / (this.m!.longueur || 1)) * (this.w - GAUCHE - DROITE); }
  private y(z: number) { return this.haut + (1 - (z - this.z0) / (this.z1 - this.z0)) * (this.hh - this.haut - BAS); }

  /** Ce que vaut le parcours sous le curseur ; au repos, son point haut et son point bas. */
  private dire() {
    const m = this.m, p = this.p; if (!m || !p) return;
    if (this.abs === null) { texte(this.dit, Number.isFinite(m.haut) && m.haut > -500 ? `De ${metres(m.bas)} à ${metres(m.haut)}` : 'Altitudes inconnues'); this.zone.removeAttribute('aria-valuenow'); attribut(this.zone, 'aria-valuetext', this.dit.textContent!); return; }
    const [i, f] = this.a(this.abs), z = p.ligne[3 * i + 2] * (1 - f) + (p.ligne[3 * i + 5] ?? NaN) * f, t = m.temps[i] * (1 - f) + (m.temps[i + 1] ?? m.temps[i]) * f, quand = +this.depart + t * 1000;
    const s = `${km(this.abs)}  ·  ${metres(z)}  ·  ${pourcent(m.pente[i])}  ·  ${heureLe(quand, this.depart)}`; texte(this.dit, s);
    attribut(this.zone, 'aria-valuenow', String(Math.round(this.abs))); attribut(this.zone, 'aria-valuetext', s.replace(/ {2}· {2}/g, ', '));
  }

  private toile(c: HTMLCanvasElement, net = true) {
    const d = Math.min(3, devicePixelRatio || 1), W = Math.round(this.w * d), H = Math.round(this.hh * d);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } const g = c.getContext('2d')!; g.setTransform(d, 0, 0, d, 0, 0); if (net) g.clearRect(0, 0, this.w, this.hh); return g;
  }
  private dessiner() {
    const { p, m } = this; if (!p || !m) return; const r = this.zone.getBoundingClientRect(); if (r.width < 60 || r.height < 40) return; this.w = r.width; this.hh = r.height;
    const st = getComputedStyle(this.racine), v = (n: string) => st.getPropertyValue(n).trim(), police = st.fontFamily, trait = v('--profil') === 'trait';
    // L'échelle : jamais moins de 200 m, pour qu'un plat ait l'air plat.
    let bas = m.bas, haut = m.haut; const connu = Number.isFinite(bas) && Number.isFinite(haut) && haut >= bas; if (!connu) { bas = 0; haut = 200; }
    const marge = Math.max(0, 200 - (haut - bas)) / 2; const pas = pasRond(Math.max(200, haut - bas), this.hh > 150 ? 5 : 3);
    this.z0 = Math.floor((bas - marge - pas * 0.15) / pas) * pas; if (bas >= 0) this.z0 = Math.max(0, this.z0); this.z1 = Math.max(this.z0 + pas, haut + marge + pas * 0.1);
    this.haut = this.lx.length || this.et.length ? 34 : 10;
    const g = this.toile(this.fond), X1 = this.w - DROITE, Y1 = this.hh - BAS; g.font = `500 12px ${police}`; g.lineWidth = 1;
    g.strokeStyle = v('--filet'); g.fillStyle = v('--encre2'); g.textBaseline = 'middle'; g.textAlign = 'right';
    if (connu) for (let z = this.z0; z <= this.z1; z += pas) { const y = Math.round(this.y(z)) + 0.5; if (y < this.haut - 4) break; g.beginPath(); g.moveTo(GAUCHE, y); g.lineTo(X1, y); g.stroke(); g.fillText(z.toLocaleString('fr-FR'), GAUCHE - 6, y); }
    g.textBaseline = 'alphabetic'; const L = m.longueur, pk = L > 0 ? pasRond(L, Math.max(2, Math.floor((X1 - GAUCHE) / 64))) : 0;
    if (pk) for (let a = 0, k = 0; a <= L * 1.0001; a = ++k * pk) { const x = this.x(a); g.textAlign = k === 0 ? 'left' : x > X1 - 14 ? 'right' : 'center'; g.fillText(k === 0 ? 'km 0' : (a / 1000).toLocaleString('fr-FR'), x, this.hh - 4); }

    // Une colonne par pixel : altitude moyenne et raideur moyenne de ce qui y passe (900 km comme 900 m).
    const n = Math.max(1, Math.floor(X1 - GAUCHE)), zs = new Float32Array(n + 1), qs = new Float32Array(n + 1), ps = new Uint8Array(n + 1), c = m.cum; let i = 0;
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * L, b = ((k + 1) / n) * L; while (i < c.length - 2 && c[i + 1] <= a) i++;
      const f = c[i + 1] > c[i] ? (a - c[i]) / (c[i + 1] - c[i]) : 0; let s = p.ligne[3 * i + 2] * (1 - f) + p.ligne[3 * i + 5] * f, q = Math.abs(m.pente[i]) || 0, u = 1;
      for (let j = i + 1; j < c.length && c[j] < b; j++) { s += p.ligne[3 * j + 2]; q += Math.abs(m.pente[j]) || 0; u++; }
      zs[k] = s / u; qs[k] = q / u;
    }
    // La raideur se lit par passages, pas pixel par pixel.
    for (let k = 0; k <= n; k++) { let s = 0, u = 0; for (let j = Math.max(0, k - 5); j <= Math.min(n, k + 5); j++) { s += qs[j]; u++; } ps[k] = classe(s / u); }
    this.zcol = zs; const T = [0, ...PENTES].map((_, k) => v(`--pente-${k}`)); g.lineJoin = 'round';
    for (let k = 0; k < n;) {
      // Des morceaux de même raideur, sans trou d'altitude.
      if (Number.isNaN(zs[k])) { let e = k; while (e < n && Number.isNaN(zs[e])) e++; g.fillStyle = v('--creux'); g.fillRect(GAUCHE + k, Y1 - 10, e - k, 10); k = e; continue; }
      let e = k + 1; while (e < n && ps[e] === ps[k] && !Number.isNaN(zs[e])) e++; const fin = Number.isNaN(zs[e]) ? e - 1 : e;
      g.beginPath(); for (let j = k; j <= fin; j++) g.lineTo(GAUCHE + j, this.y(zs[j]));
      if (trait) { g.strokeStyle = T[ps[k]]; g.lineWidth = 3; g.lineCap = 'round'; g.stroke(); } else { g.lineTo(GAUCHE + Math.max(fin, k + 1), Y1); g.lineTo(GAUCHE + k, Y1); g.closePath(); g.fillStyle = T[ps[k]]; g.fill(); }
      k = e;
    }
    if (!trait) { g.strokeStyle = v('--encre'); g.lineWidth = 2; g.beginPath(); let leve = true; for (let k = 0; k <= n; k++) { if (Number.isNaN(zs[k])) { leve = true; continue; } if (leve) g.moveTo(GAUCHE + k, this.y(zs[k])); else g.lineTo(GAUCHE + k, this.y(zs[k])); leve = false; } g.stroke(); }
    if (!connu) { g.fillStyle = v('--encre2'); g.textAlign = 'center'; g.font = `500 14px ${police}`; g.fillText('Altitudes pas encore connues', (GAUCHE + X1) / 2, (this.haut + Y1) / 2); }

    // Les nuits : un trait plein hauteur et le jour qui commence.
    g.font = `600 12px ${police}`; g.textAlign = 'left'; g.strokeStyle = v('--encre2'); g.lineWidth = 1.5; let dernier = -99; const serre = (X1 - GAUCHE) / (this.et.length || 1) < 18;
    this.et.forEach((e, k) => { const x = this.x(e.de); if (k) { g.setLineDash(serre ? [] : [6, 4]); g.beginPath(); g.moveTo(x, serre ? 18 : 20); g.lineTo(x, serre ? 26 : Y1); g.stroke(); g.setLineDash([]); } if (x - dernier < 34 || this.x(e.a) - x < 26) return; dernier = x; g.fillStyle = v('--encre'); g.fillText(`J${k + 1}`, x + 4, 12); });
    this.poserLieux(); this.peindre();
  }
  /** Les repères au-dessus de la ligne : les plus utiles d'abord, jamais deux qui se touchent. */
  private poserLieux() {
    const pris: number[] = this.et.length ? this.et.map((e) => this.x(e.de) + 12) : [], ordre = this.lx.filter((l) => IMPORTANCE.includes(l.lieu.famille)).sort((a, b) => IMPORTANCE.indexOf(a.lieu.famille) - IMPORTANCE.indexOf(b.lieu.famille) || a.ecart - b.ecart), n: HTMLElement[] = [];
    for (const l of ordre) {
      const x = Math.min(this.w - DROITE - 6, Math.max(GAUCHE + 8, this.x(l.abscisse))); if (pris.some((q) => Math.abs(q - x) < 26) || n.length > 40) continue; pris.push(x);
      const z = this.zcol[Math.round(x - GAUCHE)], pied = Number.isFinite(z) ? this.y(z) : 0;
      const b = h('button', { tabindex: -1, 'aria-hidden': 'true', title: l.lieu.nom, onclick: () => this.surLieu(l.lieu) }, repere(l.lieu.genre), h('i')); b.style.left = `${x.toFixed(1)}px`; (b.lastChild as HTMLElement).style.height = `${Math.max(0, pied - 26).toFixed(0)}px`; n.push(b);
    }
    this.lieuxDiv.replaceChildren(...n);
  }
  private peindre() {
    if (!this.p || !this.m || this.w < 60) return; const g = this.toile(this.dessus), st = getComputedStyle(this.racine), v = (n: string) => st.getPropertyValue(n).trim(), Y1 = this.hh - BAS;
    const zA = (x: number) => { const z = this.zcol[Math.round(x - GAUCHE)]; return Number.isFinite(z) ? this.y(z) : null; };
    if (this.fait !== null) {
      const x = this.x(this.fait), y = zA(x) ?? Y1; g.globalAlpha = 0.66; g.fillStyle = v('--fond'); g.fillRect(GAUCHE, this.haut - 6, x - GAUCHE, Y1 - this.haut + 6); g.globalAlpha = 1;
      g.fillStyle = v('--encre'); g.fillRect(x - 1, this.haut - 6, 2, Y1 - this.haut + 6); rond(g, x, y, 7, v('--ici'), v('--fond'));
    }
    if (this.abs !== null) { const x = this.x(this.abs), y = zA(x); g.fillStyle = v('--encre'); g.fillRect(x - 0.75, 0, 1.5, Y1); if (y !== null) rond(g, x, y, 6, v('--signal'), v('--encre')); }
  }

  private gestes() {
    const z = this.zone; let suivi = -1, x0 = 0, y0 = 0, sens = 0;
    const viser = (e: PointerEvent) => { if (!this.m) return; const r = z.getBoundingClientRect(), a = Math.max(0, Math.min(1, (e.clientX - r.left - GAUCHE) / (this.w - GAUCHE - DROITE))) * this.m.longueur; this.curseur(a); this.surCurseur(a); };
    z.addEventListener('pointerdown', (e) => { if (suivi >= 0 || (e.target as Element).closest('button')) return; suivi = e.pointerId; x0 = e.clientX; y0 = e.clientY; sens = 0; viser(e); if (e.pointerType === 'mouse') z.setPointerCapture(suivi); });
    z.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse' && suivi < 0) { viser(e); return; }
      if (e.pointerId !== suivi) return;
      if (!sens && Math.hypot(e.clientX - x0, e.clientY - y0) > 4) { sens = Math.abs(e.clientX - x0) >= Math.abs(e.clientY - y0) ? 1 : 2; if (sens === 1) z.setPointerCapture(suivi); }
      if (sens !== 2) viser(e);
    });
    const fin = (e: PointerEvent) => { if (e.pointerId === suivi) suivi = -1; }; z.addEventListener('pointerup', fin); z.addEventListener('pointercancel', fin);
    // À la souris le curseur s'en va avec elle ; au doigt il reste, pour regarder la carte.
    z.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && suivi < 0) { this.curseur(null); this.surCurseur(null); } });
    z.addEventListener('keydown', (e) => {
      if (!this.m) return; const L = this.m.longueur, pas = L / (e.shiftKey ? 10 : 100), a = this.abs ?? 0;
      const v = { ArrowRight: a + pas, ArrowUp: a + pas, ArrowLeft: a - pas, ArrowDown: a - pas, PageUp: a + L / 10, PageDown: a - L / 10, Home: 0, End: L }[e.key];
      if (v === undefined) { if (e.key === 'Escape' && this.abs !== null) { e.stopPropagation(); this.curseur(null); this.surCurseur(null); } return; }
      e.preventDefault(); const b = Math.max(0, Math.min(L, v)); this.curseur(b); this.surCurseur(b);
    });
  }
}
function rond(g: CanvasRenderingContext2D, x: number, y: number, r: number, plein: string, bord: string) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = plein; g.strokeStyle = bord; g.lineWidth = 2; g.fill(); g.stroke(); }
/** L'échelle des pentes, avec ses limites. */
export function legende() {
  return h('span.echelle', { role: 'img', 'aria-label': `Pente du chemin : ${NOMS.map((n, i) => (i < PENTES.length ? `${n} jusqu’à ${PENTES[i]} %` : `${n} au-delà`)).join(', ')}` }, ...[0, ...PENTES].map((_, k) => h('i', { style: `background:var(--pente-${k})` }, h('small', null, k ? String(PENTES[k - 1]) : ''))), h('small', null, '%'));
}
