// Les noms, comme sur les balises des stations : une pastille de couleur posée sur la piste, son nom à côté.
//
// Le texte est tracé une seule fois par le navigateur dans un atlas (rouge : les lettres, vert : leur contour) ; le
// GPU le colle ensuite au bon endroit à chaque image, sans rien nous demander. Choisir qui s'affiche est un travail à
// part, fait au plus 8 fois par seconde et par tranches : un nom déjà là garde sa place tant qu'elle est libre, donc
// rien ne clignote quand la caméra bouge.
import { pointA } from '../donnees/station';
import type { Moteur } from '../rendu/moteur';
import type { Cadre, Objet, Passe, Station, V3 } from '../types';
import { COMMUN_WGSL, MELANGE, VIOLET, affichee, rgb, teinte } from './commun';
import { hauteurCable } from './remontees';
import { masque, type Sol } from './sol';

const MAX = [13, 17, 30] as const, CAPACITE = 72, F = 16, ATLAS_L = 2048, ATLAS_H = 1024;
/** Temps de placement par image, intervalle entre deux placements, fondu (ms). */
const TRANCHE = 0.5, INTERVALLE = 130, FONDU = 220;
/** Hauteur d'une étiquette, écart entre la pastille et le texte, rayon de la pastille (px CSS). */
const HAUT = 22, RETRAIT = 11, RAYON = 5.5;
const PISTE = 0, REMONTEE = 1, SOMMET = 2;

const CODE = /* wgsl */ `${COMMUN_WGSL}
struct E { p: vec4f, uv: vec4f, c: vec4f, f: vec4f };   // position locale, largeur (px CSS) | coin dans l'atlas (px), hauteur (px), px d'atlas par px CSS | couleur, sorte | début (s), sens, à gauche, choisie
@group(1) @binding(0) var<storage, read> liste: array<E, ${CAPACITE}>;
@group(1) @binding(1) var atlas: texture_2d<f32>;
@group(1) @binding(2) var lisse: sampler;
struct S { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) q: vec2f, @location(2) @interpolate(flat) c: vec4f, @location(3) @interpolate(flat) f: vec4f };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> S {
  let e = liste[ii >> 1u]; let pastille = (ii & 1u) == 1u; var s: S; s.clip = NEANT;
  let t = clamp((V.avant.w - e.f.x) / ${(FONDU / 1000).toFixed(3)}, 0.0, 1.0); var a = select(1.0 - t, t, e.f.y > 0.0); if (a <= 0.0) { return s; }
  let c = clipDe(e.p.xyz); if (c.w < 2.0) { return s; }
  let px = pixelDe(c); a *= smoothstep(0.2, 0.8, vuAutour(px, c.w, 3.0 * V.ecran.z)); if (a < 0.01) { return s; }
  let z = V.ecran.z; let u = vec2f(f32(vi & 1u), f32(vi >> 1u)); let choisie = e.f.w > 0.5; let sg = select(1.0, -1.0, e.f.z > 0.5);
  var bas: vec2f; var haut: vec2f;
  if (pastille) { let r = select(${RAYON}, ${RAYON + 1.8}, choisie) + 3.0; bas = vec2f(-r); haut = vec2f(r); }
  else { let m = select(0.0, 3.0, choisie); let x0 = select(${RETRAIT}.0, -${RETRAIT}.0 - e.p.w, sg < 0.0); bas = vec2f(x0 - select(0.0, select(${RETRAIT + 9}.0, 7.0, sg < 0.0), choisie), -${HAUT / 2}.0 - m * 0.4); haut = vec2f(x0 + e.p.w + select(0.0, select(7.0, ${RETRAIT + 9}.0, sg < 0.0), choisie), ${HAUT / 2}.0 + m * 0.4); s.q = vec2f(x0, 0.0); }
  let o = mix(bas, haut, u);                               // px CSS, y vers le bas
  // Calé sur le pixel : un texte net, qui ne tremble pas.
  let coin = round(px) + o * z;
  s.clip = vec4f((coin / V.ecran.xy * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0)) * c.w, c.zw);
  s.uv = o; s.c = vec4f(e.c.rgb, a); 
  if (pastille) { s.f = vec4f(1.0, e.c.w, select(${RAYON}, ${RAYON + 1.8}, choisie), select(0.0, 1.0, choisie)); }
  else { s.f = vec4f(0.0, bas.x, haut.x, select(0.0, 1.0, choisie)); s.q = (vec2f(o.x - s.q.x, o.y + ${HAUT / 2}.0) * e.uv.w + e.uv.xy); if (!choisie) { s.q = floor(s.q + 0.01); } }
  return s;
}
fn boiteSd(p: vec2f, d: vec2f, r: f32) -> f32 { let q = abs(p) - d + r; return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r; }
@fragment fn fs(s: S) -> @location(0) vec4f {
  let z = V.ecran.z; let encre = mix(vec3f(0.10, 0.14, 0.23), vec3f(0.94, 0.97, 1.0), nuit()); let papier = mix(vec3f(1.0), vec3f(0.05, 0.08, 0.17), nuit());
  let t = textureSampleLevel(atlas, lisse, s.q / vec2f(${ATLAS_L}.0, ${ATLAS_H}.0), 0.0).rg;
  var c: vec3f; var a: f32;
  if (s.f.x < 0.5) {
    if (s.f.w > 0.5) {
      // Choisie : une plaque pleine, à la couleur de la piste.
      let l = 0.5 * (s.f.z - s.f.y); let d = boiteSd(vec2f(s.uv.x - 0.5 * (s.f.y + s.f.z), s.uv.y), vec2f(l - 1.0, 11.2), 11.2);
      a = clamp(-d * z + 0.5, 0.0, 1.0); c = mix(vec3f(1.0), s.c.rgb, clamp((-d - 1.6) * z + 0.5, 0.0, 1.0)); c = mix(c, vec3f(1.0), t.r);
    } else { a = max(t.r, t.g * 0.92); c = mix(papier, encre, t.r / max(a, 1e-3)); }
  } else {
    let r = s.f.z; let p = s.uv; var d: f32;
    if (s.f.y < 0.5) { d = length(p) - r; } else if (s.f.y < 1.5) { d = boiteSd(p, vec2f(r), 2.2); } else { let q = vec2f(abs(p.x), p.y); d = max(dot(q - vec2f(0.0, -r), normalize(vec2f(1.7, -1.1))), p.y - r * 0.8); }
    a = clamp((1.6 - d) * z + 0.5, 0.0, 1.0); c = mix(vec3f(1.0), s.c.rgb, clamp(-d * z + 0.5, 0.0, 1.0));
    // La remontée : un câble et sa cabine.
    if (s.f.y > 0.5 && s.f.y < 1.5) { let k = r / 5.5; let fil = abs(p.y + 2.4 * k + p.x * 0.32) - 0.5; let cab = boiteSd(p - vec2f(0.0, 1.2 * k), vec2f(2.3, 1.7) * k, 0.8); let bras = max(abs(p.x) - 0.4, abs(p.y + 1.0 * k) - 1.4 * k); c = mix(c, vec3f(1.0), clamp((-min(min(fil, cab), bras)) * z + 0.5, 0.0, 1.0) * clamp((-d - 0.6) * z, 0.0, 1.0)); }
    if (s.f.w > 0.5 && s.f.y < 0.5) { c = mix(c, vec3f(1.0), clamp((2.6 - length(p)) * z + 0.5, 0.0, 1.0)); }
  }
  a *= s.c.a; if (a < 0.01) { discard; } return vec4f(c * a, a);
}
`;

interface Candidat {
  sorte: 0 | 1 | 2; objet: Objet | null; texte: string; couleur: [number, number, number];
  /** Points où l'étiquette peut se poser, du départ à l'arrivée (Lambert 93), et l'ordre où les essayer : du milieu vers les bouts. */
  ancres: V3[]; ordre: number[];
  /** Hauteur de chaque point au-dessus du sol (m). */
  leve: number[];
  /** px CSS ; 0 : pas encore mesuré. */
  largeur: number;
  uv: [number, number] | null;
  /** Rang parmi les hauts : les deux premiers passent avant bien des pistes. */
  rang: number;
  note: number;
}
interface Affichee { c: Candidat; ancre: number; gauche: boolean; choisie: boolean; debut: number; sens: 1 | -1; z: number }

export class Etiquettes implements Passe {
  visible = true;
  /** Bords de l'écran tenus par l'interface (px CSS). */
  marges = { haut: 8, bas: 8 };
  /** Boutons et panneaux posés sur la carte : [x0, y0, x1, y1] en pixels CSS. */
  occupes: number[][] = [];
  /** Un point que les noms contournent : le skieur. */
  eviter: () => { x: number; y: number; z: number } | null = () => null;
  private candidats: Candidat[] = []; private tri: Candidat[] = [];
  private liste: Affichee[] = []; private suivante: Affichee[] = [];
  private tampon: GPUBuffer; private atlas: GPUTexture; private groupe: GPUBindGroup;
  private donnees = new Float32Array(CAPACITE * F);
  private toile = new OffscreenCanvas(ATLAS_L / 2, 96); private ctx = this.toile.getContext('2d', { willReadFrequently: false })!;
  private stylo: [number, number] = [0, 0]; private echelle = 0; private police = 'system-ui, sans-serif';
  private curseur = -1; private dernier = 0; private cle = ''; private vue = new Float64Array(8); private aFaire = true; private finFondu = 0;
  private rects = new Float32Array(4 * CAPACITE + 4); private nRects = 0;
  private vp: Float64Array | number[] = []; private L = 1; private H = 1; private p2: [number, number, number] = [0, 0, 0];

  private constructor(private m: Moteur, private sol: Sol, private pl: GPURenderPipeline, g1: GPUBindGroupLayout) {
    const d = m.device; this.tampon = d.createBuffer({ label: 'étiquettes', size: CAPACITE * F * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.atlas = d.createTexture({ label: 'atlas des noms', size: [ATLAS_L, ATLAS_H], format: 'rg8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    this.groupe = d.createBindGroup({ layout: g1, entries: [{ binding: 0, resource: { buffer: this.tampon } }, { binding: 1, resource: this.atlas.createView() }, { binding: 2, resource: d.createSampler({ magFilter: 'linear', minFilter: 'linear' }) }] });
    // « Geologica » si la page l'a chargée ; sinon la police du téléphone.
    void document.fonts?.load('600 13px Geologica').then((f) => { if (f.length) { this.police = 'Geologica, system-ui, sans-serif'; this.toutRetracer(); } }).catch(() => {});
  }
  static async creer(m: Moteur, sol: Sol): Promise<Etiquettes> {
    const d = m.device, module = d.createShaderModule({ label: 'étiquettes', code: CODE });
    const g1 = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } }, { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} }, { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} }] });
    return new Etiquettes(m, sol, await d.createRenderPipelineAsync({ label: 'étiquettes', layout: d.createPipelineLayout({ bindGroupLayouts: [m.disposition, g1] }), vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format: m.format, blend: MELANGE }] }, primitive: { topology: 'triangle-strip' } }), g1);
  }

  station(s: Station | null) {
    this.candidats = []; this.liste = []; this.curseur = -1; this.aFaire = true; this.vider(); if (!s) return;
    const ajouter = (sorte: 0 | 1 | 2, o: Objet, texte: string, couleur: string) => {
      // Un point tous les 200 m : une longue piste garde son nom à l'écran quand on la suit de près.
      const n = Math.max(3, Math.min(17, Math.round(o.longueur / 200))), ancres = Array.from({ length: n }, (_, i): V3 => pointA(o, (o.longueur * (i + 0.5)) / n)), leve = ancres.map((_, i) => (o.sorte === 'remontee' ? hauteurCable(o, (o.longueur * (i + 0.5)) / n) : 0));
      this.candidats.push({ sorte, objet: o, texte, couleur: rgb(couleur), ancres, ordre: ancres.map((_, i) => i).sort((a, b) => Math.abs(a - (n - 1) / 2) - Math.abs(b - (n - 1) / 2)), leve, largeur: 0, uv: null, rang: 0, note: 0 });
    };
    for (const p of s.pistes) if (p.nomme) ajouter(PISTE, p, p.nom, teinte(p.couleur));
    for (const r of s.remontees) ajouter(REMONTEE, r, r.nom, '#2b3750');
    // Les hauts : un départ de piste ou une arrivée de remontée que rien ne domine à 700 m à la ronde.
    const hauts: V3[] = []; for (const o of [...s.pistes, ...s.remontees]) for (const q of [pointA(o, 0), pointA(o, o.longueur)]) hauts.push(q);
    hauts.sort((a, b) => b[2] - a[2]); const gardes: V3[] = [];
    for (const h of hauts) { if (h[2] < s.alt[0] + (s.alt[1] - s.alt[0]) * 0.35 || gardes.length > 11) break; if (gardes.every((g) => Math.hypot(g[0] - h[0], g[1] - h[1]) > 700)) gardes.push(h); }
    gardes.forEach((h, rang) => this.candidats.push({ sorte: SOMMET, objet: null, texte: `${Math.round(h[2]).toLocaleString('fr-FR')} m`, couleur: rgb('#4a5a78'), ancres: [h], ordre: [0], leve: [14], largeur: 0, uv: null, rang, note: 0 }));
  }

  // ---------------------------------------------------------------- l'atlas
  private vider() { for (const c of this.candidats) { c.uv = null; c.largeur = 0; } this.stylo = [0, 0]; }
  private toutRetracer() { this.vider(); this.liste = []; this.curseur = -1; this.aFaire = true; this.m.redessiner(); }
  private fonte(c: Candidat) { this.ctx.font = `${c.sorte === SOMMET ? 500 : 600} ${(c.sorte === SOMMET ? 11 : 12.5) * this.echelle}px ${this.police}`; }
  private mesurer(c: Candidat) { if (!c.largeur) { this.fonte(c); c.largeur = Math.min(ATLAS_L / 2 / this.echelle - 8, Math.ceil(this.ctx.measureText(c.texte).width / this.echelle) + 5); } return c.largeur; }
  /** Trace un nom ; faux si l'atlas est plein. */
  private tracer(c: Candidat) {
    if (c.uv) return true;
    const e = this.echelle, l = Math.ceil(c.largeur * e), h = Math.ceil(HAUT * e), x = this.ctx; let [u, v] = this.stylo;
    if (u + l + 2 > ATLAS_L) { u = 0; v += h + 2; } if (v + h + 2 > ATLAS_H) return false;
    // Lettres en rouge, contour en vert, additionnés : le shader les colore, de jour comme de nuit.
    x.globalCompositeOperation = 'source-over'; x.fillStyle = '#000'; x.fillRect(0, 0, l + 2, h + 2); x.globalCompositeOperation = 'lighter';
    this.fonte(c); x.textBaseline = 'middle'; x.lineJoin = 'round'; x.lineWidth = 4.2 * e; x.strokeStyle = '#0f0'; x.strokeText(c.texte, 2.5 * e, (HAUT / 2 + 0.6) * e, l - 4 * e); x.fillStyle = '#0f0'; x.fillText(c.texte, 2.5 * e, (HAUT / 2 + 0.6) * e, l - 4 * e); x.fillStyle = '#f00'; x.fillText(c.texte, 2.5 * e, (HAUT / 2 + 0.6) * e, l - 4 * e);
    this.m.device.queue.copyExternalImageToTexture({ source: this.toile }, { texture: this.atlas, origin: [u, v] }, [l + 2, h + 2]);
    c.uv = [u, v]; this.stylo = [u + l + 2, v]; return true;
  }

  // ---------------------------------------------------------------- le placement
  private projeter(x: number, y: number, z: number) {
    const o = this.m.map.camera.pos, v = this.vp, X = x - o[0], Y = y - o[1], Z = z - o[2], w = v[3] * X + v[7] * Y + v[11] * Z + v[15], p = this.p2;
    p[2] = w; if (w > 1) { p[0] = (((v[0] * X + v[4] * Y + v[8] * Z + v[12]) / w) * 0.5 + 0.5) * this.L; p[1] = (0.5 - ((v[1] * X + v[5] * Y + v[9] * Z + v[13]) / w) * 0.5) * this.H; } return w > 1;
  }
  private choisi(c: Candidat) { const a = this.m.aspect; return !!c.objet && (c.sorte === PISTE ? a.piste : a.remontee) === c.objet.i; }
  /** Note de chacun : la choisie, puis ce qui est long à l'écran ; un nom déjà là est favorisé. */
  private noter() {
    const a = this.m.aspect; this.tri.length = 0; this.vp = this.m.map.camera.viewProj();
    for (const c of this.candidats) {
      const choisi = this.choisi(c); if (!choisi && c.sorte === PISTE && !affichee(c.objet as never, a)) continue;
      let l = 0, vus = 0, px = 0, py = 0, pv = false, pw = 0;
      for (let i = 0; i < c.ancres.length; i++) {
        const b = c.ancres[i], ok = this.projeter(b[0], b[1], b[2] + c.leve[i]), [x, y, w] = this.p2, v = ok && x > -40 && x < this.L + 40 && y > -40 && y < this.H + 40; if (v) vus++;
        if (i && ok && pw > 1 && (v || pv)) l += Math.min(300, Math.hypot(x - px, y - py)); px = x; py = y; pw = ok ? w : 0; pv = v;
      }
      if (!vus && !choisi) continue;
      // Un nom plus long que son tracé encombre plus qu'il n'aide.
      if (c.sorte === SOMMET) { if (this.p2[2] > 16000) continue; l = c.rang < 2 ? 260 : 110; } else if (!choisi && l < 34 + 0.34 * 6.8 * c.texte.length) continue;
      const deja = this.liste.some((k) => k.c === c && k.sens > 0);
      c.note = choisi ? 1e9 : l * (c.sorte === PISTE ? ((c.objet as { usage: number }).usage === 0 ? 1 : 0.55) : c.sorte === REMONTEE ? ((c.objet as { type: number }).type >= 5 ? 0.45 : 0.8) : 1) * (deja ? 1.45 : 1);
      this.tri.push(c);
    }
    this.tri.sort((p, q) => q.note - p.note); this.nRects = 0; this.suivante = []; this.curseur = 0;
    const e = this.eviter(); if (e && this.projeter(e.x, e.y, e.z)) { const [x, y] = this.p2; this.rects.set([x - 26, y - 54, x + 26, y + 22], 0); this.nRects = 1; }
  }
  private libre(x0: number, y0: number, x1: number, y1: number) { const r = this.rects; for (let i = 0; i < this.nRects; i++) if (x0 < r[4 * i + 2] && x1 > r[4 * i] && y0 < r[4 * i + 3] && y1 > r[4 * i + 1]) return false; for (const o of this.occupes) if (x0 < o[2] && x1 > o[0] && y0 < o[3] && y1 > o[1]) return false; return true; }
  /** Cherche une place à un nom : la sienne d'abord. */
  private poser(c: Candidat) {
    const la = this.liste.find((k) => k.c === c && k.sens > 0), l = this.mesurer(c), choisie = this.choisi(c), o = this.m.map.camera.pos;
    if (!choisie && this.suivante.some((k) => k.c.texte === c.texte && k.c.sorte === c.sorte)) return;
    for (let e = la ? -1 : 0; e < c.ancres.length; e++) {
      const i = e < 0 ? la!.ancre : c.ordre[e], a = c.ancres[i]; if (!this.projeter(a[0], a[1], a[2] + c.leve[i]) || this.p2[0] < -30 || this.p2[0] > this.L + 30 || this.p2[1] < -60 || this.p2[1] > this.H + 60) continue;
      const z = this.sol.z(a[0], a[1], a[2]) + c.leve[i] + (c.sorte === PISTE ? 1 : 0); if (!this.projeter(a[0], a[1], z)) continue;
      const [x, y, w] = this.p2; if (x < 9 || x > this.L - 9 || y < this.marges.haut + 11 || y > this.H - this.marges.bas - 11) continue;
      let cache = -1;
      for (let q = 0; q < 2; q++) {
        const gauche = (q === 1) !== (e < 0 && la!.gauche), x0 = gauche ? x - RETRAIT - l : x - 9, x1 = gauche ? x + 9 : x + RETRAIT + l; if (x0 < 3 || x1 > this.L - 3 || !this.libre(x0 - 3, y - 12, x1 + 3, y + 12)) continue;
        if (cache < 0) cache = masque(this.m.map, o, a[0], a[1], z, 4 + 0.004 * w) ? 1 : 0; if (cache) break;
        this.rects.set([x0 - 3, y - 12, x1 + 3, y + 12], 4 * this.nRects++);
        this.suivante.push({ c, ancre: i, gauche, choisie, debut: 0, sens: 1, z }); return;
      }
    }
  }
  /** Les noms retenus entrent en fondu, les autres sortent ; ceux qui restent ne bougent pas. */
  private valider(temps: number) {
    const avant = this.liste, apres: Affichee[] = [];
    for (const n of this.suivante) {
      const k = avant.find((v) => v.sens > 0 && v.c === n.c && v.ancre === n.ancre && v.gauche === n.gauche); if (k) { k.z = n.z; k.choisie = n.choisie; apres.push(k); continue; }
      n.debut = temps; apres.push(n);
    }
    for (const v of avant) { if (apres.includes(v)) continue; if (v.sens > 0) { v.sens = -1; v.debut = temps; } if (Math.abs(temps - v.debut) < FONDU / 1000 && apres.length < CAPACITE) apres.push(v); }
    this.liste = apres; const s = this.m.station!, f = this.donnees;
    // La choisie par-dessus tout.
    apres.sort((a, b) => Number(a.choisie) - Number(b.choisie)).forEach((k, i) => {
      const a = k.c.ancres[k.ancre], c = k.choisie && k.c.sorte === REMONTEE ? VIOLET_RGB : k.c.couleur;
      f.set([a[0] - s.x0, a[1] - s.y0, k.z, k.c.largeur, k.c.uv![0], k.c.uv![1], HAUT * this.echelle, this.echelle, c[0], c[1], c[2], k.c.sorte, k.debut, k.sens, k.gauche ? 1 : 0, k.choisie ? 1 : 0], i * F);
    });
    if (apres.length) this.m.device.queue.writeBuffer(this.tampon, 0, f, 0, apres.length * F);
    this.finFondu = performance.now() + FONDU + 40;
  }

  get anime() { return this.curseur >= 0 || this.aFaire || performance.now() < this.finFondu; }
  preparer(c: Cadre) {
    if (!this.candidats.length || !this.m.station) return;
    const t = performance.now(), cam = this.m.map.camera, a = this.m.aspect, v = this.vue, ech = Math.min(3, Math.max(1, c.dpr));
    if (Math.abs(ech - this.echelle) > 0.01) { this.echelle = ech; this.toutRetracer(); }
    if (this.curseur < 0) {
      const cle = `${a.couleurs},${a.usages},${a.piste},${a.remontee}`;
      if (cle !== this.cle) { this.cle = cle; this.aFaire = true; }
      const e = this.eviter(); if (e && Math.hypot(e.x - v[6], e.y - v[7]) > 0.05 * Math.hypot(e.x - cam.pos[0], e.y - cam.pos[1], e.z - cam.pos[2])) { v[6] = e.x; v[7] = e.y; this.aFaire = true; }
      const o = cam.pos; if (Math.abs(o[0] - v[0]) + Math.abs(o[1] - v[1]) + Math.abs(o[2] - v[2]) > 0.5 || Math.abs(cam.heading - v[3]) + Math.abs(cam.pitch - v[4]) > 0.002 || this.m.map.canvas.clientWidth !== v[5]) this.aFaire = true;
      if (!this.aFaire || t - this.dernier < INTERVALLE) return;
      v[0] = o[0]; v[1] = o[1]; v[2] = o[2]; v[3] = cam.heading; v[4] = cam.pitch; v[5] = this.L = this.m.map.canvas.clientWidth; this.H = this.m.map.canvas.clientHeight;
      this.dernier = t; this.aFaire = false; this.noter(); return;
    }
    // La caméra a pu avancer depuis : on place avec elle.
    this.vp = cam.viewProj(); const max = MAX[this.m.niveau];
    while (this.curseur < this.tri.length && this.curseur < 110 && this.suivante.length < max) { this.poser(this.tri[this.curseur++]); if (performance.now() - t > TRANCHE) return; }
    // Les noms jamais écrits, un ou deux par image.
    for (const n of this.suivante) if (!n.c.uv) { if (performance.now() - t > TRANCHE / 2) return; if (!this.tracer(n.c)) { this.toutRetracer(); return; } }
    this.curseur = -1; this.valider(c.temps);
  }
  dessiner(_: Cadre, p: GPURenderPassEncoder) { if (this.liste.length) { p.setPipeline(this.pl); p.setBindGroup(1, this.groupe); p.draw(4, 2 * this.liste.length); } }
  detruire() { this.candidats = []; this.liste = []; this.tampon.destroy(); this.atlas.destroy(); }
}
const VIOLET_RGB = rgb(VIOLET);
