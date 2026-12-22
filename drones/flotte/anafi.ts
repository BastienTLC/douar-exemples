// Le quadricoptère compact de terrain : dessin maison, aux proportions du Parrot ANAFI USA relevées sur la
// vue de dessus du livre blanc du constructeur (0,467 mm par pixel, calé sur les 104 mm du drone plié).
// Modelé en millimètres, origine au centre des quatre rotors, 48 mm au-dessus du sol.

import type { Drone, FicheDrone, V2, V3 } from '../types';
import { Forge } from './forge';

// ------------------------------------------------ outils de coque, partagés avec m350.ts

/** Un sommet de contour et le rayon de son congé. */
export type Coin = [number, number, number];

/** Contour aux angles arrondis, en sens trigonométrique, `pas` segments par angle. */
export function arrondi(coins: Coin[], pas = 3): V2[] {
  let aire = 0;
  coins.forEach(([x, y], i) => { const [u, v] = coins[(i + 1) % coins.length]; aire += x * v - u * y; });
  const c = aire < 0 ? [...coins].reverse() : coins, n = c.length, sortie: V2[] = [];
  c.forEach(([x, y, r0], i) => {
    const [ax, ay] = c[(i + n - 1) % n], [bx, by] = c[(i + 1) % n], la = Math.hypot(ax - x, ay - y), lb = Math.hypot(bx - x, by - y);
    const u: V2 = [(ax - x) / la, (ay - y) / la], v: V2 = [(bx - x) / lb, (by - y) / lb];
    const demi = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))) / 2;
    const t = Math.min(Math.max(r0, 0.05) / Math.tan(demi), la * 0.48, lb * 0.48), w = Math.sin(demi);
    // Bézier rationnelle : l'arc de cercle exact entre les deux points de tangence.
    for (let k = 0; k <= pas; k++) {
      const s = k / pas, p = (1 - s) ** 2, q = 2 * s * (1 - s) * w, z = s * s, d = p + q + z;
      sortie.push([(p * (x + u[0] * t) + q * x + z * (x + v[0] * t)) / d, (p * (y + u[1] * t) + q * y + z * (y + v[1] * t)) / d]);
    }
  });
  return sortie;
}

/** Coque le long de y : une coupe (x, z) par tranche, toutes du même nombre de coins. Une tranche répétée fait une arête vive. */
export function coque(f: Forge, tranches: { y: number; c: Coin[] }[], mat: number, pas = 3) {
  const monte = tranches[tranches.length - 1].y > tranches[0].y;
  f.loft(tranches.map(({ y, c }) => { const a = arrondi(c, pas); if (monte) a.reverse(); return a.map(([x, z]): V3 => [x, y, z]); }), mat);
}

/** Contour (sens trigonométrique) rentré de `r` : ses côtés glissent vers l'intérieur, ses congés se resserrent. */
function rentre(c: Coin[], r: number): Coin[] {
  const n = c.length;
  return c.map(([x, y, q], i): Coin => {
    const [ax, ay] = c[(i + n - 1) % n], [bx, by] = c[(i + 1) % n], la = Math.hypot(x - ax, y - ay), lb = Math.hypot(bx - x, by - y);
    const u: V2 = [-(y - ay) / la, (x - ax) / la], v: V2 = [-(by - y) / lb, (bx - x) / lb], k = r / (1 + u[0] * v[0] + u[1] * v[1]);
    return [x + (u[0] + v[0]) * k, y + (u[1] + v[1]) * k, Math.max(0.2, q - r)];
  });
}

/** Dalle de contour (x, y) : `profil` = [z, retrait vers l'intérieur], de bas en haut. */
export function dalle(f: Forge, coins: Coin[], profil: V2[], mat: number, pas = 3) {
  let aire = 0;
  coins.forEach(([x, y], i) => { const [u, v] = coins[(i + 1) % coins.length]; aire += x * v - u * y; });
  const c = aire < 0 ? [...coins].reverse() : coins;
  f.loft(profil.map(([z, r]) => arrondi(rentre(c, r), pas).map(([x, y]): V3 => [x, y, z])), mat);
}

/** Rectangle arrondi centré. */
export const rect = (cx: number, cy: number, l: number, h: number, r: number): Coin[] => [[cx - l / 2, cy - h / 2, r], [cx + l / 2, cy - h / 2, r], [cx + l / 2, cy + h / 2, r], [cx - l / 2, cy + h / 2, r]];

/** Secteur d'anneau, angles en degrés. */
export function secteur(ri: number, re: number, a0: number, a1: number, pas = 8): V2[] {
  const p = (r: number, k: number): V2 => { const w = ((a0 + ((a1 - a0) * k) / pas) * Math.PI) / 180; return [r * Math.cos(w), r * Math.sin(w)]; };
  return [...Array.from({ length: pas + 1 }, (_, k) => p(re, k)), ...Array.from({ length: pas + 1 }, (_, k) => p(ri, pas - k))];
}

/** Révolution OUVERTE de `a` vers `b`, profil [0..1, rayon] : la forge ferme toujours les siennes, ce qui boucherait un puits. */
export function tour(f: Forge, a: V3, b: V3, profil: V2[], mat: number, cotes = 24) {
  const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d), u: V3 = [d[0] / l, d[1] / l, d[2] / l];
  const e: V3 = Math.abs(u[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
  let x: V3 = [e[1] * u[2] - e[2] * u[1], e[2] * u[0] - e[0] * u[2], e[0] * u[1] - e[1] * u[0]];
  const lx = Math.hypot(...x); x = [x[0] / lx, x[1] / lx, x[2] / lx];
  const y: V3 = [u[1] * x[2] - u[2] * x[1], u[2] * x[0] - u[0] * x[2], u[0] * x[1] - u[1] * x[0]];
  const anneau = ([t, r]: V2) => Array.from({ length: cotes }, (_, j): V3 => {
    const w = (j / cotes) * 2 * Math.PI, c = Math.max(r, 0.01) * Math.cos(w), s = Math.max(r, 0.01) * Math.sin(w);
    return [a[0] + d[0] * t + x[0] * c + y[0] * s, a[1] + d[1] * t + x[1] * c + y[1] * s, a[2] + d[2] * t + x[2] * c + y[2] * s];
  });
  // Un point répété fait une arête vive : la nappe est coupée là, sans facette vide.
  let lot: V2[] = [];
  const vider = () => { if (lot.length > 1) f.loft(lot.map(anneau), mat, { bouts: false }); lot = []; };
  for (const p of profil) { const q = lot[lot.length - 1]; if (q && q[0] === p[0] && q[1] === p[1]) vider(); lot.push(p); }
  vider();
}

/** Câble souple passant par des points (Catmull-Rom). */
export function cable(f: Forge, pts: V3[], rayon: number, mat: number, pas = 3, cotes = 6) {
  const P = (i: number) => pts[Math.max(0, Math.min(pts.length - 1, i))], c: V3[] = [];
  for (let i = 0; i + 1 < pts.length; i++) for (let k = 0; k < pas; k++) {
    const t = k / pas, [a, b, d, e] = [P(i - 1), P(i), P(i + 1), P(i + 2)];
    c.push([0, 1, 2].map((q) => 0.5 * (2 * b[q] + (d[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * d[q] - e[q]) * t * t + (3 * b[q] - a[q] - 3 * d[q] + e[q]) * t ** 3)) as V3);
  }
  f.tube([...c, pts[pts.length - 1]], rayon, mat, cotes);
}

/** Tête de vis le long de +z et son empreinte. */
export function vis(f: Forge, p: V3, r: number, tete: number, creux: number, h = r * 0.5) {
  const b: V3 = [p[0], p[1], p[2] + h];
  tour(f, p, b, [[0, r], [1, r * 0.88], [1, r * 0.88], [1, 0]], tete, r < 3 ? 7 : 10);
  tour(f, p, b, [[1.03, r * 0.46], [1.03, 0]], creux, 6);
}

/** Objectif braqué vers +y, face avant du fût en `p` : fût, puits en gradins, lentille bombée. */
export function objectif(f: Forge, p: V3, r: number, fond: number, m: { fut: number; puits: number; verre: number; bague?: number }, n = r > 10 ? 26 : 18) {
  const [x, y, z] = p, a: V3 = [x, y - fond, z], b: V3 = [x, y, z];
  tour(f, a, b, [[0, r * 0.98], [0.86, r], [1, r * 0.92], [1, r * 0.92], [1, r * 0.82], [1, r * 0.82], [0.88, r * 0.78]], m.fut, n);
  tour(f, a, b, [[0.88, r * 0.78], [0.88, r * 0.69], [0.88, r * 0.69], [0.72, r * 0.6]], m.puits, n);
  if (m.bague !== undefined) tour(f, a, b, [[0.882, r * 0.775], [0.9, r * 0.745], [0.882, r * 0.715]], m.bague, n);
  tour(f, a, b, [[0.72, r * 0.64], [0.84, r * 0.48], [0.91, r * 0.24], [0.93, 0]], m.verre, n);
}

// ------------------------------------------------ la fiche

const fiche: FicheDrone = {
  id: 'anafi', nom: 'Parrot ANAFI USA', usage: 'Repérage et inspection rapide : dans le sac, en vol en une minute.', famille: 'multirotor',
  reference: { nom: 'ANAFI USA', constructeur: 'Parrot', source: 'https://www.parrot.com/en/drones/anafi-usa/technical-specifications' },
  // La batterie en Wh est 3 400 mAh x 11,55 V ; la focale vient du champ (75,5°) et du capteur 1/2,4". La puissance
  // et la traînée sont calées ensemble sur 32 min de vol et 17,4 km de portée à 40,6 km/h (livre blanc v1.6).
  estimes: ['envergure', 'vitesseCroisiere', 'accelMax', 'inclinaisonMax', 'puissanceStationnaire', 'trainee', 'gnss.verticale', 'camera.focale', 'camera.capteurL', 'camera.capteurH', 'camera.pixelsL', 'camera.pixelsH'],
  envergure: 0.483, hauteur: 0.082, masse: 0.5, masseMax: 0.644, chargeUtile: 0.144,
  batterie: 39.3, autonomie: 32, vitesseCroisiere: 8, vitesseMax: 14.7, vitesseMin: 0, monteeMax: 4, descenteMax: 3,
  accelMax: 6, inclinaisonMax: 35, ventMax: 14.7, rayonVirage: 0, puissanceStationnaire: 76, trainee: 0.02,
  camera: { nom: 'Grand angle 21 Mpx (photo redressée 16 Mpx)', focale: 3.33, capteurL: 5.16, capteurH: 3.87, pixelsL: 4608, pixelsH: 3456 },
  lidar: null,
  gnss: { horizontale: 1.2, verticale: 2, rtk: false },
  classe: null, bruit: { db: 84, distance: 1 },
};

// ------------------------------------------------ la forme

function construire() {
  const f = new Forge();
  const gris = f.materiau({ couleur: '#3d4043', metal: 0, rugosite: 0.56 }), batt = f.materiau({ couleur: '#303335', metal: 0, rugosite: 0.48 });
  const noir = f.materiau({ couleur: '#17191b', metal: 0, rugosite: 0.62 }), joint = f.materiau({ couleur: '#08090a', metal: 0, rugosite: 0.95 });
  const gomme = f.materiau({ couleur: '#101112', metal: 0, rugosite: 0.92 }), alu = f.materiau({ couleur: '#b4babf', metal: 1, rugosite: 0.32 });
  const acier = f.materiau({ couleur: '#6d7276', metal: 1, rugosite: 0.38 }), laiton = f.materiau({ couleur: '#d6a02c', metal: 1, rugosite: 0.28 });
  const pale = f.materiau({ couleur: '#1d1f21', metal: 0, rugosite: 0.4 }), cloche = f.materiau({ couleur: '#1b1d1f', metal: 0.7, rugosite: 0.34 });
  const verre = f.materiau({ couleur: '#0c2018', metal: 0.75, rugosite: 0.07 }), germanium = f.materiau({ couleur: '#c06a18', metal: 0.9, rugosite: 0.14 });
  const cuivre = f.materiau({ couleur: '#a5562a', metal: 1, rugosite: 0.4 }), voyant = f.materiau({ couleur: '#5dff6a', metal: 0, rugosite: 0.4, emission: 2.2 });
  const rouge = f.materiau({ couleur: '#ff2a1e', metal: 0, rugosite: 0.3, emission: 1.8 }), vert = f.materiau({ couleur: '#1fe05c', metal: 0, rugosite: 0.3, emission: 1.4 });
  const blanc = f.materiau({ couleur: '#dfe8ee', metal: 0, rugosite: 0.2, emission: 0.5 }), nappe = f.materiau({ couleur: '#8a5a1c', metal: 0.2, rugosite: 0.45 });
  const optique = { fut: noir, puits: joint, verre };

  f.dans({ echelle: 0.001 }, () => {
    // ---------- fuselage bas : le berceau de la batterie
    const bas = (h: number, z0: number, z1: number): Coin[] => [[-h + 6, z0, 4], [h - 6, z0, 4], [h, z0 + 8, 5], [h, z1, 1], [-h, z1, 1], [-h, z0 + 8, 5]];
    coque(f, [{ y: -99, c: bas(28, -18, -5) }, { y: -97.5, c: bas(31, -21, -4) }, { y: -94, c: bas(32.5, -22, -4) }, { y: 0, c: bas(33.5, -22, -4) }, { y: 30, c: bas(35, -22, -4) }], gris);
    // Âme noire : elle se devine dans les joints et porte les charnières.
    f.boite([0, -30, -3.6], [62, 130, 3], joint, 0);
    f.boite([0, 48, 3], [74, 52, 42], joint, 1);

    // ---------- batterie : le dos du drone
    const dos = (h: number, haut: number, z0 = -2.6): Coin[] => [[-h, z0, 2], [h, z0, 2], [h, haut - 12, 7], [h - 8, haut, 6], [-h + 8, haut, 6], [-h, haut - 12, 7]];
    coque(f, [{ y: -100, c: dos(28.5, 26, 1) }, { y: -99.3, c: dos(31, 28.6, -1) }, { y: -97, c: dos(32.6, 30.4) }, { y: -90, c: dos(33.2, 31) }, { y: -20, c: dos(33.8, 31.6) }, { y: 23.4, c: dos(33.8, 31.6) }, { y: 24, c: dos(33.2, 31) }], batt, 4);
    for (let i = 0; i < 4; i++) {   // jauge
      f.cylindre([0, -82.5 + i * 5.8, 31], [0, -82.5 + i * 5.8, 31.75], 1.7, joint, 12);
      f.cylindre([0, -82.5 + i * 5.8, 31.2], [0, -82.5 + i * 5.8, 31.95], 1.15, voyant, 10);
    }
    const bouton = (g: number): Coin[] => [[-16 - g, 3 - g, 1], [16 + g, 3 - g, 1], [14 + g, 22 + g, 2.5], [-14 - g, 22 + g, 2.5]];
    dalle(f, bouton(0.6), [[31, 0], [31.72, 0]], joint);
    dalle(f, bouton(0), [[31, 0], [31.9, 0], [32.15, 0.4]], batt);
    f.symetrie(() => {
      // Loquets, stries de préhension et rainures des flancs.
      f.boite([22, -97.2, 29.2], [11, 6, 4.4], noir, 0.8); f.boite([22, -100, 24], [9, 1.6, 9], noir, 0.5);
      for (let i = 0; i < 7; i++) f.boite([33.45, -78 + i * 4.2, 9], [1.3, 1.7, 13], noir, 0.35);
      f.boite([33.75, -14, 6], [0.5, 60, 0.7], joint, 0); f.boite([34.3, -30, -13], [0.5, 100, 0.6], joint, 0);
      f.boite([33.4, -56, -15.5], [1.6, 24, 1.4], joint, 0); f.boite([33.4, -56, -12], [1.6, 24, 1.4], joint, 0);
    });
    // Prise de charge et son volet, à l'arrière.
    f.boite([0, -99.7, 8], [17, 1.6, 9.5], noir, 0.5);
    f.dans({ a: [0, -100.2, 8], tourne: [90, 0, 0] }, () => { dalle(f, rect(0, 0, 10.4, 4.4, 2.1), [[0, 0], [0.7, 0], [0.9, 0.2]], acier, 4); dalle(f, rect(0, 0, 8.8, 3, 1.4), [[0.5, 0], [1, 0]], joint, 4); });

    // ---------- nez : capot haut, carter bas, et la fente où pivotent les bras
    const capot = (h: number, z0: number): Coin[] => [[-h, z0, 1.2], [h, z0, 1.2], [h, 18.5, 3], [h - 5.5, 25, 5], [Math.min(33.8, h - 9), 32, 5], [-Math.min(33.8, h - 9), 32, 5], [-h + 5.5, 25, 5], [-h, 18.5, 3]];
    coque(f, [{ y: 25, c: capot(43, 10.6) }, { y: 25.6, c: capot(43.8, 10) }, { y: 32, c: capot(50.4, 10) }, { y: 36, c: capot(52, 10) }, { y: 68, c: capot(52.3, 10) }, { y: 73.4, c: capot(52.3, 10) }, { y: 74.4, c: capot(51.6, 11) }], gris, 4);
    const carter = (h: number, z0: number): Coin[] => [[-h + 9, z0, 4], [h - 9, z0, 4], [h, z0 + 9, 4], [h, -10, 1], [-h, -10, 1], [-h, z0 + 9, 4]];
    coque(f, [{ y: 27, c: carter(41, -21) }, { y: 28, c: carter(42, -22) }, { y: 36, c: carter(50, -22) }, { y: 60, c: carter(50.5, -22) }, { y: 70, c: carter(49, -20) }, { y: 73, c: carter(47.6, -19.4) }], gris, 3);
    // Voûte de la caméra : fond noir, amortisseurs, nappe.
    f.dans({ a: [0, 73.6, 3], tourne: [-90, 0, 0] }, () => dalle(f, rect(0, 0, 66, 35, 5), [[0, 0], [1.4, 0], [1.7, 0.3]], noir));
    f.boite([0, 78, 27.4], [64, 10, 4.2], gris, 1.4);
    for (const x of [-22, 22]) for (const z of [-7, 12]) { f.revolution([x, 74.8, z], [x, 81, z], [[0, 2.6], [0.25, 3.5], [0.5, 2.4], [0.75, 3.5], [1, 2.6]], gomme, 12); f.cylindre([x, 80.6, z], [x, 82, z], 2, acier, 10); }
    f.cylindre([0, 60, 31.6], [0, 60, 32.4], 4.4, joint, 20); f.revolution([0, 60, 31.8], [0, 60, 34.2], [[0, 3.8], [0.3, 3.7], [0.75, 2.5], [1, 0.1]], blanc, 20);

    f.symetrie((cote) => {
      // Corne : protège la nacelle et porte les antennes.
      const corne = (xi: number, xe: number, z0: number, z1: number): Coin[] => [[xi, z0, 2], [xe, z0, 2], [xe, z1 - 7, 2.5], [xe - 5, z1, 2.5], [xi, z1 + 2, 2.5]];
      coque(f, [{ y: 66, c: corne(25, 52.3, -6, 25) }, { y: 74.4, c: corne(29, 52.3, -8, 24.6) }, { y: 80, c: corne(34.4, 52.3, -9, 24) }, { y: 88, c: corne(37.6, 52.2, -9.5, 22.6) }, { y: 98, c: corne(38.6, 52, -9.5, 20.4) }, { y: 124, c: corne(39.6, 51.4, -9.5, 13.5) }, { y: 129.6, c: corne(40.4, 50.6, -8.8, 11.4) }, { y: 131, c: corne(42, 49, -7, 9) }], gris, 4);
      f.boite([52, 104, 3], [0.7, 38, 0.7], joint, 0); f.boite([45.5, 118, -10.4], [6, 13, 2.4], gomme, 0.8);
      f.dans({ a: [45.6, 104, -9.4], tourne: [180, 0, 0] }, () => vis(f, [0, 0, 0], 1.7, acier, joint, 0.7));
      // Charnière : fourreau, axe, rondelle, vis.
      f.cylindre([44.5, 47.6, -19], [44.5, 47.6, 27.4], 7.6, gris, 28, 0.1);
      f.cylindre([44.5, 47.6, -9.4], [44.5, 47.6, 9.4], 9.4, noir, 28, 0.06);
      f.revolution([44.5, 47.6, 27.2], [44.5, 47.6, 28.1], [[0, 5], [0.4, 5], [1, 4.4]], noir, 24); vis(f, [44.5, 47.6, 27.9], 3, acier, joint, 1);
      f.dans({ a: [44.5, 47.6, -19], tourne: [180, 0, 0] }, () => vis(f, [0, 0, 0], 3.4, acier, joint, 1.2));
      f.boite([20, 52, 31.9], [0.6, 40, 0.5], joint, 0);
      // Dessous : évents, vis, patin.
      for (let i = 0; i < 6; i++) f.dans({ a: [13, 2 + i * 5, -22], tourne: [0, 0, 18] }, () => f.boite([0, 0, 0], [17, 2.1, 0.9], joint, 0));
      for (const p of [[22, -90], [22, -34], [36, 66]] as V2[]) f.dans({ a: [p[0], p[1], p[1] > 60 ? -20.2 : -21.8], tourne: [180, 0, 0] }, () => vis(f, [0, 0, 0], 2.1, acier, joint, 0.9));
      bras(1, cote); bras(-1, cote);
    });

    // ---------- dessous : caméra verticale, sonar et leur collerette
    f.dans({ a: [0, -66, -21.8], tourne: [180, 0, 0] }, () => {
      dalle(f, rect(0, 0, 46, 21, 9), [[0, 0], [1.6, 0], [2.6, 1]], noir, 5);
      tour(f, [0, 0, 2], [0, 0, 6], [[0, 7.6], [0.8, 7], [1, 6.4], [1, 6.4], [1, 5.2]], noir, 24); tour(f, [0, 0, 2], [0, 0, 6], [[1, 5.2], [0.3, 4], [0.3, 4], [0.3, 0]], joint, 24);
      tour(f, [0, 0, 3.2], [0, 0, 5.2], [[0, 3.8], [0.6, 2.4], [1, 0]], verre, 20);
      for (const x of [-15, 15]) { tour(f, [x, 0, 2.4], [x, 0, 4], [[0, 6], [0.7, 6], [1, 5.4], [1, 5.4], [1, 4.6]], acier, 22); tour(f, [x, 0, 2.4], [x, 0, 4], [[1, 4.6], [0.5, 4.4], [0.5, 4.4], [0.5, 0]], joint, 22); for (const d of [-2.4, 0, 2.4]) f.boite([x, d, 3.3], [8, 0.6, 0.5], acier, 0.1); }
    });
    dalle(f, rect(0, -20, 40, 22, 3), [[-22.5, 0.4], [-22.2, 0], [-21, 0]], noir); dalle(f, rect(0, -20, 38.6, 20.6, 2.4), [[-22.9, 0.4], [-22.6, 0], [-21, 0]], gris);

    nacelle();
  });

  /** Un bras et son bloc moteur ; `sens` = 1 devant, -1 derrière. Le miroir est fait par l'appelant. */
  function bras(sens: 1 | -1, cote: 1 | -1) {
    const mx = sens > 0 ? 150 : 135.5, my = sens > 0 ? 93.2 : -93.2, hx = 44.5, hy = 47.6, l = Math.hypot(mx - hx, my - hy), a = (Math.atan2(hx - mx, my - hy) * 180) / Math.PI;
    const z = sens > 0 ? 0 : 0.2, haut = sens > 0 ? 1.5 : -4.5;   // Hélices avant et arrière à deux hauteurs.
    f.dans({ a: [hx, hy, z], tourne: [0, 0, a] }, () => {
      const s = (h: number, z0: number, z1: number): Coin[] => [[-h, z0 + 3, 2.6], [-h + 3, z0, 2.6], [h - 3, z0, 2.6], [h, z0 + 3, 2.6], [h, z1 - 4, 3.4], [h - 4, z1, 3.4], [-h + 4, z1, 3.4], [-h, z1 - 4, 3.4]];
      coque(f, [{ y: 3, c: s(8.4, -9, 9) }, { y: 14, c: s(8.6, -9, 9) }, { y: 21, c: s(8.4, -9, 8.8) }, { y: 30, c: s(7.4, -8, 7.8) }, { y: l * 0.55, c: s(7, -7.4, 7) }, { y: l - 28, c: s(7.4, -8, 7) }, { y: l - 13, c: s(10, -10, 7.4) }, { y: l - 4, c: s(12, -10, 7.4) }], gris, 3);
      // Verrou, plan de joint du bras, passe-câble.
      f.boite([0, 20, 9], [7, 8, 1.6], noir, 0.5);
      for (const c of [-1, 1]) f.boite([c * 7.3, l * 0.5, -1.5], [0.8, l - 62, 0.6], joint, 0);
      dalle(f, rect(0, l * 0.52, 5.6, l - 78, 2), [[6.4, 0], [7.4, 0], [7.8, 0.4]], noir);
      vis(f, [0, l - 24, 6.7], 1.8, acier, joint, 0.8);
      f.dans({ a: [0, l - 24, -8], tourne: [180, 0, 0] }, () => vis(f, [0, 0, 0], 1.8, acier, joint, 0.8));

      f.dans({ a: [0, l, -z] }, () => {
        // Embase et carter du moteur.
        tour(f, [0, 0, -12], [0, 0, 15 + haut], [[0, 0], [0, 11], [0, 11], [0.18, 13], [0.5, 15.2], [0.9, 15.4], [0.9, 15.4], [1, 14.6], [1, 14.6], [1, 8]], gris, 32);
        // Stator visible par la fente, cloche, bague, ouïes.
        tour(f, [0, 0, 14 + haut], [0, 0, 17 + haut], [[0, 13.6], [1, 13.6]], cuivre, 28);
        tour(f, [0, 0, 15.8 + haut], [0, 0, 25.4 + haut], [[0, 13], [0, 14.8], [0, 14.8], [0.06, 15.2], [0.78, 15.2], [0.78, 15.2], [0.9, 14.6], [1, 13]], cloche, 36);
        tour(f, [0, 0, 17.4 + haut], [0, 0, 18.4 + haut], [[0, 15.15], [0.2, 15.42], [0.8, 15.42], [1, 15.15]], alu, 36);
        tour(f, [0, 0, 25.2 + haut], [0, 0, 25.7 + haut], [[0, 13.2], [0.5, 13], [1, 12.6], [1, 12.6], [1, 3]], alu, 32);
        for (let i = 0; i < 3; i++) f.dans({ tourne: [0, 0, i * 120] }, () => { f.loft([[25.6, 0], [25.95, 0]].map(([zz]) => secteur(4.6, 11.4, 12, 108).map(([x, y]): V3 => [x, y, zz + haut])), joint); });
        for (let i = 0; i < 12; i++) f.dans({ tourne: [0, 0, i * 30] }, () => f.boite([15.2, 0, 21 + haut], [0.7, 3, 3.6], joint, 0));
        // Moyeu : douille, chapeau, bague laiton.
        tour(f, [0, 0, 25 + haut], [0, 0, 33.4 + haut], [[0, 4.4], [0.35, 4.4], [0.35, 4.4], [0.4, 9.4], [0.4, 9.4], [0.86, 9.4], [0.97, 8.4], [0.97, 8.4], [1, 5]], noir, 28);
        tour(f, [0, 0, 33 + haut], [0, 0, 34 + haut], [[0, 5.6], [0.6, 5.6], [1, 4.8], [1, 4.8], [1, 2]], laiton, 24); vis(f, [0, 0, 33.8 + haut], 3.2, acier, joint, 0.8);
        f.helice({ centre: [0, 0, 30.6 + haut], rayon: 91.5, corde: 27, pas: 20, sens: sens > 0 ? -1 : 1, tours: 5200, mat: pale, phase: sens > 0 ? 34 : -28 });

        // Jambe : un cadre ajouré, l'antenne au milieu, un patin souple.
        const j = (x: number, dx: number, y: number, dy: number): Coin[] => rect(x, y, dx, dy, 1.6);
        f.symetrie(() => f.dans({ tourne: [-90, 0, 0] }, () => coque(f, [{ y: -2, c: j(11.4, 7, 0, 17) }, { y: 10, c: j(11.4, 5.4, -0.4, 16) }, { y: 32, c: j(9.6, 4.6, -1.4, 13) }, { y: 41, c: j(8.6, 5, -1.8, 11.4) }], gris, 2)));
        f.dans({ tourne: [-90, 0, 0] }, () => { coque(f, [{ y: 37, c: rect(0, -1.7, 21, 11.6, 2.4) }, { y: 38, c: rect(0, -1.7, 21.6, 12, 2.6) }, { y: 45.4, c: rect(0, -1.8, 18.6, 10, 3) }], gris, 3); coque(f, [{ y: 45, c: rect(0, -1.8, 16.6, 8.4, 3) }, { y: 47, c: rect(0, -1.8, 16.6, 8.4, 3) }, { y: 48, c: rect(0, -1.8, 14.4, 6.4, 2.6) }], gomme, 3); });
        f.boite([0, 1, -26], [5.4, 1.4, 26], noir, 0.4); f.boite([0, 1.9, -24], [2.6, 0.7, 20], laiton, 0);
        // Feu de position, côté extérieur.
        const feu = cote > 0 ? vert : rouge;
        f.dans({ a: [0, 14.2, -2], tourne: [-90, 0, 0] }, () => { dalle(f, rect(0, 0, 10.4, 7.4, 2.4), [[-3, 0], [1.4, 0], [1.9, 0.5]], noir, 3); dalle(f, rect(0, 0, 7.6, 4.8, 1.8), [[0, 0], [2, 0], [2.7, 0.9]], feu, 3); });
        if (sens > 0) f.feu([0, 19, -2], cote > 0 ? '#35e06a' : '#ff3b30');
      });
    });
  }

  /** Trois caméras sur trois axes. L'axe de tangage est à (y 116, z 3). */
  function nacelle() {
    f.revolution([0, 80, 6], [0, 91, 6], [[0, 15], [0, 15], [0.1, 16], [0.7, 16], [0.7, 16], [0.8, 14], [1, 13]], noir, 32);   // moteur de lacet et roulis
    f.revolution([0, 84.4, 6], [0, 86, 6], [[0, 16.1], [0.5, 16.3], [1, 16.1]], alu, 32);
    vis(f, [0, 86, 22], 1.6, acier, joint, 0.7);
    // Bras coudé vers le moteur de tangage, à droite.
    const l = (cx: number, cy: number, dx: number, dy: number, z0 = -5, z1 = 14): V3[] => arrondi(rect((z0 + z1) / 2, 0, z1 - z0, 1, 0.4), 2).map(([z, k]): V3 => [cx + k * dx, cy + k * dy, z]);
    f.loft([l(4, 91, 0, 6), l(20, 91.5, 0.6, 6), l(27, 94, 3.6, 5), l(31, 100, 5.6, 1.4), l(31.5, 112, 5.6, 0)], gris);
    f.boite([33.5, 106, 4.5], [0.8, 14, 8], joint, 0);
    f.revolution([22.6, 116, 3], [36.4, 116, 3], [[0, 12.4], [0, 12.4], [0.04, 13], [0.42, 13], [0.42, 13], [0.45, 12.2], [0.55, 12.2], [0.55, 12.2], [0.58, 13], [0.9, 13], [1, 11.6]], alu, 48);
    f.revolution([36, 116, 3], [37, 116, 3], [[0, 8.6], [1, 8]], noir, 24); f.dans({ a: [36.9, 116, 3], tourne: [0, 90, 0] }, () => { for (let i = 0; i < 3; i++) vis(f, [5 * Math.cos(i * 2.1), 5 * Math.sin(i * 2.1), 0], 1.2, acier, joint, 0.5); });
    cable(f, [[8, 92, 18], [18, 96, 22], [27, 103, 20], [28, 110, 15]], 1.1, nappe, 5, 8); cable(f, [[4, 92, 19], [16, 98, 24.4], [28.6, 104, 21], [30, 111, 15]], 0.9, joint, 5, 8);

    // Bloc optique : contour à pans, comme taillé autour des trois fûts.
    const tete = (g: number): Coin[] => [[21 - g, 24 - g, 4], [4, 29.4 - g, 5], [-22, 23 - g, 6], [-30.4 + g, 14, 6], [-29.4 + g, -7, 6], [-12, -24 + g, 5], [16, -27 + g, 4], [21.4 - g, -20, 4]];
    f.dans({ a: [0, 0, 1] }, () => {
      coque(f, [{ y: 100, c: tete(6) }, { y: 103, c: tete(1.4) }, { y: 106, c: tete(0) }, { y: 112, c: tete(0) }], noir, 4);
      coque(f, [{ y: 112.6, c: tete(0) }, { y: 128.4, c: tete(0) }, { y: 129.8, c: tete(0.7) }, { y: 130.4, c: tete(2) }], gris, 4);
      coque(f, [{ y: 111, c: tete(0.8) }, { y: 114, c: tete(0.8) }], joint, 4);
      objectif(f, [8.4, 139.5, 14], 11.4, 11, { ...optique, bague: acier }, 44); objectif(f, [8, 141.4, -11.6], 11.8, 13, { ...optique, bague: acier }, 44);
      // Caméra thermique : couronne à encoches, germanium ambré.
      tour(f, [-14.6, 128, 4], [-14.6, 138.6, 4], [[0, 15], [0.1, 15.2], [0.8, 15.2], [0.8, 15.2], [0.86, 14.4], [0.86, 14.4], [0.86, 13.6], [0.86, 13.6], [1, 13.2], [1, 13.2], [1, 6.4]], noir, 52);
      tour(f, [-14.6, 128, 4], [-14.6, 138.6, 4], [[1, 6.4], [0.8, 5.6], [0.8, 5.6], [0.8, 0]], joint, 28); tour(f, [-14.6, 136.4, 4], [-14.6, 138, 4], [[0, 5], [0.6, 3.2], [1, 0]], germanium, 24);
      for (let i = 0; i < 4; i++) f.dans({ a: [-14.6, 138.5, 4], tourne: [0, 45 + i * 90, 0] }, () => f.boite([12, 0, 0], [2.6, 0.7, 2.2], joint, 0));
      // Équerre basse, télémètre et vis.
      f.dans({ a: [2, 128, -26], tourne: [-90, 0, 0] }, () => dalle(f, [[-11, 0, 2], [13, 0, 2], [13, 7, 2], [8, 12, 2], [-6, 12, 2], [-11, 7, 2]], [[-10, 0.6], [-9.4, 0], [-1, 0], [0, 0.8]], gris));
      f.dans({ a: [3, 128, -32], tourne: [-90, 0, 0] }, () => { f.cylindre([0, 0, -0.4], [0, 0, 0.3], 1.9, joint, 14); });
      f.dans({ a: [0, 130.2, 0], tourne: [-90, 0, 0] }, () => { for (const [x, z] of [[17.4, 1.5], [-6.5, 24], [-25.5, -9.5], [-8, -20]] as V2[]) vis(f, [x, -z, 0], 1.35, acier, joint, 0.6); });
      for (let i = 0; i < 6; i++) f.boite([-13 + i * 4, 107, 25.8 - Math.abs(i - 4) * 0.7], [2.2, 7, 3], joint, 0);   // refroidisseur
    });
    f.camera([8.4, 141, 15]); f.lidar([0, 60, 34]);
  }

  f.dans({ echelle: 0.001 }, () => f.feu([0, 60, 35], '#ffffff', true));
  return f.finir();
}

export const anafi: Drone = { fiche, construire };
