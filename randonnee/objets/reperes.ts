// Les lieux, leurs noms, les cartouches des GR, les bornes et les points du traceur. Le GPU colle des rectangles accrochés
// au monde ; choisir qui se montre est un travail à part, fait au plus 8 fois par seconde et par tranches. Un repère ou
// un nom déjà là garde sa place, et son côté, tant qu'elle est libre : rien ne clignote quand la caméra tourne.
import type { Cadre, Itineraire, Lieu, Passe } from '../types';
import { Atlas, type Case } from './atlas';
import { MELANGE, T, teinteFamille, type Socle } from './commun';
import type { Signe } from './pictos';
import { importance, isoler, porteeDe } from './rang';
import { CAPACITE, EPINGLE, FE, PLAQUE, POIGNEE, REPERES_WGSL, SIGNE, TEXTE } from './reperes-wgsl';

/** Travail par image (ms), intervalle entre deux placements (ms). */
const TRANCHE = 0.4, INTERVALLE = 120;
/** Écart voulu entre deux lieux (px CSS) ; noms, bornes et cartouches au plus, selon l'appareil. */
const ECART = 46, NOMS = [14, 20, 36] as const, BORNES = [10, 14, 20] as const, REFS = [6, 8, 14] as const;
const compte = (n: number) => (n > 99 ? '99+' : `+${n}`);
const RAYON = 12, RAYON_CHOISI = 16;

export type Sorte = 'lieu' | 'borne' | 'ref' | 'signe' | 'point';
export interface Repere {
  cle: string; sorte: Sorte; x: number; y: number; z: number;
  imp: number; portee: number;
  /** Se montre quand `rayon` mètres couvrent \`ECART\` px. */
  rayon: number; vers: number;
  signe: Signe | null; teinte: number; texte: string; sous: string;
  /** Toujours là, même derrière une crête. */
  impose?: boolean; gris?: number;
  lieu?: Lieu; itineraire?: Itineraire; i?: number;
}
/** quoi : 0 le repère, 1 son nom, 2 le compte de ceux qu'il regroupe. */
interface Affiche { r: Repere; quoi: 0 | 1 | 2; cote: number; x: number; y: number; l: number; h: number; case: Case | null; z: number; debut: number; sens: 1 | -1; choisi: boolean; n: number; note: number }

export class PasseReperes implements Passe {
  visible = true;
  marges = { haut: 0, bas: 0, gauche: 0, droite: 0 };
  /** Un point que les noms contournent : le marcheur. */
  eviter: { x: number; y: number; z: number } | null = null;
  readonly atlas: Atlas;
  private groupes: Record<'lieux' | 'bornes' | 'refs' | 'signes' | 'points', Repere[]> = { lieux: [], bornes: [], refs: [], signes: [], points: [] };
  private choisi: Repere | null = null;
  private tri: { r: Repere; note: number; n: number }[] = []; private liste: Affiche[] = []; private suivante: Affiche[] = []; private sortie = 0;
  private montrable = new Uint8Array(0); private compte = new Uint16Array(0);
  private phase = 0; private rang = 0; private dernier = 0; private aFaire = true; private relief = -1; private cadre = ''; private poses = 0; private version = -1; private finFondu = 0; private vide = false;
  private rects = new Float32Array(4 * CAPACITE); private nr = 0;
  private tampon: GPUBuffer; private groupe: GPUBindGroup; private f = new Float32Array(CAPACITE * FE);
  private desabonner: () => void;

  private constructor(private s: Socle, private pl: GPURenderPipeline, g1: GPUBindGroupLayout) {
    const d = s.m.device; this.atlas = new Atlas(d, s.m.map.canvas.parentElement ?? document.body);
    this.tampon = d.createBuffer({ label: 'repères', size: CAPACITE * FE * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.groupe = d.createBindGroup({ layout: g1, entries: [{ binding: 0, resource: { buffer: s.teintes } }, { binding: 1, resource: { buffer: this.tampon } }, { binding: 2, resource: this.atlas.texture.createView() }, { binding: 3, resource: d.createSampler({ magFilter: 'linear', minFilter: 'linear' }) }] });
    this.desabonner = s.m.surOrigine(() => this.ecrire());
  }
  static async creer(s: Socle): Promise<PasseReperes> {
    const d = s.m.device, module = d.createShaderModule({ label: 'repères', code: REPERES_WGSL }), V = GPUShaderStage.VERTEX, F = GPUShaderStage.FRAGMENT;
    const g1 = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: V | F, buffer: {} }, { binding: 1, visibility: V | F, buffer: { type: 'read-only-storage' } }, { binding: 2, visibility: F, texture: {} }, { binding: 3, visibility: F, sampler: {} }] });
    return new PasseReperes(s, await d.createRenderPipelineAsync({ label: 'repères', layout: d.createPipelineLayout({ bindGroupLayouts: [s.m.disposition, g1] }), vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format: s.m.format, blend: MELANGE }] }, primitive: { topology: 'triangle-strip' } }), g1);
  }

  // ---------------------------------------------------------------- ce qu'il y a à montrer
  private deLieu(l: Lieu): Repere {
    const alt = (l.genre === 'sommet' || l.genre === 'col' || l.famille === 'refuge') && l.z > 0 ? `${Math.round(l.z).toLocaleString('fr-FR')} m` : '';
    return { cle: l.id, sorte: 'lieu', x: l.x, y: l.y, z: l.z, imp: importance(l), portee: porteeDe(l.genre), rayon: Infinity, vers: -1, signe: l.genre, teinte: teinteFamille(l.famille), texte: l.nomme ? l.nom : '', sous: l.nomme ? alt : '', gris: l.etat === 'ferme' || l.etat === 'detruit' ? 0.75 : 0, lieu: l };
  }
  lieux(ls: Lieu[]) {
    const g = ls.map((l) => this.deLieu(l)), { rayon, vers } = isoler(Float64Array.from(ls, (l) => l.x), Float64Array.from(ls, (l) => l.y), Float64Array.from(g, (r) => r.imp));
    g.forEach((r, i) => { r.rayon = rayon[i]; r.vers = vers[i]; }); this.montrable = new Uint8Array(g.length); this.compte = new Uint16Array(g.length); this.mettre('lieux', g);
  }
  mettre(quoi: keyof PasseReperes['groupes'], g: Repere[]) { this.groupes[quoi] = g; this.refaire(); }
  choisir(l: Lieu | null) { if (l?.id === this.choisi?.cle) return; this.choisi = l ? { ...this.deLieu(l), texte: l.nom, impose: true } : null; this.dernier = 0; this.refaire(); }
  /** Placement à refaire : les données ou le cadre ont changé. */
  refaire() { this.aFaire = true; this.phase = 0; this.s.m.redessiner(); }

  // ---------------------------------------------------------------- qui, dans quel ordre
  private noter() {
    const s = this.s, m = this.marges, G = this.groupes, L = G.lieux, tri = this.tri; tri.length = 0; this.nr = 0; this.suivante = []; this.rang = 0; this.poses = 0;
    const dedans = (r: Repere, b: number) => s.projeter(r.x, r.y, s.sol(r.x, r.y, r.z)) && s.p[0] > m.gauche + b && s.p[0] < s.L - m.droite - b && s.p[1] > m.haut + b && s.p[1] < s.H - m.bas - b;
    const la = new Set<string>(); for (const a of this.liste) if (a.sens > 0 && !a.quoi) la.add(a.r.cle);
    // Même règle pour tous : assez isolé, vu d'ici ; un peu plus indulgente pour qui est déjà là.
    const visible = (r: Repere) => { const d = s.distance(r.x, r.y, r.z || 1500); return d < r.portee && r.rayon > ECART * (la.has(r.cle) ? 0.8 : 1) * d * s.pix ? d : 0; };
    const ajouter = (r: Repere, d: number, n: number) => { tri.push({ r, n, note: r.impose ? 1e6 + r.imp : r.imp - 9 * Math.log2(d / 1000) + (la.has(r.cle) ? 14 : 0) }); };
    const c = this.compte.fill(0), v = this.montrable; for (let i = 0; i < L.length; i++) v[i] = visible(L[i]) ? 1 : 0;
    // Le compte : ceux qui sont trop près d'un autre pour se montrer, pas ceux qui sont trop loin d'ici.
    for (let i = 0; i < L.length; i++) if (!v[i] && s.distance(L[i].x, L[i].y, L[i].z || 1500) < L[i].portee) { let j = L[i].vers; while (j >= 0 && !v[j]) j = L[j].vers; if (j >= 0 && j < c.length) c[j]++; }
    for (let i = 0; i < L.length; i++) if (v[i] && L[i].cle !== this.choisi?.cle && dedans(L[i], RAYON + 1)) ajouter(L[i], s.distance(L[i].x, L[i].y, L[i].z || 1500), c[i]);
    for (const g of [G.bornes, G.refs]) for (const r of g) { const d = visible(r); if (d && dedans(r, 14)) ajouter(r, d, 0); }
    for (const g of [G.signes, G.points]) for (const r of g) if (dedans(r, -20)) ajouter(r, 1000, 0);
    if (this.choisi && dedans(this.choisi, 0)) tri.push({ r: this.choisi, n: 0, note: 1e9 });
    tri.sort((a, b) => b.note - a.note);
    const e = this.eviter; if (e && s.projeter(e.x, e.y, e.z)) this.prendre(s.p[0] - 15, s.p[1] - 15, s.p[0] + 15, s.p[1] + 15);
  }
  private prendre(x0: number, y0: number, x1: number, y1: number) { if (this.nr < CAPACITE) { const r = this.rects, k = 4 * this.nr++; r[k] = x0; r[k + 1] = y0; r[k + 2] = x1; r[k + 3] = y1; } }
  private libre(x0: number, y0: number, x1: number, y1: number) { const r = this.rects; for (let k = 0; k < 4 * this.nr; k += 4) if (x0 < r[k + 2] && x1 > r[k] && y0 < r[k + 3] && y1 > r[k + 1]) return false; return true; }
  private ancien(r: Repere, quoi: 0 | 1 | 2) { for (const a of this.liste) if (a.sens > 0 && a.quoi === quoi && a.r.cle === r.cle) return a; return null; }
  private poses0 = { lieu: 0, borne: 0, ref: 0, signe: 0, point: 0 };

  /** Une place pour un repère. */
  private placer({ r, note, n }: { r: Repere; note: number; n: number }) {
    const s = this.s, q = this.poses0, max = r.sorte === 'lieu' ? s.palette.reperesMax : r.sorte === 'borne' ? BORNES[s.m.niveau] : r.sorte === 'ref' ? REFS[s.m.niveau] : 99; if (q[r.sorte] >= max && !r.impose) return;
    const z = s.sol(r.x, r.y, r.z); if (z !== z || !s.projeter(r.x, r.y, z)) return; const [x, y, w] = s.p, choisi = r === this.choisi, deja = this.ancien(r, 0);
    let a = -RAYON, b = -RAYON, l = 2 * RAYON, h = 2 * RAYON;
    if (r.sorte === 'borne' || r.sorte === 'ref') { const t = this.atlas.mesurer(r.texte, '', r.sorte === 'borne' ? 10.5 : 11); l = t.l + (r.sorte === 'ref' ? 5 : 2); h = r.sorte === 'ref' ? 19 : 17; l = Math.max(l, h); a = -l / 2; b = -h / 2; }
    else if (r.sorte === 'point') { a = b = -8; l = h = 16; } else if (choisi) { a = -RAYON_CHOISI; b = -2.62 * RAYON_CHOISI; l = 2 * RAYON_CHOISI; h = -b; }
    const g = r.sorte === 'ref' ? 5 : 1; if (!r.impose && !this.libre(x + a - g, y + b - g, x + a + l + g, y + b + h + g)) return;
    if (!r.impose && s.masque(r.x, r.y, z + 1, (1.5 + 0.002 * w) * (deja ? 1.8 : 1))) return;
    this.prendre(x + a - g, y + b - g, x + a + l + g, y + b + h + g); q[r.sorte]++;
    this.suivante.push({ r, quoi: 0, cote: 0, x: a, y: b, l, h, case: null, z, debut: 0, sens: 1, choisi, n, note });
    if (n > 2 && r.sorte === 'lieu') { const t = this.atlas.mesurer(compte(n), '', 9.5); this.suivante.push({ r, quoi: 2, cote: 0, x: 3, y: -RAYON - 6, l: Math.max(15, t.l), h: 15, case: null, z, debut: 0, sens: 1, choisi, n, note }); }
  }
  /** Une place pour son nom : le côté qu'il avait, puis droite, gauche, dessous, dessus. */
  private nommer(p: Affiche) {
    const s = this.s, m = this.marges, r = p.r, avant = this.ancien(r, 1); if (!s.projeter(r.x, r.y, p.z)) return; const [x, y] = s.p, { l, h } = this.atlas.mesurer(r.texte, r.sous), R = p.choisi ? RAYON_CHOISI : s.palette.repere === 'nu' ? RAYON - 2 : RAYON, cy = p.choisi ? -1.62 * R : 0, sur = p.choisi ? 5 : 0;
    for (let e = avant ? -1 : 0; e < 4; e++) {
      const cote = e < 0 ? avant!.cote : [1, -1, 2, 3][e], a = cote === 1 ? R + 1 + sur : cote === -1 ? -R - 1 - sur - l : -l / 2, b = cote < 2 ? cy - h / 2 : cote === 2 ? (p.choisi ? 6 : R) : cy - R - h - 1, x0 = x + a, y0 = y + b;
      if (x0 < m.gauche + 4 || x0 + l > s.L - m.droite - 4 || y0 < m.haut + 3 || y0 + h > s.H - m.bas - 3 || !this.libre(x0 + 1, y0 + 1, x0 + l - 1, y0 + h - 1)) continue;
      this.prendre(x0, y0, x0 + l, y0 + h); this.poses++;
      // Le compte passe de l'autre côté du nom.
      const c = cote === 1 ? this.suivante.find((k) => k.quoi === 2 && k.r === r) : null; if (c) { c.cote = 1; c.x = -3 - c.l; }
      this.suivante.push({ r, quoi: 1, cote, x: a, y: b, l, h, case: null, z: p.z, debut: 0, sens: 1, choisi: p.choisi, n: 0, note: p.note }); return;
    }
  }
  private tracer(a: Affiche): boolean {
    const { r } = a, nu = this.s.palette.repere === 'nu';
    a.case = a.quoi === 1 ? this.atlas.nom(r.texte, r.sous, a.cote === 1 ? 1 : a.cote === -1 ? -1 : 0) : a.quoi === 2 ? this.atlas.nom(compte(a.n), '', 0, 9.5) : r.sorte === 'borne' ? this.atlas.nom(r.texte, '', 0, 10.5) : r.sorte === 'ref' ? this.atlas.nom(r.texte, '', 0, 11) : r.signe ? this.atlas.picto(r.signe, a.choisi ? 21 : nu ? 19 : 15) : null;
    return !!a.case || r.sorte === 'point';
  }
  /** Les nouveaux entrent en fondu, les partants sortent, les autres ne bougent pas. */
  private valider(temps: number) {
    const avant = this.liste, apres = this.suivante, gardes = new Set<Affiche>(), fondu = this.s.fondu;
    for (const n of apres) {
      const k = avant.find((v) => v.sens > 0 && v.quoi === n.quoi && v.r.cle === n.r.cle && v.cote === n.cote && v.choisi === n.choisi);
      if (k) { gardes.add(k); n.debut = k.debut; } else n.debut = temps;
    }
    if (this.version === this.atlas.version) for (const v of avant) { if (gardes.has(v)) continue; if (v.sens > 0) { v.sens = -1; v.debut = temps; } if (Math.abs(temps - v.debut) < fondu && apres.length < CAPACITE) apres.push(v); }
    this.version = this.atlas.version; this.liste = apres.sort((a, b) => Number(a.choisi) - Number(b.choisi) || (a.quoi === 1 ? 0 : 1) - (b.quoi === 1 ? 0 : 1) || a.note - b.note || a.quoi - b.quoi).slice(-CAPACITE); this.suivante = []; this.ecrire(); this.finFondu = performance.now() + fondu * 1000 + 30;
  }
  private ecrire() {
    const F = this.f, [ox, oy] = this.s.origine, e = this.atlas.echelle; let i = 0;
    for (const a of this.liste) {
      const { r, case: c } = a, k = FE * i++, lieu = r.sorte === 'lieu', nom = a.quoi === 1; let forme: number = SIGNE, fond = r.teinte, bord: number = T.halo, encre: number = T.texte, mesure = RAYON, epais = 1.2, x = a.x, y = a.y, l = a.l, h = a.h, u = c?.u ?? 0, v = c?.v ?? 0;
      if (nom) forme = a.choisi ? PLAQUE : TEXTE;
      if (nom && a.choisi) { fond = T.halo; bord = T.halo; mesure = 6; epais = 0; }
      else if (a.quoi === 2) { forme = PLAQUE; fond = T.halo; bord = r.teinte; mesure = 7.5; epais = 1; }
      else if (r.sorte === 'borne') { forme = PLAQUE; fond = T.halo; bord = T.trace; mesure = 8.5; epais = 1.4; }
      else if (r.sorte === 'ref') { forme = PLAQUE; fond = T.gr; bord = T.grBord; encre = T.grBord; mesure = 4; }
      else if (r.sorte === 'point') { forme = POIGNEE; fond = r.teinte; bord = r.gris ? T.halo : T.brouillon; mesure = 8.5; epais = 2.4; }
      else if (!nom && a.choisi) { forme = EPINGLE; mesure = RAYON_CHOISI; }
      // Le dessin de l'atlas, centré dans sa forme.
      if (c && !nom) { const cy = a.choisi && lieu && !a.quoi ? -1.62 * RAYON_CHOISI : a.y + a.h / 2; if (forme === SIGNE || forme === EPINGLE) { x = a.x + a.l / 2 - c.l / 2; y = cy - c.h / 2; l = c.l; h = c.h; } else { u -= ((a.l - c.l) / 2) * e; v -= ((a.h - c.h) / 2) * e; } }
      F[k] = r.x - ox; F[k + 1] = r.y - oy; F[k + 2] = a.z + 0.5; F[k + 3] = r.impose || a.choisi ? 0.5 : 0;
      F[k + 4] = x; F[k + 5] = y; F[k + 6] = l; F[k + 7] = h; F[k + 8] = u; F[k + 9] = v; F[k + 10] = c ? e : 0; F[k + 11] = forme;
      F[k + 12] = fond; F[k + 13] = bord; F[k + 14] = encre; F[k + 15] = mesure; F[k + 16] = a.debut; F[k + 17] = a.sens; F[k + 18] = lieu ? r.gris ?? 0 : 0; F[k + 19] = epais;
    }
    this.sortie = i; if (i) this.s.m.device.queue.writeBuffer(this.tampon, 0, F as Float32Array<ArrayBuffer>, 0, i * FE); this.s.m.redessiner();
  }

  preparer(c: Cadre) {
    const s = this.s, t = performance.now(), m = this.marges; this.atlas.regler(Math.min(3, Math.max(1, c.dpr)));
    if (t < this.finFondu) s.relancer();
    if (!this.phase) {
      const cadre = `${m.haut},${m.bas},${m.gauche},${m.droite},${s.palette.repere},${s.palette.reperesMax}`;
      if (this.relief !== s.relief || this.version !== this.atlas.version || cadre !== this.cadre) { this.relief = s.relief; this.cadre = cadre; this.aFaire = true; }
      if (!this.aFaire) return; if (t - this.dernier < INTERVALLE) { s.relancer(INTERVALLE - (t - this.dernier)); return; }
      this.dernier = t; this.aFaire = false; const q = this.poses0; q.lieu = q.borne = q.ref = q.signe = q.point = 0; this.noter(); this.phase = 1; if (performance.now() - t > TRANCHE) { s.relancer(8); return; }
    }
    const fin = t + TRANCHE, tard = () => { if (performance.now() < fin) return false; s.relancer(8); return true; };
    if (this.phase === 1) { while (this.rang < this.tri.length) { this.placer(this.tri[this.rang++]); if (tard()) return; } this.phase = 2; this.rang = 0; this.tri.length = 0; this.suivante.sort((a, b) => this.noteNom(b) - this.noteNom(a)); }
    if (this.phase === 2) { const n = this.suivante.length; for (; this.rang < n && this.poses < NOMS[s.m.niveau]; ) { const a = this.suivante[this.rang++]; if (!a.quoi && a.r.sorte === 'lieu' && a.r.texte) this.nommer(a); if (tard()) return; } this.phase = 3; }
    for (const a of this.suivante) if (!a.case && a.r.sorte !== 'point' && !this.tracer(a)) {
      // Atlas plein : on repart d'une page blanche avec ce qui est à l'écran ; si même cela déborde, le reste attendra.
      if (this.vide) { this.suivante = this.suivante.filter((b) => b.case); break; }
      this.vide = true; this.atlas.vider(); for (const b of this.suivante) b.case = null; s.relancer(8); return;
    } else if (tard() && this.suivante.some((b) => !b.case && b.r.sorte !== 'point')) return;
    this.vide = false; this.phase = 0; this.valider(c.temps);
  }
  private noteNom(a: Affiche) { return a.note + (this.ancien(a.r, 1) ? 25 : 0); }
  dessiner(_: Cadre, p: GPURenderPassEncoder) { if (this.sortie) { p.setPipeline(this.pl); p.setBindGroup(1, this.groupe); p.draw(4, this.sortie); } }

  /** Le lieu, le cartouche ou le point sous le doigt : son dessin d'abord, puis le plus proche à 22 px. */
  trouver(sx: number, sy: number, sorte: Sorte, tolerance = 22): { r: Repere; d: number } | null {
    let mieux: { r: Repere; d: number } | null = null; const s = this.s;
    for (const a of this.liste) {
      if (a.sens < 0 || a.r.sorte !== sorte || a.quoi === 2 || !s.projeter(a.r.x, a.r.y, a.z)) continue;
      const x = sx - s.p[0], y = sy - s.p[1], q = Math.hypot(Math.max(a.x - x, 0, x - a.x - a.l), Math.max(a.y - y, 0, y - a.y - a.h)), d = q + (a.quoi === 1 ? 4 : 0) + 0.02 * Math.hypot(x, y);
      if (d < tolerance && (!mieux || d < mieux.d)) mieux = { r: a.r, d };
    }
    return mieux;
  }
  /** Pour la mesure. */
  etat() { return { affiches: this.liste.filter((a) => a.sens > 0).map((a) => `${a.quoi}:${a.r.cle}:${a.cote}`), sortie: this.sortie }; }
  detruire() { this.desabonner(); this.tampon.destroy(); this.atlas.detruire(); }
}
