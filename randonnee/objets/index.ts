// Ce qui est posé sur la carte, dans l'ordre où cela se dessine : le réseau, l'itinéraire mis en avant, la trace, le
// tracé en cours, puis les repères et leurs noms, puis soi. Tout prend les teintes de la `Palette` du mode, à chaud.
import type { Cible, Etape, Itineraire, Lieu, Mesure, MoteurCommun, Objets, Palette, Parcours, Passe, Position, TraceItineraire, V3 } from '../types';
import { Socle, T } from './commun';
import { PasseLigne, outilsLigne, type Look, type Trait } from './ligne';
import { LIBRE } from './ligne-wgsl';
import { PassePosition } from './position';
import { PasseReperes, type Repere } from './reperes';
import { abscisses, bornes, cartouches, extremites, haltes, traitParcours } from './trace';

export { PENTES, classePente } from './commun';
export { picto, type Signe } from './pictos';
export { CameraRando } from './camera';

/** Tolérance d'un doigt : 44 px de large. */
const DOIGT = 22;
type Fond = { itineraire: Itineraire; ligne: Float64Array };

class ObjetsCarte implements Objets {
  private p: Parcours | null = null; private m: Mesure | undefined; private cum: Float64Array = new Float64Array(0); private e: Etape[] = [];
  private fond: Fond[] = []; private avant: TraceItineraire | null = null; private pente: boolean | null = null; private enCours = false;
  constructor(readonly s: Socle, readonly l: Record<'reseau' | 'itineraire' | 'trace' | 'brouillon', PasseLigne>, readonly r: PasseReperes, readonly o: PassePosition) {}

  get marges() { return this.r.marges; }
  set marges(m) { this.r.marges = m; this.r.refaire(); }

  palette(p: Palette) {
    this.s.peindre(p); const { reseau, itineraire, trace, brouillon } = this.l, L = p.largeurTrace, nu = p.repere === 'nu' ? 0.7 : 1;
    const look = (l: PasseLigne, q: Partial<Look>) => { Object.assign(l.look, q); };
    look(reseau, { coeur: Math.max(1.5, L * 0.38), bord: 0.9 * nu }); look(itineraire, { coeur: L * 0.8, bord: 1.5 * nu }); look(trace, { coeur: L, bord: 1.7 * nu }); look(brouillon, { coeur: L, bord: 1.7 * nu });
    if (this.pente !== p.tracePente) { this.pente = p.tracePente; if (this.p && this.l.trace.n) this.l.trace.teinter(traitParcours(this.p, this.cum, this.m, p.tracePente).info!); }
    this.r.refaire();
  }
  lieux(l: Lieu[]) { this.r.lieux(l); }
  choisir(l: Lieu | null) { this.r.choisir(l); }

  reseau(f: Fond[]) {
    this.fond = f; let total = 0; for (const { ligne: l } of f) for (let i = 3; i < l.length; i += 3) total += Math.hypot(l[i] - l[i - 3], l[i + 1] - l[i - 2]);
    this.l.reseau.poser(f.map(({ ligne }) => ({ ligne })), Math.max(9, total / 160000)); this.refs();
  }
  itineraire(t: TraceItineraire | null) {
    this.avant = t; let s = 0; const traits: Trait[] = (t?.morceaux ?? []).map((ligne) => { const cum = abscisses(ligne); for (let i = 0; i < cum.length; i++) cum[i] += s; s = cum[cum.length - 1] ?? s; return { ligne, cum }; });
    this.l.itineraire.poser(traits, Math.max(5, s / 60000)); this.refs();
  }
  private refs() { const a = this.avant, l = this.fond.filter((f) => f.itineraire.id !== a?.id); this.r.mettre('refs', cartouches(a ? [...l, ...a.morceaux.map((ligne) => ({ itineraire: a, ligne }))] : l, a?.id ?? null)); }

  parcours(p: Parcours | null, m?: Mesure) { if (p !== this.p) { this.e = []; this.l.trace.avancer(null); } this.p = p; this.m = m; this.tracer(); }
  private tracer() {
    const { p, m } = this, bon = !!p && p.ligne.length >= 6;
    if (!bon) { this.cum = new Float64Array(0); this.l.trace.poser([], 5); this.r.mettre('bornes', []); this.r.mettre('signes', []); return; }
    this.cum = m && m.cum.length === p.ligne.length / 3 ? m.cum : abscisses(p.ligne);
    this.l.trace.poser([traitParcours(p, this.cum, m, !!this.pente)], Math.max(5, this.cum[this.cum.length - 1] / 40000));
    this.r.mettre('bornes', bornes(p.ligne, this.cum)); this.signes();
  }
  private signes() { const p = this.p; if (p && p.ligne.length >= 6) this.r.mettre('signes', [...extremites(p.ligne, this.cum), ...haltes(this.e, p.ligne, this.cum)]); }
  etapes(e: Etape[]) { this.e = e; this.signes(); }
  avance(a: number | null) { this.l.trace.avancer(a); }

  brouillon(p: Parcours | null, points: V3[]) {
    this.enCours = points.length > 0; const traits: Trait[] = [], L = p?.ligne;
    if (L && L.length >= 6) traits.push(traitParcours(p!, abscisses(L), undefined, false));
    // Ce qui n'est pas encore calculé se devine en tirets, tout droit.
    const n = points.length, q = points[n - 1]; const droit = (...v: V3[]) => traits.push({ ligne: Float64Array.from(v.flat()), info: () => LIBRE });
    if (n && L && L.length >= 6) { const f = L.length - 3; if (Math.hypot(L[f] - q[0], L[f + 1] - q[1]) > 40) droit([L[f], L[f + 1], L[f + 2]], q); } else if (n > 1) droit(...points);
    this.l.brouillon.poser(traits, 5);
    this.r.mettre('points', points.map(([x, y, z], i): Repere => ({ cle: `p${i}`, sorte: 'point', x, y, z, imp: i, portee: 1e6, rayon: Infinity, vers: -1, signe: null, teinte: i === n - 1 ? T.brouillon : T.halo, gris: i === n - 1 ? 1 : 0, texte: '', sous: '', impose: true, i })));
  }
  position(p: Position | null) { this.o.mettre(p); }
  curseur(p: V3 | null) { this.o.curseur(p); }

  async cibler(sx: number, sy: number): Promise<Cible | null> {
    // Un point du tracé, puis un lieu, puis la trace, puis un itinéraire : à distance égale, le plus petit l'emporte.
    const s = this.s, r = this.r, l = this.l, point = this.enCours ? r.trouver(sx, sy, 'point', DOIGT + 4) : null; if (point) return { sorte: 'point', i: point.r.i! };
    const c: { cible: Cible; d: number }[] = [], lieu = r.trouver(sx, sy, 'lieu', DOIGT); if (lieu) c.push({ cible: { sorte: 'lieu', lieu: lieu.r.lieu! }, d: lieu.d });
    const vue = (p: V3) => !s.masque(p[0], p[1], p[2] + 1, 4 + 0.006 * s.distance(...p));
    const trace = l.brouillon.trouver(sx, sy, DOIGT) ?? l.trace.trouver(sx, sy, DOIGT); if (trace) c.push({ cible: { sorte: 'trace', abscisse: trace.s }, d: trace.d + 6 });
    const ref = r.trouver(sx, sy, 'ref', 12); if (ref?.r.itineraire) c.push({ cible: { sorte: 'itineraire', itineraire: ref.r.itineraire }, d: ref.d + 2 });
    const avant = l.itineraire.trouver(sx, sy, DOIGT); if (avant && this.avant && vue(avant.p)) c.push({ cible: { sorte: 'itineraire', itineraire: this.avant }, d: avant.d + 7 });
    const fond = l.reseau.trouver(sx, sy, DOIGT - 4); if (fond && vue(fond.p)) c.push({ cible: { sorte: 'itineraire', itineraire: this.fond[fond.trait].itineraire }, d: fond.d + 10 });
    if (c.length) return c.reduce((a, b) => (b.d < a.d ? b : a)).cible;
    const h = await s.m.map.pick(sx, sy); return h ? { sorte: 'sol', x: h.pos[0], y: h.pos[1], z: h.pos[2] } : null;
  }
  detruire() { for (const n of NOMS) this.s.m.retirer(n); this.s.detruire(); }
}
const NOMS = ['objets:socle', 'objets:reseau', 'objets:itineraire', 'objets:trace', 'objets:brouillon', 'objets:reperes', 'objets:position'];

/** Compile les passes et les ajoute au moteur. Appeler `palette` aussitôt après, puis à chaque changement de mode. */
export async function creerObjets(m: MoteurCommun): Promise<Objets> {
  const s = new Socle(m); s.peindre(DEPART); const [outils, reperes, position] = await Promise.all([outilsLigne(s), PasseReperes.creer(s), PassePosition.creer(s)]);
  const ligne = (nom: string, tCoeur: number, tBord: number, chevrons: boolean, cache: boolean) => new PasseLigne(s, outils, nom, { coeur: 3, bord: 1, tCoeur, tBord, tFaite: T.traceFaite, chevrons, cache, opacite: 1 });
  const l = { reseau: ligne('réseau', T.gr, T.grBord, false, false), itineraire: ligne('itinéraire', T.gr, T.grBord, false, true), trace: ligne('trace', T.trace, T.traceBord, true, true), brouillon: ligne('brouillon', T.brouillon, T.traceBord, false, true) };
  const o = new ObjetsCarte(s, l, reperes, position);
  // La projection de l'image d'abord : toutes les passes la lisent.
  const socle: Passe = { visible: true, preparer: () => { s.image(); reperes.eviter = position.montree; }, detruire() {} };
  [socle, l.reseau, l.itineraire, l.trace, l.brouillon, reperes, position].forEach((p, i) => m.ajouter(NOMS[i], p, [10, 11, 12, 13, 14, 20, 30][i]));
  o.palette(DEPART); return o;
}
/** Avant que le mode ne donne la sienne. */
const DEPART: Palette = { trace: '#d6246e', traceBord: '#ffffff', traceFaite: '#8a8f98', gr: '#8a5a1f', grBord: '#ffffff', brouillon: '#1d5bd6', position: '#1d5bd6', precision: '#1d5bd6', texte: '#1b221d', halo: '#ffffff', lieux: { refuge: '#8c3b12', abri: '#5b4a35', eau: '#1a73c9', sommet: '#39423b', col: '#5d6b60', danger: '#c22a1c', camp: '#2f7d46', depart: '#3b5bb5', service: '#5f6470' }, repere: 'plein', largeurTrace: 5, reperesMax: 60, tracePente: false };

