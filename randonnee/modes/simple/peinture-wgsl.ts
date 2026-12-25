// La peinture du mode simple : quatre shaders posés sur les couches de Douar (contrat : guide « Shaders » du SDK).
//
// Rien ne lit l'heure : la carte ne redessine que quand la vue bouge. La nuit et les options arrivent par les couleurs de
// réglage (`terrainColor` = nuit, courbes, finesse ; eau et bâti = nuit), donc sans recompiler.
// `s.world.xy` revient tous les 1024 m : tout motif a une maille en puissance de deux, hachée modulo 1024. Chaque motif
// choisit sa maille d'après la taille d'un pixel au sol et fond d'une maille à l'autre : ni crénelage ni moiré au loin.
// Les noms maison commencent par sp : d'autres sont pris par le code des couches.

import { TEINTES as T, wgsl as c } from './couleurs';

/** Commun aux couches : hachage, bruit, nuit, air. */
const COMMUN = /* wgsl */ `
fn spHash(p: vec3i) -> f32 {
  var h = u32(p.x) * 374761393u + u32(p.y) * 668265263u + u32(p.z) * 2246822519u;
  h = (h ^ (h >> 13u)) * 1274126177u; h = h ^ (h >> 16u);
  return f32(h & 0xffffu) / 65535.0;
}
/** Bruit de valeur, maille m (m, puissance de deux), sans couture tous les 1024 m. */
fn spBruit(p: vec2f, m: f32, g: i32) -> f32 {
  let q = p / m; let i = floor(q); var f = q - i; f = f * f * (3.0 - 2.0 * f);
  let k = i32(round(1024.0 / m)) - 1; let a = vec2i(i) & vec2i(k); let b = (vec2i(i) + 1) & vec2i(k);
  return mix(mix(spHash(vec3i(a, g)), spHash(vec3i(b.x, a.y, g)), f.x), mix(spHash(vec3i(a.x, b.y, g)), spHash(vec3i(b, g)), f.x), f.y);
}
/** Un grain de n pixels à l'écran, accroché au sol : deux mailles voisines fondues. */
fn spGrain(p: vec2f, pas: f32, n: f32, g: i32) -> f32 {
  let l = clamp(log2(max(pas * n, 1e-3)), -4.0, 9.0); let e = floor(l); let t = l - e;
  let v = mix(spBruit(p, exp2(e), g), spBruit(p, exp2(e + 1.0), g), t) - 0.5;
  return v / sqrt(1.0 - 2.0 * t * (1.0 - t));   // le mélange de deux bruits est plus pâle : on lui rend sa force
}
fn spNuit(k: vec3f, n: f32) -> vec3f { return mix(k, (k * 0.65 + 0.35 * dot(k, vec3f(0.30, 0.55, 0.15))) * vec3f(0.31, 0.38, 0.56) + vec3f(0.012, 0.018, 0.045), n); }
/** L'air devant le lointain : bleu, et d'autant plus loin que l'on est haut. position : depuis la caméra. */
fn spAir(k: vec3f, position: vec3f, nuit: f32) -> vec3f {
  let d = length(position.xy); let h = max(-position.z, 0.0);
  let a = 1.0 - exp(-max(d - 1200.0 - 1.5 * h, 0.0) / (11000.0 + 9.0 * h));
  let bleu = mix(vec3f(0.735, 0.800, 0.875), vec3f(0.165, 0.215, 0.335), nuit);
  return mix(k, bleu, a * 0.86);
}`;

export const TERRAIN = /* wgsl */ `${COMMUN}
/** Teinte du sol à plat selon l'altitude. */
fn spSol(z: f32) -> vec3f {
  var k = mix(${c(T.vallon)}, ${c(T.alpage)}, smoothstep(900.0, 1750.0, z));
  k = mix(k, ${c(T.pelouse)}, smoothstep(1800.0, 2300.0, z));
  k = mix(k, ${c(T.pierrier)}, smoothstep(2300.0, 2650.0, z));
  k = mix(k, ${c(T.haut)}, smoothstep(2650.0, 3000.0, z));
  return mix(k, ${c(T.cime)}, smoothstep(3000.0, 3400.0, z));
}
fn surface(s: Surface) -> vec3f {
  let nuit = s.color.r; let courbes = s.color.g; let fin = s.color.b;
  let n = normalize(s.normal); let raide = length(n.xy) / max(n.z, 0.05);
  // Mètres au sol par pixel, le long et en travers (au rasant, le long est bien plus grand).
  let ax = dpdx(s.world); let ay = dpdy(s.world); let pas = max(length(ax), length(ay)); let dz = abs(ax.z) + abs(ay.z);
  let w = s.world.xy;

  // Les lavis ont des bords irréguliers, comme au pinceau : un bruit large décale l'altitude et la pente où l'on change de teinte.
  let large = (spBruit(w, 256.0, 3) - 0.5) * (1.0 - smoothstep(12.0, 40.0, pas)); let moyen = (spBruit(w, 64.0, 5) - 0.5) * (1.0 - smoothstep(16.0, 48.0, pas));
  let z = s.world.z + 220.0 * large + 90.0 * moyen;
  var k = spSol(z);
  k *= 1.0 + 0.05 * large + 0.05 * moyen;
  // De près, des touches de pinceau : le vert tire un peu vers l'olive ou vers la menthe d'une touffe à l'autre.
  let pres = (1.0 - smoothstep(0.7, 5.0, pas)) * (1.0 - 0.75 * smoothstep(2250.0, 2700.0, z));
  if (pres > 0.01 && fin > 0.2) {
    let t = (spBruit(w + vec2f(6.0 * moyen, 0.0), 8.0, 41) - 0.5) + 0.8 * (spBruit(w, 2.0, 43) - 0.5) * (1.0 - smoothstep(0.4, 1.6, pas));
    k *= 1.0 + pres * t * vec3f(0.17, 0.10, 0.19);
  }
  // La roche. Au loin les mailles sont grosses et rabotent les falaises : le seuil descend avec la distance.
  // Ses coups de plume descendent la pente : un bruit étiré dans ce sens, en quelques lectures.
  let loin = smoothstep(2000.0, 16000.0, s.depth);
  let seuil = mix(0.98, 0.66, loin) + 0.30 * moyen + 0.12 * large;
  if (raide > seuil - 0.35) {
    var plume = 0.0;
    if (fin > 0.2) {
      let bas = n.xy / max(length(n.xy), 0.01) * pas * 3.2;
      let lus = select(2, 4, fin > 0.9);   // deux lectures suffisent aux petits pixels d'un téléphone
      for (var i = 0; i < lus; i++) { plume += spGrain(w + bas * f32(i), pas, 3.2, 11); }
      plume *= select(0.65, 0.40, fin > 0.9);
    }
    let roche = smoothstep(seuil - 0.02, seuil + 0.22, raide + 0.34 * plume);
    var r = mix(${c(T.roche)}, ${c(T.falaise)}, 0.75 * smoothstep(1.2, 2.6, raide));
    r *= 1.0 + 0.10 * plume - 0.20 * smoothstep(0.08, 0.40, plume) * smoothstep(0.75, 0.1, n.x * -0.60 + n.y * 0.55 + n.z * 0.62);
    k = mix(k, r, roche * 0.9);
  }

  // Lumière du nord-ouest, comme sur toutes les cartes. L'ombre n'est pas grise : elle est violette, et garde de l'air.
  let l = dot(n, normalize(vec3f(-0.60, 0.55, 0.62)));
  let ombre = mix(vec3f(0.60, 0.585, 0.76), vec3f(0.835, 0.815, 0.885), smoothstep(-0.45, 0.30, l));
  k *= mix(ombre, vec3f(0.985, 0.98, 0.97), smoothstep(0.12, 0.62, l)) * mix(vec3f(1.0), vec3f(1.075, 1.05, 0.985), smoothstep(0.60, 0.98, l));

  // Courbes : 100 m, et 20 m de près. Elles s'effacent avant de se toucher.
  if (courbes > 0.01) {
    let g = max(dz, 1e-4);
    let c1 = abs(fract(s.world.z / 100.0 + 0.5) - 0.5) * 100.0 / g; let c2 = abs(fract(s.world.z / 20.0 + 0.5) - 0.5) * 20.0 / g;
    let t1 = (1.0 - smoothstep(0.35, 1.25, c1)) * smoothstep(7.0, 18.0, 100.0 / g) * (1.0 - smoothstep(9.0, 16.0, pas)); let t2 = (1.0 - smoothstep(0.2, 1.0, c2)) * smoothstep(9.0, 22.0, 20.0 / g);
    k = mix(k, k * vec3f(0.66, 0.56, 0.55), courbes * smoothstep(0.05, 0.17, raide) * max(0.36 * t1, 0.17 * t2));
  }

  // Le papier.
  k *= 1.0 + (0.075 * spGrain(w, pas, 2.2, 17) * (1.0 - smoothstep(9.0, 26.0, pas)) + 0.05 * spGrain(w, pas, 9.0, 23) * (1.0 - smoothstep(4.0, 12.0, pas))) * smoothstep(0.0, 0.3, fin + 0.15);
  return spAir(spNuit(k, nuit), s.position, nuit);
}`;

export const EAU = /* wgsl */ `${COMMUN}
/** Un ruisseau est à peine avancé vers l'œil : le sol, à grosses mailles au loin, le coupe moins en tirets. Pas davantage :
 *  ce qui est posé sur la carte lit cette distance, avec 0,4 % de tolérance. */
fn vertex(v: Vertex) -> vec3f { return select(v.position, v.position * 0.997, v.kind == 1u); }
fn surface(s: Surface) -> vec3f {
  let nuit = s.color.r; let pas = max(length(dpdx(s.world.xy)), length(dpdy(s.world.xy)));
  // La nuit, l'eau est plus claire que le sol : elle garde la lumière du ciel.
  if (s.kind == 1u) { return spAir(mix(${c(T.ruisseau)}, vec3f(0.42, 0.60, 0.80), nuit), s.position, nuit); }
  // Au rasant, le lac prend la couleur du ciel ; vu d'en haut, sa couleur profonde. De larges touches à plat.
  let v = normalize(-s.position); let f = pow(1.0 - clamp(v.z, 0.0, 1.0), 2.5);
  var k = mix(${c(T.lac)}, ${c(T.lacClair)}, 0.12 + 0.8 * f);
  k *= 1.0 + 0.07 * (spBruit(s.world.xy, 64.0, 31) - 0.5) + 0.05 * spGrain(s.world.xy, pas, 2.2, 17);
  return spAir(mix(k, k * vec3f(0.62, 0.66, 0.78), nuit), s.position, nuit);
}`;

export const BATIMENTS = /* wgsl */ `${COMMUN}
fn surface(s: Surface) -> vec3f {
  let nuit = s.color.r; let n = normalize(s.normal); let r = spHash(vec3i(i32(s.id), 7, 1));
  let l = 0.70 + 0.34 * smoothstep(-0.3, 0.9, dot(n, normalize(vec3f(-0.60, 0.55, 0.62))));
  let ombre = mix(vec3f(0.62, 0.60, 0.78), vec3f(1.0), smoothstep(0.66, 0.95, l)) * (0.55 + 0.45 * smoothstep(0.6, 0.9, l));
  if (s.kind != 1u) { return spAir(spNuit(mix(${c(T.toit)}, ${c(T.toitSombre)}, r) * mix(ombre, vec3f(1.0), 0.45), nuit), s.position, nuit); }
  // Un soubassement clair, du bois au-dessus.
  let w = max(fwidth(s.height), 1e-3);
  var k = mix(${c(T.mur)}, ${c(T.bois)}, smoothstep(2.4 - w, 2.4 + w, s.height) * step(0.35, r));
  return spAir(spNuit(k * ombre, nuit), s.position, nuit);
}`;

export const IMAGE = /* wgsl */ `
fn spInv(px: vec2f) -> f32 { let d = sceneDepth(px); return select(0.0, 1.0 / max(d, 0.01), d > 0.0); }
fn post(p: Pixel) -> vec3f {
  // p.color est lue entre deux pixels : contre le ciel elle prend un peu de noir. La couleur exacte vient de sceneColor.
  let ciel = p.kind == 0u; var k = p.color; if (!ciel) { k = sceneColor(p.pixel); }
  if (ciel) {
    // Le ciel de Douar, déjà aux couleurs du jour ou de la nuit ; un voile chaud à l'horizon, et des étoiles.
    let nuit = clamp((0.62 - p.color.b) / 0.35, 0.0, 1.0);
    k += vec3f(0.035, 0.012, -0.035) * (1.0 - nuit) * exp(-abs(p.ray.z) * 9.0);
    if (nuit > 0.4 && p.ray.z > 0.04) {
      let q = p.ray.xy / (1.0 + p.ray.z) * 90.0; let i = floor(q); let h = spEtoile(i);
      let e = length(q - i - 0.5 - 0.3 * vec2f(fract(h * 71.0) - 0.5, fract(h * 173.0) - 0.5)); let w = max(fwidth(q.x) + fwidth(q.y), 0.02);
      k += vec3f(0.75, 0.80, 0.9) * (1.0 - smoothstep(0.03, 0.03 + w, e)) * step(0.93, h) * fract(h * 311.0) * (nuit - 0.4) / 0.6;
    }
  }
  // L'encre des crêtes. 1/distance est plane sur un plan : un écart à cette règle est une vraie rupture, pas une pente fuyante.
  // Le trait est posé au bord de la crête et déborde, plus pâle, derrière elle selon le nombre de voisins : il est lissé.
  let i0 = select(1.0 / max(p.depth, 0.01), 0.0, ciel);
  let dirs = array<vec2f, 4>(vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(1.0, 1.0), vec2f(1.0, -1.0));
  var bord = 0.0; var derriere = 0.0; var vers = vec2f(0.0); var pres = 1.0 / 9000.0;
  for (var j = 0; j < 4; j++) {
    let v = vec2f(spInv(p.pixel + dirs[j]), spInv(p.pixel - dirs[j])); let o = v.yx;
    if (!ciel) {
      let f = smoothstep(vec2f(0.035), vec2f(0.20), (i0 - v - max(o - i0, vec2f(0.0))) / i0);
      bord += f.x + f.y; vers -= dirs[j] * (f.x - f.y);
    }
    let q = smoothstep(vec2f(0.035), vec2f(0.20), (v - i0 - max(i0 - o, vec2f(0.0))) / max(v, vec2f(1e-9)));
    derriere += q.x + q.y; vers += dirs[j] * (q.x - q.y);
    pres = max(pres, max(v.x, v.y));
  }
  let encre = max(0.62 * smoothstep(0.0, 3.0, bord), 0.62 * smoothstep(0.5, 5.0, derriere)) / (1.0 + 1.0 / (9000.0 * pres));
  if (encre > 0.01) {
    // La teinte vient d'un peu plus bas sur la crête : son dernier pixel est souvent déjà celui de l'autre versant.
    let bas = sceneColor(p.pixel + vers / max(length(vers), 0.01) * select(1.6, 2.4, derriere > bord));
    return mix(k, bas * ${c(T.encre)} * 1.35, encre);
  }
  // La rive d'un lac se cerne ; un ruisseau trop fin pour ses pixels garde un filet plein, et n'est pas cerné.
  if (p.kind != 9u && p.kind != 2u) { return k; }
  var eau = 0.0; for (var j = 0; j < 4; j++) { eau += select(0.0, 1.0, sceneKind(p.pixel + dirs[j]) == 9u) + select(0.0, 1.0, sceneKind(p.pixel - dirs[j]) == 9u); }
  let air = 1.0 / (1.0 + p.depth / 9000.0);
  if (p.kind == 9u) {
    if (eau > 6.5) { return k; }
    var corps = 0.0; for (var j = 0; j < 4; j++) { corps += select(0.0, 1.0, sceneKind(p.pixel + dirs[j] * 6.0) == 9u) + select(0.0, 1.0, sceneKind(p.pixel - dirs[j] * 6.0) == 9u); }
    return mix(k, k * ${c(T.rive)} * 1.35, 0.6 * smoothstep(1.5, 3.0, corps) * air);
  }
  if (eau > 5.5) { return max(sceneColor(p.pixel + vec2f(0.0, 3.0)), sceneColor(p.pixel - vec2f(0.0, 3.0))); }   // un trou entre deux dalles d'un lac
  return mix(k, ${c(T.ruisseau)} * (0.30 + dot(k, vec3f(0.33))), 0.8 * smoothstep(0.0, 3.5, eau));
}
fn spEtoile(i: vec2f) -> f32 { var q = fract(vec3f(i.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }`;
