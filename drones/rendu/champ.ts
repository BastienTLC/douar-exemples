// Le champ de sécurité : la ville éclairée par la trajectoire. Une passe plein écran relit la profondeur de la
// carte, retrouve le point 3D de chaque pixel et lui demande sa distance au vol :
//   - « couloir » : ce qui est près de la trajectoire reçoit sa lumière, comme si le ruban de vol était un tube
//     de néon : citron loin, ambre, rouge sous la marge. La lumière est arrêtée par le vrai volume des
//     obstacles (un côté de rue éclaire, l'arrière-cour non), sauf le rouge : un danger se voit toujours ;
//   - « coupe » : un plan horizontal, façon carte marine, qui montre le dégagement à une altitude.
//
// La distance à la trajectoire est rangée d'un coup dans une petite texture 3D, par un calcul GPU qui trie les
// segments par bloc de 4 × 4 × 4 : exact, et de l'ordre de la milliseconde même pour un long relevé.
//
// Et la bulle d'arrêt (`arret`) : le lieu des points que le drone toucherait s'il freinait MAINTENANT, à fond,
// droit sur eux. Dans la direction θ de sa vitesse, elle s'étend à  v cosθ · t + (v cosθ)² / 2a.  Tant qu'elle
// est vide, l'arrêt d'urgence est possible ; ce qui y entre rougit sur la carte.

import type { Cadre, Passe, Trajectoire, V3 } from '../types';
import { ECHANTILLONS, VUE_WGSL, type Moteur } from './moteur';
import { volumeWGSL, type Volume } from './volume';

const SEGMENTS = 2048, CANDIDATS = 96, VOXELS = 1.6e6, THETA = 28, PHI = 56;

const CHAMP = /* wgsl */ `
struct Boite { o: vec4f, n: vec4f };   // coin (local, m), pas | nombre de voxels, nombre de segments
struct Seg { a: vec4f, b: vec4f };     // extrémités (local), w = abscisse 0 à 1
@group(0) @binding(0) var<uniform> B: Boite;
@group(0) @binding(1) var<storage, read> segs: array<Seg>;
@group(0) @binding(2) var sortie: texture_storage_3d<rgba16float, write>;
var<workgroup> mini: atomic<u32>;      // rangé à l'envers : la mémoire de groupe part de zéro
var<workgroup> compte: atomic<u32>;
var<workgroup> gardes: array<u32, ${CANDIDATS}>;
fn vers(p: vec3f, i: u32) -> vec2f {   // distance, abscisse
  let s = segs[i]; let e = s.b.xyz - s.a.xyz; let k = clamp(dot(p - s.a.xyz, e) / max(dot(e, e), 1e-6), 0.0, 1.0);
  return vec2f(distance(p, s.a.xyz + e * k), mix(s.a.w, s.b.w, k));
}
@compute @workgroup_size(4, 4, 4) fn remplir(@builtin(workgroup_id) g: vec3u, @builtin(local_invocation_index) li: u32, @builtin(global_invocation_id) id: vec3u) {
  let N = u32(B.n.w); let c = B.o.xyz + (vec3f(g) * 4.0 + 2.0) * B.o.w; let large = 2.0 * 2.6 * B.o.w;
  for (var i = li; i < N; i += 64u) { atomicMax(&mini, 0xffffffffu - u32(vers(c, i).x * 256.0)); }
  workgroupBarrier();
  let seuil = f32(0xffffffffu - atomicLoad(&mini)) / 256.0 + large + 0.02;
  for (var i = li; i < N; i += 64u) { if (vers(c, i).x <= seuil) { let k = atomicAdd(&compte, 1u); if (k < ${CANDIDATS}u) { gardes[k] = i; } } }
  workgroupBarrier();
  let p = B.o.xyz + (vec3f(id) + 0.5) * B.o.w; let n = atomicLoad(&compte); var r = vec2f(1e9, 0.0);
  if (n <= ${CANDIDATS}u) { for (var k = 0u; k < n; k++) { let v = vers(p, gardes[k]); if (v.x < r.x) { r = v; } } }
  else { for (var i = 0u; i < N; i++) { let v = vers(p, i); if (v.x < r.x) { r = v; } } }
  textureStore(sortie, id, vec4f(r, 0.0, 1.0));
}
`;

const CODE = /* wgsl */ `${VUE_WGSL}${volumeWGSL(1)}
struct Champ {
  o: vec4f,        // coin de la boîte (local), pas
  t: vec4f,        // taille de la boîte (m), portée de la lumière
  a: vec4f,        // marge, front de la révélation (m), longueur (m), abscisse du drone (m, -1 : aucun)
  b: vec4f,        // altitude locale de la coupe, révélation en cours, -, -
  drone: vec4f,    // position locale ; w = 1 s'il y en a une
  arret: vec4f,    // centre de la bulle (local), vitesse (m/s)
  dir: vec4f,      // direction de la vitesse, accélération maxi (m/s²)
  c: vec4f,        // temps de réaction (s)
};
@group(2) @binding(0) var<uniform> P: Champ;
@group(2) @binding(1) var champ: texture_3d<f32>;

const CITRON = vec3f(0.737, 0.941, 0.325); const AMBRE = vec3f(1.0, 0.66, 0.10); const ROUGE = vec3f(1.0, 0.24, 0.17); const BLEU = vec3f(0.34, 0.78, 1.0);

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.5, 1.0); }

/** Trait de \`px\` pixels aux multiples de \`pas\` ; f = variation de x par pixel. S'éteint quand les traits se touchent. */
fn ligne(x: f32, pas: f32, px: f32, f: f32) -> f32 {
  let d = abs(fract(x / pas + 0.5) - 0.5) * pas / max(f, 1e-5);
  return (1.0 - smoothstep(px * 0.5 - 0.5, px * 0.5 + 0.6, d)) * (1.0 - smoothstep(0.12, 0.34, f / pas));
}
fn seuil(x: f32, ou: f32, px: f32, f: f32) -> f32 { return 1.0 - smoothstep(px * 0.5 - 0.5, px * 0.5 + 0.6, abs(x - ou) / max(f, 1e-5)); }
fn couleurDe(d: f32) -> vec3f { let m = P.a.x; return mix(ROUGE, mix(AMBRE, CITRON, smoothstep(m * 1.1, m * 2.2, d)), smoothstep(m * 0.92, m * 1.06, d)); }
fn lireChamp(p: vec3f) -> vec2f { return textureSampleLevel(champ, volFiltre, (p - P.o.xyz) / P.t.xyz, 0.0).xy; }

/** Point de la carte à un pixel, relatif à la caméra. */
fn point(px: vec2f) -> vec3f { return rayon(px) * min(profondeur(px), 2e5); }
/** L'écart d'un pixel au voisin, du côté où la surface continue : pas de faux relief aux silhouettes. */
fn ecart(px: vec2f, e: vec2f, p: vec3f) -> vec3f {
  let a = point(px + e) - p; let b = p - point(px - e);
  return select(b, a, dot(a, a) < dot(b, b));
}

@fragment fn fsCouloir(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let d = profondeur(pos.xy);
  if (d > 1e8) { discard; }
  let r = rayon(pos.xy) * d; let p = r - V.grille.xyz;
  let q = p - P.o.xyz;
  if (any(q < vec3f(0.0)) || any(q > P.t.xyz)) { discard; }
  let l = lireChamp(p); let dist = l.x; let portee = P.t.w;
  if (dist > portee) { discard; }
  // La lumière part du départ, court le long du vol et s'en écarte : une onde.
  let s = l.y * P.a.z; let recul = P.a.y - s - dist * 0.8;
  let allume = clamp(recul * 0.25 + 1.0, 0.0, 1.0);
  if (allume <= 0.0) { discard; }
  let front = P.b.y * exp(-max(recul, 0.0) / 9.0);

  let un = max(1.0, 1.0 / V.ecran.w); let dx = ecart(pos.xy, vec2f(un, 0.0), r) / un; let dy = ecart(pos.xy, vec2f(0.0, un), r) / un;
  var n = normalize(cross(dx, dy)); n = select(n, -n, dot(n, r) > 0.0);
  let e = P.o.w; let g0 = vec3f(lireChamp(p + vec3f(e, 0, 0)).x - lireChamp(p - vec3f(e, 0, 0)).x, lireChamp(p + vec3f(0, e, 0)).x - lireChamp(p - vec3f(0, e, 0)).x, lireChamp(p + vec3f(0, 0, e)).x - lireChamp(p - vec3f(0, 0, e)).x);
  let g = g0 / max(length(g0), 1e-4); let f = abs(dot(g, dx)) + abs(dot(g, dy));
  let vegetal = classe(pos.xy) == 5u;
  let lambert = select(max(dot(n, -g), 0.0), 0.62, vegetal);

  // Le volume des obstacles arrête la lumière : pénombre douce.
  var clarte = 1.0; var t = 2.6;
  for (var i = 0; i < 12; i++) {
    if (t > dist - 0.8) { break; }
    let h = distanceEn(p + n * 0.9 - g * t);
    clarte = min(clarte, smoothstep(0.15, 1.3 + t * 0.05, h));
    if (clarte < 0.02) { break; }
    t += max(h * 0.85, 1.1);
  }

  let m = P.a.x; let k = 1.0 - dist / portee; let chute = pow(k, 1.7);
  let teinte = couleurDe(dist);
  // Vue de loin, la lumière dessine le couloir ; caméra dans la rue, elle s'efface devant le relevé.
  var lum = chute * clarte * (0.10 + 0.90 * lambert) * mix(0.5, 1.15, smoothstep(25.0, 220.0, d));
  // Ce que le drone a déjà passé retombe en veilleuse ; autour de lui, la lumière monte.
  var pres = 0.0;
  if (P.drone.w > 0.5) {
    let dd = distance(p, P.drone.xyz); pres = exp(-dd * dd / 260.0) * clarte;
    lum *= mix(1.0, 0.30, smoothstep(2.0, 12.0, P.a.w - s)) + 0.7 * pres * k;
  }
  // Isolignes : la marge, fixe ; les autres glissent vers la trajectoire.
  let pas = max(2.0, m * 0.5); let fin = V.ecran.z;
  let glisse = ligne(dist + V.avant.w * pas * 0.35, pas, 1.0 * fin, f) * select(1.0, 0.35, vegetal) * (0.25 + 0.75 * clarte);
  let bord = seuil(dist, m, 1.8 * fin, f);
  let danger = 1.0 - smoothstep(m * 0.94, m * 1.0, dist);
  let hachure = smoothstep(0.35, 0.5, abs(fract((pos.x + pos.y) / (7.0 * fin)) - 0.5));

  let nuit = V.soleil.w;
  let voile = lum * mix(0.80, 0.75, nuit) + danger * (0.26 + 0.20 * hachure) + front * 0.5 * clarte * k;
  let filet = glisse * chute * mix(0.85, 0.75, nuit) + bord * 0.9 + front * glisse;
  let c = mix(teinte, vec3f(1.0), clamp(front * 0.55, 0.0, 0.6));
  // De nuit la lumière s'ajoute ; de jour elle teinte, un peu plus dense, sans blanchir la carte.
  let jour = mix(c * vec3f(0.80, 0.86, 0.72), c, danger);
  let ct = mix(mix(jour * 0.62, jour, danger), mix(c, vec3f(1.0), 0.25), nuit);
  let av = clamp(voile, 0.0, 0.85) * allume; let at = clamp(filet, 0.0, 1.0) * allume;
  let a = av * mix(0.80, 0.16, nuit);
  let fond = mix(jour, c, nuit) * av * mix(0.80, 0.92, nuit);
  return vec4f(mix(fond, ct * mix(0.95, 1.0, nuit), at * mix(0.8, 0.75, nuit)), mix(a, 1.0, at * mix(0.8, 0.45, nuit)));
}

/** Point du plan de coupe sous un pixel, local ; w = distance le long du regard. */
fn surPlan(px: vec2f) -> vec4f { let r = rayon(px); let w = (P.b.x + V.grille.z) / r.z; return vec4f(r * w - V.grille.xyz, w); }
/** Dégagement lissé : quatre lectures à un quart de voxel, les isolignes perdent leurs facettes. */
fn degagement(p: vec3f) -> f32 { let e = G.dims.w * 0.42; return 0.25 * (distanceEn(p + vec3f(e, e, 0)) + distanceEn(p + vec3f(-e, e, 0)) + distanceEn(p + vec3f(e, -e, 0)) + distanceEn(p + vec3f(-e, -e, 0))); }

@fragment fn fsCoupe(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let h = surPlan(pos.xy); let p = h.xyz;
  if (h.w <= 0.0 || h.w > 6000.0 || !dansGrille(p)) { discard; }
  let vis = visibilite(pos.xy, h.w);
  if (vis <= 0.0) { discard; }
  let px = surPlan(pos.xy + vec2f(1.0, 0.0)).xyz; let py = surPlan(pos.xy + vec2f(0.0, 1.0)).xyz;
  let d = degagement(p); let f = max(length(vec2f(degagement(px) - d, degagement(py) - d)), 0.25 * max(length(px - p), length(py - p)));
  let m = P.a.x; let fin = V.ecran.z; let nuit = V.soleil.w;
  // Les hauts-fonds en rouge et ambre, le large transparent.
  let danger = 1.0 - smoothstep(m - f, m + f, d);
  let haut = 1.0 - smoothstep(m, m * 3.0, d); let large = smoothstep(m * 2.0, 45.0, d);
  var c = mix(mix(CITRON, AMBRE, haut * haut), BLEU, large); c = mix(c, ROUGE, danger);
  let hachure = smoothstep(0.30, 0.42, abs(fract((p.x + p.y) / max(3.0, h.w * 0.012)) - 0.5));
  let voile = mix(0.05 + 0.20 * haut, 0.17 + 0.15 * hachure, danger) + 0.03 * large;
  let sature = 1.0 - smoothstep(61.0, 63.0, d);
  let fine = ligne(d, 5.0, 1.0 * fin, f) * sature * (1.0 - danger); let forte = ligne(d, 20.0, 2.0 * fin, f) * sature * step(8.0, d);
  let cote = seuil(d, 1.3, 2.4 * fin, f); let limite = seuil(d, m, 2.2 * fin, f);
  let filet = clamp(max(max(fine * 0.45, forte * 0.85), max(cote * 0.55, limite)), 0.0, 1.0);
  let bord = min(min(p.x, G.dims.x - p.x), min(p.y, G.dims.y - p.y)); let fondu = smoothstep(0.0, 25.0, bord) * vis * (1.0 - smoothstep(2500.0, 6000.0, h.w));
  let ct = mix(mix(c * 0.55, c, max(danger, limite)), mix(c, vec3f(1.0), 0.35), nuit);
  let a = mix(voile * mix(1.5, 1.0, nuit), 1.0, filet * 0.85) * fondu;
  return vec4f(mix(c * mix(0.85, 1.0, nuit), ct, filet) * a, a * mix(1.0, 0.75, nuit));
}

// ------------------------------------------------ la bulle d'arrêt
fn etendue(cosinus: f32) -> f32 { let v = P.arret.w * max(cosinus, 0.0); return v * P.c.x + v * v / (2.0 * P.dir.w); }

/** Sur la carte : ce qui est dans la bulle, ou près d'y entrer. */
@fragment fn fsArret(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let d = profondeur(pos.xy);
  if (d > 1e8) { discard; }
  let q = rayon(pos.xy) * d - V.grille.xyz - P.arret.xyz; let l = length(q); let e = etendue(dot(q, P.dir.xyz) / max(l, 1e-3));
  // 1 à la surface de la bulle : freiner juste maintenant arrête juste devant.
  let k = l / max(e, 0.05);
  if (k > 1.7) { discard; }
  let dedans = 1.0 - smoothstep(0.96, 1.0, k); let approche = 1.0 - smoothstep(1.0, 1.7, k);
  let anneaux = pow(0.5 + 0.5 * cos((k * 9.0 + V.avant.w * 2.4) * 6.2831853), 6.0) * dedans;
  let bord = exp(-abs(k - 1.0) * 55.0);
  let a = clamp(dedans * 0.34 + anneaux * 0.3 + approche * approche * 0.20 + bord * 0.85, 0.0, 0.92);
  let c = mix(mix(AMBRE, ROUGE, smoothstep(1.35, 1.0, k)), vec3f(1.0, 0.92, 0.85), bord * 0.6 + anneaux * 0.15);
  return vec4f(c * a, a * mix(1.0, 0.6, V.soleil.w));
}

struct B { @builtin(position) clip: vec4f, @location(0) n: vec3f, @location(1) p: vec3f, @location(2) k: vec2f, @location(3) w: f32 };
var<private> K: array<vec2f, 6> = array<vec2f, 6>(vec2f(0, 0), vec2f(1, 0), vec2f(1, 1), vec2f(0, 0), vec2f(1, 1), vec2f(0, 1));
fn surBulle(th: f32, ph: f32) -> vec3f {
  let a = P.dir.xyz; let u = normalize(cross(a, select(vec3f(0, 0, 1), vec3f(1, 0, 0), abs(a.z) > 0.95))); let v = cross(a, u);
  return (a * cos(th) + (u * cos(ph) + v * sin(ph)) * sin(th)) * etendue(cos(th));
}
@vertex fn vsBulle(@builtin(vertex_index) vi: u32) -> B {
  let c = vi / 6u; let k = (vec2f(f32(c % ${THETA}u), f32(c / ${THETA}u)) + K[vi % 6u]) / vec2f(${THETA}.0, ${PHI}.0);
  let th = k.x * 1.5607; let ph = k.y * 6.2831853; let p = surBulle(th, ph);
  let e = 0.01; let t = surBulle(th + e, ph) - surBulle(th - e, ph); let b = surBulle(max(th, 0.02), ph + e) - surBulle(max(th, 0.02), ph - e);
  var o: B; o.p = p + P.arret.xyz + V.grille.xyz; o.clip = V.vp * vec4f(o.p, 1.0); o.n = cross(t, b); o.k = vec2f(th, ph); o.w = o.clip.w; return o;
}
@fragment fn fsBulle(i: B) -> @location(0) vec4f {
  let vis = visibilite(i.clip.xy, i.w);
  if (vis <= 0.0) { discard; }
  let n = normalize(i.n); let rasant = pow(1.0 - abs(dot(n, normalize(i.p))), 2.6);
  // Où la bulle touche la carte, un liseré.
  let contact = 1.0 - smoothstep(0.0, 0.9, abs(profondeur(i.clip.xy) - i.w));
  let l = etendue(cos(i.k.x)); let maille = ligne(l, 5.0, V.ecran.z, max(fwidth(l), 1e-4)) * 0.35;
  let nuit = V.soleil.w; let voile = (0.02 + rasant * 0.32 + maille * (0.4 + rasant)) * mix(1.9, 1.0, nuit);
  let c = mix(mix(CITRON, vec3f(1.0), 0.15), ROUGE, contact);
  // Vue de l'intérieur ou de trop près, la coque voilerait la scène : il n'en reste que le contact avec la carte.
  let recul = smoothstep(1.2, 3.5, length(V.grille.xyz + P.arret.xyz) / max(etendue(1.0), 0.5));
  let a = clamp(voile * mix(0.1, 1.0, recul) + contact * 0.8, 0.0, 0.9) * vis;
  return vec4f(mix(mix(c, vec3f(1.0), 0.35 * rasant), c, max(nuit, contact)) * a, a * mix(0.8, 0.35, nuit));
}
`;

/** Ramer-Douglas-Peucker : le moins de segments à `tol` mètres près. */
function simplifier(p: V3[], tol: number): number[] {
  const garde = new Uint8Array(p.length), pile = [[0, p.length - 1]];
  garde[0] = garde[p.length - 1] = 1;
  while (pile.length) {
    const [i, j] = pile.pop()!, a = p[i], b = p[j], e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l2 = e[0] ** 2 + e[1] ** 2 + e[2] ** 2;
    let pire = tol, ou = -1;
    for (let k = i + 1; k < j; k++) {
      const w = [p[k][0] - a[0], p[k][1] - a[1], p[k][2] - a[2]], t = l2 ? Math.min(1, Math.max(0, (w[0] * e[0] + w[1] * e[1] + w[2] * e[2]) / l2)) : 0;
      const d = Math.hypot(w[0] - e[0] * t, w[1] - e[1] * t, w[2] - e[2] * t);
      if (d > pire) { pire = d; ou = k; }
    }
    if (ou > 0) { garde[ou] = 1; pile.push([i, ou], [ou, j]); }
  }
  return [...garde.keys()].filter((k) => garde[k]);
}

export interface Arret { p: V3; v: V3; /** Freinage possible (m/s²). */ accel: number; /** Secondes avant que l'appareil freine (0,4 par défaut : estimation). */ reaction?: number }

type Fs = 'fsCouloir' | 'fsCoupe' | 'fsArret' | 'fsBulle';

export class PasseChamp implements Passe {
  visible = true;
  revelation = 1;
  mode: 'couloir' | 'coupe' | 'aucun' = 'couloir';
  coupeZ = 0;
  private pl: Record<Fs, GPURenderPipeline> | null = null;
  private remplir: GPUComputePipeline | null = null;
  private g2: GPUBindGroupLayout; private gc: GPUBindGroupLayout;
  private uniforme: GPUBuffer; private boite: GPUBuffer; private segs: GPUBuffer;
  private vide: GPUTexture; private texture: GPUTexture | null = null;
  private groupe: GPUBindGroup;
  private u = new Float32Array(32);
  private t: Trajectoire | null = null; private marge = 5; private sale = false; private origine: V3 = [0, 0, 0];
  private p: V3 | null = null; private s = 0; private rang = 0;
  private freine: Arret | null = null;
  private fini = false;

  constructor(private moteur: Moteur, private volume: Volume) {
    const d = moteur.device, F = GPUShaderStage.FRAGMENT, V = GPUShaderStage.VERTEX, C = GPUShaderStage.COMPUTE;
    this.g2 = d.createBindGroupLayout({ label: 'champ', entries: [{ binding: 0, visibility: F | V, buffer: { type: 'uniform' } }, { binding: 1, visibility: F, texture: { viewDimension: '3d' } }] });
    this.gc = d.createBindGroupLayout({ label: 'champ calcul', entries: [
      { binding: 0, visibility: C, buffer: { type: 'uniform' } }, { binding: 1, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: C, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '3d' } },
    ] });
    const tampon = (size: number, usage: number) => d.createBuffer({ label: 'champ', size, usage: usage | GPUBufferUsage.COPY_DST });
    this.uniforme = tampon(128, GPUBufferUsage.UNIFORM); this.boite = tampon(32, GPUBufferUsage.UNIFORM); this.segs = tampon(SEGMENTS * 32, GPUBufferUsage.STORAGE);
    this.vide = d.createTexture({ size: [1, 1, 1], dimension: '3d', format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING });
    this.groupe = this.lier(this.vide);
    void this.preparerPipelines();
  }
  private lier(t: GPUTexture) { return this.moteur.device.createBindGroup({ layout: this.g2, entries: [{ binding: 0, resource: { buffer: this.uniforme } }, { binding: 1, resource: t.createView() }] }); }

  private async preparerPipelines() {
    const d = this.moteur.device, module = d.createShaderModule({ label: 'champ', code: CODE }), mc = d.createShaderModule({ label: 'champ calcul', code: CHAMP });
    const layout = d.createPipelineLayout({ bindGroupLayouts: [this.moteur.disposition, this.volume.disposition, this.g2] });
    const over: GPUBlendState = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };
    const rendu = (fs: Fs) => d.createRenderPipelineAsync({
      label: fs, layout, vertex: { module, entryPoint: fs === 'fsBulle' ? 'vsBulle' : 'vs' }, fragment: { module, entryPoint: fs, targets: [{ format: this.moteur.format, blend: over }] },
      primitive: { topology: 'triangle-list' }, multisample: { count: ECHANTILLONS },
      depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: fs === 'fsBulle' ? 'greater' : 'always' },
    });
    const [remplir, fsCouloir, fsCoupe, fsArret, fsBulle] = await Promise.all([
      d.createComputePipelineAsync({ label: 'champ', layout: d.createPipelineLayout({ bindGroupLayouts: [this.gc] }), compute: { module: mc, entryPoint: 'remplir' } }),
      rendu('fsCouloir'), rendu('fsCoupe'), rendu('fsArret'), rendu('fsBulle'),
    ]);
    if (this.fini) return;
    this.remplir = remplir; this.pl = { fsCouloir, fsCoupe, fsArret, fsBulle };
  }

  get anime() { return (this.mode === 'couloir' && !!this.t) || !!this.freine; }

  trajectoire(t: Trajectoire | null, marge: number) { this.t = t && t.points.length > 1 ? t : null; this.marge = Math.max(0.5, marge); this.sale = true; this.rang = 0; this.s = 0; }
  position(p: V3 | null) { this.p = p; if (!p) this.rang = 0; }
  /** La bulle d'arrêt d'urgence, d'après la vitesse et le freinage de la fiche ; null : aucune. */
  arret(e: Arret | null) { this.freine = e; }
  /** Distance d'arrêt (m) de la dernière bulle, droit devant. */
  get distanceArret() { const e = this.freine; if (!e) return 0; const v = Math.hypot(...e.v); return v * (e.reaction ?? 0.4) + (v * v) / (2 * e.accel); }

  /** Range la trajectoire dans sa texture de distances. */
  private calculer(enc: GPUCommandEncoder) {
    const g = this.volume.monde?.grille;
    if (!g || !this.remplir) return;
    this.sale = false;
    this.texture?.destroy(); this.texture = null; this.groupe = this.lier(this.vide);
    const t = this.t;
    if (!t) return;
    this.origine = [g.x0, g.y0, g.z0];
    const d = this.moteur.device, pts = t.points.map((q): V3 => [q.p[0] - g.x0, q.p[1] - g.y0, q.p[2] - g.z0]);
    let garde = simplifier(pts, 0.15);
    for (let tol = 0.4; garde.length > SEGMENTS; tol *= 2) garde = simplifier(pts, tol);
    const f = new Float32Array((garde.length - 1) * 8), L = t.points[t.points.length - 1].s || 1;
    for (let i = 0; i + 1 < garde.length; i++) f.set([...pts[garde[i]], t.points[garde[i]].s / L, ...pts[garde[i + 1]], t.points[garde[i + 1]].s / L], i * 8);
    const portee = this.portee, min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
    for (const q of pts) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], q[k] - portee - 3); max[k] = Math.max(max[k], q[k] + portee + 3); }
    const taille = [0, 1, 2].map((k) => max[k] - min[k]), pas = Math.max(1.5, Math.cbrt((taille[0] * taille[1] * taille[2]) / VOXELS));
    const n = taille.map((x) => Math.min(2048, Math.ceil(x / pas / 4) * 4));
    this.texture = d.createTexture({ label: 'champ', size: n, dimension: '3d', format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING });
    this.groupe = this.lier(this.texture);
    d.queue.writeBuffer(this.segs, 0, f);
    d.queue.writeBuffer(this.boite, 0, new Float32Array([...min, pas, ...n, garde.length - 1]));
    this.u.set([...min, pas, ...n.map((x) => x * pas), portee], 0);
    const c = enc.beginComputePass({ label: 'champ' });
    c.setPipeline(this.remplir);
    c.setBindGroup(0, d.createBindGroup({ layout: this.gc, entries: [{ binding: 0, resource: { buffer: this.boite } }, { binding: 1, resource: { buffer: this.segs } }, { binding: 2, resource: this.texture.createView() }] }));
    c.dispatchWorkgroups(n[0] / 4, n[1] / 4, n[2] / 4);
    c.end();
  }
  private get portee() { return Math.max(26, this.marge * 4.5); }

  /** Où en est le drone sur la trajectoire : on cherche devant et derrière lui, puis partout s'il en est loin. */
  private suivre() {
    const t = this.t, p = this.p;
    if (!t || !p) return;
    const q = t.points, chercher = (a: number, b: number) => { let m = 1e18, r = a; for (let i = a; i < b; i++) { const d = (q[i].p[0] - p[0]) ** 2 + (q[i].p[1] - p[1]) ** 2 + (q[i].p[2] - p[2]) ** 2; if (d < m) { m = d; r = i; } } return [r, m]; };
    let [r, m] = chercher(Math.max(0, this.rang - 20), Math.min(q.length, this.rang + 60));
    if (m > 30 ** 2) { const [r2, m2] = chercher(0, q.length); if (m2 < m * 0.25) r = r2; }
    this.rang = r; this.s = q[r].s;
  }

  preparer(_: Cadre, enc: GPUCommandEncoder) {
    if (this.sale) this.calculer(enc);
    this.suivre();
    const g = this.volume.monde?.grille, u = this.u, t = this.t, o: V3 = g ? [g.x0, g.y0, g.z0] : this.origine, p = this.p, e = this.freine;
    const L = t ? t.points[t.points.length - 1].s : 1, r = Math.min(1, Math.max(0, this.revelation));
    // Le front va jusqu'au bout de la lumière la plus lointaine.
    u.set([this.marge, r * (L + this.portee + 30), L, p && t ? this.s : -1, this.coupeZ - o[2], r < 1 ? 1 : 0, 0, 0], 8);
    u.set(p ? [p[0] - o[0], p[1] - o[1], p[2] - o[2], 1] : [0, 0, 0, 0], 16);
    if (e) {
      const v = Math.hypot(...e.v);
      u.set([e.p[0] - o[0], e.p[1] - o[1], e.p[2] - o[2], v, e.v[0] / (v || 1), e.v[1] / (v || 1), e.v[2] / (v || 1), Math.max(0.5, e.accel), e.reaction ?? 0.4, 0, 0, 0], 20);
    }
    this.moteur.device.queue.writeBuffer(this.uniforme, 0, u);
  }

  dessiner(_: Cadre, p: GPURenderPassEncoder) {
    if (!this.pl || !this.volume.groupe) return;
    p.setBindGroup(1, this.volume.groupe); p.setBindGroup(2, this.groupe);
    if (this.mode === 'couloir' && this.texture && this.revelation > 0) { p.setPipeline(this.pl.fsCouloir); p.draw(3); }
    if (this.mode === 'coupe') { p.setPipeline(this.pl.fsCoupe); p.draw(3); }
    if (this.freine && Math.hypot(...this.freine.v) > 0.8) {
      p.setPipeline(this.pl.fsArret); p.draw(3);
      p.setPipeline(this.pl.fsBulle); p.draw(6 * THETA * PHI);
    }
  }

  detruire() { this.fini = true; this.texture?.destroy(); this.vide.destroy(); this.uniforme.destroy(); this.boite.destroy(); this.segs.destroy(); }
}
