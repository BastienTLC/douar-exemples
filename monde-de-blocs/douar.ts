// Les données Douar d'un carré de terrain, lues par l'API HTTP (https://douar.parcelx.fr/documentation/reference/api-http) :
//   - le relief     : /api/v1/terrain/13/{x}/{y}/children?depth=2   (DTG1 : 16 tuiles DTM1 de 62,5 m, une altitude par mètre)
//   - le bâti       : /api/v1/buildings/12/{x}/{y}                  (DBM2 : emprises, sol, toit, matériaux BD TOPO)
//   - les arbres    : /api/v1/vegetation/12/{x}/{y}                 (DVG1 : pied, hauteur, houppier)
//   - la nature du sol : /api/v1/ortho/carte/{ix}/{iy}              (PNG à 20 cm : route, eau, pelouse, culture…)
// Ici pas de carte du SDK : le jeu a son propre moteur, il lui faut les données, pas le rendu. Du SDK on
// ne prend que `apiClient` (les adresses, avec la clé) ; tout est en Lambert 93 (mètres) et en IGN69.

import type { ApiUrl } from '@parcelx/douar';

/** Un carré de terrain : coin sud-ouest (Lambert 93) et côté, en mètres. Une maille = 1 m. */
export interface Emprise { x0: number; y0: number; cote: number }

export interface Batiment {
  /** Polygones du bâtiment : anneaux (l'extérieur, puis les cours), altitudes du sol et du toit. */
  polygones: { anneaux: [number, number][][]; sol: number; toit: number }[];
  /** Codes BD TOPO : un chiffre par matériau (murs : 1 pierre, 3 béton, 4 briques, 6 bois… ; toit : 1 tuiles, 2 ardoises…). */
  murs: string | null;
  toiture: string | null;
  leger: boolean;
}

export interface Arbre { x: number; y: number; pied: number; hauteur: number; rayon: number; base: number; sorte: number }

export interface Donnees {
  emprise: Emprise;
  /** Altitude du sol de chaque maille (m, IGN69), ligne 0 au nord ; NaN là où il n'y a pas de terrain (la mer). */
  sol: Float32Array;
  /** Nature du sol de chaque maille : 0 inconnu, 1 à 17 la légende CoSIA, 18 route. */
  nature: Uint8Array;
  batiments: Batiment[];
  arbres: Arbre[];
}

/** Les classes de la carte de nature du sol, dans l'ordre de ses couleurs. */
export const NATURE = {
  inconnu: 0, batiment: 1, permeable: 2, impermeable: 3, piscine: 4, solNu: 5, eau: 6, neige: 7, conifere: 8,
  feuillu: 9, broussaille: 10, vigne: 11, pelouse: 12, culture: 13, labour: 14, serre: 15, coupe: 16, autre: 17, route: 18,
} as const;
const LEGENDE: [number, number, number][] = [
  [0xce, 0x70, 0x79], [0x98, 0x77, 0x52], [0xa6, 0xaa, 0xb7], [0x62, 0xd0, 0xff], [0xbb, 0xb0, 0x96], [0x33, 0x75, 0xa1],
  [0xe9, 0xef, 0xfe], [0x12, 0x64, 0x21], [0x4c, 0x91, 0x29], [0xb5, 0xc3, 0x35], [0xb0, 0x82, 0x90], [0x8c, 0xd7, 0x6a],
  [0xde, 0xcf, 0x55], [0xd0, 0xa3, 0x49], [0xb9, 0xe2, 0xd4], [0xdf, 0x8b, 0x52], [0x22, 0x22, 0x22], [0xff, 0x00, 0xff],
];

// Le découpage de l'API : la tuile {l}/{x}/{y} commence à (x × s, 6 000 000 + y × s), s = 500 m × 2^(12 − l).
const Y0 = 6_000_000;
const tuile = (v: number, cote: number, origine = 0) => Math.floor((v - origine) / cote);

async function octets(url: string): Promise<ArrayBuffer | null> {
  const r = await fetch(url);
  if (r.status === 404) return null;                       // hors de France
  if (r.status === 401 || r.status === 403) throw new Error('La clé Douar est refusée pour cette page.');
  if (r.status === 402) throw new Error('Le solde du compte Douar est épuisé.');
  if (!r.ok) throw new Error(`L'API Douar a répondu ${r.status}.`);
  return r.arrayBuffer();
}

/** Une colonne de u16 écrite en deux plans d'octets (les bas, puis les hauts). */
const u16 = (o: Uint8Array, debut: number, n: number, i: number) => o[debut + i] | (o[debut + n + i] << 8);
/** La même, en différences zigzag d'une valeur à la suivante. */
function deltas(o: Uint8Array, debut: number, n: number): Uint16Array {
  const out = new Uint16Array(n);
  let v = 0;
  for (let i = 0; i < n; i++) {
    const d = u16(o, debut, n, i);
    v = (v + ((d >> 1) ^ -(d & 1))) & 0xffff;
    out[i] = v;
  }
  return out;
}

// ---------------------------------------------------------------- relief
const T15 = 62.5, G = 64;   // tuile de niveau 15 : 62,5 m, 64 mailles (65 × 65 altitudes)

/** Les tuiles DTM1 d'un groupe DTG1, rangées par « x/y ». */
function lireGroupe(buf: ArrayBuffer, vers: Map<string, Float32Array>) {
  const dv = new DataView(buf), o = new Uint8Array(buf);
  if (buf.byteLength < 8 || dv.getUint32(0, true) !== 0x31475444) throw new Error('Réponse de terrain illisible.');
  const n = dv.getUint32(4, true);
  let ou = 8 + 16 * n;
  for (let i = 0; i < n; i++) {
    const x = dv.getUint32(8 + 16 * i + 4, true), y = dv.getUint32(8 + 16 * i + 8, true), long = dv.getUint32(8 + 16 * i + 12, true);
    if (long >= 32 && o[ou + 5] === G && !(o[ou + 6] & 4)) {
      const zMin = dv.getFloat32(ou + 16, true), pas = dv.getFloat32(ou + 20, true);
      const q = deltas(o, ou + 32, (G + 1) * (G + 1));
      const z = new Float32Array(q.length);
      for (let k = 0; k < q.length; k++) z[k] = q[k] === 0xffff ? NaN : zMin + q[k] * pas;
      vers.set(`${x}/${y}`, z);
    }
    ou += long;
  }
}

async function relief(api: ApiUrl, e: Emprise): Promise<Float32Array> {
  const tuiles = new Map<string, Float32Array>();
  const demandes: Promise<void>[] = [];
  for (let ty = tuile(e.y0, 250, Y0); ty <= tuile(e.y0 + e.cote, 250, Y0); ty++)
    for (let tx = tuile(e.x0, 250); tx <= tuile(e.x0 + e.cote, 250); tx++)
      demandes.push(octets(api(`/api/v1/terrain/13/${tx}/${ty}/children?depth=2`)).then((b) => { if (b) lireGroupe(b, tuiles); }));
  await Promise.all(demandes);

  const n = e.cote, sol = new Float32Array(n * n).fill(NaN);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    // Le centre de la maille ; la ligne 0 est au nord.
    const x = e.x0 + i + 0.5, y = e.y0 + n - j - 0.5;
    const tx = tuile(x, T15), ty = tuile(y, T15, Y0), t = tuiles.get(`${tx}/${ty}`);
    if (!t) continue;
    const u = ((x - tx * T15) / T15) * G, v = ((y - Y0 - ty * T15) / T15) * G;
    const a = Math.min(G - 1, Math.floor(u)), b = Math.min(G - 1, Math.floor(v)), fu = u - a, fv = v - b;
    const z00 = t[b * (G + 1) + a], z10 = t[b * (G + 1) + a + 1], z01 = t[(b + 1) * (G + 1) + a], z11 = t[(b + 1) * (G + 1) + a + 1];
    const z = z00 * (1 - fu) * (1 - fv) + z10 * fu * (1 - fv) + z01 * (1 - fu) * fv + z11 * fu * fv;
    // Un coin sans valeur : le plus proche qui en a une.
    sol[j * n + i] = Number.isNaN(z) ? [z00, z10, z01, z11].find((c) => !Number.isNaN(c)) ?? NaN : z;
  }
  return sol;
}

// ---------------------------------------------------------------- bâti
function lireBati(buf: ArrayBuffer): Batiment[] {
  const dv = new DataView(buf), o = new Uint8Array(buf);
  if (buf.byteLength < 80 || dv.getUint32(0, true) !== 0x324d4244) throw new Error('Réponse de bâti illisible.');
  const n = dv.getUint32(4, true), t = dv.getUint32(8, true), b = dv.getUint32(12, true), p = dv.getUint32(28, true);
  const r = dv.getUint32(68, true), s = dv.getUint32(72, true);
  const ox = dv.getFloat64(32, true), oy = dv.getFloat64(40, true), oz = dv.getFloat64(48, true);
  const px = dv.getFloat32(56, true), py = dv.getFloat32(60, true), pz = dv.getFloat32(64, true);
  // Les sections, à la suite : polygones, anneaux, sommets, triangles des toits (inutiles ici), table, chaînes.
  const p0 = 80, r0 = p0 + 8 * p, v0 = r0 + 2 * r, b0 = v0 + 4 * n + 6 * t, s0 = b0 + 23 * b;
  const xs = deltas(o, v0, n), ys = deltas(o, v0 + 2 * n, n);
  const chaines: string[] = [];
  for (let i = 0, at = s0; i < s; i++) {
    let fin = at;
    while (fin < o.length && o[fin]) fin++;
    chaines.push(new TextDecoder().decode(o.subarray(at, fin)));
    at = fin + 1;
  }
  const code = (i: number) => (i === 255 ? null : chaines[i] ?? null);   // 255 : pas de valeur
  const out: Batiment[] = [];
  let k = 0, ri = 0, vi = 0;
  for (let bi = 0; bi < b; bi++) {
    const bat: Batiment = {
      polygones: [],
      murs: code(o[b0 + 14 * b + bi]),
      toiture: code(o[b0 + 15 * b + bi]),
      leger: (o[b0 + 10 * b + bi] & 2) !== 0,
    };
    for (let pk = u16(o, b0 + 8 * b, b, bi); pk > 0 && k < p; pk--, k++) {
      const anneaux: [number, number][][] = [];
      for (let a = u16(o, p0 + 4 * p, p, k); a > 0; a--) {
        const anneau: [number, number][] = [];
        for (let c = u16(o, r0, r, ri++); c > 0; c--, vi++) anneau.push([ox + xs[vi] * px, oy + ys[vi] * py]);
        anneaux.push(anneau);
      }
      bat.polygones.push({ anneaux, sol: oz + u16(o, p0, p, k) * pz, toit: oz + u16(o, p0 + 2 * p, p, k) * pz });
    }
    out.push(bat);
  }
  return out;
}

// ---------------------------------------------------------------- arbres
function lireArbres(buf: ArrayBuffer): Arbre[] {
  const dv = new DataView(buf), o = new Uint8Array(buf);
  if (buf.byteLength < 64 || dv.getUint32(0, true) !== 0x31475644) throw new Error('Réponse de végétation illisible.');
  const n = dv.getUint32(4, true);
  const x0 = dv.getFloat64(24, true), y0 = dv.getFloat64(32, true), z0 = dv.getFloat64(40, true), pas = dv.getFloat32(48, true);
  const u8 = (plan: number, i: number) => o[64 + 6 * n + plan * n + i];
  return Array.from({ length: n }, (_, i) => ({
    x: x0 + u16(o, 64, n, i) / 128,
    y: y0 + u16(o, 64 + 2 * n, n, i) / 128,
    pied: z0 + u16(o, 64 + 4 * n, n, i) * pas,
    hauteur: u8(0, i) * 0.25,
    rayon: u8(1, i) * 0.1,
    base: u8(2, i) / 255,
    sorte: u8(3, i),          // 0 feuillu, 1 conifère, 2 arbuste
  }));
}

// ---------------------------------------------------------------- nature du sol
const CARTE = 204.8, PX = 1024;   // un carré de 204,8 m, 1024 pixels de 20 cm

async function nature(api: ApiUrl, e: Emprise): Promise<Uint8Array> {
  const n = e.cote, out = new Uint8Array(n * n);
  const toile = document.createElement('canvas');
  toile.width = toile.height = PX;
  const ctx = toile.getContext('2d', { willReadFrequently: true })!;
  // Chaque couleur de la légende, retrouvée d'un coup.
  const classe = new Map(LEGENDE.map(([r, g, b], i) => [(r << 16) | (g << 8) | b, i + 1]));
  const carres: Promise<{ ix: number; iy: number; image: ImageBitmap | null }>[] = [];
  for (let iy = tuile(e.y0, CARTE); iy <= tuile(e.y0 + n, CARTE); iy++)
    for (let ix = tuile(e.x0, CARTE); ix <= tuile(e.x0 + n, CARTE); ix++)
      // Un carré qui tarde trop (40 s) est laissé de côté : le monde se fait sans lui.
      carres.push(fetch(api(`/api/v1/ortho/carte/${ix}/${iy}`), { signal: AbortSignal.timeout(40_000) })
        .then((r) => (r.ok ? r.blob().then((b) => createImageBitmap(b)) : null), () => null)
        .then((image) => ({ ix, iy, image })));
  for (const { ix, iy, image } of await Promise.all(carres)) {
    if (!image) continue;   // un carré qui manque : la maille reste « inconnu », le jeu y met de l'herbe
    ctx.clearRect(0, 0, PX, PX);
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, PX, PX).data;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const u = Math.floor(((e.x0 + i + 0.5 - ix * CARTE) / CARTE) * PX), v = Math.floor((1 - (e.y0 + n - j - 0.5 - iy * CARTE) / CARTE) * PX);
      if (u < 0 || v < 0 || u >= PX || v >= PX) continue;
      const k = (v * PX + u) * 4;
      if (pixels[k + 3] > 127) out[j * n + i] = classe.get((pixels[k] << 16) | (pixels[k + 1] << 8) | pixels[k + 2]) ?? 0;
    }
  }
  return out;
}

// ---------------------------------------------------------------- tout ensemble
/** Les tuiles de 500 m qui touchent l'emprise élargie de `marge` (un bâtiment est rangé dans la tuile de son centre). */
function tuiles500(e: Emprise, marge: number): [number, number][] {
  const out: [number, number][] = [];
  for (let ty = tuile(e.y0 - marge, 500, Y0); ty <= tuile(e.y0 + e.cote + marge, 500, Y0); ty++)
    for (let tx = tuile(e.x0 - marge, 500); tx <= tuile(e.x0 + e.cote + marge, 500); tx++) out.push([tx, ty]);
  return out;
}

/** Charge tout ce que le monde demande ; `etape` est appelée à chaque couche reçue. */
export async function charger(api: ApiUrl, emprise: Emprise, etape: (nom: string) => void): Promise<Donnees> {
  const suivre = <T>(nom: string, p: Promise<T>) => p.then((v) => (etape(nom), v));
  const couche = async <T>(chemin: string, marge: number, lire: (b: ArrayBuffer) => T[]) =>
    (await Promise.all(tuiles500(emprise, marge).map(([x, y]) => octets(api(`/api/v1/${chemin}/12/${x}/${y}`)).then((b) => (b ? lire(b) : []))))).flat();
  const [sol, classes, batiments, arbres] = await Promise.all([
    suivre('relief', relief(api, emprise)),
    suivre('nature du sol', nature(api, emprise)),
    suivre('bâti', couche('buildings', 60, lireBati)),
    suivre('arbres', couche('vegetation', 8, lireArbres)),
  ]);
  return { emprise, sol, nature: classes, batiments, arbres };
}
