// La carte sous la neige, côté Douar : du relief nu, des chalets de près, rien d'autre (ni photo, ni routes, ni eau, ni
// arbres LiDAR : la forêt est la nôtre, sans une tuile). La couleur du sol n'est pas décidée ici : le terrain écrit sa
// NORMALE dans l'image brute, que la passe des pistes relit pour éclairer la neige avec le soleil du moment. `post`
// en fait une neige simple, vue seulement avant que la passe n'arrive. Pas de FXAA : la passe lisse elle-même les bords.
//
// Aucun shader ne lit l'heure : la carte ne redessine que quand la vue bouge. La nuit passe par une couleur de réglage
// (`nuitBatiments`), sans recompiler. Les noms maison commencent par sk : d'autres sont pris par le code des couches.

import type { MapStyle, Settings } from '@parcelx/douar';

const TERRAIN = /* wgsl */ `
fn surface(s: Surface) -> vec3f { return normalize(s.normal) * 0.5 + 0.5; }`;

const POST = /* wgsl */ `
fn post(p: Pixel) -> vec3f {
  if (p.kind == 0u) { return mix(vec3f(0.80, 0.88, 0.95), vec3f(0.36, 0.58, 0.85), smoothstep(0.0, 0.5, p.ray.z)); }
  if (p.kind != 2u) { return p.color; }
  let n = p.color * 2.0 - 1.0;
  return mix(vec3f(0.66, 0.76, 0.92), vec3f(0.99, 0.98, 0.96), clamp(0.35 + dot(n, vec3f(-0.62, -0.62, 0.47)) * 0.9, 0.0, 1.0));
}`;

const BATIMENTS = /* wgsl */ `
fn skHash(p: vec2f) -> f32 { var q = fract(vec3f(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn skBande(f: f32, a: f32, b: f32, w: f32) -> f32 { return smoothstep(a - w, a + w, f) * (1.0 - smoothstep(b - w, b + w, f)); }
fn surface(s: Surface) -> vec3f {
  // Le blanc du réglage dit le jour, le noir la nuit.
  let nuit = clamp((0.80 - dot(s.color, vec3f(0.333))) / 0.55, 0.0, 1.0);
  let n = normalize(s.normal); let r = skHash(vec2f(f32(s.id) * 0.73, 3.0)); let r2 = skHash(vec2f(f32(s.id) * 0.29, 11.0));
  let jour = 0.62 + 0.42 * max(dot(n, normalize(vec3f(-0.62, -0.60, 0.50))), 0.0);
  let lune = vec3f(0.17, 0.22, 0.36);
  if (s.kind != 1u) { return mix(vec3f(0.965, 0.97, 0.985) * (0.80 + 0.22 * max(n.z, 0.0)), lune * 1.7, nuit); }
  let cap = round(atan2(n.x, -n.y + 1e-5) * 57.29578) / 57.29578; let t = vec2f(cos(cap), sin(cap));
  let u = dot(s.world.xy, t) / (2.8 + 0.8 * r2); let v = s.height / 2.9; let wu = fwidth(u); let wv = fwidth(v);
  let net = 1.0 - smoothstep(0.15, 0.35, max(wu, wv));
  // Un soubassement clair, puis du bois, miel ou brûlé.
  let bois = mix(vec3f(0.55, 0.36, 0.22), vec3f(0.33, 0.215, 0.15), r) * (1.0 - 0.10 * net * step(0.86, fract(s.height * 4.0)));
  let enduit = mix(vec3f(0.86, 0.82, 0.75), vec3f(0.62, 0.60, 0.57), r2);
  var c = mix(enduit, bois, smoothstep(2.6, 2.9, s.height + step(0.7, r2) * 3.0));
  // La neige tassée au pied, et la dalle des balcons.
  c = mix(c, vec3f(0.93, 0.95, 0.98), (1.0 - smoothstep(0.3, 0.9, s.height)) * 0.9);
  c = mix(c, c * 0.62, net * (1.0 - smoothstep(0.03, 0.12, fract(v))) * step(1.0, v));
  c *= jour;
  let vitre = skBande(fract(u), 0.30, 0.70, wu) * skBande(fract(v), 0.32, 0.80, wv) * step(0.5, s.height);
  let k = mix(0.19, vitre, net); let q = skHash(vec2f(floor(u), floor(v)) + f32(s.id) * 0.37);
  let lampe = mix(vec3f(1.0, 0.68, 0.32), vec3f(1.0, 0.85, 0.60), fract(q * 7.0)) * step(0.42, q);
  let sombre = c * lune * 1.4 + vec3f(0.26, 0.15, 0.06) * exp(-s.height * 0.4);
  return mix(mix(c, vec3f(0.22, 0.28, 0.36), k * 0.85), mix(sombre, mix(vec3f(0.05, 0.07, 0.12), lampe, mix(0.5, 1.0, net)), k), nuit);
}`;

const REGLAGES: Partial<Settings> = {
  terrain: 'mesh', buildings: 'mesh', vegetation: 'hidden', roads: 'hidden', water: 'hidden', labels: 'hidden',
  colorMode: 'shaded', terrainColors: 'custom', terrainColor: '#808080', terrainShading: 0,
  buildingColors: 'custom', buildingRoofColor: '#ffffff', buildingWallColor: '#ffffff', buildingShading: 0, buildingEdges: false, buildingHideLight: true, buildingMinHeight: 2,
  // La brume est peinte par la passe, plus près et plus bleue ; celle-ci ne sert qu'à ne rien demander au-delà.
  distanceFog: true, viewHeight: 0, fogDepth: 0.1, fogColor: '#cddfee', skyColor: '#cddfee', fog: 0,
  edl: false, contours: false, exposure: 1, adaptive: false, antialias: 'none', appearFx: 'none',
};

/** À passer à `DouarMap.create({ style })` ou `map.setStyle()`, puis `map.set(reglages(niveau))`. */
export const HIVER: MapStyle = { label: 'Hiver', description: 'Le relief sous la neige, les chalets, l’horizon des Alpes.', animated: false, settings: REGLAGES, shaders: { terrain: TERRAIN, buildings: BATIMENTS, post: POST } };

/**
 * Selon l'appareil : 0 téléphone modeste, 1 téléphone, 2 ordinateur. La neige est éclairée d'après `relief.ts`, pas d'après
 * les mailles : de grosses mailles ne se voient qu'aux silhouettes. Les chalets ne sont demandés que dans ce rayon, et
 * seulement quand la caméra est plus basse que lui.
 */
export function reglages(niveau: 0 | 1 | 2): Partial<Settings> {
  return {
    ...REGLAGES,
    quality: (['low', 'medium', 'high'] as const)[niveau], maxDpr: [1.5, 2, 2][niveau], budgetMB: [128, 224, 512][niveau],
    viewDistance: [16_000, 26_000, 40_000][niveau], buildingsRadius: [500, 800, 1500][niveau],
  };
}
/** Les fenêtres s'allument : à passer à `map.set()` (la passe des pistes le fait elle-même). `nuit` de 0 à 1. */
export function nuitBatiments(nuit: number): Partial<Settings> {
  const h = Math.round(255 - 215 * Math.min(1, Math.max(0, nuit))).toString(16).padStart(2, '0'), c = `#${h}${h}${h}`;
  return { buildingRoofColor: c, buildingWallColor: c };
}
