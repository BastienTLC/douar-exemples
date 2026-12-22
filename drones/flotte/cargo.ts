// Cargo de livraison : quatre bras pliables, huit hélices coaxiales, deux batteries, treuil et caisse.
// Dimensions, masses et endurance publiées pour le DJI FlyCart 30 ; le dessin est le nôtre.

import type { Drone, V2, V3 } from '../types';
import { Forge } from './forge';
import { rond, tour } from './vtol';

/** Adoucit les coins d'un chemin : chaque sommet intérieur devient un arc de rayon ~`r`. */
function arrondir(ch: V3[], r: number, n = 6): V3[] {
  const o: V3[] = [ch[0]];
  for (let i = 1; i < ch.length - 1; i++) {
    const [a, b, c] = [ch[i - 1], ch[i], ch[i + 1]], va = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), vc = Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]);
    const p = b.map((v, k) => v + ((a[k] - v) * Math.min(r, va / 2)) / va), q = b.map((v, k) => v + ((c[k] - v) * Math.min(r, vc / 2)) / vc);
    for (let j = 0; j <= n; j++) { const t = j / n; o.push([0, 1, 2].map((k) => (1 - t) ** 2 * p[k] + 2 * t * (1 - t) * b[k] + t * t * q[k]) as V3); }
  }
  o.push(ch[ch.length - 1]);
  // Deux arcs qui se touchent laissent un point double, donc un anneau sans direction.
  return o.filter((p, i) => !i || Math.hypot(p[0] - o[i - 1][0], p[1] - o[i - 1][1], p[2] - o[i - 1][2]) > 1e-5);
}

/** Un fuseau le long de y : centres, demi-largeur, demi-hauteur ; section superelliptique (0,3 = presque une boîte). */
function fuseau(f: Forge, st: { y: number; z: number; a: number; b: number }[], mat: number, carre = 0.4, n = 40) {
  const p = (v: number) => Math.sign(v) * Math.abs(v) ** carre;
  f.loft(st.map((s) => Array.from({ length: n }, (_, j): V3 => {
    const w = (j / n) * 2 * Math.PI;
    return [-s.a * p(Math.cos(w)), s.y, s.z + s.b * p(Math.sin(w))];
  })), mat);
}

/** Une sangle plate de largeur `b` au ras d'un contour (x, z) FERMÉ, parcouru dans le sens horaire vu de l'arrière. */
function ruban(f: Forge, contour: V2[], y: number, b: number, ep: number, mat: number) {
  const n = contour.length, anneaux = Array.from({ length: n + 1 }, (_, i) => {
    const p = contour[i % n], a = contour[(i + n - 1) % n], c = contour[(i + 1) % n], l = Math.hypot(c[0] - a[0], c[1] - a[1]);
    const nx = -(c[1] - a[1]) / l, nz = (c[0] - a[0]) / l, q = (dy: number, e: number): V3 => [p[0] + nx * e, y + dy * b / 2, p[1] + nz * e];
    const coins = [q(-1, 0), q(1, 0), q(1, ep), q(-1, ep)];
    return coins.flatMap((k, j) => [k, coins[(j + 1) % 4]]);   // coins doublés : arêtes vives
  });
  f.loft(anneaux, mat, { bouts: false });
}

// Axes des rotors : 2,80 × 3,085 m hélices dépliées, hélices de 1,375 m, donc x = 0,855 et y = 0,7125.
const RX = 0.855, RY = 0.7125, R = 0.6875;
// Pied du bras sur le châssis, longueur et angle du bras.
const PX = 0.19, PY = 0.3, BRAS = Math.hypot(RX - PX, RY - PY), ANGLE = (Math.atan2(RY - PY, RX - PX) * 180) / Math.PI;
const SOL = -0.647;

export const cargo: Drone = {
  fiche: {
    id: 'cargo', nom: 'DJI FlyCart 30', usage: 'Livraison de charges lourdes, au treuil ou en caisse', famille: 'multirotor',
    reference: { nom: 'FlyCart 30', constructeur: 'DJI', source: 'https://www.dji.com/flycart-30/specs' },
    estimes: ['vitesseCroisiere', 'accelMax', 'puissanceStationnaire', 'trainee', 'camera', 'lidar'],
    envergure: 3.085, hauteur: 0.947,
    masse: 95, masseMax: 95, chargeUtile: 30,   // deux batteries et 30 kg de charge ; 40 kg avec une seule batterie
    batterie: 3968.8,            // 2 × DB2000 de 1984,4 Wh
    autonomie: 18,               // pleine charge, deux batteries (29 min à vide)
    vitesseCroisiere: 15,        // 16 km publiés en 18 minutes
    vitesseMax: 20, vitesseMin: 0,
    monteeMax: 5, descenteMax: 3, accelMax: 4, inclinaisonMax: 30, ventMax: 12,
    rayonVirage: 0,
    puissanceStationnaire: 13200, // 3968,8 Wh en 18 minutes de stationnaire publiées
    trainee: 1.5,                // cale les 16 km publiés à pleine charge
    // Caméra de pilotage : image et champ (149° en diagonale) publiés ; focale et capteur équivalents.
    camera: { nom: 'Caméra de pilotage FPV', focale: 0.97, capteurL: 5.6, capteurH: 4.2, pixelsL: 1920, pixelsH: 1440 },
    // De série : radars à balayage électronique et vision. Le LiDAR est ajouté, avec les chiffres publiés du Livox Mid-360.
    lidar: { nom: 'Livox Mid-360 (ajouté)', portee: 70, canaux: 4, champH: 360, champV: [-7, 52], pointsParSeconde: 200000 },
    gnss: { horizontale: 0.1, verticale: 0.1, rtk: true },
    classe: null, bruit: null,
  },

  // Origine : le centre de gravité de l'appareil, sans la charge pendue au treuil.
  construire() {
    const f = new Forge();
    const gris = f.materiau({ couleur: '#a7aeb3', metal: 0, rugosite: 0.4 }), noir = f.materiau({ couleur: '#17191c', metal: 0, rugosite: 0.5 });
    const sombre = f.materiau({ couleur: '#2d3236', metal: 0, rugosite: 0.62 }), joint = f.materiau({ couleur: '#060708', metal: 0, rugosite: 0.95 });
    const carbone = f.materiau({ couleur: '#1b1e22', metal: 0.2, rugosite: 0.36, carbone: true }), alu = f.materiau({ couleur: '#a6aeb6', metal: 1, rugosite: 0.3 });
    const anodise = f.materiau({ couleur: '#3a4047', metal: 0.9, rugosite: 0.38 }), cuivre = f.materiau({ couleur: '#b4693a', metal: 1, rugosite: 0.42 });
    const verre = f.materiau({ couleur: '#0a1826', metal: 0.7, rugosite: 0.07 }), caout = f.materiau({ couleur: '#141618', metal: 0, rugosite: 0.92 });
    const mousse = f.materiau({ couleur: '#26292c', metal: 0, rugosite: 0.88 }), jaune = f.materiau({ couleur: '#f2b81f', metal: 0, rugosite: 0.45 });
    const sangle = f.materiau({ couleur: '#e2561f', metal: 0, rugosite: 0.8 }), pale = f.materiau({ couleur: '#15171a', metal: 0.1, rugosite: 0.34 });
    const acier = f.materiau({ couleur: '#c6ccd1', metal: 1, rugosite: 0.2 }), phare = f.materiau({ couleur: '#fdf6e4', metal: 0, rugosite: 0.15, emission: 0.9 });
    const rouge = f.materiau({ couleur: '#ff2a1a', metal: 0, rugosite: 0.2, emission: 1.6 }), vert = f.materiau({ couleur: '#1fe05a', metal: 0, rugosite: 0.2, emission: 1.6 });
    const blancFeu = f.materiau({ couleur: '#ffffff', metal: 0, rugosite: 0.2, emission: 1.4 });
    const arriere = (g: () => void) => f.dans({ echelle: [1, -1, 1] }, g);
    const avantArriere = (g: (s: 1 | -1) => void) => { g(1); arriere(() => g(-1)); };

    // ---------------------------------------------------- châssis : deux longerons ajourés, traverses, platines
    f.symetrie(() => {
      f.boite([0.18, 0, 0], [0.014, 0.68, 0.092], anodise, 0.003);
      f.boite([0.18, 0, 0.049], [0.026, 0.68, 0.008], noir, 0.002);
      f.boite([0.18, 0, -0.049], [0.026, 0.68, 0.008], noir, 0.002);
      for (const y of [-0.2, -0.12, -0.04, 0.04, 0.12, 0.2]) {
        // Allègement : un creux sombre dans l'âme du longeron.
        f.boite([0.1866, y, 0], [0.0016, 0.052, 0.05], joint, 0.0007);
        rond(f, [0.186, y + 0.04 * Math.sign(y || 1), 0.034], [0.1905, y + 0.04 * Math.sign(y || 1), 0.034], 0.005, alu, 6);
      }
      // Berceaux où se rangent les hélices repliées.
      for (const s of [1, -1]) f.tube(arrondir([[0.19, s * 0.09, 0.02], [0.235, s * 0.09, 0.02], [0.262, s * 0.09, 0.05], [0.25, s * 0.09, 0.082]], 0.02, 4), 0.006, noir, 8);
      // Faisceau de puissance gainé vers les bras.
      f.tube(arrondir([[0.182, 0.04, -0.026], [0.212, 0.14, -0.03], [0.214, 0.23, -0.03], [0.225, 0.3, -0.02]], 0.05, 3), 0.0085, caout, 8);
      f.tube(arrondir([[0.182, -0.04, -0.026], [0.212, -0.14, -0.03], [0.214, -0.23, -0.03], [0.225, -0.3, -0.02]], 0.05, 3), 0.0085, caout, 8);
    });
    avantArriere(() => {
      f.boite([0, 0.333, 0], [0.36, 0.014, 0.1], anodise, 0);
      f.boite([0, 0.147, 0], [0.35, 0.012, 0.09], anodise, 0);
    });
    f.boite([0, 0, -0.048], [0.35, 0.29, 0.008], anodise, 0.002);

    // ---------------------------------------------------- batteries jumelles : nervures, coins renforcés, poignée
    avantArriere(() => {
      const y = 0.238, z0 = -0.105, z1 = 0.174, zc = (z0 + z1) / 2;
      f.boite([0, y, zc], [0.306, 0.142, z1 - z0 - 0.02], sombre, 0.006);
      for (const z of [z0 + 0.018, z1 - 0.018]) f.boite([0, y, z], [0.316, 0.152, 0.036], noir, 0.007);
      for (const s of [1, -1]) {
        for (let k = -6; k <= 6; k++) f.boite([k * 0.021, y + s * 0.0715, zc], [0.009, 0.006, 0.19], sombre, 0);
        for (let k = -2; k <= 2; k++) f.boite([s * 0.1535, y + k * 0.024, zc], [0.006, 0.01, 0.19], sombre, 0);
      }
      f.boite([0, y, z1 + 0.004], [0.27, 0.112, 0.01], sombre, 0.003);
      f.tube(arrondir([[-0.075, y, z1 + 0.004], [-0.068, y, z1 + 0.03], [0.068, y, z1 + 0.03], [0.075, y, z1 + 0.004]], 0.014, 5), 0.0085, caout, 10, [1, 1.25]);
      for (let k = 0; k < 4; k++) f.boite([0.1 + k * 0.008, y - 0.036, z1 + 0.0092], [0.0052, 0.0032, 0.0012], vert, 0);
      rond(f, [0.118, y + 0.028, z1 + 0.006], [0.118, y + 0.028, z1 + 0.0125], 0.0095, anodise, 16);
      for (const s of [1, -1]) f.boite([s * 0.148, y, z1 - 0.004], [0.022, 0.036, 0.03], jaune, 0.004);
    });

    // ---------------------------------------------------- parachute de secours
    f.boite([0, 0, 0.023], [0.342, 0.15, 0.135], noir, 0.008);
    f.boite([0, 0, 0.128], [0.3, 0.158, 0.082], sombre, 0.014);
    f.boite([0, 0, 0.1705], [0.306, 0.162, 0.005], joint, 0.001);
    f.boite([0, 0, 0.183], [0.304, 0.162, 0.021], noir, 0.009);
    f.boite([0, 0, 0.1945], [0.21, 0.105, 0.006], sombre, 0.0028);
    for (const s of [1, -1]) for (const y of [-0.045, 0.045]) { f.boite([s * 0.153, y, 0.164], [0.008, 0.024, 0.038], anodise, 0.002); rond(f, [s * 0.156, y, 0.151], [s * 0.1595, y, 0.151], 0.005, alu, 10); }
    f.boite([0.055, 0, 0.1982], [0.06, 0.022, 0.0035], sangle, 0.001);
    f.boite([-0.06, 0, 0.198], [0.045, 0.045, 0.003], jaune, 0.001);

    // ---------------------------------------------------- capots gris, avant et arrière
    // Le profil se referme en quart d'ellipse : aucune face plate au bout du nez.
    const capot = (y0: number, y1: number, a: number, b: number, z: number, chute: number) => [0, 0.12, 0.28, 0.44, 0.58, 0.7, 0.8, 0.88, 0.94, 0.98, 0.998].map((t) => {
      const u = Math.max(0, (t - 0.12) / 0.88), k = (1 - u ** 2.7) ** (1 / 2.1);
      return { y: y0 + (y1 - y0) * t, z: z - chute * u ** 1.7, a: a * k, b: b * (0.06 + 0.94 * k) };
    });
    const nez = capot(0.325, 0.572, 0.188, 0.117, 0.047, 0.052), queue = capot(0.325, 0.535, 0.187, 0.108, 0.04, 0.036);
    fuseau(f, nez, gris, 0.45, 34);
    arriere(() => fuseau(f, queue, gris, 0.45, 34));
    // Joint entre les deux demi-coques, et bande sombre sous le nez.
    const cran = (st: typeof nez, e: number) => fuseau(f, st.slice(1, 3).map((q, i) => ({ ...q, y: st[1].y + 0.012 + i * 0.0022, a: st[1].a + e - 0.0006, b: st[1].b + e - 0.0006 })), joint, 0.45, 34);
    cran(nez, 0.0006); arriere(() => cran(queue, 0.0006));
    avantArriere((s) => {
      // Lèvre sombre contre les batteries, trappe de visite, ouïes de refroidissement.
      f.boite([0, 0.327, 0.045], [0.356, 0.01, s > 0 ? 0.222 : 0.206], noir, 0.02);
      f.symetrie(() => {
        for (let k = 0; k < 6; k++) {
          const y = 0.379 + k * 0.0125, u = Math.max(0, ((y - 0.325) / (s > 0 ? 0.247 : 0.21) - 0.12) / 0.88);
          f.dans({ a: [0.1872 * (1 - u ** 2.7) ** (1 / 2.1), y, 0.035], tourne: [22, 0, -k * 1.4] }, () => f.boite([0, 0, 0], [0.004, 0.005, 0.07 - k * 0.006], joint, 0));
        }
        // Phares jumelés dans leur cuvette.
        const yp = s > 0 ? 0.53 : 0.497, zp = s > 0 ? 0.03 : 0.028;
        f.dans({ a: [0.094, yp, zp], tourne: [s > 0 ? 14 : 12, 0, -30] }, () => {
          f.galet([0, 0.003, 0], [0.062, 0.05, 0.03], joint, [0.5, 0.6], 14);
          for (const x of [-0.0135, 0.0135]) {
            tour(f, [x, 0.018, 0], [x, 0.031, 0], [[0, 0.0115], [1, 0.0115], [1, 0.0115], [1, 0.0095]], alu, 16);
            tour(f, [x, 0.022, 0], [x, 0.0325, 0], [[0, 0.009], [0.75, 0.0085], [1, 0.002]], s > 0 ? phare : rouge, 14);
          }
        });
      });
    });
    // Mât : le LiDAR en haut, au-dessus des hélices et de tout le reste.
    tour(f, [0, 0.41, 0.145], [0, 0.41, 0.3], [[0, 0.056], [0.1, 0.055], [0.13, 0.05], [0.13, 0.05], [0.6, 0.048], [0.62, 0.046], [0.62, 0.046], [0.64, 0.0395]], gris, 26, false);
    tour(f, [0, 0.41, 0.145], [0, 0.41, 0.3], [[0.1, 0.0512], [0.2, 0.0512]], noir, 26, false);
    tour(f, [0, 0.41, 0.243], [0, 0.41, 0.3], [[0, 0.04], [0.14, 0.04], [0.14, 0.04], [0.2, 0.0365], [0.6, 0.0355], [0.84, 0.0275], [0.95, 0.0145], [1, 0.0008]], verre, 26, false);
    // Antennes GNSS (cap et position) et feu à éclats, à l'arrière.
    f.symetrie(() => {
      tour(f, [0.105, -0.41, 0.135], [0.105, -0.41, 0.205], [[0, 0.03], [0.16, 0.027], [0.22, 0.021], [0.72, 0.0205], [0.92, 0.0165], [1, 0.006]], gris, 18, false);
      tour(f, [0.105, -0.41, 0.135], [0.105, -0.41, 0.205], [[0.2, 0.0222], [0.3, 0.0218]], noir, 18, false);
      tour(f, [0.115, 0.375, 0.148], [0.115, 0.375, 0.176], [[0, 0.017], [0.5, 0.0155], [0.85, 0.011], [1, 0.002]], noir, 14, false);
    });
    tour(f, [0, -0.425, 0.132], [0, -0.425, 0.152], [[0, 0.022], [0.7, 0.021], [0.7, 0.021], [1, 0.017]], noir, 18, false);
    tour(f, [0, -0.425, 0.15], [0, -0.425, 0.17], [[0, 0.0155], [0.5, 0.0145], [0.85, 0.009], [1, 0.0008]], blancFeu, 16, false);
    f.feu([0, -0.425, 0.18], '#ffffff', true);

    // ---------------------------------------------------- vision et caméra de pilotage, sous le nez
    f.boite([0, 0.492, -0.078], [0.09, 0.05, 0.026], noir, 0.006);
    f.tube([[-0.084, 0.515, -0.094], [-0.07, 0.518, -0.092], [0.07, 0.518, -0.092], [0.084, 0.515, -0.094]], [0.012, 0.0145, 0.0145, 0.012], sombre, 16, [1.15, 1]);
    f.symetrie(() => {
      for (const [x, r] of [[0.07, 0.0095], [0.032, 0.0065]] as V2[]) {
        rond(f, [x, 0.528, -0.092], [x, 0.5355, -0.092], r + 0.0022, noir, 18);
        tour(f, [x, 0.532, -0.092], [x, 0.5375, -0.092], [[0, r], [0.6, r * 0.9], [1, r * 0.2]], verre, 18);
      }
      f.boite([0.033, 0.505, -0.128], [0.009, 0.034, 0.05], sombre, 0.004);
      rond(f, [0.0285, 0.507, -0.138], [0.04, 0.507, -0.138], 0.0165, anodise, 20);
    });
    f.boite([0, 0.5, -0.106], [0.075, 0.03, 0.012], sombre, 0.004);
    f.galet([0, 0.508, -0.138], [0.056, 0.05, 0.044], noir, [0.6, 0.7], 18);
    tour(f, [0, 0.52, -0.138], [0, 0.546, -0.138], [[0, 0.0195], [0.7, 0.0195], [0.7, 0.0195], [0.9, 0.0175], [1, 0.0165], [1, 0.0165], [0.8, 0.0135]], anodise, 28);
    tour(f, [0, 0.53, -0.138], [0, 0.5455, -0.138], [[0, 0.0145], [0.55, 0.0135], [0.88, 0.0075], [1, 0.0008]], verre, 24);
    f.camera([0, 0.546, -0.138]);
    f.lidar([0, 0.41, 0.272]);

    // ---------------------------------------------------- bras, moteurs, hélices
    f.symetrie((cote) => avantArriere((s) => {
      // Épaule : platine sur le longeron, chape et axe de pliage.
      f.boite([0.2, PY, 0], [0.03, 0.09, 0.086], noir, 0.008);
      for (const [dy, dz] of [[-0.034, 0.03], [0.034, 0.03], [-0.034, -0.03], [0.034, -0.03]]) rond(f, [0.213, PY + dy, dz], [0.2185, PY + dy, dz], 0.0055, acier, 6);
      f.dans({ a: [PX, PY, 0], tourne: [0, 0, ANGLE] }, () => {
        for (const z of [0.0385, -0.0385]) f.boite([0.062, 0, z], [0.09, 0.066, 0.013], anodise, 0.005);
        rond(f, [0.078, 0, -0.053], [0.078, 0, 0.053], 0.0155, acier, 20);
        rond(f, [0.078, 0, -0.031], [0.078, 0, 0.031], 0.03, noir, 24);
        tour(f, [0.07, 0, 0], [0.205, 0, 0], [[0, 0.028], [0.14, 0.031], [0.2, 0.037], [0.2, 0.037], [0.34, 0.037], [0.34, 0.037], [0.36, 0.0335], [0.88, 0.0325], [0.88, 0.0325], [0.92, 0.035], [1, 0.035], [1, 0.035], [1, 0.027]], noir, 20, false);
        // Levier de verrouillage, et la bague jaune qui dit que le bras est verrouillé.
        f.dans({ a: [0.108, -0.036, 0], tourne: [0, 0, -7] }, () => { f.boite([0.03, 0, 0], [0.075, 0.009, 0.02], anodise, 0.003); rond(f, [-0.006, 0, -0.016], [-0.006, 0, 0.016], 0.0075, acier, 12); });
        tour(f, [0.152, 0, 0], [0.174, 0, 0], [[0, 0.0345], [1, 0.0345]], jaune, 20, false);
        rond(f, [0.2, 0, 0], [BRAS - 0.05, 0, 0], 0.0265, carbone, 20);
        for (const x of [0.33, 0.49]) tour(f, [x, 0, 0], [x + 0.012, 0, 0], [[0, 0.0272], [0, 0.0282], [0, 0.0282], [1, 0.0282], [1, 0.0282], [1, 0.0272]], caout, 20, false);
        // Manchon du feu de position, tourné vers l'extérieur.
        tour(f, [BRAS - 0.155, 0, 0], [BRAS - 0.045, 0, 0], [[0, 0.0268], [0, 0.0305], [0, 0.0305], [0.12, 0.033], [0.8, 0.0345], [1, 0.043]], noir, 20, false);
        tour(f, [BRAS - 0.128, 0, 0], [BRAS - 0.1, 0, 0], [[0, 0.033], [0.1, 0.0352], [0.9, 0.0357], [1, 0.0335]], cote > 0 ? vert : rouge, 20, false);
        f.feu([BRAS - 0.114, 0, 0], cote > 0 ? '#35e06a' : '#ff3b30');
        // Nacelle : carter rond, ailettes du variateur, moteur dessus et moteur dessous.
        f.dans({ a: [BRAS, 0, 0] }, () => {
          tour(f, [0, 0, -0.05], [0, 0, 0.05], [[0, 0.05], [0.1, 0.057], [0.3, 0.0635], [0.38, 0.0645], [0.38, 0.0645], [0.4, 0.062], [0.6, 0.062], [0.62, 0.0645], [0.62, 0.0645], [0.7, 0.0635], [0.9, 0.057], [1, 0.05]], sombre, 22, false);
          for (let k = -4; k <= 4; k++) f.dans({ tourne: [0, 0, k * 13] }, () => f.boite([0.0625, 0, 0], [0.012, 0.004, 0.05], anodise, 0));
          moteur(); f.dans({ echelle: [1, 1, -1] }, moteur);
        });
      });
      const t = s * cote > 0 ? 0 : 60;
      // Les deux hélices d'un bras tournent en sens contraires : leurs couples s'annulent.
      f.helice({ centre: [RX, RY, 0.119], rayon: R, corde: 0.104, pas: 21, sens: 1, tours: 1050, mat: pale, phase: 40 + t });
      f.helice({ centre: [RX, RY, -0.119], rayon: R, corde: 0.104, pas: 21, sens: -1, tours: 1120, mat: pale, phase: 118 + t });
    }));

    // ---------------------------------------------------- atterrisseur : deux arceaux, larges semelles, traverses à radar
    f.symetrie(() => {
      f.tube(arrondir([[0.18, 0.285, -0.04], [0.348, 0.415, -0.56], [0.362, 0.33, SOL + 0.022], [0.362, -0.33, SOL + 0.022], [0.348, -0.415, -0.56], [0.18, -0.285, -0.04]], 0.075, 5), 0.0155, anodise, 12);
      for (const y of [0.17, -0.17]) tour(f, [0.362, y - 0.13, SOL + 0.022], [0.362, y + 0.13, SOL + 0.022], [[0, 0.018], [0.03, 0.022], [0.97, 0.022], [1, 0.018]], caout, 20);
      avantArriere(() => {
        rond(f, [0.176, 0.281, -0.026], [0.197, 0.301, -0.105], 0.0205, noir, 20);
        f.boite([0.186, 0.29, -0.052], [0.05, 0.05, 0.022], noir, 0.005);
        f.tube([[0.183, 0.12, -0.05], [0.276, 0.359, -0.338]], 0.0075, anodise, 10);
        f.galet([0.276, 0.36, -0.338], [0.05, 0.05, 0.034], noir, 0.6, 12);
      });
      f.boite([0.362, 0, SOL + 0.022], [0.036, 0.036, 0.036], noir, 0.004);
    });
    avantArriere((s) => {
      const y = 0.357, z = -0.338, r = s > 0 ? 0.052 : 0.04, l = s > 0 ? 0.085 : 0.066, zr = z - r - 0.022;
      rond(f, [-0.275, y, z], [0.275, y, z], 0.0105, anodise, 16);
      // Radar : cylindre gris, flasques, étriers.
      tour(f, [-l, y + 0.012, zr], [l, y + 0.012, zr], [[0, r * 0.9], [0.03, r], [0.97, r], [1, r * 0.9]], gris, 28);
      f.symetrie(() => {
        tour(f, [l - 0.001, y + 0.012, zr], [l + 0.011, y + 0.012, zr], [[0, r * 1.03], [0.6, r * 1.03], [0.6, r * 1.03], [1, r * 0.9]], noir, 24);
        rond(f, [l + 0.009, y + 0.012, zr], [l + 0.017, y + 0.012, zr], 0.011, alu, 14);
        f.tube([[l + 0.012, y + 0.012, zr], [l + 0.012, y + 0.005, z - 0.012], [l + 0.012, y, z]], [0.0065, 0.008, 0.0145], noir, 12, [1, 0.8]);
      });
      f.tube(arrondir([[-l - 0.004, y + 0.012, zr + r * 0.6], [-l - 0.05, y, z + 0.004], [-0.22, y - 0.004, z + 0.014]], 0.03, 4), 0.0038, caout, 8);
    });

    // ---------------------------------------------------- treuil : flasques, tambour et son câble, moteur, guide
    const zt = -0.148;
    f.boite([0, 0, -0.06], [0.24, 0.17, 0.016], noir, 0.004);
    for (const x of [-0.092, 0.092]) {
      f.boite([x, 0, zt], [0.012, 0.172, 0.17], anodise, 0.004);
      for (const [y, z] of [[-0.066, 0.062], [0.066, 0.062], [-0.066, -0.062], [0.066, -0.062]]) rond(f, [x + Math.sign(x) * 0.005, y, zt + z], [x + Math.sign(x) * 0.0095, y, zt + z], 0.0055, acier, 6);
    }
    tour(f, [-0.086, 0, zt], [0.086, 0, zt], [[0, 0.069], [0.04, 0.069], [0.04, 0.069], [0.045, 0.047], [0.045, 0.047], ...Array.from({ length: 25 }, (_, k): V2 => [0.055 + (k / 24) * 0.89, k % 2 ? 0.0505 : 0.0475]), [0.955, 0.047], [0.955, 0.047], [0.96, 0.069], [0.96, 0.069], [1, 0.069]], acier, 20);
    tour(f, [0.097, 0, zt], [0.128, 0, zt], [[0, 0.056], [0.25, 0.058], [0.25, 0.058], [0.3, 0.054], [0.75, 0.054], [0.75, 0.054], [1, 0.042]], noir, 24);
    for (let k = 0; k < 10; k++) f.dans({ a: [0.119, 0, zt], tourne: [k * 36, 0, 0] }, () => f.boite([0.0015, 0.034, 0], [0.013, 0.022, 0.0045], anodise, 0));
    f.boite([-0.112, 0, zt], [0.03, 0.12, 0.13], noir, 0.008);
    f.boite([-0.128, 0, zt + 0.02], [0.004, 0.07, 0.05], sombre, 0.0015);
    f.boite([0, 0.08, zt + 0.005], [0.176, 0.012, 0.11], gris, 0.004);
    f.boite([0, -0.08, zt + 0.005], [0.176, 0.012, 0.11], gris, 0.004);
    f.boite([0, 0, zt - 0.081], [0.176, 0.05, 0.012], anodise, 0.003);
    tour(f, [0, 0, zt - 0.084], [0, 0, zt - 0.104], [[0, 0.02], [0.5, 0.02], [0.5, 0.02], [1, 0.0125], [1, 0.0125], [1, 0.006]], acier, 24);
    // Câble, contrepoids, crochet à verrou.
    const zh = -0.312;
    rond(f, [0, 0, zt - 0.05], [0, 0, zh + 0.02], 0.0032, acier, 8);
    tour(f, [0, 0, zh + 0.03], [0, 0, zh - 0.022], [[0, 0.0065], [0.12, 0.013], [0.22, 0.0215], [0.75, 0.0215], [0.75, 0.0215], [0.85, 0.017], [1, 0.0135]], sangle, 20);
    tour(f, [0, 0, zh + 0.012], [0, 0, zh + 0.002], [[0, 0.0219], [1, 0.0219]], noir, 20);
    f.tube(arrondir([[0, 0, zh - 0.018], [0, 0.002, zh - 0.03], [0, 0.017, zh - 0.041], [0, 0.008, zh - 0.06], [0, -0.012, zh - 0.056], [0, -0.013, zh - 0.043]], 0.012, 5), 0.0044, acier, 10);

    // ---------------------------------------------------- caisse : mousse dense, couvercle, sangles
    const cz0 = -0.605, cz1 = -0.38, L = 0.6, l = 0.41;
    f.boite([0, 0, cz0 + 0.0775], [l, L, 0.155], mousse, 0.022);
    f.boite([0, 0, cz1 - 0.066], [l - 0.012, L - 0.012, 0.012], joint, 0.002);
    f.boite([0, 0, cz1 - 0.032], [l + 0.012, L + 0.012, 0.064], mousse, 0.02);
    f.symetrie(() => {
      // Poignées creusées, nervures, fermetures, coins.
      f.boite([l / 2 - 0.004, 0, cz0 + 0.1], [0.012, 0.13, 0.036], joint, 0.004);
      for (const y of [-0.235, -0.115, 0.115, 0.235]) f.boite([l / 2, y, cz0 + 0.066], [0.01, 0.026, 0.09], mousse, 0.004);
      avantArriere(() => {
        f.boite([l / 2 + 0.006, 0.175, cz1 - 0.066], [0.01, 0.036, 0.046], anodise, 0.003);
        f.boite([l / 2 + 0.012, 0.175, cz1 - 0.058], [0.004, 0.022, 0.024], alu, 0.001);
        f.boite([0.115, L / 2, cz0 + 0.066], [0.026, 0.01, 0.09], mousse, 0.004);
        f.boite([l / 2 - 0.014, L / 2 - 0.014, cz0 + 0.017], [0.044, 0.044, 0.036], caout, 0.008);
      });
    });
    const u = l / 2 + 0.0065, coin = 0.02;
    const arc = (x: number, z: number, rx: number, rz: number, a: number): V2[] => [0, 1, 2, 3].map((k) => { const w = ((a - k * 30) * Math.PI) / 180; return [x + rx * Math.cos(w), z + rz * Math.sin(w)]; });
    for (const y of [-0.06, 0.06]) {
      ruban(f, [...arc(u - coin, cz1 - coin, coin, coin, 90), ...arc(u - coin - 0.006, cz0 + coin, coin, coin, 0), ...arc(coin - u + 0.006, cz0 + coin, coin, coin, -90), ...arc(coin - u, cz1 - coin, coin, coin, 180)], y, 0.034, 0.0026, sangle);
      f.symetrie(() => f.boite([u + 0.003, y, cz1 - 0.04], [0.006, 0.044, 0.026], alu, 0.0015));
    }
    // Anneau de levage pris par les deux sangles.
    f.boite([0, 0, cz1 + 0.005], [0.07, 0.17, 0.006], anodise, 0.002);
    f.tube(arrondir([[-0.02, 0, cz1 + 0.006], [-0.02, 0, cz1 + 0.024], [0.02, 0, cz1 + 0.024], [0.02, 0, cz1 + 0.006]], 0.018, 6), 0.0045, acier, 10);
    return f.finir();

    /** Moteur à cage tournante, posé sur le carter, et le moyeu rond qui pince les pales. */
    function moteur() {
      const a: V3 = [0, 0, 0.046], b: V3 = [0, 0, 0.106], r = 0.0605;
      tour(f, a, b, [[0, r * 0.98], [0.06, r * 0.98], [0.06, r * 0.98], [0.08, r * 0.86], [0.08, r * 0.86], [0.2, r * 0.86]], alu, 20, false);
      tour(f, a, b, [[0.08, r * 0.9], [0.2, r * 0.9]], cuivre, 20, false);
      tour(f, a, b, [[0.2, r * 0.86], [0.2, r], [0.2, r], [0.66, r], [0.66, r], [0.7, r * 0.975], [0.86, r * 0.74], [0.86, r * 0.74], [0.88, r * 0.6]], noir, 20, false);
      tour(f, a, b, [[0.4, r * 1.012], [0.52, r * 1.012]], alu, 20, false);
      for (let k = 0; k < 6; k++) f.dans({ tourne: [0, 0, k * 60] }, () => f.dans({ a: [r * 0.865, 0, 0.0934], tourne: [0, 34, 0] }, () => f.boite([0, 0, 0], [0.014, 0.012, 0.002], joint, 0)));
      tour(f, [0, 0, 0.096], [0, 0, 0.142], [[0, 0.042], [0.24, 0.0555], [0.42, 0.0555], [0.42, 0.0555], [0.44, 0.05], [0.58, 0.05], [0.6, 0.0555], [0.6, 0.0555], [0.76, 0.0555], [0.82, 0.05], [0.82, 0.05], [0.84, 0.026], [1, 0.02]], anodise, 20);
      for (let k = 0; k < 6; k++) f.dans({ tourne: [0, 0, k * 60] }, () => rond(f, [0.039, 0, 0.13], [0.039, 0, 0.1365], 0.0042, acier, 6));
    }
  },
};
