// L'hexacoptère de levage et son scanner. Chiffres : fiche constructeur du Noa de moins de 25 kg (V1.1, octobre
// 2025), quatre batteries de 23 Ah et 2 kg emportés : le Surveyor Ultra (0,98 kg nu), sa batterie, son module
// photo et leur support. Le dessin est le nôtre : hélices sous les bras, moteurs à l'abri de la pluie.

import type { Drone, Maillage, V2, V3 } from '../types';
import { Forge } from './forge';

/** Une courbe lisse (Catmull-Rom) par des points de toute dimension, `n` pas par intervalle. */
export function lisse<T extends number[]>(p: T[], n = 5): T[] {
  const s: T[] = [];
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(p.length - 1, i + 2)];
    for (let k = 0; k < n; k++) {
      const t = k / n;
      s.push(b.map((_, j) => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t ** 3)) as T);
    }
  }
  return [...s, p[p.length - 1]];
}

/** Une vis à tête hexagonale en `p`, tournée vers `dir` (unitaire) : seize triangles, elles sont nombreuses. */
export function vis(f: Forge, p: V3, dir: V3, r: number, mat: number, haut = r * 0.9) {
  const [x, y, z] = dir, l = Math.hypot(x, y), u: V3 = l > 0.1 ? [-y / l, x / l, 0] : [1, 0, 0], v: V3 = [y * u[2] - z * u[1], z * u[0] - x * u[2], x * u[1] - y * u[0]];
  const q = (i: number, k: number) => { const w = (i * Math.PI) / 3; return p.map((c, a) => c + r * (Math.cos(w) * u[a] + Math.sin(w) * v[a]) + dir[a] * k) as V3; };
  for (let i = 0; i < 6; i++) f.plat([q(i, -haut), q(i + 1, -haut), q(i + 1, haut), q(i, haut)], mat);
  f.plat([0, 1, 2, 3, 4, 5].map((i) => q(i, haut)), mat);
}

/** Une nappe coupée aux anneaux répétés (deux fois le même objet) : l'arête y reste vive. */
export function nappe(f: Forge, anneaux: V3[][], mat: number, bouts = true) {
  let lot: V3[][] = [];
  const vider = () => { if (lot.length > 1) f.loft(lot, mat, { bouts: false }); };
  anneaux.forEach((a, i) => { if (i && a === anneaux[i - 1]) { vider(); lot = []; } lot.push(a); });
  vider();
  if (bouts) for (const a of [anneaux[0], anneaux[anneaux.length - 1]]) {
    // Le bouchon : tourné vers l'extérieur, donc à l'envers au départ.
    f.plat(a === anneaux[0] ? [...a].reverse() : a, mat);
  }
}

/** Retire les faces d'aire nulle (celles que laissent les bouchons des révolutions) et recale les hélices. */
export function epurer(m: Maillage): Maillage {
  const { positions: p, indices: x } = m, garde: number[] = [], rang = new Uint32Array(x.length + 1);
  for (let i = 0; i < x.length; i += 3) {
    rang[i] = garde.length;
    const [a, b, c] = [x[i] * 3, x[i + 1] * 3, x[i + 2] * 3], u = [0, 1, 2].map((k) => p[b + k] - p[a + k]), v = [0, 1, 2].map((k) => p[c + k] - p[a + k]);
    if (Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) > 1e-11) garde.push(x[i], x[i + 1], x[i + 2]);
  }
  rang[x.length] = garde.length;
  return { ...m, indices: new Uint32Array(garde), rotors: m.rotors.map((r) => ({ ...r, debut: rang[r.debut], nombre: rang[r.debut + r.nombre] - rang[r.debut] })) };
}

const puiss = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e;
const rad = (d: number) => (d * Math.PI) / 180;

/** Le contour du fuselage vu du dessus : un octogone allongé aux angles arrondis, plus étroit à l'arrière. */
const OCTO: V2[] = [[0.208, -0.120], [0.212, 0.118], [0.118, 0.252], [-0.118, 0.252], [-0.212, 0.118], [-0.208, -0.120], [-0.122, -0.250], [0.122, -0.250]];
function contour(k: number, z: number, avant = 0, arrondi = 0.028): V3[] {
  const o: V3[] = [];
  OCTO.forEach((p, i) => {
    const a = OCTO[(i + 7) % 8], b = OCTO[(i + 1) % 8], vers = (q: V2): V2 => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]); return [p[0] + ((q[0] - p[0]) * arrondi) / l, p[1] + ((q[1] - p[1]) * arrondi) / l]; };
    const d = vers(a), e = vers(b);
    for (let j = 0; j <= 4; j++) {
      const t = j / 4, x = (1 - t) ** 2 * d[0] + 2 * t * (1 - t) * p[0] + t * t * e[0], y = (1 - t) ** 2 * d[1] + 2 * t * (1 - t) * p[1] + t * t * e[1];
      o.push([x * k, y * k - avant * (y > 0 ? y / 0.25 : 0), z]);
    }
  });
  return o;
}

/** Un bras : rayon depuis le centre, hauteur de l'axe, largeur, épaisseur. Il sort bas, monte l'épaule et file vers le moteur. */
const BRAS: [number, number, number, number][] = [
  [0.150, 0.004, 0.118, 0.046], [0.225, 0.004, 0.116, 0.050], [0.275, 0.010, 0.112, 0.056], [0.322, 0.036, 0.108, 0.060], [0.368, 0.062, 0.106, 0.054],
  [0.425, 0.069, 0.102, 0.046], [0.550, 0.061, 0.090, 0.040], [0.690, 0.049, 0.084, 0.035], [0.775, 0.042, 0.096, 0.032], [0.825, 0.0385, 0.118, 0.031],
  [0.862, 0.0365, 0.124, 0.030], [0.892, 0.035, 0.114, 0.027], [0.912, 0.034, 0.086, 0.021], [0.923, 0.0335, 0.046, 0.012], [0.926, 0.0335, 0.012, 0.003],
];
const MOTEUR = 0.855, RAYON = 0.361;

/** Coupe du bras, perpendiculaire à son axe ; `de` et `a` en tours, `marge` l'épaissit. */
function coupe(s: number[], pente: V2, de: number, a: number, n: number, marge = 0): V3[] {
  return Array.from({ length: n }, (_, i) => {
    const w = (de + ((a - de) * i) / (n - 1)) * 2 * Math.PI, u = (s[2] / 2 + marge) * puiss(Math.cos(w), 0.55), v = (s[3] / 2 + marge) * puiss(Math.sin(w), 0.62);
    return [s[0] - pente[1] * v, u, s[1] + pente[0] * v];
  });
}

export const noa: Drone = {
  fiche: {
    id: 'noa', nom: 'Acecore Noa', famille: 'multirotor',
    usage: 'Levage lourd : relevé LiDAR de grandes surfaces, scanner YellowScan Surveyor Ultra sous le ventre.',
    reference: { nom: 'Noa <25 kg, LiDAR YellowScan Surveyor Ultra', constructeur: 'Acecore Technologies', source: 'https://www.unmannedsystemstechnology.com/wp-content/uploads/2019/10/NOA-25kg-Specsheet.pdf' },
    estimes: ['masse', 'batterie', 'accelMax', 'descenteMax', 'puissanceStationnaire', 'trainee', 'camera', 'lidar'],
    envergure: 2.44, hauteur: 0.86,
    // 11,8 à vide + 2 emportés + 9,9 de batteries : ce qui reste sous 24,9 kg quand la fiche borne la charge à 3,2 kg.
    masse: 23.7, masseMax: 24.9, chargeUtile: 7.9,
    // 4 × 23 Ah en 6S, à 3,7 V par élément. 49 min à 2 kg : lu sur la courbe du constructeur.
    batterie: 2042, autonomie: 49,
    vitesseCroisiere: 10, vitesseMax: 23.6, vitesseMin: 0,
    // Descente : réglable jusqu'à 15 m/s d'après la fiche ; 4 m/s est la valeur courante de la version précédente.
    monteeMax: 5, descenteMax: 4,
    accelMax: 4, inclinaisonMax: 45, ventMax: 14.9, rayonVirage: 0,
    // Les 49 min laissent 10 % de batterie : 0,9 × 2042 × 60 / 49.
    puissanceStationnaire: 2250, trainee: 0.22,
    // Module photo en option : chiffres d'un revendeur (Volatus), pas du constructeur.
    camera: { nom: 'Module photo 20 Mpx, 16 mm', focale: 16, capteurL: 23.2, capteurH: 15.4, pixelsL: 5456, pixelsH: 3632 },
    // Portée sur une cible sombre (10 %) ; 300 m au mieux. L'axe de rotation est couché vers l'avant : 360° en travers du vol.
    // YellowScan publie 40,3° de champ entre canaux ; le partage haut / bas est celui du capteur Hesai, à confirmer.
    lidar: { nom: 'YellowScan Surveyor Ultra (Hesai XT32M2X)', portee: 140, canaux: 32, champH: 360, champV: [-20.8, 19.5], pointsParSeconde: 640000 },
    gnss: { horizontale: 0.05, verticale: 0.05, rtk: true },
    classe: null, bruit: null,
  },
  construire() {
    const f = new Forge();
    const carbone = f.materiau({ couleur: '#23272b', metal: 0.2, rugosite: 0.36, carbone: true });
    const pale = f.materiau({ couleur: '#1c1f22', metal: 0.1, rugosite: 0.45, carbone: true });
    const blanc = f.materiau({ couleur: '#dcdcd6', metal: 0, rugosite: 0.34 });
    const noir = f.materiau({ couleur: '#15181a', metal: 0, rugosite: 0.55 });
    const gomme = f.materiau({ couleur: '#0c0d0e', metal: 0, rugosite: 0.92 });
    const alu = f.materiau({ couleur: '#b4bbc1', metal: 1, rugosite: 0.3 });
    const fonce = f.materiau({ couleur: '#4a5055', metal: 1, rugosite: 0.38 });
    const acier = f.materiau({ couleur: '#83898e', metal: 1, rugosite: 0.24 });
    const ambre = f.materiau({ couleur: '#ff8a14', metal: 0.75, rugosite: 0.32 });
    const cuivre = f.materiau({ couleur: '#c4682c', metal: 1, rugosite: 0.35 });
    const jaune = f.materiau({ couleur: '#f0a90c', metal: 0, rugosite: 0.4 });
    const verre = f.materiau({ couleur: '#070b12', metal: 0.5, rugosite: 0.07 });
    const or = f.materiau({ couleur: '#d9a842', metal: 1, rugosite: 0.28 });
    const diode = f.materiau({ couleur: '#7dffb0', metal: 0, rugosite: 0.4, emission: 2 });
    const rouge = f.materiau({ couleur: '#ff3b30', metal: 0, rugosite: 0.25, emission: 1.6 });
    const vert = f.materiau({ couleur: '#35e06a', metal: 0, rugosite: 0.25, emission: 1.6 });
    const cable = f.materiau({ couleur: '#1b1d1f', metal: 0, rugosite: 0.7 });

    // ------------------------------------------------ fuselage
    // Le baquet peint, puis le capot de carbone des batteries, taillé à facettes et posé en retrait.
    const b0 = contour(0.86, -0.024), b1 = contour(0.99, -0.010), b2 = contour(1.035, 0.012), b3 = contour(1.035, 0.028), b4 = contour(1.022, 0.032);
    nappe(f, [b0, contour(0.93, -0.021), b1, b1, b2, b2, b3, b3, b4], blanc);
    nappe(f, [contour(0.985, 0.03), contour(0.985, 0.042)], gomme, false);
    const h0 = contour(1.0, 0.037), h1 = contour(1.004, 0.042), h2 = contour(0.965, 0.090, 0.008), h3 = contour(0.80, 0.1295, 0.034, 0.024), h4 = contour(0.765, 0.1345, 0.038, 0.022);
    nappe(f, [h0, h1, h1, contour(0.99, 0.066, 0.003), h2, h2, h3, h3, h4], carbone);
    // Le couvercle : joint creux, panneau lisse, verrou en aileron.
    nappe(f, [contour(0.70, 0.132, 0.04, 0.02), contour(0.695, 0.1365, 0.04, 0.02)], gomme);
    const k0 = contour(0.67, 0.133, 0.04, 0.02), k1 = contour(0.665, 0.1405, 0.04, 0.02), k2 = contour(0.64, 0.1432, 0.04, 0.02);
    nappe(f, [k0, k1, k1, k2], noir);
    nappe(f, [contour(0.42, 0.142, 0.03, 0.016), contour(0.41, 0.1446, 0.03, 0.016)], carbone);
    // Deux filets anodisés le long du capot, et l'écope du nez.
    f.symetrie(() => f.tube([[0.2085, -0.108, 0.0485], [0.2115, 0.108, 0.0485]], 0.0022, ambre, 6));
    f.dans({ a: [0, 0.2475, 0.064], tourne: [4, 0, 0] }, () => { f.boite([0, 0, 0], [0.13, 0.006, 0.03], noir, 0.002); for (let i = 0; i < 4; i++) f.boite([0, 0.0032, -0.0105 + i * 0.007], [0.118, 0.003, 0.0026], gomme, 0); });
    f.voilure([{ bord: [0, 0.118, 0.142], corde: 0.062, epaisseur: 0.32 }, { bord: [0, 0.110, 0.152], corde: 0.046, epaisseur: 0.32 }, { bord: [0, 0.098, 0.1595], corde: 0.022, epaisseur: 0.34 }], ambre, [1, 0, 0]);
    for (const s of [-1, 1]) for (const y of [-0.118, 0.045]) vis(f, [s * 0.118, y, 0.1428], [0, 0, 1], 0.004, acier);
    // Deux sangles de batteries et leurs boucles, au ras du capot.
    f.symetrie(() => {
      for (const y of [-0.07, 0.07]) {
        f.dans({ a: [0.2015, y, 0.0665], tourne: [0, -9, 0] }, () => f.boite([0, 0, 0], [0.012, 0.026, 0.044], gomme));
        f.boite([0.2085, y, 0.058], [0.008, 0.032, 0.014], ambre);
      }
      // Prises d'air sur les flancs arrière.
      for (let i = 0; i < 5; i++) f.boite([0.098 - i * 0.012, -0.2475, 0.064], [0.0065, 0.008, 0.028], gomme, 0);
    });
    // Feu anticollision, sur l'arrière du capot.
    f.revolution([0, -0.165, 0.128], [0, -0.165, 0.148], [[0, 0.013], [0.55, 0.013], [0.55, 0.013], [0.55, 0.010], [0.85, 0.009], [1, 0.004]], verre, 14);
    f.feu([0, -0.165, 0.152], '#ffffff', true);

    // ------------------------------------------------ bras et moteurs
    const sections = lisse(BRAS, 3), T = 13;
    const pentes = sections.map((_, i): V2 => { const a = sections[Math.max(0, i - 1)], b = sections[Math.min(sections.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; });
    const zBras = (r: number, dessus: number) => { const i = sections.findIndex((s) => s[0] >= r), a = sections[i - 1], b = sections[i], t = (r - a[0]) / (b[0] - a[0]), z = (s: number[]) => s[1] + (dessus * s[3]) / 2; return z(a) + (z(b) - z(a)) * t; };
    for (let n = 0; n < 6; n++) {
      const cap = n * 60;
      f.dans({ tourne: [0, 0, cap] }, () => {
        // Demi-coque peinte dessous, carbone dessus, à recouvrement de 1 mm.
        f.loft(sections.map((s, i) => coupe(s, pentes[i], 0.5, 1, T)), blanc, { ferme: false, bouts: false });
        f.loft(sections.map((s, i) => coupe(s, pentes[i], -0.015, 0.515, T, 0.001)), carbone, { ferme: false, bouts: false });
        // Le verrou de pliage : deux colliers, une charnière, un levier.
        for (const [r, l] of [[0.306, 0.007], [0.336, 0.007]]) {
          const i = sections.findIndex((s) => s[0] >= r), s = sections[i], p = pentes[i];
          const bague = (d: number, m: number) => coupe([s[0] + p[0] * d, s[1] + p[1] * d, s[2], s[3]], p, 0, 1, 33, m).slice(0, 32);
          const g0 = bague(-l, 0.001), g1 = bague(-l, 0.004), g2 = bague(l, 0.004), g3 = bague(l, 0.001);
          nappe(f, [g0, g1, g1, g2, g2, g3], fonce, false);
        }
        for (const s of [-1, 1]) {
          const y = s * 0.061;
          f.boite([0.321, y, 0.036], [0.05, 0.012, 0.018], noir);
          f.cylindre([0.321, y - s * 0.004, 0.036], [0.321, y + s * 0.012, 0.036], 0.008, ambre, 8);
          vis(f, [0.303, y + s * 0.006, 0.036], [0, s, 0], 0.0032, acier); vis(f, [0.339, y + s * 0.006, 0.036], [0, s, 0], 0.0032, acier);
        }
        f.tube([[0.321, 0.071, 0.036], [0.345, 0.0725, 0.048], [0.372, 0.069, 0.058]], [0.0045, 0.0042, 0.0035], ambre, 8, [1, 0.6]);
        // Trappe du variateur et ses vis, sur le dessus.
        for (const r of [0.60, 0.72]) for (const s of [-1, 1]) vis(f, [r, s * 0.022, zBras(r, 0.99)], [0.09, 0, 0.996], 0.0032, acier);

        // Moteur la tête en bas : platine, bobinages, cloche ajourée, moyeu.
        const z = 0.0235;
        f.dans({ a: [MOTEUR, 0, 0] }, () => {
          f.cylindre([0, 0, z], [0, 0, z - 0.006], 0.052, noir, 24);
          f.cylindre([0, 0, z - 0.005], [0, 0, z - 0.013], 0.036, fonce, 12);
          for (let i = 0; i < 18; i++) f.dans({ tourne: [0, 0, i * 20] }, () => f.boite([0.0385, 0, z - 0.0105], [0.012, 0.0085, 0.008], cuivre, 0));
          f.revolution([0, 0, z - 0.0085], [0, 0, z - 0.0285], [[0, 0.0455], [0, 0.0495], [0, 0.0495], [0.1, 0.0505], [0.72, 0.0505], [0.72, 0.0505], [0.9, 0.047], [0.9, 0.047], [0.9, 0.0405]], fonce, 28);
          f.revolution([0, 0, z - 0.0095], [0, 0, z - 0.0125], [[0, 0.0508], [0, 0.0512], [0, 0.0512], [1, 0.0512], [1, 0.0512], [1, 0.0508]], ambre, 28);
          for (let i = 0; i < 10; i++) f.dans({ tourne: [0, 0, i * 36] }, () => f.boite([0.0285, 0, z - 0.0262], [0.027, 0.0052, 0.0036], fonce, 0));
          f.cylindre([0, 0, z - 0.012], [0, 0, z - 0.030], 0.017, fonce, 14);
          // L'hélice et sa bride : l'une sous l'autre, hors de portée du bras.
          f.cylindre([0, 0, z - 0.029], [0, 0, z - 0.034], 0.0215, alu, 16);
          f.helice({ centre: [0, 0, z - 0.0375], rayon: RAYON, corde: 0.064, pas: 19, sens: n % 2 ? 1 : -1, tours: 2150, mat: pale, phase: 25 + n * 47 });
          f.cylindre([0, 0, z - 0.033], [0, 0, z - 0.042], 0.0235, pale, 16);
          f.cylindre([0, 0, z - 0.041], [0, 0, z - 0.045], 0.0205, alu, 16);
          for (let i = 0; i < 4; i++) { const w = rad(45 + i * 90); vis(f, [0.0135 * Math.cos(w), 0.0135 * Math.sin(w), z - 0.045], [0, 0, -1], 0.0026, acier); }
          f.cylindre([0, 0, z - 0.044], [0, 0, z - 0.049], 0.006, ambre, 8, 0.3);
          for (let i = 0; i < 4; i++) { const w = rad(45 + i * 90); vis(f, [0.044 * Math.cos(w), 0.044 * Math.sin(w), z - 0.006], [0, 0, -1], 0.0028, acier); }
        });
        // Hublot de feu au bout du bras : rouge à gauche, vert à droite.
        const gauche = cap > 90 && cap < 270;
        f.galet([0.918, 0, 0.0345], [0.022, 0.05, 0.010], gauche ? rouge : vert, 0.8, 12);
        f.feu([0.934, 0, 0.0345], gauche ? '#ff3b30' : '#35e06a');
      });
    }

    // ------------------------------------------------ le ventre : platines, avionique, connecteurs
    const octo = (x: number, y: number, c: number): V2[] => [[x, -y + c], [x, y - c], [x - c, y], [-x + c, y], [-x, y - c], [-x, -y + c], [-x + c, -y], [x - c, -y]];
    f.prisme(octo(0.165, 0.2, 0.06), -0.029, -0.023, carbone);
    f.prisme(octo(0.135, 0.165, 0.045), -0.1085, -0.1035, carbone);
    f.boite([0, 0.005, -0.066], [0.17, 0.235, 0.066], noir, 0.006);
    // Dissipateurs des variateurs, sur les deux flancs.
    f.symetrie(() => {
      f.boite([0.087, 0, -0.064], [0.008, 0.15, 0.052], fonce);
      for (let i = 0; i < 7; i++) f.boite([0.094, 0, -0.085 + i * 0.007], [0.012, 0.146, 0.0022], fonce, 0);
      for (const y of [-0.15, 0.15]) {
        const x = 0.07;
        f.cylindre([x, y, -0.104], [x, y, -0.028], 0.006, alu, 10);
        vis(f, [x, y, -0.1085], [0, 0, -1], 0.0042, acier);
      }
    });
    // À l'arrière : sorties de puissance et fusibles ; à droite de l'avant : la prise de la charge.
    f.boite([0, -0.118, -0.066], [0.118, 0.014, 0.05], fonce);
    for (let i = 0; i < 3; i++) { f.boite([-0.042 + i * 0.024, -0.13, -0.058], [0.016, 0.016, 0.011], jaune, 0.002); f.boite([-0.042 + i * 0.024, -0.1385, -0.058], [0.011, 0.002, 0.006], gomme, 0); }
    for (let i = 0; i < 2; i++) f.boite([0.034 + i * 0.013, -0.127, -0.056], [0.006, 0.008, 0.014], i ? rouge : diode, 0.001);
    f.cylindre([-0.03, -0.122, -0.082], [-0.03, -0.140, -0.082], 0.0072, alu, 18); f.cylindre([0.0, -0.122, -0.082], [0.0, -0.134, -0.082], 0.006, or, 6);
    for (const x of [-0.054, 0.054]) for (const z of [-0.048, -0.084]) vis(f, [x, -0.125, z], [0, -1, 0], 0.0026, acier);

    // Caméra de pilotage, sous le nez, et ses deux antennes.
    f.boite([0, 0.129, -0.064], [0.062, 0.026, 0.05], fonce, 0.002);
    f.symetrie(() => { f.boite([0.026, 0.156, -0.068], [0.005, 0.034, 0.034], fonce); vis(f, [0.0285, 0.163, -0.068], [1, 0, 0], 0.004, ambre); });
    f.cylindre([-0.027, 0.163, -0.068], [0.027, 0.163, -0.068], 0.004, acier, 8);
    f.dans({ a: [0, 0.163, -0.068], tourne: [-15, 0, 0] }, () => {
      f.boite([0, 0, 0], [0.042, 0.03, 0.034], noir, 0.004);
      f.cylindre([0, 0.013, 0], [0, 0.024, 0], 0.0125, fonce, 24); f.cylindre([0, 0.018, 0], [0, 0.0255, 0], 0.0095, verre, 24);
    });
    f.symetrie(() => {
      f.boite([0.098, 0.158, -0.108], [0.02, 0.026, 0.012], noir); f.boite([0.098, 0.140, -0.103], [0.014, 0.034, 0.006], noir);
      f.cylindre([0.098, 0.163, -0.112], [0.098, 0.163, -0.126], 0.0055, or, 12);
      f.revolution([0.098, 0.163, -0.125], [0.098, 0.163, -0.232], [[0, 0.0062], [0.2, 0.0062], [0.24, 0.0082], [0.96, 0.0078], [1, 0.005]], gomme, 14);
    });

    // Les deux antennes satellites, sur mâts, entre les bras arrière.
    for (const s of [-1, 1]) {
      const p = (r: number, z: number): V3 => [s * r * Math.cos(rad(30)), -r * Math.sin(rad(30)), z];
      f.tube(lisse([p(0.185, 0.012), p(0.222, 0.030), p(0.246, 0.062), p(0.262, 0.104)], 4), [...Array(12).fill(0.0085), 0.0075], carbone, 12);
      f.cylindre(p(0.260, 0.096), p(0.263, 0.106), 0.0125, fonce, 16);
      f.revolution(p(0.263, 0.105), p(0.263, 0.128), [[0, 0.018], [0.15, 0.034], [0.15, 0.034], [0.3, 0.038], [0.72, 0.038], [0.72, 0.038], [0.95, 0.0345], [1, 0.030]], noir, 32);
      f.revolution(p(0.263, 0.1105), p(0.263, 0.1135), [[0, 0.0379], [0, 0.0388], [0, 0.0388], [1, 0.0388], [1, 0.0388], [1, 0.0379]], s > 0 ? ambre : fonce, 32);
      f.cylindre(p(0.263, 0.127), p(0.263, 0.1295), 0.017, fonce, 24);
    }

    // ------------------------------------------------ les quatre pattes
    for (const cap of [47, 133, 227, 313]) f.dans({ tourne: [0, 0, cap] }, () => {
      f.boite([0.168, 0, -0.066], [0.056, 0.044, 0.074], noir, 0.005);
      f.boite([0.199, 0, -0.066], [0.01, 0.052, 0.046], fonce, 0.002);
      f.cylindre([0.2, 0, -0.066], [0.226, 0, -0.066], 0.0185, alu, 20);
      for (const y of [-0.019, 0.019]) for (const z of [-0.082, -0.05]) vis(f, [0.204, y, z], [1, 0, 0], 0.0036, acier);
      f.cylindre([0.17, -0.027, -0.066], [0.17, 0.027, -0.066], 0.009, ambre, 16);
      const jambe = lisse<V3>([[0.205, 0, -0.066], [0.244, 0, -0.0665], [0.286, 0, -0.088], [0.318, 0, -0.142], [0.348, 0, -0.27], [0.388, 0, -0.448], [0.424, 0, -0.512], [0.49, 0, -0.581], [0.572, 0, -0.667]], 4);
      f.tube(jambe, 0.0125, carbone, 12);
      f.cylindre([0.519, 0, -0.6115], [0.531, 0, -0.624], 0.0165, alu, 18);
      // Le sabot : fût incliné à semelle plate, posé à z = -0,70.
      const rond = (r: number, z: number, q: number): V3[] => Array.from({ length: 20 }, (_, i) => { const w = (i / 20) * 2 * Math.PI; return [r + q * 1.15 * Math.cos(w), q * Math.sin(w), z]; });
      const s0 = rond(0.6, -0.7, 0.0195), s1 = rond(0.597, -0.697, 0.0215), s2 = rond(0.527, -0.6225, 0.0185);
      nappe(f, [s0, s1, s1, s2], gomme);
    });

    // ------------------------------------------------ la charge : amortisseurs à câble, attache rapide, scanner
    f.prisme(octo(0.1, 0.13, 0.03), -0.1365, -0.1325, carbone);
    for (let i = 0; i < 8; i++) {
      const w = rad(22.5 + i * 45), x = 0.082 * Math.cos(w), y = 0.108 * Math.sin(w);
      f.dans({ a: [x, y, -0.1205], tourne: [0, 0, (Math.atan2(y, x) * 180) / Math.PI] }, () => {
        f.boite([0, 0, 0.0105], [0.012, 0.03, 0.005], alu, 0.001); f.boite([0, 0, -0.0105], [0.012, 0.03, 0.005], alu, 0.001);
        // Le câble d'acier, en ressort couché.
        f.tube(Array.from({ length: 25 }, (_, k): V3 => { const t = (k / 24) * 6 * Math.PI; return [0.0125 * Math.sin(t), -0.013 + 0.026 * (k / 24), 0.0098 * Math.cos(t)]; }), 0.0011, acier, 4);
      });
    }
    f.cylindre([0, 0, -0.1355], [0, 0, -0.146], 0.040, fonce, 36);
    f.revolution([0, 0, -0.145], [0, 0, -0.156], [[0, 0.034], [0.1, 0.044], [0.1, 0.044], [0.8, 0.044], [0.8, 0.044], [1, 0.038]], alu, 36);
    f.boite([0.05, 0, -0.1505], [0.022, 0.012, 0.007], ambre);
    // Platine commune au scanner et au module photo.
    f.prisme(octo(0.05, 0.128, 0.012).map(([x, y]): V2 => [x, y - 0.036]), -0.1605, -0.1555, carbone);
    for (const [x, y] of [[0.04, 0.075], [-0.04, 0.075], [0.04, -0.15], [-0.04, -0.15]]) vis(f, [x, y, -0.1555], [0, 0, 1], 0.0034, acier);

    f.dans({ a: [0, 0.006, -0.2215] }, () => {
      // Le boîtier : dessus plat, ventre rond (153 × 113 × 117 mm, scanner compris).
      const D = (y: number, k: number): V3[] => {
        const p: V3[] = [], w = 0.0565 * k, h = 0.0585 * k, c = 0.008;
        for (let i = 0; i <= 5; i++) { const a = (i / 5) * (Math.PI / 2); p.push([w - c + c * Math.sin(a), y, h - c + c * Math.cos(a)]); }
        for (let i = 0; i <= 20; i++) { const a = Math.PI / 2 + (i / 20) * Math.PI; p.push([w * Math.sin(a), y, -0.002 + (h - 0.002) * Math.cos(a)]); }
        for (let i = 0; i <= 5; i++) { const a = -Math.PI / 2 + (i / 5) * (Math.PI / 2); p.push([-w + c + c * Math.sin(a), y, h - c + c * Math.cos(a)]); }
        return p;
      };
      const d0 = D(-0.0765, 0.95), d1 = D(-0.0735, 1), d2 = D(0.006, 1), d3 = D(0.01, 0.94);
      nappe(f, [d0, d1, d1, d2, d2, d3], noir);
      // Bandeau clair qui ceinture le boîtier.
      const e0 = D(-0.03, 0.99), e1 = D(-0.03, 1.012), e2 = D(-0.004, 1.012), e3 = D(-0.004, 0.99);
      nappe(f, [e0, e1, e1, e2, e2, e3], jaune, false);
      // Le scanner tournant : col à ailettes, vitre, capuchon.
      f.revolution([0, 0.008, 0], [0, 0.030, 0], [[0, 0.047], [0.1, 0.0515], [0.1, 0.0515], [1, 0.0515], [1, 0.0515], [1, 0.047]], fonce, 44);
      for (let i = 0; i < 36; i++) f.dans({ tourne: [0, i * 10, 0] }, () => f.boite([0, 0.0195, 0.0518], [0.0026, 0.0175, 0.0044], fonce, 0));
      f.revolution([0, 0.030, 0], [0, 0.0335, 0], [[0, 0.046], [0, 0.0515], [0, 0.0515], [1, 0.0515], [1, 0.0515], [1, 0.046]], jaune, 44);
      f.revolution([0, 0.032, 0], [0, 0.0715, 0], [[0, 0.0478], [0.5, 0.0485], [1, 0.0478]], verre, 44);
      f.revolution([0, 0.0695, 0], [0, 0.0765, 0], [[0, 0.046], [0, 0.0500], [0, 0.0500], [0.55, 0.0500], [0.55, 0.0500], [1, 0.0455]], fonce, 44);
      f.cylindre([0, 0.0755, 0], [0, 0.0775, 0], 0.031, noir, 32);
      for (let i = 0; i < 4; i++) { const w = rad(45 + i * 90); vis(f, [0.039 * Math.cos(w), 0.0765, 0.039 * Math.sin(w)], [0, 1, 0], 0.0022, acier); }
      // Le pupitre, à l'arrière : bouton, témoins, prises.
      f.boite([0, -0.0775, 0.012], [0.082, 0.004, 0.062], verre, 0.001);
      f.boite([-0.026, -0.080, 0.028], [0.015, 0.005, 0.021], jaune, 0.002);
      for (let i = 0; i < 4; i++) f.boite([-0.006, -0.0798, 0.034 - i * 0.0105], [0.0042, 0.0014, 0.0042], diode, 0);
      for (let i = 0; i < 3; i++) { const x = -0.022 + i * 0.022; f.cylindre([x, -0.074, -0.031], [x, -0.087, -0.031], 0.0072, noir, 16); f.cylindre([x, -0.086, -0.031], [x, -0.0885, -0.031], 0.0045, or, 12); }
      f.cylindre([0.03, -0.0785, 0.03], [0.03, -0.089, 0.03], 0.0042, or, 6);
      for (const x of [-0.037, 0.037]) for (const z of [-0.013, 0.038]) vis(f, [x, -0.0795, z], [0, -1, 0], 0.0017, acier);
    });
    f.lidar([0, 0.058, -0.2215]);

    // Le module photo, derrière, l'objectif au nadir.
    f.dans({ a: [0, -0.138, -0.185] }, () => {
      f.boite([0, 0, 0], [0.074, 0.038, 0.05], noir, 0.004);
      f.boite([0, 0, 0.012], [0.076, 0.04, 0.006], jaune, 0.001);
      f.cylindre([0, 0, -0.024], [0, 0, -0.030], 0.0225, alu, 32);
      f.cylindre([0, 0, -0.029], [0, 0, -0.050], 0.0205, fonce, 32);
      for (let i = 0; i < 24; i++) f.dans({ tourne: [0, 0, i * 15] }, () => f.boite([0.0206, 0, -0.039], [0.0014, 0.0026, 0.012], gomme, 0));
      f.revolution([0, 0, -0.049], [0, 0, -0.054], [[0, 0.0195], [1, 0.0205], [1, 0.0205], [1, 0.016], [1, 0.016], [0.2, 0.0145]], noir, 32);
      f.galet([0, 0, -0.0485], [0.031, 0.031, 0.007], verre, 1, 20);
    });
    f.camera([0, -0.138, -0.242]);

    // ------------------------------------------------ câbles
    const fil = (p: V3[], r = 0.0024, m = cable) => f.tube(lisse(p, 5), r, m, 6);
    // Antenne du scanner : du pupitre vers le mât droit ; alimentation : du panneau arrière au pupitre.
    fil([[0.03, -0.08, -0.1915], [0.034, -0.108, -0.188], [0.072, -0.118, -0.165], [0.092, -0.132, -0.118], [0.128, -0.128, -0.055], [0.148, -0.1, -0.02], [0.176, -0.1, 0.008]], 0.0021);
    fil([[-0.03, -0.138, -0.082], [-0.032, -0.176, -0.092], [-0.054, -0.186, -0.140], [-0.056, -0.16, -0.205], [-0.036, -0.125, -0.246], [-0.022, -0.082, -0.2525]], 0.0032);
    fil([[0.0, -0.133, -0.082], [0.004, -0.16, -0.096], [0.02, -0.168, -0.135], [0.02, -0.155, -0.163]], 0.0022);
    f.symetrie(() => {
      // Phases des moteurs vers les variateurs, et gaine le long du pied.
      for (const [y, d] of [[-0.05, 0], [0.0, 0.004], [0.05, 0]]) fil([[0.092, y, -0.044], [0.118 + d, y * 1.1, -0.052], [0.142 + d, y * 1.25, -0.042], [0.150, y * 1.3, -0.026]], 0.0026, y ? cable : ambre);
      fil([[0.028, 0.139, -0.047], [0.052, 0.158, -0.046], [0.09, 0.166, -0.066], [0.098, 0.160, -0.104]], 0.0018);
    });
    return epurer(f.finir());
  },
};
