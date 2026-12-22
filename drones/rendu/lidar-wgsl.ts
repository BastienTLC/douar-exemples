// Le code WGSL du LiDAR embarqué : tir des rayons, tri des points visibles, dessin.

import { VUE_WGSL } from './moteur';
import { TABLE_WGSL } from './lidar-relief';
import { volumeWGSL } from './volume';

/** Cases du nuage (une puissance de 2) : 16 octets chacune. */
export const CASES = 1 << 21;
/** Points dessinés dans une image, au plus. */
export const VISIBLES = 1 << 19;
/** Rayons dessinés en vol, au plus. */
export const TRAITS = 6144;
export const CAPSULES = 256, INCONNUS = 256, SECTEURS = 72, BITS = 256;
/** Mots du tampon de retour : 4 compteurs, distances et tirs par secteur, voxels déjà signalés, positions. */
export const MOTS_RETOUR = 4 + 2 * SECTEURS + BITS + 3 * INCONNUS;
export const FLOTTANTS_U = 72 + CAPSULES * 8;

const UNIFORME = /* wgsl */ `
struct Reglages {
  o0: vec4f, o1: vec4f,                       // capteur au début et à la fin de l'image (local) ; w = rayons, seconde
  x0: vec4f, y0: vec4f, z0: vec4f,            // axes au début ; w = tour, tours pendant l'image, canaux
  x1: vec4f, y1: vec4f, z1: vec4f,            // axes à la fin ; w = premier canal, champ horizontal (rad), site mini (rad)
  tir: vec4f,                                 // site maxi (rad), portée, bruit (m), célérité montrée (m/s)
  vie: vec4f,                                 // persistance (s), couleur, graine, nombre de capsules
  filet: vec4f,                               // premier trait, un rayon sur, traits visibles, nuage visible
  temps: vec4f,                               // durée de l'image (s), échelle du tampon de la carte
  vp: mat4x4f,
  vue: vec4f,                                 // origine de la grille - caméra ; w = pixels par mètre à 1 m
  ecran: vec4f,                               // largeur, hauteur, pixels par px CSS, nuit
  capsules: array<vec4f, ${2 * CAPSULES}>,
};
const CASES = ${CASES}u; const TRAITS = ${TRAITS}u;
`;

const OUTILS = /* wgsl */ `
/** De combien un point peut être derrière la carte et rester montré : elle dessine un maillage un peu différent. */
fn tolerance(w: f32, nature: u32) -> f32 { return 0.45 + 0.012 * w + select(0.0, 1.2, nature == 1u || nature == 3u); }
fn hache(x: u32) -> u32 { var h = x * 0x9E3779B1u; h ^= h >> 15u; h *= 0x85EBCA77u; h ^= h >> 13u; h *= 0xC2B2AE3Du; h ^= h >> 16u; return h; }
fn octa(n: vec3f) -> vec2f {
  let m = n / (abs(n.x) + abs(n.y) + abs(n.z)); let s = select(vec2f(-1.0), vec2f(1.0), m.xy >= vec2f(0.0));
  return select((1.0 - abs(m.yx)) * s, m.xy, m.z >= 0.0) * 0.5 + 0.5;
}
fn deocta(e: vec2f) -> vec3f {
  let f = e * 2.0 - 1.0; var n = vec3f(f, 1.0 - abs(f.x) - abs(f.y)); let t = max(-n.z, 0.0);
  n = vec3f(n.xy + select(vec2f(t), vec2f(-t), n.xy >= vec2f(0.0)), n.z);
  return normalize(n);
}
// Un point du nuage : instant d'arrivée (ms), x|y, z|normale, nature|inconnu|revu|taille|éclat|distance.
struct Lu { p: vec3f, n: vec3f, nature: u32, inconnu: bool, revu: bool, taille: u32, eclat: f32, d: f32 };
fn lire(a: u32, b: u32, c: u32, dims: vec3f) -> Lu {
  var o: Lu;
  o.p = vec3f(f32(a & 65535u), f32(a >> 16u), f32(b & 65535u)) / 65535.0 * dims;
  o.n = deocta(vec2f(f32((b >> 16u) & 255u), f32(b >> 24u)) / 255.0);
  o.nature = c & 7u; o.inconnu = (c & 8u) != 0u; o.revu = (c & 16u) != 0u; o.taille = (c >> 5u) & 3u;
  o.eclat = f32((c >> 8u) & 255u) / 255.0; o.d = f32(c >> 16u) * 0.01;
  return o;
}
`;

// ---------------------------------------------------------------- les rayons
export const TRACER = /* wgsl */ `${UNIFORME}${volumeWGSL(1)}${TABLE_WGSL}${OUTILS}
struct Point { t: atomic<u32>, a: u32, b: u32, c: u32 };
struct Trait { o: vec4f, f: vec4f };
@group(0) @binding(0) var<uniform> U: Reglages;
@group(0) @binding(1) var<storage, read_write> nuage: array<Point>;
@group(0) @binding(2) var<storage, read_write> liste: array<atomic<u32>>;    // [0] = combien, puis les cases prises
@group(0) @binding(3) var<storage, read_write> retour: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> traits: array<Trait>;
@group(0) @binding(5) var<storage, read> murs: array<vec4f>;
@group(0) @binding(6) var<storage, read> cols: array<u32>;
@group(0) @binding(7) var<storage, read> table: array<u32>;

var<private> graine: u32;
fn alea() -> f32 { graine = hache(graine + 0x6D2B79F5u); return f32(graine >> 8u) / 16777216.0; }

/** Le seau d'un voxel dans la table des vrais points, ou 0xffffffff. */
fn seau(v: vec3i) -> u32 {
  if (any(v < vec3i(0)) || any(v >= vec3i(G.n.xyz))) { return 0xffffffffu; }
  let cle = cleVoxel(v); let h = melange(cle);
  for (var k = 0u; k < 8u; k++) {
    let s = ((h + k) & (SEAUX - 1u)) * 4u; let r = table[s];
    if (r == cle) { return s; }
    if (r == 0u) { break; }
  }
  return 0xffffffffu;
}
fn deplier(v: vec3i, mot: u32) -> vec3f {
  return (vec3f(v) + (vec3f(f32(mot & 1023u), f32((mot >> 10u) & 1023u), f32((mot >> 20u) & 1023u)) + 0.5) / 1024.0) * vec3f(G.dims.w, G.dims.w, G.n.w);
}
/** Un vrai point LiDAR du voxel de p : xyz, w = 1 s'il y en a un. */
fn vraiPoint(p: vec3f, hasard: u32) -> vec4f {
  let v = vec3i(floor(p / vec3f(G.dims.w, G.dims.w, G.n.w))); let s = seau(v);
  if (s == 0xffffffffu) { return vec4f(0.0); }
  for (var k = 0u; k < 3u; k++) { let m = table[s + 1u + (hasard + k) % 3u]; if (m != 0u) { return vec4f(deplier(v, m), 1.0); } }
  return vec4f(0.0);
}
/** Le plan du toit autour de q, passé par les vrais points voisins : normale, w = altitude (-1 : inconnue). */
fn toitEn(q: vec3f) -> vec4f {
  let pas = vec3f(G.dims.w, G.dims.w, G.n.w); let v = vec3i(floor(q / pas));
  var s = 0.0; var sx = 0.0; var sy = 0.0; var sz = 0.0; var sxx = 0.0; var sxy = 0.0; var syy = 0.0; var sxz = 0.0; var syz = 0.0;
  for (var k = -1; k <= 1; k++) { for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
    let w = v + vec3i(i, j, k); let b = seau(w);
    if (b == 0xffffffffu) { continue; }
    for (var m = 0u; m < 3u; m++) {
      let mot = table[b + 1u + m];
      if (mot == 0u || (mot >> 30u) != 1u) { continue; }
      let e = deplier(w, mot) - q;
      let l = exp(-dot(e.xy, e.xy) / 2.2) * exp(-e.z * e.z / 2.5);
      s += l; sx += l * e.x; sy += l * e.y; sz += l * e.z; sxx += l * e.x * e.x; sxy += l * e.x * e.y; syy += l * e.y * e.y; sxz += l * e.x * e.z; syz += l * e.y * e.z;
    }
  } } }
  if (s < 0.35) { return vec4f(0.0, 0.0, 1.0, -1.0); }
  // Moindres carrés z = c + a x + b y, tenus vers l'horizontale quand les points manquent.
  let mx = sx / s; let my = sy / s; let mz = sz / s;
  let xx = sxx / s - mx * mx + 0.08; let yy = syy / s - my * my + 0.08; let xy = sxy / s - mx * my; let xz = sxz / s - mx * mz; let yz = syz / s - my * mz;
  let det = max(xx * yy - xy * xy, 1e-4);
  let a = clamp((xz * yy - yz * xy) / det, -2.0, 2.0); let b = clamp((yz * xx - xz * xy) / det, -2.0, 2.0);
  return vec4f(normalize(vec3f(-a, -b, 1.0)), q.z + mz - a * mx - b * my);
}

struct Impact { t: f32, p: vec3f, n: vec3f, nature: u32, ok: bool, capsule: bool };

/** Rayon contre capsule (Inigo Quilez) : distance, ou -1. */
fn capsule(ro: vec3f, rd: vec3f, a: vec3f, b: vec3f, r: f32) -> f32 {
  let ba = b - a; let oa = ro - a; let baba = dot(ba, ba); let bard = dot(ba, rd); let baoa = dot(ba, oa); let rdoa = dot(rd, oa); let oaoa = dot(oa, oa);
  let qa = baba - bard * bard; var qb = baba * rdoa - baoa * bard; let qc = baba * oaoa - baoa * baoa - r * r * baba; var h = qb * qb - qa * qc;
  if (h < 0.0) { return -1.0; }
  let t = (-qb - sqrt(h)) / max(qa, 1e-6); let y = baoa + t * bard;
  if (y > 0.0 && y < baba && qa > 1e-6) { return t; }
  let oc = select(oa, ro - b, y > 0.0);
  qb = dot(rd, oc); h = qb * qb - (dot(oc, oc) - r * r);
  return select(-1.0, -qb - sqrt(max(h, 0.0)), h > 0.0);
}

/** Le mur le plus proche coupé entre p et q : (fraction du pas, rang du mur + 1). */
fn murEntre(p: vec3f, q: vec3f, col: vec2i, m0: vec2f) -> vec2f {
  if (any(col < vec2i(0)) || any(col >= vec2i(G.n.xy))) { return m0; }
  var m = m0; let o = u32(col.y) * u32(G.n.x) + u32(col.x); let e = q.xy - p.xy;
  for (var k = cols[o]; k < cols[o + 1u]; k++) {
    let i = cols[k]; let s = murs[2u * i]; let z = murs[2u * i + 1u].xy; let d = s.zw - s.xy; let w = s.xy - p.xy;
    let det = e.x * d.y - e.y * d.x;
    if (abs(det) < 1e-7) { continue; }
    let u = (w.x * d.y - w.y * d.x) / det; let v = (w.x * e.y - w.y * e.x) / det;
    if (u < 0.0 || u >= m.x || v < 0.0 || v > 1.0) { continue; }
    let h = mix(p.z, q.z, u);
    if (h > z.x - 1.5 && h < z.y) { m = vec2f(u, f32(i) + 1.0); }
  }
  return m;
}

/**
 * L'obstacle voisin de q est-il en l'air ? Le voxel plein d'à côté peut être celui du sol, ou d'un mur : les
 * essais exacts s'en chargent, un pas plus loin.
 */
fn libre(q: vec3f, d: f32, nat: u32) -> bool {
  let o = q - pente(q) * d;
  if (o.z - solEn(o.xy) < select(0.9, 0.4, nat == 1u)) { return false; }
  return nat == 1u || natureEn((q - pente(q) * (d + 0.6)).xy) != 2u;
}

fn suivre(ro: vec3f, rd: vec3f, portee: f32) -> Impact {
  var r: Impact; r.t = portee; r.p = ro + rd * portee; r.ok = false; r.capsule = false; r.n = -rd;
  // Les obstacles que la carte ignore : des capsules exactes.
  for (var i = 0u; i < u32(U.vie.w); i++) {
    let a = U.capsules[2u * i]; let b = U.capsules[2u * i + 1u].xyz; let t = capsule(ro, rd, a.xyz, b, a.w);
    if (t > 0.3 && t < r.t) {
      let p = ro + rd * t; let ba = b - a.xyz;
      r.t = t; r.p = p; r.ok = true; r.capsule = true; r.nature = 3u;
      r.n = normalize(p - a.xyz - ba * clamp(dot(p - a.xyz, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0));
    }
  }
  var t = 0.4;
  for (var i = 0; i < 220; i++) {
    if (t >= r.t) { return r; }
    let p = ro + rd * t;
    if (!dansGrille(p) || p.z < 0.0) { return r; }
    if (p.z > G.dims.z) { if (rd.z >= -1e-4) { return r; } t += (p.z - G.dims.z) / -rd.z + 0.05; continue; }
    let d = distanceVraie(p);
    // Loin de tout : un pas de la distance, moins ce que la voxelisation peut cacher.
    if (d > 3.4) { t += d - 2.5; continue; }
    let h = clamp(d - 1.2, 0.55, 1.1); let q = p + rd * h;
    // 1. les murs, exacts
    let cp = colonneDe(p.xy); let cq = colonneDe(q.xy);
    var m = murEntre(p, q, cp, vec2f(1.0, 0.0));
    if (any(cp != cq)) { m = murEntre(p, q, cq, m); }
    // 2. le sol
    let sq = solEn(q.xy); let hq = q.z - sq; let hp = p.z - solEn(p.xy);
    if (hq < 0.0) {
      let u = clamp(hp / max(hp - hq, 1e-3), 0.0, 1.0);
      if (u <= m.x) {
        let x = p + (q - p) * u;
        if (t + h * u >= r.t) { return r; }
        r.t = t + h * u; r.p = vec3f(x.xy, solEn(x.xy)); r.ok = true; r.capsule = false;
        r.nature = select(0u, 5u, natureEn(x.xy) == 5u);
        r.n = normalize(vec3f(solEn(x.xy - vec2f(1.0, 0.0)) - solEn(x.xy + vec2f(1.0, 0.0)), solEn(x.xy - vec2f(0.0, 1.0)) - solEn(x.xy + vec2f(0.0, 1.0)), 2.0));
        return r;
      }
    }
    if (m.y > 0.5) {
      if (t + h * m.x >= r.t) { return r; }
      let s = murs[2u * (u32(m.y) - 1u)]; let e = normalize(s.zw - s.xy); var n = vec3f(-e.y, e.x, 0.0);
      r.t = t + h * m.x; r.p = p + (q - p) * m.x; r.ok = true; r.capsule = false; r.nature = 2u; r.n = select(n, -n, dot(n, rd) > 0.0);
      return r;
    }
    let nat = natureEn(q.xy); let zq = dessusEn(q.xy); let dq = distanceVraie(q);
    if (nat == 2u) {
      // 3. les toits, quand on arrive par-dessus
      let zp = dessusEn(p.xy);
      if (q.z < zq + 0.6 && (p.z > zq - 0.7 || (natureEn(p.xy) == 2u && p.z > zp - 0.4))) {
        var toit = toitEn(vec3f(q.xy, zq));
        if (toit.w < 0.0) { toit = vec4f(0.0, 0.0, 1.0, zq); }
        // Le rayon contre le plan du toit.
        let k = dot(toit.xyz, vec3f(q.xy, toit.w) - p) / min(dot(toit.xyz, rd), -1e-3);
        if (k > -1.2 && k < h + 0.3 && dot(toit.xyz, rd) < 0.0) {
          let x = p + rd * clamp(k, -0.8, h);
          if (t + k >= r.t) { return r; }
          r.t = t + k; r.p = x; r.ok = true; r.capsule = false; r.nature = 2u; r.n = toit.xyz;
          return r;
        }
      }
      if (dq < 0.12 && q.z < zq - 1.0) {
        r.t = t + h; r.p = q; r.ok = true; r.capsule = false; r.nature = 2u; r.n = -rd;
        return r;
      }
    } else if (hq > 0.6 && dq < select(0.95, 1.15, nat == 1u) && libre(q, dq, nat)) {
      // 4. le reste. Un feuillage laisse passer une partie des rayons ; un câble ou un pylône, non.
      if (nat != 1u || alea() < 0.42) {
        if (t + h >= r.t) { return r; }
        var x = q; var v = vraiPoint(q, graine);
        if (v.w < 0.5) { v = vraiPoint(q - pente(q) * max(dq, 0.8), graine); }
        if (v.w < 0.5) { x = q + (vec3f(alea(), alea(), alea()) - 0.5) * select(0.3, 1.5, nat == 1u); }
        // Un fil : le point mesuré lui-même. Un feuillage, un véhicule : à la profondeur du point mesuré, sur le rayon.
        else { x = select(ro + rd * max(dot(v.xyz - ro, rd), 0.3), v.xyz, nat != 1u && hq > 7.0); }
        r.t = distance(ro, x); r.p = x; r.ok = true; r.capsule = false; r.nature = select(nat, 3u, nat == 0u || nat == 6u); r.n = normalize(-rd + 0.6 * (vec3f(alea(), alea(), alea()) - 0.5));
        return r;
      }
    }
    t += h;
  }
  return r;
}

fn ranger(i: Impact, p: vec3f, arrivee: u32, inconnu: bool, eclat: f32) {
  // Une case du nuage par petit cube, plus gros loin du capteur : repasser au même endroit ravive le point au
  // lieu d'en ajouter un, et le relevé reste en mémoire bien plus longtemps qu'une simple file.
  let taille = select(select(2u, 1u, i.t < 70.0), 0u, i.t < 26.0); let cote = array<f32, 3>(0.16, 0.3, 0.6)[taille];
  let c = vec3i(floor(p / cote)); let cle = hache(u32(c.x) ^ hache(u32(c.y) ^ hache(u32(c.z) ^ (taille << 28u))));
  let marque = (cle >> 21u) & 255u;
  var choisie = 0u; var vieux = 0xffffffffu; var revu = false; var avant = 0u;
  for (var k = 0u; k < 4u; k++) {
    let s = (cle + k) & (CASES - 1u); let t = atomicLoad(&nuage[s].t);
    if (t == 0u) { choisie = s; avant = 0u; vieux = 0u; break; }
    let l = lire(nuage[s].a, nuage[s].b, nuage[s].c, G.dims.xyz);
    if (l.taille == taille && all(vec3i(floor(l.p / cote)) == c)) { choisie = s; avant = t; revu = true; break; }
    if (t < vieux) { vieux = t; choisie = s; avant = t; }
  }
  // Encore en chemin depuis le tour précédent : on ne repousse pas son arrivée.
  if (revu && avant > u32(U.o1.w * 1000.0)) { return; }
  // Un seul rayon écrit une case à la fois : les autres laissent la leur.
  let r = atomicCompareExchangeWeak(&nuage[choisie].t, avant, arrivee);
  if (!r.exchanged) { return; }
  if (avant == 0u) { let k = atomicAdd(&liste[0], 1u); atomicStore(&liste[k + 1u], choisie); }
  let q = vec3u(clamp(p / G.dims.xyz, vec3f(0.0), vec3f(1.0)) * 65535.0 + 0.5); let n = vec2u(octa(i.n) * 255.0 + 0.5);
  nuage[choisie].a = q.x | (q.y << 16u);
  nuage[choisie].b = q.z | (n.x << 16u) | (n.y << 24u);
  nuage[choisie].c = i.nature | select(0u, 8u, inconnu) | select(0u, 16u, revu) | (taille << 5u) | (u32(clamp(eclat, 0.0, 1.0) * 255.0) << 8u) | (min(u32(i.t * 100.0), 65535u) << 16u);
}

@compute @workgroup_size(64) fn tirer(@builtin(global_invocation_id) id: vec3u) {
  let n = u32(U.o0.w);
  if (id.x >= n) { return; }
  graine = hache(id.x ^ (u32(U.vie.z) * 65536u));
  let k = (f32(id.x) + 0.5) / f32(n);
  // Le capteur bouge pendant l'image : chaque tir part d'où il était à cet instant.
  let ro = mix(U.o0.xyz, U.o1.xyz, k);
  let ax = normalize(mix(U.x0.xyz, U.x1.xyz, k)); let ay = normalize(mix(U.y0.xyz, U.y1.xyz, k)); let az = normalize(mix(U.z0.xyz, U.z1.xyz, k));
  let depart = U.o1.w - U.temps.x * (1.0 - k);
  let canaux = U.z0.w; let canal = f32((u32(U.x1.w) + id.x) % u32(canaux));
  let tour = U.x0.w + U.y0.w * k; let champ = U.y1.w; let plein = champ > 6.2;
  // Balayage non répétitif : chaque tour décale les canaux d'une fraction d'écart (nombre d'or), et comble les trous.
  let passage = floor(select(tour * 2.0, tour, plein));
  var site = fract((canal + fract(passage * 0.61803)) / canaux);
  var azimut = select((abs(fract(tour) * 2.0 - 1.0) - 0.5) * champ, fract(tour) * 6.2831853, plein);
  if (canaux < 8.0) {
    // Peu de faisceaux (Livox, Zenmuse) : un prisme les agite aussi en hauteur, en rosace ou en dents de scie serrées.
    let phase = canal / canaux;
    if (plein) { site = abs(fract(tour * 37.618 + phase) * 2.0 - 1.0); }
    else {
      let a = 6.2831853 * fract(tour * 12.157 + phase); let b = -6.2831853 * fract(tour * 7.773 + phase);
      azimut = 0.25 * champ * (cos(a) + cos(b)); site = 0.5 + 0.25 * (sin(a) + sin(b));
    }
  }
  site = mix(U.z1.w, U.tir.x, site);
  let rd = ax * (sin(azimut) * cos(site)) + ay * (cos(azimut) * cos(site)) + az * sin(site);
  var i = suivre(ro, rd, U.tir.y);

  // Ce que rend une surface : moins de face, moins loin ; l'eau ne rend presque rien.
  let face = abs(dot(i.n, rd)); let eclat = clamp(0.25 + 0.75 * face, 0.0, 1.0) * (1.0 - 0.55 * i.t / U.tir.y);
  if (i.ok && i.nature == 5u && alea() > 0.12 + 0.5 * pow(face, 12.0)) { i.ok = false; }
  if (i.ok && face < 0.05 && alea() > face * 20.0) { i.ok = false; }
  // Bruit de mesure le long du rayon (somme de tirages : presque une gaussienne).
  let bruit = (alea() + alea() + alea() - 1.5) * 1.6 * U.tir.z;
  let p = i.p + rd * bruit;

  // Cap du rayon dans le monde, secteurs de 5 degrés.
  let cap = atan2(rd.x, rd.y); let secteur = u32(floor((cap / 6.2831853 + 1.0) * ${SECTEURS}.0)) % ${SECTEURS}u;
  atomicAdd(&retour[2], 1u);
  let dz = p.z - ro.z;
  // Pour l'évitement : ce qui est à hauteur du drone, pas le sol dessous.
  let gene = i.ok && abs(dz) < max(4.0, 0.12 * i.t) && (i.nature != 0u || dz > -2.5) && i.nature != 5u;
  if (abs(rd.z) < 0.35) { atomicAdd(&retour[4u + ${SECTEURS}u + secteur], 1u); }
  if (gene) { atomicMin(&retour[4u + secteur], u32(i.t * 1000.0)); }

  var inconnu = false;
  if (i.ok) {
    atomicAdd(&retour[0], 1u);
    let v = vec3i(floor(p / vec3f(G.dims.w, G.dims.w, G.n.w)));
    if (all(v >= vec3i(0)) && all(v < vec3i(G.n.xyz))) {
      let su = textureLoad(volConnu, v, 0).x * 63.75;
      // Une surprise est inconnue tant que son voxel est libre ; le reste, s'il est franchement hors de la carte.
      inconnu = su > select(4.5, 0.2, i.capsule);
      if (inconnu) {
        let b = hache(cleVoxel(v)) % ${BITS * 32}u; let mot = 1u << (b & 31u);
        if ((atomicOr(&retour[4u + ${2 * SECTEURS}u + (b >> 5u)], mot) & mot) == 0u) {
          let r = atomicAdd(&retour[1], 1u);
          if (r < ${INCONNUS}u) { let o = ${4 + 2 * SECTEURS + BITS}u + 3u * r; atomicStore(&retour[o], bitcast<u32>(p.x)); atomicStore(&retour[o + 1u], bitcast<u32>(p.y)); atomicStore(&retour[o + 2u], bitcast<u32>(p.z)); }
        }
      }
    }
    ranger(i, p, u32((depart + i.t / U.tir.w) * 1000.0), i.capsule, eclat);
  }
  let un = u32(U.filet.y);
  if ((id.x + u32(U.vie.z)) % un == 0u) {
    let o = (u32(U.filet.x) + id.x / un) % TRAITS;
    traits[o] = Trait(vec4f(ro, depart), vec4f(select(ro + rd * i.t, p, i.ok), select(0.0, select(1.0, 2.0, i.capsule), i.ok)));
  }
}
`;

// ---------------------------------------------------------------- le tri
export const TRIER = /* wgsl */ `${UNIFORME}${OUTILS}
@group(0) @binding(0) var<uniform> U: Reglages;
@group(0) @binding(1) var<storage, read> nuage: array<vec4u>;
@group(0) @binding(2) var<storage, read> liste: array<u32>;
@group(0) @binding(3) var<storage, read_write> ordres: array<atomic<u32>>;   // tri : x, y, z, part gardée | dessin : sommets, instances, 0, 0
@group(0) @binding(4) var<storage, read_write> visibles: array<vec4u>;   // recopiés à la suite : lus d'affilée au dessin
@group(0) @binding(5) var<storage, read_write> retour: array<u32>;
struct Dims { dims: vec4f, n: vec4f };
@group(0) @binding(6) var<uniform> G: Dims;
@group(1) @binding(0) var scene: texture_2d<u32>;   // la distance de la carte à chaque pixel

/** Points dessinés au plus, à peu près : le coût du dessin leur est proportionnel (environ 10 ns chacun, mesuré sur un M4). */
const BUDGET = 260000.0;
@compute @workgroup_size(1) fn compter() {
  // La part gardée (ordres[3], en millionièmes) se règle seule sur ce que l'image d'avant a dessiné.
  let avant = f32(atomicLoad(&ordres[4])) / 3.0; let part = f32(atomicLoad(&ordres[3])) * 1e-6;
  let voulue = select(part, 1.0, part <= 0.0) * pow(BUDGET / max(avant, 1.0), 0.3);
  atomicStore(&ordres[3], u32(clamp(voulue, 0.05, 1.0) * 1e6));
  let n = min(liste[0], CASES);
  atomicStore(&ordres[0], (n + 255u) / 256u); atomicStore(&ordres[1], 1u); atomicStore(&ordres[2], 1u);
  atomicStore(&ordres[4], 0u); atomicStore(&ordres[5], 1u); atomicStore(&ordres[6], 0u); atomicStore(&ordres[7], 0u);
  retour[3] = n;
}
@compute @workgroup_size(256) fn trier(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= min(liste[0], CASES)) { return; }
  let s = liste[id.x + 1u]; let q = nuage[s]; let l = lire(q.y, q.z, q.w, G.dims.xyz);
  let age = U.o1.w - f32(q.x) * 0.001;
  if (age > U.vie.x || (age < 0.0 && !l.revu)) { return; }
  let r = l.p + U.vue.xyz; let c = U.vp * vec4f(r, 1.0);
  if (c.w < 0.15 || abs(c.x) > c.w * 1.02 || abs(c.y) > c.w * 1.02) { return; }
  // Derrière la carte : écarté ici, avant de coûter un sommet.
  let e = U.ecran.xy * U.temps.y; let px = vec2i(clamp((c.xy / c.w * vec2f(0.5, -0.5) + 0.5) * e, vec2f(0.0), e - 1.0));
  let devant = textureLoad(scene, px, 0).x;
  if (devant != 0u && !l.inconnu && bitcast<f32>(devant) < c.w - tolerance(c.w, l.nature)) { return; }
  // Au loin les points se toucheraient : on n'en garde qu'une part, toujours les mêmes.
  let ecart = array<f32, 3>(0.16, 0.3, 0.6)[l.taille] * U.vue.w / c.w / U.ecran.z;
  let garde = ecart * ecart * 0.34 * max(abs(dot(l.n, r)) / max(length(r), 1e-3), 0.3) * f32(atomicLoad(&ordres[3])) * 1e-6;
  if (f32(hache(s) >> 8u) / 16777216.0 > clamp(garde, 0.01, 1.0) && !l.inconnu) { return; }
  let k = atomicAdd(&ordres[4], 3u) / 3u;
  if (k < arrayLength(&visibles)) { visibles[k] = q; }
}
`;

// ---------------------------------------------------------------- le dessin
export const DESSINER = /* wgsl */ `${VUE_WGSL}${UNIFORME}${OUTILS}
struct Dims { dims: vec4f, n: vec4f };
struct Trait { o: vec4f, f: vec4f };
@group(1) @binding(0) var<uniform> U: Reglages;
@group(1) @binding(1) var<storage, read> visibles: array<vec4u>;
@group(1) @binding(2) var<storage, read> traits: array<Trait>;
@group(1) @binding(3) var<uniform> G: Dims;
var<private> C: array<vec2f, 6> = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1));

var<private> T: array<vec2f, 3> = array<vec2f, 3>(vec2f(-1.7321, -1.0), vec2f(1.7321, -1.0), vec2f(0.0, 2.0));

struct S { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) c: vec4f, @location(2) @interpolate(flat) w: f32, @location(3) @interpolate(flat) e: vec2f };

/** Près = chaud, loin = froid : l'ordre de l'urgence. */
fn rampe(t: f32) -> vec3f {
  let k = clamp(t, 0.0, 1.0) * 4.0;
  return mix(mix(mix(mix(vec3f(1.0, 0.36, 0.20), vec3f(1.0, 0.70, 0.13), clamp(k, 0.0, 1.0)), vec3f(0.74, 0.94, 0.33), clamp(k - 1.0, 0.0, 1.0)), vec3f(0.24, 0.80, 0.98), clamp(k - 2.0, 0.0, 1.0)), vec3f(0.30, 0.42, 1.0), clamp(k - 3.0, 0.0, 1.0));
}
fn teinte(l: Lu) -> vec3f {
  let mode = u32(U.vie.y);
  if (l.inconnu) { return vec3f(1.0, 0.33, 0.10); }
  if (mode == 1u) {
    var t = array<vec3f, 7>(vec3f(0.86, 0.66, 0.40), vec3f(0.36, 0.88, 0.42), vec3f(0.50, 0.80, 1.0), vec3f(1.0, 0.78, 0.25), vec3f(0.80, 0.62, 1.0), vec3f(0.22, 0.50, 1.0), vec3f(1.0, 0.45, 0.20));
    return t[min(l.nature, 6u)];
  }
  if (mode == 2u) { return rampe(1.0 - l.p.z / max(G.dims.z * 0.62, 30.0)); }
  if (mode == 3u) { return vec3f(0.42, 0.66, 0.78); }
  return rampe(pow(l.d / U.tir.y, 0.7));
}

@vertex fn vsPoint(@builtin(vertex_index) vi: u32) -> S {
  // Un seul triangle autour du disque : deux fois moins de sommets qu'un carré.
  if (vi / 3u >= arrayLength(&visibles)) { var o: S; o.clip = vec4f(0.0, 0.0, -1.0, 1.0); return o; }
  let q = visibles[vi / 3u]; let l = lire(q.y, q.z, q.w, G.dims.xyz); let uv = T[vi % 3u];
  let age = U.o1.w - f32(q.x) * 0.001;
  let r = l.p + V.grille.xyz; let w = dot(r, V.avant.xyz);
  // L'éclat de l'impact, puis la braise.
  // Vu pour la première fois, il éclate ; ravivé, il frémit seulement : les couleurs restent lisibles.
  let flash = select(0.0, exp(-age * select(6.0, 13.0, l.revu)), age >= 0.0) * select(1.0, 0.7, l.revu); let braise = select(0.0, exp(-age * 1.1), age >= 0.0);
  let nuit = V.soleil.w; let ppm = U.vue.w / w;
  let base = array<f32, 3>(0.05, 0.085, 0.15)[l.taille];
  var ray = base * (1.0 + 0.6 * flash); let mini = (0.85 + 0.5 * flash) * V.ecran.z / ppm;
  if (l.inconnu) { ray = max(ray * 2.6, mini * 2.6) * (1.0 + 0.25 * sin(V.avant.w * 7.0)); }
  // La caméra collée à un mur : jamais de gros disques.
  ray = min(ray, select(3.6, 9.0, l.inconnu) * V.ecran.z / ppm);
  // De près, l'éclat est une pastille posée sur la surface ; de loin, un point face à la caméra.
  let pose = clamp(base * ppm / V.ecran.z / 2.5 - 0.6, 0.0, 1.0) * select(1.0, 0.0, l.nature == 1u || l.inconnu);
  let u = normalize(cross(l.n, select(vec3f(0, 0, 1), vec3f(0, 1, 0), abs(l.n.z) > 0.9))); let v = cross(l.n, u);
  let plat = (u * uv.x + v * uv.y) * ray; let face = (V.droite.xyz * uv.x + V.haut.xyz * uv.y) * max(ray, mini);
  var o: S;
  o.clip = V.vp * vec4f(r + mix(face, plat, pose), 1.0); o.uv = uv; o.w = w;
  // Un peu d'avance en profondeur : un point posé sur un objet du moteur (une grue) ne s'y enfonce pas.
  o.clip.z *= w / max(w - select(0.3, 1.2, l.inconnu), 0.1);
  let fin = 1.0 - smoothstep(U.vie.x * 0.45, U.vie.x, max(age, 0.0));
  var c = teinte(l); let e = mix(0.55, 1.0, l.eclat);
  if (nuit > 0.5) {
    c = mix(c * e * (0.42 + 0.75 * braise), mix(c, vec3f(1.0), 0.45) * 1.25, flash);
    o.c = vec4f(c, fin * (0.62 + 0.38 * flash));
  } else {
    // De jour, la lumière ne s'ajoute pas à une façade blanche : des pigments saturés, cernés de sombre.
    c = pow(c, vec3f(1.5)) * mix(0.72, 0.95, e);
    c = mix(c, vec3f(1.0), flash * 0.85);
    o.c = vec4f(c, fin * mix(0.62, 1.0, max(braise, flash)));
  }
  if (l.inconnu) { o.c = vec4f(mix(vec3f(1.0, 0.14, 0.04), vec3f(1.0, 0.62, 0.22), max(flash, 0.3 + 0.3 * sin(V.avant.w * 7.0 + r.z * 0.5))) * mix(1.0, 1.25, nuit), fin); }
  o.e = vec2f(select(flash, -1.0, l.inconnu), tolerance(w, l.nature));
  return o;
}
@fragment fn fsPoint(i: S) -> @location(0) vec4f {
  let r = dot(i.uv, i.uv);
  if (r > 1.0) { discard; }
  // La carte dessine un maillage un peu différent du relevé : on tolère que le point soit juste derrière.
  let d = profondeur(i.clip.xy);
  if (d < i.w - i.e.y) { discard; }
  let nuit = V.soleil.w;
  let coeur = 1.0 - smoothstep(0.45, 1.0, r);
  let a = i.c.a * mix(1.0 - smoothstep(0.80, 1.0, r), coeur, nuit);
  if (i.e.x < 0.0) {
    // L'inconnu : un cœur plein et un halo, visibles sur tous les fonds.
    let k = i.c.a * (1.0 - smoothstep(0.10, 0.22, r)); let h = i.c.a * pow(1.0 - r, 2.0) * 0.45;
    return vec4f(mix(i.c.rgb, vec3f(1.0, 0.80, 0.55), 0.3) * k + vec3f(1.0, 0.16, 0.04) * h, max(k, h * mix(0.9, 0.3, nuit)));
  }
  let cerne = mix(mix(1.0, 0.35, smoothstep(0.45, 0.8, r) * (1.0 - i.e.x)), 1.0, nuit);
  return vec4f(i.c.rgb * cerne * a, a * mix(1.0, 0.42 * (1.0 - i.e.x), nuit));
}

// ------------------------------------------------ les impulsions en vol
struct L { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) c: vec4f, @location(2) w: f32 };
@vertex fn vsTrait(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> L {
  let t = traits[ii]; let uv = C[vi]; var o: L; o.clip = vec4f(0.0, 0.0, -1.0, 1.0);
  let e = t.f.xyz - t.o.xyz; let l = length(e); let tete = (U.o1.w - t.o.w) * U.tir.w; let long = 7.0 + 0.05 * tete;
  if (t.o.w <= 0.0 || l < 0.5 || tete - long > l) { return o; }
  let dir = e / l; let a = t.o.xyz + dir * clamp(tete - long, 0.0, l) + V.grille.xyz; let b = t.o.xyz + dir * clamp(tete, 0.0, l) + V.grille.xyz;
  var ca = V.vp * vec4f(a, 1.0); var cb = V.vp * vec4f(b, 1.0);
  if (ca.w < 0.3 || cb.w < 0.3) { return o; }
  let ec = V.ecran.xy * 0.5; let sa = ca.xy / ca.w * ec; let sb = cb.xy / cb.w * ec;
  let n = normalize(vec2f(sa.y - sb.y, sb.x - sa.x) + vec2f(1e-4, 0.0)); let k = uv.x * 0.5 + 0.5; let q = mix(ca, cb, k);
  let larg = V.ecran.z * 0.9;
  o.clip = vec4f((mix(sa, sb, k) + n * uv.y * larg) / ec * q.w, q.z, q.w);
  o.uv = vec2f(k, uv.y); o.w = q.w;
  let loin = 1.0 - smoothstep(0.5, 1.0, tete / U.tir.y) * select(1.0, 0.0, t.f.w > 0.5);
  o.c = vec4f(select(mix(vec3f(0.74, 0.94, 0.33), vec3f(0.24, 0.80, 0.98), tete / U.tir.y), vec3f(1.0, 0.36, 0.10), t.f.w > 1.5), loin * select(0.35, 1.0, t.f.w > 0.5));
  return o;
}
@fragment fn fsTrait(i: L) -> @location(0) vec4f {
  let vis = visibilite(i.clip.xy, i.w - 0.4);
  let a = i.uv.x * i.uv.x * (1.0 - i.uv.y * i.uv.y) * i.c.a * vis; let nuit = V.soleil.w;
  return vec4f(mix(pow(i.c.rgb, vec3f(1.4)), i.c.rgb, nuit) * a * mix(0.75, 0.5, nuit), a * mix(0.75, 0.0, nuit));
}
`;
