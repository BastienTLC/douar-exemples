// La carte du bassin : tout le pays dont l'eau finit par passer ici. C'est elle qui explique pourquoi une rivière
// monte alors que la pluie est déjà finie.
//
// Tout se lit dans `temps`, le trajet qui reste jusqu'à la zone (h) :
//   - une goutte tombée à l'heure s, là où il reste T0 heures, est à l'heure t au point de son chemin où il en
//     reste T0 - (t - s). Sa place ne dépend que de t : aucune trajectoire à simuler, on peut revenir en arrière ;
//   - la crue qui arrivera dans T heures est maintenant à T heures d'ici : une rivière brille selon le débit
//     attendu à l'entrée à l'heure t + T. La crête descend donc la carte et touche la zone à l'heure de la frise.

import type { Amont, Bassin, Forcage, Grille } from '../types';
import { delai, lire } from './textes';
import { T, toile } from './toile';

const NIVEAUX = 7, LARGEURS = 4;
interface Goutte { depart: number; rang: number; bue: boolean; dx: number; dy: number; ici: number; dit: number }
interface Troncon { c: number; k: number; t: number; large: number }

/** Ce que l'on tire du bassin une fois pour toutes, partagé par la petite carte et la grande. */
export class ModeleBassin {
  /** La case suivante vers l'aval, -1 à l'arrivée. */
  readonly aval: Int32Array;
  readonly troncons: Troncon[] = []; readonly relief: HTMLCanvasElement; readonly contour = new Path2D(); readonly coupe = new Path2D();
  /** Cadre utile, en cases : le bassin et la zone, avec un peu d'air. */
  readonly cadre: { x: number; y: number; l: number; h: number };
  readonly zone: { x: number; y: number; c: number };
  readonly loin: number; readonly surface: number; readonly tronque: boolean; readonly principale: number;
  /** La rivière principale, de la zone vers l'amont. */
  readonly tronc: number[] = [];
  readonly interieur: number[] = [];

  constructor(readonly b: Bassin, zone: Grille) {
    const { n, pas, x0, y0 } = b.grille, { versant: v, temps: t, cumulAmont: a } = b;
    this.zone = { x: (zone.x0 - x0) / pas, y: n - (zone.y0 + zone.n * zone.pas - y0) / pas, c: (zone.n * zone.pas) / pas };
    this.surface = b.parEntree.reduce((s, e) => s + e.surface, 0);
    this.tronque = b.parEntree.some((e) => e.tronque);
    this.principale = b.parEntree.reduce((m, e, i) => (e.surface > (b.parEntree[m]?.surface ?? -1) ? i : m), 0);
    let gx = n, gX = 0, gy = n, gY = 0, loin = 0, amax = 0;
    const V8 = [-1, 1, -n, n, -n - 1, -n + 1, n - 1, n + 1];
    this.aval = new Int32Array(n * n).fill(-1);
    for (let j = 0, c = 0; j < n; j++) for (let i = 0; i < n; i++, c++) {
      if (!v[c] || !Number.isFinite(t[c])) continue;
      this.interieur.push(c);
      gx = Math.min(gx, i); gX = Math.max(gX, i + 1); gy = Math.min(gy, n - 1 - j); gY = Math.max(gY, n - j);
      loin = Math.max(loin, t[c]); amax = Math.max(amax, a[c]);
      // Vers l'aval, le trajet restant diminue ; parmi ces voisines, l'eau prend celle qui draine le plus.
      let m = -1;
      for (let k = 0; k < 8; k++) { const d = c + V8[k]; if ((i === 0 && (k === 0 || k === 4 || k === 6)) || (i === n - 1 && (k === 1 || k === 5 || k === 7)) || d < 0 || d >= n * n || v[d] !== v[c] || !(t[d] < t[c])) continue; if (m < 0 || a[d] > a[m]) m = d; }
      this.aval[c] = m;
    }
    this.loin = loin;
    // Les rivières : dès qu'une case draine un centième du bassin (au moins quelques cases).
    const seuil = Math.max(amax * 0.006, ((pas * pas) / 1e6) * 12), z = this.zone;
    for (const c of this.interieur) if (a[c] >= seuil) this.troncons.push({ c, k: v[c] - 1, t: t[c], large: Math.min(LARGEURS - 1, Math.floor(Math.sqrt(a[c] / amax) * LARGEURS)) });
    let c = -1; for (const d of this.interieur) if (v[d] - 1 === this.principale && (c < 0 || a[d] > a[c])) c = d;
    while (c >= 0 && a[c] >= seuil) { this.tronc.push(c); let m = -1; for (const k of V8) { const d = c + k; if (d >= 0 && d < n * n && this.aval[d] === c && (m < 0 || a[d] > a[m])) m = d; } c = m; }

    gx = Math.min(gx, z.x); gX = Math.max(gX, z.x + z.c); gy = Math.min(gy, z.y); gY = Math.max(gY, z.y + z.c);
    const air = Math.max(gX - gx, gY - gy) * 0.05;
    this.cadre = { x: gx - air, y: gy - air, l: gX - gx + 2 * air, h: gY - gy + 2 * air };
    this.relief = this.ombrer();
    this.tracerContour();
  }

  /** Le relief en ombres, dans le bassin seulement : dehors, l'eau va ailleurs. */
  private ombrer() {
    const { n, pas } = this.b.grille, r = this.b.relief, v = this.b.versant, cv = document.createElement('canvas');
    cv.width = cv.height = n;
    const x = cv.getContext('2d')!, im = x.createImageData(n, n);
    let bas = Infinity, haut = -Infinity;
    for (const q of r) if (Number.isFinite(q)) { bas = Math.min(bas, q); haut = Math.max(haut, q); }
    const force = 2.2 * Math.min(1, 40 / pas + 0.55);
    for (let j = 0, c = 0; j < n; j++) for (let i = 0; i < n; i++, c++) {
      const e = r[i < n - 1 ? c + 1 : c] - r[i ? c - 1 : c], s = r[j < n - 1 ? c + n : c] - r[j ? c - n : c];
      const px = (-e / (2 * pas)) * force, py = (-s / (2 * pas)) * force, l = Math.max(0, (-0.55 * px + 0.55 * py + 0.63) / Math.hypot(px, py, 1)), alt = (r[c] - bas) / Math.max(1, haut - bas);
      const k = ((n - 1 - j) * n + i) * 4, g = 0.16 + 0.62 * l * (0.72 + 0.5 * alt), plein = v[c] && Number.isFinite(r[c]) ? 255 : 0;
      im.data[k] = g * 118; im.data[k + 1] = g * 146; im.data[k + 2] = g * 162; im.data[k + 3] = plein;
    }
    x.putImageData(im, 0, 0);
    return cv;
  }

  /** La ligne de partage des eaux, adoucie (marching squares sur le masque flouté), et le bord où le bassin est coupé. */
  private tracerContour() {
    const { n } = this.b.grille, v = this.b.versant, f = (i: number, j: number) => { let s = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) s += v[Math.min(n - 1, Math.max(0, j + b)) * n + Math.min(n - 1, Math.max(0, i + a))] ? 1 : 0; return s / 9 - 0.5; };
    let rang = Float32Array.from({ length: n }, (_, i) => f(i, 0));
    for (let j = 0; j + 1 < n; j++) {
      const suite = Float32Array.from({ length: n }, (_, i) => f(i, j + 1));
      for (let i = 0; i + 1 < n; i++) {
        const q = [rang[i], rang[i + 1], suite[i + 1], suite[i]], p: number[][] = [], X = i + 0.5, Y = n - 0.5 - j;
        const m = (a: number, b: number) => q[a] / (q[a] - q[b]);
        if (q[0] > 0 !== q[1] > 0) p.push([X + m(0, 1), Y]);
        if (q[1] > 0 !== q[2] > 0) p.push([X + 1, Y - m(1, 2)]);
        if (q[2] > 0 !== q[3] > 0) p.push([X + 1 - m(2, 3), Y - 1]);
        if (q[3] > 0 !== q[0] > 0) p.push([X, Y - 1 + m(3, 0)]);
        for (let k = 0; k + 1 < p.length; k += 2) { this.contour.moveTo(p[k][0], p[k][1]); this.contour.lineTo(p[k + 1][0], p[k + 1][1]); }
      }
      rang = suite;
    }
    for (let i = 0; i < n; i++) for (const [c, x, y, dx, dy] of [[i, i, n, 1, 0], [(n - 1) * n + i, i, 0, 1, 0], [i * n, 0, n - i, 0, -1], [i * n + n - 1, n, n - i, 0, -1]]) if (v[c]) { this.coupe.moveTo(x, y); this.coupe.lineTo(x + dx, y + dy); }
  }
}

export class CarteBassin {
  temps = 0;
  private m: ModeleBassin | null = null; private f: Forcage | null = null; private mode: Amont['mode'] = 'pluie';
  private gouttes: Goutte[] = []; private fond: HTMLCanvasElement | null = null; private cle = ''; private vise = -1;

  constructor(private c: HTMLCanvasElement, private grande = false) {
    // Montrer un endroit du bassin : le chemin de son eau, et le temps qu'elle met.
    c.addEventListener('pointermove', (e) => { const r = c.getBoundingClientRect(); this.viser(e.clientX - r.left, e.clientY - r.top); });
    c.addEventListener('pointerleave', () => { this.vise = -1; this.dessiner(); });
    new ResizeObserver(() => this.dessiner()).observe(c);
  }

  charger(m: ModeleBassin | null) { this.m = m; this.f = null; this.gouttes = []; this.cle = ''; this.temps = 0; this.vise = -1; this.dessiner(); }

  scenario(f: Forcage | null, mode: Amont['mode'], cumul: number) {
    this.f = f; this.mode = mode; this.gouttes = [];
    const m = this.m;
    if (!m || !f || mode !== 'pluie' || !(cumul > 0) || !m.interieur.length) { this.dessiner(); return; }
    // Les gouttes naissent au rythme de l'averse, partout dans le bassin ; la part que le sol boit s'arrête sur place.
    const v = f.pluie.valeurs, somme = v.reduce((a, b) => a + b, 0), nb = Math.round((this.grande ? 3200 : 1500) * Math.min(1, 0.3 + cumul / 220));
    let g = 0x9e37; const alea = () => ((g = (g * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const cumulee: number[] = []; let s = 0; for (const q of v) cumulee.push((s += q));
    for (let i = 0; i < nb; i++) {
      const c = m.interieur[Math.floor(alea() * m.interieur.length)], u = ((i + alea()) / nb) * somme;
      let a = 0, b = v.length - 1; while (a < b) { const k = (a + b) >> 1; if (cumulee[k] < u) a = k + 1; else b = k; }
      this.gouttes.push({ depart: c, rang: (a + alea()) * f.pluie.pas, bue: alea() > f.ruissellement, dx: alea() - 0.5, dy: alea() - 0.5, ici: c, dit: -1 });
    }
    this.dessiner();
  }

  private vue(w: number, h: number) { const { cadre: k } = this.m!, e = Math.min(w / k.l, h / k.h); return { e, x: (w - k.l * e) / 2 - k.x * e, y: (h - k.h * e) / 2 - k.y * e }; }

  private viser(px: number, py: number) {
    const m = this.m; if (!m) return;
    const v = this.vue(this.c.clientWidth, this.c.clientHeight), n = m.b.grille.n, i = Math.floor((px - v.x) / v.e), j = n - 1 - Math.floor((py - v.y) / v.e), c = j * n + i;
    this.vise = i >= 0 && j >= 0 && i < n && j < n && m.b.versant[c] ? c : -1;
    this.dessiner();
  }

  dessiner() {
    const o = toile(this.c), m = this.m;
    if (!o || !m) return;
    const { x, w, h, r } = o, n = m.b.grille.n, v = this.vue(w, h), z = m.zone;
    const X = (c: number) => v.x + ((c % n) + 0.5) * v.e, Y = (c: number) => v.y + (n - 0.5 - Math.floor(c / n)) * v.e;

    // Le relief et la ligne de partage ne changent qu'avec le lieu et la taille : dessinés une fois.
    const cle = `${w} ${h} ${r}`;
    if (this.cle !== cle || !this.fond) {
      const f = (this.fond ??= document.createElement('canvas')); f.width = this.c.width; f.height = this.c.height;
      const y = f.getContext('2d')!; y.setTransform(r, 0, 0, r, 0, 0); y.imageSmoothingQuality = 'high';
      y.drawImage(m.relief, v.x, v.y, n * v.e, n * v.e);
      y.setTransform(r * v.e, 0, 0, r * v.e, r * v.x, r * v.y); y.lineCap = 'round';
      y.lineWidth = 1 / v.e; y.strokeStyle = 'rgba(235,239,242,0.5)'; y.stroke(m.contour);
      y.lineWidth = 3 / v.e; y.strokeStyle = T.ambre; y.stroke(m.coupe);
      this.cle = cle;
    }
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(this.fond, 0, 0); x.restore();

    // Les rivières, larges selon la surface qu'elles drainent, vives là où passe la crue.
    const d = this.f?.debits ?? [], bornes = d.map((c) => { let a = Infinity, b = 0; for (const q of c.valeurs) { a = Math.min(a, q); b = Math.max(b, q); } return { a, b: Math.max(b, a * 1.5, 1e-6) }; });
    const fort = (k: number, t: number) => (d[k] && this.temps > 0 && this.mode !== 'calme' ? Math.min(1, Math.max(0, (lire(d[k], this.temps + t) - bornes[k].a) / (bornes[k].b - bornes[k].a))) ** 1.7 : 0);
    const traits: (Path2D | undefined)[] = [];
    for (const s of m.troncons) {
      const a = m.aval[s.c]; if (a < 0) continue;
      const i = s.large * NIVEAUX + Math.min(NIVEAUX - 1, Math.floor(fort(s.k, s.t) * NIVEAUX)), p = (traits[i] ??= new Path2D()), b = m.aval[a] < 0 ? a : m.aval[a];
      // D'un milieu de case à l'autre, en courbe : la grille ne se voit pas.
      p.moveTo((X(s.c) + X(a)) / 2, (Y(s.c) + Y(a)) / 2); p.quadraticCurveTo(X(a), Y(a), (X(a) + X(b)) / 2, (Y(a) + Y(b)) / 2);
    }
    const gros = this.grande ? 1.7 : 1;
    x.lineCap = 'round';
    traits.forEach((p, i) => { if (!p) return; const q = (i % NIVEAUX) / (NIVEAUX - 1), l = Math.floor(i / NIVEAUX); x.lineWidth = (0.7 + l * 0.55) * gros * (1 + q * 0.9); x.strokeStyle = `rgb(${52 + 134 * q},${116 + 114 * q},${172 + 83 * q})`; x.stroke(p); });

    // La pluie : un trait en touchant le sol, puis une goutte qui descend.
    const total = this.f?.duree ?? 1, chute = total * 0.016, bue = total * 0.05, taille = this.grande ? 2 : 1.5, tm = m.b.temps;
    if (this.temps > 0) for (const g of this.gouttes) {
      const age = this.temps - g.rang; if (age < 0) continue;
      if (age < chute) { const p = age / chute; x.globalAlpha = 0.8; x.fillStyle = T.pluie; x.fillRect(X(g.depart) + g.dx * v.e, Y(g.depart) - 10 * (1 - p) - 4, 1, this.grande ? 7 : 5); continue; }
      if (g.bue) { if (age > bue) continue; x.globalAlpha = 0.6 * (1 - age / bue); x.fillStyle = '#d9a441'; x.fillRect(X(g.depart) + g.dx * v.e, Y(g.depart) + g.dy * v.e, taille, taille); continue; }
      const reste = tm[g.depart] - age; if (reste <= 0) continue;
      if (this.temps < g.dit) g.ici = g.depart; g.dit = this.temps;
      while (m.aval[g.ici] >= 0 && tm[m.aval[g.ici]] > reste) g.ici = m.aval[g.ici];
      const a = m.aval[g.ici]; if (a < 0) continue;
      const k = Math.min(1, Math.max(0, (tm[g.ici] - reste) / Math.max(1e-6, tm[g.ici] - tm[a]))), e = v.e * Math.min(1, 4 / v.e);
      x.globalAlpha = 0.85; x.fillStyle = T.pluie; x.fillRect(X(g.ici) + (X(a) - X(g.ici)) * k + g.dx * e - taille / 2, Y(g.ici) + (Y(a) - Y(g.ici)) * k + g.dy * e - taille / 2, taille, taille);
    }
    x.globalAlpha = 1;

    // Des heures le long de la rivière : « à 4 h d'ici ».
    const mot = (t: string, a: number, b: number, coul: string, fond = 'rgba(4,9,12,0.78)', cote = 1) => { x.font = `500 ${this.grande ? 12 : 10.5}px ${T.mono}`; x.textBaseline = 'middle'; const l = x.measureText(t).width + 8, hh = this.grande ? 18 : 15; let g = cote > 0 ? a + 7 : a - 7 - l; g = Math.min(w - l - 3, Math.max(3, g)); const y = Math.min(h - hh / 2 - 3, Math.max(hh / 2 + 3, b)); x.fillStyle = fond; x.fillRect(g, y - hh / 2, l, hh); x.fillStyle = coul; x.textAlign = 'left'; x.fillText(t, g + 4, y + 0.5); };
    const zx = v.x + (z.x + z.c / 2) * v.e, zy = v.y + (z.y + z.c / 2) * v.e, cote = Math.max(10, z.c * v.e);
    if (this.vise < 0 && m.tronc.length > 2) {
      const pas = [0.25, 0.5, 1, 2, 3, 4, 6, 12, 24].find((p) => m.loin / p <= (this.grande ? 5 : 3.2)) ?? 48;
      let k = 1, dx = zx, dy = zy;
      for (const c of m.tronc) if (tm[c] >= k * pas) { k = Math.floor(tm[c] / pas) + 1; if (Math.hypot(X(c) - dx, Y(c) - dy) < 30) continue; dx = X(c); dy = Y(c); x.beginPath(); x.arc(dx, dy, 2.5, 0, 7); x.fillStyle = T.encre; x.fill(); mot(delai((k - 1) * pas), dx, dy, T.encre); }
    }

    // Ici.
    const q = fort(m.principale, 0);
    x.fillStyle = `rgba(87,199,255,${0.12 + 0.6 * q})`; x.fillRect(zx - cote / 2, zy - cote / 2, cote, cote);
    x.lineWidth = 2; x.strokeStyle = T.citron; x.strokeRect(zx - cote / 2, zy - cote / 2, cote, cote);
    if (this.vise >= 0) {
      const p = new Path2D(); let c = this.vise; p.moveTo(X(c), Y(c)); while (m.aval[c] >= 0) { c = m.aval[c]; p.lineTo(X(c), Y(c)); }
      p.lineTo(zx, zy);
      x.lineWidth = 2; x.lineJoin = 'round'; x.strokeStyle = T.citron; x.stroke(p);
      x.beginPath(); x.arc(X(this.vise), Y(this.vise), 4, 0, 7); x.fillStyle = T.citron; x.fill();
      mot(`arrive en ${delai(tm[this.vise])}`, X(this.vise), Y(this.vise) - 14, '#0f1703', T.citron);
    } else mot('Ici', zx + (zx < w / 2 ? -cote / 2 : cote / 2), zy, '#0f1703', T.citron, zx < w / 2 ? -1 : 1);
  }
}
