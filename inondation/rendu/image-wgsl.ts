// L'image de l'orage, en un seul passage plein écran. Pour chaque pixel, la carte dit QUEL point elle montre
// (distance et classe) et de quelle couleur ; on remonte le regard depuis ce point jusqu'à la surface de l'eau.
//
// Pourquoi pas un maillage d'eau : le relief de la carte change de finesse avec la distance (jusqu'à plusieurs
// mètres d'écart au loin), et deux surfaces presque confondues scintillent. Ici la carte ne sert qu'à CACHER ; la
// présence de l'eau, son épaisseur et son rivage ne viennent que du calcul. Rien à départager, donc rien ne tremble,
// et la pellicule d'un millimètre sur une rue est la même matière que la rivière, en plus mince.
//
// Sortie : la couleur voulue C est rendue comme « ce qui est déjà à l'écran » × k + un reste, avec k le plus grand
// possible. Les noms de la carte, dessinés après sa couleur, restent donc lisibles à travers l'eau.

import { ETALON, OMBRE } from './theme';
import { VUE_WGSL } from './moteur';

/** Ciel, trame et brume : partagé avec la pluie. Demande `trame` et `rep` (sampler répété). */
export const CIEL_WGSL = /* wgsl */ `
fn lin(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }
fn enc(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.2)); }
/** Le ciel dans une direction (couleurs d'écran) ; flou : réductions sautées, pour un reflet sur l'eau agitée. */
fn ciel(r: vec3f, flou: f32) -> vec3f {
  let t = V.avant.w;
  let h = max(r.z, 0.0);
  let p = r.xy / (h + 0.16);
  let loin = log2(1.0 / (h + 0.16)) + flou;
  let a = textureSampleLevel(trame, rep, p * 0.055 + vec2f(t * 0.0011, t * 0.0004), loin).b;
  let b = textureSampleLevel(trame, rep, p * 0.19 + vec2f(-t * 0.0016, t * 0.0021), loin + 1.0).b;
  let dens = smoothstep(0.34, 0.74, 0.62 * a + 0.38 * b);
  let couvert = V.meteo.y;
  let clair = mix(vec3f(0.70, 0.735, 0.76), vec3f(0.46, 0.53, 0.60), smoothstep(0.0, 0.45, h)) + vec3f(0.16, 0.155, 0.14) * (1.0 - dens) * smoothstep(0.02, 0.3, h);
  let noir = mix(vec3f(0.415, 0.445, 0.47), vec3f(0.235, 0.265, 0.295), smoothstep(0.0, 0.42, h));
  var c = mix(clair, noir * mix(1.28, 0.74, dens), 0.25 + 0.75 * couvert);
  // Sous un ciel bas, une bande plus claire à l'horizon.
  c += vec3f(0.115, 0.112, 0.10) * exp(-h * 11.0);
  return c;
}
/** La couleur du lointain : ce que la brume montre. */
fn lointain(dir: vec3f) -> vec3f { return ciel(normalize(vec3f(dir.xy, 0.02 * length(dir.xy) + 1e-4)), 3.0); }
/** Hors de la zone, et sous l'horizon : la mer de nuages où flotte la maquette. Ne dépend que du regard. */
fn nuee(dir: vec3f) -> vec3f {
  let c = lointain(dir) * 0.96;
  if (dir.z >= 0.0) { return c; }
  let p = dir.xy * (V.grille.z / min(dir.z, -0.03)) - V.grille.xy; let t = V.avant.w;
  let n = 0.62 * textureSampleLevel(trame, rep, p / 2600.0 + vec2f(t * 0.0009, 0.0), 1.5).b + 0.38 * textureSampleLevel(trame, rep, p / 760.0 + vec2f(t * 0.002, -t * 0.0012), 2.0).b;
  return c * mix(1.0, 0.44 + 0.62 * n, smoothstep(0.0, 0.5, -dir.z));
}
/** La lumière du jour, qui baisse avec les nuages. */
fn jour() -> f32 { return mix(1.08, 0.95, V.meteo.y); }
`;

export const IMAGE_WGSL = /* wgsl */ `${VUE_WGSL}${ETALON}${CIEL_WGSL}
@group(1) @binding(0) var couleurs: texture_2d<f32>;   // la carte, avant son étalonnage
@group(1) @binding(1) var trame: texture_2d<f32>;
@group(1) @binding(2) var rep: sampler;
@group(2) @binding(0) var surface: texture_2d<f32>;
@group(2) @binding(1) var champ: texture_2d<f32>;
@group(2) @binding(2) var pente: texture_2d<f32>;
@group(2) @binding(3) var memoire: texture_2d<f32>;
@group(2) @binding(4) var officiel: texture_2d<f32>;
@group(2) @binding(5) var bord: sampler;
@group(2) @binding(6) var matiere: texture_2d<f32>;
@group(2) @binding(7) var<uniform> paliers: array<vec4f, 24>;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0); }

fn min3(c: vec3f) -> f32 { return min(c.x, min(c.y, c.z)); }
fn carte(px: vec2f) -> vec3f { return inEtalon(textureLoad(couleurs, texelCarte(px), 0).rgb); }
/** Spline cubique en quatre lectures filtrées : ni facettes, ni escalier au rivage. g en cases. */
fn doux(t: texture_2d<f32>, g: vec2f) -> vec4f {
  let n = V.dims.y;
  let p = g - 0.5; let i = floor(p); let f = p - i; let e = 1.0 - f;
  let w0 = e * e * e / 6.0; let w1 = (4.0 - 3.0 * f * f * (2.0 - f)) / 6.0; let w3 = f * f * f / 6.0; let w2 = 1.0 - w0 - w1 - w3;
  let g0 = w0 + w1; let g1 = w2 + w3;
  let a = (i - 0.5 + w1 / g0) / n; let b = (i + 1.5 + w3 / g1) / n;
  return (textureSampleLevel(t, bord, a, 0.0) * g0.x + textureSampleLevel(t, bord, vec2f(b.x, a.y), 0.0) * g1.x) * g0.y
       + (textureSampleLevel(t, bord, vec2f(a.x, b.y), 0.0) * g0.x + textureSampleLevel(t, bord, b, 0.0) * g1.x) * g1.y;
}
fn niveau(g: vec2f) -> f32 {
  let p = g - 0.5; let i = vec2i(floor(p)); let f = fract(p); let m = vec2i(i32(V.dims.y) - 1);
  let a = textureLoad(surface, clamp(i, vec2i(0), m), 0).x; let b = textureLoad(surface, clamp(i + vec2i(1, 0), vec2i(0), m), 0).x;
  let c = textureLoad(surface, clamp(i + vec2i(0, 1), vec2i(0), m), 0).x; let d = textureLoad(surface, clamp(i + 1, vec2i(0), m), 0).x;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

/**
 * Le sol, peint d'après sa nature. Les quatre cases voisines sont mêlées, la plus proche pesant bien plus que son
 * dû : des bords francs et ronds, un peu irréguliers, et non les carrés de la grille. alpha : rudesse.
 */
fn terre(p: vec2f, px: f32) -> vec4f {
  let bas = log2(max(px, 1e-3) * 256.0);
  let s1 = textureSampleLevel(trame, rep, p / 29.0, max(bas - 4.86, 0.0)); let s2 = textureSampleLevel(trame, rep, p / 6.7, max(bas - 2.74, 0.0));
  let g = p / V.grille.w + (s1.xy - 0.5) * 1.5 + (s2.xy - 0.5) * 0.35 - 0.5;
  let i = vec2i(floor(g)); let f = fract(g); let m = vec2i(i32(V.dims.y) - 1); let o = vec2i(0);
  var w = vec4f((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y); w *= w * w; w /= dot(w, vec4f(1.0));
  var c = w.x * textureLoad(matiere, clamp(i, o, m), 0) + w.y * textureLoad(matiere, clamp(i + vec2i(1, 0), o, m), 0) + w.z * textureLoad(matiere, clamp(i + vec2i(0, 1), o, m), 0) + w.w * textureLoad(matiere, clamp(i + 1, o, m), 0);
  let grain = (s1.b - 0.5) * 0.7 + (s2.b - 0.5) * 0.8;
  return vec4f(c.rgb * (1.0 + grain * (0.10 + 0.42 * c.a)), c.a);
}

struct Rides { pente: vec2f, mousse: f32 };
/** Les rides portées par le courant : deux phases qui se relaient, chacune repartant quand on ne la voit plus. */
fn rides(p: vec2f, u: vec2f, base: f32, force: f32) -> Rides {
  let t = V.avant.w; let T = 1.7;
  let v = length(u); let uu = u * min(1.0, 2.6 / max(v, 1e-3));
  var r: Rides; r.pente = vec2f(0.0); r.mousse = 0.0;
  for (var k = 0; k < 2; k++) {
    let x = t / T + 0.5 * f32(k); let ph = fract(x); let c = floor(x);
    let w = 1.0 - abs(2.0 * ph - 1.0);
    let q = p - uu * (ph - 0.5) * T;
    let d = vec2f(fract(c * 0.371), fract(c * 0.713));
    let s = textureSampleLevel(trame, rep, q / 6.4 + d, base - 2.68);
    let g = textureSampleLevel(trame, rep, vec2f(0.8 * q.x + 0.6 * q.y, 0.8 * q.y - 0.6 * q.x) / 23.0 + d.yx, base - 4.52);
    // La pente de la seconde lecture est tournée avec elle.
    let gp = g.xy - 0.5;
    r.pente += w * ((s.xy - 0.5) * 0.85 + vec2f(0.8 * gp.x - 0.6 * gp.y, 0.8 * gp.y + 0.6 * gp.x) * 1.0);
    r.mousse += w * (0.62 * textureSampleLevel(trame, rep, q / 3.1 + d, base - 1.63).a + 0.38 * g.a);
  }
  r.pente *= force;
  return r;
}
/** Les remous à l'échelle du regard : quelle que soit la distance, des bosses de quelques dizaines de pixels. */
fn remous(p: vec2f, u: vec2f, px: f32) -> vec2f {
  let x = log2(max(px * 150.0, 9.0)); let l = floor(x); let T = 2.6; let v = length(u); let uu = u * min(1.0, 3.0 / max(v, 1e-3)) * max(1.0, 9.0 * px);
  var s = vec2f(0.0);
  for (var e = 0; e < 2; e++) {
    let tuile = exp2(l + f32(e)); let we = select(1.0 - fract(x), fract(x), e == 1);
    for (var k = 0; k < 2; k++) {
      let ph = V.avant.w / T + 0.5 * f32(k); let w = 1.0 - abs(2.0 * fract(ph) - 1.0);
      let q = p - uu * (fract(ph) - 0.5) * T; let d = vec2f(fract(floor(ph) * 0.371), fract(floor(ph) * 0.713 + 0.37 * f32(e)));
      s += we * w * (textureSampleLevel(trame, rep, q / tuile + d, 1.5).xy - 0.5);
    }
  }
  return s;
}
/**
 * Les filets du courant : un bruit moyenné LE LONG de l'écoulement. Sa trame suit la taille du pixel, si bien
 * qu'on lit le sens de l'eau d'aussi loin que l'on regarde. Rend 0 à 1, moyenne 0,5.
 */
fn filets(p: vec2f, u: vec2f, px: f32) -> f32 {
  let v = length(u);
  if (v < 0.004) { return 0.5; }
  let dir = u / v; let T = 2.2;
  let x = log2(max(px * 110.0, 2.2)); let l = floor(x);
  let vite = pow(v, 0.6) * max(0.8, 16.0 * px);
  var s = 0.0;
  for (var e = 0; e < 2; e++) {
    let tuile = exp2(l + f32(e)); let we = select(1.0 - fract(x), fract(x), e == 1);
    for (var k = 0; k < 2; k++) {
      let ph = V.avant.w / T + 0.5 * f32(k); let w = 1.0 - abs(2.0 * fract(ph) - 1.0);
      let q = p - dir * (fract(ph) - 0.5) * T * vite; let d = vec2f(fract(floor(ph) * 0.371), fract(floor(ph) * 0.713 + 0.37 * f32(e)));
      for (var i = -2; i <= 2; i++) { s += we * w * 0.2 * textureSampleLevel(trame, rep, (q + dir * f32(i) * tuile * 0.045) / tuile + d, 1.0).b; }
    }
  }
  return clamp((s - 0.5) * 2.4 + 0.5, 0.0, 1.0);
}
/** Les ronds de la pluie : des anneaux qui s'ouvrent, un par maille et par tour. */
fn ronds(p: vec2f, cote: f32, graine: f32) -> vec2f {
  let q = p / cote; let i = floor(q);
  let h = fract(sin(dot(i, vec2f(127.1, 311.7)) + graine) * 43758.5453);
  let t = V.avant.w * 1.5 + h * 7.0; let c = floor(t); let a = fract(t);
  let h2 = fract(sin(vec2f(dot(i, vec2f(269.5, 183.3)) + c * 3.7, dot(i, vec2f(419.2, 371.9)) + c * 5.1)) * 43758.5453);
  let o = fract(q) - (0.25 + 0.5 * h2); let r = length(o);
  let x = (r - a * 0.42) * 26.0;
  return o / max(r, 1e-3) * sin(x) * exp(-x * x * 0.25) * (1.0 - a) * (1.0 - a);
}

/** Le reflet des maisons : le rayon réfléchi est suivi dans la profondeur de la carte. alpha : trouvé. */
fn reflet(o: vec3f, r: vec3f, px: vec2f) -> vec4f {
  let bruit = fract(52.9829189 * fract(dot(floor(px), vec2f(0.06711056, 0.00583715))));
  var t = 0.6 + 0.012 * length(o); var pas = t * 0.55; t += pas * bruit * 0.5 * (1.0 - smoothstep(60.0, 200.0, length(o))); var ta = 0.0;
  for (var k = 0; k < 26; k++) {
    let q = o + r * t; let c = V.vp * vec4f(q, 1.0);
    if (c.w < 0.1) { break; }
    let n = c.xy / c.w;
    if (abs(n.x) > 1.0 || abs(n.y) > 1.0) { break; }
    let s = vec2f(n.x * 0.5 + 0.5, 0.5 - n.y * 0.5) * V.ecran.xy;
    let d = profondeur(s);
    if (c.w > d + 0.02 * pas && c.w - d < 1.5 + 1.6 * pas) {
      var a = ta; var b = t; var fin = s;
      for (var j = 0; j < 4; j++) {
        let m = 0.5 * (a + b); let cm = V.vp * vec4f(o + r * m, 1.0); let nm = cm.xy / cm.w;
        fin = vec2f(nm.x * 0.5 + 0.5, 0.5 - nm.y * 0.5) * V.ecran.xy;
        if (cm.w > profondeur(fin)) { b = m; } else { a = m; }
      }
      // Le rayon est passé derrière une feuille ou un poteau : ce n'est pas lui qui se reflète.
      let ecart = abs((V.vp * vec4f(o + r * b, 1.0)).w - profondeur(fin));
      let e = smoothstep(vec2f(1.0), vec2f(0.86), abs(n));
      return vec4f(carte(fin), (1.0 - smoothstep(0.12, 0.5, ecart / (0.4 + pas))) * e.x * e.y * (1.0 - smoothstep(120.0, 400.0, t)));
    }
    ta = t; t += pas; pas *= 1.19;
  }
  return vec4f(0.0);
}

fn palier(vue: u32, x: f32, w: f32, fond: vec3f) -> vec3f {
  var c = fond; let b = (vue - 1u) * 8u;
  for (var i = 0u; i < 8u; i++) { let p = paliers[b + i]; if (p.w > 1e8) { break; } if (p.w < 0.0) { continue; } c = mix(c, p.rgb, smoothstep(p.w - w, p.w + w, x)); }
  return c;
}
/** Trait d'un pixel à distance d (m) d'une ligne, px = taille du pixel au sol. */
fn ligne(d: f32, large: f32, px: f32) -> f32 { return 1.0 - smoothstep(0.5 * large - 0.5, 0.5 * large + 0.6, abs(d) / px); }

/** Ce qu'il faut ajouter à l'écran pour y lire C, sachant que D y est déjà. */
fn coder(C: vec3f, D: vec3f, kmax: f32) -> vec4f { let k = clamp(min3(C / max(D, vec3f(0.004))), 0.0, kmax); return vec4f(max(C - k * D, vec3f(0.0)), 1.0 - k); }

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let px = pos.xy; let ray = rayon(px); let lr = length(ray); let dir = ray / lr;
  let grain = (fract(52.9829189 * fract(dot(floor(px), vec2f(0.06711056, 0.00583715)))) - 0.5) / 200.0;
  let v2 = (px / V.ecran.xy - 0.5); let vignette = 1.0 - 0.20 * smoothstep(0.16, 0.62, dot(v2, v2)) * (1.0 - V.options.y);
  let pluie = clamp(V.meteo.x / 60.0, 0.0, 1.5);
  // Le voile : des rideaux de pluie qui passent dans le lointain.
  let az = atan2(dir.x, dir.y) * 1.2732;
  let rideau = textureSampleLevel(trame, rep, vec2f(az * 0.75 + V.avant.w * 0.006, dir.z * 0.22 + V.avant.w * 0.012), 3.5).b;
  let raie = textureSampleLevel(trame, rep, vec2f(az * 5.0 + dir.z * 0.6, dir.z * 0.30 + V.avant.w * 0.22), 0.0).b;
  let voile = (0.55 + 0.9 * smoothstep(0.15, 0.95, rideau)) * (0.88 + 0.24 * raie);

  let brut = textureLoad(scene, texelCarte(px), 0);
  if (brut.x == 0u) {
    let base = inCielBase(dir);
    var c = ciel(dir, 0.0);
    c = mix(c, lointain(dir) * 0.94, clamp(pluie * 0.95 * voile * exp(-max(dir.z, 0.0) * 5.0), 0.0, 0.9));
    c = mix(c, nuee(dir), exp(-max(dir.z, 0.0) * 22.0));
    c = mix(c, vec3f(0.86, 0.88, 0.90), mix(1.0, 0.88, smoothstep(0.0, 0.12, dir.z)) * V.options.y);
    return coder(c * vignette + grain, base, select(0.4, 0.0, dir.z < 0.0));
  }
  let d = bitcast<f32>(brut.x); let classe = brut.y & 255u;
  let P = ray * d;
  let D0 = carte(px);
  let relief = classe == 2u; let sol = relief || classe == 11u;
  let analyse = V.options.y; let vue = u32(V.options.x + 0.5);

  let ground = V.air.w * d / max(-dir.z, 0.16) * 0.7 + V.air.w * d * 0.3;   // un pixel, posé au sol (m)
  let L = V.dims.x; let charge = V.dims.w > 0.5;
  var q = P.xy - V.grille.xy; let zl = P.z - V.grille.z;
  var dansZone = charge && all(q > vec2f(0.0)) && all(q < vec2f(L));

  // Le relief n'arrive qu'en gris : lui donner sa terre, et ses courbes de niveau.
  var peint = vec3f(1.0); var A0 = D0; var courbe = 0.0;
  if (relief) {
    let ombre = textureLoad(couleurs, texelCarte(px), 0).g / ${OMBRE.toFixed(2)};
    let hors = vec3f(0.46, 0.465, 0.445);
    let t = select(vec4f(hors, 0.4), terre(clamp(q, vec2f(0.0), vec2f(L)), ground), charge);
    A0 = inEtalon(mix(t.rgb, hors, clamp(max(max(-q.x, q.x - L), max(-q.y, q.y - L)) / 60.0, 0.0, 1.0)) * ombre);
    peint = A0 / max(D0, vec3f(0.01));
    let dx = profondeur(px + vec2f(1.0, 0.0)); let dy = profondeur(px + vec2f(0.0, 1.0));
    let gz = length(vec2f((rayon(px + vec2f(1.0, 0.0)) * dx).z, (rayon(px + vec2f(0.0, 1.0)) * dy).z) - P.z);
    let z = zl + V.options.w;
    let fin = abs(fract(z / 2.0 - 0.5) - 0.5) * 2.0 / max(gz, 1e-4); let gros = abs(fract(z / 10.0 - 0.5) - 0.5) * 10.0 / max(gz, 1e-4);
    courbe = max(0.45 * (1.0 - smoothstep(0.3, 1.1, fin)) * smoothstep(5.0, 14.0, 2.0 / max(gz, 1e-4)), (1.0 - smoothstep(0.4, 1.4, gros)) * smoothstep(6.0, 16.0, 10.0 / max(gz, 1e-4))) * smoothstep(0.002, 0.012, gz / ground);
  }

  // Le temps qu'il fait : lumière basse, tout est mouillé et fonce.
  var C = A0 * jour();
  let mouille = V.meteo.z * select(0.55, 1.0, sol);
  // La terre boit et fonce par plaques ; le reste ne fait que luire.
  let plaques = select(0.5, textureSampleLevel(trame, rep, (P.xy - V.grille.xy) / 47.0, max(log2(ground * 5.4), 0.0)).b, relief);
  C *= mix(vec3f(1.0), select(vec3f(0.86, 0.87, 0.89), vec3f(0.70, 0.715, 0.74), relief), clamp(mouille * (0.55 + 0.9 * plaques), 0.0, 1.0));
  C = mix(C, vec3f(0.82, 0.83, 0.80), 0.20 * courbe * (1.0 - analyse));
  if (classe == 11u && dir.z < -0.01) {
    // L'enrobé mouillé renvoie le ciel, surtout en vue rasante.
    let f = 0.05 + 0.75 * pow(1.0 - clamp(-dir.z, 0.0, 1.0), 4.0);
    C = mix(C, ciel(vec3f(dir.xy, -dir.z), 3.5) * jour(), f * 0.75 * V.meteo.z);
  }
  // Ce que la vue d'analyse laisse de la carte : un fond clair et sobre.
  let l0 = inLum(A0);
  C = mix(C, (mix(vec3f(l0), A0, 0.25) * 0.62 + select(0.36, 0.40, classe == 6u)) * (1.0 - 0.22 * courbe), analyse);

  var Q = P; var prof = d; var opaque = 0.0;

  // ------------------------------------------------ où est l'eau
  var h = -1.0; var u = vec2f(0.0); var memo = vec4f(0.0, 0.3, 0.0, 0.0); var g = q / V.grille.w; var pt = vec4f(0.0); var lit = 0.0;
  if (dansZone && dir.z < -0.002) {
    // Remonter le regard jusqu'au niveau de l'eau : elle est presque plate, trois pas suffisent.
    var dd = d;
    for (var k = 0; k < 3; k++) {
      let e = niveau(clamp((ray.xy * dd - V.grille.xy) / V.grille.w, vec2f(0.5), vec2f(V.dims.y - 0.5)));
      dd = min(d, (e + V.grille.z) / ray.z);
      if (dd < 0.05) { dd = d; break; }
    }
    let gq = (ray.xy * dd - V.grille.xy) / V.grille.w;
    let e = niveau(gq);
    // Au-dessus de l'eau d'ici : un toit, un mur, un arbre, un pont. Le sol de la carte, lui, est approché de loin.
    let marge = select(0.03 + 0.0004 * d, select(0.25 + 0.0012 * d, 0.35 + 0.0045 * d, classe == 2u), sol);
    let f = doux(champ, gq);
    // Dans le lit, le LiDAR a vu l'eau et non le fond : le relief de la carte y est toujours sous la nôtre.
    if (zl < e + marge + select(0.0, 4.0 * smoothstep(0.2, 0.6, f.w), relief)) {
      h = f.x; u = f.yz; lit = f.w;
      Q = ray * dd; prof = dd; g = gq; q = gq * V.grille.w;
      // Le relief approché de la carte peut boire une pellicule : seule l'eau profonde a besoin d'être devant.
      if (!sol && e < zl) { h = min(h, (e - zl) + 0.02); }
    }
    pt = doux(pente, g); memo = textureSampleLevel(memoire, bord, g / V.dims.y, 0.0);
  }
  let db = min(min(q.x, L - q.x), min(q.y, L - q.y));

  let bas = log2(max(ground, 1e-3) * 256.0);   // réduction de la trame : + log2(1 / tuile)
  let p = select(Q.xy + V.camera.xy, q, V.dims.w > 0.5);   // au sol : la trame ne glisse pas quand la caméra bouge
  let vm = length(u);
  let N0 = vec3f(0.0, 0.0, 1.0);

  // Ouvrages posés par l'utilisateur : la terre remuée.
  if (abs(memo.z) > 0.08 && h < 0.05 && sol) {
    let a = smoothstep(0.08, 0.3, abs(memo.z)); let strie = 0.5 + 0.5 * sin((p.x + p.y) * 2.2);
    C = mix(C, select(vec3f(0.27, 0.22, 0.17), vec3f(0.60, 0.50, 0.38) * (0.86 + 0.14 * strie), memo.z > 0.0), 0.8 * a);
  }

  if (analyse < 0.999 && h > 0.0002) {
    // -------------------------------------------- la matière de l'eau
    let cosv = clamp(-dir.z, 0.02, 1.0);
    let fil = filets(p, u, ground);
    // Un ruissellement ne couvre pas sa case : il se rassemble en filets et en flaques.
    let mince = 1.0 - smoothstep(0.025, 0.11, h);
    let creux = textureSampleLevel(trame, rep, p / 11.0, max(bas - 3.46, 0.0)).b;
    let debit = h * vm;
    let part = mix(1.0, smoothstep(0.40, 0.70, mix(creux, fil, 0.75 * smoothstep(0.02, 0.12, vm)) + 0.55 * smoothstep(-3.6, -1.5, log2(h * 10.0 + 1e-6) * 0.5) - 0.06), mince);
    let loin = smoothstep(0.12, 0.7, ground);
    let he = h * mix(1.0, 1.6 * part, mince);

    let pres = 1.0 - smoothstep(0.02, 0.09, ground);
    var force = 0.07 + 0.34 * smoothstep(0.05, 2.2, vm) + 0.10 * min(pluie, 1.0);
    force *= smoothstep(0.002, 0.25, he) * 0.75 + 0.25;
    let r = rides(p, u, bas, force);
    // De loin les rides se confondent : les remous prennent le relais, et l'eau garde du volume.
    let bosse = remous(p, u, ground) * (0.30 + 0.85 * smoothstep(0.1, 2.0, vm)) * smoothstep(0.05, 0.5, he) * mix(0.35, 1.0, loin) * mix(0.12, 1.0, smoothstep(0.12, 0.6, cosv));   // en rasant, le reflet se déchirerait
    var n2 = r.pente + bosse - pt.xy * 0.9;
    if (pres > 0.0 && V.meteo.x > 0.2) {
      let a = min(1.0, 0.35 + V.meteo.x / 40.0) * pres * 0.34 * smoothstep(0.001, 0.02, he);
      n2 += a * (ronds(p, 0.62, 1.0) + ronds(p + 0.31, 0.41, 5.0) * step(0.3, pluie) + ronds(p + 0.17, 0.33, 9.0) * step(0.6, pluie));
    }
    let N = normalize(vec3f(-n2, 1.0));

    // Ce qu'il y a dessous, dévié par la surface.
    let limon = clamp(memo.y, 0.0, 1.0);
    let trouble = mix(vec3f(1.9, 0.80, 0.74), vec3f(5.0, 6.2, 8.6), limon * limon * (3.0 - 2.0 * limon));
    let chemin = he / max(sqrt(1.0 - (1.0 - cosv * cosv) * 0.5653), 0.5) * 1.6;
    let T = exp(-trouble * chemin);
    var dessous = A0;
    if (he > 0.04 && min3(T) > 0.0 && T.x > 0.03) {
      let s = px + vec2f(dot(n2, V.droite.xy), -dot(n2, V.haut.xy)) * min(he, 0.8) * 0.8 / (V.air.w * prof);
      if (profondeur(s) > prof - 0.05) { dessous = carte(s) * peint; }
    }
    if (relief && lit > 0.05) {
      // Personne n'a vu le fond du lit : des galets et des bancs, imaginés.
      let banc = textureSampleLevel(trame, rep, p / 37.0, max(bas - 5.2, 0.0)).b; let galet = textureSampleLevel(trame, rep, p / 5.3, max(bas - 2.4, 0.0)).b;
      dessous = mix(dessous, vec3f(0.50, 0.485, 0.41) * (0.52 + 0.62 * banc + 0.30 * (galet - 0.5)), smoothstep(0.05, 0.6, lit));
    }
    let jl = lin(vec3f(jour())).x;
    let boue = mix(lin(vec3f(0.56, 0.475, 0.36)), lin(vec3f(0.475, 0.39, 0.29)), smoothstep(0.3, 2.5, h)) * (0.84 + 0.20 * fil + 0.14 * creux);
    let claire = lin(vec3f(0.085, 0.30, 0.345));
    let corps = mix(claire, boue, limon * limon * (3.0 - 2.0 * limon)) * jl * clamp(1.0 + 2.0 * dot(n2, vec2f(-0.62, 0.48)), 0.55, 1.6);
    let fondMouille = lin(dessous * jour()) * mix(1.0, 0.56, smoothstep(0.0003, 0.006, he));
    var eau = fondMouille * T + corps * (1.0 - T);

    // Le ciel et les façades qui s'y reflètent.
    let V3 = -dir; let ndv = clamp(dot(N, V3), 0.02, 1.0);
    // Le vent et les remous étalent le reflet du ciel par plaques, même vu d'en haut.
    let plaque = smoothstep(0.42, 0.72, textureSampleLevel(trame, rep, p / 74.0 + vec2f(V.avant.w * 0.004, 0.0), max(bas - 6.2, 0.0)).b + 0.7 * dot(n2, vec2f(0.45, 0.55)));
    let F = (0.04 + 0.96 * pow(1.0 - ndv, 4.2)) * mix(1.0, 0.78, smoothstep(0.1, 0.4, force)) + 0.12 * mince * (1.0 - loin) + mix(0.17, 0.11, limon) * plaque * (1.0 - mince);
    var R = reflect(dir, N); R.z = abs(R.z);
    var miroir = ciel(R, 1.5 + 4.0 * force);
    if (V.meteo.w > 0.5 && F > 0.055 && he > 0.004) {
      let s = reflet(Q + vec3f(0.0, 0.0, 0.03), normalize(vec3f(dir.xy - 2.0 * dot(dir, N) * N.xy * mix(0.14, 0.5, smoothstep(0.1, 0.5, cosv)), abs(dir.z) + 0.01)), px);
      // Au loin, un pixel couvre des mètres d'eau agitée : le reflet y serait en lambeaux, il se fond.
      miroir = mix(miroir, s.rgb * jour() * 0.92, s.a * mix(1.0, 0.35, smoothstep(120.0, 420.0, prof)));
    }
    eau = mix(eau, lin(miroir), F * smoothstep(0.0003, 0.004, he));

    // Le filet de ruissellement : vu d'en haut il ne reflète presque rien, mais c'est lui qu'on cherche.
    let force2 = smoothstep(-3.1, -1.5, log2(debit + 1e-9) * 0.30103);
    let nappe = mince * part * max(force2, 0.55 * smoothstep(0.012, 0.05, h));
    eau = mix(eau, lin(mix(vec3f(0.17, 0.235, 0.265), vec3f(0.36, 0.315, 0.25), 0.8 * limon * smoothstep(0.01, 0.06, h))) * jl, nappe * mix(0.22, 0.66, loin));
    let eclat = mince * smoothstep(0.56, 0.86, fil) * force2;
    eau = mix(eau, lin(vec3f(0.76, 0.82, 0.85)) * jl, mix(0.16, 0.78, loin) * eclat * smoothstep(0.03, 0.25, vm));

    // Écume : là où ça brasse, et un liseré qui bat au rivage.
    let rive = (1.0 - smoothstep(0.0, 0.10, h - 0.035 * sin(V.avant.w * 1.3 + 6.0 * creux))) * smoothstep(0.004, 0.03, h) * (1.0 - mince * 0.7) * smoothstep(0.05, 0.5, vm + 0.12);
    let e = clamp((memo.x * 0.9 + 0.42 * rive) * (0.35 + 1.1 * smoothstep(0.35, 0.8, fil)), 0.0, 0.8);
    // Le bord de l'eau, large d'un pixel et demi au moins : une ligne claire où ça file, sombre et mouillée ailleurs.
    let gh = length(vec2f(textureSampleLevel(champ, bord, (g + vec2f(1.0, 0.0)) / V.dims.y, 0.0).x, textureSampleLevel(champ, bord, (g + vec2f(0.0, 1.0)) / V.dims.y, 0.0).x) - textureSampleLevel(champ, bord, g / V.dims.y, 0.0).x) / V.grille.w;
    let auBord = (1.0 - smoothstep(0.6, 2.2, h / max(gh, 0.01) / max(ground, 0.22))) * smoothstep(0.004, 0.02, gh);
    eau = mix(eau, eau * 0.42, 0.7 * auBord * (1.0 - smoothstep(0.2, 1.0, vm)));
    eau = mix(eau, lin(vec3f(0.80, 0.775, 0.72)) * jl, auBord * smoothstep(0.25, 1.4, vm) * (0.30 + 0.5 * creux));
    let bulles = mix(0.62 * e * e, smoothstep(1.0 - e, 1.0 - e + 0.42, r.mousse), 1.0 - smoothstep(0.06, 0.35, ground));
    eau = mix(eau, lin(vec3f(0.86, 0.855, 0.83)) * jl, 0.75 * bulles * smoothstep(0.03, 0.12, h));

    // Le rivage : l'épaisseur s'annule d'elle-même ; il ne reste qu'à lisser le dernier pixel.
    let couvre = smoothstep(0.0002, 0.0012, h) * smoothstep(0.0, 1.5 * V.grille.w, db);
    C = mix(C, enc(eau), couvre * (1.0 - analyse));
    opaque = couvre * (1.0 - T.y) * (1.0 - analyse);
  }

  // ------------------------------------------------ les vues d'analyse, drapées
  let drape = sol || h > 0.0;
  if (analyse > 0.001 && drape && dansZone) {
    let pc = max(ground / V.grille.w, 0.02);
    var teinte = C; var a = 0.0; var x = 0.0; var ex = 0.0; var ey = 0.0;
    if (vue == 3u) {
      x = pt.z; ex = doux(pente, g + vec2f(1.0, 0.0)).z - x; ey = doux(pente, g + vec2f(0.0, 1.0)).z - x;
      let w = clamp(length(vec2f(ex, ey)) * pc * 0.7, 0.0004, 0.05);
      let c = palier(3u, x + 0.0005, w, vec3f(0.0));
      // Imperméable : gris, hachuré.
      let maille = exp2(ceil(log2(max(ground * 7.0, 1.0))));
      let hach = ligne((fract((p.x + p.y) * 0.7071 / maille) - 0.5) * maille, 1.4, ground);
      let imp = paliers[16].rgb * (1.0 - 0.22 * hach);
      teinte = mix(c, imp, smoothstep(0.35, 0.65, pt.w)); a = 0.84;
      // L'eau en surface, par-dessus : un voile et son rivage.
      if (h > 0.0) {
        let gh = length(vec2f(doux(champ, g + vec2f(1.0, 0.0)).x - h, doux(champ, g + vec2f(0.0, 1.0)).x - h));
        teinte = mix(teinte, vec3f(0.20, 0.26, 0.36), 0.55 * smoothstep(0.08, 0.14, h));
        teinte = mix(teinte, vec3f(0.10, 0.14, 0.22), 0.8 * ligne((h - 0.1) / max(gh / V.grille.w, 1e-4), 1.4, ground));
      }
    } else if (h > 0.0) {
      let k = select(0u, 1u, vue == 2u);
      x = select(h, vm, k == 1u);
      let e1 = doux(champ, g + vec2f(1.0, 0.0)); let e2 = doux(champ, g + vec2f(0.0, 1.0));
      ex = select(e1.x, length(e1.yz), k == 1u) - x; ey = select(e2.x, length(e2.yz), k == 1u) - x;
      let w = clamp(length(vec2f(ex, ey)) * pc * 0.7, 0.0005, 0.3);
      let s0 = paliers[k * 8u].w;
      x = select(x, x * smoothstep(0.003, 0.02, h), k == 1u);
      teinte = palier(k + 1u, x, w, paliers[k * 8u].rgb);
      a = smoothstep(s0 - w, s0 + w, x) * 0.93;
      // Le sens du courant reste visible sous l'aplat.
      teinte *= 1.0 + 0.13 * (filets(p, u, ground) - 0.5) * smoothstep(0.05, 0.4, vm);
    }
    C = mix(C, teinte, a * analyse); opaque = max(opaque, 0.7 * a * analyse);
  }

  // ------------------------------------------------ la zone inondable officielle
  if (V.options.z > 0.5 && dansZone && drape) {
    let f = doux(officiel, g).x;
    let gr = length(vec2f(doux(officiel, g + vec2f(1.0, 0.0)).x - f, doux(officiel, g + vec2f(0.0, 1.0)).x - f)) / V.grille.w;
    let dist = (f - 0.5) / max(gr, 1e-4);
    let maille = exp2(ceil(log2(max(ground * 9.0, 0.5))));
    let hach = ligne((fract((p.x - p.y) * 0.7071 / maille) - 0.5) * maille, 1.2, ground);
    let col = vec3f(0.98, 0.36, 0.60);
    C = mix(C, vec3f(0.07, 0.03, 0.06), 0.55 * ligne(dist, 4.6, ground) * step(1e-3, gr));
    C = mix(C, col, max(0.42 * hach * step(0.5, f), 0.95 * ligne(dist, 2.2, ground) * step(1e-3, gr)));
  }

  // ------------------------------------------------ le bord de la zone calculée
  if (V.dims.w > 0.5) {
    if (sol || h > 0.0) {
      let along = select(q.x, q.y, min(q.x, L - q.x) < min(q.y, L - q.y));
      let long = exp2(ceil(log2(max(ground * 9.0, 1.0))));
      let tiret = smoothstep(0.30, 0.34, abs(fract(along / long) - 0.5) + 0.10);
      let dansCote = all(q > vec2f(-2.0 * ground)) && all(q < vec2f(L + 2.0 * ground));
      C = mix(C, mix(vec3f(0.93, 0.96, 0.98), vec3f(0.14, 0.18, 0.24), analyse), 0.75 * ligne(db, 1.5, ground) * tiret * f32(dansCote));
    }
  }

  // ------------------------------------------------ l'air
  let dist = prof * lr;
  let air = clamp(brume(dist) * (0.75 + 0.5 * pluie * (voile - 0.5)) + pluie * 0.10 * voile * smoothstep(60.0, 900.0, dist), 0.0, 0.94) * (1.0 - 0.75 * analyse);
  // Hors de la zone, on ne calcule rien : la maquette sort de la brume, et le serveur n'a rien à y chercher.
  let e = P.xy - V.grille.xy; let sortie = length(max(max(-e, e - L), vec2f(0.0)));
  let frange = textureSampleLevel(trame, rep, e / 520.0 + vec2f(V.avant.w * 0.003, 0.0), 2.0).b;
  let noye = select(0.0, smoothstep(4.0, 120.0, sortie * (0.95 + 0.9 * frange)), charge);
  let total = max(air, noye);
  C = mix(C, mix(mix(lointain(dir) * 0.96, nuee(dir), max(noye, smoothstep(0.0, 0.2, -dir.z) * 0.5)), vec3f(0.86, 0.88, 0.90), analyse), total);
  // Là, l'écran d'origine s'efface aussi (la carte y mêle sa propre brume), jusqu'aux noms.
  return coder(C * vignette + grain, D0, min(mix(1.0, 0.14, opaque), 1.0 - smoothstep(0.0, 0.92, total) * mix(1.0, noye, analyse)));
}
`;
