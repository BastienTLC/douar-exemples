// La neige et les pistes, en un seul passage plein écran. La carte dit quel point du sol montre chaque pixel ; tout le
// reste se retrouve dans des textures préparées (relief.ts, champ.ts), jamais dans une boucle. Lectures par pixel de sol :
// 2 de la carte, puis 7 filtrées ; 2 de plus sur un rocher. Le ciel n'en fait qu'une.
//
// Tout est peint OPAQUE par-dessus la carte : le sol, le ciel, et les chalets et sapins qu'elle a dessinés, relus dans son
// image brute. Le bord d'un sapin sur la neige est lissé ici (quatre voisins), là où un FXAA ne verrait pas les pistes.

import { ETAGES } from './champ';
import { LUMIERE_WGSL } from './lumiere';
import { VUE_WGSL } from './moteur';

export const NEIGE_WGSL = /* wgsl */ `diagnostic(off, derivative_uniformity);
${VUE_WGSL}${LUMIERE_WGSL}
struct Neige {
  astre: vec4f,       // direction vers le soleil ou la lune ; w : distance d'affichage de la carte (m)
  relief: vec4f,      // origine locale (m), 1 / étendue
  etages: array<vec4f, ${ETAGES}>,   // origine locale, pas (m), 1 si peint
  champ: vec4f,       // texels d'un étage, 1 / côté du bois, phase des chevrons (0 à 1), -
};
@group(1) @binding(0) var<uniform> N: Neige;
@group(1) @binding(1) var bord: sampler;
@group(1) @binding(2) var rep: sampler;
@group(1) @binding(3) var pente: texture_2d<f32>;
@group(1) @binding(4) var ombre: texture_2d<f32>;
@group(1) @binding(5) var mesure: texture_2d_array<f32>;
@group(1) @binding(6) var teinte: texture_2d_array<f32>;
@group(1) @binding(7) var bois: texture_2d<f32>;
@group(1) @binding(8) var bruit: texture_2d<f32>;    // pente du bruit (rg), bruit (b), grain (a)
@group(2) @binding(0) var brute: texture_2d<f32>;    // la carte avant sa composition : normale du sol, ombre des sapins (a)

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0); }

/** L'air au loin, dans une direction : ce que la brume montre, et le bas du ciel. */
fn horizon(d: vec3f) -> vec3f {
  let L = N.astre.xyz; let nuit = V.soleil.w; let vers = max(dot(normalize(d.xy + 1e-5), normalize(L.xy)), 0.0);
  let bas = 1.0 - smoothstep(0.05, 0.36, L.z);
  var c = mix(vec3f(0.735, 0.845, 0.945), vec3f(0.80, 0.80, 0.88), bas) + vec3f(0.20, 0.10, -0.03) * pow(vers, 6.0) * mix(0.35, 1.0, bas);
  c = mix(c, vec3f(0.80, 0.83, 0.87), V.meteo.x * 0.9);
  return mix(c, vec3f(0.085, 0.120, 0.225), nuit);
}
fn ciel(d: vec3f, px: vec2f) -> vec3f {
  let L = N.astre.xyz; let nuit = V.soleil.w; let h = max(d.z, 0.0);
  let haut = mix(mix(vec3f(0.42, 0.655, 0.905), vec3f(0.135, 0.355, 0.70), smoothstep(0.12, 0.75, h)), vec3f(0.018, 0.030, 0.085), nuit);
  var c = mix(horizon(d), haut, (1.0 - exp(-h * 6.5)) * (1.0 - 0.85 * V.meteo.x * (1.0 - nuit)));
  // Des cirrus étirés par le vent d'altitude.
  let q = d.xy / (h + 0.12); let voile = textureSampleLevel(bruit, rep, vec2f(q.x * 0.055 + q.y * 0.02, q.y * 0.20 - q.x * 0.05), 1.0).b;
  c = mix(c, mix(vec3f(1.0), vec3f(0.13, 0.17, 0.29), nuit), smoothstep(0.52, 0.86, voile) * smoothstep(0.02, 0.25, h) * 0.55 * (1.0 - V.meteo.x));
  let s = dot(d, L);
  if (nuit < 0.5) { c += vec3f(1.0, 0.90, 0.72) * (0.22 * pow(max(s, 0.0), 24.0) + smoothstep(0.99955, 0.99975, s)) * (1.0 - V.meteo.x); }
  else {
    let g = floor(normalize(d) * 260.0); let e = hache(u32(g.x + 300.0) + 601u * u32(g.y + 300.0) + 361201u * u32(g.z + 300.0));
    c += vec3f(0.8, 0.87, 1.0) * step(0.9972, e) * smoothstep(0.03, 0.3, h) * fract(e * 5113.0) * (1.0 - V.meteo.x);
    c += vec3f(0.95, 0.95, 0.88) * (smoothstep(0.99982, 0.99989, s) + 0.16 * pow(max(s, 0.0), 260.0)) * (1.0 - V.meteo.x);
  }
  return c + (hache(u32(px.x) + 4096u * u32(px.y)) - 0.5) / 255.0;
}

const ETAGES = ${ETAGES};
/** Le plus fin des étages du champ qui contient le point. */
fn etage(p: vec2f) -> i32 {
  for (var k = 0; k < ${ETAGES - 1}; k++) { let e = N.etages[k]; let c = 0.5 * e.z * N.champ.x; if (e.w > 0.5 && all(abs(p - e.xy - c) < vec2f(c * 0.985))) { return k; } }
  return ${ETAGES - 1};
}
/** Les pentes à avalanche, aux couleurs de la carte officielle : jaune 30°, orange 35°, rouge 40°, violet 45°. */
fn avalanche(deg: f32) -> vec4f {
  var c = mix(vec3f(1.0, 0.87, 0.16), vec3f(1.0, 0.55, 0.05), smoothstep(34.6, 35.4, deg));
  c = mix(c, vec3f(0.90, 0.13, 0.13), smoothstep(39.6, 40.4, deg)); c = mix(c, vec3f(0.52, 0.20, 0.68), smoothstep(44.6, 45.4, deg));
  return vec4f(c, smoothstep(29.6, 30.4, deg));
}

/** Le sol vu au texel t de la carte, à la distance z le long du regard. */
fn sol(px: vec2f, t: vec2i, z: f32) -> vec3f {
  let rel = rayon(px) * z; let p = rel - V.ancre.xyz; let dist = length(rel); let dir = rel / dist; let L = N.astre.xyz; let nuit = V.soleil.w;
  let uv = (p.xy - N.relief.xy) * N.relief.zw; let ici = f32(all(uv > vec2f(0.0)) && all(uv < vec2f(1.0))); let dans = f32(all(p.xy > vec2f(0.0)) && all(p.xy < V.station.xy));
  let om = mix(vec2f(1.0, 0.5), textureSampleLevel(ombre, bord, uv, 0.0).xy, ici);

  // ---- la pente : celle de la maille de près, celle du relief au loin (sans marche ni couture)
  let b0 = textureLoad(brute, t, 0); let pt = textureSampleLevel(pente, bord, uv, 0.0);
  let nxy = pt.xy * 2.0 - 1.0; let nr = vec3f(nxy, sqrt(max(1.0 - dot(nxy, nxy), 0.0)));
  let nm = normalize(b0.xyz * 2.0 - 1.0); let pxm = z * V.divers.y;
  var n = mix(nm, nr, ici * mix(0.82, 1.0, smoothstep(300.0, 1100.0, z))); let raide = n.z / length(n);
  let creux = mix(0.9, pt.z, ici);

  // ---- le champ des pistes
  let k = etage(p.xy); let E = N.etages[k]; let uc = (p.xy - E.xy) / (E.z * N.champ.x);
  var M = textureSampleLevel(mesure, bord, uc, k, 0.0); var T = textureSampleLevel(teinte, bord, uc, k, 0.0);
  // Près du bord d'un étage, le suivant prend le relais en fondu.
  let fuite = smoothstep(0.40, 0.49, max(abs(uc.x - 0.5), abs(uc.y - 0.5)));
  if (fuite > 0.0 && k < ETAGES - 1) {
    let e2 = N.etages[select(ETAGES - 1, k + 1, N.etages[k + 1].w > 0.5)]; let u2 = (p.xy - e2.xy) / (e2.z * N.champ.x); let k2 = select(ETAGES - 1, k + 1, N.etages[k + 1].w > 0.5);
    M = vec4f(mix(M.xy, textureSampleLevel(mesure, bord, u2, k2, 0.0).xy, fuite), M.zw); T = mix(T, textureSampleLevel(teinte, bord, u2, k2, 0.0), fuite);
  }
  // Entre la piste choisie et ses voisines, le champ saute : ce texel de couture ne dit rien, il reste blanc.
  let couture = f32(V.choix.z >= 0.0 && T.a > 0.04 && T.a < 0.96);
  let e = M.x + 1e3 * (1.0 - dans) + 60.0 * couture; let lampes = smoothstep(46.0, 54.0, M.y); let w = M.y - 60.0 * step(67.0, M.y);
  // Taille d'un pixel sur la neige : moyenne pour les épaisseurs, en travers du bord pour son lissage.
  let face = clamp(-dot(dir, nr), 0.12, 1.0); let fw = pxm / sqrt(face); let penteBord = fwidth(M.x); let fl = clamp(penteBord, 0.7 * pxm, 1.3 * pxm / face);
  // L'axe n'a de sens que sur un trait, et pas là où le filtrage mélange deux traces (l'abscisse y saute).
  let force = length(M.zw); let net = 1.0 - smoothstep(0.45, 0.75, (fwidth(M.z) + fwidth(M.w)) * face * E.z / pxm); let sur = force > 0.97 && fwidth(M.y) < 0.02; let axe = (force - 1.0) * 32.0;
  let large = smoothstep(6.0, 7.5, w); let damee = large * (1.0 - smoothstep(-2.0, 0.8, e));

  // ---- le modelé : congères et rides de vent, effacées sur une piste et au loin
  let base = log2(max(pxm, 1e-3) * 256.0);
  let s1 = textureSampleLevel(bruit, rep, p.xy / 128.0, max(base - 7.0, 0.0)); // Rides de 17 m de près ; au loin la même lecture sert à de grandes plaques, pour que le motif ne se répète pas à vue d'œil.
  let grand = step(2600.0, z); let s2 = textureSampleLevel(bruit, rep, vec2f(p.x * 0.8 + p.y * 0.6, p.y * mix(1.7, 0.8, grand) - p.x * mix(1.3, 0.6, grand)) / mix(17.0, 2300.0, grand), max(base - mix(3.6, 11.0, grand), 0.0));
  let part1 = 1.0 - smoothstep(3500.0, 9000.0, z); let part2 = abs(smoothstep(1500.0, 2600.0, z) - 1.0) * (1.0 - grand); let part3 = grand * smoothstep(2600.0, 6000.0, z);
  let libre = 1.0 - 0.9 * damee;
  n = normalize(n + vec3f((s1.rg - 0.5) * 0.42 * part1 + (s2.rg - 0.5) * 0.30 * part2, 0.0) * libre);

  let soleil = om.x * b0.a; var jour = direct(n, L) * soleil;
  let arbres = textureSampleLevel(bois, bord, p.xy * N.champ.y, 0.0).x * dans;
  // ---- velours côtelé : des stries le long du bord, et les passages de la dameuse, une fois clairs, une fois sombres
  let strie = damee * (1.0 - smoothstep(0.07, 0.20, fl)) * smoothstep(0.45, 0.85, penteBord / pxm); let passage = damee * (1.0 - smoothstep(1.2, 3.2, fw));
  jour *= 1.0 + strie * 0.13 * sin(e * 20.944) + passage * 0.045 * sin(e * 1.2566);
  var c = neige(clamp(jour, 0.0, 1.0), smoothstep(0.30, 0.98, creux) * (0.97 + 0.06 * s1.b), L, nuit);
  // Une corniche accroche la lumière ; un creux se bleute.
  let crete = om.y - 0.5; c *= 1.0 + min(crete, 0.0) * 0.35; c += soleilCouleur(L, nuit) * max(crete, 0.0) * 0.30 * (0.3 + 0.7 * soleil);
  c = mix(c, c * mix(vec3f(0.47, 0.565, 0.60), vec3f(0.70), nuit), arbres * 0.72);

  // ---- le rocher, là où la neige ne tient pas
  let nu = smoothstep(mix(0.745, 0.71, part3), mix(0.60, 0.645, part3), raide - 0.10 * (1.0 - ici) * smoothstep(3000.0, 12000.0, z) + (s1.b - 0.5) * 0.30 * part1 + (s2.b - 0.5) * (0.12 * part2 + 0.22 * part3) + arbres * 0.10) * (1.0 - damee);
  if (nu > 0.01) {
    let long = dot(p.xy, normalize(vec2f(-nr.y, nr.x) + 1e-4)); let coule = dot(p.xy, vec2f(0.73, 0.68));
    let r1 = textureSampleLevel(bruit, rep, vec2f(coule / 210.0, p.z / 74.0), max(base - 6.2, 0.0)); let r2 = textureSampleLevel(bruit, rep, vec2f(coule / 46.0, p.z / 150.0 + long * 1e-4), max(base - 5.5, 0.0));
    let roche = mix(vec3f(0.27, 0.265, 0.29), vec3f(0.47, 0.435, 0.405), smoothstep(0.25, 0.75, r1.b)) * (0.72 + 0.56 * r2.b);
    let lum = mix(ombreCouleur(L, nuit) * 0.95, soleilCouleur(L, nuit) * 1.5, clamp(direct(normalize(n + vec3f((r2.rg - 0.5) * 0.9, 0.0)), L) * soleil, 0.0, 1.0));
    // Des vires enneigées restent accrochées.
    c = mix(c, roche * lum, nu * smoothstep(0.66, 0.40, r1.b * 0.6 + r2.b * 0.4 - nu * 0.22));
  }
  // ---- le scintillement, à portée de main
  if (z < 90.0 && nuit < 0.5) { let g = floor(p.xy * 45.0); let q = hache(u32(i32(g.x)) + 7919u * u32(i32(g.y))); c += vec3f(1.0, 0.98, 0.94) * step(0.9965, fract(q + dot(dir, vec3f(3.1, 2.7, 4.3)) * 0.6)) * soleil * 0.5 * (1.0 - smoothstep(20.0, 90.0, z)); }

  if (V.meteo.w > 0.5) { let a = avalanche(acos(clamp(nr.z, 0.0, 1.0)) * 57.29578); c = mix(c, a.rgb * (0.55 + 0.5 * dot(c, vec3f(0.333))), a.a * 0.62 * ici * (1.0 - damee)); }

  // ---- la piste : un aplat léger et deux bords de près, un trait franc cerné de blanc au loin
  let dpr = V.ecran.z; let choisie = smoothstep(0.72, 0.98, T.a); let vive = smoothstep(0.12, 0.42, T.a);
  let fin = mix(0.75, 1.35, large) * (1.0 + 0.55 * choisie) * dpr; let demi = w / fw;
  let gros = max(fin - demi, 0.0) * fw; let q = (e - gros) / fl; let mince = fl / fw;
  let dedans = clamp(0.5 - q, 0.0, 1.0);
  if (q * mince < 5.0 * dpr) {
    // La même bascule pour toutes, large ou étroite : le recul seul la décide.
    let pres = smoothstep(4.5 * dpr, 10.0 * dpr, 14.0 / fw) * large; let ruban = clamp(q + max(1.0 / fw, mix(1.35, 2.3, choisie) * dpr) / mince + 0.5, 0.0, 1.0) * dedans;
    var a = max(ruban, dedans * mix(1.0, mix(0.13, 0.34, smoothstep(0.4, 3.0, fw)) + 0.14 * choisie, pres));
    // Les traces qui ne sont pas des pistes de descente : pointillé (rando), points (raquettes), deux rails (fond).
    let ph = atan2(M.w, M.z);
    if (sur && w < 9.0) {
      let bat = cos(ph * 4.0); let af = clamp(26.0 * fw / E.z / 32.0, 0.04, 0.9);
      let coupe = select(select(1.0, smoothstep(-af, af, bat), w < 1.25 || abs(w - 8.0) < 0.4), smoothstep(-af, af, cos(ph * 8.0) - 0.25), abs(w - 1.5) < 0.24);
      let rails = 1.0 - smoothstep(0.35, 0.75, abs(axe - 1.3)); a *= coupe * select(1.0, mix(1.0, 0.25 + rails, smoothstep(3.0, 9.0, demi)), abs(w - 3.5) < 0.6);
    }
    let couleur = mix(mix(vec3f(0.52, 0.58, 0.68), T.rgb, 0.35 + 0.65 * vive) * (1.0 - 0.38 * nuit * (1.0 - choisie)), T.rgb * mix(0.62 + 0.42 * clamp(jour, 0.0, 1.0), 0.75, nuit), pres);
    let lisere = clamp(1.3 * dpr * (1.0 + choisie) / mince + 0.5 - q, 0.0, 1.0) * (1.0 - pres);
    c = mix(c, mix(vec3f(1.0), vec3f(0.36, 0.44, 0.62), nuit * (1.0 - choisie)), lisere * mix(0.35, 0.92, vive) * mix(0.55, 1.0, large));
    // Les projecteurs d'une piste éclairée.
    c += vec3f(1.0, 0.78, 0.46) * nuit * lampes * (1.0 - smoothstep(-2.0, 9.0, e)) * 0.50;
    c = mix(c, couleur, a * mix(0.42, 0.97, vive));
    // Les chevrons, dans le sens de la descente.
    if (sur && large > 0.5 && demi > 3.0 * dpr) {
      let g = E.z * 32.0 / 48.0; let u = (fract(ph / 6.2831853 - N.champ.z + 1.0) - 0.5) * 48.0 + axe / g * 1.05; let lw = fw / g;
      let barre = clamp(0.5 - (abs(u) - 1.0) / lw, 0.0, 1.0) * clamp(0.5 - (axe / g - min(3.6, w * 0.62 / g)) / lw, 0.0, 1.0);
      c = mix(c, mix(T.rgb, vec3f(1.0), choisie * (1.0 - pres)), barre * net * select(0.0, mix(0.55, 0.95, choisie), k == 0 || choisie > 0.5) * vive * (1.0 - smoothstep(0.5, 1.2, lw)));
    }
  }
  return mix(c, horizon(dir), brume(dist, length(rel.xy), p.z));
}

fn objet(d: vec2u) -> bool { let c = d.y & 255u; return d.x != 0u && c != 2u; }
/** L'air entre l'œil et un point : léger sur le domaine quel que soit le recul, épais aux derniers sommets, moins en altitude. */
fn brume(dist: f32, plat: f32, z: f32) -> f32 {
  let r = max(24000.0, 3.4 * V.divers.x) * mix(1.0, 0.10, V.meteo.x);
  return max(1.0 - exp(-pow(dist / r, 1.5) * mix(1.12, 0.72, smoothstep(800.0, 3000.0, z))), smoothstep(0.82, 0.99, plat / N.astre.w));
}
@fragment fn fs(@builtin(position) f: vec4f) -> @location(0) vec4f {
  let px = f.xy; let t = texelCarte(px); let d = textureLoad(scene, t, 0).xy;
  // Ce que la page a posé à plat sur la carte (tracé, mesure) reste tel quel.
  if ((d.y & 0x1000000u) != 0u) { return vec4f(0.0); }
  // Le bord d'un sapin, d'un toit : la part qu'il couvre, d'après les voisins ; fond est le pixel de neige à côté.
  var fond = t; var df = d; var objetT = t; var part = 0.0; let est = objet(d);
  if (est) { part = 1.0; }
  if (V.divers.z > 0.5) {
    for (var i = 0; i < 4; i++) {
      let q = t + array<vec2i, 4>(vec2i(0, 1), vec2i(-1, 0), vec2i(1, 0), vec2i(0, -1))[i]; let v = textureLoad(scene, q, 0).xy; let o = objet(v);
      if (est && !o) { part -= 0.19; fond = q; df = v; } else if (!est && o && (d.x == 0u || bitcast<f32>(v.x) < bitcast<f32>(d.x))) { part += 0.19; objetT = q; }
    }
  }
  var c = vec3f(0.0);
  if (part < 0.99) { if (df.x == 0u) { c = ciel(normalize(rayon(px)), px); } else { c = sol(px, fond, bitcast<f32>(df.x)); } }
  if (part > 0.01) {
    let o = textureLoad(scene, objetT, 0).xy; let rel = rayon(px) * bitcast<f32>(o.x); var a = textureLoad(brute, objetT, 0).rgb;
    if ((o.y & 255u) != 5u) { let uv = (rel.xy - V.ancre.xy - N.relief.xy) * N.relief.zw; a *= mix(vec3f(0.60, 0.68, 0.86), vec3f(1.0), max(textureSampleLevel(ombre, bord, uv, 0.0).x, V.soleil.w)); }
    c = mix(c, mix(a, horizon(normalize(rel)), brume(length(rel), length(rel.xy), rel.z - V.ancre.z)), part);
  }
  return vec4f(c + (hache(u32(px.x) + 4096u * u32(px.y)) - 0.5) / 255.0, 1.0);
}
`;
