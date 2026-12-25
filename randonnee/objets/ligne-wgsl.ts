// Les lignes au sol. Chaque morceau est une gélule dessinée à l'écran : largeur en pixels constante à toute distance,
// jointures rondes, donc ni pointe ni pli dans les lacets serrés. Deux passages, tous les liserés puis tous les cœurs :
// le trait reste d'un seul tenant là où il se croise. Les hauteurs viennent du relief dessiné (voir ligne.ts) ; la
// visibilité se lit sur l'AXE du trait, qui s'efface donc d'un bloc derrière une crête, jamais à moitié mordu.
import { COMMUN_WGSL, T } from './commun';

/** Bits de l'information d'un point : teinte (0-7), à main levée, début de ligne, altitude inconnue. */
export const LIBRE = 1 << 8, DEBUT = 1 << 9, INCONNU = 1 << 10;
/** Morceaux par bloc ; l'indice d'instance porte aussi la finesse (un point sur 2^k) dans ses bits du haut. */
export const BLOC = 64, DECALE = 26;

export const LIGNE_WGSL = /* wgsl */ `${COMMUN_WGSL}
struct R {
  a: vec4f,   // cœur (px CSS), liseré (px CSS), pointillé derrière les crêtes, mètres déjà faits
  b: vec4f,   // teintes : cœur, liseré, part faite ; chevrons
  c: vec4f,   // portée de la vue (m), opacité, 0, 0
};
@group(1) @binding(1) var<uniform> r: R;
@group(1) @binding(2) var<storage, read> points: array<vec4f>;   // position locale, abscisse
@group(1) @binding(3) var<storage, read> infos: array<u32>;
struct S { @builtin(position) clip: vec4f, @location(0) @interpolate(flat) ab: vec4f, @location(1) @interpolate(flat) ws: vec4f, @location(2) @interpolate(flat) k: vec4f, @location(3) @interpolate(flat) i: u32 };

fn morceau(vi: u32, ii: u32, demi: f32) -> S {
  var s: S; s.clip = NEANT; let k = ii >> ${DECALE}u; let i = (ii & ${(1 << DECALE) - 1}u) << k; var j = i + (1u << k);
  if ((infos[j] & ${DEBUT}u) != 0u) { j -= 1u; }
  if (((infos[i] | infos[j]) & ${INCONNU}u) != 0u) { return s; }
  let P = points[i]; let Q = points[j]; var a = P.xyz + V.ancre.xyz; var b = Q.xyz + V.ancre.xyz; var sa = P.w; var sb = Q.w;
  // Rien derrière l'œil : le morceau est coupé à un mètre devant lui.
  let wa = dot(a, V.avant.xyz); let wb = dot(b, V.avant.xyz); if (max(wa, wb) < 1.0 || (i == j)) { return s; }
  if (wa < 1.0) { let t = (1.0 - wa) / (wb - wa); a = mix(a, b, t); sa = mix(sa, sb, t); }
  if (wb < 1.0) { let t = (1.0 - wb) / (wa - wb); b = mix(b, a, t); sb = mix(sb, sa, t); }
  let loin = min(length(a.xy), length(b.xy)); let voile = 1.0 - smoothstep(0.93, 1.0, loin / r.c.x); if (voile <= 0.0) { return s; }
  let ca = V.vp * vec4f(a, 1.0); let cb = V.vp * vec4f(b, 1.0); let pa = pixelDe(ca); let pb = pixelDe(cb);
  if (all(abs(pa - pb) < vec2f(0.02))) { return s; }
  let l = length(pb - pa); let u = select(vec2f(1.0, 0.0), (pb - pa) / l, l > 1e-3); let e = demi * V.ecran.z + 1.0;
  let bout = (vi & 1u) == 1u; let cote = f32(vi >> 1u) * 2.0 - 1.0;
  s.clip = clipPx(select(pa - u * e, pb + u * e, bout) + vec2f(-u.y, u.x) * cote * e);
  s.ab = vec4f(pa, pb); s.ws = vec4f(ca.w, cb.w, sa, sb); s.k = vec4f(u, l, voile * r.c.y); s.i = infos[i];
  return s;
}
@vertex fn vsBord(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> S { return morceau(vi, ii, 0.5 * r.a.x + r.a.y); }
@vertex fn vsCoeur(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> S { return morceau(vi, ii, 0.5 * r.a.x); }

/** Où l'on est sur le trait. */
struct O { d: f32, w: f32, s: f32, g: f32, v: f32, dedans: bool, travers: f32 };
fn ou(s: S) -> O {
  var o: O; let q = s.clip.xy - s.ab.xy; let x = dot(q, s.k.xy); let t = clamp(x / max(s.k.z, 1e-3), 0.0, 1.0); let axe = mix(s.ab.xy, s.ab.zw, t);
  o.d = distance(s.clip.xy, axe); o.dedans = x >= 0.0 && x < s.k.z; o.travers = dot(q, vec2f(-s.k.y, s.k.x));
  // Avec la perspective : le milieu à l'écran n'est pas le milieu au sol.
  let e = t * s.ws.x / mix(s.ws.y, s.ws.x, t); o.w = mix(s.ws.x, s.ws.y, e); o.s = mix(s.ws.z, s.ws.w, e);
  o.g = max((s.ws.w - s.ws.z) / max(s.k.z, 0.5) * mix(s.ws.y, s.ws.x, t) / mix(s.ws.x, s.ws.y, t), 1e-4);   // m de parcours par px
  o.v = vu(axe, o.w); return o;
}
/** Un pas au sol, puissance de deux, d'au moins \`px\` px CSS à cette distance. */
fn pas(w: f32, px: f32) -> f32 { return exp2(ceil(log2(w * V.divers.y * V.ecran.z * px))); }
/** Tirets d'un passage à main levée ; \`plus\` allonge pour le liseré. */
fn tiret(o: O, plus: f32) -> f32 { let p = pas(o.w, 9.0); let e = abs(fract(o.s / p) - 0.5) * p / o.g; return clamp(0.29 * p / o.g + plus - e + 0.5, 0.0, 1.0); }

@fragment fn fsBord(s: S) -> @location(0) vec4f {
  let o = ou(s); let z = V.ecran.z; var a = clamp((0.5 * r.a.x + r.a.y) * z - o.d + 0.5, 0.0, 1.0) * o.v * s.k.w;
  if ((s.i & ${LIBRE}u) != 0u) { a *= tiret(o, r.a.y * z); }
  if (a < 0.004) { discard; } return vec4f(teinte(r.b.y) * a, a);
}
@fragment fn fsCoeur(s: S) -> @location(0) vec4f {
  let o = ou(s); let z = V.ecran.z; let n = s.i & 255u; let faite = o.s < r.a.w;
  var c = teinte(select(r.b.x, f32(n) - 1.0, n > 0u)); let vif = c; if (faite) { c = teinte(r.b.z); }
  var a = clamp(0.5 * r.a.x * z - o.d + 0.5, 0.0, 1.0);
  if ((s.i & ${LIBRE}u) != 0u) { a *= tiret(o, 0.0); }
  a *= o.v * s.k.w; var q = vec4f(c * a, a);
  if (r.a.z > 0.5 && o.v < 1.0 && o.dedans) {
    // Derrière une crête : des points ronds et pâles. On sait toujours où l'on va.
    let p = pas(o.w, 6.0); let x = (fract(o.s / p) - 0.5) * p / o.g; let b = clamp((0.15 * r.a.x + 0.75) * z - length(vec2f(x, o.travers)) + 0.5, 0.0, 1.0) * (1.0 - o.v) * s.k.w * select(0.62, 0.3, faite);
    q += vec4f(mix(vif, teinte(${T.halo}.0), 0.25) * b, b) * (1.0 - q.a);
  }
  if (q.a < 0.004) { discard; } return q;
}

// Le sens de marche : un petit chevron de loin en loin. Un par borne d'abscisse, posé d'un bloc par le morceau qui la
// contient : ni pli ni coupure aux jointures.
struct H { @builtin(position) clip: vec4f, @location(0) q: vec2f, @location(1) @interpolate(flat) c: vec4f };
@vertex fn vsChevron(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> H {
  var s: H; s.clip = NEANT; let k = ii >> ${DECALE}u; let i = (ii & ${(1 << DECALE) - 1}u) << k; var j = i + (1u << k); if ((infos[j] & ${DEBUT}u) != 0u) { j -= 1u; }
  if (i == j || ((infos[i] | infos[j]) & ${INCONNU | LIBRE}u) != 0u) { return s; }
  let A = points[i]; let B = points[j]; let m = V.vp * vec4f(0.5 * (A.xyz + B.xyz) + V.ancre.xyz, 1.0); if (m.w < 2.0) { return s; }
  let p = pas(m.w, 64.0); let n = floor(B.w / p); if (n == floor(A.w / p) || n * p < r.a.w) { return s; }
  let c = V.vp * vec4f(mix(A.xyz, B.xyz, (n * p - A.w) / max(B.w - A.w, 1e-3)) + V.ancre.xyz, 1.0); let px = pixelDe(c);
  let a = select(i - 1u, i, i == 0u || (infos[i] & ${DEBUT}u) != 0u); let b = select(j + 1u, j, (infos[j + 1u] & ${DEBUT}u) != 0u);
  let ca = V.vp * vec4f(points[a].xyz + V.ancre.xyz, 1.0); let cb = V.vp * vec4f(points[b].xyz + V.ancre.xyz, 1.0); if (min(ca.w, cb.w) < 1.0) { return s; }
  var d = pixelDe(cb) - pixelDe(ca); let l = length(d); if (l < 0.5) { return s; } d /= l;
  let v = vu(px, c.w) * (1.0 - smoothstep(0.93, 1.0, c.w / r.c.x)) * r.c.y; if (v < 0.02) { return s; }
  s.q = (vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0) * (0.5 * r.a.x + 3.0); s.clip = clipPx(px + (d * s.q.x + vec2f(-d.y, d.x) * s.q.y) * V.ecran.z);
  let t = infos[i] & 255u; s.c = vec4f(encreSur(teinte(select(r.b.x, f32(t) - 1.0, t > 0u))), v); return s;
}
@fragment fn fsChevron(s: H) -> @location(0) vec4f {
  let h = 0.5 * r.a.x - 0.7; let e = 0.5 * clamp(r.a.x * 0.26, 1.1, 2.0); let pointe = vec2f(h * 0.62, 0.0); let aile = vec2f(-h * 0.38, h); let q = vec2f(s.q.x, abs(s.q.y)) - pointe; let u = aile - pointe;
  let a = clamp((e - length(q - u * clamp(dot(q, u) / dot(u, u), 0.0, 1.0))) * V.ecran.z + 0.5, 0.0, 1.0) * s.c.a; if (a < 0.004) { discard; } return vec4f(s.c.rgb * a, a);
}
`;
