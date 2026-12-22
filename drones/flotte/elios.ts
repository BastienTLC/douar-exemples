// Le drone d'intérieur en cage : il touche les parois et repart. Chiffres : fiche technique de l'Elios 3 dans la
// configuration avec LiDAR (Rev 6) et batterie standard. Le dessin est le nôtre : cage géodésique aplatie,
// ouverte devant la caméra, quatre hélices carénées, scanner sur le dos.

import type { Drone, V2, V3 } from '../types';
import { Forge } from './forge';
import { epurer, lisse, nappe, vis } from './noa';

const rad = (d: number) => (d * Math.PI) / 180;
const unit = (a: V3): V3 => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };
const mi = (a: V3, b: V3, t = 0.5): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const croix = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Une tige : anneaux [part du chemin, rayon], sans bouchons (ses bouts sont dans les nœuds). */
function tige(f: Forge, a: V3, b: V3, profil: V2[], mat: number, cotes = 6) {
  const d = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]), u = unit(croix(Math.abs(d[2]) > 0.8 ? [1, 0, 0] : [0, 0, 1], d)), v = croix(d, u);
  f.loft(profil.map(([t, r]) => { const c = mi(a, b, t); return Array.from({ length: cotes }, (_, i): V3 => { const w = (i / cotes) * 2 * Math.PI, x = r * Math.cos(w), y = r * Math.sin(w); return [c[0] + u[0] * x + v[0] * y, c[1] + u[1] * x + v[1] * y, c[2] + u[2] * x + v[2] * y]; }); }), mat, { bouts: false });
}

const R = 0.2385, H = 0.187;   // demi-axes de la cage, nœuds exclus : 48 × 38 cm hors tout
/** La sphère géodésique de fréquence 2 (42 nœuds), pointe en haut, écrasée ; ouverte devant la caméra. */
function cage() {
  const s: V3[] = [[0, 0, 1]], q = 1 / Math.sqrt(5), c = 2 / Math.sqrt(5);
  for (let k = 0; k < 5; k++) s.push([c * Math.cos(rad(90 + 72 * k)), c * Math.sin(rad(90 + 72 * k)), q]);
  for (let k = 0; k < 5; k++) s.push([c * Math.cos(rad(126 + 72 * k)), c * Math.sin(rad(126 + 72 * k)), -q]);
  s.push([0, 0, -1]);
  const faces: number[][] = [];
  for (let k = 0; k < 5; k++) { const a = 1 + k, b = 1 + ((k + 1) % 5), d = 6 + k, e = 6 + ((k + 1) % 5); faces.push([0, a, b], [a, d, b], [b, d, e], [11, e, d]); }
  const milieux = new Map<string, number>(), aretes = new Set<string>();
  const milieu = (a: number, b: number) => { const k = a < b ? `${a}-${b}` : `${b}-${a}`; if (!milieux.has(k)) milieux.set(k, s.push(unit(mi(s[a], s[b]))) - 1); return milieux.get(k)!; };
  const arete = (a: number, b: number) => aretes.add(a < b ? `${a}-${b}` : `${b}-${a}`);
  for (const [a, b, d] of faces) { const x = milieu(a, b), y = milieu(b, d), z = milieu(d, a); for (const [i, j] of [[a, x], [x, b], [b, y], [y, d], [d, z], [z, a], [x, y], [y, z], [z, x]]) arete(i, j); }
  // Le nœud de face saute, et la barre qui passerait devant l'objectif.
  const face = 1, devant = (p: V3) => p[1] > 0.9 && Math.abs(p[2]) < 0.01;
  const liens = [...aretes].map((k) => k.split('-').map(Number)).filter(([a, b]) => a !== face && b !== face && !(devant(s[a]) && devant(s[b])));
  return { noeuds: s.map((p): V3 => [p[0] * R, p[1] * R, p[2] * H]), normales: s.map((p) => unit([p[0] / R, p[1] / R, p[2] / H])), liens, face };
}

const CX = 0.1, CY = 0.088;    // centre de l'hélice avant droite
const HELICE = 0.0635;         // 5 pouces

export const elios: Drone = {
  fiche: {
    id: 'elios', nom: 'Flyability Elios 3', famille: 'cage',
    usage: 'Inspection au contact : cuves, tunnels, dessous de ponts ; se repère au LiDAR, sans GPS.',
    reference: { nom: 'Elios 3, LiDAR Ouster OS0-32 Rev 6', constructeur: 'Flyability', source: 'https://mfe-is.com/wp-content/uploads/2026/11/flyability-elios-3-technical-specifications.pdf' },
    // Pas de GNSS à bord : il se situe par son LiDAR (dérive publiée 0,5 %), l'écart en mètres est le nôtre.
    estimes: ['chargeUtile', 'accelMax', 'inclinaisonMax', 'puissanceStationnaire', 'trainee', 'camera', 'gnss'],
    envergure: 0.48, hauteur: 0.38,
    // Charge : 3,3 kg au plus, moins l'appareil avec LiDAR et les 480 g de plus de la grosse batterie.
    masse: 2.45, masseMax: 3.3, chargeUtile: 0.37,
    batterie: 99.2, autonomie: 9.17,
    // 2 m/s en mode assisté rapide, 7 en mode sport ; tenue au vent en mode sport.
    vitesseCroisiere: 2, vitesseMax: 7, vitesseMin: 0, monteeMax: 2, descenteMax: 2,
    accelMax: 3, inclinaisonMax: 25, ventMax: 7, rayonVirage: 0,
    puissanceStationnaire: 649, trainee: 0.045,
    // Capteur 1/2,3 pouce : dimensions usuelles de ce format. Le constructeur donne 119° de champ en photo (grand angle à forte distorsion).
    camera: { nom: 'Caméra 4K, 12 Mpx, 2,71 mm', focale: 2.71, capteurL: 6.17, capteurH: 4.63, pixelsL: 4000, pixelsH: 3000 },
    lidar: { nom: 'Ouster OS0-32 (Rev 6)', portee: 45, canaux: 32, champH: 360, champV: [-45, 45], pointsParSeconde: 655360 },
    gnss: { horizontale: 0.3, verticale: 0.3, rtk: false },
    // Bruit publié : 83 dB(A) avec le LiDAR, mais sans la distance de mesure.
    classe: null, bruit: null,
  },
  construire() {
    const f = new Forge();
    const carbone = f.materiau({ couleur: '#262a2e', metal: 0.2, rugosite: 0.36, carbone: true });
    const jonc = f.materiau({ couleur: '#3a4046', metal: 0.35, rugosite: 0.38 });
    const pale = f.materiau({ couleur: '#2b2f33', metal: 0, rugosite: 0.4 });
    const noir = f.materiau({ couleur: '#181b1e', metal: 0, rugosite: 0.5 });
    const coque = f.materiau({ couleur: '#24282c', metal: 0.1, rugosite: 0.34 });
    const gomme = f.materiau({ couleur: '#101213', metal: 0, rugosite: 0.85 });
    const alu = f.materiau({ couleur: '#c3c9ce', metal: 1, rugosite: 0.26 });
    const fonce = f.materiau({ couleur: '#53595f', metal: 1, rugosite: 0.36 });
    const acier = f.materiau({ couleur: '#8a9095', metal: 1, rugosite: 0.24 });
    const orange = f.materiau({ couleur: '#ff5a1c', metal: 0, rugosite: 0.32 });
    const cuivre = f.materiau({ couleur: '#c4682c', metal: 1, rugosite: 0.35 });
    const verre = f.materiau({ couleur: '#070a10', metal: 0.5, rugosite: 0.07 });
    const led = f.materiau({ couleur: '#fff3dc', metal: 0, rugosite: 0.3, emission: 3 });
    const rouge = f.materiau({ couleur: '#ff3b30', metal: 0, rugosite: 0.25, emission: 1.6 });
    const vert = f.materiau({ couleur: '#35e06a', metal: 0, rugosite: 0.25, emission: 1.6 });
    const or = f.materiau({ couleur: '#d9a842', metal: 1, rugosite: 0.28 });

    // ------------------------------------------------ la cage
    const { noeuds, normales, liens, face } = cage();
    for (const [i, j] of liens) {
      const a = noeuds[i], b = noeuds[j], l = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      tige(f, a, b, [[0.004 / l, 0.0015], [1 - 0.004 / l, 0.0015]], jonc);
      // Manchons souples aux deux bouts.
      for (const [p, q] of [[a, b], [b, a]]) tige(f, p, q, [[0.002 / l, 0.0031], [0.011 / l, 0.0029], [0.0165 / l, 0.0019], [0.0168 / l, 0.0014]], gomme);
    }
    noeuds.forEach((p, i) => {
      if (i === face) return;
      const n = normales[i], q = (k: number) => p.map((v, a) => v + n[a] * k) as V3;
      f.revolution(q(-0.0035), q(0.0029), [[0, 0.0045], [0.25, 0.0062], [0.7, 0.0062], [0.93, 0.0045], [1, 0.0022]], gomme, 10);
    });
    // Deux patins de carbone sous la cage, et leurs quatre tampons.
    for (const [cote, xs] of [[1, 1], [-1, 1]]) {
      const y = (v: number) => v * cote, demi: V3[] = cote > 0
        ? [[0.1254 * xs, y(0.1726), -0.0836], [0.101, y(0.130), -0.131], [0.070, y(0.082), -0.166], [0.038, y(0.05), -0.1835], [0, y(0.046), -0.1845]]
        : [[0.2029, y(0.0659), -0.0836], [0.160, y(0.066), -0.126], [0.104, y(0.061), -0.161], [0.045, y(0.051), -0.1835], [0, y(0.046), -0.1845]];
      const arc = lisse<V3>([...demi, ...demi.slice(0, -1).reverse().map(([a, b, c]): V3 => [-a, b, c])], 4);
      f.tube(arc, 0.0058, carbone, 8, [1, 0.24]);
      for (const s of [-1, 1]) {
        f.cylindre([s * 0.034, y(0.0495), -0.1905], [s * 0.034, y(0.0495), -0.181], 0.0062, gomme, 12);
        const b = demi[0]; f.galet([s * b[0], b[1], b[2]], [0.014, 0.014, 0.012], gomme, 0.7, 10);
      }
    }

    // ------------------------------------------------ carénages, moteurs, hélices
    // Une pièce creuse de révolution : contour [rayon, hauteur] parcouru dehors en montant, dedans en descendant.
    const bague = (x: number, y: number, profil: V2[], mat: number, n: number) => {
      const anneaux = new Map<string, V3[]>();
      nappe(f, profil.map(([r, z]) => { const k = `${r},${z}`; if (!anneaux.has(k)) anneaux.set(k, Array.from({ length: n }, (_, i): V3 => { const w = (i / n) * 2 * Math.PI; return [x + r * Math.cos(w), y + r * Math.sin(w), z]; })); return anneaux.get(k)!; }), mat, false);
    };
    f.symetrie((cote) => {
      for (const av of [1, -1]) {
        const y = CY * av;
        bague(CX, y, [[0.0668, -0.028], [0.0716, -0.028], [0.0716, -0.028], [0.0722, -0.012], [0.0735, 0.006], [0.0742, 0.0125], [0.0736, 0.0162], [0.0718, 0.0178], [0.0698, 0.0168], [0.0682, 0.0135], [0.0668, 0.006], [0.0668, -0.028], [0.0668, -0.028]], carbone, 52);
        // Jonc de caoutchouc sur la lèvre, là où le carénage peut frotter.
        bague(CX, y, [[0.0728, 0.0058], [0.0750, 0.0068], [0.0756, 0.0090], [0.0750, 0.0112], [0.0733, 0.0125]], gomme, 52);

        f.dans({ a: [CX, y, 0] }, () => {
          // Moteur suspendu au-dessus de l'hélice.
          f.cylindre([0, 0, 0.031], [0, 0, 0.020], 0.0145, fonce, 22);
          for (let i = 0; i < 9; i++) f.dans({ tourne: [0, 0, i * 40] }, () => f.boite([0.0105, 0, 0.0185], [0.006, 0.0042, 0.006], cuivre, 0));
          f.revolution([0, 0, 0.0205], [0, 0, 0.0045], [[0, 0.0128], [0, 0.0148], [0, 0.0148], [0.12, 0.0152], [0.72, 0.0152], [0.72, 0.0152], [1, 0.0105]], fonce, 28);
          f.revolution([0, 0, 0.0178], [0, 0, 0.0158], [[0, 0.0152], [0, 0.0156], [0, 0.0156], [1, 0.0156], [1, 0.0156], [1, 0.0152]], orange, 28);
          for (let i = 0; i < 6; i++) f.dans({ tourne: [0, 0, i * 60] }, () => f.boite([0.0085, 0, 0.0052], [0.0055, 0.0032, 0.0022], gomme, 0));
          // Le capuchon et sa visserie.
          f.revolution([0, 0, 0.0285], [0, 0, 0.047], [[0, 0.0165], [0.1, 0.0185], [0.45, 0.0185], [0.45, 0.0185], [0.8, 0.0150], [0.8, 0.0150], [0.92, 0.0118], [1, 0.0065]], coque, 26);
          for (let i = 0; i < 3; i++) { const w = rad(30 + i * 120); vis(f, [0.0128 * Math.cos(w), 0.0128 * Math.sin(w), 0.0435], [0, 0, 1], 0.0016, acier); }
          f.helice({ centre: [0, 0, -0.001], rayon: HELICE, pales: 3, corde: 0.0205, pas: 32, sens: av > 0 ? -1 : 1, tours: 16500, mat: pale, phase: av > 0 ? 20 : 65 });
          f.revolution([0, 0, 0.0055], [0, 0, -0.0085], [[0, 0.0078], [0.55, 0.0078], [0.8, 0.0062], [1, 0.0022]], noir, 18);
        });
        // Trois bras portent chaque moteur : un vers le corps, deux vers la lèvre du carénage.
        f.tube(lisse<V3>([[0.016, y * 0.66, 0.020], [0.046, y * 0.83, 0.0365], [0.075, y * 0.94, 0.0385], [CX, y, 0.0375]], 3), [...Array(9).fill(0.0088), 0.0075], coque, 10, [1.15, 0.62]);
        for (const a of av > 0 ? [100, 12] : [-100, -12]) {
          const c = Math.cos(rad(a)), s = Math.sin(rad(a)), p = (r: number, z: number): V3 => [CX + r * c, y + r * s, z];
          f.tube(lisse<V3>([p(0.008, 0.0385), p(0.032, 0.0395), p(0.056, 0.0345), p(0.069, 0.024), p(0.0725, 0.0125)], 3), [0.0056, 0.0056, 0.0056, 0.0054, 0.0052, 0.005, 0.0049, 0.0048, 0.0047, 0.0046, 0.0045, 0.0044, 0.0043], noir, 10, [1, 0.8]);
          f.galet(p(0.0737, 0.0115), [0.012, 0.012, 0.013], noir, 0.7, 10);
          vis(f, p(0.0735, 0.0178), [0, 0, 1], 0.0019, acier);
        }
        // Embase du bras, fondue dans le corps.
        f.galet([0.0335, y * 0.755, 0.0295], [0.034, 0.027, 0.0205], coque, 0.8, 16);
        for (const d of [-0.0088, 0.0088]) vis(f, [0.0375, y * 0.76 + d, 0.0368], [0.2, 0, 0.98], 0.0014, acier);
        // Phases du moteur, le long du bras.
        for (const d of [-0.0028, 0, 0.0028]) f.tube(lisse<V3>([[0.018, y * 0.68 + d, 0.0280], [0.050, y * 0.85 + d, 0.0435], [0.076, y * 0.945 + d, 0.0445], [0.090, y * 0.985 + d, 0.0400]], 3), 0.0011, d ? gomme : orange, 5);
        // Attache souple du carénage à la cage.
        const n: V3 = [R * Math.cos(rad(36)), R * Math.sin(rad(36)) * av, 0], w = rad(36) * av, b: V3 = [CX + 0.0705 * Math.cos(w), y + 0.0705 * Math.sin(w), -0.002];
        f.tube([b, mi(b, n, 0.3)], [0.0075, 0.0052], fonce, 12);
        for (let i = 0; i < 4; i++) { const m = mi(b, n, 0.32 + i * 0.12), e = mi(b, n, 0.40 + i * 0.12); f.cylindre(m, e, 0.0062 - i * 0.0004, gomme, 12, 0.3); }
        tige(f, b, n, [[0.1, 0.0034], [1, 0.0034]], acier, 8);
        f.galet(n, [0.015, 0.015, 0.017], gomme, 0.75, 12);
      }
      // Longeron entre carénage avant et arrière, avec sa caméra de côté et son feu.
      f.tube([[0.1605, 0.0465, -0.004], [0.1605, 0.022, -0.004], [0.1605, -0.022, -0.004], [0.1605, -0.0465, -0.004]], 0.0055, coque, 10, [1, 1.3]);
      f.boite([0.157, 0, -0.004], [0.02, 0.034, 0.024], noir, 0.003);
      f.cylindre([0.164, 0.006, -0.004], [0.1695, 0.006, -0.004], 0.0058, fonce, 16); f.cylindre([0.166, 0.006, -0.004], [0.1702, 0.006, -0.004], 0.0043, verre, 16);
      f.boite([0.1668, -0.0095, -0.004], [0.003, 0.007, 0.014], cote > 0 ? vert : rouge, 0.0008);
      f.feu([0.172, -0.0095, -0.004], cote > 0 ? '#35e06a' : '#ff3b30');
      for (const y of [-0.013, 0.013]) vis(f, [0.157, y, 0.008], [0, 0, 1], 0.0017, acier);
      // Antenne fouet, à l'arrière.
      f.cylindre([0.150, -0.139, 0.008], [0.1515, -0.1405, 0.022], 0.0052, noir, 12);
      f.tube([[0.1512, -0.140, 0.020], [0.1545, -0.143, 0.045], [0.157, -0.1455, 0.066]], [0.0026, 0.0018, 0.0011], gomme, 8);

      // Rampe de projecteurs, en arc devant le carénage.
      const arc = (a: number, r: number, z: number): V3 => [CX + r * Math.cos(rad(a)), CY + r * Math.sin(rad(a)), z];
      const coupe = (a: number, k: number): V3[] => Array.from({ length: 14 }, (_, i) => { const w = (i / 14) * 2 * Math.PI, e = (v: number) => Math.sign(v) * Math.abs(v) ** 0.55; return arc(a, 0.0815 + 0.0068 * k * e(Math.cos(w)), 0.001 - 0.0125 * k * e(Math.sin(w))); });
      const c0 = coupe(136, 0.9), c1 = coupe(135, 1), c2 = coupe(63, 1), c3 = coupe(61, 0.82);
      nappe(f, [c3, c2, c2, ...[75, 87, 99, 111, 123].map((a) => coupe(a, 1)), c1, c1, c0], noir);
      for (const m of [78, 112]) {
        // Un module : cadre d'aluminium et huit diodes sur deux rangs.
        const g = (a: number, k: number): V3[] => Array.from({ length: 12 }, (_, i) => { const w = (i / 12) * 2 * Math.PI, e = (v: number) => Math.sign(v) * Math.abs(v) ** 0.45; return arc(a, 0.0818 + 0.0077 * k * e(Math.cos(w)), 0.001 - 0.0134 * k * e(Math.sin(w))); });
        const g0 = g(m - 13.5, 0.94), g1 = g(m - 12.8, 1), g2 = g(m + 12.8, 1), g3 = g(m + 13.5, 0.94);
        nappe(f, [g0, g1, g1, g(m - 6, 1), g(m, 1), g(m + 6, 1), g2, g2, g3], fonce);
        for (let i = 0; i < 4; i++) for (const z of [-0.0045, 0.0065]) {
          const a = m - 8.4 + i * 5.6;
          f.dans({ a: arc(a, 0.0893, z), tourne: [0, 0, a] }, () => { f.boite([0, 0, 0], [0.0022, 0.0066, 0.0078], alu, 0.0005); f.boite([0.0009, 0, 0], [0.0016, 0.0048, 0.0058], led, 0); });
        }
      }
      f.feu(arc(95, 0.096, 0.001), '#fff3dc');
      // Oreille qui porte la nacelle, et le bras rond du projecteur vers le moteur.
      f.boite([0.0395, 0.161, 0.001], [0.022, 0.034, 0.03], noir, 0.004);
      f.cylindre([0.0275, 0.176, 0.001], [0.0445, 0.176, 0.001], 0.0145, coque, 24);
      f.cylindre([0.044, 0.176, 0.001], [0.0465, 0.176, 0.001], 0.0095, fonce, 20);
      for (let i = 0; i < 4; i++) { const w = rad(45 + 90 * i); vis(f, [0.0464, 0.176 + 0.0065 * Math.cos(w), 0.001 + 0.0065 * Math.sin(w)], [1, 0, 0], 0.0013, acier); }
    });

    // ------------------------------------------------ le corps, taille de guêpe entre les carénages
    const L: [number, number, number, number][] = [[0.158, 0.003, 0.052, 0.024], [0.150, 0.004, 0.060, 0.032], [0.122, 0.008, 0.062, 0.042], [0.088, 0.012, 0.056, 0.048], [0.042, 0.015, 0.078, 0.054], [0.0, 0.017, 0.106, 0.058], [-0.042, 0.016, 0.080, 0.058], [-0.088, 0.014, 0.056, 0.056], [-0.125, 0.011, 0.066, 0.050], [-0.158, 0.006, 0.062, 0.040], [-0.168, 0.004, 0.050, 0.028]];
    // De l'arrière vers l'avant : l'anneau tourne de z vers x.
    const tranche = ([y, z, w, h]: number[]): V3[] => Array.from({ length: 26 }, (_, i) => { const a = (i / 26) * 2 * Math.PI, e = (v: number) => Math.sign(v) * Math.abs(v) ** 0.6; return [(w / 2) * e(Math.sin(a)), y, z + (h / 2) * e(Math.cos(a))]; });
    f.loft(lisse([...L].reverse(), 3).map(tranche), coque);
    // Plaque dorsale en carbone, ses vis, le verrou de batterie.
    f.prisme([[0.03, -0.03], [0.034, 0.0], [0.026, 0.045], [0.016, 0.07], [-0.016, 0.07], [-0.026, 0.045], [-0.034, 0.0], [-0.03, -0.03]], 0.036, 0.0475, carbone);
    for (const [x, y] of [[0.025, -0.024], [-0.025, -0.024], [0.0205, 0.044], [-0.0205, 0.044]]) vis(f, [x, y, 0.0475], [0, 0, 1], 0.0019, acier);
    f.boite([0, 0.026, 0.0482], [0.017, 0.020, 0.006], orange, 0.0014);
    for (let i = 0; i < 3; i++) f.boite([0, 0.020 + i * 0.006, 0.0514], [0.012, 0.0018, 0.0012], gomme, 0);
    f.revolution([0, 0.0555, 0.046], [0, 0.0555, 0.0535], [[0, 0.0055], [0.4, 0.0055], [0.4, 0.0055], [0.8, 0.0042], [1, 0.0018]], verre, 14);
    f.feu([0, 0.0555, 0.055], '#ffffff', true);

    // La batterie, glissée dessous par l'arrière ; sa poignée.
    f.boite([0, -0.012, -0.044], [0.063, 0.186, 0.055], noir, 0.009);
    for (const y of [-0.075, -0.04, -0.005, 0.03]) f.symetrie(() => f.boite([0.0315, y, -0.044], [0.0026, 0.007, 0.036], gomme, 0.0008));
    f.boite([0, -0.106, -0.043], [0.05, 0.006, 0.042], coque, 0.002);
    f.tube([[-0.017, -0.107, -0.034], [-0.017, -0.119, -0.036], [0.017, -0.119, -0.036], [0.017, -0.107, -0.034]], 0.0032, orange, 10);
    for (let i = 0; i < 4; i++) f.boite([-0.0105 + i * 0.007, -0.1092, -0.055], [0.0042, 0.0016, 0.0022], led, 0);
    // Sous le ventre : caméra de navigation et télémètre.
    f.boite([0, 0.055, -0.0725], [0.036, 0.03, 0.005], coque, 0.0015);
    f.cylindre([-0.008, 0.055, -0.073], [-0.008, 0.055, -0.0785], 0.0062, fonce, 18); f.cylindre([-0.008, 0.055, -0.075], [-0.008, 0.055, -0.0792], 0.0045, verre, 18);
    for (const y of [0.0505, 0.0595]) f.cylindre([0.009, y, -0.074], [0.009, y, -0.0762], 0.0033, verre, 14);
    for (const x of [-0.0145, 0.0145]) for (const y of [0.0445, 0.0655]) vis(f, [x, y, -0.075], [0, 0, -1], 0.0014, acier);

    // ------------------------------------------------ la nacelle : photo, thermique, télémètre
    f.dans({ a: [0, 0.176, 0.001], tourne: [0, 0, 0] }, () => {
      f.boite([0, 0.0015, 0], [0.0555, 0.034, 0.034], orange, 0.0045);
      f.boite([0, 0.0185, 0], [0.047, 0.0024, 0.0275], noir, 0.001);
      f.revolution([-0.0095, 0.0185, 0.001], [-0.0095, 0.0255, 0.001], [[0, 0.0112], [0.7, 0.0108], [0.7, 0.0108], [1, 0.0095], [1, 0.0095], [1, 0.008]], fonce, 28);
      f.galet([-0.0095, 0.0245, 0.001], [0.0155, 0.0065, 0.0155], verre, 1, 20);
      f.cylindre([0.0115, 0.0185, 0.0065], [0.0115, 0.0222, 0.0065], 0.0056, fonce, 20); f.cylindre([0.0115, 0.0205, 0.0065], [0.0115, 0.0228, 0.0065], 0.0041, verre, 18);
      f.boite([0.0115, 0.0195, -0.0065], [0.0125, 0.0024, 0.0065], verre, 0.0006);
      for (const x of [-0.0205, 0.0205]) for (const z of [-0.0108, 0.0108]) vis(f, [x, 0.0196, z], [0, 1, 0], 0.0013, acier);
      for (let i = 0; i < 5; i++) f.boite([0, -0.008 + i * 0.0045, 0.0172], [0.036, 0.0018, 0.0014], gomme, 0);
    });
    f.camera([-0.0095, 0.203, 0.002]);

    // ------------------------------------------------ le LiDAR, sur le dos, un peu basculé vers l'arrière
    f.dans({ a: [0, -0.078, 0.036], tourne: [9, 0, 0] }, () => {
      // Le berceau qui l'amortit.
      const S = (k: number, z: number): V3[] => Array.from({ length: 30 }, (_, i) => { const w = (i / 30) * 2 * Math.PI, e = (v: number) => Math.sign(v) * Math.abs(v) ** 0.8; return [k * 0.040 * e(Math.cos(w)), k * 0.043 * e(Math.sin(w)), z]; });
      const s0 = S(0.92, -0.012), s1 = S(1.02, 0.006), s2 = S(1.0, 0.0135);
      nappe(f, [s0, s1, s1, s2], noir);
      for (let i = 0; i < 4; i++) { const w = rad(45 + 90 * i), x = 0.0415 * Math.cos(w), y = 0.0425 * Math.sin(w); f.cylindre([x, y, -0.002], [x, y, 0.012], 0.0058, gomme, 12); vis(f, [x, y, 0.012], [0, 0, 1], 0.0024, acier); }
      const z = 0.0125;
      f.cylindre([0, 0, z], [0, 0, z + 0.0235], 0.0385, alu, 40, 0.03);
      for (let i = 0; i < 40; i++) f.dans({ tourne: [0, 0, i * 9] }, () => f.boite([0.0398, 0, z + 0.0125], [0.0055, 0.0026, 0.0185], alu, 0.0006));
      f.cylindre([0, 0, z + 0.0225], [0, 0, z + 0.0265], 0.0425, alu, 48);
      f.revolution([0, 0, z + 0.026], [0, 0, z + 0.0555], [[0, 0.0412], [0.5, 0.0408], [1, 0.0398]], verre, 48);
      f.revolution([0, 0, z + 0.0550], [0, 0, z + 0.0685], [[0, 0.0385], [0, 0.0425], [0, 0.0425], [0.5, 0.0425], [0.5, 0.0425], [0.8, 0.0385], [1, 0.030]], alu, 48);
      for (let i = 0; i < 4; i++) { const w = rad(45 + 90 * i); vis(f, [0.024 * Math.cos(w), 0.024 * Math.sin(w), z + 0.0685], [0, 0, 1], 0.0019, acier); }
      f.cylindre([0, 0, z + 0.068], [0, 0, z + 0.0692], 0.012, fonce, 24);
      f.lidar([0, 0, z + 0.041]);
    });
    // Son câble, du berceau vers l'arrière du corps.
    f.tube(lisse<V3>([[0.012, -0.118, 0.040], [0.012, -0.136, 0.046], [0.010, -0.150, 0.038], [0.008, -0.153, 0.020]], 4), 0.0028, gomme, 8);
    f.cylindre([0.012, -0.115, 0.039], [0.012, -0.124, 0.0415], 0.0046, or, 12);
    // Arrière : trappe et prise.
    f.boite([0, -0.1665, 0.004], [0.036, 0.007, 0.018], noir, 0.0015);
    f.boite([-0.007, -0.1698, 0.004], [0.0095, 0.002, 0.0038], fonce, 0.0006); f.boite([0.009, -0.1698, 0.004], [0.006, 0.0018, 0.006], orange, 0.0008);
    return epurer(f.finir());
  },
};
