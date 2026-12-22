// Les deux cartes du poste de télépilotage, chacune un MapStyle (réglages du SDK et shaders WGSL) :
//   - OPERATION : la mission de nuit. Sol sombre et mat, nature du sol en aplats retenus, courbes de niveau,
//     bâti gris bleu qui se détache. Rien n'y brille : la lumière est réservée au drone et à son LiDAR ;
//   - TERRAIN : le jour. La photo aérienne sur le relief, le bâti et les arbres en volumes.
//
// Rien ici ne lit l'heure : la carte ne redessine que quand la vue change. Les motifs se fondent dans leur
// teinte moyenne dès qu'ils passent sous quelques pixels (pas de moiré au loin). Le quadrillage Lambert 93 de
// 100 m n'est PAS ici : les shaders de la carte ne connaissent le sol que modulo 1024 m, que 100 ne divise
// pas. Il est dessiné par `PasseReperes` (rendu/zones.ts), aux vraies coordonnées.
//
// Les fonctions maison s'appellent dr… : certains noms sont pris par le code des couches.

import type { MapStyle, Settings } from '@parcelx/douar';

// ---------------------------------------------------------------- outils WGSL
const OUTILS = /* wgsl */ `
fn drLum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn drHash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn drCase(i: vec2f, n: f32) -> f32 { return drHash(i - n * floor(i / n)); }
// Bruit lisse, qui se répète toutes les n cases.
fn drBruit(p: vec2f, n: f32) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(drCase(i, n), drCase(i + vec2f(1.0, 0.0), n), u.x),
             mix(drCase(i + vec2f(0.0, 1.0), n), drCase(i + vec2f(1.0, 1.0), n), u.x), u.y);
}
// Une ligne tous les \`pas\`, large de \`px\` pixels, éteinte quand deux lignes se toucheraient (w = fwidth(x)).
fn drLigne(x: f32, pas: f32, px: f32, w: f32) -> f32 {
  let d = abs(fract(x / pas - 0.5) - 0.5) * pas / w;
  return (1.0 - smoothstep(px * 0.5 - 0.5, px * 0.5 + 0.7, d)) * (1.0 - smoothstep(0.1, 0.3, w / pas));
}
// 1 entre a et b, bords d'un pixel (w).
fn drBande(f: f32, a: f32, b: f32, w: f32) -> f32 {
  return smoothstep(a - w, a + w, f) * (1.0 - smoothstep(b - w, b + w, f));
}`;

/**
 * L'ombre de contact : ce qui pose un immeuble sur sa rue. L'inverse de la profondeur est affine sur un plan ;
 * la moyenne de deux voisins opposés dit donc de combien ils sont devant le plan du pixel, sans connaître la
 * caméra ni les normales. `R` en mètres.
 */
const CONTACT = /* wgsl */ `
fn drInv(d: f32) -> f32 { return select(0.0, 1.0 / d, d > 0.0); }
fn drContact(p: Pixel, R: f32) -> f32 {
  let h = p.pixel.y / max(p.uv.y, 1e-4);
  let ray = min(R * h * 1.07 / p.depth, h * 0.06);
  if (ray < 1.5) { return 1.0; }
  let i0 = 1.0 / p.depth;
  // Une rotation par pixel, en damier fin : du grain à peine visible plutôt que des paliers.
  let g = fract(52.9829189 * fract(dot(floor(p.pixel), vec2f(0.06711056, 0.00583715))));
  var somme = 0.0;
  for (var k = 0; k < 22; k++) {
    let a = f32(k) * 2.399963 + g * 6.2831853;
    let o = vec2f(cos(a), sin(a)) * ray * sqrt((f32(k) + 0.3 + 0.7 * g) / 22.0);
    let m = (0.5 * (drInv(sceneDepth(p.pixel + o)) + drInv(sceneDepth(p.pixel - o))) - i0) * p.depth * p.depth;
    // Trop loin devant : un autre objet, pas un coin.
    somme += smoothstep(0.02 * R, 0.3 * R, m) * (1.0 - smoothstep(1.2 * R, 4.0 * R, m));
  }
  return 1.0 - somme / 22.0;
}`;

// ================================================================ OPERATION
const SOL_NUIT = /* wgsl */ `${OUTILS}
fn surface(s: Surface) -> vec3f {
  let n = normalize(s.normal);
  let z = s.world.z;
  let wz = max(fwidth(z), 1e-4);
  let p = s.world.xy;
  let wp = max(max(fwidth(p.x), fwidth(p.y)), 1e-4);
  let diag = p.x + p.y;
  let wd = max(fwidth(diag), 1e-4);

  // Relief : une lumière du nord-ouest et une plus faible du sud-ouest, pour lire tous les versants.
  let l1 = dot(n, normalize(vec3f(-0.6, 0.6, 0.55)));
  let l2 = dot(n, normalize(vec3f(-0.7, -0.5, 0.5)));
  let pente = 1.0 - n.z;
  var c = s.color * clamp(1.0 + 1.25 * (l1 - 0.54) + 0.5 * (l2 - 0.5), 0.3, 1.9) * (1.22 - 0.3 * smoothstep(0.1, 0.6, pente));

  // La nature du sol : un grain ou une trame par famille, à peine plus claire que l'aplat.
  let grain = drBruit(p * 0.5, 512.0) * 0.6 + drBruit(p / 8.0, 128.0) * 0.4;
  let fin = 1.0 - smoothstep(0.35, 1.4, wp);
  let trame = drLigne(diag, 8.0, 1.0, wd);
  let rangs = drLigne(p.x, 2.0, 1.0, wp);
  switch s.cover {
    case 8u, 9u, 10u: { c *= 0.86 + 0.28 * mix(0.5, grain, fin); }
    case 12u, 16u: { c *= 0.93 + 0.14 * mix(0.5, grain, fin); }
    case 13u, 14u: { c += vec3f(0.030, 0.034, 0.028) * trame; }
    case 11u: { c += vec3f(0.030, 0.036, 0.030) * rangs; }
    case 2u, 5u: { c *= 0.95 + 0.1 * mix(0.5, grain, fin); }
    default: {}
  }

  // Courbes de niveau : 1 m de près, 5 m, maîtresses à 25 m, 100 m en montagne. Sur un sol plat le tracé
  // ne serait que le bruit du relevé : il s'efface.
  let relief = smoothstep(0.00006, 0.0006, pente);
  let k1 = drLigne(z, 1.0, 1.0, wz) * (1.0 - smoothstep(180.0, 420.0, s.depth));
  let k5 = drLigne(z, 5.0, 1.0, wz);
  let k25 = drLigne(z, 25.0, 1.5, wz);
  let k100 = drLigne(z, 100.0, 1.8, wz);
  let trait1 = max(max(0.07 * k1, 0.19 * k5), max(0.42 * k25, 0.5 * k100)) * relief * (1.0 - 0.62 * smoothstep(500.0, 2600.0, s.depth));
  return mix(c, vec3f(0.45, 0.62, 0.67), trait1);
}`;

const BATI_NUIT = /* wgsl */ `${OUTILS}
fn surface(s: Surface) -> vec3f {
  let n = normalize(s.normal);
  let r = drHash(vec2f(f32(s.id) * 1.37, 11.0));
  let we = max(fwidth(s.height), 1e-4);
  // Ce qui monte s'éclaircit : la hauteur est ce que le pilote cherche à lire.
  let haut = smoothstep(4.0, 70.0, s.height);
  let l1 = max(dot(n, normalize(vec3f(-0.6, 0.6, 0.55))), 0.0);
  let l2 = max(dot(n, normalize(vec3f(0.7, -0.4, 0.4))), 0.0);
  let base = mix(vec3f(0.122, 0.156, 0.176), vec3f(0.240, 0.292, 0.318), haut) * (0.94 + 0.12 * r);
  if (s.kind != 1u) { return base * (0.98 + 0.42 * l1 + 0.12 * l2) * 1.16; }
  // Façades : un filet par étage de 3 m, le pied dans l'ombre.
  let etage = drLigne(s.height, 3.0, 1.0, we) * smoothstep(1.5, 3.0, s.height);
  let pied = 0.62 + 0.38 * smoothstep(0.0, 9.0, s.height);
  return base * (0.5 + 0.55 * l1 + 0.22 * l2) * pied + vec3f(0.030, 0.042, 0.048) * etage;
}`;

const ROUTES_NUIT = /* wgsl */ `
fn surface(s: Surface) -> vec3f {
  let c = s.color;
  let l = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  if (c.r - c.b > 0.05) { return vec3f(0.165, 0.180, 0.176); }        // empierré, chemin, sentier
  // Chaussée : un gris bleu mat ; la peinture, plus claire, reste lisible sans éclairer.
  return mix(vec3f(0.176, 0.216, 0.240), vec3f(0.44, 0.50, 0.53), smoothstep(0.35, 0.8, l));
}`;

const ARBRES_NUIT = /* wgsl */ `${OUTILS}
fn surface(s: Surface) -> vec3f {
  let n = normalize(s.normal);
  if (s.kind == 4u) { return vec3f(0.075, 0.085, 0.085); }
  let r = drHash(vec2f(f32(s.id) * 0.73, 5.0));
  let q = s.world.xy + vec2f(s.world.z * 0.7, s.world.z * 0.4);
  let w = fwidth(q.x) + fwidth(q.y);
  let feuilles = mix(0.5, drBruit(q, 1024.0) * 0.6 + drBruit(q * 3.0, 3072.0) * 0.4, 1.0 - smoothstep(0.3, 1.2, w));
  let jour = 0.55 + 0.45 * n.z + 0.28 * max(dot(n, normalize(vec3f(-0.6, 0.6, 0.55))), 0.0);
  let teinte = select(vec3f(0.098, 0.142, 0.128), vec3f(0.078, 0.120, 0.114), s.kind == 6u);
  return teinte * jour * (0.86 + 0.28 * r) * (0.72 + 0.56 * feuilles);
}`;

const EAU_NUIT = /* wgsl */ `
fn surface(s: Surface) -> vec3f {
  let rasant = pow(1.0 - abs(normalize(s.position).z), 4.0);
  return mix(vec3f(0.030, 0.092, 0.128), vec3f(0.085, 0.150, 0.185), rasant);
}`;

/**
 * L'anticrénelage du SDK (FXAA) ne regarde pas les contrastes sous 0,08 : ceux de toute la carte de nuit. Le même
 * principe, au seuil d'une image sombre : flouter le long de l'arête, jamais en travers. Rend l'écart à ajouter.
 */
const LISSAGE = /* wgsl */ `
fn drLu(q: vec2f) -> f32 { return dot(sceneColor(q), vec3f(0.299, 0.587, 0.114)); }
fn drFin(q: vec2f) -> vec3f {
  let a = q - 0.5; let i = floor(a) + 0.5; let f = fract(a);
  return mix(mix(sceneColor(i), sceneColor(i + vec2f(1.0, 0.0)), f.x), mix(sceneColor(i + vec2f(0.0, 1.0)), sceneColor(i + vec2f(1.0, 1.0)), f.x), f.y);
}
fn drLisser(px: vec2f) -> vec3f {
  let ici = sceneColor(px); let m = dot(ici, vec3f(0.299, 0.587, 0.114));
  let no = drLu(px + vec2f(-1.0, -1.0)); let ne = drLu(px + vec2f(1.0, -1.0)); let so = drLu(px + vec2f(-1.0, 1.0)); let se = drLu(px + vec2f(1.0, 1.0));
  let bas = min(m, min(min(no, ne), min(so, se))); let haut = max(m, max(max(no, ne), max(so, se)));
  if (haut - bas < max(0.012, 0.12 * haut)) { return vec3f(0.0); }
  var d = vec2f((so + se) - (no + ne), (no + so) - (ne + se));
  d = clamp(d / (min(abs(d.x), abs(d.y)) + max((no + ne + so + se) * 0.03, 0.004)), vec2f(-6.0), vec2f(6.0));
  let a = 0.5 * (drFin(px - d / 6.0) + drFin(px + d / 6.0));
  let b = 0.5 * a + 0.25 * (drFin(px - d * 0.5) + drFin(px + d * 0.5));
  let l = dot(b, vec3f(0.299, 0.587, 0.114));
  return select(b, a, l < bas || l > haut) - ici;
}`;

const IMAGE_NUIT = /* wgsl */ `${CONTACT}${LISSAGE}
fn drCiel(r: vec3f) -> vec3f {
  let h = max(r.z, 0.0);
  let c = mix(vec3f(0.066, 0.108, 0.130), vec3f(0.012, 0.024, 0.033), smoothstep(0.0, 0.42, h));
  let grain = fract(sin(dot(r.xy * 917.0 + r.z, vec2f(12.9898, 78.233))) * 43758.5453) - 0.5;
  return c + vec3f(0.018, 0.036, 0.042) * exp(-h * 22.0) + grain / 255.0;
}
// 1 quand le voisin est nettement derrière (ou le ciel), progressif pour ne pas dessiner d'escalier.
fn drDerriere(d: f32, q: vec2f) -> f32 {
  let e = sceneDepth(q);
  return select(smoothstep(0.02, 0.08, (e - d) / (d + 20.0)), 1.0, e == 0.0);
}
fn post(p: Pixel) -> vec3f {
  if (p.depth == 0.0) { return drCiel(p.ray); }
  let d = p.depth;
  var c = max(p.color + 1.2 * drLisser(p.pixel), vec3f(0.0)) * mix(0.34, 1.0, drContact(p, 7.0));
  // Silhouette : la crête d'un immeuble devant plus lointain que lui.
  if (p.kind == 6u) {
    let bord = drDerriere(d, p.pixel + vec2f(1.0, 0.0)) + drDerriere(d, p.pixel - vec2f(1.0, 0.0))
             + drDerriere(d, p.pixel - vec2f(0.0, 1.0)) + drDerriere(d, p.pixel + vec2f(0.0, 1.0));
    c = mix(c, vec3f(0.46, 0.58, 0.64), 0.42 * min(bord * 0.5, 1.0) * smoothstep(300.0, 700.0, d) * (1.0 - smoothstep(900.0, 2600.0, d)));
  }
  // L'air de la nuit : le lointain rejoint l'horizon, les vues d'en haut restent nettes.
  let plat = d * length(p.ray.xy);
  let brume = 1.0 - exp(-max(plat - 500.0, 0.0) / 5200.0);
  let horizon = drCiel(vec3f(p.ray.xy, 0.0));
  let v = p.uv - 0.5;
  return mix(c, horizon, 0.9 * brume) * (1.0 - 0.28 * smoothstep(0.18, 0.55, dot(v, v)));
}`;

// ================================================================ TERRAIN
/** Les ombres de la photo aérienne tirent au bleu : elles redeviennent neutres, sans toucher aux vrais bleus clairs. */
const NEUTRE = /* wgsl */ `
fn drNeutre(c: vec3f) -> vec3f {
  let l = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  let bleu = clamp((c.b - max(c.r, c.g * 0.96)) / max(c.b, 0.02) * 3.0, 0.0, 1.0) * (1.0 - smoothstep(0.35, 0.6, l));
  return mix(c, vec3f(l) * vec3f(1.0, 1.02, 1.05) + 0.02, 0.88 * bleu);
}`;

const SOL_JOUR = /* wgsl */ `${OUTILS}${NEUTRE}
fn surface(s: Surface) -> vec3f {
  // La photo est à 20 cm : tout près, un grain discret lui rend de la matière.
  let w = max(fwidth(s.world.x), fwidth(s.world.y));
  let g = drBruit(s.world.xy * 8.0, 8192.0) * 0.6 + drBruit(s.world.xy * 2.0, 2048.0) * 0.4;
  return drNeutre(s.color) * (1.0 + 0.16 * (g - 0.5) * (1.0 - smoothstep(0.03, 0.16, w)));
}`;

const BATI_JOUR = /* wgsl */ `${OUTILS}${NEUTRE}
fn surface(s: Surface) -> vec3f {
  let n = normalize(s.normal);
  let t = normalize(vec2f(-n.y, n.x) + vec2f(1e-5, 0.0));
  let r = drHash(vec2f(f32(s.id) * 0.731, 3.0));
  let r2 = drHash(vec2f(f32(s.id) * 0.293, 11.0));
  let u = dot(s.world.xy, t) / (2.5 + 0.7 * r2);
  let v = s.height / 3.0;
  let wu = fwidth(u);
  let wv = fwidth(v);
  if (s.kind != 1u) { return drNeutre(s.color); }
  // Chaque immeuble son enduit : pierre claire, crème, gris, ocre pâle.
  var enduit = mix(vec3f(1.03, 1.02, 1.0), vec3f(1.0, 0.955, 0.89), smoothstep(0.25, 0.75, r));
  enduit = mix(enduit, vec3f(0.84, 0.85, 0.87), step(0.8, r2));
  var c = s.color * enduit * (0.76 + 0.24 * smoothstep(0.0, 6.0, s.height));
  // Fenêtres, éteintes sous quatre pixels et remplacées par leur teinte moyenne.
  let vitre = drBande(fract(u), 0.32, 0.68, wu) * drBande(fract(v), 0.26, 0.8, wv);
  let net = 1.0 - smoothstep(0.12, 0.27, max(wu, wv));
  let etage = smoothstep(2.4, 3.1, s.height);
  let q = drHash(vec2f(floor(u), floor(v)) + f32(s.id) * 0.37);
  let rase = pow(1.0 - abs(dot(n, normalize(-s.position))), 2.0);
  let verre = mix(vec3f(0.16, 0.18, 0.20), vec3f(0.52, 0.60, 0.67), 0.35 * q + 0.5 * rase);
  let appui = drLigne(s.height, 3.0, 1.2, max(wv * 3.0, 1e-4)) * etage;
  c *= 1.0 - 0.10 * appui;
  return mix(c, verre, mix(0.194, vitre, net) * etage * 0.62);
}`;

const ARBRES_JOUR = /* wgsl */ `${OUTILS}
fn surface(s: Surface) -> vec3f {
  let q = s.world.xy + vec2f(s.world.z * 0.7, s.world.z * 0.4);
  let w = fwidth(q.x) + fwidth(q.y);
  let touffe = mix(0.5, 0.55 * drBruit(q, 1024.0) + 0.45 * drBruit(q * 4.0, 4096.0), 1.0 - smoothstep(0.25, 1.1, w));
  if (s.kind == 4u) { return s.color * 0.8; }
  let r = drHash(vec2f(f32(s.id) * 0.73, 5.0));
  let n = normalize(s.normal);
  // Un feuillage n'est pas une sphère éclairée : plus sombre dessous, moins vert, troué.
  let c = mix(s.color, vec3f(drLum(s.color)), 0.22) * (0.72 + 0.2 * n.z);
  return c * (0.88 + 0.24 * r) * (0.62 + 0.76 * touffe);
}`;

const ROUTES_JOUR = /* wgsl */ `${NEUTRE}
fn surface(s: Surface) -> vec3f { return drNeutre(s.color); }`;

const EAU_JOUR = /* wgsl */ `${OUTILS}
fn surface(s: Surface) -> vec3f {
  let w = max(fwidth(s.world.x), fwidth(s.world.y));
  let p = s.world.xy;
  let a = drBruit(p * 0.5, 512.0) * 0.6 + drBruit(p, 1024.0) * 0.4;
  let b = drBruit(p * 0.5 + vec2f(0.25, 0.0), 512.0) * 0.6 + drBruit(p + vec2f(0.5, 0.0), 1024.0) * 0.4;
  let calme = 1.0 - smoothstep(0.2, 1.5, w);
  let n = normalize(vec3f((a - b) * 0.5 * calme, (a - 0.5) * 0.12 * calme, 1.0));
  let v = normalize(-s.position);
  let fresnel = 0.03 + 0.8 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
  return mix(mix(vec3f(0.13, 0.19, 0.19), s.color, 0.3), vec3f(0.70, 0.78, 0.84), fresnel);
}`;

const IMAGE_JOUR = /* wgsl */ `${CONTACT}
fn drCiel(r: vec3f) -> vec3f {
  let soleil = max(dot(normalize(r), normalize(vec3f(-0.45, -0.55, 0.7))), 0.0);
  let c = mix(vec3f(0.79, 0.84, 0.87), vec3f(0.36, 0.52, 0.72), smoothstep(0.0, 0.36, r.z));
  return c + vec3f(1.0, 0.93, 0.8) * (0.08 * pow(soleil, 6.0) + 0.22 * pow(soleil, 80.0));
}
fn post(p: Pixel) -> vec3f {
  if (p.depth == 0.0) { return drCiel(p.ray); }
  var c = p.color * mix(0.42, 1.0, drContact(p, 6.0));
  // Étalonnage : un peu moins saturé que la photo, pour que le drone et ses points s'en détachent.
  let l = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  c = mix(vec3f(l), c, 0.86);
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.3);
  let plat = p.depth * length(p.ray.xy);
  let brume = 1.0 - exp(-max(plat - 400.0, 0.0) / 9000.0);
  return mix(c, drCiel(vec3f(p.ray.xy, 0.01)), 0.85 * brume);
}`;

// ---------------------------------------------------------------- réglages
/** Le plus fin que le SDK sache dessiner : maillages partout, un pixel d'erreur, nature du sol et photo à 20 cm. */
const COMMUN: Partial<Settings> = {
  terrain: 'mesh', buildings: 'mesh', vegetation: 'mesh', roads: 'mesh', water: 'mesh',
  buildingsRadius: 4000, vegetationRadius: 1900, roadsRadius: 2400, waterRadius: 4000,
  quality: 'ultra', adaptive: false, maxDpr: 2, budgetMB: 1536, antialias: 'fxaa',
  roadFit: true, roadBridges: true, roadMaxImportance: 6,
  treeMinHeight: 2, treeDensity: 1,
  edl: false, fog: 0, distanceFog: false, contours: false, appearFx: 'dither', appearMs: 450,
  labelFont: '"Geist Mono", ui-monospace, Menlo, monospace',
};

export const OPERATION: MapStyle = {
  label: 'Opération',
  description: 'La carte de mission de nuit : relief, nature du sol, courbes de niveau et bâti, sombres et calmes.',
  animated: false,
  settings: {
    ...COMMUN,
    colorMode: 'carte', terrainColors: 'auto', terrainShading: 0, carteOutline: 0.35,
    carteTheme: {
      inconnu: '#172024', batiment: '#141c20', permeable: '#1b2426', impermeable: '#1a2328',
      piscine: '#123546', sol_nu: '#1f2726', eau: '#0a1c27', neige: '#3b474d', conifere: '#151f1f',
      feuillu: '#172322', broussaille: '#1a2625', vigne: '#1b2824', pelouse: '#1a2725',
      culture: '#1d2826', terre_labouree: '#202724', serre: '#212c31', coupe: '#1b2723',
      autre: '#182125', route: '#1f2a30',
    },
    buildingColors: 'custom', buildingRoofColor: '#33424a', buildingWallColor: '#263239', buildingShading: 0, buildingPhoto: 0,
    buildingEdges: true, buildingEdgeParts: 'outline', buildingEdgeWidth: 1, buildingEdgeFade: 650,
    buildingEdgeColor: '#7f98a3', buildingEdgeOpacity: 0.3,
    treeColors: 'custom', treePhoto: 0, treeShading: 0,
    roadNatures: ['motorway', 'dual', 'single', 'ramp', 'roundabout', 'gravel', 'track', 'path', 'cycleway'],
    roadMarkings: 'basic', roadWear: 0, roadPhoto: 0, roadColor: '#2a353c', markingColor: '#e8e8e8', cycleColor: '#2a353c',
    waterColors: 'custom', waterColor: '#0a1c27',
    exposure: 1.2,
    labels: '3d', labelKinds: ['district', 'hamlet', 'relief', 'water', 'street'], labelWeight: 500, labelSize: 0.9,
    labelDensity: 0.32, labelOpacity: 0.85, labelHalo: 1.5,
    labelColor: '#c9d3d8', labelStreetColor: '#7d8f98', labelNatureColor: '#8fa39a', labelWaterColor: '#6ea3c0', labelHaloColor: '#070d11',
  },
  shaders: { terrain: SOL_NUIT, buildings: BATI_NUIT, roads: ROUTES_NUIT, vegetation: ARBRES_NUIT, water: EAU_NUIT, post: IMAGE_NUIT },
};

export const TERRAIN: MapStyle = {
  label: 'Terrain',
  description: 'La photo aérienne de l’IGN sur le relief, le bâti et les arbres en volumes, en plein jour.',
  animated: false,
  settings: {
    ...COMMUN,
    colorMode: 'ortho', orthoVivid: 0.6, exposure: 1.15, terrainColors: 'auto', terrainShading: 0.45,
    buildingColors: 'custom', buildingPhoto: 1, buildingWallColor: '#bdb8ae', buildingShading: 1, buildingEdges: false,
    treeColors: 'custom', treePhoto: 0.6, treeShading: 1,
    treeBroadleafColor: '#50683f', treeConiferColor: '#37503a', treeShrubColor: '#6a7a4a', treeTrunkColor: '#4a3f33',
    roadNatures: ['motorway', 'dual', 'single', 'ramp', 'roundabout', 'cycleway'],
    roadMarkings: 'full', roadWear: 0.5, roadPhoto: 0.75,
    waterColors: 'auto',
    labels: '3d', labelKinds: ['district', 'hamlet', 'relief', 'water', 'street'], labelWeight: 600, labelSize: 0.9,
    labelDensity: 0.4, labelOpacity: 0.9, labelHalo: 2,
    labelColor: '#ffffff', labelStreetColor: '#eef2f4', labelNatureColor: '#e3f0dd', labelWaterColor: '#d6ecfa', labelHaloColor: '#12181b',
  },
  shaders: { terrain: SOL_JOUR, buildings: BATI_JOUR, roads: ROUTES_JOUR, vegetation: ARBRES_JOUR, water: EAU_JOUR, post: IMAGE_JOUR },
};

/** À passer à `map.set()` sur une machine modeste : deux pixels d'erreur au lieu d'un, moins de points par pixel. */
export const FLUIDE: Partial<Settings> = { quality: 'high', maxDpr: 1.5, vegetationRadius: 1200, buildingsRadius: 2500, roadsRadius: 1500 };

/** Les couleurs des tracés posés sur chaque carte (trajectoire, repères), choisies pour y ressortir. */
export const TRACE_OPERATION = { ligne: '#bcf053', halo: '#04090c', repere: '#8fb2bf', courbe: '#9db9c1', interdit: '#ff4d3d', plafond: '#ffb020', information: '#57c7ff' } as const;
export const TRACE_TERRAIN = { ligne: '#d4ff6b', halo: '#10170a', repere: '#ffffff', courbe: '#ffffff', interdit: '#ff4d3d', plafond: '#ffb020', information: '#57c7ff' } as const;
