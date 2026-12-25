// Le traceur : des points posés, une « jambe » entre deux points voisins. Une modification ne recalcule que les jambes
// qu'elle touche. L'historique garde des listes de points et de jambes partagées : une jambe calculée le reste, qu'on
// annule ou qu'on refasse ; une jambe abandonnée en route repart quand on revient dessus.
import type { Parcours, Traceur as Contrat, V3 } from '../types';
import type { Chemins, Trajet } from './chemins';
import { coller, cumuler, densifier, droit, identifiant, retourner, retournerLibre, simplifier } from './ligne';

/** Un geste de l'utilisateur ; ramené sur un chemin (en place) quand la tuile arrive. */
interface Point { p: V3; aimant: boolean; pret: Promise<void> | null }
interface Jambe { a: Point; b: Point; aimant: boolean; /** ne pas repasser par le tracé */ neuf: boolean; statut: 'attente' | 'cherche' | Trajet['etat']; ligne: Float64Array; libre: Uint8Array; fini: AbortController | null; travail: Promise<void> }
interface Etat { points: Point[]; jambes: Jambe[] }
export interface Monde { hauteur(x: number, y: number): number | null; altitudes(p: Parcours): Promise<Parcours>; chemins: Chemins }

const ACCROCHE = 50, VIDE: Etat = { points: [], jambes: [] }, FUSION = 700, ANCRES = 40;

export class Traceur implements Contrat {
  actif = false; aimant = true; surChange: (() => void) | null = null;
  private e = VIDE; private passe: Etat[] = []; private futur: Etat[] = []; private base: { id: string; nom: string; reperes: Parcours['reperes']; creeLe: number } = neuve();
  private dernier = { quoi: '', le: 0 }; private memo: { points: V3[]; parcours: Parcours | null } | null = null; private demande = false;
  constructor(private m: Monde) { globalThis.addEventListener?.('online', () => { if (this.actif) { this.lancer(); this.change(); } }); }

  get points(): V3[] { return this.lire().points; }
  get parcours(): Parcours | null { return this.lire().parcours; }
  get peutAnnuler() { return this.passe.length > 0; }
  get peutRefaire() { return this.futur.length > 0; }
  get etat(): Contrat['etat'] { const s = new Set(this.e.jambes.map((j) => j.statut)); return s.has('cherche') || s.has('attente') ? 'cherche' : s.has('hors-ligne') ? 'hors-ligne' : s.has('sans-chemin') ? 'sans-chemin' : 'pret'; }

  commencer(depuis?: Parcours) {
    this.arreter(this.e); this.actif = true; this.passe = []; this.futur = []; this.dernier.quoi = '';
    this.base = depuis ? { id: depuis.id, nom: depuis.nom, reperes: depuis.reperes, creeLe: depuis.creeLe } : neuve();
    this.e = depuis && depuis.ligne.length >= 6 ? this.reprendre(depuis) : VIDE; this.change();
  }
  finir(): Parcours | null { const p = this.parcours; this.arreter(this.e); this.actif = false; this.e = VIDE; this.passe = []; this.futur = []; this.change(); return p; }

  poser(x: number, y: number) { const q = this.point(x, y), { points, jambes } = this.e, a = points[points.length - 1]; return this.pousser({ points: [...points, q], jambes: a ? [...jambes, this.jambe(a, q)] : jambes }); }
  deplacer(i: number, x: number, y: number) {
    const { points, jambes } = this.e; if (!points[i]) return Promise.resolve(); const q = this.point(x, y), P = points.slice(), J = jambes.slice(); P[i] = q;
    if (i) J[i - 1] = this.jambe(P[i - 1], q, J[i - 1].aimant); if (i < J.length) J[i] = this.jambe(q, P[i + 1], J[i].aimant); return this.pousser({ points: P, jambes: J }, `point ${i}`);
  }
  inserer(apres: number, x: number, y: number) {
    const { points, jambes } = this.e, j = jambes[apres]; if (!j) return this.poser(x, y); const q = this.point(x, y);
    const t = this.pousser({ points: [...points.slice(0, apres + 1), q, ...points.slice(apres + 1)], jambes: [...jambes.slice(0, apres), this.jambe(j.a, q, j.aimant), this.jambe(q, j.b, j.aimant), ...jambes.slice(apres + 1)] }); this.dernier = { quoi: `point ${apres + 1}`, le: performance.now() }; return t;
  }
  retirer(i: number) {
    const { points, jambes } = this.e; if (!points[i]) return Promise.resolve(); const P = points.filter((_, k) => k !== i);
    const J = i === 0 ? jambes.slice(1) : i === points.length - 1 ? jambes.slice(0, -1) : [...jambes.slice(0, i - 1), this.jambe(points[i - 1], points[i + 1], jambes[i - 1].aimant || jambes[i].aimant), ...jambes.slice(i + 1)]; return this.pousser({ points: P, jambes: J });
  }
  /** Revient au départ, en évitant si possible les chemins déjà pris. */
  boucler() { const { points, jambes } = this.e, a = points[points.length - 1], b = points[0]; if (points.length < 2 || Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]) < 5) return Promise.resolve(); const q: Point = { p: [...b.p], aimant: b.aimant, pret: null }; return this.pousser({ points: [...points, q], jambes: [...jambes, this.jambe(a, q, this.aimant, true)] }); }
  allerRetour() { const { points, jambes } = this.e; if (points.length < 2) return; const r = this.envers(this.e); void this.pousser({ points: [...points, ...r.points.slice(1)], jambes: [...jambes, ...r.jambes] }); }
  inverser() { if (this.e.points.length > 1) void this.pousser(this.envers(this.e)); }
  effacer() { if (this.e.points.length) void this.pousser(VIDE); }
  annuler() { const e = this.passe.pop(); if (e) { this.futur.push(this.e); this.aller(e); } }
  refaire() { const e = this.futur.pop(); if (e) { this.passe.push(this.e); this.aller(e); } }

  // ---------------------------------------------------------------- les états
  /** `geste` : des déplacements rapprochés du même point (le doigt glisse) ne font qu'un pas d'historique. */
  private pousser(e: Etat, geste = ''): Promise<void> {
    const t = performance.now(), suite = geste !== '' && geste === this.dernier.quoi && t - this.dernier.le < FUSION; if (!suite) this.passe.push(this.e);
    this.futur = []; this.dernier = { quoi: geste, le: t }; return this.aller(e, true);
  }
  private aller(e: Etat, garde = false): Promise<void> {
    if (!garde) this.dernier.quoi = ''; const avant = this.e; this.e = e; const encore = new Set(e.jambes); this.arreter({ points: [], jambes: avant.jambes.filter((j) => !encore.has(j)) });
    this.lancer(); this.change(); return Promise.all(e.jambes.filter((j) => !avant.jambes.includes(j)).map((j) => j.travail).concat(e.points.length === 1 ? [e.points[0].pret ?? Promise.resolve()] : [])).then(() => {});
  }
  private arreter(e: Etat) { for (const j of e.jambes) if (j.fini) { j.fini.abort(); j.fini = null; j.statut = 'attente'; } }
  /** Ce qui attend, et ce que le réseau avait refusé : chaque geste le redemande. */
  private lancer() { for (const j of this.e.jambes) if (j.statut === 'attente' || j.statut === 'hors-ligne') j.travail = this.calculer(j); }

  private point(x: number, y: number): Point {
    const q: Point = { p: [x, y, this.m.hauteur(x, y) ?? NaN], aimant: this.aimant, pret: null };
    if (q.aimant) q.pret = this.m.chemins.accrocher([x, y], ACCROCHE).then((s) => { if (s) { q.p = s; this.change(); } }, () => {}).then(() => { q.pret = null; });
    return q;
  }
  private jambe(a: Point, b: Point, aimant = this.aimant, neuf = false): Jambe { const l = densifier(droit(a.p, b.p), new Uint8Array([1, 0])); return { a, b, aimant, neuf, statut: 'attente', ligne: l.ligne, libre: l.libre!, fini: null, travail: Promise.resolve() }; }

  private async calculer(j: Jambe): Promise<void> {
    const fini = (j.fini = new AbortController()), mien = () => j.fini === fini, poser = (t: Trajet) => { j.ligne = t.ligne; j.libre = t.libre; this.change(); }; j.statut = 'cherche';
    try {
      await Promise.all([j.a.pret, j.b.pret]); if (!mien()) return;
      let t: Trajet;
      if (j.aimant) t = await this.m.chemins.relier(j.a.p, j.b.p, { signal: fini.signal, deja: j.neuf ? this.passages(j) : undefined, mieux: (m) => { if (mien()) poser(m); } });
      else { const l = densifier(droit(j.a.p, j.b.p), new Uint8Array([1, 0]), 25); t = { etat: 'ok', ligne: l.ligne, libre: l.libre! }; }
      if (!mien()) return;
      for (let i = 2; i < t.ligne.length; i += 3) if (Number.isNaN(t.ligne[i])) t.ligne[i] = this.m.hauteur(t.ligne[i - 2], t.ligne[i - 1]) ?? NaN;
      j.statut = t.etat; j.fini = null; poser(t);
      // Les altitudes que le relief chargé ne connaît pas : après coup, sans retenir le tracé.
      if (t.ligne.some(Number.isNaN)) await this.m.altitudes({ ...neuve(), ligne: t.ligne, reperes: [], origine: 'trace' }).then(() => { if (j.ligne === t.ligne) { j.ligne = t.ligne.slice(); this.change(); } }, () => {});
    } catch { if (mien()) { j.fini = null; j.statut = 'hors-ligne'; this.change(); } }
  }
  /** Où le tracé passe déjà (cases de 10 m), sans la jambe qu'on cherche. */
  private passages(sauf: Jambe): (x: number, y: number) => boolean {
    const c = new Set<string>(); for (const j of this.e.jambes) if (j !== sauf) { const l = densifier(j.ligne, undefined, 5).ligne; for (let i = 0; i < l.length; i += 3) c.add(`${Math.round(l[i] / 10)},${Math.round(l[i + 1] / 10)}`); }
    return (x, y) => { const a = Math.round(x / 10), b = Math.round(y / 10); for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) if (c.has(`${a + i},${b + k}`)) return true; return false; };
  }
  private envers(e: Etat): Etat {
    const jambes = [...e.jambes].reverse().map((j): Jambe => j.statut === 'cherche' || j.statut === 'attente' ? { ...this.jambe(j.b, j.a, j.aimant), ligne: retourner(j.ligne), libre: retournerLibre(j.libre) } : { ...j, a: j.b, b: j.a, ligne: retourner(j.ligne), libre: retournerLibre(j.libre), fini: null, travail: Promise.resolve() });
    return { points: [...e.points].reverse(), jambes };
  }
  /** Un parcours tout fait : des points de reprise là où il tourne, et ses tronçons tels quels entre eux. */
  private reprendre(p: Parcours): Etat {
    const l = p.ligne, n = l.length / 3, f = p.libre ?? new Uint8Array(n), L = cumuler(l)[n - 1]; let ecart = Math.max(40, L / 150), k = simplifier(l, ecart, Infinity); while (k.length > ANCRES) k = simplifier(l, (ecart *= 1.5), Infinity);
    const points = k.map((i): Point => ({ p: [l[3 * i], l[3 * i + 1], l[3 * i + 2]], aimant: true, pret: null }));
    return { points, jambes: k.slice(1).map((b, i): Jambe => { const a = k[i], libre = f.slice(a, b + 1); libre[b - a] = 0; return { a: points[i], b: points[i + 1], aimant: true, neuf: false, statut: 'ok', ligne: l.slice(3 * a, 3 * b + 3), libre, fini: null, travail: Promise.resolve() }; }) };
  }

  private lire() {
    if (this.memo) return this.memo; const { points, jambes } = this.e; let parcours: Parcours | null = null;
    if (jambes.length) { const l = coller(jambes); if (l.ligne.length >= 6) parcours = { ...this.base, ...l, origine: 'trace' }; }
    return (this.memo = { points: points.map((q) => [...q.p] as V3), parcours });
  }
  /** Prévient une fois par lot de changements, après coup : l'appelant lit toujours un état cohérent. */
  private change() { this.memo = null; if (this.demande) return; this.demande = true; queueMicrotask(() => { this.demande = false; this.surChange?.(); }); }
}
function neuve() { const d = new Date(); return { id: identifiant(), nom: `Tracé du ${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`, reperes: [] as Parcours['reperes'], creeLe: d.getTime() }; }
