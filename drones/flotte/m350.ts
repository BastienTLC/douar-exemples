// Le quadricoptère porteur de LiDAR : dessin maison, aux proportions du DJI Matrice 350 RTK (810 x 670 x
// 430 mm déplié, 895 mm de diagonale) avec la nacelle Zenmuse L2 (155 x 128 x 176 mm). Comme sur la vraie
// machine, les moteurs sont tête en bas et les hélices tournent SOUS les bras.
// Modelé en millimètres, origine sur l'axe des bras, 275 mm au-dessus du sol.

import type { Drone, FicheDrone, V2, V3 } from '../types';
import { arrondi, cable, coque, dalle, objectif, rect, tour, vis, type Coin } from './anafi';
import { Forge } from './forge';

const fiche: FicheDrone = {
  id: 'm350', nom: 'DJI Matrice 350 RTK + LiDAR L2', usage: 'Relevé LiDAR et photo de grands terrains, au centimètre.', famille: 'multirotor',
  reference: { nom: 'Matrice 350 RTK avec Zenmuse L2', constructeur: 'DJI', source: 'https://enterprise.dji.com/matrice-350-rtk/specs' },
  // DJI publie 55 min À VIDE (à 8 m/s, sans vent, batterie à 0 %). Avec les 905 g et les 28 W du LiDAR, la même
  // machine est ramenée à 42 min par le poids à la puissance 1,5 : une estimation, dite telle.
  estimes: ['autonomie', 'envergure', 'vitesseCroisiere', 'accelMax', 'puissanceStationnaire', 'trainee', 'camera.focale', 'lidar.canaux'],
  envergure: 1.234, hauteur: 0.43, masse: 7.375, masseMax: 9.2, chargeUtile: 2.7,
  batterie: 526.4, autonomie: 42, vitesseCroisiere: 12, vitesseMax: 23, vitesseMin: 0, monteeMax: 6, descenteMax: 5,
  accelMax: 5, inclinaisonMax: 30, ventMax: 12, rayonVirage: 0, puissanceStationnaire: 873, trainee: 0.09,
  camera: { nom: 'Caméra RVB 4/3 20 Mpx (Zenmuse L2)', focale: 12, capteurL: 17.3, capteurH: 13, pixelsL: 5280, pixelsH: 3956 },
  lidar: { nom: 'Zenmuse L2', portee: 250, canaux: 1, champH: 70, champV: [-37.5, 37.5], pointsParSeconde: 240000 },
  gnss: { horizontale: 0.01, verticale: 0.015, rtk: true },
  classe: 'C3', bruit: null,
};

const MX = 350, MY = 280, OX = 58, OY = 112;   // moteurs, naissance des bras

function construire() {
  const f = new Forge();
  const noir = f.materiau({ couleur: '#2b2e31', metal: 0, rugosite: 0.55 }), sombre = f.materiau({ couleur: '#191b1d', metal: 0, rugosite: 0.5 });
  const joint = f.materiau({ couleur: '#070809', metal: 0, rugosite: 0.95 }), gomme = f.materiau({ couleur: '#111213', metal: 0, rugosite: 0.92 });
  const carbone = f.materiau({ couleur: '#24272a', metal: 0.25, rugosite: 0.38, carbone: true }), alu = f.materiau({ couleur: '#aab1b7', metal: 1, rugosite: 0.32 });
  const acier = f.materiau({ couleur: '#6a7074', metal: 1, rugosite: 0.36 }), batt = f.materiau({ couleur: '#34383b', metal: 0.1, rugosite: 0.44 });
  const titane = f.materiau({ couleur: '#5b5f63', metal: 0.55, rugosite: 0.42 }), cloche = f.materiau({ couleur: '#1a1c1e', metal: 0.75, rugosite: 0.32 });
  const pale = f.materiau({ couleur: '#1b1d1f', metal: 0, rugosite: 0.36 }), cuivre = f.materiau({ couleur: '#a8582a', metal: 1, rugosite: 0.4 });
  const verre = f.materiau({ couleur: '#0b1526', metal: 0.75, rugosite: 0.06 }), laser = f.materiau({ couleur: '#129a68', metal: 0.85, rugosite: 0.14 });
  const infra = f.materiau({ couleur: '#2a0a10', metal: 0.4, rugosite: 0.1 }), phare = f.materiau({ couleur: '#ffe9a0', metal: 0, rugosite: 0.15, emission: 0.5 });
  const rouge = f.materiau({ couleur: '#ff2a1e', metal: 0, rugosite: 0.3, emission: 1.8 }), vert = f.materiau({ couleur: '#1fe05c', metal: 0, rugosite: 0.3, emission: 1.4 });
  const blanc = f.materiau({ couleur: '#dfe8ee', metal: 0, rugosite: 0.2, emission: 0.5 }), orange = f.materiau({ couleur: '#e8641c', metal: 0, rugosite: 0.5 });
  const voyant = f.materiau({ couleur: '#5dff6a', metal: 0, rugosite: 0.4, emission: 2 });
  const optique = { fut: sombre, puits: joint, verre };
  const dessous = (p: V3, r: number) => f.dans({ a: p, tourne: [180, 0, 0] }, () => vis(f, [0, 0, 0], r, acier, joint, r * 0.4));
  /** Pose vers l'avant (+y) : le z local devient +y, le y local devient -z. */
  const avant = (a: V3, g: () => void) => f.dans({ a, tourne: [-90, 0, 0] }, g);
  /** Pose vers l'arrière (-y) : le z local devient -y, le y local reste vers le haut. */
  const arriere = (a: V3, g: () => void) => f.dans({ a, tourne: [90, 0, 0] }, g);
  /** Paire infrarouge : deux petites fenêtres dans un cadre. */
  const paire = () => { dalle(f, rect(0, 0, 25, 13, 6), [[0, 0], [1, 0], [1.5, 0.6]], sombre, 3); for (const x of [-5.6, 5.6]) { tour(f, [x, 0, 1.4], [x, 0, 2], [[0, 4.8], [1, 4.3], [1, 4.3], [1, 3.8]], acier, 14); tour(f, [x, 0, 1.4], [x, 0, 1.9], [[0, 4], [1, 3.4], [1, 3.4], [1, 0]], infra, 14); } };

  f.dans({ echelle: 0.001 }, () => {
    // ---------- châssis bas
    const plan = (h: number, y0: number, y1: number, c: number): Coin[] => [[-h + c, y0, 8], [h - c, y0, 8], [h, y0 + c, 8], [h, y1 - c, 8], [h - c, y1, 8], [-h + c, y1, 8], [-h, y1 - c, 8], [-h, y0 + c, 8]];
    dalle(f, plan(75, -122, 152, 26), [[-34, 15], [-33, 12], [-14, 2], [-9, 0], [-9, 0], [24, 0], [24, 0], [29, 3], [30, 5]], noir, 4);
    dalle(f, plan(73.6, -120, 150, 26), [[28, 0], [34, 0]], joint, 4);
    f.boite([0, -20, 72], [9, 200, 82], sombre, 1);   // épine entre les batteries

    // ---------- pont supérieur : capteurs et antennes
    dalle(f, plan(75, -124, 156, 20), [[113, 4], [115, 1], [117, 0], [139, 0], [139, 0], [148, 4], [153.4, 11], [155, 18]], noir, 4);
    dalle(f, plan(75.5, -124.5, 156.5, 20), [[118.6, 0.2], [119.4, 0.2]], joint, 3);
    const dessus = (c: Coin[], h: number, m: number) => dalle(f, c, [[154, 0], [155 + h, 0], [155.3 + h, 0.6]], m, 4);
    dessus(rect(0, 8, 92, 118, 8), 0.1, joint); dessus(rect(0, 8, 90.4, 116.4, 7.4), 0.5, noir);
    dessus(rect(0, 96, 56, 8, 3), 0.5, sombre);
    for (const [x, y] of [[-24, -84], [24, -84]] as V2[]) { tour(f, [x, y, 154], [x, y, 156.6], [[0, 9], [0.7, 9], [1, 8.2], [1, 8.2], [1, 6.6]], sombre, 20); tour(f, [x, y, 154.6], [x, y, 157.2], [[0, 7], [0.4, 5.6], [0.8, 3], [1, 0]], blanc, 18); }
    f.dans({ a: [0, 0, 156.4], tourne: [90, 0, 0] }, () => { for (const x of [-32, 32]) objectif(f, [x, 1.6, 66], 8.4, 6, optique); });
    f.symetrie(() => { dessus(rect(36, -26, 5, 48, 2.4), 0.7, joint); for (const [x, y] of [[56, -78], [56, 104], [40, 120]] as V2[]) vis(f, [x, y, 154.4], 3, acier, joint, 1.2); f.boite([75.2, 6, 128], [0.8, 150, 0.8], joint, 0); });
    tour(f, [0, -44, 155], [0, -44, 160], [[0, 6.6], [0.3, 6.6], [0.3, 5.4], [0.8, 4], [1, 0]], blanc, 24);

    // Yeux arrière et latéraux du pont.
    arriere([0, -124, 129], () => paire());
    f.dans({ tourne: [0, 0, 180] }, () => { for (const x of [-34, 34]) objectif(f, [x, 126.4, 129], 8, 7, optique); });
    f.symetrie(() => {
      f.dans({ a: [75, 0, 130], tourne: [0, 0, -90] }, () => { objectif(f, [-62, 2.6, 0], 8, 7, optique); objectif(f, [50, 2.6, 0], 8, 7, optique); });
      f.dans({ a: [75, 0, 130], tourne: [90, 0, 90] }, () => f.dans({ a: [-28, 0, 0] }, () => paire()));
    });

    // ---------- batteries jumelles, enfichées par l'arrière
    f.symetrie(() => {
      f.dans({ a: [40, 0, 73.4] }, () => {
        coque(f, [{ y: -131, c: rect(0, 0, 57, 66, 4) }, { y: -130, c: rect(0, 0, 63, 72, 5) }, { y: -127, c: rect(0, 0, 67, 76, 6) }, { y: 78, c: rect(0, 0, 67, 76, 6) }, { y: 80, c: rect(0, 0, 65, 74, 5) }], batt, 3);
        for (let i = 0; i < 10; i++) f.boite([33.6, -78, -30.6 + i * 6.8], [2.4, 74, 3], sombre, 0);   // ailettes
        dalleCote(33.4, 8, 0, 70, 58);
        f.boite([33.8, -20, 0], [0.9, 0.9, 70], joint, 0);
        arriere([0, -130.6, 0], () => {
          dalle(f, rect(0, 6, 40, 15, 3.4), [[0, 0], [0.9, 0]], joint, 4); dalle(f, rect(0, 6, 38, 13, 2.8), [[0, 0], [1.1, 0], [1.5, 0.4]], sombre, 4);
          for (let i = 0; i < 4; i++) dalle(f, rect(-6 + i * 5.4, 6, 2, 6, 0.9), [[1, 0], [1.9, 0]], voyant, 2);
          tour(f, [-13.4, 6, 1], [-13.4, 6, 2.4], [[0, 3.6], [0.7, 3.4], [1, 2.6], [1, 2.6], [1, 0]], titane, 18);
          for (let i = 0; i < 4; i++) f.boite([0, -12 - i * 5, 0.4], [46, 2.2, 1.4], joint, 0);
          f.boite([0, 24, 0.6], [30, 4, 2.4], sombre, 0.8);
        });
      });
    });
    // Verrou tournant des batteries.
    arriere([0, -120, 74], () => { tour(f, [0, 0, 0], [0, 0, 14], [[0, 13], [0.7, 13], [0.8, 12], [0.8, 12], [0.8, 4]], sombre, 28); dalle(f, [[-5, -17, 4], [5, -17, 4], [6.4, 0, 6], [5, 17, 4], [-5, 17, 4], [-6.4, 0, 6]], [[8, 0], [15, 0], [17, 1.6]], titane, 4); f.boite([0, 11, 17.1], [2, 6, 0.6], orange, 0); });
    f.boite([0, -117, 52], [10, 10, 40], noir, 1);

    // ---------- nez
    const nez = (g: number): Coin[] => [[-66 + g, 84, 4], [66 - g, 84, 4], [66 - g, 136, 10], [50 - g, 155 - g, 9], [-50 + g, 155 - g, 9], [-66 + g, 136, 10]];
    dalle(f, nez(0), [[24, 1.6], [26, 0], [116, 0]], noir, 4);
    dalle(f, nez(-0.4), [[32, 0], [32.9, 0]], joint, 3);
    avant([0, 155, 127], () => paire());
    for (const x of [-38, 38]) objectif(f, [x, 160, 128], 11, 9, { ...optique, bague: acier });
    avant([0, 154.6, 75], () => { dalle(f, rect(0, 0, 70, 58, 9), [[0, 0], [0.9, 0]], joint, 3); dalle(f, rect(0, 0, 68.4, 56.4, 8.2), [[0, 0], [1.3, 0], [2, 0.8]], sombre, 5); });
    objectif(f, [0, 163, 86], 11.6, 9, { ...optique, bague: alu });   // caméra de pilotage
    avant([0, 156.4, 62], () => { dalle(f, rect(0, 0, 42, 11, 3), [[0, 0], [0.8, 0], [1.1, 0.4]], noir, 4); for (let i = 0; i < 7; i++) f.boite([-15 + i * 5, 0, 1], [2.2, 7, 0.8], joint, 0); });
    f.symetrie(() => { avant([29, 156, 98.4], () => vis(f, [0, 0, 0], 2, acier, joint, 0.9)); avant([29, 156, 52], () => vis(f, [0, 0, 0], 2, acier, joint, 0.9)); f.boite([66, 110, 74], [1, 0.9, 80], joint, 0); for (let i = 0; i < 6; i++) f.boite([66, 122, 48 + i * 5], [1, 14, 2.4], joint, 0); });

    // ---------- ventre : vision, lampe, évents, prises
    f.dans({ a: [0, 0, -33.6], tourne: [180, 0, 0] }, () => {   // vu d'en dessous : y local = -y
      for (const y of [-46, 52]) { tour(f, [0, y, -1], [0, y, 4], [[0, 15], [0.7, 14], [1, 12.4], [1, 12.4], [1, 11], [1, 11], [0.3, 9.4]], sombre, 24); tour(f, [0, y, -1], [0, y, 4.4], [[0.2, 9.6], [0.5, 8], [0.85, 4.4], [1, 0]], verre, 22); }
      for (const [x, y] of [[-24, -34], [24, -34]] as V2[]) { tour(f, [x, y, -1], [x, y, 2.4], [[0, 9], [0.7, 9], [1, 8], [1, 8], [1, 6.6]], sombre, 20); tour(f, [x, y, -1], [x, y, 7.4], [[0.2, 7], [0.5, 6.2], [0.85, 3.6], [1, 0]], phare, 18); }
      f.dans({ a: [0, 20, 0] }, () => paire());
      for (const c of [-1, 1]) for (let i = 0; i < 9; i++) f.dans({ a: [c * 34, 2 + i * 6.4, 0], tourne: [0, 0, c * 24] }, () => f.boite([0, 0, 0], [24, 2.8, 1.2], joint, 0));
      dalle(f, rect(0, 88, 62, 34, 4), [[-1, 0], [0.4, 0]], joint, 4); dalle(f, rect(0, 88, 60.6, 32.6, 3.4), [[-1, 0], [0.7, 0], [1.1, 0.4]], noir, 4);
      for (const x of [-24, 24]) for (const y of [76, 100]) vis(f, [x, y, 1], 2, acier, joint, 0.8);
      for (const x of [-46, 46]) for (const y of [-92, -4, 72]) vis(f, [x, y, -1], 3, acier, joint, 1.6);
    });

    f.symetrie((cote) => { bras(1, cote); bras(-1, cote); jambe(); });
    charge();
  });

  /** Panneau plat sur le flanc droit d'une batterie. */
  function dalleCote(x: number, y: number, z: number, l: number, h: number) {
    f.dans({ a: [x, y + 26, z], tourne: [90, 0, 90] }, () => { dalle(f, rect(0, 0, l, h, 4), [[0, 0], [0.7, 0]], joint, 3); dalle(f, rect(0, 0, l - 1.4, h - 1.4, 3.4), [[0, 0], [0.9, 0], [1.3, 0.4]], batt, 3); for (let i = 0; i < 3; i++) f.boite([-18 + i * 18, -20, 1.2], [11, 2.4, 0.8], joint, 0); });
  }

  /** Bras pliant et son moteur ; `sens` = 1 devant (grande antenne RTK), -1 derrière (antenne courte). */
  function bras(sens: 1 | -1, cote: 1 | -1) {
    const dx = MX - OX, dy = sens * MY - sens * OY, l = Math.hypot(dx, dy), a = (Math.atan2(-dx, dy) * 180) / Math.PI;
    f.dans({ a: [OX, sens * OY, 0], tourne: [0, 0, a] }, () => {
      const oct = (h: number, v: number, c: number): Coin[] => [[-h + c, -v, 3], [h - c, -v, 3], [h, -v + c, 3], [h, v - c, 3], [h - c, v, 3], [-h + c, v, 3], [-h, v - c, 3], [-h, -v + c, 3]];
      // Fonderie d'épaule, axe de pliage, manchon de verrouillage.
      coque(f, [{ y: -14, c: oct(25, 26, 8) }, { y: 8, c: oct(24, 25, 8) }, { y: 26, c: oct(20, 21, 7) }, { y: 48, c: oct(17.6, 18, 6) }, { y: 50, c: oct(16, 16.4, 6) }], noir, 2);
      tour(f, [4, 25, -27], [4, 25, 27], [[0, 0], [0, 11], [0, 11], [0.02, 12], [0.98, 12], [1, 11], [1, 11], [1, 0]], sombre, 16); vis(f, [4, 25, 26.8], 6.4, acier, joint, 2); dessous([4, 25, -26.8], 6.4);
      tour(f, [0, 49, 0], [0, 96, 0], [[0, 15], [0, 19.4], [0, 19.4], [0.1, 20.6], [0.16, 20.6], [0.16, 20.6], [0.2, 18.4], [0.2, 18.4], [0.78, 18], [0.78, 18], [0.8, 19.6], [0.95, 19.6], [0.95, 19.6], [1, 16], [1, 12]], sombre, 21);
      for (let i = 0; i < 15; i++) f.dans({ a: [0, 72, 0], tourne: [0, i * 24, 0] }, () => f.boite([0, 0, 18.4], [3.2, 25, 2.2], gomme, 0));
      f.dans({ a: [0, 52, 0] }, () => f.boite([0, 3, 20.4], [3, 5, 1], orange, 0));
      // Tube de carbone, bagues, passe-câble.
      tour(f, [0, 90, 0], [0, l - 22, 0], [[0, 12.6], [1, 12.6]], carbone, 18);
      for (const y of [98, l - 40]) tour(f, [0, y, 0], [0, y + 5, 0], [[0, 12.4], [0.15, 13.8], [1, 13.6]], alu, 18);
      cable(f, [[-13, 34, -12], [-16, 54, -20], [-12, 84, -23], [-6, 108, -14.4], [-3, 122, -12]], 2.6, gomme);
      // Bride moteur.
      coque(f, [{ y: l - 36, c: oct(14.4, 14.4, 5) }, { y: l - 34, c: oct(16, 16, 5) }, { y: l - 14, c: oct(18, 17, 5) }, { y: l, c: oct(20, 17, 6) }], noir, 2);
      for (const c of [-1, 1]) f.dans({ a: [c * 16.4, l - 26, 0], tourne: [0, c * 90, 0] }, () => vis(f, [0, 0, 0], 2.2, acier, joint, 1));

      f.dans({ a: [0, l, 0] }, () => {
        // Carter, stator, cloche ouverte par des ouïes, tête en bas.
        tour(f, [0, 0, -20], [0, 0, 20], [[0, 29], [0.16, 30.4], [0.42, 29.4], [0.6, 24], [0.86, 22.6], [1, 20]], noir, 26);
        tour(f, [0, 0, -26], [0, 0, -19], [[0, 26], [1, 26]], cuivre, 26); for (let i = 0; i < 9; i++) f.dans({ tourne: [0, 0, i * 40] }, () => f.boite([26, 0, -22], [1.4, 5, 5], sombre, 0));
        tour(f, [0, 0, -45], [0, 0, -23.6], [[0, 6], [0, 24], [0, 24], [0.16, 28.4], [0.26, 29.6], [0.26, 29.6], [0.92, 29.6], [0.92, 29.6], [1, 28.8], [1, 27]], cloche, 28);
        tour(f, [0, 0, -28.6], [0, 0, -26.6], [[0, 29.7], [0.5, 30.1], [1, 29.7]], alu, 28);
        for (let i = 0; i < 12; i++) f.dans({ tourne: [0, 0, i * 30] }, () => f.boite([29.5, 0, -35], [1, 5, 7], joint, 0));
        for (let i = 0; i < 6; i++) f.dans({ tourne: [0, 0, i * 60] }, () => { f.boite([16, 0, -45], [11, 4.4, 0.9], joint, 0); });
        // Moyeu et plateau d'hélice.
        tour(f, [0, 0, -69], [0, 0, -44], [[0, 0], [0, 10], [0, 10], [0.1, 13], [0.1, 13], [0.1, 24], [0.1, 24], [0.16, 25], [0.6, 25], [0.66, 24], [0.66, 24], [0.66, 11], [0.66, 11], [1, 10]], sombre, 21);
        tour(f, [0, 0, -69.6], [0, 0, -66], [[0, 13.4], [0, 16.4], [0, 16.4], [1, 16.8]], alu, 28); for (let i = 0; i < 4; i++) f.dans({ tourne: [0, 0, 45 + i * 90] }, () => dessous([20, 0, -66.4], 2.4)); dessous([0, 0, -68.8], 6);
        f.helice({ centre: [0, 0, -60], rayon: 266.7, corde: 40, pas: 17, sens: sens > 0 ? -1 : 1, tours: 2500, mat: pale, phase: sens > 0 ? 52 : -38 });

        // Mât : la grande antenne RTK devant, le dôme court derrière.
        const lampe = cote > 0 ? vert : rouge;
        if (sens > 0) {
          tour(f, [0, 0, -10], [0, 0, 15], [[0, 30], [0.75, 29], [0.93, 27.6], [1, 25], [1, 25], [1, 8]], noir, 26);   // embase du mât
          f.dans({ tourne: [90, 0, 0] }, () => {   // x reste, y local = haut, z local = vers le corps
            const m = (h: number, p: number, d = 0): Coin[] => [[-h, -p + d, 5], [h, -p + d, 5], [h * 0.8, p + d, 5], [-h * 0.8, p + d, 5]];
            coque(f, [{ y: 11, c: m(20, 19) }, { y: 30, c: m(20, 19, -2) }, { y: 56, c: m(17.6, 15, -5) }, { y: 60, c: m(17, 13, -7) }, { y: 116, c: m(13.6, 9.4, -9) }, { y: 120, c: m(12, 8, -9) }, { y: 121.4, c: m(9.6, 6, -9) }], sombre, 3);
            for (const y of [58]) coque(f, [{ y: y - 0.5, c: m(17.8, 14.6, -5.8) }, { y: y + 0.5, c: m(17.8, 14.6, -5.8) }], joint, 2);
          });
          f.dans({ a: [0, 19.6, 40], tourne: [-90 + 6, 0, 0] }, () => feu(17, 42, lampe));
          if (cote) f.feu([0, 27, 40], cote > 0 ? '#35e06a' : '#ff3b30');
        } else {
          tour(f, [0, 0, 14], [0, 0, 66], [[0, 22], [0.5, 21], [0.54, 21], [0.54, 21], [0.55, 24], [0.55, 24], [0.62, 24.6], [0.9, 21.4], [1, 17], [1, 17], [1, 0]], sombre, 21);
          for (let i = 0; i < 10; i++) f.dans({ tourne: [0, 0, i * 36] }, () => f.boite([21.4, 0, 38], [0.9, 7, 1.6], joint, 0));
          f.dans({ a: [0, 21.4, 25], tourne: [-90, 0, 0] }, () => feu(17, 24, lampe));
        }
      });
    });
  }

  /** Feu de position encastré, face à +z local. */
  function feu(l: number, h: number, m: number) {
    dalle(f, rect(0, 0, l, h, 4), [[-3, 0], [1.6, 0], [2.4, 0.8]], joint, 2); dalle(f, rect(0, 0, l - 4.6, h - 5, 3), [[0, 0], [2.4, 0], [3.4, 1.2]], m, 3);
    for (const s of [-1, 1]) f.boite([0, s * h * 0.17, 3.2], [l - 5, 0.8, 0.8], joint, 0);
  }

  /** Train d'atterrissage : rotule, tube oblique, traverse et embouts souples. */
  function jambe() {
    const h: V3 = [70, 0, -20], b: V3 = [181, 0, -261], d: V3 = [b[0] - h[0], 0, b[2] - h[2]], p = (t: number): V3 => [h[0] + d[0] * t, 0, h[2] + d[2] * t];
    coque(f, [{ y: -26, c: rect(68, -14, 26, 30, 7) }, { y: -24, c: rect(68, -14, 30, 34, 8) }, { y: 24, c: rect(68, -14, 30, 34, 8) }, { y: 26, c: rect(68, -14, 26, 30, 7) }], noir, 4);
    f.dans({ a: [84, 0, -12], tourne: [0, 90, 0] }, () => { for (const y of [-16, 16]) vis(f, [0, y, -1.4], 3, acier, joint, 1.4); });
    tour(f, p(0), p(0.24), [[0, 17], [0.3, 18.4], [0.3, 18.4], [0.34, 19.6], [0.62, 19.6], [0.66, 18], [0.66, 18], [0.94, 16.4], [1, 14.6], [1, 14.6], [1, 11]], sombre, 22);
    f.boite([p(0.13)[0] + 19, 0, p(0.13)[2] + 8], [5, 10, 14], noir, 1.4); f.boite([p(0.13)[0] + 21.6, 0, p(0.13)[2] + 9], [1.4, 3, 8], orange, 0);
    tour(f, p(0.2), p(0.9), [[0, 11.6], [1, 11.6]], carbone, 24);
    tour(f, p(0.82), p(0.985), [[0, 11.6], [0.04, 14], [0.5, 14.6], [1, 17]], sombre, 22);
    tour(f, [181, -146, -261], [181, 146, -261], [[0, 10.6], [1, 10.6]], carbone, 18);
    tour(f, [181, -27, -261], [181, 27, -261], [[0, 10.6], [0, 12.6], [0, 12.6], [0.08, 13.6], [0.92, 13.6], [1, 12.6], [1, 12.6], [1, 10.6]], sombre, 22);
    for (const s of [-1, 1]) {
      tour(f, [181, s * 112, -261], [181, s * 158, -261], [[0, 10.4], [0, 13], [0, 13], [0.1, 14], [0.7, 14], [0.86, 12.6], [0.96, 8], [1, 0]], gomme, 18);
      for (const y of [119, 128]) tour(f, [181, s * y - 1, -261], [181, s * y + 1, -261], [[0, 13.9], [1, 13.9]], joint, 20);
      dessous([181, s * 20, -274.4], 2);
    }
  }

  /** La charge : platine amortie, trois axes, tête LiDAR et sa caméra. */
  function charge() {
    // Platine et amortisseurs, sous le nez.
    f.symetrie(() => {
      for (const y of [100, 125]) { tour(f, [38, y, -34], [38, y, -48], [[0, 5], [0.2, 7.6], [0.5, 5.4], [0.8, 7.6], [1, 5]], gomme, 13); tour(f, [38, y, -36], [38, y, -30], [[0, 0], [0, 8.4], [0, 8.4], [1, 8.4]], sombre, 16); dessous([38, y, -53], 3.4); }
      f.tube([[18, 140, -50.6], [38, 158, -47], [52, 178, -38]], [4.2, 3.6, 3], sombre, 10, [1.5, 1]); f.revolution([51, 176, -39], [55, 183, -34], [[0, 3], [0.5, 4.6], [1, 2.6]], gomme, 12);
      cable(f, [[26, 104, -52], [34, 92, -56], [40, 74, -48], [38, 60, -33]], 2.2, joint, 4); cable(f, [[18, 100, -54], [22, 84, -62], [30, 66, -52], [31, 56, -33]], 1.7, gomme, 4);
    });
    dalle(f, plaque(), [[-53, 1], [-52.4, 0], [-48.6, 0], [-48, 1]], sombre, 4);
    // Raccord rapide et moteur de lacet.
    tour(f, [0, 124, -76], [0, 124, -52], [[0, 0], [0, 19], [0, 19], [0.06, 21], [0.36, 21], [0.36, 21], [0.38, 19.6], [0.44, 19.6], [0.44, 19.6], [0.46, 23.4], [0.76, 23.4], [0.76, 23.4], [0.8, 21], [1, 21]], sombre, 28);
    tour(f, [0, 124, -64.4], [0, 124, -62.6], [[0, 23.3], [0.3, 23.9], [0.7, 23.9], [1, 23.3]], alu, 28);
    for (let i = 0; i < 12; i++) f.dans({ a: [0, 124, -59.8], tourne: [0, 0, i * 30] }, () => f.boite([23.4, 0, 0], [1.2, 3, 4], joint, 0));
    f.boite([0, 147.6, -60], [2.6, 1.2, 4], rouge, 0);
    // Bras de lacet : il recule, descend, porte le moteur de roulis.
    const c = (y: number, z: number, ty: number, tz: number, l: number, e: number): V3[] => arrondi(rect(0, 0, l, e, Math.min(5, e * 0.4)), 3).map(([x, k]): V3 => [x, y + k * ty, z + k * tz]);
    f.loft([c(128, -76, 0, -1, 34, 13), c(104, -76, 0, -1, 34, 13), c(76, -80, 0.35, -0.94, 33, 13), c(58, -94, 0.86, -0.5, 32, 13), c(51, -114, 1, -0.1, 32, 12), c(50, -146, 1, 0, 32, 11), c(50, -168, 1, 0, 28, 11)], titane);
    tour(f, [0, 42, -158], [0, 66, -158], [[0, 0], [0, 17], [0, 17], [0.1, 18.4], [0.6, 18.4], [0.6, 18.4], [0.62, 17], [0.7, 17], [0.7, 17], [0.72, 18.4], [1, 18.4], [1, 0]], sombre, 24);
    arriere([0, 42.4, -158], () => { for (let i = 0; i < 4; i++) vis(f, [11 * Math.cos(i * 1.571 + 0.78), 11 * Math.sin(i * 1.571 + 0.78), 0], 2, acier, joint, 0.8); });
    // Fourche de roulis et moteurs de tangage.
    f.boite([0, 64, -158], [126, 9, 26], titane, 3);
    f.symetrie(() => {
      const u = (x: number, y: number, tx: number, ty: number, e: number, h: number): V3[] => arrondi(rect(0, 0, e, h, Math.min(4, e * 0.4)), 3).map(([k, z]): V3 => [x + k * tx, y + k * ty, -158 + z]);
      f.loft([u(56, 64, 0.1, 1, 9, 26), u(63, 66, 0.5, 0.87, 9, 26), u(68, 73, 0.95, 0.3, 9, 26), u(68.6, 90, 1, 0, 9, 27), u(68.6, 118, 1, 0, 9, 28)], titane);
      tour(f, [45, 120, -158], [77.5, 120, -158], [[0, 16], [0.5, 18.4], [0.5, 18.4], [0.54, 19.6], [0.84, 19.6], [0.84, 19.6], [0.88, 18.6], [0.96, 17], [1, 14], [1, 14], [1, 0]], sombre, 26);
      f.dans({ a: [77.4, 120, -158], tourne: [0, 90, 0] }, () => { dalle(f, rect(0, 0, 20, 9, 4), [[-2, 0], [0.1, 0], [0.4, 0.4]], titane, 4); });
      cable(f, [[60, 60, -146], [52, 58, -138], [40, 60, -134], [24, 58, -140]], 1.7, joint, 4);
    });

    // Tête : boîtier moulé, grande fenêtre laser, caméra dessous. Face avant à y = 178.
    f.dans({ a: [0, 124, -171] }, () => {
      const t = (g: number): Coin[] => [[-37 + g, -56 + g, 5], [37 - g, -56 + g, 5], [44 - g, -44, 5], [45 - g, 50, 7], [38 - g, 58 - g, 6], [-38 + g, 58 - g, 6], [-45 + g, 50, 7], [-44 + g, -44, 5]];
      coque(f, [{ y: -50, c: t(5) }, { y: -47, c: t(1.4) }, { y: -44, c: t(0) }, { y: 20, c: t(0) }], sombre, 4);
      coque(f, [{ y: 20, c: t(1.2) }, { y: 22, c: t(1.2) }], joint, 4);
      coque(f, [{ y: 21.6, c: t(0) }, { y: 49, c: t(0) }, { y: 51.4, c: t(1) }, { y: 52, c: t(2.4) }], titane, 4);
      avant([0, 52, 18], () => {   // fenêtre LiDAR
        dalle(f, rect(0, 0, 79, 66, 8), [[-1, 0], [1.4, 0], [2, 0.7]], titane, 4); dalle(f, rect(0, 0, 73, 60, 7), [[0, 0], [2.3, 0]], joint, 3); dalle(f, rect(0, 0, 70.6, 57.6, 6), [[0, 0], [2.6, 0], [3.3, 3], [3.9, 9], [4.3, 17], [4.4, 26]], laser, 3);
        for (const x of [-35.6, 35.6]) for (const y of [-29, 29]) { tour(f, [x, y, -1], [x, y, 3.2], [[0, 5.2], [0.8, 5], [1, 4], [1, 4], [1, 0]], titane, 16); vis(f, [x, y, 3], 2.6, acier, joint, 1); }
      });
      f.boite([0, 52.6, -20], [58, 1.4, 1.8], joint, 0);
      avant([0, 52, -38], () => {   // caméra RVB
        dalle(f, [[-37, -15, 5], [37, -15, 5], [37, 9, 4], [30, 16, 5], [-30, 16, 5], [-37, 9, 4]], [[-1, 0], [2.6, 0], [3.4, 0.9]], titane, 4);
        dalle(f, rect(12, 0, 30, 24, 4), [[1, 0], [5, 0], [5.6, 0.8]], sombre, 4); dalle(f, rect(12, 0, 26, 20, 2.6), [[2, 0], [5.9, 0]], joint, 4);
        for (const [x, y] of [[-31, 8], [31, 8], [-31, -9.6], [31, -9.6]] as V2[]) vis(f, [x, y, 3.2], 2.4, acier, joint, 1);
        for (let i = 0; i < 3; i++) f.boite([-15, -5 + i * 5, 3.5], [16, 1.4, 0.6], joint, 0);
      });
      objectif(f, [12, 59.4, -38], 9, 6, { ...optique, bague: acier });
      // Radiateurs, prises et vis des flancs.
      f.symetrie(() => { for (let i = 0; i < 9; i++) f.boite([44.4, 0, -40 + i * 4.4], [3.4, 42, 1.8], acier, 0); f.boite([44.6, 34, 30], [0.8, 20, 0.8], joint, 0); f.dans({ a: [45, 38, -30], tourne: [0, 90, 0] }, () => { vis(f, [0, 0, -0.4], 2.2, acier, joint, 1); vis(f, [-74, 0, -0.4], 2.2, acier, joint, 1); }); });
      for (let i = 0; i < 11; i++) f.boite([-25 + i * 5, -8, 58.4], [2, 46, 3], acier, 0);
      f.dans({ a: [0, 0, -56], tourne: [180, 0, 0] }, () => { dalle(f, rect(0, 6, 46, 44, 4), [[-1, 0], [0.6, 0], [1, 0.4]], noir, 4); for (const x of [-18, 18]) for (const y of [-10, 22]) vis(f, [x, y, 0.8], 2, acier, joint, 0.8); });
    });
    f.camera([12, 184, -209]); f.lidar([0, 180, -153]);
  }

  function plaque(): Coin[] { return [[-48, 89, 7], [48, 89, 7], [48, 134, 7], [28, 150, 8], [-28, 150, 8], [-48, 134, 7]]; }
  f.dans({ echelle: 0.001 }, () => f.feu([0, -44, 161], '#ffffff', true));
  return f.finir();
}

export const m350: Drone = { fiche, construire };
