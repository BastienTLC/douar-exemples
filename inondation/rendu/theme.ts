// La carte : une maquette hydrologique sous l'orage. Relief nu, bâti de plâtre, arbres éteints ; la seule couleur
// vive est celle de l'eau. Aucune photo : pas une image n'est demandée au serveur. Le sol est peint par `Rendu`,
// d'après la nature du sol que la page connaît déjà ; ici, la couche du relief ne rend que son OMBRAGE (gris, lu
// dans `colorTex` divisé par OMBRE). Hors de la zone, tout se perd dans la brume : rien n'y est chargé pour rien.
//
// Tout ce qui CHANGE avec le temps (nuages, sol mouillé, brume, pluie) est ajouté par-dessus par
// `Rendu` : la carte, elle, ne lit jamais l'heure, elle ne redessine que quand la vue bouge.
//
// `ETALON` est partagé : le rendu relit la couleur brute de la carte (`colorTex`) sous l'eau et lui applique le
// même étalonnage que `post` ci-dessous. Changer l'un sans l'autre ferait apparaître une couture au rivage.
//
// Les fonctions maison s'appellent in… : certains noms sont pris par le code des couches.

import type { MapStyle, Settings } from '@parcelx/douar';

/** Gris du relief à plat, avant étalonnage : le rendu divise par lui pour retrouver l'ombrage seul. */
export const OMBRE = 0.5;

export const ETALON = /* wgsl */ `
fn inLum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
// Lumière de pluie : moins de couleur, des noirs qui restent ouverts, des blancs qui ne brûlent plus.
fn inEtalon(c0: vec3f) -> vec3f {
  let l = inLum(c0);
  var c = mix(vec3f(l), c0, 0.80);
  c = 0.034 + 1.30 * c / (1.0 + 0.40 * c);
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.30);
  return c * vec3f(0.975, 1.0, 1.015);
}
fn inCielBase(r: vec3f) -> vec3f { return mix(vec3f(0.52, 0.555, 0.58), vec3f(0.33, 0.37, 0.41), smoothstep(0.0, 0.45, r.z)); }
`;

const OUTILS = /* wgsl */ `
fn inHash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn inCase(i: vec2f, n: f32) -> f32 { return inHash(i - n * floor(i / n)); }
// Bruit lisse, qui se répète toutes les n cases.
fn inBruit(p: vec2f, n: f32) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(inCase(i, n), inCase(i + vec2f(1.0, 0.0), n), u.x),
             mix(inCase(i + vec2f(0.0, 1.0), n), inCase(i + vec2f(1.0, 1.0), n), u.x), u.y);
}
fn inBande(f: f32, a: f32, b: f32, w: f32) -> f32 { return smoothstep(a - w, a + w, f) * (1.0 - smoothstep(b - w, b + w, f)); }
// Le ciel couvert éclaire d'en haut, à peine plus du nord-ouest : le relief se lit sans ombre franche.
fn inJour(n: vec3f) -> f32 { return 0.66 + 0.26 * n.z + 0.20 * dot(n, normalize(vec3f(-0.55, 0.45, 0.5))); }
`;

// L'ombrage du relief, forcé comme sur une maquette : une digue d'un mètre doit se voir.
const SOL = /* wgsl */ `${OUTILS}
fn surface(s: Surface) -> vec3f {
  let n = normalize(s.normal);
  let m = normalize(vec3f(n.xy * 2.4, n.z));
  return vec3f(${OMBRE.toFixed(2)} * (0.50 + 0.36 * m.z + 0.42 * dot(m, normalize(vec3f(-0.62, 0.52, 0.42)))) / 1.03);
}`;

const BATI = /* wgsl */ `${OUTILS}
fn surface(s: Surface) -> vec3f {
  let n = normalize(s.normal);
  let r2 = inHash(vec2f(f32(s.id) * 0.293, 11.0));
  if (s.kind != 1u) {
    // Les toits : du plâtre, un ton par maison, pour que la ville se détache de l'eau.
    return s.color * (inJour(n) + 0.10) * (0.90 + 0.14 * r2) * (0.96 + 0.08 * inBruit(s.world.xy * 0.5, 512.0));
  }
  let r = inHash(vec2f(f32(s.id) * 0.731, 3.0));
  // Cap du mur arrondi au demi-degré : à 1 km de l'origine des coordonnées, le bruit de la normale effrangeait les fenêtres.
  let cap = round(atan2(n.x, -n.y + 1e-5) * 114.59156) / 114.59156;
  let t = vec2f(cos(cap), sin(cap));
  let u = dot(s.world.xy, t) / (2.5 + 0.7 * r2);
  let v = s.height / 3.0;
  let wu = fwidth(u);
  let wv = fwidth(v);
  var enduit = mix(vec3f(0.80, 0.775, 0.73), vec3f(0.80, 0.735, 0.645), smoothstep(0.25, 0.75, r));
  enduit = mix(enduit, vec3f(0.66, 0.67, 0.69), step(0.8, r2));
  // Le pied des murs, sombre et humide : c'est là que l'eau se lira.
  var c = enduit * (inJour(n) + 0.06) * (0.70 + 0.30 * smoothstep(0.0, 5.0, s.height));
  // Un bâtiment touché (couleur posée par la page, donc vive ; l'ordinaire est gris) porte sa marque au pied des murs.
  let vif = max(s.color.r, max(s.color.g, s.color.b));
  let marque = smoothstep(0.14, 0.20, (vif - min(s.color.r, min(s.color.g, s.color.b))) / max(vif, 0.01));
  c = mix(c, s.color * (inJour(n) + 0.12) / max(vif, 0.05) * 0.86, marque * mix(0.15, 0.92, 1.0 - smoothstep(2.2, 3.4, s.height)));
  // Fenêtres, éteintes sous quatre pixels et remplacées par leur teinte moyenne.
  let vitre = inBande(fract(u), 0.36, 0.64, wu) * inBande(fract(v), 0.30, 0.78, wv);
  let net = 1.0 - smoothstep(0.12, 0.27, max(wu, wv));
  let q = inHash(vec2f(floor(u), floor(v)) + f32(s.id) * 0.37);
  // Un jour d'orage, quelques pièces sont allumées.
  let verre = mix(vec3f(0.17, 0.19, 0.21), vec3f(0.93, 0.74, 0.46), step(0.93, q));
  return mix(c, verre, mix(0.13, vitre, net) * smoothstep(0.4, 0.9, s.height) * 0.7);
}`;

const ROUTES = /* wgsl */ `${OUTILS}
fn surface(s: Surface) -> vec3f { return s.color * inJour(normalize(s.normal)); }`;

const ARBRES = /* wgsl */ `${OUTILS}
fn surface(s: Surface) -> vec3f {
  let q = s.world.xy + vec2f(s.world.z * 0.7, s.world.z * 0.4);
  let w = fwidth(q.x) + fwidth(q.y);
  let touffe = mix(0.5, 0.55 * inBruit(q, 1024.0) + 0.45 * inBruit(q * 4.0, 4096.0), 1.0 - smoothstep(0.25, 1.1, w));
  if (s.kind == 4u) { return s.color * 0.7; }
  let r = inHash(vec2f(f32(s.id) * 0.73, 5.0));
  let n = normalize(s.normal);
  let l = dot(s.color, vec3f(0.2126, 0.7152, 0.0722));
  let c = mix(s.color, vec3f(l), 0.22) * (0.66 + 0.26 * n.z);
  return c * (0.86 + 0.24 * r) * (0.60 + 0.76 * touffe);
}`;

/**
 * L'ombre de contact : ce qui pose un immeuble sur sa rue. L'inverse de la profondeur est affine sur un plan ;
 * la moyenne de deux voisins opposés dit donc de combien ils sont devant le plan du pixel. `R` en mètres.
 */
const IMAGE = /* wgsl */ `${ETALON}
fn inInv(d: f32) -> f32 { return select(0.0, 1.0 / d, d > 0.0); }
fn inContact(p: Pixel, R: f32) -> f32 {
  let h = p.pixel.y / max(p.uv.y, 1e-4);
  let ray = min(R * h * 1.07 / p.depth, h * 0.06);
  if (ray < 1.5) { return 1.0; }
  let i0 = 1.0 / p.depth;
  let g = fract(52.9829189 * fract(dot(floor(p.pixel), vec2f(0.06711056, 0.00583715))));
  var somme = 0.0;
  for (var k = 0; k < 20; k++) {
    // Peu de hasard : sur un mur nu, il se verrait en trame.
    let a = f32(k) * 2.399963 + g * 0.4;
    let o = vec2f(cos(a), sin(a)) * ray * sqrt((f32(k) + 0.42 + 0.16 * g) / 20.0);
    let m = (0.5 * (inInv(sceneDepth(p.pixel + o)) + inInv(sceneDepth(p.pixel - o))) - i0) * p.depth * p.depth;
    // Trop loin devant : un autre objet, pas un coin.
    somme += smoothstep(0.02 * R, 0.3 * R, m) * (1.0 - smoothstep(1.2 * R, 4.0 * R, m));
  }
  return 1.0 - somme / 20.0;
}
fn post(p: Pixel) -> vec3f {
  if (p.depth == 0.0) { return inCielBase(p.ray); }
  return inEtalon(p.color) * mix(0.45, 1.0, inContact(p, 6.0));
}`;

/** Le temps que `Rendu` démarre et borne les tuiles à la zone (voir sobre.ts). */
export const PORTEE = 900;

const REGLAGES: Partial<Settings> = {
  // `water` et la photo coûtent au serveur plusieurs requêtes IGN par tuile : l'eau est la nôtre, le sol aussi.
  terrain: 'mesh', buildings: 'mesh', vegetation: 'mesh', roads: 'mesh', water: 'hidden',
  colorMode: 'shaded', terrainColors: 'custom', terrainColor: '#808080', terrainShading: 0,
  buildingPhoto: 0, treePhoto: 0, roadPhoto: 0,
  // Rien n'est demandé au-delà de la portée ; la brume du rendu est pleine avant elle.
  distanceFog: true, viewDistance: PORTEE, viewHeight: 0, fogDepth: 0.1, fogColor: '#7d868c', skyColor: '#7d868c',
  buildingsRadius: PORTEE, vegetationRadius: PORTEE, roadsRadius: PORTEE,
  quality: 'high', adaptive: false, maxDpr: 2, budgetMB: 512, antialias: 'fxaa',
  roadFit: true, roadBridges: true, roadMaxImportance: 6,
  treeMinHeight: 2.5, treeDensity: 1,
  // Le rendu relit les couleurs : rien d'autre ne doit y toucher après `post`.
  edl: false, fog: 0, contours: false, exposure: 1, appearFx: 'dither', appearMs: 350,
  buildingColors: 'custom', buildingRoofColor: '#aaa59b', buildingWallColor: '#b0aba0', buildingShading: 0, buildingEdges: false,
  treeColors: 'custom', treeShading: 1,
  treeBroadleafColor: '#5c6b51', treeConiferColor: '#435548', treeShrubColor: '#6a755a', treeTrunkColor: '#4a4038',
  roadNatures: ['motorway', 'dual', 'single', 'ramp', 'roundabout', 'cycleway'],
  roadColor: '#5b6168', cycleColor: '#6a6660', markingColor: '#b9bdc0', roadMarkings: 'basic', roadWear: 0.2,
  labels: '3d', labelKinds: ['street', 'water'], labelWeight: 600, labelSize: 0.9,
  labelDensity: 0.35, labelOpacity: 0.92, labelHalo: 2, labelFont: '"Geologica", system-ui, sans-serif',
  labelColor: '#ffffff', labelStreetColor: '#e9edef', labelNatureColor: '#dfe8dd', labelWaterColor: '#d3e6f0', labelHaloColor: '#12181b',
};

export const ORAGE: MapStyle = {
  label: 'Orage',
  description: 'Une maquette du relief et du bâti sous un ciel couvert, où seule l’eau a de la couleur.',
  animated: false,
  settings: REGLAGES,
  shaders: { terrain: SOL, buildings: BATI, roads: ROUTES, vegetation: ARBRES, post: IMAGE },
};

/** À passer à `map.set()` sur une machine modeste. */
export const FLUIDE: Partial<Settings> = { quality: 'medium', maxDpr: 1.25, treeDensity: 0.6 };
