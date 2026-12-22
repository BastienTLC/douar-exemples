// Aile volante à décollage vertical : quatre rotors de sustentation sur deux poutres, une hélice propulsive.
// Dimensions, masses et endurance publiées pour le DeltaQuad Evo ; le dessin est le nôtre.

import type { Drone, V2, V3 } from '../types';
import { Forge } from './forge';

const rad = (d: number) => (d * Math.PI) / 180;

// ---------------------------------------------------------------- la voilure : une seule surface, du saumon au ventre

/** Une coupe de l'aile à `x` du plan de symétrie : bords d'attaque et de fuite, altitude de la corde, épaisseurs. */
interface Coupe { le: number; te: number; z: number; haut: number; bas: number; plein: number }

// x, bord d'attaque, bord de fuite, altitude, épaisseur dessus, dessous, « plein » (1 = fuselage, 0 = profil d'aile).
// L'aile reste hors des disques des rotors (centres à y = ±0,36, rayon 0,19).
const PLAN: number[][] = [
  [0, 0.345, -0.3, 0, 0.06, 0.09, 1],
  [0.06, 0.34, -0.299, 0, 0.06, 0.09, 1],
  [0.115, 0.318, -0.288, 0.002, 0.057, 0.084, 0.92],
  [0.16, 0.278, -0.252, 0.012, 0.05, 0.062, 0.6],
  [0.205, 0.238, -0.205, 0.023, 0.038, 0.038, 0.25],
  [0.27, 0.207, -0.17, 0.032, 0.029, 0.021, 0.05],
  [0.41, 0.157, -0.164, 0.037, 0.025, 0.015, 0],
  [0.5, 0.118, -0.18, 0.04, 0.023, 0.0135, 0],
  [0.66, 0.053, -0.218, 0.0445, 0.0205, 0.0115, 0],
  [0.97, -0.0715, -0.297, 0.0503, 0.0166, 0.0086, 0],
  [1.0, -0.085, -0.305, 0.049, 0.0161, 0.0083, 0],
  [1.04, -0.103, -0.316, 0.0438, 0.0154, 0.0079, 0],
  [1.3, -0.229, -0.379, 0.006, 0.0102, 0.0052, 0],
  [1.33, -0.25, -0.387, 0.0005, 0.0085, 0.0042, 0],
  [1.345, -0.29, -0.392, -0.0025, 0.0035, 0.002, 0],
];
const X_JOINT = 0.66, X_GOUV = 1.0, X_SAUMON = 1.3, CHARNIERE = 0.73;

/** Interpolation cubique monotone : pas de bosse entre deux coupes. */
function pchip(k: number, x: number): number {
  const n = PLAN.length, X = (i: number) => PLAN[i][0], Y = (i: number) => PLAN[i][k];
  let i = 0;
  while (i < n - 2 && x > X(i + 1)) i++;
  const d = (j: number) => (Y(j + 1) - Y(j)) / (X(j + 1) - X(j));
  const pente = (j: number) => {
    if (j === 0) return 0;               // tangente nulle au plan de symétrie
    if (j === n - 1) return d(n - 2);
    const a = d(j - 1), b = d(j);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const h = X(i + 1) - X(i), t = Math.max(0, Math.min(1, (x - X(i)) / h)), t2 = t * t, t3 = t2 * t;
  return Y(i) * (2 * t3 - 3 * t2 + 1) + h * pente(i) * (t3 - 2 * t2 + t) + Y(i + 1) * (3 * t2 - 2 * t3) + h * pente(i + 1) * (t3 - t2);
}
const coupe = (x: number): Coupe => {
  const a = Math.abs(x);
  return { le: pchip(1, a), te: pchip(2, a), z: pchip(3, a), haut: pchip(4, a), bas: pchip(5, a), plein: pchip(6, a) };
};

/** Épaisseur relative le long de la corde (0 à 1) : NACA à quatre chiffres. */
const naca = (s: number) => 10 * (0.2969 * Math.sqrt(s) - 0.126 * s - 0.3516 * s * s + 0.2843 * s ** 3 - 0.1036 * s ** 4);
/** La même pour le fuselage : nez rond, flancs pleins, arrière qui se resserre vers le moteur. */
const coque = (s: number) => (s < 0.3 ? (1 - (1 - s / 0.3) ** 2.3) ** (1 / 2.3) : 1) * (s > 0.5 ? 1 - ((s - 0.5) / 0.5) ** 2.1 : 1);
/** Le bord de fuite n'est jamais tranchant ; à la queue du fuselage il a l'épaisseur du bâti moteur. */
const bord = (c: Coupe, s: number) => (0.0008 + 0.023 * c.plein ** 3) * s ** 4;
const dessus = (c: Coupe, s: number) => c.z + c.haut * (naca(s) * (1 - 0.55 * c.plein) + coque(s) * 0.55 * c.plein) + bord(c, s);
const dessous = (c: Coupe, s: number) => c.z - c.bas * (naca(s) * (1 - c.plein) + coque(s) * c.plein) - bord(c, s);

/** Altitude de la peau à (x, y). */
function peau(x: number, y: number, haut: boolean) {
  const c = coupe(x), s = Math.max(0, Math.min(1, (c.le - y) / (c.le - c.te)));
  return haut ? dessus(c, s) : dessous(c, s);
}

/** L'anneau de la peau à `x`, entre les fractions de corde s0 et s1, gonflé de `plus` (m). */
function anneau(x: number, s0: number, s1: number, n: number, plus = 0): V3[] {
  const c = coupe(x), r: V3[] = [], corde = c.le - c.te;
  const S = (i: number) => (s0 === 0 ? s0 + (s1 - s0) * (1 - Math.cos((Math.PI * i) / n)) / 2 : s0 + ((s1 - s0) * i) / n);
  const p = (s: number, h: boolean): V3 => [x, c.le - s * corde + (s === 0 ? plus : 0), h ? dessus(c, s) + (s === 0 ? 0 : plus) : dessous(c, s) - plus];
  for (let i = 0; i <= n; i++) r.push(p(S(i), true));
  r.push(p(s1, true), p(s1, false));                         // arêtes vives : la tranche arrière
  for (let i = n; i > (s0 === 0 ? 0 : -1); i--) r.push(p(S(i), false));
  if (s0 > 0) r.push(p(s0, false), p(s0, true));
  return r;
}
const entre = (a: number, b: number, n: number) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);

/**
 * Une pièce posée sur la peau (trappe, capot, vitre) : contour superelliptique, bord franc de `ep`, bombé de
 * `bombe`. Elle suit la courbe de l'aile dessous.
 */
function plaque(f: Forge, haut: boolean, c: V2, a: number, b: number, mat: number, o: { carre?: number; ep?: number; bombe?: number; n?: number; tete?: number } = {}) {
  const e = o.carre ?? 0.25, ep = o.ep ?? 0.0012, n = o.n ?? 40, s = haut ? 1 : -1, p = (v: number) => Math.sign(v) * Math.abs(v) ** e;
  const R = (k: number, h: number) => Array.from({ length: n }, (_, j): V3 => {
    const w = (haut ? 1 : -1) * (j / n) * 2 * Math.PI, v = p(Math.sin(w)) * k;
    const x = c[0] + a * p(Math.cos(w)) * k * (1 - (o.tete ?? 0) * Math.max(0, v) ** 2), y = c[1] + b * v;
    return [x, y, peau(x, y, haut) + s * h];
  });
  const B = (k: number) => ep + (o.bombe ?? 0) * (1 - k ** 2.6);
  const rangs = o.bombe ? [0.94, 0.86, 0.74, 0.58, 0.4, 0.2, 0.0005] : b > 0.08 ? [0.75, 0.5, 0.25, 0.0005] : [0.5, 0.0005];
  f.loft([R(1, -0.004), R(1, ep * 0.6), R(1, ep * 0.6), R(0.985, B(0.985)), ...rangs.map((k) => R(k, B(k)))], mat, { bouts: false });
}

/** Un fuseau le long de y : centres, demi-largeur, demi-hauteur ; section superelliptique. */
function fuseau(f: Forge, st: { p: V3; a: number; b: number }[], mat: number, carre = 0.6, n = 24) {
  const p = (v: number) => Math.sign(v) * Math.abs(v) ** carre;
  f.loft(st.map((s) => Array.from({ length: n }, (_, j): V3 => {
    const w = (j / n) * 2 * Math.PI;
    return [s.p[0] - s.a * p(Math.cos(w)), s.p[1], s.p[2] + s.b * p(Math.sin(w))];
  })), mat);
}

/**
 * Pièce tournée de `a` vers `b` (même profil que Forge.revolution), aux bouts fermés d'un seul polygone : trois
 * fois moins de triangles que la forge sur les petites pièces, et ces deux drones en ont des dizaines.
 */
export function tour(f: Forge, a: V3, b: V3, profil: V2[], mat: number, cotes = 24, bouts = true) {
  const d = b.map((q, i) => q - a[i]), l = Math.hypot(...d), u = d.map((q) => q / l), r: V3 = Math.abs(u[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
  const vect = (p: number[], q: number[]) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const x0 = vect(r, u), n = Math.hypot(...x0), x = x0.map((q) => q / n), y = vect(u, x);
  const anneau = ([t, ray]: V2) => Array.from({ length: cotes }, (_, j): V3 => {
    const w = (j / cotes) * 2 * Math.PI, k = ray * Math.cos(w), m = ray * Math.sin(w);
    return [0, 1, 2].map((i) => a[i] + d[i] * t + x[i] * k + y[i] * m) as V3;
  });
  let lot: V3[][] = [];
  profil.forEach((p, i) => {
    const q = profil[i - 1];
    if (q && q[0] === p[0] && q[1] === p[1]) { if (lot.length > 1) f.loft(lot, mat, { bouts: false }); lot = []; }   // arête vive
    lot.push(anneau(p));
  });
  if (lot.length > 1) f.loft(lot, mat, { bouts: false });
  if (!bouts) return;
  if (profil[0][1] > 0.0012) f.plat(anneau(profil[0]).reverse(), mat);
  if (profil[profil.length - 1][1] > 0.0012) f.plat(anneau(profil[profil.length - 1]), mat);
}
/** Cylindre ; chanfreiné au-dessus d'un centimètre de rayon, où l'arête se voit. */
export function rond(f: Forge, a: V3, b: V3, r: number, mat: number, cotes = 20) {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), c = Math.min(r * 0.12, l / 3), t = c / l;
  tour(f, a, b, r < 0.01 ? [[0, r], [1, r]] : [[0, r - c], [t, r], [t, r], [1 - t, r], [1 - t, r], [1, r - c]], mat, cotes);
}

export const vtol: Drone = {
  fiche: {
    id: 'vtol', nom: 'DeltaQuad Evo', usage: 'Longues distances et relevés de grandes surfaces, sans piste', famille: 'vtol',
    reference: { nom: 'DeltaQuad Evo', constructeur: 'DeltaQuad', source: 'https://www.deltaquad.com/resources/technical-specifications' },
    estimes: ['vitesseMax', 'vitesseMin', 'descenteMax', 'accelMax', 'inclinaisonMax', 'rayonVirage', 'puissanceStationnaire', 'trainee', 'finesse', 'gnss', 'lidar'],
    envergure: 2.69, hauteur: 0.33,
    // Deux batteries (6,8 kg avec une, 2,1 kg la seconde) et l'appareil photo (0,8 kg) : calculateur du constructeur.
    masse: 9.7, masseMax: 10,
    chargeUtile: 1,              // avec deux batteries ; 3 kg avec une seule
    batterie: 896,               // 2 × 448 Wh (calculateur du constructeur)
    autonomie: 272,
    vitesseCroisiere: 16.54,
    vitesseMax: 25, vitesseMin: 12.5,   // d'après le DeltaQuad Pro : 25 à 28 et 12 à 13 m/s
    monteeMax: 3.5,              // montée retenue par le calculateur du constructeur
    descenteMax: 3, accelMax: 2.5, inclinaisonMax: 35,
    ventMax: 12.5,               // au décollage et à l'atterrissage ; 14 m/s en croisière
    rayonVirage: 48,             // 16,5 m/s, 30° d'inclinaison
    puissanceStationnaire: 1500, // quatre hélices de 38 cm, rendement global 0,59
    trainee: 0.09,
    finesse: 13.6,               // cale les 198 W à 17 m/s que donne le calculateur pour cette masse
    camera: { nom: 'Sony A7R IV, 35 mm', focale: 35, capteurL: 35.7, capteurH: 23.8, pixelsL: 9504, pixelsH: 6336 },
    // Pas de LiDAR d'évitement de série : on en ajoute un, avec les chiffres publiés du Livox Mid-360, monté tête en bas.
    lidar: { nom: 'Livox Mid-360 (ajouté)', portee: 70, canaux: 4, champH: 360, champV: [-52, 7], pointsParSeconde: 200000 },
    gnss: { horizontale: 0.03, verticale: 0.05, rtk: true },
    classe: null, bruit: null,
  },

  construire() {
    const f = new Forge();
    const blanc = f.materiau({ couleur: '#e4e7e8', metal: 0, rugosite: 0.46 }), capot = f.materiau({ couleur: '#eceeef', metal: 0, rugosite: 0.3 });
    const gris = f.materiau({ couleur: '#8f979d', metal: 0, rugosite: 0.55 }), sombre = f.materiau({ couleur: '#2b3035', metal: 0, rugosite: 0.6 });
    const noir = f.materiau({ couleur: '#121417', metal: 0, rugosite: 0.5 }), joint = f.materiau({ couleur: '#050607', metal: 0, rugosite: 0.95 });
    const carbone = f.materiau({ couleur: '#1c1f23', metal: 0.2, rugosite: 0.38, carbone: true }), alu = f.materiau({ couleur: '#a9b1b8', metal: 1, rugosite: 0.28 });
    const cuivre = f.materiau({ couleur: '#b4693a', metal: 1, rugosite: 0.42 }), verre = f.materiau({ couleur: '#0a1826', metal: 0.7, rugosite: 0.07 });
    const caout = f.materiau({ couleur: '#17191b', metal: 0, rugosite: 0.92 }), orange = f.materiau({ couleur: '#e8642a', metal: 0, rugosite: 0.45 });
    const pale = f.materiau({ couleur: '#17191c', metal: 0, rugosite: 0.32 });
    const rouge = f.materiau({ couleur: '#ff2a1a', metal: 0, rugosite: 0.2, emission: 1.6 }), vert = f.materiau({ couleur: '#1fe05a', metal: 0, rugosite: 0.2, emission: 1.6 });
    const blancFeu = f.materiau({ couleur: '#ffffff', metal: 0, rugosite: 0.2, emission: 1.4 });

    /** Tête de vis tournée vers le haut (1) ou vers le bas (-1). */
    const vis = ([x, y, z]: V3, sens: 1 | -1, r = 0.0022) => {
      const rond = (k: number, h: number) => Array.from({ length: 8 }, (_, j): V3 => { const w = (sens * j * Math.PI) / 4; return [x + Math.cos(w) * r * k, y + Math.sin(w) * r * k, z + sens * h]; });
      f.loft([rond(1, -0.001), rond(0.85, 0.0012)], alu);
    };

    // ---------------------------------------------------- corps et aile centrale, d'une pièce
    const X = [...entre(0, 0.06, 4), ...entre(0.06, 0.18, 14).slice(1), ...entre(0.18, 0.28, 7).slice(1), ...entre(0.28, X_JOINT - 0.001, 9).slice(1)];
    f.loft([...X.slice(1).reverse().map((x) => -x), ...X].map((x) => anneau(x, 0, 1, 22)), blanc);

    f.symetrie((cote) => {
      // -------------------------------------------------- panneau extérieur : il se démonte pour le transport
      f.loft(entre(X_JOINT + 0.001, X_GOUV, 9).map((x) => anneau(x, 0, 1, 20)), blanc);
      f.loft([X_JOINT - 0.0016, X_JOINT + 0.0016].map((x) => anneau(x, 0, 1, 20, -0.0012)), joint);
      f.loft(entre(X_GOUV, X_SAUMON, 10).map((x) => anneau(x, 0, CHARNIERE - 0.012, 20)), blanc);
      // Gouverne : fente devant, jeu aux deux bouts, trois charnières, un guignol et sa tringle.
      f.loft(entre(X_GOUV + 0.003, X_SAUMON - 0.003, 8).map((x) => anneau(x, CHARNIERE, 1, 9)), sombre);
      for (const t of [0.12, 0.5, 0.88]) {
        const x = X_GOUV + (X_SAUMON - X_GOUV) * t, c = coupe(x), y = c.le - (CHARNIERE - 0.006) * (c.le - c.te), z = (dessus(c, CHARNIERE) + dessous(c, CHARNIERE)) / 2;
        rond(f, [x - 0.007, y, z], [x + 0.007, y, z], 0.0032, alu, 10);
        f.boite([x, y, z], [0.006, 0.014, 0.0022], noir);
      }
      const xs = 1.11, cs = coupe(xs), ys = cs.le - 0.5 * (cs.le - cs.te), yg = cs.le - 0.78 * (cs.le - cs.te);
      plaque(f, false, [xs, ys], 0.024, 0.017, sombre, { carre: 0.35, ep: 0.0015, bombe: 0.004, n: 24 });
      f.boite([xs, ys - 0.012, peau(xs, ys - 0.012, false) - 0.008], [0.003, 0.007, 0.014], noir);
      f.boite([xs, yg, peau(xs, yg, false) - 0.007], [0.002, 0.009, 0.014], noir);
      f.tube([[xs + 0.002, ys - 0.012, peau(xs, ys, false) - 0.012], [xs + 0.002, yg, peau(xs, yg, false) - 0.011]], 0.0009, alu, 6);
      // Saumon rapporté, et une bande orange : on doit voir l'aile de loin.
      f.loft([1.3, 1.31, 1.32, 1.33, 1.338, 1.345].map((x) => anneau(x, 0, 1, 16)), sombre);
      f.loft([1.262, 1.284].map((x) => anneau(x, 0, CHARNIERE - 0.0135, 16, 0.0004)), orange);
      const c = coupe(1.325), feu: V3 = [1.329, c.le - 0.012, c.z + 0.002];
      f.galet(feu, [0.018, 0.034, 0.012], cote > 0 ? vert : rouge, 0.8, 14);
      f.feu([feu[0] + 0.012, feu[1] + 0.012, feu[2]], cote > 0 ? '#35e06a' : '#ff3b30');

      // -------------------------------------------------- poutre : tube de carbone, nacelles en bout, deux mâts vers l'aile
      const xb = 0.41, zb = -0.034, R = 0.36;
      f.tube([[xb, -0.27, zb], [xb, 0.27, zb]], 0.0165, carbone, 20);
      for (const s of [1, -1]) {
        const bout = (t: number, a: number, b: number, dz = 0) => ({ p: [xb, s * t, zb + dz] as V3, a, b });
        const st = [bout(0.225, 0.0185, 0.0185), bout(0.232, 0.0205, 0.0205), bout(0.29, 0.0225, 0.023), bout(0.335, 0.0255, 0.0255), bout(0.37, 0.0255, 0.0255), bout(0.388, 0.022, 0.022), bout(0.398, 0.014, 0.0145), bout(0.402, 0.004, 0.004)];
        fuseau(f, s > 0 ? st : [...st].reverse(), sombre, 0.78);
        tour(f, [xb, s * 0.224, zb], [xb, s * 0.232, zb], [[0, 0.0165], [0, 0.019], [0, 0.019], [1, 0.0212]], alu, 24);
        // Le moteur de sustentation, et l'air qui le refroidit.
        moteur([xb, s * R, zb + 0.0225], 0.0205, 0.03);
        const z = zb + 0.0225 + 0.036;
        f.helice({ centre: [xb, s * R, z], rayon: 0.19, corde: 0.031, pas: 21, sens: s > 0 ? -1 : 1, tours: 5200, mat: pale, phase: s > 0 ? 28 : 118 });
        tour(f, [xb, s * R, z - 0.006], [xb, s * R, z + 0.021], [[0, 0.0125], [0.15, 0.0135], [0.36, 0.0135], [0.36, 0.0135], [0.62, 0.0105], [0.86, 0.0052], [1, 0.0006]], alu, 20);
        for (const k of [0, 1, 2]) f.boite([xb + 0.0235, s * (0.285 + k * 0.011), zb + 0.004], [0.004, 0.005, 0.014], joint, 0);
        // Jambe repliable : axe, lame ajourée, semelle.
        const ys2 = s * 0.325, pied = -0.23, ecart = s > 0 ? 0.012 : 0.006;
        rond(f, [xb - 0.027, ys2, zb - 0.012], [xb + 0.027, ys2, zb - 0.012], 0.0085, alu, 14);
        f.boite([xb, ys2, zb - 0.026], [0.03, 0.03, 0.022], sombre, 0.004);
        const jambe = (t: number, a: number, b: number) => ({ p: [xb + ecart * t, ys2 + s * 0.012 * t, zb - 0.03 + (pied + 0.004 - zb + 0.03) * t] as V3, a, b });
        const lame = [jambe(0, 0.0125, 0.0065), jambe(0.12, 0.0155, 0.0062), jambe(0.5, 0.0142, 0.0052), jambe(0.92, 0.0128, 0.0045), jambe(1, 0.0128, 0.0045)];
        f.loft(lame.map((q) => Array.from({ length: 20 }, (_, j): V3 => {
          const w = -(j / 20) * 2 * Math.PI, p = (v: number) => Math.sign(v) * Math.abs(v) ** 0.45;
          return [q.p[0] + q.a * p(Math.cos(w)), q.p[1] + q.b * p(Math.sin(w)), q.p[2]];
        })), sombre);
        for (let k = 0; k < 6; k++) {
          const q = jambe(0.2 + k * 0.125, 0, 0);
          for (const d of [1, -1]) f.boite([q.p[0], q.p[1] + d * 0.0052, q.p[2]], [0.017, 0.0022, 0.012], joint, 0);
        }
        const q = jambe(1, 0, 0);
        f.boite([q.p[0], q.p[1], pied + 0.005], [0.031, 0.014, 0.01], caout, 0.003);
      }
      // Mâts profilés entre la poutre et l'aile, avec leur semelle.
      for (const [y, corde] of [[0.1, 0.075], [-0.06, 0.07]] as V2[]) {
        const yb = y + corde / 2, h = peau(xb, y, false);
        f.voilure([{ bord: [xb, yb + 0.006, zb + 0.008], corde: corde + 0.012, epaisseur: 0.24 }, { bord: [xb, yb, (zb + h) / 2], corde, epaisseur: 0.2 }, { bord: [xb, yb + 0.004, h + 0.008], corde: corde + 0.01, epaisseur: 0.24 }], gris, [1, 0, 0], 10);
        plaque(f, false, [xb, y], 0.024, corde / 2 + 0.014, gris, { carre: 0.4, ep: 0.002, n: 28 });
        for (const u of [-1, 1]) vis([xb + u * 0.018, y + corde / 2 + 0.002, peau(xb + u * 0.018, y + corde / 2 + 0.002, false) - 0.0018], -1);
        f.boite([xb, y, zb], [0.0385, corde * 0.55, 0.037], sombre, 0.008);
      }
      // Trappe d'accès au longeron, sous l'emplanture.
      plaque(f, false, [0.29, 0.02], 0.05, 0.034, sombre, { ep: 0.0012, n: 32 });
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) vis([0.29 + a * 0.041, 0.02 + b * 0.026, peau(0.29 + a * 0.041, 0.02 + b * 0.026, false) - 0.001], -1, 0.0018);
      // Verrou du panneau extérieur.
      plaque(f, true, [0.645, -0.02], 0.008, 0.016, sombre, { carre: 0.5, ep: 0.001, n: 20 });

      // -------------------------------------------------- prises d'air du capot
      f.dans({ a: [0.062, 0.232, peau(0.062, 0.232, true) + 0.0105], tourne: [-26, 0, -12] }, () => {
        f.galet([0, 0, 0], [0.03, 0.03, 0.012], capot, [0.7, 0.8], 20);
        f.galet([0, 0.0115, -0.0012], [0.021, 0.0095, 0.0048], joint, 0.7, 16);
      });
      // Grilles de sortie d'air, à l'arrière.
      for (let k = 0; k < 5; k++) {
        const y = -0.205 - k * 0.0105, x = 0.052;
        f.dans({ a: [x, y, peau(x, y, true) + 0.0002], tourne: [18, 0, 0] }, () => f.boite([0, 0, 0], [0.04 - k * 0.003, 0.0042, 0.0022], joint, 0));
      }
    });

    // ---------------------------------------------------- capot supérieur, son joint, ses verrous
    plaque(f, true, [0, 0.055], 0.1175, 0.2195, joint, { carre: 0.62, ep: 0.0006, bombe: 0.03, n: 64, tete: 0.18 });
    plaque(f, true, [0, 0.055], 0.115, 0.217, capot, { carre: 0.62, ep: 0.0028, bombe: 0.034, n: 64, tete: 0.18 });
    const surCapot = (x: number, y: number) => peau(x, y, true) + 0.0028 + 0.034 * (1 - Math.max(Math.abs(x) / 0.115, Math.abs(y - 0.055) / 0.217) ** 2.6);
    f.boite([0, -0.158, peau(0, -0.158, true) + 0.006], [0.034, 0.014, 0.006], sombre, 0.002);
    // Antenne GNSS et feu à éclats.
    tour(f, [0, -0.03, surCapot(0, -0.03) - 0.004], [0, -0.03, surCapot(0, -0.03) + 0.011], [[0, 0.028], [0.45, 0.0275], [0.75, 0.024], [0.92, 0.014], [1, 0.001]], gris, 32);
    tour(f, [0, -0.095, surCapot(0, -0.095) - 0.006], [0, -0.095, surCapot(0, -0.095) + 0.002], [[0, 0.014], [0.6, 0.014], [0.6, 0.014], [1, 0.0115]], sombre, 20);
    tour(f, [0, -0.095, surCapot(0, -0.095)], [0, -0.095, surCapot(0, -0.095) + 0.009], [[0, 0.0095], [0.5, 0.0088], [0.85, 0.005], [1, 0.0005]], blancFeu, 16);
    f.feu([0, -0.095, surCapot(0, -0.095) + 0.012], '#ffffff', true);

    // ---------------------------------------------------- nez : caméra de pilotage et tube de Pitot
    const zn = 0.002;
    tour(f, [0, 0.32, zn], [0, 0.358, zn], [[0, 0.02], [0.55, 0.0165], [0.75, 0.0145], [0.75, 0.0145], [1, 0.0125]], alu, 24);
    tour(f, [0, 0.35, zn], [0, 0.36, zn], [[0, 0.0105], [0.6, 0.0105], [1, 0.002]], verre, 20);
    const xp = -0.115, yp = 0.3, zp = peau(xp, yp, true) - 0.003;
    f.voilure([{ bord: [xp, yp + 0.006, zp - 0.006], corde: 0.03, epaisseur: 0.24 }, { bord: [xp, yp - 0.001, zp + 0.027], corde: 0.018, epaisseur: 0.24 }], noir, [1, 0, 0], 8);
    f.tube([[xp, yp - 0.019, zp + 0.027], [xp, yp - 0.012, zp + 0.027], [xp, yp + 0.05, zp + 0.027]], [0.0012, 0.0034, 0.0032], alu, 12);
    tour(f, [xp, yp + 0.048, zp + 0.027], [xp, yp + 0.07, zp + 0.027], [[0, 0.0021], [0.9, 0.0021], [1, 0.0014]], alu, 12);

    // ---------------------------------------------------- ventre : soute photo, seconde soute, LiDAR
    plaque(f, false, [0, 0.0], 0.095, 0.098, joint, { ep: 0.0008, n: 44 });
    plaque(f, false, [0, 0.0], 0.0925, 0.0955, sombre, { ep: 0.0022, n: 44 });
    plaque(f, false, [0, -0.152], 0.066, 0.044, joint, { ep: 0.0008, n: 36 });
    plaque(f, false, [0, -0.152], 0.064, 0.042, sombre, { ep: 0.0022, n: 36 });
    for (const [x, y] of [[-0.08, -0.08], [0.08, -0.08], [0.08, 0.08], [-0.08, 0.08], [-0.08, 0], [0.08, 0], [-0.053, -0.18], [0.053, -0.18], [0.053, -0.123], [-0.053, -0.123]]) vis([x, y, peau(x, y, false) - 0.002], -1, 0.0026);
    const zv = peau(0, 0, false) - 0.002;
    f.boite([0, 0.004, zv - 0.004], [0.1, 0.086, 0.012], noir, 0.004);
    tour(f, [0, 0.004, zv - 0.006], [0, 0.004, zv - 0.024], [[0, 0.039], [0.55, 0.037], [0.55, 0.037], [1, 0.034], [1, 0.034], [1, 0.029], [1, 0.029], [0.45, 0.026]], alu, 32);
    tour(f, [0, 0.004, zv - 0.008], [0, 0.004, zv - 0.02], [[0, 0.028], [0.7, 0.0275], [0.9, 0.018], [1, 0.001]], verre, 32);
    // LiDAR d'évitement, tête en bas : il voit devant, dessous et sur les côtés.
    const yl = 0.2, zl = peau(0, yl, false);
    f.boite([0, yl, zl - 0.006], [0.065, 0.065, 0.024], sombre, 0.006);
    for (let k = -3; k <= 3; k++) f.boite([k * 0.008, yl + 0.0325, zl - 0.0075], [0.0035, 0.002, 0.013], joint, 0);
    tour(f, [0, yl, zl - 0.017], [0, yl, zl - 0.055], [[0, 0.0305], [0.12, 0.0305], [0.12, 0.0305], [0.2, 0.0265], [0.5, 0.026], [0.74, 0.022], [0.9, 0.0135], [1, 0.001]], verre, 36);
    // Antennes de liaison : deux lames sous l'arrière.
    f.symetrie(() => f.voilure([{ bord: [0.088, -0.16, peau(0.088, -0.16, false) + 0.004], corde: 0.026, epaisseur: 0.16 }, { bord: [0.096, -0.178, peau(0.088, -0.16, false) - 0.05], corde: 0.013, epaisseur: 0.16 }], noir, [1, 0, 0], 8));

    // ---------------------------------------------------- propulsion : bâti, moteur, cône, hélice bipale
    const zm = coupe(0).z;
    fuseau(f, [{ p: [0, -0.336, zm], a: 0.0195, b: 0.0195 }, { p: [0, -0.325, zm], a: 0.022, b: 0.0215 }, { p: [0, -0.3, zm], a: 0.032, b: 0.0232 }, { p: [0, -0.27, zm], a: 0.046, b: 0.024 }], sombre, 0.8);
    f.dans({ a: [0, -0.334, zm], tourne: [90, 0, 0] }, () => moteur([0, 0, 0], 0.0225, 0.036));
    f.helice({ centre: [0, -0.386, zm], axe: [0, 1, 0], rayon: 0.178, corde: 0.029, pas: 34, sens: 1, tours: 4300, mat: pale, role: 'croisiere', phase: 24 });
    tour(f, [0, -0.376, zm], [0, -0.412, zm], [[0, 0.0145], [0.12, 0.0165], [0.5, 0.0155], [0.8, 0.0095], [1, 0.0006]], alu, 24);

    f.camera([0, 0.004, zv - 0.024]);
    f.lidar([0, yl, zl - 0.04]);
    return f.finir();

    /** Moteur à cage tournante debout sur `p` : flasque, bobinage visible, cloche à ouïes. */
    function moteur(p: V3, r: number, h: number) {
      const [x, y, z] = p, a: V3 = [x, y, z - 0.002], b: V3 = [x, y, z + h], H = h + 0.002, t = (v: number) => v / H;
      tour(f, a, b, [[0, r * 1.06], [t(0.004), r * 1.06], [t(0.004), r * 1.06], [t(0.0055), r * 0.92]], alu, 24);
      tour(f, a, b, [[t(0.004), r * 0.86], [t(0.0115), r * 0.86]], cuivre, 22);
      tour(f, a, b, [[t(0.0098), r * 0.88], [t(0.0098), r], [t(0.0098), r], [t(h * 0.74), r], [t(h * 0.74), r], [t(h * 0.8), r * 0.97], [t(h * 0.96), r * 0.62], [t(h * 0.96), r * 0.62], [1, r * 0.55]], noir, 24);
      tour(f, a, b, [[t(h * 0.5), r], [t(h * 0.5), r * 1.02], [t(h * 0.5), r * 1.02], [t(h * 0.62), r * 1.02], [t(h * 0.62), r * 1.02], [t(h * 0.62), r]], alu, 24);
      for (let k = 0; k < 8; k++) f.dans({ a: [x, y, z - 0.002 + h * 0.885], tourne: [0, 0, k * 45] }, () => f.dans({ a: [r * 0.8, 0, 0], tourne: [0, 24.6, 0] }, () => f.boite([0, 0, 0], [r * 0.3, r * 0.26, 0.0016], joint, 0)));
      for (let k = 0; k < 12; k++) { const w = rad(k * 30); f.boite([x + Math.cos(w) * r * 0.86, y + Math.sin(w) * r * 0.86, z + 0.0055], [0.0022, 0.0022, 0.007], cuivre, 0); }
    }
  },
};
