// Les shaders du calcul. Une tuile = 16 × 16 cases = un groupe de travail, et ses cases se suivent en mémoire.
//
// Le pas de temps est LOCAL : la rivière avance par petits pas dt0, un versant où ruisselle un film d'eau par pas
// 2, 4, 8 ou 16 fois plus longs (`niveau`). Un « tour » = 2^NIVEAUX pas fins ; à la fin du tour tout le monde est
// à la même heure, et c'est là que tombent la pluie, l'infiltration et le choix des pas suivants. Entre deux
// tuiles de pas différents, l'eau échangée est comptée une seule fois, au pas le plus fin : la masse est exacte.

export const COTE = 16, NIVEAUX_MAX = 4, ENTREES_MAX = 64;
/** Vitesse au-delà de laquelle une case est jugée aberrante (m/s) : plafonnée et comptée. */
export const VITESSE_MAX = 20;
/** Sous cette hauteur (m), l'eau est là mais ne coule pas. */
export const SEC = 1e-5;

// Les cumuls depuis le dernier relevé (le processeur additionne en f64), puis les réglages du tour.
const STRUCTURES = /* wgsl */ `
struct P { n: u32, nt: u32, pas: f32, cfl: f32, tourMax: f32, niveaux: u32, entrees: u32, humidite: f32, reseau: f32, mode: u32, fixe: f32, arrivee: f32 };
struct Pilote {
  dt0: f32, tour: f32, pluie: f32, reste: f32, heureH: f32, heureB: f32, pluieTot: f32, etat: u32,   // etat : pas fins du dernier tour (0 : refusé), + 256 à l'heure 0
  cPluie: f32, cTemps: f32, cPas: u32, cTuiles: u32, cTours: u32, part: f32, x1: u32, x2: u32,
  hauts: vec4u, hauts2: vec4u,            // le plus de tuiles appelées par niveau depuis la demande ; tours refusés
  debits: array<vec4f, ${ENTREES_MAX}>,   // débit du tour (m³/s), volume entré depuis le relevé (m³)
};
// Ce qu'une tuile annonce : l'onde la plus rapide (en tout, puis par quart de tuile), si elle bouge, si elle est mouillée,
// l'eau avalée par le réseau depuis le relevé (m), et où elle en est de la pluie (mm) et du temps (s) déjà pris en compte.
struct Tuile { vite: f32, eveil: f32, egout: f32, mouille: f32, quarts: vec4f, pluie: f32, temps: f32, v0: f32, v1: f32 };
const LISTES = 32u; const ARROSER = 8u; const TOUT = 14u; const NARROSER = 15u; const HISTO = 8u; const VITE = 64u;
const G = 9.81; const SEC = ${SEC}; const VMAX = f32(${VITESSE_MAX}); const MUR = 5000.0;
const DORT = 15u;   // niveau d'une tuile qui dort
fn niveauDe(v: u32) -> u32 { return v & 15u; }
// Chaque tuile a deux copies de son état ; laquelle est à jour après \`s\` pas fins du tour ?
fn copie(v: u32, s: u32) -> u32 { return ((v >> 4u) ^ (s >> niveauDe(v))) & 1u; }
`;

export const AVANCER = /* wgsl */ `${STRUCTURES}
override ORDRE2: bool = true;
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read_write> etat: array<vec4f>;      // h, hu, hv, fond
@group(0) @binding(2) var<storage, read> rugosite: array<f32>;          // n de Manning ; négatif : -(rang d'entrée + 1) - n
@group(0) @binding(3) var<storage, read> tuiles: array<u32>;
@group(0) @binding(4) var<storage, read> listes: array<u32>;
@group(0) @binding(5) var<storage, read> pil: Pilote;
@group(0) @binding(6) var<storage, read_write> echange: array<f32>;     // sorties du bord (m³), puis flux gardés pour le voisin plus lent
@group(0) @binding(7) var<storage, read> fixes: array<vec4f>;           // bord : pente et niveau ; entrées : part, direction, rang
@group(0) @binding(8) var<storage, read_write> alertes: array<atomic<u32>>;
@group(1) @binding(0) var<uniform> pas: vec4u;                          // s, plus haut niveau qui avance

const L = 20u;
var<workgroup> C: array<vec4f, 400>;    // h, u, v, fond, avec deux cases de marge
var<workgroup> SX: array<vec4u, 288>;   // demi-écarts limités (surface, h, vitesses en f16), et accélération, d'ouest en est
var<workgroup> SY: array<vec4u, 288>;   // les mêmes du sud au nord

struct Flux { m: f32, g: f32, d: f32, t: f32 };   // masse, quantité de mouvement vue de gauche et de droite, et le long de la face

// Onde de choc ou de détente entre deux états, solveur HLLC. La pression est comptée par rapport à celle de
// gauche : au repos tout s'annule exactement.
fn riemann(hg: f32, ug: f32, vg: f32, hd: f32, ud: f32, vd: f32) -> vec4f {
  if (hg <= SEC && hd <= SEC) { return vec4f(0.0); }
  let cg = sqrt(G * hg); let cd = sqrt(G * hd);
  let ue = 0.5 * (ug + ud) + cg - cd; let ce = max(0.0, 0.5 * (cg + cd) + 0.25 * (ug - ud));
  var sg = min(ug - cg, ue - ce); var sd = max(ud + cd, ue + ce);
  if (hg <= SEC) { sg = ud - 2.0 * cd; sd = ud + cd; } else if (hd <= SEC) { sg = ug - cg; sd = ug + 2.0 * cg; }
  let pd = 0.5 * G * (hd - hg) * (hd + hg);
  let qg = hg * ug; let qd = hd * ud; let fg = qg * ug; let fd = qd * ud + pd;
  var m: f32; var f: f32;
  if (sg >= 0.0) { m = qg; f = fg; } else if (sd <= 0.0) { m = qd; f = fd; } else {
    let r = 1.0 / (sd - sg);
    m = (sd * qg - sg * qd + sg * sd * (hd - hg)) * r; f = (sd * fg - sg * fd + sg * sd * (qd - qg)) * r;
  }
  return vec4f(m, f, f - pd, m * select(vd, vg, m >= 0.0));
}
// La poussée d'un mur sur l'eau qui arrive dessus à la vitesse u.
fn mur(h: f32, u: f32) -> f32 { let c = sqrt(G * h); return h * u * (u + select(c - u, c + 0.5 * u, u > 0.0)); }

// La face entre deux cases a (gauche) et b (droite), vitesses (normale, tangente). Le fond de la face est le plus
// haut des deux. Si la surface descend avec le fond, le côté bas est relevé d'autant (Xia, Liang et al. 2017) :
// un film plus mince que la marche entre deux cases coule alors comme sur une pente et non comme une cascade.
// Le poids de l'eau sur la marche est partagé tant que l'eau du bas couvre la marche ; sinon il est porté par la case
// du haut (Chen et Noelle 2017) : une rivière au pied d'une berge mouillée n'est pas repoussée par elle.
// « k » = dt / dx : l'état de la face est pris au milieu du pas (Hancock), sans quoi l'ordre 2 serait instable.
fn face(a: vec4f, b: vec4f, pa: vec4u, pb: vec4u, k: f32) -> Flux {
  if (a.x <= SEC && b.x <= SEC) { return Flux(0.0, 0.0, 0.0, 0.0); }
  let sa = vec4f(bitcast<vec2f>(pa.xy), unpack2x16float(pa.z)); let sb = vec4f(bitcast<vec2f>(pb.xy), unpack2x16float(pb.z));
  let ta = vec3f(a.y * sa.y + a.x * sa.z, bitcast<f32>(pa.w), a.y * sa.w) * -k; let tb = vec3f(b.y * sb.y + b.x * sb.z, bitcast<f32>(pb.w), b.y * sb.w) * -k;
  let xa = max(ta.x, -0.5 * a.x - 0.5 * sa.y); let xb = max(tb.x, -0.5 * b.x + 0.5 * sb.y);
  let ha = a.x + sa.y + xa; let hb = b.x - sb.y + xb; let ua = a.yz + sa.zw + ta.yz; let ub = b.yz - sb.zw + tb.yz;
  let dz = (b.w - a.w) - (sb.x - sb.y) - (sa.x - sa.y);
  let de = (hb - ha) + dz;
  let ra = max(0.0, min(dz, de)); let rb = max(0.0, min(-dz, -de));
  // (ha - dz) + ra vaut exactement min(ha, hb) quand la surface descend : ne pas le calculer, un mur est à 10 km de haut.
  let mi = min(ha, hb);
  let ga = select(ha, select(max(0.0, ha - dz), mi, de > 0.0), dz > 0.0); let gb = select(hb, select(max(0.0, hb + dz), mi, de < 0.0), dz < 0.0);
  let f = riemann(ga, ua.x, ua.y, gb, ub.x, ub.y);
  var o = Flux(f.x, f.y, f.z, f.w);
  if (rb > 0.0) { let p = 0.5 * clamp((hb + dz) / ha, 0.0, 1.0); o.g -= G * ha * rb * (1.0 - p); o.d += G * gb * rb * p; }
  if (ra > 0.0) { let p = 0.5 * clamp((ha - dz) / hb, 0.0, 1.0); o.d -= G * hb * ra * (1.0 - p); o.g += G * ga * ra * p; }
  // La pression et le poids entre le centre de la case et sa face.
  o.g += 0.5 * G * ((sa.y + xa) * (2.0 * a.x + sa.y + xa) + (2.0 * a.x + sa.y + 2.0 * xa) * (sa.x - sa.y));
  o.d += 0.5 * G * ((xb - sb.y) * (2.0 * b.x - sb.y + xb) + (2.0 * b.x - sb.y + 2.0 * xb) * (sb.y - sb.x));
  if (dz > MUR && ha > SEC) { o.g += mur(ha, ua.x); }
  if (dz < -MUR && hb > SEC) { o.d += mur(hb, -ub.x); }
  return o;
}
// Le bord de la zone, u compté vers le dehors. Pente > 0 : l'eau s'en va à son niveau normal ; 0 : mur ; -1 : niveau imposé.
// « s » : demi-écart de surface vers le dehors ; le terrain fictif se raccorde au milieu de la face.
fn dehors(c: vec4f, b: vec4f, s: f32) -> Flux {
  if (b.x == 0.0) { return Flux(0.0, select(0.0, mur(c.x, c.y), c.x > SEC), 0.0, 0.0); }
  var g = vec4f(c.xyz, c.w - b.x * p.pas); let S = vec4u(bitcast<u32>(s), 0u, 0u, 0u); var D = S;
  if (s != 0.0) { D.x = bitcast<u32>(-0.5 * b.x * p.pas); }
  if (b.x < 0.0) { g = vec4f(max(0.0, b.y - c.w), c.y, c.z, c.w); D.x = 0u; }
  let f = face(c, g, S, D, 0.0);
  if (b.x > 0.0 && f.m < 0.0) { return Flux(0.0, mur(c.x, c.y), 0.0, 0.0); }
  return f;
}

const DEHORS = 4.0 * MUR;
fn ou(u: vec2u) -> vec2u { return vec2u((u.y >> 4u) * p.nt + (u.x >> 4u), ((u.y & 15u) << 4u) + (u.x & 15u)); }
fn lire(g: vec2i) -> vec4f {
  let n = i32(p.n);
  if (g.x < 0 || g.y < 0 || g.x >= n || g.y >= n) { return vec4f(0.0, 0.0, 0.0, DEHORS); }
  let u = ou(vec2u(g)); let e = etat[((u.x * 2u + copie(tuiles[u.x], pas.x)) << 8u) + u.y];
  return vec4f(e.x, select(vec2f(0.0), e.yz / e.x, e.x > SEC), e.w);
}
fn minmod(a: vec4f, b: vec4f) -> vec4f { return select(vec4f(0.0), sign(a) * min(abs(a), abs(b)), a * b > vec4f(0.0)); }
// Ordre 2 en pleine eau seulement : près du sec et dans un film mince, les écarts n'ont plus de sens. Au bord de la
// zone, la surface suit la pente de sortie. L'accélération comprend le frottement, qui équilibre la pente en régime uniforme.
fn pente(a: vec4f, b: vec4f, c: vec4f, g: vec2i, moins: u32, plus: u32) -> vec4u {
  let da = a.w == DEHORS; let dc = c.w == DEHORS;
  if (b.x < 0.03 || (a.x < 0.03 && !da) || (c.x < 0.03 && !dc) || (abs(b.w - a.w) > b.x && !da) || (abs(c.w - b.w) > b.x && !dc)) { return vec4u(0u); }
  let d = b - a; let e = c - b; let x = vec4f(d.x + d.w, d.xyz); let y = vec4f(e.x + e.w, e.xyz); var s: vec4f;
  if (da) { s = vec4f(0.5 * p.pas * max(0.0, fixes[moins].x), 0.0, 0.0, 0.0); } else if (dc) { s = vec4f(-0.5 * p.pas * max(0.0, fixes[plus].x), 0.0, 0.0, 0.0); } else { s = 0.5 * minmod(x, y); }
  let u = ou(vec2u(g)); let man = fract(abs(rugosite[(u.x << 8u) + u.y])); let v = length(b.yz);
  let f = 0.5 * p.pas * G * man * man * v * exp2(-1.3333333 * log2(b.x));
  // Frottement trop raide pour un demi-pas : le film suit sa pente, sans élan.
  let acc = select(b.y * s.z + G * s.x + f * b.y, 0.0, f > v + sqrt(G * b.x));
  return vec4u(bitcast<vec2u>(s.xy), pack2x16float(s.zw), bitcast<u32>(acc));
}
fn garde(t: u32, cote: u32, k: u32) -> u32 { return 4u * p.n + ((t * 4u + cote) * 16u + k) * 3u; }

struct Moi { t: u32, niv: u32, i: u32, lx: u32, ly: u32, x: u32, y: u32, dt: f32 };
// Ce qu'une face apporte à la case en un pas. « k » : est, ouest, nord, sud. Quatre appels aux arguments constants : le
// compilateur en fait quatre codes droits, sans aiguillage.
fn cote(m: Moi, c: vec4f, k: u32, vert: bool, moins: bool) -> vec3f {
  let co = select(m.lx, m.ly, vert); let le = select(m.ly, m.lx, vert); let r = 1.0 / p.pas; let n = p.n;
  let bord = co == select(15u, 0u, moins); let gx = select(m.x, m.y, vert); let moi = select(c, c.xzyw, vert); let i = m.i;
  let sx = m.ly * 18u + m.lx + 1u; let sy = m.lx * 18u + m.ly + 1u;
  var dtf = m.dt; var garder = false; var f: Flux; var d = vec3f(0.0);
  if (bord && gx == select(n - 1u, 0u, moins)) {
    let ib = k * n + select(m.y, m.x, vert); let b = fixes[ib]; let sb = bitcast<f32>(select(SX[sx].x, SY[sy].x, vert));
    if (moins) { f = dehors(vec4f(moi.x, -moi.y, moi.zw), b, -sb); echange[ib] += f.m * m.dt * p.pas; f = Flux(-f.m, 0.0, f.g, -f.t); }
    else { f = dehors(moi, b, sb); echange[ib] += f.m * m.dt * p.pas; }
  } else {
    if (bord) {
      let vt = select(select(m.t + 1u, m.t - 1u, moins), select(m.t + p.nt, m.t - p.nt, moins), vert); let nv = niveauDe(tuiles[vt]);
      if (nv == DORT) { return d; }
      if (nv < m.niv) {   // le voisin va deux fois plus vite : sa première moitié est notée, la seconde se recalcule ici
        dtf = 0.5 * m.dt; let g = garde(vt, k ^ 1u, le); d = vec3f(echange[g], echange[g + 1u], echange[g + 2u]) * select(-r, r, moins);
      }
      garder = nv > m.niv && ((pas.x >> m.niv) & 1u) == 0u;
    }
    if (!vert) {
      if (moins) { f = face(C[i - 1u], c, SX[sx - 1u], SX[sx], dtf * r); } else { f = face(c, C[i + 1u], SX[sx], SX[sx + 1u], dtf * r); }
    } else {
      if (moins) { f = face(C[i - L].xzyw, moi, SY[sy - 1u], SY[sy], dtf * r); } else { f = face(moi, C[i + L].xzyw, SY[sy], SY[sy + 1u], dtf * r); }
    }
    if (garder) { let g = garde(m.t, k, le); echange[g] = f.m * dtf; echange[g + 1u] = select(f.d, f.g, moins) * dtf; echange[g + 2u] = f.t * dtf; }
  }
  d += vec3f(f.m, select(f.g, f.d, moins), f.t) * select(-dtf * r, dtf * r, moins);
  return select(d, d.xzy, vert);
}

@compute @workgroup_size(16, 16) fn avancer(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_id) l: vec3u, @builtin(local_invocation_index) li: u32) {
  // La w-ième tuile parmi celles qui avancent à ce pas.
  var rang = w.x; var niv = 0u; let NT = p.nt * p.nt;
  for (; niv <= pas.y; niv++) { let k = listes[niv]; if (rang < k) { break; } rang -= k; }
  if (niv > pas.y || pil.tour <= 0.0) { return; }   // le processeur appelle un peu plus de tuiles qu'il n'en faut
  let t = listes[LISTES + niv * NT + rang]; let tv = tuiles[t]; let tx = t % p.nt; let ty = t / p.nt; let o = vec2i(vec2u(tx, ty) * 16u);
  for (var k = li; k < 400u; k += 256u) {
    let q = vec2u(k % L, k / L); let bx = q.x < 2u || q.x > 17u; let by = q.y < 2u || q.y > 17u;
    if (!(bx && by)) { C[k] = lire(o + vec2i(q) - 2); }
  }
  workgroupBarrier();
  if (ORDRE2) {
    for (var k = li; k < 288u; k += 256u) {
      let x = k % 18u; let y = k / 18u; let i = (y + 2u) * L + x + 1u; let gx = o + vec2i(vec2u(x, y)) - vec2i(1, 0); SX[k] = pente(C[i - 1u], C[i], C[i + 1u], gx, p.n + u32(gx.y), u32(gx.y));
      let j = (x + 1u) * L + y + 2u; let gy = o + vec2i(vec2u(y, x)) - vec2i(0, 1);
      SY[k] = pente(C[j - L].xzyw, C[j].xzyw, C[j + L].xzyw, gy, 3u * p.n + u32(gy.x), 2u * p.n + u32(gy.x));
    }
    workgroupBarrier();
  }
  let i = (l.y + 2u) * L + l.x + 2u; let c = C[i]; let ici = ((t * 2u + copie(tv, pas.x)) << 8u) + li; let la = ici ^ 256u;
  if (c.w > MUR) { return; }
  let dt = pil.dt0 * f32(1u << niv); let n = p.n; let x = u32(o.x) + l.x; let y = u32(o.y) + l.y;
  let m = Moi(t, niv, i, l.x, l.y, x, y, dt);
  let d = cote(m, c, 0u, false, false) + cote(m, c, 1u, false, true) + cote(m, c, 2u, true, false) + cote(m, c, 3u, true, true);
  var h = c.x + d.x; var q = c.x * c.yz + d.yz; var man = rugosite[(t << 8u) + li];
  if (man < 0.0) {   // l'eau d'un cours d'eau entre ici, avec la vitesse qu'il lui faut pour passer
    let rang = floor(-man); man = -man - rang; let e = fixes[4u * n + u32(rang) - 1u]; let v = pil.debits[u32(e.w)].x * e.x;
    h += v * dt; q += e.yz * (v * dt * min(v * p.pas / max(h, 0.01), sqrt(G * max(h, 0.0))));
  }
  if (h < 0.0) { atomicAdd(&alertes[1], 1u); atomicAdd(&alertes[2], u32(min(-h, 1.0) * 1e6)); h = 0.0; }
  if (h <= SEC) { q = vec2f(0.0); } else {
    // Frottement de Manning implicite, résolu exactement (Xia et Liang 2018) : à l'équilibre, la vitesse ne dépend pas du pas.
    let Q = length(q);
    if (man > 0.0 && Q > 0.0) { q *= 2.0 / (1.0 + sqrt(1.0 + 4.0 * dt * G * man * man * Q * exp2(-2.3333333 * log2(h)))); }
    let v = length(q) / h;
    if (v > VMAX) { q *= VMAX / v; atomicAdd(&alertes[3], 1u); }
  }
  // L'eau a accéléré plus que le pas de la tuile ne l'admet : le dire tout de suite, sans attendre le prochain relevé.
  if (h > SEC) { let v = abs(q) / h; let a = max(max(v.x, v.y) + sqrt(G * h), v.x + v.y); if (a * dt > 1.05 * p.cfl * p.pas) { atomicMax(&alertes[VITE + t], bitcast<u32>(a)); } }
  if ((bitcast<u32>(h + q.x + q.y) & 0x7f800000u) == 0x7f800000u) { h = c.x; q = vec2f(0.0); atomicAdd(&alertes[4], 1u); }
  etat[la] = vec4f(h, q, c.w);
}
`;

/** Une fois par tour : l'heure, la pluie et les débits du tour, le pas de temps, puis le niveau de chaque tuile. */
export const PILOTER = /* wgsl */ `${STRUCTURES}
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read_write> pil: Pilote;
@group(0) @binding(2) var<storage, read_write> tuiles: array<u32>;
@group(0) @binding(3) var<storage, read_write> listes: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> stat: array<Tuile>;
@group(0) @binding(5) var<storage, read_write> alertes: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read> courbes: array<f32>;           // par courbe : début, nombre, pas (s) ; puis les valeurs
struct Voulu { secondes: f32, neuf: u32, x0: u32, x1: u32, bornes: vec4u, bornes2: vec4u };   // tuiles que chaque appel peut servir
fn faits() -> u32 { return pil.etat & 255u; }

@group(1) @binding(0) var<uniform> voulu: Voulu;

fn valeur(k: u32, t: f32, apres: bool) -> f32 {
  let o = u32(courbes[k * 3u]); let n = u32(courbes[k * 3u + 1u]); if (n == 0u) { return 0.0; }
  let x = max(0.0, t / courbes[k * 3u + 2u]); let i = u32(x);
  if (i + 1u >= n) { return select(0.0, courbes[o + n - 1u], apres || (i + 1u == n && x == f32(i))); }
  return mix(courbes[o + i], courbes[o + i + 1u], fract(x));
}
@compute @workgroup_size(1) fn debuter() {
  pil.reste = voulu.secondes; pil.etat &= 255u; pil.hauts = vec4u(0u); pil.hauts2 = vec4u(0u);
  if (voulu.neuf == 1u) { pil.heureH = 0.0; pil.heureB = 0.0; pil.pluieTot = 0.0; pil.part = 0.0; pil.etat = 256u; }
  if (voulu.neuf != 0u) {   // l'eau ou le fond ont changé : toutes les tuiles se présentent
    pil.tour = 0.0; pil.pluie = 0.0; atomicStore(&alertes[0], 0u); atomicStore(&listes[TOUT], 1u);
  }
}
@compute @workgroup_size(1) fn piloter() {
  let passes = f32(1u << p.niveaux);
  if (pil.reste <= 1e-6 * pil.heureH) { pil.tour = 0.0; return; }
  let a = max(bitcast<f32>(atomicLoad(&alertes[0])), 1e-3);
  // Une tuile avance par pas de dt0 × 1, 2, 4… : un dt0 un peu plus court que le plus long possible peut faire passer
  // toute la rivière au pas double. On choisit, d'après les vitesses du tour précédent, celui qui coûte le moins.
  var mieux = 1e30; var part = 1.0;
  for (var m = 0u; m < 8u; m++) {
    let k = exp2(f32(m) / 8.0); var c = p.fixe;
    for (var b = 0u; b < 48u; b++) { c += f32(atomicLoad(&alertes[HISTO + b])) * exp2(-clamp(floor(log2(a * k / (0.5 * exp2(f32(b + 1u) / 8.0))) + 1e-3), 0.0, f32(p.niveaux))); }
    // Garder le choix d'avant à 10 % près : les nombres de tuiles par niveau restent prévisibles.
    c *= k * select(1.0, 0.9, k == pil.part); if (c < 0.98 * mieux) { mieux = c; part = k; }
  }
  pil.part = part;
  for (var b = 0u; b < 48u; b++) { atomicStore(&alertes[HISTO + b], 0u); }
  let tour = min(min(p.cfl * p.pas / (a * part) * passes, p.tourMax), pil.reste);
  atomicStore(&alertes[0], 0u);
  let t = pil.heureH + pil.heureB + 0.5 * tour;
  pil.tour = tour; pil.dt0 = tour / passes; pil.pluie = valeur(0u, t, false) * tour / 3600.0;
  for (var k = 0u; k < p.entrees; k++) { pil.debits[k].x = valeur(k + 1u, t, true); }
  for (var k = 0u; k < LISTES; k++) { atomicStore(&listes[k], 0u); }
}
@compute @workgroup_size(8, 8) fn classer(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= p.nt || g.y >= p.nt || pil.tour <= 0.0) { return; }
  let t = g.y * p.nt + g.x; let nt = i32(p.nt); let v = tuiles[t]; let NT = p.nt * p.nt;
  // Pendant un tour une onde franchit au plus une demi-tuile : la voisine dont le quart le plus proche est rapide va aussi
  // vite que lui, celle d'après deux fois moins, etc. Une tuile s'éveille si elle ou une voisine a de l'eau qui bouge.
  let alerte = bitcast<f32>(atomicLoad(&alertes[VITE + t])); if (alerte > 0.0) { atomicStore(&alertes[VITE + t], 0u); }
  var a = max(alerte, stat[t].vite); var eveil = false; let R = i32(p.niveaux);
  for (var j = -R; j <= R; j++) { for (var i = -R; i <= R; i++) {
    let x = i32(g.x) + i; let y = i32(g.y) + j; if (x < 0 || y < 0 || x >= nt || y >= nt) { continue; }
    let k = u32(y * nt + x); let d = max(abs(i), abs(j));
    if (d <= 1) {
      eveil = eveil || stat[k].eveil > 0.0;
      let q = stat[k].quarts; let pres = vec4<bool>(i <= 0 && j <= 0, i >= 0 && j <= 0, i <= 0 && j >= 0, i >= 0 && j >= 0);
      // Quarts dans l'ordre sud-ouest, sud-est, nord-ouest, nord-est ; vus d'ici, les proches sont du côté opposé au décalage.
      let w = select(q * 0.5, q, pres.wzyx); a = max(a, max(max(w.x, w.y), max(w.z, w.w)));
    } else { a = max(a, stat[k].vite * exp2(-f32(d - 1))); }
  } }
  let n = u32(clamp(i32(floor(log2(p.cfl * p.pas / (max(a, 1e-3) * pil.dt0) * 1.0001))), 0, i32(p.niveaux)));
  let N = select(DORT, n, eveil); let heure = pil.heureH + pil.heureB + pil.tour;
  tuiles[t] = N | (copie(v, faits()) << 4u);
  let classe = select(p.niveaux + 1u, N, eveil);
  if (eveil) {   // la plus rapide de toutes, arrosée ou non ce tour-ci, borne le tour suivant
    atomicMax(&alertes[0], bitcast<u32>(max(alerte, stat[t].vite))); atomicAdd(&alertes[HISTO + u32(clamp(8.0 * log2(max(a, 0.5) / 0.5), 0.0, 47.0))], 1u);
  }
  atomicStore(&listes[LISTES + classe * NT + atomicAdd(&listes[classe], 1u)], t);
  // Pluie et sol : à chaque tour pour les tuiles rapides, sinon tous les quatre tours ou toutes les quatre secondes.
  if (eveil || stat[t].mouille > 0.0 || pil.pluieTot + pil.pluie > stat[t].pluie) {
    if ((n <= 1u && eveil) || heure - stat[t].temps >= min(4.0, 3.5 * pil.tour)) { atomicStore(&listes[LISTES + ARROSER * NT + atomicAdd(&listes[NARROSER], 1u)], t); }
  } else { stat[t].temps = heure; }
}
// Un appel indirect coûte ici plus cher que le calcul (le navigateur revérifie chacun d'eux) : c'est le processeur qui
// donne le nombre de tuiles, d'après les tours passés, avec de la marge. S'il en manque, le tour est refusé, rien ne
// bouge, et la demande suivante en appellera assez.
@compute @workgroup_size(1) fn ordonner() {
  if (pil.tour <= 0.0) { return; }
  var c = array<u32, 6>(); var s = 0u; var faites = 0u; var assez = true;
  for (var k = 0u; k <= p.niveaux; k++) { let x = atomicLoad(&listes[k]); s += x; faites += x << (p.niveaux - k); c[k] = s; }
  for (var k = p.niveaux + 1u; k < 5u; k++) { c[k] = s; }
  let a = vec4u(c[0], c[1], c[2], c[3]); let b = vec2u(c[4], atomicLoad(&listes[NARROSER]));
  pil.hauts = max(pil.hauts, a); pil.hauts2 = vec4u(max(pil.hauts2.xy, b), pil.hauts2.zw);
  if (any(a > voulu.bornes) || any(b > voulu.bornes2.xy)) { pil.tour = 0.0; pil.etat = 0u; pil.hauts2.z += 1u; return; }
  pil.etat = 1u << p.niveaux; let tour = pil.tour;
  for (var k = 0u; k < p.entrees; k++) { pil.debits[k].y += pil.debits[k].x * tour; }
  // L'heure en deux morceaux : ajouter 0,1 s à 40 000 s en f32 perdrait un pas sur cinquante.
  pil.heureB += tour; if (pil.heureB >= 64.0) { pil.heureB -= 64.0; pil.heureH += 64.0; }
  pil.reste = select(pil.reste - tour, 0.0, tour >= pil.reste);
  pil.cPluie += pil.pluie; pil.pluieTot += pil.pluie; pil.cTemps += tour; pil.cPas += 1u << p.niveaux; pil.cTours += 1u; pil.cTuiles += faites;
}
`;

/** Une fois par tour : pluie, feuillage, infiltration, réseau pluvial ; et ce que chaque tuile annonce pour la suite. */
export const SOL = /* wgsl */ `${STRUCTURES}
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read_write> etat: array<vec4f>;
@group(0) @binding(2) var<storage, read> sol: array<vec4u>;             // f16 : Ks, succion | réserve, drainage | gain, raccord | retenue, cours d'eau
@group(0) @binding(3) var<storage, read> tuiles: array<u32>;
@group(0) @binding(4) var<storage, read> listes: array<u32>;
@group(0) @binding(5) var<storage, read> pil: Pilote;
@group(0) @binding(6) var<storage, read_write> bu: array<f32>;          // eau entrée dans le sol (mm) ; négatif : ce que le feuillage peut encore retenir
@group(0) @binding(7) var<storage, read_write> stat: array<Tuile>;
@group(0) @binding(8) var<storage, read_write> alertes: array<atomic<u32>>;
// Une case où entre un cours d'eau tient sa tuile éveillée, au pas que demande la crue qui arrive.
var<workgroup> vite: array<atomic<u32>, 4>; var<workgroup> bouge: atomic<u32>; var<workgroup> avale: atomic<u32>;
fn faits() -> u32 { return pil.etat & 255u; }
fn ou(t: u32, x: u32, y: u32) -> u32 { return ((t * 2u + copie(tuiles[t], faits())) << 8u) + (y << 4u) + x; }
@compute @workgroup_size(16, 16) fn arroser(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_id) l: vec3u, @builtin(local_invocation_index) li: u32) {
  let tout = listes[TOUT] != 0u; if (!tout && (pil.tour <= 0.0 || w.x >= listes[NARROSER])) { return; }
  let t = select(listes[LISTES + ARROSER * p.nt * p.nt + w.x], w.x, tout); let heure = pil.heureH + pil.heureB;
  let dt = max(0.0, heure - stat[t].temps); let P = max(0.0, pil.pluieTot - stat[t].pluie);
  let i = ou(t, l.x, l.y); let c = etat[i]; let is = (t << 8u) + li;
  if (c.w < MUR) {
    if (sol[is].w > 0xffffu) { atomicOr(&bouge, 3u); atomicMax(&vite[(l.y >> 3u) * 2u + (l.x >> 3u)], bitcast<u32>(p.arrivee)); }
    var h = c.x; let F = bu[is];
    if (dt > 0.0 && (P > 0.0 || h > 0.0)) {
      let s = sol[is]; let ka = unpack2x16float(s.x); let rd = unpack2x16float(s.y); let gr = unpack2x16float(s.z);
      var eau = P * gr.x; var F1 = F;                                   // mm
      if (F1 < 0.0) { let v = min(eau, -F1); F1 += v; eau -= F1 - F; }
      let k = ka.x * dt / 3600.0; let dispo = eau + h * 1000.0; let sec = 1.0 - p.humidite; let place = rd.x * sec;
      if (k > 0.0 && F1 >= 0.0 && dispo > 0.0) {
        var x = rd.y * dt / 3600.0;                                     // réserve pleine : il ne reste que le drainage profond
        if (F1 < place) { let b = 2.0 * F1 - k; let q = 4.0 * k * (2.0 * F1 + 2.0 * ka.y * sec); let s = sqrt(b * b + q); x = max(x, min(place - F1, select(0.5 * (s - b), 0.5 * q / (b + s), b > 0.0))); }
        let F2 = F1 + min(x, dispo); eau -= F2 - F1; F1 = F2;
      }
      let ega = min(p.reseau * gr.y * dt / 3600.0, max(0.0, eau + h * 1000.0));
      if (ega > 0.0) { eau -= ega; atomicAdd(&avale, u32(ega * 1e6)); }
      if (F1 != F) { bu[is] = F1; }
      if (eau != 0.0) {
        // 20 mm/h font 0,5 µm par dixième de seconde, moins que l'arrondi d'un f32 à 8 m : l'arrondi est tiré au sort, juste en moyenne.
        let g = (vec2u(l.xy) + vec2u(w.x * 73u, bitcast<u32>(pil.heureB))) * vec2u(1597334677u, 3812015801u); let a = f32(((g.x ^ g.y) * 1597334677u) >> 8u) / 16777216.0 - 0.5;
        h = max(0.0, h + (eau * 0.001 + select(0.0, a * exp2(floor(log2(h)) - 23.0), h > 0.5))); etat[i].x = h;
      }
    }
    if (h > SEC) {
      let v = abs(c.yz) / h; atomicMax(&vite[(l.y >> 3u) * 2u + (l.x >> 3u)], bitcast<u32>(max(max(v.x, v.y) + sqrt(G * h), v.x + v.y))); atomicOr(&bouge, 2u);
      if (max(abs(c.y), abs(c.z)) > 1e-6 || rugueux(t, l.xy, h, c.w)) { atomicOr(&bouge, 1u); }
    } else if (h > 0.0) { atomicOr(&bouge, 2u); if (rugueux(t, l.xy, h, c.w)) { atomicOr(&bouge, 1u); } }
    else if (rugueux(t, l.xy, h, c.w)) { atomicOr(&bouge, 1u); }
  }
  workgroupBarrier();
  if (li == 0u) {
    let q = vec4f(bitcast<f32>(atomicLoad(&vite[0])), bitcast<f32>(atomicLoad(&vite[1])), bitcast<f32>(atomicLoad(&vite[2])), bitcast<f32>(atomicLoad(&vite[3])));
    let v = max(max(q.x, q.y), max(q.z, q.w)); let b = atomicLoad(&bouge); let e = (b & 1u) != 0u || (p.mode & 2u) != 0u;
    stat[t] = Tuile(v, select(0.0, 1.0, e), stat[t].egout + f32(atomicLoad(&avale)) * 1e-9, select(0.0, 1.0, (b & 2u) != 0u), q, pil.pluieTot, heure, 0.0, 0.0);
    if (e || niveauDe(tuiles[t]) != DORT) { atomicMax(&alertes[0], bitcast<u32>(v)); }
  }
}
// L'eau de cette case, ou celle d'à côté, a-t-elle de quoi se mettre en mouvement ? (Les faces ouest et sud sont vues par les voisines.)
fn rugueux(t: u32, l: vec2u, h: f32, z: f32) -> bool {
  return depart(t, l, vec2u(1u, 0u), h, z) || depart(t, l, vec2u(0u, 1u), h, z);
}
fn depart(t: u32, l: vec2u, d: vec2u, h: f32, z: f32) -> bool {
  var q = l + d; var u = t;
  if (q.x > 15u) { if (t % p.nt == p.nt - 1u) { return false; } u = t + 1u; q.x = 0u; }
  if (q.y > 15u) { if (t / p.nt == p.nt - 1u) { return false; } u = t + p.nt; q.y = 0u; }
  let v = etat[ou(u, q.x, q.y)]; let de = (v.x - h) + (v.w - z);
  return abs(de) > 2e-4 && select(h, v.x, de > 0.0) > 2.0 * SEC;
}
`;

/** Remise à l'état gardé, et changement de fond (digues et fossés). */
export const POSER = /* wgsl */ `${STRUCTURES}
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read_write> etat: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> depart: array<vec4f>;    // l'heure 0 : h, hu, hv
@group(0) @binding(3) var<storage, read_write> tuiles: array<u32>;
@group(0) @binding(4) var<storage, read> fond: array<f32>;
@group(0) @binding(5) var<storage, read_write> bu: array<f32>;
@group(0) @binding(6) var<storage, read> sol: array<vec4u>;
@group(0) @binding(7) var<storage, read_write> stat: array<Tuile>;
@group(0) @binding(8) var<storage, read> pil: Pilote;
fn faits() -> u32 { return pil.etat & 255u; }
fn ou(t: u32, li: u32) -> u32 { return ((t * 2u + copie(tuiles[t], faits())) << 8u) + li; }
@compute @workgroup_size(16, 16) fn reprendre(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) li: u32) {
  let t = w.y * p.nt + w.x; let i = (t << 8u) + li; let e = vec4f(depart[i].xyz, fond[i]); let o = (t << 9u) + li;
  etat[o] = e; etat[o + 256u] = e; bu[i] = -unpack2x16float(sol[i].w).x;
  if (li == 0u) { tuiles[t] = DORT; stat[t] = Tuile(); }
}
@compute @workgroup_size(16, 16) fn garder(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) li: u32) {
  let t = w.y * p.nt + w.x; depart[(t << 8u) + li] = etat[ou(t, li)];
}
@compute @workgroup_size(16, 16) fn creuser(@builtin(workgroup_id) w: vec3u, @builtin(local_invocation_index) li: u32) {
  let t = w.y * p.nt + w.x; let i = (t << 8u) + li; let o = (t << 9u) + li; etat[o].w = fond[i]; etat[o + 256u].w = fond[i];
}
`;

/** Une fois par image : les textures que lit le rendu, et ce que l'on retient du passage de l'eau. */
export const MONTRER = /* wgsl */ `${STRUCTURES}
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> etat: array<vec4f>;
@group(0) @binding(2) var<storage, read> tuiles: array<u32>;
@group(0) @binding(3) var<storage, read> pil: Pilote;
@group(0) @binding(4) var<storage, read> bu: array<f32>;
@group(0) @binding(5) var<storage, read> sol: array<vec4u>;
@group(0) @binding(6) var<storage, read_write> maxi: array<f32>;        // hauteur la plus forte, rangée par rangée
@group(0) @binding(7) var<storage, read_write> arrivee: array<f32>;
@group(0) @binding(8) var fond: texture_2d<f32>;
@group(0) @binding(9) var sEtat: texture_storage_2d<rgba32float, write>;
@group(0) @binding(10) var sBilan: texture_storage_2d<rgba32float, write>;
fn faits() -> u32 { return pil.etat & 255u; }
@compute @workgroup_size(16, 16) fn montrer(@builtin(workgroup_id) w: vec3u, @builtin(global_invocation_id) g: vec3u, @builtin(local_invocation_index) li: u32) {
  let t = w.y * p.nt + w.x; let e = etat[((t * 2u + copie(tuiles[t], faits())) << 8u) + li]; let i = g.y * p.n + g.x; let is = (t << 8u) + li;
  let neuf = (pil.etat & 256u) != 0u; let z = textureLoad(fond, g.xy, 0).x; let heure = (pil.heureH + pil.heureB) / 3600.0;
  var m = maxi[i]; var a = arrivee[i];
  if (neuf) { m = 0.0; a = -1.0; }
  if (e.x > m) { m = e.x; } if (a < 0.0 && e.x > 0.1) { a = heure; }
  if (neuf || m != maxi[i]) { maxi[i] = m; } if (neuf || a != arrivee[i]) { arrivee[i] = a; }
  textureStore(sEtat, g.xy, vec4f(e.xyz, e.x + z));
  textureStore(sBilan, g.xy, vec4f(max(0.0, bu[is]), unpack2x16float(sol[is].y).x * (1.0 - p.humidite), m, a));
}
`;

/** Quelques fois par seconde : les sommes par tuile (le processeur les additionne en f64), et l'eau au pied des bâtiments. */
export const RELEVER = /* wgsl */ `${STRUCTURES}
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> etat: array<vec4f>;
@group(0) @binding(2) var<storage, read> tuiles: array<u32>;
@group(0) @binding(3) var<storage, read> bu: array<f32>;
@group(0) @binding(4) var<storage, read> sol: array<vec4u>;
@group(0) @binding(5) var<storage, read_write> sommes: array<f32>;      // par tuile : eau (m), bue (mm), cases inondées, h max et v max hors du lit, avalée par le réseau (m), pluie pas encore versée (mm)
@group(0) @binding(6) var<storage, read_write> stat: array<Tuile>;
@group(0) @binding(7) var<storage, read> pil: Pilote;
@group(0) @binding(8) var nature: texture_2d<u32>;
fn faits() -> u32 { return pil.etat & 255u; }
var<workgroup> R: array<vec4f, 256>; var<workgroup> V: array<f32, 256>;
@compute @workgroup_size(16, 16) fn relever(@builtin(workgroup_id) w: vec3u, @builtin(global_invocation_id) g: vec3u, @builtin(local_invocation_index) li: u32) {
  let t = w.y * p.nt + w.x; let e = etat[((t * 2u + copie(tuiles[t], faits())) << 8u) + li]; let is = (t << 8u) + li;
  let nat = textureLoad(nature, g.xy, 0); let lit = nat.z != 0u || nat.x != 0u;   // ni la rivière, ni un passage sous un bâtiment
  R[li] = vec4f(e.x, bu[is] + unpack2x16float(sol[is].w).x, select(0.0, 1.0, e.x > 0.1 && !lit), select(e.x, 0.0, lit)); V[li] = select(0.0, length(e.yz) / e.x, e.x > 0.02 && !lit);
  for (var d = 1u; d < 256u; d <<= 1u) {
    workgroupBarrier();
    if (li % (2u * d) == 0u) { let a = R[li]; let b = R[li + d]; R[li] = vec4f(a.xyz + b.xyz, max(a.w, b.w)); V[li] = max(V[li], V[li + d]); }
  }
  if (li == 0u) { let o = t * 7u; let r = R[0]; sommes[o + 5u] = stat[t].egout; stat[t].egout = 0.0; sommes[o + 6u] = pil.pluieTot - stat[t].pluie; sommes[o] = r.x; sommes[o + 1u] = r.y; sommes[o + 2u] = r.z; sommes[o + 3u] = r.w; sommes[o + 4u] = V[0]; }
}
`;
