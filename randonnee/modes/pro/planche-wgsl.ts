// La planche : un seul passage plein écran, opaque, par-dessus la carte. Douar dit quel point du sol montre chaque pixel et
// la normale de sa maille (le grain du LiDAR) ; pentes, ombres, vue et heures sont des textures déjà prêtes.
// Changer de calque ou de seuil n'écrit que l'uniforme : aucun shader ne se recompile.
//
// Le fond est gris, toujours : une couleur est une mesure (legendes.ts).

import { VUE_WGSL } from '../../rendu/moteur';
import { UNITE_UTM } from './geo';
import { COULEURS_WGSL, vec3 } from './legendes';
import { JOUR_WGSL } from './soleil';
import { INCONNU, POLAIRE_WGSL } from './vue';

/** Le papier : encre, fond, lumière, trait clair, horizon, haut du ciel. */
export const PAPIER = { encre: '#12100f', sombre: '#121211', clair: '#84827d', trait: '#efe6d6', horizon: '#32302e', ciel: '#191817', eau: '#20282b' };

/** Octets de l'uniforme `P` : voir la structure. */
export const PLANCHE_FLOTTANTS = 48;
export const PLANCHE_WGSL = /* wgsl */ `diagnostic(off, derivative_uniformity);
${VUE_WGSL}${COULEURS_WGSL}${JOUR_WGSL}${POLAIRE_WGSL}
struct Planche {
  soleil: vec4f,      // vers le soleil, dans la grille ; w : pénombre par mètre, 0 si le soleil est couché
  calque: vec4f,      // 0 aucun, 1 pentes, 2 exposition, 3 altitude, 4 visible, 5 ensoleillement ; opacité ; filtre ; ombres portées
  filtre: vec4f,      // altitudes basse et haute, début du secteur (rad, depuis le nord vrai), sa largeur (2 pi : tous)
  oeil: vec4f,        // d'où l'on regarde (local) ; w : portée, 0 si la vue n'est pas prête
  traits: vec4f,      // courbes, quadrillage (0, 1 Lambert 93, 2 UTM), convergence (rad), distance d'affichage
  etages: array<vec4f, 2>,   // nœud (0, 0) local, maille, nœuds
  utm: array<vec4f, 3>,      // geo.ts, polynomeUtm
  centreUtm: vec4f,   // centre du polynôme (local) ; z : le cumul des heures est prêt ; w : portée des ruisseaux (m)
};
@group(1) @binding(0) var<uniform> P: Planche;
@group(1) @binding(1) var lisse: sampler;
@group(1) @binding(2) var penteF: texture_2d<f32>;
@group(1) @binding(3) var penteG: texture_2d<f32>;
@group(1) @binding(4) var margeF: texture_2d<f32>;
@group(1) @binding(5) var margeG: texture_2d<f32>;
@group(1) @binding(6) var heuresF: texture_2d<f32>;
@group(1) @binding(7) var heuresG: texture_2d<f32>;
@group(1) @binding(8) var vue: texture_2d<f32>;
@group(2) @binding(0) var brute: texture_2d<f32>;

const ENCRE = ${vec3(PAPIER.encre)}; const SOMBRE = ${vec3(PAPIER.sombre)}; const CLAIR = ${vec3(PAPIER.clair)}; const TRAIT = ${vec3(PAPIER.trait)}; const HORIZON = ${vec3(PAPIER.horizon)}; const CIEL = ${vec3(PAPIER.ciel)}; const EAU = ${vec3(PAPIER.eau)};
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0); }

fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.30, 0.59, 0.11)); }
/** La normale de la maille, écrite sur 2 × 12 bits par le terrain (theme.ts). */
fn normaleMaille(t: vec2i) -> vec3f {
  let o = vec3u(round(textureLoad(brute, t, 0).rgb * 255.0)); let q = vec2f(vec2u((o.x << 4u) | (o.y >> 4u), ((o.y & 15u) << 8u) | o.z)) / 4095.0 * 2.0 - 1.0;
  return vec3f(q, sqrt(max(1.0 - dot(q, q), 0.0025)));
}
/** L'ombrage des cartes suisses : le nord-ouest d'abord, trois autres lumières pour que nul versant ne s'éteigne. Vaut 1 à plat. */
fn estompe(n: vec3f) -> f32 {
  let l = vec4f(dot(n, vec3f(-0.5417, 0.5417, 0.6428)), dot(n, vec3f(-0.7660, 0.0, 0.6428)), dot(n, vec3f(0.0, 0.7660, 0.6428)), dot(n, vec3f(-0.5417, -0.5417, 0.6428)));
  return dot(max(l, vec4f(0.0)), vec4f(0.52, 0.20, 0.16, 0.12)) / 0.6428;
}
/** Un trait d'une valeur v tous les i : part couverte, pour un gradient g (unités de v par pixel). S'efface quand il se serre. */
fn trait1(v: f32, i: f32, demi: f32, g: f32, serre: f32) -> f32 {
  let e = abs(fract(v / i - 0.5) - 0.5) * i / g; return clamp(demi + 0.5 - e, 0.0, 1.0) * smoothstep(serre, serre * 2.2, i / g);
}
/** Rang dans une table de seuils croissants, fondu sur le bord. */
fn enPente(deg: f32, f: f32) -> vec4f {
  var c = C_PENTE[0]; for (var k = 1; k < 4; k++) { c = mix(c, C_PENTE[k], smoothstep(-f, f, deg - S_PENTE[k])); }
  return vec4f(c, smoothstep(-f, f, deg - S_PENTE[0]));
}
fn enHeures(h: f32, f: f32) -> vec3f { var c = C_HEURES[0]; for (var k = 1; k < 6; k++) { c = mix(c, C_HEURES[k], smoothstep(-f, f, h - S_HEURES[k])); } return c; }
fn enRose(az: f32) -> vec3f {
  let x = fract(az / 6.2831853) * 8.0 + 0.5; let k = floor(x); let f = x - k; let c = C_ROSE[u32(k) % 8u];
  return mix(mix(C_ROSE[(u32(k) + 7u) % 8u], c, smoothstep(-0.03, 0.03, f)), C_ROSE[(u32(k) + 1u) % 8u], smoothstep(0.97, 1.03, f));
}
fn horizon(d: vec3f) -> vec3f { return mix(HORIZON, CIEL, smoothstep(0.0, 0.42, d.z)); }

fn sol(px: vec2f, t: vec2i, z: f32, genre: u32) -> vec3f {
  let ray = rayon(px); let rel = ray * z; let p = rel - V.ancre.xyz; let dist = length(rel); let dpr = V.ecran.z;

  // ---- le relief : l'étage fin s'il couvre le point et l'a vraiment lu, sinon le grossier
  let eF = P.etages[0]; let eG = P.etages[1]; let uF = ((p.xy - eF.xy) / eF.z + 0.5) / eF.w; let uG = ((p.xy - eG.xy) / eG.z + 0.5) / eG.w;
  let sF = textureSampleLevel(penteF, lisse, uF, 0.0); let sG = textureSampleLevel(penteG, lisse, uG, 0.0);
  let bF = max(abs(uF.x - 0.5), abs(uF.y - 0.5)); let bG = max(abs(uG.x - 0.5), abs(uG.y - 0.5));
  let fin = (1.0 - smoothstep(0.48, 0.495, bF)) * step(0.99, sF.a); let connu = max(fin, (1.0 - smoothstep(0.47, 0.495, bG)) * step(0.99, sG.a));
  let s = mix(sG, sF, fin); let raide = length(s.xy); let deg = atan(raide) * 57.29578; let ng = normalize(vec3f(-s.xy, 1.0));
  let terre = genre == 2u; let nm = select(ng, normaleMaille(t), terre);
  // La maille affichée grossit au loin et montre ses facettes ; la grille prend alors le relais.
  let n = normalize(mix(nm, ng, connu * smoothstep(2600.0, 7000.0, z)));

  // ---- ce que couvre un pixel sur le plan tangent : l'épaisseur des traits, juste même en vue rasante
  let plan = dot(nm, rel); let r1 = rayon(px + vec2f(1.0, 0.0)); let r2 = rayon(px + vec2f(0.0, 1.0));
  let dx = r1 * plan / min(dot(nm, r1), -0.02) - rel; let dy = r2 * plan / min(dot(nm, r2), -0.02) - rel; let pas = z * V.divers.y;

  // ---- l'arête et le pli, lus chez les quatre voisins : 1 / distance est linéaire sur un plan, son saut dit une crête
  let o = vec2i(max(1, i32(round(dpr))), 0); var saut = 0.0; var pli = 0.0;
  let bout = vec2i(textureDimensions(scene)) - 1; let t0 = max(t - o, vec2i(0)); let t1 = min(t + o, bout); let t2 = max(t - o.yx, vec2i(0)); let t3 = min(t + o.yx, bout); let ici = all(t1 - t0 + t3 - t2 == 2 * o.xx);
  let v0 = textureLoad(scene, t0, 0).xy; let v1 = textureLoad(scene, t1, 0).xy; let v2 = textureLoad(scene, t2, 0).xy; let v3 = textureLoad(scene, t3, 0).xy;
  let inv = select(1.0 / bitcast<vec4f>(vec4u(v0.x, v1.x, v2.x, v3.x)), vec4f(0.0), vec4u(v0.x, v1.x, v2.x, v3.x) == vec4u(0u));
  let e2 = (vec2f(inv.x + inv.y, inv.z + inv.w) * z - 2.0) * f32(ici); saut = max(-e2.x, -e2.y); let trou = max(e2.x, e2.y);
  if (terre && saut < 0.12 && trou < 0.12 && all((vec4u(v0.y, v1.y, v2.y, v3.y) & vec4u(255u)) == vec4u(2u))) {
    pli = dot(normaleMaille(t1) - normaleMaille(t0), V.droite.xyz) + dot(normaleMaille(t2) - normaleMaille(t3), V.haut.xyz);
  }

  // ---- la lumière
  let creux = mix(0.9, s.z, connu); var ton = clamp((estompe(n) - 0.16) / 1.36, 0.0, 1.0);
  // De près, ce que la maille fine ajoute à la grille de 8 m (un bloc, une ravine) est poussé d'un cran.
  let grain = dot(nm - ng, vec3f(-0.60, 0.60, 0.53)) * connu * (1.0 - smoothstep(1500.0, 5000.0, z));
  ton = ton * mix(0.42, 1.0, smoothstep(0.35, 0.97, creux)) * (1.0 + clamp(pli, -0.5, 0.5) * 0.9 + clamp(grain, -0.6, 0.6) * 0.55);
  var jour = 0.62;
  if (P.soleil.w > 0.0) {
    let g = mix(textureSampleLevel(margeG, lisse, uG, 0.0).xy, textureSampleLevel(margeF, lisse, uF, 0.0).xy, fin);
    jour = mix(1.0, jourDe(g, P.soleil.w), connu) * smoothstep(-0.02, 0.10, dot(n, P.soleil.xyz));
  }
  let nu = min(ton, 1.1); let lumiere = mix(1.0, mix(0.44, 1.12, jour), P.calque.w); ton = clamp(ton * lumiere, 0.0, 1.15);
  var c = mix(SOMBRE, CLAIR, pow(ton, 1.2)) + vec3f(0.024, 0.013, 0.0) * jour * ton * P.calque.w * step(0.001, P.soleil.w);
  // Un lac est un aplat ; un ruisseau, plus fin qu'un pixel, s'efface avant de se briser en points.
  if (genre == 9u) { let large = dot(vec4f((vec4u(v0.y, v1.y, v2.y, v3.y) & vec4u(255u)) == vec4u(9u)), vec4f(0.25)); c = mix(c, EAU * (0.75 + 0.45 * jour), max(smoothstep(0.6, 0.8, large), 0.9 * (1.0 - smoothstep(0.45, 0.76, dist / P.centreUtm.w)))); }
  if (genre == 11u) { c = mix(c, TRAIT, 0.42); }

  // ---- les mesures
  let calque = i32(P.calque.x); let az = atan2(-s.x, -s.y) - P.traits.z; var teinte = vec4f(0.0); var fonce = 0.0;
  var garde = 1.0;
  if (P.calque.z > 0.5) {
    let e = abs(fract((az - P.filtre.z) / 6.2831853) * 6.2831853); let l = P.filtre.w;
    garde = smoothstep(-0.6, 0.6, (p.z - P.filtre.x) / length(vec2f(dx.z, dy.z))) * smoothstep(-0.6, 0.6, (P.filtre.y - p.z) / length(vec2f(dx.z, dy.z)));
    if (l < 6.28) { garde *= select(0.0, 1.0, e < l) * smoothstep(4.0, 6.0, deg); }
  }
  let coupe = f32(fract((px.x + px.y) / (7.0 * dpr)) < 0.42); let hachure = mix(mix(0.22, 0.85, coupe), 1.0, fin);
  let fp = clamp(fwidth(deg) * 0.7, 0.12, 1.6);
  if (calque == 1) { let q = enPente(deg, fp); teinte = vec4f(q.rgb, q.a * connu * hachure); }
  else if (calque == 2) { teinte = vec4f(enRose(az), smoothstep(4.0, 7.0, deg) * connu * hachure); }
  else if (calque == 3) { teinte = vec4f(C_ALTITUDE[0], 1.0); }
  else if (calque == 4 && P.oeil.w > 0.0) {
    let d = p.xy - P.oeil.xy; let r = length(d); let m = margeVue(vue, d);
    if (m > ${INCONNU + 1}.0) { let f = 0.7 + r * 0.0006; let vu = smoothstep(-f, f, m); teinte = vec4f(C_VU[0], vu * 0.86 * connu); fonce = 1.0 - vu; }
  }
  else if (calque == 5 && P.centreUtm.z > 0.5) {
    let h = mix(textureSampleLevel(heuresG, lisse, uG, 0.0).x, textureSampleLevel(heuresF, lisse, uF, 0.0).x, fin); teinte = vec4f(enHeures(h, clamp(fwidth(h) * 0.7, 0.03, 0.4)), connu);
  }
  if (genre == 9u && calque < 4) { teinte.a = 0.0; }
  c = mix(c, C_VU[1] * (0.30 + 1.1 * ton), fonce * 0.72 * P.calque.y * garde);
  // Le modelé reste sous la couleur sans la changer : une teinte à l'ombre doit encore se retrouver dans la légende.
  c = mix(c, teinte.rgb * (0.56 + 0.60 * nu) * mix(1.0, mix(0.76, 1.03, jour), P.calque.w), teinte.a * garde * P.calque.y);
  // Hors du filtre, le terrain recule d'un ton : ce qui reste se voit d'un coup d'œil.
  c *= mix(1.0, 0.72, (1.0 - garde) * f32(calque > 0));

  // ---- le dessin : clair sur sombre, sombre sur couleur vive
  let plume = mix(TRAIT, ENCRE, smoothstep(0.44, 0.60, lum(c)));
  if (P.traits.x > 0.5 && genre != 9u) {
    let g = max(length(vec2f(dx.z, dy.z)), pas * 0.01); let m = trait1(p.z, 50.0, 0.55 * dpr, g, 6.5 * dpr); let gros = trait1(p.z, 250.0, 0.75 * dpr, g, 9.0 * dpr);
    let fines = trait1(p.z, 10.0, 0.32 * dpr, g, 4.5 * dpr);
    c = mix(c, plume, max(fines * 0.26, max(m * 0.46, gros * 0.60)));
  }
  if (P.calque.z > 0.5 || calque == 3) {
    let g = length(vec2f(dx.z, dy.z)); let b = min(abs(p.z - P.filtre.x), abs(p.z - P.filtre.y)) / g; c = mix(c, C_ALTITUDE[0] * 1.25, clamp(1.1 * dpr + 0.5 - b, 0.0, 1.0) * 0.9);
  }
  if (P.traits.y > 0.5) {
    var q = p.xy; var gx = vec2f(dx.x, dy.x); var gy = vec2f(dx.y, dy.y);
    if (P.traits.y > 1.5) {
      let w = (p.xy - P.centreUtm.xy) / ${UNITE_UTM}.0; let e = P.utm[0]; let f = P.utm[1]; let k = P.utm[2]; let v = vec3f(w.x, w.y, w.x * w.x);
      q = vec2f(e.x + dot(e.yzw, v) + k.x * w.x * w.y + k.y * w.y * w.y, f.x + dot(f.yzw, v) + k.z * w.x * w.y + k.w * w.y * w.y);
      let ex = e.yz / ${UNITE_UTM}.0; let ny = f.yz / ${UNITE_UTM}.0; gx = vec2f(dot(ex, dx.xy), dot(ex, dy.xy)); gy = vec2f(dot(ny, dx.xy), dot(ny, dy.xy));
    }
    let l = max(trait1(q.x, 1000.0, 0.55 * dpr, length(gx), 26.0 * dpr), trait1(q.y, 1000.0, 0.55 * dpr, length(gy), 26.0 * dpr)); c = mix(c, plume, l * 0.62);
  }
  if (calque == 4 && P.oeil.w > 0.0) {
    // D'où l'on regarde, et les distances : 1, 2, 5 et 10 km.
    let d = p.xy - P.oeil.xy; let r = length(d); let u = d / max(r, 0.01); let g = length(vec2f(dot(u, dx.xy), dot(u, dy.xy)));
    var b = 1e9; for (var k = 0; k < 4; k++) { b = min(b, abs(r - array<f32, 4>(1000.0, 2000.0, 5000.0, 10000.0)[k])); }
    c = mix(c, TRAIT, clamp(0.45 * dpr + 0.5 - b / g, 0.0, 1.0) * 0.5);
    // Le point de vue lui-même : un point cerclé, de taille constante à l'écran.
    let e = r / g / dpr; c = mix(c, ENCRE, (1.0 - smoothstep(9.5, 11.0, e)) * 0.75); c = mix(c, TRAIT, max(1.0 - smoothstep(2.6, 3.8, e), 1.0 - smoothstep(0.7, 1.7, abs(e - 7.5))));
  }
  // La crête accroche un trait de lumière, le versant derrière elle recule.
  c = mix(c, TRAIT, smoothstep(0.03, 0.16, saut) * 0.42) * (1.0 - 0.45 * smoothstep(0.03, 0.2, trou) * (1.0 - smoothstep(0.03, 0.16, saut)));

  // ---- l'air : un peu de recul à chaque plan, puis le bout de la carte
  let voile = max(0.55 * (1.0 - exp(-dist / 26000.0)), smoothstep(0.80, 0.985, length(rel.xy) / P.traits.w));
  return mix(c, HORIZON, voile);
}
fn hache(q: u32) -> f32 { var x = q * 747796405u + 2891336453u; x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u; return f32((x >> 22u) ^ x) / 4294967295.0; }

@fragment fn fs(@builtin(position) f: vec4f) -> @location(0) vec4f {
  let px = f.xy; let t = texelCarte(px); let d = textureLoad(scene, t, 0).xy; let genre = d.y & 255u;
  // Ce que la page pose à plat par le SDK reste tel quel.
  if ((d.y & 0x1000000u) != 0u) { return vec4f(0.0); }
  var c = vec3f(0.0);
  if (d.x == 0u) { c = horizon(normalize(rayon(px))); }
  else if (genre == 6u) { let z = bitcast<f32>(d.x); c = mix(textureLoad(brute, t, 0).rgb, HORIZON, smoothstep(0.80, 0.985, z / P.traits.w)); }
  else { c = sol(px, t, bitcast<f32>(d.x), genre); }
  return vec4f(c + (hache(u32(px.x) + 4096u * u32(px.y)) - 0.5) / 255.0, 1.0);
}
`;
