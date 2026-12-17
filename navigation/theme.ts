// Le style de la carte de navigation : deux MapStyle (jour et nuit), chacun un jeu de réglages du
// SDK et quatre shaders WGSL. Tout ce qui fait le dessin est ici ; main.ts ne s'occupe que du trajet.
//
//   - bâtiments : façades en aplats doux, une teinte par immeuble, fenêtres par étage et vitrines
//     au rez-de-chaussée (le soir : une fenêtre sur deux allumée, chacune de sa couleur) ;
//   - routes : chaussées blanches comme sur un plan, chemins sable, pistes cyclables vert d'eau ;
//   - image entière (post) : le liseré des routes, des chemins, des berges et des bâtiments, tracé
//     là où la classe change d'un pixel à l'autre, le ciel et la brume de l'horizon.
//
// Les fonctions maison s'appellent nv… : le code est ajouté à celui de la couche, dont certains noms
// sont pris (voir la documentation, « Écrire un shader avec un assistant »).

import type { MapStyle, Settings } from '@parcelx/douar';

// ---------------------------------------------------------------- outils WGSL
const HASH = /* wgsl */ `
fn nvHash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
// 1 entre a et b sur une coordonnée de cellule f (0 à 1), adouci sur un pixel (w = fwidth).
fn nvBand(f: f32, a: f32, b: f32, w: f32) -> f32 {
  return smoothstep(a - w, a + w, f) * (1.0 - smoothstep(b - w, b + w, f));
}`;

/**
 * Les façades : la trame des fenêtres, lue sur le mur. `along` court le long du mur (la normale
 * tournée d'un quart de tour), `s.height` monte depuis le pied du bâtiment : un étage tous les 3 m,
 * une fenêtre tous les 2,6 à 3,4 m selon l'immeuble, des vitrines au rez-de-chaussée.
 * Rend (fenêtre 0 à 1, part moyenne des fenêtres, cellule, rez-de-chaussée).
 * Les dérivées d'abord, avant tout branchement (WGSL l'exige).
 */
const FACADE = /* wgsl */ `
struct NvFacade { pane: f32, cover: f32, cell: vec2f, shop: f32, detail: f32 };

fn nvFacade(s: Surface, r: f32) -> NvFacade {
  let n = normalize(s.normal + vec3f(1e-5, 0.0, 0.0));
  let t = normalize(vec2f(-n.y, n.x) + vec2f(1e-5, 0.0));
  let spacing = 2.6 + 0.8 * fract(r * 13.0);
  let u = dot(s.world.xy, t) / spacing;
  let v = s.height / 3.0;
  let wu = fwidth(u);
  let wv = fwidth(v);
  let shop = select(0.0, 1.0, s.height < 3.0);
  let wx = mix(vec2f(0.3, 0.7), vec2f(0.08, 0.92), shop);
  let wy = mix(vec2f(0.34, 0.82), vec2f(0.1, 0.84), shop);
  let pane = nvBand(fract(u), wx.x, wx.y, wu) * nvBand(fract(v), wy.x, wy.y, wv);
  // Trop loin, la trame ferait du moiré : elle se fond dans sa teinte moyenne sous 3 pixels.
  let detail = 1.0 - smoothstep(0.2, 0.42, max(wu, wv));
  return NvFacade(pane, (wx.y - wx.x) * (wy.y - wy.x), vec2f(floor(u), floor(v)), shop, detail);
}`;

// ---------------------------------------------------------------- jour
const BATI_JOUR = /* wgsl */ `${HASH}${FACADE}
const NV_SKY = vec3f(0.80, 0.88, 0.96);

fn surface(s: Surface) -> vec3f {
  let r = nvHash(vec2f(f32(s.id) * 1.37, 11.0));
  let f = nvFacade(s, r);
  let n = normalize(s.normal);
  let sun = normalize(vec3f(-0.5, -0.65, 0.58));
  let diff = max(dot(n, sun), 0.0);
  if (s.kind != 1u) {
    // Toits : presque blancs, juste ce qu'il faut de soleil pour lire les pans.
    return vec3f(0.965, 0.958, 0.945) * (0.9 + 0.12 * diff);
  }
  // Une teinte par immeuble, toutes de la même famille : crème, sable, gris perle, pêche.
  var tints = array<vec3f, 4>(vec3f(0.955, 0.935, 0.895), vec3f(0.93, 0.905, 0.865), vec3f(0.915, 0.915, 0.91), vec3f(0.95, 0.915, 0.885));
  let facade = tints[min(u32(r * 4.0), 3u)];
  // Le pied des murs un peu plus sombre, comme une ombre portée du trottoir.
  let ao = 0.86 + 0.14 * smoothstep(0.0, 5.0, s.height);
  let wall = facade * (0.8 + 0.24 * diff) * ao;
  // Le verre reflète le ciel, de plus en plus quand le regard rase la façade.
  let fres = pow(1.0 - abs(dot(n, normalize(-s.position))), 2.0);
  let glass = mix(vec3f(0.46, 0.56, 0.66), NV_SKY, 0.3 + 0.55 * fres) * (0.88 + 0.16 * diff);
  let k = mix(f.cover * 0.55, f.pane, f.detail);
  return mix(wall, glass, k);
}`;

/** Chaussées blanches, chemins sable : un plan, sans grain ni marquage. */
const ROUTES_JOUR = /* wgsl */ `
fn surface(s: Surface) -> vec3f {
  let c = s.color;
  if (s.kind == 1u || s.kind == 6u) { return c; }          // bordures des îlots
  if (c.r - c.b > 0.05) { return mix(c, vec3f(0.94, 0.89, 0.79), 0.75); }   // empierré, chemin, sentier
  if (c.g > c.r + 0.04) { return c; }                         // piste cyclable
  return vec3f(1.0, 1.0, 0.995);
}`;

/** Relief : un ombrage doux en montagne seulement, la ville reste à plat. */
const TERRAIN = /* wgsl */ `
fn surface(s: Surface) -> vec3f {
  let n = normalize(s.normal);
  let sun = normalize(vec3f(-0.55, 0.6, 0.58));
  let w = smoothstep(200.0, 700.0, s.world.z);
  return s.color * clamp(1.0 + 0.45 * w * (dot(n, sun) - sun.z), 0.82, 1.05);
}`;

/**
 * Les liserés : un pixel de sol à côté d'une route (classe 11) prend la couleur du liseré, un pixel
 * de bâtiment au bord de sa silhouette fonce, les berges se dessinent. Rien au-delà de 2 km, où les
 * traits se mêleraient.
 */
const post = (o: { casing: string; outline: string; shore: string; sky: string; haze: string }) => /* wgsl */ `
const NV_CASING = vec3f(${o.casing});
const NV_OUTLINE = vec3f(${o.outline});
const NV_SHORE = vec3f(${o.shore});

${o.sky}

fn nvNear(d: f32, p: vec2f) -> bool {
  let e = sceneDepth(p);
  return e > 0.0 && abs(e - d) < 0.04 * d + 0.5;
}

fn post(p: Pixel) -> vec3f {
  if (p.kind == 0u) { return nvSky(p.ray); }
  var c = p.color;
  let d = p.depth;
  let o = 1.25;
  let pa = p.pixel + vec2f(o, 0.0);
  let pb = p.pixel - vec2f(o, 0.0);
  let pc = p.pixel + vec2f(0.0, o);
  let pd = p.pixel - vec2f(0.0, o);
  let ka = sceneKind(pa);
  let kb = sceneKind(pb);
  let kc = sceneKind(pc);
  let kd = sceneKind(pd);
  let near = 1.0 - smoothstep(1000.0, 2200.0, d);
  if (p.kind == 2u || p.kind == 5u) {
    // Le liseré des routes et des chemins, posé sur le sol qui les borde.
    let road = (ka == 11u && nvNear(d, pa)) || (kb == 11u && nvNear(d, pb)) || (kc == 11u && nvNear(d, pc)) || (kd == 11u && nvNear(d, pd));
    if (road && p.kind == 2u) { c = mix(c, NV_CASING, 0.85 * near); }
    let water = ka == 9u || kb == 9u || kc == 9u || kd == 9u;
    if (water && p.kind == 2u) { c = mix(c, NV_SHORE, 0.7 * near); }
  }
  if (p.kind == 6u) {
    // La silhouette des bâtiments : un changement de classe ou un saut de profondeur.
    let edge = ka != 6u || kb != 6u || kc != 6u || kd != 6u || !nvNear(d, pa) || !nvNear(d, pb) || !nvNear(d, pc) || !nvNear(d, pd);
    if (edge) { c = mix(c, NV_OUTLINE, 0.7 * near); }
  }
  // Brume vers l'horizon, sur les vues rasantes seulement : vu d'en haut, le plan reste net.
  let lxy = max(length(p.ray.xy), 1e-4);
  let graze = 1.0 - smoothstep(0.12, 0.4, -p.ray.z / lxy);
  let far = smoothstep(900.0, 3000.0, d);
  return mix(c, ${o.haze}, far * graze);
}`;

const POST_JOUR = post({
  casing: '0.74, 0.72, 0.68',
  outline: '0.62, 0.6, 0.57',
  shore: '0.52, 0.72, 0.86',
  haze: 'nvSky(p.ray)',
  sky: /* wgsl */ `
fn nvSky(r: vec3f) -> vec3f {
  return mix(vec3f(0.94, 0.955, 0.965), vec3f(0.66, 0.8, 0.94), smoothstep(0.0, 0.45, r.z));
}`,
});

// ---------------------------------------------------------------- nuit
const BATI_NUIT = /* wgsl */ `${HASH}${FACADE}
fn surface(s: Surface) -> vec3f {
  let r = nvHash(vec2f(f32(s.id) * 1.37, 11.0));
  let f = nvFacade(s, r);
  let n = normalize(s.normal);
  let moon = normalize(vec3f(0.4, 0.5, 0.75));
  let diff = max(dot(n, moon), 0.0);
  if (s.kind != 1u) { return vec3f(0.105, 0.12, 0.17) * (0.85 + 0.3 * diff); }
  // La rue éclaire le pied des murs.
  let wall = vec3f(0.13, 0.15, 0.21) * (0.8 + 0.3 * diff) + vec3f(0.32, 0.2, 0.08) * exp(-s.height / 3.5);
  // Chaque fenêtre tire au sort : allumée ou non, chaude ou froide. Les vitrines restent éclairées.
  let rr = nvHash(f.cell + vec2f(f32(s.id) * 3.1, 7.0));
  let on = select(step(0.52, rr), step(0.2, rr), f.shop > 0.5);
  let warm = mix(vec3f(1.0, 0.7, 0.36), vec3f(1.0, 0.86, 0.6), fract(rr * 7.0));
  let tone = select(warm, vec3f(0.72, 0.84, 1.0), fract(rr * 13.0) > 0.82);
  let light = mix(vec3f(0.05, 0.065, 0.1), tone * (1.05 + 0.2 * f.shop), on);
  // De loin, la façade garde la lumière moyenne de ses fenêtres.
  let avg = f.cover * 0.5 * vec3f(1.0, 0.78, 0.5);
  return mix(wall + avg * (1.0 - f.detail), light, f.pane * f.detail);
}`;

/** Chaussées gris ardoise, des flaques de lumière orangée tous les 30 m environ. */
const ROUTES_NUIT = /* wgsl */ `
fn nvHashR(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn surface(s: Surface) -> vec3f {
  let c = s.color;
  if (s.kind == 1u || s.kind == 6u) { return c * 0.3; }
  if (c.r - c.b > 0.05) { return vec3f(0.24, 0.22, 0.2); }
  if (c.g > c.r + 0.04) { return vec3f(0.16, 0.27, 0.22); }
  // Lampadaires : un point par cellule de 32 m, posé au hasard dans sa cellule.
  let g = s.world.xy / 32.0;
  let cell = floor(g);
  let at = cell + vec2f(0.2, 0.2) + 0.6 * vec2f(nvHashR(cell), nvHashR(cell + 17.0));
  let pool = exp(-dot(g - at, g - at) * 18.0);
  return vec3f(0.27, 0.3, 0.37) + vec3f(0.55, 0.36, 0.14) * pool;
}`;

const POST_NUIT = post({
  casing: '0.42, 0.47, 0.58',
  outline: '0.42, 0.5, 0.68',
  shore: '0.2, 0.36, 0.55',
  haze: 'vec3f(0.07, 0.09, 0.15)',
  sky: /* wgsl */ `
fn nvStar(r: vec3f) -> f32 {
  let q = floor(normalize(r) * 220.0);
  let h = fract(sin(dot(q, vec3f(12.9898, 78.233, 37.719))) * 43758.5453);
  return step(0.9965, h) * smoothstep(0.02, 0.2, r.z);
}
fn nvSky(r: vec3f) -> vec3f {
  let base = mix(vec3f(0.12, 0.14, 0.22), vec3f(0.02, 0.035, 0.08), smoothstep(0.0, 0.5, r.z));
  return base + vec3f(0.85, 0.88, 1.0) * nvStar(r);
}`,
});

// ---------------------------------------------------------------- réglages
/** Ce que les deux styles partagent : toutes les couches en maillage, la nature du sol en aplats. */
const COMMUN: Partial<Settings> = {
  terrain: 'mesh', buildings: 'mesh', vegetation: 'mesh', roads: 'mesh', water: 'mesh',
  buildingsRadius: 0, vegetationRadius: 1200, roadsRadius: 1500, waterRadius: 2500,
  colorMode: 'carte', terrainColors: 'auto', terrainShading: 0, carteOutline: 0.2,
  buildingColors: 'custom', buildingPhoto: 0, buildingShading: 0.3,
  treeColors: 'custom', treePhoto: 0, treeShading: 0.6, treeMinHeight: 2,
  roadNatures: ['motorway', 'dual', 'single', 'ramp', 'roundabout', 'gravel', 'track', 'path', 'cycleway'],
  roadMarkings: 'none', roadWear: 0, roadPhoto: 0, roadBridges: true, roadColor: '#fafafa', cycleColor: '#cfe8cf',
  waterColors: 'custom',
  edl: false, fog: 0, distanceFog: false, exposure: 1,
  buildingEdges: true, buildingEdgeParts: 'outline', buildingEdgeWidth: 1, buildingEdgeFade: 1200,
  labels: '2d', labelKinds: ['city', 'district', 'hamlet', 'water', 'street'],
  labelFont: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', labelWeight: 600, labelHalo: 2,
};

export const JOUR: MapStyle = {
  label: 'Jour',
  description: 'Un plan de ville clair : façades à fenêtres, chaussées blanches cernées, parcs et eau en aplats.',
  animated: false,
  settings: {
    ...COMMUN,
    carteTheme: {
      inconnu: '#ebe7e0', batiment: '#e5e1da', permeable: '#ebe6dc', impermeable: '#e9e5de',
      piscine: '#a6d8f2', sol_nu: '#ebe4d6', eau: '#a6d4f0', neige: '#ffffff', conifere: '#c4e3b8',
      feuillu: '#cde9c1', broussaille: '#d6ecc9', vigne: '#e2edd2', pelouse: '#d2ecc6',
      culture: '#eff1df', terre_labouree: '#eee8d8', serre: '#e9ecef', coupe: '#dcead0',
      autre: '#e9e6e0', route: '#f1eee8',
    },
    buildingRoofColor: '#f6f4f0', buildingWallColor: '#ece6dc',
    buildingEdgeColor: '#a79f93', buildingEdgeOpacity: 0.55,
    treeBroadleafColor: '#a6d495', treeConiferColor: '#8cc28a', treeShrubColor: '#bfe2ad', treeTrunkColor: '#bcae9c',
    waterColor: '#9fd0ef',
    labelColor: '#3a4250', labelStreetColor: '#5d6674', labelWaterColor: '#2f6f9c', labelHaloColor: '#ffffff',
  },
  shaders: { buildings: BATI_JOUR, roads: ROUTES_JOUR, terrain: TERRAIN, post: POST_JOUR },
};

export const NUIT: MapStyle = {
  label: 'Nuit',
  description: 'La même ville le soir : fenêtres allumées, lampadaires sur la chaussée, ciel étoilé.',
  animated: false,
  settings: {
    ...COMMUN,
    carteTheme: {
      inconnu: '#1b2130', batiment: '#1f2534', permeable: '#1d2331', impermeable: '#1e2433',
      piscine: '#1d3a5a', sol_nu: '#1f2430', eau: '#14304d', neige: '#3a4254', conifere: '#17291f',
      feuillu: '#1a2e23', broussaille: '#1d3026', vigne: '#1f2c25', pelouse: '#1b3026',
      culture: '#21282a', terre_labouree: '#232527', serre: '#22283a', coupe: '#1c2a24',
      autre: '#1d2230', route: '#2a303e',
    },
    buildingRoofColor: '#1c2130', buildingWallColor: '#222838',
    buildingEdgeColor: '#5d6c8c', buildingEdgeOpacity: 0.6,
    treeBroadleafColor: '#22392d', treeConiferColor: '#1b3026', treeShrubColor: '#28402f', treeTrunkColor: '#2a2a2e',
    waterColor: '#12304f',
    labelColor: '#e6eaf2', labelStreetColor: '#b4bdcc', labelWaterColor: '#8ab8e0', labelHaloColor: '#121826',
  },
  shaders: { buildings: BATI_NUIT, roads: ROUTES_NUIT, terrain: TERRAIN, post: POST_NUIT },
};

/** Le tracé de l'itinéraire, pour chaque moment de la journée. */
export const TRACE = {
  jour: { color: '#2f7cf6', casingColor: '#1a56c4', width: 7, minWidth: 8, casingWidth: 2, markers: false },
  nuit: { color: '#4d9bff', casingColor: '#bcd8ff', width: 7, minWidth: 8, casingWidth: 1.5, markers: false },
} as const;
