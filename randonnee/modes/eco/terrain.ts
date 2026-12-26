// La carte au trait : un seul shader, court, sur le terrain. Ni texture, ni passe `post`, ni bruit : ce qui n'est pas un
// trait est rendu à la couleur du fond, sans calcul de lumière.
//
// ÉQUIDISTANCE. Elle vient de la taille d'un pixel à cette distance (pas de la pente : des courbes serrées doivent
// continuer à dire « raide »). 10, 20, 50, 100 puis 500 m ; une famille s'efface en fondu pendant que la suivante est déjà
// là. La courbe des 100 m est TOUJOURS la maîtresse, de près comme de loin : un repère qui ne change pas de sens.
// MOIRÉ. Une famille s'efface aussi là où ses traits se toucheraient (falaise, vue rasante), avant que l'écran ne
// les échantillonne mal ; les maîtresses, cinq fois plus espacées, y restent.
// RELIEF. Courbes éclairées (Tanaka) : vives sur le versant au jour, sourdes sur l'autre. La lumière vient du haut
// gauche de l'ÉCRAN, pas du nord-ouest : carte tournée, une crête ne se lit jamais comme un ravin.
//
// Les noms commencent par ec : les autres peuvent être pris par le code de la couche.

// L'encre arrive en paramètres (`P.fond`, `P.trait_`…) : changer de teinte ne recompile rien.

import type { Encre } from './teintes';

const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
/** L'encre, telle que chaque couche la lit. */
export const encrer = ({ fond, trait, eau, gras, fin, crete, relief }: Encre) => ({
  terrain: { fond: rgb(fond), trait_: rgb(trait), gras, fin, relief },
  water: { fond: rgb(fond), eau: rgb(eau) },
  post: { trait_: rgb(trait), eau: rgb(eau), crete },
});

const COURBE = /* wgsl */ `
// Une courbe tous les \`pas\` mètres : part du pixel couverte par un trait de \`l\` px. \`g\` : mètres d'altitude par pixel.
fn ecCourbe(z: f32, pas: f32, g: f32, l: f32) -> f32 {
  let d = abs(fract(z / pas + 0.5) - 0.5) * pas / g;
  return clamp(0.5 * l + 0.5 - d, 0.0, 1.0) * clamp((pas / g - 2.5) * 0.3, 0.0, 1.0);
}`;

export const TERRAIN = /* wgsl */ `${COURBE}
fn surface(s: Surface) -> vec3f {
  let z = s.world.z;
  let g = max(length(vec2f(dpdx(z), dpdy(z))), 1e-4);
  // Le rayon du pixel à 1 m : sa dérivée est l'axe horizontal de l'écran, et sa longueur la taille d'un pixel.
  let r = s.position / s.depth;
  let ex = dpdx(r);
  let p = length(ex);
  let k = log2(s.depth * p);
  // Ce qui reste de chaque famille à cette distance (10, 20, 50 et 100 m).
  let w = clamp((vec4f(1.0, 2.0, 3.2, 5.0) - k) * vec4f(1.0, 1.0, 1.0, 0.55), vec4f(0.0), vec4f(1.0));
  let fin = max(max(ecCourbe(z, 10.0, g, P.gras) * w.x, ecCourbe(z, 20.0, g, P.gras) * w.y), ecCourbe(z, 50.0, g, P.gras) * w.z * (1.0 - w.y));
  let cent = ecCourbe(z, 100.0, g, 1.35 * P.gras) * w.w;
  let cinq = ecCourbe(z, 500.0, g, 1.7 * P.gras) * (1.0 - w.w);
  let trait_ = max(P.fin * fin, max(0.9 * cent, cinq));
  // Éclairage du trait : versant vers le haut gauche de l'écran, vers la gauche quand la vue se couche.
  let n = normalize(s.normal);
  let h = length(n.xy);
  let couche = -dpdy(r).z / p;
  let vers = -ex.xy / p + vec2f(-ex.y, ex.x) / p * (1.0 - 1.6 * couche);
  let jour = 1.0 - 0.45 * abs(P.relief) + P.relief * dot(n.xy, vers) / max(h * length(vers), 1e-4);
  // Un plan d'eau n'a pas de pente : pas de courbe qui s'y répand.
  let plat = clamp(h * 90.0 - 0.4, 0.0, 1.0);
  return mix(P.fond, P.trait_, trait_ * jour * plat);
}`;

// L'eau : les ruisseaux en trait, les lacs et la mer au fond de la carte, à peine lignés comme sur une carte marine.
export const EAU = /* wgsl */ `${COURBE}
// Un peu plus près de l'oeil, le long du regard (donc au même pixel) : le relief grossier du mode ne mange plus les rives.
fn vertex(v: Vertex) -> vec3f { return v.position * 0.994; }
fn surface(s: Surface) -> vec3f {
  let y = s.world.y;
  let ligne = ecCourbe(y, 32.0, max(length(vec2f(dpdx(y), dpdy(y))), 1e-4), 1.0);
  return mix(P.fond, P.eau, select(0.25 * ligne, 0.65, s.kind == 1u));
}`;

// Les crêtes : un trait là où le relief en cache un autre, ou se détache du ciel. Sur un plan, 1 / distance varie en ligne
// droite d'un pixel à l'autre : seul un vrai saut donne une seconde différence. Quatre lectures, rien pour le ciel.
// Et la rive des lacs, là où l'eau s'arrête.
export const CRETES = /* wgsl */ `
fn ecInv(p: vec2f) -> f32 { let d = sceneDepth(p); return select(0.0, 1.0 / d, d > 0.0); }
fn ecTerre(p: vec2f) -> f32 { return select(1.0, 0.0, sceneKind(p) == 9u); }
fn post(p: Pixel) -> vec3f {
  if (p.depth <= 0.0) { return p.color; }
  // La couleur reçue est lissée : relue au pixel près (sceneColor), elle hacherait les courbes.
  if (p.kind == 9u) {
    // Les huit voisins, pas quatre : la rive reste continue en diagonale, et un peu plus douce.
    let q = p.pixel; let x = vec2f(1.0, 0.0); let u = vec2f(1.0, -1.0);
    let terre = ecTerre(q + x) + ecTerre(q - x) + ecTerre(q + x.yx) + ecTerre(q - x.yx) + 0.6 * (ecTerre(q + u) + ecTerre(q - u) + ecTerre(q + u.xx) + ecTerre(q + u.yy));
    return mix(p.color, P.eau, min(terre, 1.0));
  }
  // En diagonale : le trait reste d'un seul tenant quand la crête est oblique.
  let u = vec2f(1.0, -1.0);
  let c = 2.0 - p.depth * vec2f(ecInv(p.pixel + u) + ecInv(p.pixel - u), ecInv(p.pixel + u.xx) + ecInv(p.pixel + u.yy));
  let saut = max(c.x, c.y);
  return mix(p.color, P.trait_, P.crete * smoothstep(0.012, 0.05, saut));
}`;
