// Repères, noms, cartouches, bornes et points à attraper : des rectangles face à l'écran, accrochés à un point du monde.
import { COMMUN_WGSL, T } from './commun';
import { ATLAS_H, ATLAS_L } from './atlas';

export const CAPACITE = 360, FE = 20;
export const TEXTE = 0, SIGNE = 1, PLAQUE = 2, EPINGLE = 3, POIGNEE = 4;

export const REPERES_WGSL = /* wgsl */ `${COMMUN_WGSL}
struct E {
  p: vec4f,   // position locale ; w : part visible quand le relief le cache
  r: vec4f,   // rectangle autour du point (px CSS, y vers le bas) : x, y, largeur, hauteur
  t: vec4f,   // coin dans l'atlas (px), px d'atlas par px CSS (0 : rien à coller), forme
  k: vec4f,   // teintes : fond, bord, encre ; mesure de la forme (rayon)
  f: vec4f,   // début du fondu (s), sens, grisé, épaisseur du bord
};
@group(1) @binding(1) var<storage, read> liste: array<E, ${CAPACITE}>;
@group(1) @binding(2) var atlas: texture_2d<f32>;
@group(1) @binding(3) var lisse: sampler;
struct S { @builtin(position) clip: vec4f, @location(0) o: vec2f, @location(1) uv: vec2f, @location(2) @interpolate(flat) a: f32, @location(3) @interpolate(flat) i: u32 };
const MARGE = 3.0;
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) i: u32) -> S {
  let e = liste[i]; var s: S; s.clip = NEANT; let z = V.ecran.z;
  let t = clamp((V.avant.w - e.f.x) / max(C[31].z, 1e-3), 0.0, 1.0); var a = select(1.0 - t, t, e.f.y > 0.0); if (a <= 0.0) { return s; }
  let c = clipDe(e.p.xyz); if (c.w < 1.0) { return s; }
  var px = pixelDe(c); a *= mix(e.p.w, 1.0, smoothstep(0.1, 0.45, vuAutour(px - vec2f(0.0, 4.0 * z), c.w, 4.0 * z))); if (a < 0.01) { return s; }
  // Net quand rien ne bouge, sans tremblement quand la carte tourne.
  if (C[31].y > 0.5) { px = round(px); }
  let u = vec2f(f32(vi & 1u), f32(vi >> 1u)); var bas = e.r.xy - MARGE; var haut = e.r.xy + e.r.zw + MARGE;
  if (e.t.w == ${EPINGLE}.0) { bas = vec2f(-e.k.w - 5.0, -2.6 * e.k.w - 5.0); haut = vec2f(e.k.w + 5.0, 6.0); }
  let o = mix(bas, haut, u); s.clip = clipPx(px + o * z); s.o = o; s.uv = e.t.xy + (o - e.r.xy) * e.t.z; s.a = a * a * (3.0 - 2.0 * a); s.i = i;
  if (C[31].y > 0.5 && abs(e.t.z - z) < 0.01) { s.uv = e.t.xy + (o * z - round(e.r.xy * z)); }
  return s;
}
fn sur(a: vec4f, b: vec4f) -> vec4f { return a + b * (1.0 - a.a); }
fn pose(c: vec3f, a: f32) -> vec4f { return vec4f(c * a, a); }
@fragment fn fs(s: S) -> @location(0) vec4f {
  let e = liste[s.i]; let z = V.ecran.z; let forme = u32(e.t.w); let style = C[31].x;
  var t = vec2f(0.0); if (e.t.z > 0.0 && all(s.o >= e.r.xy) && all(s.o <= e.r.xy + e.r.zw)) { t = textureSampleLevel(atlas, lisse, s.uv / vec2f(${ATLAS_L}.0, ${ATLAS_H}.0), 0.0).rg; }
  let m = s.o - (e.r.xy + 0.5 * e.r.zw); let gris = e.f.z; let fond0 = teinte(e.k.x); let halo = teinte(${T.halo}.0);
  let fond = mix(fond0, vec3f(dot(fond0, vec3f(0.3, 0.59, 0.11))), gris); var q = vec4f(0.0);
  if (forme == ${TEXTE}u) { q = sur(pose(teinte(e.k.z), t.r), pose(halo, t.g * 0.9)); }
  else if (forme == ${SIGNE}u || forme == ${EPINGLE}u) {
    let r = e.k.w; var d = length(m) - r; let pin = forme == ${EPINGLE}u;
    if (pin) {
      // Une goutte : le disque et sa pointe, plantée au point exact.
      let c = vec2f(0.0, -1.62 * r); let v = s.o - c; let h = 1.62 * r; let y = v.y; let x = abs(v.x); let b = r / h; let k = sqrt(1.0 - b * b);
      d = length(v) - r; if (dot(vec2f(x, y), vec2f(-b, k)) > 0.0 && y > 0.0) { let n = vec2f(k, b); d = max(dot(vec2f(x, y), n) - r, y - h); if (y > h) { d = length(vec2f(x, y - h)); } }
      let sol = length(s.o * vec2f(1.0, 2.0)) - 4.0; q = pose(vec3f(0.0), 0.35 * clamp((1.5 - sol) * 0.4, 0.0, 1.0));
    }
    if (style < 0.5 || pin) {
      let ombre = 0.24 * clamp(1.0 - (d - 1.2) / 3.4, 0.0, 1.0); q = sur(q, pose(vec3f(0.0), ombre * step(0.0, 1.0 - style)));
      q = sur(pose(halo, clamp((1.6 - d) * z + 0.5, 0.0, 1.0)), q); q = sur(pose(fond, clamp((0.1 - d) * z + 0.5, 0.0, 1.0)), q); q = sur(pose(encreSur(fond), t.r), q);
    } else if (style < 1.5) {
      q = pose(fond, clamp((0.8 - d) * z + 0.5, 0.0, 1.0)); q = sur(pose(halo, clamp((-1.0 - d) * z + 0.5, 0.0, 1.0)), q); q = sur(pose(fond, t.r), q);
    } else { q = sur(pose(fond, t.r), pose(halo, t.g * 0.85)); }
  } else if (forme == ${PLAQUE}u) {
    let d = boiteSd(m, 0.5 * e.r.zw, min(e.k.w, 0.5 * e.r.w)); let b = e.f.w;
    q = pose(teinte(e.k.y), clamp((-d) * z + 0.5, 0.0, 1.0)); q = sur(pose(fond, clamp((-d - b) * z + 0.5, 0.0, 1.0)), q); q = sur(pose(teinte(e.k.z), t.r), q);
  } else {
    let r = e.k.w; let l = length(m); q = pose(vec3f(0.0), 0.22 * clamp((r + 3.5 - l) * 0.35, 0.0, 1.0));
    q = sur(pose(teinte(e.k.y), clamp((r - l) * z + 0.5, 0.0, 1.0)), q); q = sur(pose(fond, clamp((r - e.f.w - l) * z + 0.5, 0.0, 1.0)), q);
  }
  q *= s.a; if (q.a < 0.004) { discard; } return q;
}
`;
