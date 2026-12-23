// Les remontées mécaniques : pylônes, gares, câbles et véhicules en marche.
//
// Tout est posé une fois : la liste des pylônes, celle des portées, celle des places de véhicule. Le shader calcule le
// reste depuis l'heure, donc rien n'est envoyé pendant l'image. Un véhicule n'est pas suivi : chaque portée a assez de
// places pour ceux qui peuvent la traverser, et chaque place cherche si l'un d'eux y passe en ce moment.
//
// De loin, un trait net comme sur un plan de station, avec ses gares ; à 3 km, des points qui avancent ; sous le
// kilomètre, les cabines, les sièges et les perches.
import { pointA } from '../donnees/station';
import type { Moteur } from '../rendu/moteur';
import type { Cadre, Passe, Remontee, Station, TypeRemontee } from '../types';
import { COMMUN_WGSL, MELANGE, VIOLET, rgb, wgsl } from './commun';
import { FORGE_WGSL, M, SKIEUR, boite, cuire, poser, tige, toit, type Morceau } from './forge';
import type { Lot, Sol } from './sol';

// ---------------------------------------------------------------- les modèles
const personne = (y: number): Morceau[] => [
  boite([0.42, y, 97.02], [0.75, 0.4, 0.24], M.pantalon), boite([0.86, y, 96.62], [0.22, 0.36, 0.72], M.pantalon), boite([1.0, y, 96.24], [1.5, 0.34, 0.07], M.skis),
  boite([0.02, y, 97.5], [0.36, 0.52, 0.74], M.skieur, { haut: [0.8, 0.75] }), boite([0.06, y, 98.04], [0.34, 0.33, 0.36], M.casque, { haut: [0.7, 0.7] }),
];
const pylone = (h: number, g: number): Morceau[] => [
  boite([0, 0, 0.25], [1.5, 1.5, 0.7], M.clair, { haut: [0.8, 0.8] }), tige([0, 0, 0.3], [0, 0, 99.6], 0.5, 0.32, M.metal, 6),
  boite([0, 0, 99.75], [0.5, 2 * g + 0.5, 0.42], M.metal, { dessus: M.neige }), boite([0, g, 99.65], [h, 0.3, 0.36], M.encre), boite([0, -g, 99.65], [h, 0.3, 0.36], M.encre),
];
const gare = (l: number): Morceau[] => [
  boite([0, 0, 1.6], [l * 0.5, 2.2, 3.4], M.encre), boite([-l * 0.18, 0, 1.0], [2.6, 5.2, 2.4], M.clair, { dessus: M.neige }),
  boite([0, 0, 4.1], [l * 0.92, 6.4, 1.6], M.teinte, { bas: [0.8, 0.72] }), boite([0, 0, 5.3], [l, 7.0, 0.9], M.vitre), boite([0, 0, 6.2], [l, 7.0, 1.0], M.clair, { haut: [0.86, 0.68], dessus: M.neige }), boite([0, 0, 6.85], [l * 0.84, 4.7, 0.35], M.neige, { haut: [0.9, 0.8] }),
];
const cabine = (l: number, w: number, h: number, bras: number): Morceau[] => {
  const z = 100 - bras - h;
  return [boite([0, 0, z + h * 0.17], [l * 0.9, w * 0.92, h * 0.34], M.teinte, { bas: [0.8, 0.82] }), boite([0, 0, z + h * 0.56], [l, w, h * 0.44], M.vitre, { bas: [0.94, 0.96] }), boite([0, 0, z + h * 0.89], [l * 0.98, w * 0.98, h * 0.22], M.teinte, { haut: [0.74, 0.74], dessus: M.neige }), tige([0, 0, z + h], [0, 0, 100.15], 0.13, 0.13, M.encre, 4), boite([0, 0, 100.1], [0.9, 0.3, 0.3], M.encre)];
};
const wagon = (x: number): Morceau[] => [boite([x, 0, 0.55], [5.2, 2.5, 1.1], M.teinte), boite([x, 0, 1.75], [5.2, 2.5, 1.3], M.vitre), boite([x, 0, 2.65], [5.2, 2.5, 0.5], M.teinte, { haut: [0.97, 0.7], dessus: M.neige })];
const MODELES = {
  pylone: pylone(2.4, 2.7), pyloneLeger: pylone(1.4, 1.2), treillis: [
    ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => tige([i * 3.6, j * 3.6, 0], [i * 1.1, j * 1.1, 99.4], 0.34, 0.24, M.metal, 4)),
    boite([0, 0, 99.7], [3.2, 9.6, 0.7], M.encre, { dessus: M.neige }), boite([0, 0, 0.3], [9, 9, 0.8], M.clair, { haut: [0.9, 0.9] })],
  poteau: [tige([0, 0, 0], [0, 0, 100.1], 0.09, 0.09, M.encre, 4)],
  gare: gare(15), grandeGare: [boite([0, 0, 3.4], [19, 12, 7], M.clair), boite([0, 0, 5.1], [19.3, 12.3, 1.7], M.vitre), boite([0, 0, 1.1], [19.3, 12.3, 2.2], M.teinte), toit([0, 0, 6.9], [21, 14, 3.2], M.neige, M.bois)],
  cabaneTire: [boite([0, 4.4, 1.3], [3.4, 2.8, 2.8], M.bois), boite([0, 4.4, 1.6], [3.5, 2.2, 0.8], M.vitre), toit([0, 4.4, 2.7], [4.2, 3.8, 1.3], M.neige, M.bois), tige([0, 0, 0], [0, 0, 99.7], 0.32, 0.28, M.metal, 5), tige([0, 0, 99.7], [0, 0, 100.1], 1.3, 1.3, M.teinte, 8)],
  cabine: cabine(2.5, 2.1, 2.2, 1.7), benne: cabine(6.2, 3.8, 3.1, 4.6),
  siege: [tige([-0.2, 0, 97.7], [0, 0, 100.1], 0.09, 0.09, M.encre, 4), boite([-0.1, 0, 97.8], [0.12, 3.0, 0.12], M.encre), boite([0.22, 0, 96.84], [0.62, 2.9, 0.12], M.encre), boite([-0.2, 0, 97.25], [0.12, 2.9, 0.85], M.teinte, { avance: -0.12 }), ...[-0.95, 0, 0.95].flatMap(personne), tige([0.72, -1.4, 97.28], [0.72, 1.4, 97.28], 0.05, 0.05, M.encre, 4)],
  perche: [tige([-1.0, 0, 0.8], [0, 0, 100], 0.055, 0.055, M.perche, 4), ...poser(SKIEUR, [-0.8, 0, 0])],
  marcheur: SKIEUR, funiculaire: [...wagon(-5.4), ...wagon(0), ...wagon(5.4)],
} satisfies Record<string, Morceau[]>;
type Modele = keyof typeof MODELES;
const NOMS = Object.keys(MODELES) as Modele[];

// ---------------------------------------------------------------- par type de remontée
interface Genre {
  pylone: Modele | null; gare: Modele | null; vehicule: Modele;
  /** Portée la plus longue, hauteur du câble, garde au sol, flèche (part de la portée), demi-écart des deux brins (m). */
  portee: number; h: number; garde: number; fleche: number; ecart: number;
  /** Vitesse (m/s), écart entre véhicules (m), largeur du trait (px CSS), longueur de gare (m). */
  v: number; pas: number; trait: number; quai: number;
  /** Deux véhicules qui se croisent, au lieu d'un câble qui tourne. */
  navette?: boolean; /** Au sol : rail ou tapis, largeur en mètres. */ sol?: number;
}
const GENRES: Record<TypeRemontee, Genre> = {
  0: { pylone: 'pylone', gare: 'gare', vehicule: 'cabine', portee: 125, h: 13, garde: 6.5, fleche: 0.022, ecart: 2.7, v: 5.5, pas: 75, trait: 1.9, quai: 9 },
  1: { pylone: 'treillis', gare: 'grandeGare', vehicule: 'benne', portee: 900, h: 34, garde: 13, fleche: 0.035, ecart: 4.4, v: 9, pas: 0, trait: 2.1, quai: 12, navette: true },
  2: { pylone: 'pylone', gare: 'gare', vehicule: 'siege', portee: 85, h: 10, garde: 5, fleche: 0.02, ecart: 2.7, v: 4, pas: 30, trait: 1.6, quai: 9 },
  3: { pylone: 'pylone', gare: 'gare', vehicule: 'cabine', portee: 105, h: 12, garde: 6, fleche: 0.022, ecart: 2.7, v: 5, pas: 60, trait: 1.8, quai: 9 },
  4: { pylone: null, gare: 'grandeGare', vehicule: 'funiculaire', portee: 60, h: 0, garde: 0, fleche: 0, ecart: 0, v: 8, pas: 0, trait: 2.1, quai: 14, navette: true, sol: 3.2 },
  5: { pylone: 'pyloneLeger', gare: 'cabaneTire', vehicule: 'perche', portee: 58, h: 6.5, garde: 3.4, fleche: 0.012, ecart: 1.2, v: 3, pas: 18, trait: 1.15, quai: 4 },
  6: { pylone: 'poteau', gare: null, vehicule: 'marcheur', portee: 24, h: 1.05, garde: 0.5, fleche: 0.01, ecart: 0.5, v: 1, pas: 11, trait: 1.1, quai: 2 },
  7: { pylone: null, gare: null, vehicule: 'marcheur', portee: 40, h: 0, garde: 0, fleche: 0, ecart: 0, v: 0.8, pas: 5, trait: 1.3, quai: 1, sol: 1.5 },
};
const LIVREES = ['#e5432f', '#f3a712', '#0d9fb0', '#ee6c1f', '#2f62d0', '#d63a78'];
/** Au-delà : plus de volume, des points ; puis plus rien que le trait (m). */
const PRES = 1000, GARES = 1700, POINTS = 4600;

/** Où planter les pylônes : le plus loin possible, tant que le câble garde sa distance au sol. */
function planter(r: Remontee): { s: number; h: number }[] {
  const g = GENRES[r.type], L = r.longueur, sol = (s: number) => pointA(r, s)[2];
  if (g.sol) { const n = Math.max(1, Math.ceil(L / g.portee)); return Array.from({ length: n + 1 }, (_, i) => ({ s: (L * i) / n, h: r.type === 4 ? 0.5 : 0.12 })); }
  const hGare = { 1: 8.5, 5: 5, 6: 1.05 }[r.type as number] ?? 5.3, o = [{ s: 0, h: hGare }];
  const passe = (a: { s: number; h: number }, b: { s: number; h: number }) => {
    const l = b.s - a.s, za = sol(a.s) + a.h, zb = sol(b.s) + b.h;
    for (let s = Math.max(8, g.portee / 14); s < l; s += Math.max(5, g.portee / 14)) { const t = s / l; if (za + (zb - za) * t - 4 * g.fleche * l * t * (1 - t) - sol(a.s + s) < g.garde * Math.min(1, 0.55 + Math.min(s, l - s) / 60)) return false; }
    return true;
  };
  if (r.type !== 1 && r.type !== 6 && L > 90) o.push({ s: 22, h: g.h * 0.85 });
  const fin = r.type === 1 || r.type === 6 || L <= 90 ? L : L - 22;
  for (let garde = 0; garde < 400 && o[o.length - 1].s < fin - 1; garde++) {
    const a = o[o.length - 1], reste = fin - a.s; let ok: { s: number; h: number } | null = null;
    // Le dernier intervalle se partage en deux plutôt que de laisser un pylône collé à la gare.
    const max = reste <= g.portee ? reste : reste < 1.6 * g.portee ? reste / 2 : g.portee;
    for (const k of [1, 1.35, 1.8]) { for (let f = 1; f > 0.3 && !ok; f -= 0.08) { const s = a.s + max * f, b = { s: Math.min(fin, s), h: s >= fin - 1 && fin === L ? hGare : g.h * k }; if (passe(a, b)) ok = b; } if (ok) break; }
    o.push(ok ?? { s: Math.min(fin, a.s + max * 0.5), h: g.h * 1.4 });
  }
  // (une remontée de quelques mètres n'a que ses deux bouts)
  if (fin !== L || o.length < 2) o.push({ s: L, h: hGare });
  return o;
}

const plantes = new WeakMap<Remontee, { s: number; h: number }[]>();
const pylones = (r: Remontee) => { let p = plantes.get(r); if (!p) plantes.set(r, (p = planter(r))); return p; };
/** Hauteur du câble au-dessus de la neige (m) à `s` mètres du départ : pour toucher une remontée du doigt, ou la nommer. */
export function hauteurCable(r: Remontee, s: number) {
  const P = pylones(r); let i = 0; while (i < P.length - 2 && P[i + 1].s < s) i++;
  const a = P[i], b = P[i + 1], l = b.s - a.s || 1, t = Math.max(0, Math.min(1, (s - a.s) / l)), za = pointA(r, a.s)[2] + a.h, zb = pointA(r, b.s)[2] + b.h;
  return za + (zb - za) * t - 4 * GENRES[r.type].fleche * l * t * (1 - t) - pointA(r, s)[2];
}

// ---------------------------------------------------------------- les shaders
const COMMUN = (plan: [number, number][]) => /* wgsl */ `${COMMUN_WGSL}${FORGE_WGSL}
struct Pylone { p: vec4f, d: vec4f };              // x, y, z du sol, hauteur du câble | direction, abscisse, remontée
struct Remontee { a: vec4f, b: vec4f, c: vec4f };  // vitesse, pas, longueur, flèche | teinte, demi-écart | trait (px CSS), quai, largeur au sol, type
@group(1) @binding(0) var<storage, read> pylones: array<Pylone>;
@group(1) @binding(1) var<storage, read> ecarts: array<f32>;
@group(1) @binding(2) var<storage, read> remontees: array<Remontee>;
@group(1) @binding(3) var<storage, read> poses: array<vec2u>;   // pylône | place, brin, sorte, modèle
@group(1) @binding(4) var<storage, read> sommets: array<Sommet>;
const PLAN = array<vec2u, ${plan.length}>(${plan.map(([a, b]) => `vec2u(${a}u, ${b}u)`).join(', ')});
const VIOLET = ${wgsl(VIOLET)};
fn temps() -> f32 { return select(V.avant.w, 7.0, V.camera.w > 0.5); }
/** Grossissement d'un objet avec la distance : un jouet reste lisible à 1 km. */
fn grossir(w: f32) -> f32 { return clamp(w * V.divers.y * V.ecran.z * 2.6, 1.25, 2.5); }
fn pied(i: u32) -> vec3f { return pylones[i].p.xyz + vec3f(0.0, 0.0, ecarts[i]); }
fn loin(p: vec3f) -> f32 { return max(dot(p + V.ancre.xyz, V.avant.xyz), 1.0); }
/** Le câble à la part t de la portée i : point, et sol dessous (w). */
fn cable(i: u32, t: f32, f: f32) -> vec4f {
  let a = pied(i); let b = pied(i + 1u); let l = distance(a.xy, b.xy); let s = mix(a, b, t);
  return vec4f(s.xy, s.z + mix(pylones[i].p.w, pylones[i + 1u].p.w, t) - 4.0 * f * l * t * (1.0 - t), s.z);
}
/** Le véhicule de cette place, s'il est dans la portée : part de la portée (ou -1), numéro. */
fn place(i: u32, k: f32, brin: f32, navette: bool, r: Remontee) -> vec2f {
  let s0 = pylones[i].d.z; let s1 = pylones[i + 1u].d.z; let T = temps(); let L = r.a.z; let quai = r.c.y;
  var s: f32; var n = brin;
  if (navette) {
    // Aller, arrêt, retour : la part du trajet monte et redescend, avec des départs en douceur.
    let course = L - 2.0 * quai; let duree = course / r.a.x + 14.0; let u = fract(T / (2.0 * duree)) * 2.0;
    let x = smoothstep(0.0, 1.0, clamp((1.0 - abs(u - 1.0)) * duree / (duree - 7.0), 0.0, 1.0));
    s = quai + course * mix(x, 1.0 - x, brin);
  } else {
    let phase = select(r.a.x * T, r.a.y * 0.5 - r.a.x * T, brin > 0.5);
    n = ceil((s0 - phase) / r.a.y) + k; s = n * r.a.y + phase;
    if (s < quai || s > L - quai) { return vec2f(-1.0, 0.0); }
  }
  if (s < s0 || s >= s1) { return vec2f(-1.0, 0.0); }
  return vec2f((s - s0) / max(s1 - s0, 0.01), n);
}
`;
const MODELE = /* wgsl */ `
struct S { @builtin(position) clip: vec4f, @location(0) @interpolate(flat) c: vec3f, @location(1) @interpolate(flat) a: f32 };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> S {
  let I = poses[ii]; let i = I.x; let k = f32(I.y & 255u); let brin = f32((I.y >> 8u) & 1u); let sorte = (I.y >> 9u) & 3u; let plan = PLAN[I.y >> 12u];
  let P = pylones[i]; let r = remontees[u32(P.d.w)]; var s: S; s.clip = NEANT;
  var cab = vec4f(pied(i), 0.0); cab = vec4f(cab.xy, cab.z + P.p.w, cab.z);
  var d = P.d.xy; var n = 0.0; var loinMax = ${GARES}.0;
  if (sorte > 0u) {
    let q = place(i, k, brin, sorte == 2u, r); if (q.x < 0.0) { return s; }
    n = q.y; cab = cable(i, q.x, r.a.w); d = normalize(pylones[i + 1u].p.xy - P.p.xy); loinMax = ${PRES}.0;
  }
  let w = loin(cab.xyz); if (w > loinMax) { return s; }
  let e = grossir(w); let g = vec2f(d.y, -d.x);            // g : à droite, le brin qui monte
  if (sorte > 0u) { cab = vec4f(cab.xy + g * r.b.w * e * (1.0 - 2.0 * brin), cab.zw); if (brin > 0.5 && sorte == 1u) { d = -d; } }
  let oeil = -(cab.xyz + V.ancre.xyz); let gauche = vec2f(-d.y, d.x);
  let m = sommets[plan.x + ordre(vec3f(dot(oeil.xy, d), dot(oeil.xy, gauche), oeil.z)) * plan.y + vi];
  let mat = m.n >> 24u; var p = m.p;
  // Le voisin de siège n'a pas la même tenue.
  let h = hache(u32(n + 4096.0) * 31u + u32(P.d.w) * 977u + u32(brin) + select(0u, u32(clamp(round(p.y / 0.95), -1.0, 1.0) + 1.0) * 13u, r.c.w == 2.0 && mat >= 8u)); let haut = p.z >= 50.0;
  if (mat >= 8u && sorte == 1u && r.c.w < 6.5) {
    // Personne ne redescend, et tous les sièges ne sont pas pris.
    if (brin > 0.5 || (r.c.w == 2.0 && fract(h * 57.0) > 0.72)) { return s; }
  }
  if (mat == 7u && brin > 0.5 && !haut) { p = vec3f(0.0, p.y, 97.4); }
  // Un poteau grossit en épaisseur, pas en hauteur ; un véhicule grossit autour de son point d'accroche.
  let z = select(cab.w + p.z * e, cab.z + (p.z - 100.0) * e, p.z >= 50.0);
  let xy = cab.xy + (d * p.x + gauche * p.y) * e;
  let nl = normaleDe(m.n); let nm = vec3f(d * nl.x + gauche * nl.y, nl.z);
  s.clip = clipDe(vec3f(xy, z)); s.a = 1.0 - smoothstep(loinMax * 0.82, loinMax, w);
  let base = matiere(mat, r.b.xyz, h);
  s.c = select(eclairer(base, nm), base, mat == 2u && nuit() > 0.5);
  return s;
}
@fragment fn fs(s: S) -> @location(0) vec4f { let a = s.a * vu(s.clip.xy, 1.0 / s.clip.w); if (a < 0.01) { discard; } return vec4f(min(s.c, vec3f(1.0)) * a, a); }
`;
const PANS = 7;
const TRAIT = /* wgsl */ `
struct S { @builtin(position) clip: vec4f, @location(0) l: f32, @location(1) @interpolate(flat) f: vec4f, @location(2) s: f32, @location(3) lisere: f32, @location(4) r: f32, @location(5) fondu: f32 };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> S {
  let I = poses[ii]; let i = I.x; let brin = f32((I.y >> 8u) & 1u); let sorte = (I.y >> 9u) & 3u;
  let P = pylones[i]; let rang = P.d.w; let r = remontees[u32(rang)]; let choisie = V.choix.w == rang; let cote = f32(vi & 1u) * 2.0 - 1.0; let t = f32(vi >> 1u) / ${PANS}.0;
  var s: S; s.clip = NEANT; let au = pied(i); let ciel = vec3f(0.0, 0.0, 1.0);
  var p: vec3f; var q: vec3f; var largeur = 0.07; var filet = r.c.x; var fondu = 1.0;
  if (sorte == 1u) {
    // Un pylône vu de loin : un simple trait debout.
    let w = loin(au); if (w < ${(GARES * 0.8).toFixed(0)}.0 || w > 5200.0 || P.p.w < 4.0) { return s; }
    p = au + ciel * P.p.w * t * 1.15; q = p + ciel; filet = 1.3; fondu = smoothstep(${(GARES * 0.8).toFixed(0)}.0, ${GARES}.0, w) * (1.0 - smoothstep(3600.0, 5200.0, w));
  } else {
    let c = cable(i, t, r.a.w); let a = pylones[i + 1u].p.xy - P.p.xy; let l = length(a); let d = a / max(l, 0.01); let w = loin(c.xyz);
    // Les deux brins se rejoignent au loin : un seul trait.
    let un = smoothstep(1500.0, 2300.0, w); if (brin > 0.5 && un >= 1.0) { return s; }
    let e = r.b.w * grossir(w) * (1.0 - un) * (1.0 - 2.0 * brin);
    p = vec3f(c.xy + vec2f(d.y, -d.x) * e, c.z);
    let b = pied(i + 1u); q = p + vec3f(d * l, b.z + pylones[i + 1u].p.w - au.z - P.p.w - 4.0 * r.a.w * l * (1.0 - 2.0 * t)) * 0.02;
    largeur = max(largeur, r.c.z); filet = mix(select(0.9, r.c.x, r.c.z > 0.0), r.c.x, smoothstep(500.0, 1800.0, w));
    // Les petits téléskis et les tapis pâlissent dans la vue d'ensemble.
    fondu = mix(1.0, select(1.0, 0.62, r.c.w >= 5.0), smoothstep(4000.0, 9000.0, w)) * select(1.0, 1.0 - un, brin > 0.5);
    s.s = mix(P.d.z, pylones[i + 1u].d.z, t);
  }
  if (choisie && sorte != 1u) { filet += 1.9; fondu = 1.0; }
  let c = clipDe(p); let c2 = clipDe(q);
  // La direction à l'écran, sans diviser par w : juste même quand un bout passe derrière la caméra.
  let dir = normalize((c2.xy * c.w - c.xy * c2.w) * V.ecran.xy + vec2f(1e-9, 0.0));
  let r0 = 0.5 * max(filet * V.ecran.z, largeur / (V.divers.y * max(c.w, 0.5)));
  // Un liseré blanc détache le trait des pistes, de loin ou quand la remontée est choisie.
  let li = V.ecran.z * select(0.95 * smoothstep(900.0, 2600.0, c.w) * select(1.0, 0.0, sorte == 1u), 1.7, choisie);
  let R = r0 + li + 0.6;
  s.clip = vec4f(c.xy + vec2f(-dir.y, dir.x) * cote * R * 2.0 / V.ecran.xy * c.w, c.zw);
  s.l = cote * R; s.r = r0; s.lisere = li; s.fondu = fondu; s.f = vec4f(select(0.0, 1.0, choisie), r.c.z, r.c.w, f32(sorte));
  return s;
}
@fragment fn fs(s: S) -> @location(0) vec4f {
  let l = abs(s.l); let w = 1.0 / s.clip.w; let v = vu(s.clip.xy, w);
  let coeur = clamp(s.r - l + 0.5, 0.0, 1.0); let bord = clamp(s.r + s.lisere - l + 0.5, 0.0, 1.0) * smoothstep(0.0, 1.0, s.lisere);
  var c = mix(vec3f(0.17, 0.21, 0.31), vec3f(0.66, 0.74, 0.92), nuit()); var fond = mix(vec3f(1.0), vec3f(0.06, 0.09, 0.17), nuit());
  if (s.f.w > 0.5) { c = mix(c, vec3f(0.42, 0.48, 0.60), 0.6); }
  // Au sol, de près : deux rails et leurs traverses, ou un tapis qui avance.
  let m = 2.0 * s.r * V.divers.y * w;
  if (s.f.y > 2.0 && s.r > 3.0) { let x = l / s.r; let rail = smoothstep(0.42, 0.5, x) * (1.0 - smoothstep(0.62, 0.7, x)); c = mix(mix(vec3f(0.62, 0.66, 0.74), vec3f(0.42, 0.40, 0.42), step(fract(s.s / 1.6), 0.4)), vec3f(0.18, 0.21, 0.29), rail); }
  else if (s.f.y > 0.5 && s.r > 3.0) { let x = l / s.r; c = mix(c, vec3f(0.95, 0.72, 0.16), step(0.82, x) + 0.35 * step(fract((s.s - temps() * 0.8 + x * 0.5) / 2.0), 0.22) * step(x, 0.8)); }
  if (s.f.x > 0.5) { c = mix(VIOLET, vec3f(0.78, 0.62, 1.0), nuit() * 0.7); fond = vec3f(1.0); }
  let cache = select(0.0, 0.42 * step(fract(s.s / max(m * 5.0, 6.0)), 0.5), s.f.x > 0.5);
  let a = max(coeur, bord * 0.92) * s.fondu * mix(cache, 1.0, v); if (a < 0.01) { discard; }
  return vec4f(mix(fond, c, coeur) * a, a);
}
`;
const POINT = /* wgsl */ `
struct S { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) c: vec3f, @location(2) @interpolate(flat) f: vec3f };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> S {
  let I = poses[ii]; let i = I.x; let k = f32(I.y & 255u); let brin = f32((I.y >> 8u) & 1u); let sorte = (I.y >> 9u) & 3u;
  let P = pylones[i]; let r = remontees[u32(P.d.w)]; var s: S; s.clip = NEANT; var p = pied(i) + vec3f(0.0, 0.0, P.p.w); var rayonPx: f32; var a: f32; var c = r.b.xyz;
  let choisie = V.choix.w == P.d.w;
  if (sorte == 0u) {
    // Une gare de loin : un disque cerclé.
    let w = loin(p); a = smoothstep(${GARES * 0.8}.0, ${GARES}.0, w); if (a <= 0.0) { return s; }
    let petit = r.c.w >= 5.0; if (petit && w > 6500.0 && !choisie) { return s; }
    rayonPx = select(mix(3.6, 2.7, smoothstep(3000.0, 9000.0, w)), 1.9, petit) + select(0.0, 1.3, choisie); c = mix(vec3f(0.17, 0.21, 0.31), vec3f(0.80, 0.86, 1.0), nuit());
    if (choisie) { c = VIOLET; }
  } else {
    let w = loin(p); if (w < ${PRES * 0.7}.0 || w > ${POINTS}.0) { return s; }
    let q = place(i, k, brin, sorte == 2u, r); if (q.x < 0.0) { return s; }
    let h = cable(i, q.x, r.a.w); let d = normalize(pylones[i + 1u].p.xy - P.p.xy);
    p = vec3f(h.xy + vec2f(d.y, -d.x) * r.b.w * grossir(w) * (1.0 - smoothstep(1500.0, 2300.0, w)) * (1.0 - 2.0 * brin), h.z - select(0.0, 2.5, r.c.w < 4.0) * grossir(w));
    a = smoothstep(${PRES * 0.82}.0, ${PRES}.0, w) * (1.0 - smoothstep(3000.0, ${POINTS}.0, w));
    // Loin, les brins se confondent : seuls ceux qui montent restent, puis un sur deux, un sur quatre… jamais une guirlande.
    if (brin > 0.5) { a *= 1.0 - smoothstep(1500.0, 2300.0, w); }
    if (sorte == 1u) {
      let e = max(log2(22.0 * w * V.divers.y * V.ecran.z / r.a.y), 0.0); let m = exp2(floor(e)); let n = q.y / m;
      if (n != floor(n)) { return s; } if (floor(n * 0.5) != n * 0.5) { a *= 1.0 - fract(e); }
    }
    rayonPx = select(1.75, 1.15, r.c.w == 5.0 || r.c.w >= 6.0) * select(1.0, 1.7, sorte == 2u);
  }
  let q = clipDe(p); if (q.w < 1.0) { return s; }
  let R = rayonPx * V.ecran.z; let bord = 0.9 * V.ecran.z; let u = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0; let t = R + bord + 1.0;
  s.uv = u * t; s.clip = vec4f(q.xy + s.uv * 2.0 / V.ecran.xy * q.w, q.zw); s.c = c; s.f = vec3f(R, bord, a * vuAutour(pixelDe(q), q.w, 2.0)); return s;
}
@fragment fn fs(s: S) -> @location(0) vec4f {
  let l = length(s.uv); let a = clamp(s.f.x + s.f.y - l + 0.5, 0.0, 1.0) * s.f.z; if (a < 0.01) { discard; }
  return vec4f(mix(mix(vec3f(1.0), vec3f(0.05, 0.08, 0.16), nuit()), s.c, clamp(s.f.x - l + 0.5, 0.0, 1.0)) * a, a);
}
`;

interface Rang { p0: number; n: number; gares: number; pylones: number; /** premier véhicule par portée, puis la fin ; à l'endroit et à l'envers */ aller: Uint32Array; retour: Uint32Array; genre: Genre }

export class Remontees implements Passe {
  visible = true;
  private tampons: GPUBuffer[] = [];
  private groupe: GPUBindGroup | null = null;
  private lot: Lot | null = null;
  private rangs: Rang[] = [];
  private xy = new Float64Array(0);
  private traits: [number, number] = [0, 0]; private gares: [number, number] = [0, 0]; private vehicules: [number, number] = [0, 0];
  private bouge = false; private points = false;
  private sobre: () => boolean;

  private constructor(private m: Moteur, private sol: Sol, private g1: GPUBindGroupLayout, private sommets: GPUBuffer, private plan: [number, number][], private pl: { modele: GPURenderPipeline; trait: GPURenderPipeline; point: GPURenderPipeline }) { this.sobre = () => m.aspect.sobre; }

  static async creer(m: Moteur, sol: Sol): Promise<Remontees> {
    const d = m.device, { donnees, plan } = cuire(NOMS.map((n) => MODELES[n]));
    const sommets = d.createBuffer({ label: 'modèles', size: donnees.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); d.queue.writeBuffer(sommets, 0, donnees);
    const g1 = d.createBindGroupLayout({ label: 'remontées', entries: [0, 1, 2, 3, 4].map((binding) => ({ binding, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' as const } })) });
    const layout = d.createPipelineLayout({ bindGroupLayouts: [m.disposition, g1] }), commun = COMMUN(plan);
    const faire = (label: string, code: string, primitive: GPUPrimitiveState) => { const module = d.createShaderModule({ label, code: commun + code }); return d.createRenderPipelineAsync({ label, layout, vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format: m.format, blend: MELANGE }] }, primitive }); };
    const [modele, trait, point] = await Promise.all([faire('remontées : modèles', MODELE, { topology: 'triangle-list', cullMode: 'back' }), faire('remontées : traits', TRAIT, { topology: 'triangle-strip' }), faire('remontées : points', POINT, { topology: 'triangle-strip' })]);
    return new Remontees(m, sol, g1, sommets, plan, { modele, trait, point });
  }

  /** Pose les remontées d'une station (null : aucune). */
  station(s: Station | null) {
    for (const t of this.tampons) t.destroy(); this.tampons = []; this.groupe = null; this.sol.oublier(this.lot); this.lot = null; this.rangs = [];
    if (!s?.remontees.length) return;
    const d = this.m.device, pyl: number[] = [], xyz: number[] = [], rem: number[] = [], poses: number[] = [], n = () => poses.length / 2;
    const code = (place: number, brin: number, sorte: number, modele: Modele) => (place | (brin << 8) | (sorte << 9) | (NOMS.indexOf(modele) << 12)) >>> 0;
    for (const r of s.remontees) {
      const g = GENRES[r.type], P = pylones(r), p0 = xyz.length / 3; let v = r.duree > 0 ? Math.min(12, Math.max(1.2, r.longueur / (r.duree * 60))) : g.v;
      if (g.navette) v = Math.max(v, 5);
      P.forEach((q, i) => {
        const [x, y, z] = pointA(r, q.s), a = pointA(r, i ? P[i - 1].s : 0), b = pointA(r, i < P.length - 1 ? P[i + 1].s : r.longueur), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        pyl.push(x - s.x0, y - s.y0, z, q.h, (b[0] - a[0]) / l, (b[1] - a[1]) / l, q.s, r.i); xyz.push(x, y, z);
      });
      const pas = g.navette ? 0 : r.debit > 200 && r.places ? Math.min(140, Math.max(g.pas * 0.6, (v * r.places * 3600) / r.debit)) : g.pas;
      rem.push(v, pas, r.longueur, g.fleche, ...rgb(LIVREES[(r.i * 7 + r.type) % LIVREES.length]), g.ecart, g.trait, g.quai, g.sol ?? 0, r.type);
      this.rangs.push({ p0, n: P.length, gares: 0, pylones: 0, aller: new Uint32Array(P.length), retour: new Uint32Array(P.length), genre: g });
      // Le tri par gares, pylônes, véhicules, traits : chaque dessin prend une plage d'un seul tenant.
      for (let i = 0; i + 1 < P.length; i++) this.rangs[r.i].aller[i] = g.navette ? 1 : Math.ceil((P[i + 1].s - P[i].s) / pas) + 1;
    }
    const f = this.rangs;
    this.gares = [0, 0]; for (const r of f) { r.gares = n(); for (const i of [0, r.n - 1]) poses.push(r.p0 + i, code(0, 0, 0, r.genre.gare ?? 'poteau')); } this.gares = [0, n()];
    for (const r of f) { r.pylones = n(); for (let i = 1; i < r.n - 1; i++) poses.push(r.p0 + i, code(0, 0, 0, r.genre.pylone ?? 'poteau')); }
    const brins = (r: Rang) => (r.genre.sol && !r.genre.navette ? [0] : [0, 1]);
    const debut = n(), places = f.map((r) => r.aller.slice());
    f.forEach((r, k) => { for (let i = 0; i < r.n; i++) { r.aller[i] = n(); if (i < r.n - 1) for (let q = 0; q < places[k][i]; q++) for (const b of brins(r)) poses.push(r.p0 + i, code(q, b, r.genre.navette ? 2 : 1, r.genre.vehicule)); } });
    this.vehicules = [debut, n() - debut];
    f.forEach((r, k) => { for (let i = r.n - 1; i >= 0; i--) { r.retour[i] = n(); if (i > 0) for (let q = places[k][i - 1] - 1; q >= 0; q--) for (const b of brins(r)) poses.push(r.p0 + i - 1, code(q, b, r.genre.navette ? 2 : 1, r.genre.vehicule)); } });
    const t0 = n(); f.forEach((r) => { for (let i = 1; i < r.n - 1; i++) if (r.genre.pylone) poses.push(r.p0 + i, code(0, 0, 1, 'poteau')); for (let i = 0; i + 1 < r.n; i++) for (const b of r.genre.sol ? [0] : [1, 0]) poses.push(r.p0 + i, code(0, b, 0, 'poteau')); });
    this.traits = [t0, n() - t0];
    const tampon = (label: string, a: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>) => { const b = d.createBuffer({ label, size: a.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); d.queue.writeBuffer(b, 0, a); this.tampons.push(b); return b; };
    const ecarts = d.createBuffer({ label: 'écarts au sol', size: (xyz.length / 3) * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const lies = [tampon('pylônes', new Float32Array(pyl)), ecarts, tampon('remontées', new Float32Array(rem)), tampon('poses', new Uint32Array(poses)), this.sommets]; this.tampons.push(ecarts);
    this.groupe = d.createBindGroup({ layout: this.g1, entries: lies.map((buffer, binding) => ({ binding, resource: { buffer } })) });
    this.xy = new Float64Array(xyz);
    this.lot = this.sol.suivre(this.xy, (e) => { d.queue.writeBuffer(ecarts, 0, e as Float32Array<ArrayBuffer>); this.m.redessiner(); });
  }
  /** Des véhicules à portée de vue : ils avancent. */
  get anime() { return this.bouge && !this.sobre(); }

  dessiner(c: Cadre, p: GPURenderPassEncoder) {
    if (!this.groupe) return;
    const o = c.oeil, xy = this.xy, f = this.m.map.camera.basis().fwd; this.bouge = false; this.points = false;
    p.setBindGroup(1, this.groupe);
    p.setPipeline(this.pl.trait); p.draw(2 * PANS + 2, this.traits[1], 0, this.traits[0]);
    // Qui est assez près ? Pylône par pylône : quelques centaines de distances, rien à allouer.
    let proche = 0; const cam = this.m.map.camera, { right: d } = cam.basis(), large = Math.tan(cam.fovY / 2) * cam.aspect * 1.15;
    for (const r of this.rangs) {
      let a = -1, b = -1, va = -1, vb = -1, da = 0, db = 0;
      for (let i = 0; i < r.n; i++) {
        const k = 3 * (r.p0 + i), x = xy[k] - o[0], y = xy[k + 1] - o[1], z = xy[k + 2] - o[2], w = x * f[0] + y * f[1] + z * f[2]; if (w < -120 || w > POINTS || Math.abs(x * d[0] + y * d[1]) > large * Math.max(w, 0) + 130) continue;
        this.points = this.bouge = true; if (w > GARES) continue;
        if (a < 0) a = i; b = i; if (w > PRES + r.genre.portee) continue;
        if (va < 0) { va = i; da = w; } vb = i; db = w;
      }
      if (a < 0) continue;
      if (!proche++) p.setPipeline(this.pl.modele);
      const g = r.genre, n = (q: Modele) => this.plan[NOMS.indexOf(q)][1];
      if (g.gare) { if (a === 0) p.draw(n(g.gare), 1, 0, r.gares); if (b === r.n - 1) p.draw(n(g.gare), 1, 0, r.gares + 1); }
      const p1 = Math.max(1, a), p2 = Math.min(r.n - 2, b); if (g.pylone && p2 >= p1) p.draw(n(g.pylone), p2 - p1 + 1, 0, r.pylones + p1 - 1);
      if (va < 0) continue;
      // Les véhicules, les plus lointains d'abord.
      const i1 = Math.max(0, va - 1), i2 = Math.min(r.n - 1, vb + 1);
      if (db < da) p.draw(n(g.vehicule), r.aller[i2] - r.aller[i1], 0, r.aller[i1]); else p.draw(n(g.vehicule), r.retour[i1] - r.retour[i2], 0, r.retour[i2]);
    }
    p.setPipeline(this.pl.point);
    if (this.points) p.draw(4, this.vehicules[1], 0, this.vehicules[0]);
    p.draw(4, this.gares[1], 0, 0);
  }
  detruire() { this.station(null); this.sommets.destroy(); }
}
