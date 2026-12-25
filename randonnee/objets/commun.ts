// Ce que partagent les objets posés sur la carte : les teintes du mode, la projection, le sol dessiné, et l'art de ne
// demander une image que s'il reste quelque chose à finir.
import { VUE_WGSL } from '../rendu/moteur';
import type { Famille, MoteurCommun, Palette, V2, V3 } from '../types';

/** Classes de pente du parcours, en % (valeur absolue) : les mêmes sur la trace et dans le profil. */
export const PENTES: { max: number; couleur: string; nom: string }[] = [
  { max: 6, couleur: '#2f9e6e', nom: 'presque plat' },
  { max: 14, couleur: '#8fae2b', nom: 'doux' },
  { max: 24, couleur: '#e3a019', nom: 'soutenu' },
  { max: 36, couleur: '#e0602b', nom: 'raide' },
  { max: Infinity, couleur: '#b3245c', nom: 'très raide' },
];
export const classePente = (p: number) => { const a = Math.abs(p); for (let i = 0; i < PENTES.length; i++) if (a <= PENTES[i].max) return i; return 0; };

/** Rang des teintes dans l'uniforme : changer de mode n'écrit que lui, aucune géométrie. */
export const T = { trace: 0, traceBord: 1, traceFaite: 2, gr: 3, grBord: 4, brouillon: 5, position: 6, precision: 7, texte: 8, halo: 9, familles: 10, pentes: 20, blanc: 30 } as const;
export const FAMILLES: Famille[] = ['refuge', 'abri', 'eau', 'sommet', 'col', 'danger', 'camp', 'depart', 'service'];
export const teinteFamille = (f: Famille) => T.familles + FAMILLES.indexOf(f);
const NT = 32;
export const rgb = (h: string): V3 => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as V3;

const c: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
export const MELANGE: GPUBlendState = { color: c, alpha: c };

/** Groupe 1, liaison 0 de toutes les passes : les teintes. `C[31]` : style des repères, image immobile, secondes du fondu. */
export const COMMUN_WGSL = /* wgsl */ `${VUE_WGSL}
@group(1) @binding(0) var<uniform> C: array<vec4f, ${NT}>;
const NEANT = vec4f(0.0, 0.0, -1.0, 1.0);
fn teinte(i: f32) -> vec3f { return C[u32(i)].rgb; }
/** Encre lisible sur une couleur : blanche, ou presque noire sur une teinte claire. */
fn encreSur(c: vec3f) -> vec3f { return select(vec3f(1.0), vec3f(0.05, 0.06, 0.07), dot(c, vec3f(0.299, 0.587, 0.114)) > 0.60); }
fn clipDe(p: vec3f) -> vec4f { return V.vp * vec4f(p + V.ancre.xyz, 1.0); }
fn pixelDe(c: vec4f) -> vec2f { return vec2f(c.x / c.w * 0.5 + 0.5, 0.5 - c.y / c.w * 0.5) * V.ecran.xy; }
fn clipPx(px: vec2f) -> vec4f { return vec4f(px / V.ecran.xy * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.5, 1.0); }
/** Comme \`visibilite\`, plus tolérante : une bosse de quelques mètres ne coupe pas un sentier. */
fn vu(px: vec2f, w: f32) -> f32 { return clamp((profondeur(px) - w) / min(0.3 + 0.016 * w, 7.0 + 0.003 * w) + 1.7, 0.0, 1.0); }
/** Autour d'un point : un repère apparaît ou s'efface d'un bloc, sans se faire couper par une crête. */
fn vuAutour(px: vec2f, w: f32, r: f32) -> f32 { return 0.25 * (vu(px + vec2f(r, 0.0), w) + vu(px - vec2f(r, 0.0), w) + vu(px + vec2f(0.0, r), w) + vu(px - vec2f(0.0, r), w)); }
fn boiteSd(p: vec2f, d: vec2f, r: f32) -> f32 { let q = abs(p) - d + r; return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r; }
`;

/** Image immobile depuis ce délai (ms) : le texte se cale alors sur le pixel. */
const CALME = 90;

export class Socle {
  readonly teintes: GPUBuffer;
  palette!: Palette;
  /** Taille d'un px CSS à 1 m, taille du canevas (px CSS), tangentes du demi-champ. */
  pix = 0.001; L = 1; H = 1; tx = 1; ty = 1;
  /** Dernière projection : x, y (px CSS), profondeur le long du regard (m). */
  readonly p: V3 = [0, 0, 0];
  readonly oeil: V3 = [0, 0, 0];
  /** Regard, droite et haut de la caméra. */
  readonly f: V3 = [0, 1, 0]; readonly d: V3 = [1, 0, 0]; readonly h: V3 = [0, 0, 1];
  /** Vrai si la vue a changé à cette image. */
  bouge = true;
  /** Avance quand le relief dessiné a pu changer : la caméra a bougé, ou des tuiles sont arrivées. */
  relief = 0;
  private u = new Float32Array(NT * 4); private vue = new Float64Array(8); private bougeA = 0;
  private minuteur: ReturnType<typeof setTimeout> | null = null; private echeance = 0;

  constructor(readonly m: MoteurCommun) {
    this.teintes = m.device.createBuffer({ label: 'teintes', size: NT * 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    PENTES.forEach((p, i) => this.u.set(rgb(p.couleur), 4 * (T.pentes + i))); this.u.set([1, 1, 1], 4 * T.blanc);
    m.map.on('progress', this.tuiles); m.map.on('idle', this.tuiles);
  }
  private tuiles = () => { this.relief++; this.relancer(60); };
  peindre(p: Palette) {
    this.palette = p; const u = this.u, mettre = (i: number, h: string) => u.set(rgb(h), 4 * i);
    for (const k of ['trace', 'traceBord', 'traceFaite', 'gr', 'grBord', 'brouillon', 'position', 'precision', 'texte', 'halo'] as const) mettre(T[k], p[k]);
    FAMILLES.forEach((f, i) => mettre(T.familles + i, p.lieux[f]));
    u[124] = ['plein', 'contour', 'nu'].indexOf(p.repere); this.envoyer();
  }
  private envoyer() { this.u[125] = this.bouge ? 0 : 1; this.u[126] = this.fondu; this.m.device.queue.writeBuffer(this.teintes, 0, this.u as Float32Array<ArrayBuffer>); this.m.redessiner(); }
  /** Durée des apparitions (s) ; aucune en économie d'énergie. */
  get fondu() { return this.m.aspect.sobre ? 0.001 : 0.18; }

  /** À appeler une fois par image, avant tout le reste. */
  image() {
    if (this.minuteur) { clearTimeout(this.minuteur); this.minuteur = null; }
    const cam = this.m.map.camera, o = cam.pos, h = cam.heading, q = cam.pitch, v = this.vue, k = this.m.map.canvas;
    this.L = k.clientWidth || 1; this.H = k.clientHeight || 1; this.ty = Math.tan(cam.fovY / 2); this.tx = this.ty * cam.aspect; this.pix = (2 * this.ty) / this.H;
    const sh = Math.sin(h), ch = Math.cos(h), sp = Math.sin(q), cp = Math.cos(q);
    this.oeil[0] = o[0]; this.oeil[1] = o[1]; this.oeil[2] = o[2];
    this.f[0] = sh * cp; this.f[1] = ch * cp; this.f[2] = sp; this.d[0] = ch; this.d[1] = -sh; this.d[2] = 0; this.h[0] = -sh * sp; this.h[1] = -ch * sp; this.h[2] = cp;
    const change = Math.abs(o[0] - v[0]) + Math.abs(o[1] - v[1]) + Math.abs(o[2] - v[2]) > 1e-3 || Math.abs(h - v[3]) + Math.abs(q - v[4]) > 1e-6 || this.L !== v[5] || this.H !== v[6] || this.ty !== v[7], t = performance.now();
    if (change) { v[0] = o[0]; v[1] = o[1]; v[2] = o[2]; v[3] = h; v[4] = q; v[5] = this.L; v[6] = this.H; v[7] = this.ty; this.bougeA = t; this.relief++; }
    const bouge = t - this.bougeA < CALME; if (bouge) this.relancer(CALME);
    if (bouge !== this.bouge || Math.abs(this.u[126] - this.fondu) > 1e-6) { this.bouge = bouge; this.u[125] = bouge ? 0 : 1; this.u[126] = this.fondu; this.m.device.queue.writeBuffer(this.teintes, 0, this.u as Float32Array<ArrayBuffer>); }
  }
  /** Il reste du travail : une image de plus dans `ms`, sauf si la carte en dessine une d'ici là. */
  relancer(ms = 24) {
    const a = performance.now() + (this.bouge ? Math.max(24, ms) : ms); if (this.minuteur) { if (a >= this.echeance) return; clearTimeout(this.minuteur); }
    this.echeance = a; this.minuteur = setTimeout(() => { this.minuteur = null; this.m.redessiner(); }, ms);
  }
  projeter(x: number, y: number, z: number) {
    const o = this.oeil, f = this.f, d = this.d, h = this.h, X = x - o[0], Y = y - o[1], Z = z - o[2], w = X * f[0] + Y * f[1] + Z * f[2]; this.p[2] = w; if (w < 1) return false;
    this.p[0] = ((X * d[0] + Y * d[1]) / (w * this.tx) * 0.5 + 0.5) * this.L; this.p[1] = (0.5 - (X * h[0] + Y * h[1] + Z * h[2]) / (w * this.ty) * 0.5) * this.H; return true;
  }
  distance(x: number, y: number, z: number) { const o = this.oeil; return Math.hypot(x - o[0], y - o[1], z - o[2]); }
  /** Le relief tel qu'il est dessiné ; `sinon` là où il n'est pas chargé. */
  sol(x: number, y: number, sinon: number) { return this.m.map.groundHeight(x, y) ?? sinon; }
  /** Vrai si le relief passe devant le point, à `marge` mètres près : un lancer de rayon sur le relief chargé. */
  masque(x: number, y: number, z: number, marge: number) {
    const o = this.oeil, dx = o[0] - x, dy = o[1] - y, dz = o[2] - z, d = Math.hypot(dx, dy, dz), map = this.m.map;
    for (let s = Math.max(10, d * 0.005); s < d; s *= 1.17) {
      const t = s / d, h = z + dz * t; if (h > 4850) return false;
      const g = map.groundHeight(x + dx * t, y + dy * t); if (g !== null && g > h + marge) return true;
    }
    return false;
  }
  get portee() { return this.m.map.settings.viewDistance; }
  get origine(): V2 { return this.m.origine; }
  detruire() { this.m.map.off('progress', this.tuiles); this.m.map.off('idle', this.tuiles); if (this.minuteur) clearTimeout(this.minuteur); this.teintes.destroy(); }
}
