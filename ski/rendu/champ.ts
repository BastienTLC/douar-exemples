// Le champ des pistes : pour chaque texel du sol, à combien de mètres est le bord de la piste la plus proche. L'image
// n'a plus qu'à le lire (deux lectures filtrées) pour tracer un bord net à toute distance, quel que soit le nombre de
// pistes. Il est peint par la carte graphique, chaque morceau de piste comme un large ruban où gagne le plus proche.
//
// Trois étages emboîtés, chacun quatre fois plus large : 0 autour du point visé, 1 le secteur, 2 toute la station. Les
// deux premiers suivent la vue par à-coups ; les trois ne sont refaits que si les filtres ou le choix changent.
//
//   mesure  rgba16float  distance au bord (m, négative dedans), sorte de trace, abscisse (cos, sin) ; la longueur du couple
//                        vaut 1 + distance à l'axe / 32, et 0 sur une surface, qui n'a pas d'axe ;
//   teinte  rgba8unorm   couleur, état (0 estompée, 0,5 ordinaire, 1 choisie).
// La sorte : la demi-largeur du trait (voir LARGEURS), ou 40 pour une piste dessinée en surface. Éclairée la nuit : 60 de plus
// pour un trait, 60 tout court pour une surface, si bien qu'entre les deux on reste au-dessus de 50.
//
// Deux passes : la première garde, par couleur, la plus petite distance au bord ; la seconde y puise. Les pistes de même
// couleur qui se touchent ou se recouvrent n'ont donc qu'UN bord, le contour de leur union.

import type { Aire, Piste, Station, Usage } from '../types';

export const ETAGES = 3;
const PAS = [1.5, 6];
/** Demi-largeurs (m) par usage. Le shader reconnaît la sorte à cette valeur : ne pas en changer l'ordre. */
export const LARGEURS: Record<Usage, number> = { 2: 1, 3: 1.5, 4: 2.5, 1: 3.5, 5: 5, 6: 14, 7: 14, 0: 13 };
const ITINERAIRE = 8, LARGES = [15, 14, 12.5, 11];
/** Couleurs d'écran, 0 à 255 : les pistes par difficulté (rang = code, la dernière : inconnue), puis les usages. */
export const TEINTES = { alpin: [[22, 160, 74], [24, 104, 232], [226, 30, 48], [22, 24, 32], [240, 138, 0], [108, 122, 146]], usage: { 1: [138, 60, 214], 2: [196, 74, 16], 3: [10, 152, 168], 4: [226, 84, 158], 5: [108, 122, 146], 6: [240, 138, 0], 7: [22, 160, 74] } as Record<number, number[]> };

const COMMUN = /* wgsl */ `
struct Etage { origine: vec2f, pas: f32, cote: f32, periode: f32, marge: f32 };
@group(0) @binding(0) var<uniform> E: Etage;
struct S { @builtin(position) pos: vec4f, @location(0) p: vec2f, @location(1) @interpolate(flat) ab: vec4f, @location(2) @interpolate(flat) c: vec4f, @location(3) @interpolate(flat) t: vec4f };
struct U { @location(0) couleurs: vec4f, @location(1) choisie: f32 };
/** Le groupe d'une trace : sa couleur (0 à 3), 4 pour la piste choisie, -1 quand elle garde son bord à elle. */
fn unir(e: f32, g: f32) -> U { var u = U(vec4f(999.0), 999.0); if (g > 3.5) { u.choisie = e; } else if (g > -0.5) { u.couleurs[u32(g)] = e; } return u; }
struct F { @location(0) mesure: vec4f, @location(1) teinte: vec4f, @builtin(frag_depth) z: f32 };
fn ecran(p: vec2f) -> vec4f { let q = (p - E.origine) / (E.pas * E.cote) * 2.0 - 1.0; return vec4f(q.x, -q.y, 0.0, 1.0); }
/** Le plus proche gagne ; la piste choisie passe devant celles qu'elle croise. */
fn rang(e: f32, etat: f32) -> f32 { return clamp((e + 60.0) / 400.0 * select(1.0, 0.01, etat > 0.9 && e < max(5.0, 2.2 * E.pas)), 0.0, 1.0); }
@group(1) @binding(0) var parCouleur: texture_2d<f32>;
@group(1) @binding(1) var parChoix: texture_2d<f32>;
/** Distance au bord de l'union ; y : 1 là où passe l'axe d'une piste du groupe (écrit 100 m plus bas à la première passe). */
fn union1(e: f32, g: f32, pos: vec4f) -> vec2f {
  if (g < -0.5) { return vec2f(e, 0.0); }
  var u = textureLoad(parChoix, vec2i(pos.xy), 0).x; if (g < 3.5) { u = textureLoad(parCouleur, vec2i(pos.xy), 0)[u32(g)]; }
  let coeur = f32(u < -70.0); return vec2f(min(e, u + 100.0 * coeur), coeur);
}
/** Une autre couleur couvre-t-elle déjà ce point ? Le trait y laisse alors la place à la surface. */
fn couvert(g: f32, pos: vec4f) -> f32 {
  if (g < -0.5 || g > 3.5) { return 0.0; } var u = textureLoad(parCouleur, vec2i(pos.xy), 0); u += 100.0 * vec4f(u < vec4f(-70.0)); u[u32(g)] = 0.0;
  return f32(any(u < vec4f(-6.0)));
}
fn coin(i: u32) -> vec2f { return vec2f(select(-1.0, 1.0, (i & 1u) == 1u), select(-1.0, 1.0, i > 1u)); }
`;
const LIGNES = /* wgsl */ `${COMMUN}
@vertex fn vs(@builtin(vertex_index) i: u32, @location(0) ab: vec4f, @location(1) c: vec4f, @location(2) t: vec4f) -> S {
  var o: S; let d = ab.zw - ab.xy; let u = d / max(length(d), 1e-3); let r = c.y + E.marge; let k = coin(i);
  o.p = select(ab.xy, ab.zw, k.x > 0.0) + u * k.x * r + vec2f(-u.y, u.x) * k.y * r;
  o.pos = ecran(o.p); o.ab = ab; o.c = c; o.t = t; return o;
}
/** Distance à l'axe, abscisse du point le plus proche. */
fn axe(v: S) -> vec2f { let d = v.ab.zw - v.ab.xy; let l2 = max(dot(d, d), 1e-6); let k = clamp(dot(v.p - v.ab.xy, d) / l2, 0.0, 1.0); return vec2f(length(v.p - v.ab.xy - d * k), v.c.x + k * sqrt(l2)); }
@fragment fn fsUnion(v: S) -> U { let a = axe(v).x; return unir(a - v.c.y - 100.0 * f32(a < 4.0), v.c.w); }
@fragment fn fs(v: S) -> F {
  let a = axe(v); let e = a.x - v.c.y; if (e > E.marge) { discard; }
  let s = a.y / E.periode * 6.2831853;
  return F(vec4f(union1(e, v.c.w, v.pos).x, v.c.y + v.c.z, vec2f(cos(s), sin(s)) * (1.0 + a.x / 32.0)), v.t, rang(e + 6.0 * couvert(v.c.w, v.pos), v.t.w));
}`;
const AIRES = /* wgsl */ `${COMMUN}
@group(0) @binding(1) var<storage, read> cotes: array<vec4f>;
@vertex fn vs(@builtin(vertex_index) i: u32, @location(0) ab: vec4f, @location(1) c: vec4f, @location(2) t: vec4f) -> S {
  var o: S; let k = coin(i); o.p = select(ab.xy - E.marge, ab.zw + E.marge, k > vec2f(0.0)); o.pos = ecran(o.p); o.ab = ab; o.c = c; o.t = t; return o;
}
/** Distance au contour. Elle déborde de 2,5 m : deux surfaces voisines, bord à bord, se rejoignent sans trait. */
fn contour(v: S) -> f32 {
  var d = 1e12; var dedans = false; let p = v.p;
  for (var i = u32(v.c.x); i < u32(v.c.y); i++) {
    let a = cotes[i].xy; let b = cotes[i].zw; let u = b - a; let q = p - a;
    let r = q - u * clamp(dot(q, u) / max(dot(u, u), 1e-6), 0.0, 1.0); d = min(d, dot(r, r));
    if ((a.y > p.y) != (b.y > p.y) && p.x < a.x + (p.y - a.y) * u.x / u.y) { dedans = !dedans; }
  }
  return select(1.0, -1.0, dedans) * sqrt(d) - 2.5;
}
@fragment fn fsUnion(v: S) -> U { return unir(max(contour(v), -60.0), v.c.w); }
@fragment fn fs(v: S) -> F {
  let e = contour(v); if (e > E.marge) { discard; }
  // Une surface cache les traits qui la traversent, sauf l'axe d'une piste à elle, de près, pour ses chevrons ; près de son
  // bord, la plus profonde des deux gagne.
  let u = union1(e, v.c.w, v.pos); let fond = select(-16.0, -11.0, u.y > 0.5 && (E.pas < 2.0 || v.c.w > 3.5));
  return F(vec4f(u.x, 40.0 + 20.0 * v.c.z, 0.0, 0.0), v.t, rang(select(e, fond, e < -6.0), v.t.w));
}`;
// Le bois : la forêt relevée, dont on retire les pistes et les layons des remontées. Il ne dépend pas des filtres.
const BOIS = /* wgsl */ `
struct Etage { origine: vec2f, pas: f32, cote: f32, foret: vec4f };
@group(0) @binding(0) var<uniform> E: Etage;
@group(0) @binding(1) var foret: texture_2d<f32>;
@group(0) @binding(2) var lin: sampler;
struct S { @builtin(position) pos: vec4f, @location(0) p: vec2f, @location(1) @interpolate(flat) ab: vec4f, @location(2) @interpolate(flat) w: f32 };
@vertex fn vsFond(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0); }
@fragment fn fsFond(@builtin(position) f: vec4f) -> @location(0) vec4f {
  let p = f.xy * E.pas; let uv = vec2f(p.x, E.foret.y - p.y) / E.foret.xy; let o = 5.0 / E.foret.xy;
  // La grille de 10 m, arrondie : une lisière, pas un escalier.
  let v = 0.25 * (textureSampleLevel(foret, lin, uv + o, 0.0).x + textureSampleLevel(foret, lin, uv - o, 0.0).x + textureSampleLevel(foret, lin, uv + vec2f(o.x, -o.y), 0.0).x + textureSampleLevel(foret, lin, uv + vec2f(-o.x, o.y), 0.0).x);
  return vec4f(smoothstep(0.25, 0.7, v));
}
@vertex fn vs(@builtin(vertex_index) i: u32, @location(0) ab: vec4f, @location(1) c: vec4f) -> S {
  var o: S; let d = ab.zw - ab.xy; let u = d / max(length(d), 1e-3); let r = c.y + 14.0; let kx = select(-1.0, 1.0, (i & 1u) == 1u); let ky = select(-1.0, 1.0, i > 1u);
  o.p = select(ab.xy, ab.zw, kx > 0.0) + (u * kx + vec2f(-u.y, u.x) * ky) * r;
  let q = o.p / (E.pas * E.cote) * 2.0 - 1.0; o.pos = vec4f(q.x, -q.y, 0.0, 1.0); o.ab = ab; o.w = c.y; return o;
}
@fragment fn fs(v: S) -> @location(0) vec4f {
  let d = v.ab.zw - v.ab.xy; let k = clamp(dot(v.p - v.ab.xy, d) / max(dot(d, d), 1e-6), 0.0, 1.0);
  return vec4f(smoothstep(2.0, 10.0, length(v.p - v.ab.xy - d * k) - v.w));
}`;

/** La piste dont une surface est la forme : celle qui y descend presque seule, parmi celles de sa couleur. */
function proprietaire(a: Aire, pistes: Piste[]): Piste | null {
  const dedans = (x: number, y: number) => { let d = false; for (const A of a.anneaux) for (let i = 0, j = A.length - 2; i < A.length; j = i, i += 2) if (A[i + 1] > y !== A[j + 1] > y && x < A[i] + ((y - A[i + 1]) * (A[j] - A[i])) / (A[j + 1] - A[i + 1])) d = !d; return d; };
  let total = 0, mieux = 0, elue: Piste | null = null;
  for (const p of pistes) {
    if (p.usage !== a.usage || p.couleur !== a.couleur) continue; const L = p.ligne; let l = 0;
    for (let i = 3; i < L.length; i += 3) if (dedans((L[i] + L[i - 3]) / 2, (L[i + 1] + L[i - 2]) / 2)) l += Math.hypot(L[i] - L[i - 3], L[i + 1] - L[i - 2]);
    total += l; if (l > mieux) { mieux = l; elue = p; }
  }
  return mieux > 40 && mieux > total * 0.6 ? elue : null;
}
/** Coins arrondis (Chaikin, seulement où la ligne tourne) ; x, y locaux et abscisse à la suite. */
function lisser(L: Float64Array, x0: number, y0: number): number[] {
  let p: number[] = []; for (let i = 0; i < L.length; i += 3) p.push(L[i] - x0, L[i + 1] - y0);
  for (let tour = 0; tour < 3 && p.length > 4; tour++) {
    const q = [p[0], p[1]];
    for (let i = 2; i < p.length - 2; i += 2) {
      const ax = p[i] - p[i - 2], ay = p[i + 1] - p[i - 1], bx = p[i + 2] - p[i], by = p[i + 3] - p[i + 1], la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
      if (la < 4 || lb < 4 || ax * bx + ay * by > 0.994 * la * lb) q.push(p[i], p[i + 1]);
      else { const ka = Math.min(0.25, 40 / la), kb = Math.min(0.25, 40 / lb); q.push(p[i] - ax * ka, p[i + 1] - ay * ka, p[i] + bx * kb, p[i + 1] + by * kb); }
    }
    q.push(p[p.length - 2], p[p.length - 1]); p = q;
  }
  const o = [p[0], p[1], 0]; for (let i = 2, s = 0; i < p.length; i += 2) { const d = Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]); if (d < 0.05) continue; s += d; o.push(p[i], p[i + 1], s); }
  return o;
}
/** Un morceau : ax, ay, bx, by | abscisse, demi-largeur, 60 si éclairé, groupe | couleur et état sur 4 octets. */
const MOT = 9;

export class Champ {
  readonly mesure: GPUTexture; readonly teinte: GPUTexture; readonly bois: GPUTexture;
  /** Par étage : origine locale (m), pas, 1 si peint. Lu par le shader. */
  readonly etages = new Float32Array(4 * ETAGES);
  /** Côté du bois (m) et texels par mètre. */
  readonly coteBois: number;
  private vues: { m: GPUTextureView; t: GPUTextureView }[]; private z: GPUTexture;
  private uniformes: GPUBuffer[]; private groupes: GPUBindGroup[];
  private lignes: GPUBuffer; private aires: GPUBuffer; private cotes: GPUBuffer; private nLignes = 0; private nAires = 0;
  private traces: { p: number[]; couleur: number[]; w: number; bit: [number, number]; lampes: number; i: number; groupe: number }[];
  private surfaces: { boite: number[]; de: number; a: number; couleur: number[]; bit: [number, number]; piste: Piste | null; groupe: number }[] = [];
  private tuyaux: { lignes: GPURenderPipeline; aires: GPURenderPipeline }; private unions: { lignes: GPURenderPipeline; aires: GPURenderPipeline }; private parCouleur: GPUTexture; private parChoix: GPUTexture; private lues: GPUBindGroup; private cle = ''; private u = new Float32Array(8);

  constructor(private device: GPUDevice, private s: Station, readonly n: number) {
    const d = device, T = GPUTextureUsage, { x0, y0 } = s, cote = Math.max(s.largeur, s.hauteur), teinte = (u: Usage, c: number) => (u === 0 ? TEINTES.alpin[c < 0 ? 5 : c] : TEINTES.usage[u]), groupe = (u: Usage, c: number) => (u === 0 && c < 4 ? c : -1);
    this.traces = s.pistes.map((p) => ({ p: lisser(p.ligne, x0, y0), couleur: teinte(p.usage, p.couleur), w: p.usage === 0 ? (p.couleur === 4 ? ITINERAIRE : p.couleur < 0 ? 12 : LARGES[p.couleur]) : LARGEURS[p.usage], bit: [p.usage === 0 ? 1 << (p.couleur < 0 ? 5 : p.couleur) : 0, 1 << p.usage], lampes: p.eclairee ? 60 : 0, i: p.i, groupe: groupe(p.usage, p.couleur) }));
    const c: number[] = [];
    for (const a of s.aires) {
      const de = c.length / 4, b = [Infinity, Infinity, -Infinity, -Infinity];
      for (const A of a.anneaux) for (let i = 0, j = A.length - 2; i < A.length; j = i, i += 2) { const x = A[i] - x0, y = A[i + 1] - y0; c.push(A[j] - x0, A[j + 1] - y0, x, y); b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
      this.surfaces.push({ boite: b, de, a: c.length / 4, couleur: teinte(a.usage, a.couleur), bit: [a.usage === 0 ? 1 << (a.couleur < 0 ? 5 : a.couleur) : 0, 1 << a.usage], piste: proprietaire(a, s.pistes), groupe: groupe(a.usage, a.couleur) });
    }
    const tex = (format: GPUTextureFormat) => d.createTexture({ label: `champ ${format}`, size: [n, n, ETAGES], format, usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING });
    this.mesure = tex('rgba16float'); this.teinte = tex('rgba8unorm'); this.z = d.createTexture({ size: [n, n], format: 'depth16unorm', usage: T.RENDER_ATTACHMENT });
    this.vues = Array.from({ length: ETAGES }, (_, k) => { const v = { dimension: '2d', baseArrayLayer: k, arrayLayerCount: 1 } as const; return { m: this.mesure.createView(v), t: this.teinte.createView(v) }; });
    const nb = this.traces.reduce((v, t) => v + t.p.length / 3, 1), B = GPUBufferUsage, tampon = (size: number, usage: number) => d.createBuffer({ size: Math.max(64, size), usage: usage | B.COPY_DST });
    this.lignes = tampon(nb * MOT * 4, B.VERTEX); this.aires = tampon(this.surfaces.length * MOT * 4, B.VERTEX); this.cotes = tampon(c.length * 4, B.STORAGE);
    if (c.length) d.queue.writeBuffer(this.cotes, 0, new Float32Array(c));
    const F = GPUShaderStage.FRAGMENT, dispo = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: F | GPUShaderStage.VERTEX, buffer: {} }, { binding: 1, visibility: F, buffer: { type: 'read-only-storage' } }] });
    const lecture = d.createBindGroupLayout({ entries: [0, 1].map((binding) => ({ binding, visibility: F, texture: { sampleType: 'unfilterable-float' as const } })) });
    const tampons: GPUVertexBufferLayout[] = [{ arrayStride: MOT * 4, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }, { shaderLocation: 1, offset: 16, format: 'float32x4' }, { shaderLocation: 2, offset: 32, format: 'unorm8x4' }] }];
    const mini: GPUBlendComponent = { operation: 'min', srcFactor: 'one', dstFactor: 'one' }, blend = { color: mini, alpha: mini }, primitive: GPUPrimitiveState = { topology: 'triangle-strip' };
    const passe1 = d.createPipelineLayout({ bindGroupLayouts: [dispo] }), passe2 = d.createPipelineLayout({ bindGroupLayouts: [dispo, lecture] }), modules = { lignes: d.createShaderModule({ code: LIGNES }), aires: d.createShaderModule({ code: AIRES }) };
    const unir = (module: GPUShaderModule) => d.createRenderPipeline({ layout: passe1, vertex: { module, buffers: tampons }, fragment: { module, entryPoint: 'fsUnion', targets: [{ format: 'rgba16float', blend }, { format: 'r16float', blend }] }, primitive });
    const faire = (module: GPUShaderModule) => d.createRenderPipeline({ layout: passe2, vertex: { module, buffers: tampons }, fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba16float' }, { format: 'rgba8unorm' }] }, primitive, depthStencil: { format: 'depth16unorm', depthWriteEnabled: true, depthCompare: 'less' } });
    this.unions = { lignes: unir(modules.lignes), aires: unir(modules.aires) }; this.tuyaux = { lignes: faire(modules.lignes), aires: faire(modules.aires) };
    const brouillon = (format: GPUTextureFormat) => d.createTexture({ label: 'union', size: [n, n], format, usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING }); this.parCouleur = brouillon('rgba16float'); this.parChoix = brouillon('r16float');
    this.lues = d.createBindGroup({ layout: lecture, entries: [this.parCouleur, this.parChoix].map((t, binding) => ({ binding, resource: t.createView() })) });
    this.uniformes = this.vues.map(() => tampon(32, B.UNIFORM));
    this.groupes = this.uniformes.map((buffer) => d.createBindGroup({ layout: dispo, entries: [{ binding: 0, resource: { buffer } }, { binding: 1, resource: { buffer: this.cotes } }] }));
    this.etages.set([-20, -20, (cote + 40) / n, 1], 8);

    // Le bois, une fois pour toutes.
    const nBois = Math.min(2048, Math.ceil(cote / 4)); this.coteBois = cote;
    this.bois = d.createTexture({ label: 'bois', size: [nBois, nBois], format: 'r8unorm', usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING });
    const img = d.createTexture({ size: [s.foret.l, s.foret.h], format: 'rgba8unorm', usage: T.TEXTURE_BINDING | T.COPY_DST | T.RENDER_ATTACHMENT }); d.queue.copyExternalImageToTexture({ source: s.foret.image }, { texture: img }, [s.foret.l, s.foret.h]);
    const ub = tampon(32, B.UNIFORM); d.queue.writeBuffer(ub, 0, new Float32Array([0, 0, cote / nBois, nBois, s.foret.l * s.foret.pas, s.foret.h * s.foret.pas, 0, 0]));
    const layons: number[] = []; for (const t of this.traces) if (t.w > 3) for (let i = 3; i < t.p.length; i += 3) layons.push(t.p[i - 3], t.p[i - 2], t.p[i], t.p[i + 1], 0, t.w, 0, 0, 0);
    for (const r of s.remontees) for (let i = 3; i < r.ligne.length; i += 3) layons.push(r.ligne[i - 3] - x0, r.ligne[i - 2] - y0, r.ligne[i] - x0, r.ligne[i + 1] - y0, 0, 5, 0, 0, 0);
    for (let i = 0; i < c.length; i += 4) layons.push(c[i], c[i + 1], c[i + 2], c[i + 3], 0, 3, 0, 0, 0);
    const vl = tampon(layons.length * 4, B.VERTEX); if (layons.length) d.queue.writeBuffer(vl, 0, new Float32Array(layons));
    const module = d.createShaderModule({ code: BOIS }), cible: GPUColorTargetState = { format: 'r8unorm' };
    const db = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: F | GPUShaderStage.VERTEX, buffer: {} }, { binding: 1, visibility: F, texture: {} }, { binding: 2, visibility: F, sampler: {} }] }), lb = d.createPipelineLayout({ bindGroupLayouts: [db] });
    const fond = d.createRenderPipeline({ layout: lb, vertex: { module, entryPoint: 'vsFond' }, fragment: { module, entryPoint: 'fsFond', targets: [cible] } });
    const coupe = d.createRenderPipeline({ layout: lb, vertex: { module, entryPoint: 'vs', buffers: tampons }, fragment: { module, entryPoint: 'fs', targets: [{ ...cible, blend }] }, primitive });
    const enc = d.createCommandEncoder(), rp = enc.beginRenderPass({ colorAttachments: [{ view: this.bois.createView(), loadOp: 'clear', storeOp: 'store' }] });
    rp.setBindGroup(0, d.createBindGroup({ layout: db, entries: [{ binding: 0, resource: { buffer: ub } }, { binding: 1, resource: img.createView() }, { binding: 2, resource: d.createSampler({ magFilter: 'linear', minFilter: 'linear' }) }] }));
    rp.setPipeline(fond); rp.draw(3); if (layons.length) { rp.setPipeline(coupe); rp.setVertexBuffer(0, vl); rp.draw(4, layons.length / MOT); }
    rp.end(); d.queue.submit([enc.finish()]); for (const b of [ub, vl]) b.destroy(); img.destroy();
  }

  /**
   * Met le champ à jour : (x, y) point visé (local), `haut` hauteur de la caméra sur lui. Ne fait rien le plus souvent ;
   * rend vrai si un étage a été repeint.
   */
  suivre(enc: GPUCommandEncoder, x: number, y: number, haut: number, couleurs: number, usages: number, choisie: number): boolean {
    const cle = `${couleurs} ${usages} ${choisie}`; let tout = false, refait = false;
    if (cle !== this.cle) { this.cle = cle; this.remplir(couleurs, usages, choisie); tout = true; }
    for (let k = 0; k < ETAGES; k++) {
      const e = this.etages, o = 4 * k; let refaire = tout && e[o + 3] > 0;
      if (k < 2) {
        // De haut, l'étage fin ne se verrait pas : il se met de côté.
        const pas = PAS[k], cote = pas * this.n, utile = haut < cote * 1.6 && cote < Math.max(this.s.largeur, this.s.hauteur) * 1.5;
        if (!utile) { e[o + 3] = 0; continue; }
        const cx = x - cote / 2, cy = y - cote / 2;
        if (!e[o + 3] || Math.max(Math.abs(cx - e[o]), Math.abs(cy - e[o + 1])) > cote * 0.14) { const g = pas * 16; e[o] = Math.round(cx / g) * g; e[o + 1] = Math.round(cy / g) * g; e[o + 2] = pas; e[o + 3] = 1; refaire = true; }
      }
      if (refaire) { this.peindre(enc, k); refait = true; }
    }
    return refait;
  }
  /** Les morceaux affichés, avec leur état. */
  private remplir(couleurs: number, usages: number, choisie: number) {
    const montre = (b: [number, number]) => (b[1] & usages) !== 0 && (b[0] === 0 || (b[0] & couleurs) !== 0), nb = this.lignes.size / 4;
    const f = new Float32Array(nb), o = new Uint8Array(f.buffer), g = new Float32Array(Math.max(1, this.surfaces.length) * MOT), h = new Uint8Array(g.buffer); let n = 0, m = 0;
    for (const t of this.traces) {
      if (!montre(t.bit) && t.i !== choisie) continue; const etat = choisie < 0 ? 128 : t.i === choisie ? 255 : 0;
      for (let i = 3; i < t.p.length; i += 3, n++) { const k = n * MOT; f[k] = t.p[i - 3]; f[k + 1] = t.p[i - 2]; f[k + 2] = t.p[i]; f[k + 3] = t.p[i + 1]; f[k + 4] = t.p[i - 1]; f[k + 5] = t.w; f[k + 6] = t.lampes; f[k + 7] = etat === 255 ? 4 : t.groupe; o.set(t.couleur, 4 * k + 32); o[4 * k + 35] = etat; }
    }
    for (const a of this.surfaces) { if (!montre(a.bit)) continue; const k = m++ * MOT; g.set(a.boite, k); g[k + 4] = a.de; g[k + 5] = a.a; h.set(a.couleur, 4 * k + 32); const etat = choisie < 0 ? 128 : a.piste?.i === choisie ? 255 : 0; h[4 * k + 35] = etat; g[k + 7] = etat === 255 ? 4 : a.groupe; g[k + 6] = a.piste?.eclairee ? 1 : 0; }
    if (n) this.device.queue.writeBuffer(this.lignes, 0, f, 0, n * MOT); if (m) this.device.queue.writeBuffer(this.aires, 0, g, 0, m * MOT); this.nLignes = n; this.nAires = m;
  }
  /** Période de l'abscisse à l'étage k (m) : 32 texels. */
  periode(k: number) { return this.etages[4 * k + 2] * 32; }
  private peindre(enc: GPUCommandEncoder, k: number) {
    const e = this.etages, u = this.u, v = this.vues[k]; u[0] = e[4 * k]; u[1] = e[4 * k + 1]; u[2] = e[4 * k + 2]; u[3] = this.n; u[4] = this.periode(k); u[5] = [18, 40, 90][k];
    this.device.queue.writeBuffer(this.uniformes[k], 0, u);
    const loin = [999, 999, 999, 999], q = enc.beginRenderPass({ label: 'union', colorAttachments: [this.parCouleur, this.parChoix].map((t) => ({ view: t.createView(), loadOp: 'clear', storeOp: 'store', clearValue: loin })) });
    q.setBindGroup(0, this.groupes[k]); this.tracer(q, this.unions); q.end();
    const p = enc.beginRenderPass({ label: 'champ', colorAttachments: [{ view: v.m, loadOp: 'clear', storeOp: 'store', clearValue: [u[5], 40, 0, 0] }, { view: v.t, loadOp: 'clear', storeOp: 'store', clearValue: [0.5, 0.5, 0.5, 0.5] }], depthStencilAttachment: { view: this.z.createView(), depthLoadOp: 'clear', depthStoreOp: 'discard', depthClearValue: 1 } });
    p.setBindGroup(0, this.groupes[k]); p.setBindGroup(1, this.lues); this.tracer(p, this.tuyaux); p.end();
  }
  private tracer(p: GPURenderPassEncoder, t: { lignes: GPURenderPipeline; aires: GPURenderPipeline }) {
    if (this.nAires) { p.setPipeline(t.aires); p.setVertexBuffer(0, this.aires); p.draw(4, this.nAires); }
    if (this.nLignes) { p.setPipeline(t.lignes); p.setVertexBuffer(0, this.lignes); p.draw(4, this.nLignes); }
  }
  detruire() { for (const t of [this.mesure, this.teinte, this.bois, this.z, this.parCouleur, this.parChoix]) t.destroy(); for (const b of [...this.uniformes, this.lignes, this.aires, this.cotes]) b.destroy(); }
}
