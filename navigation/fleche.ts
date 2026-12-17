// La flèche de navigation : un chevron bleu sur un socle blanc, écrit en glTF binaire dans la page
// (aucun fichier à télécharger), puis donné à map.addModel({ data }).
// Repère glTF : y vers le haut, l'avant vers +z, en mètres (le modèle fait 1,8 m, la page le grossit).

type V3 = [number, number, number];

/** Couleur sRGB « #rrggbb » en linéaire, comme glTF l'attend. */
const lin = (hex: string): V3 => [1, 3, 5].map((i) => {
  const v = parseInt(hex.slice(i, i + 2), 16) / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}) as V3;

class Maillage {
  pos: number[] = []; nor: number[] = []; col: number[] = []; idx: number[] = [];

  /** Un triangle à facettes franches (ses propres sommets). */
  tri(a: V3, b: V3, c: V3, couleur: V3) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    const base = this.pos.length / 3;
    for (const p of [a, b, c]) {
      this.pos.push(...p);
      this.nor.push(n[0] / l, n[1] / l, n[2] / l);
      this.col.push(...couleur, 1);
    }
    this.idx.push(base, base + 1, base + 2);
  }

  /**
   * Un prisme : le contour (x, z) dans le sens des aiguilles vu d'en haut, de y0 à y1. Le dessus en
   * triangles donnés (le chevron est concave), les flancs en quadrilatères.
   */
  prisme(contour: [number, number][], dessus: [number, number, number][], y0: number, y1: number, haut: V3, flanc: V3) {
    const P = (i: number, y: number): V3 => [contour[i][0], y, contour[i][1]];
    for (const [a, b, c] of dessus) this.tri(P(a, y1), P(b, y1), P(c, y1), haut);
    for (let i = 0; i < contour.length; i++) {
      const j = (i + 1) % contour.length;
      this.tri(P(i, y0), P(j, y0), P(j, y1), flanc);
      this.tri(P(i, y0), P(j, y1), P(i, y1), flanc);
    }
  }
}

/** Le chevron : pointe à l'avant (+z), encoche à l'arrière. */
function chevron(k: number): [number, number][] {
  return [[0, 1.0 * k], [0.72 * k, -0.78 * k], [0, -0.38 * k], [-0.72 * k, -0.78 * k]];
}
// Pointe, aile droite, encoche, aile gauche : dans cet ordre, le dessus et les flancs regardent dehors.
const DESSUS: [number, number, number][] = [[0, 1, 2], [0, 2, 3]];

/** Le fichier .glb de la flèche. */
export function flecheGlb(): ArrayBuffer {
  const m = new Maillage();
  m.prisme(chevron(1.22), DESSUS, 0, 0.16, lin('#ffffff'), lin('#d9dee8'));   // socle blanc, plus large
  m.prisme(chevron(1), DESSUS, 0.16, 0.34, lin('#2f7cf6'), lin('#1a56c4'));   // chevron bleu

  const pos = new Float32Array(m.pos), nor = new Float32Array(m.nor), col = new Float32Array(m.col);
  const uv = new Float32Array((m.pos.length / 3) * 2).fill(0.5);
  const idx = new Uint16Array(m.idx);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  pos.forEach((v, i) => {
    min[i % 3] = Math.min(min[i % 3], v);
    max[i % 3] = Math.max(max[i % 3], v);
  });

  // Un tampon binaire : les tableaux bout à bout, chacun aligné sur 4 octets.
  const parts = [pos, nor, uv, col, idx];
  const offsets: number[] = [];
  let size = 0;
  for (const p of parts) {
    offsets.push(size);
    size += Math.ceil(p.byteLength / 4) * 4;
  }
  const bin = new Uint8Array(size);
  parts.forEach((p, i) => bin.set(new Uint8Array(p.buffer, p.byteOffset, p.byteLength), offsets[i]));

  const n = pos.length / 3;
  const json = {
    asset: { version: '2.0', generator: 'douar-exemples navigation/fleche.ts' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Fleche', mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, COLOR_0: 3 }, indices: 4, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.6 } }],
    buffers: [{ byteLength: size }],
    bufferViews: parts.map((p, i) => ({ buffer: 0, byteOffset: offsets[i], byteLength: p.byteLength, target: i === 4 ? 34963 : 34962 })),
    accessors: [
      { bufferView: 0, componentType: 5126, count: n, type: 'VEC3', min, max },
      { bufferView: 1, componentType: 5126, count: n, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: n, type: 'VEC2' },
      { bufferView: 3, componentType: 5126, count: n, type: 'VEC4' },
      { bufferView: 4, componentType: 5123, count: idx.length, type: 'SCALAR' },
    ],
  };

  // GLB : en-tête, morceau JSON (complété d'espaces), morceau binaire.
  let texte = new TextEncoder().encode(JSON.stringify(json));
  const padJ = (4 - (texte.length % 4)) % 4;
  if (padJ) {
    const t = new Uint8Array(texte.length + padJ);
    t.set(texte);
    t.fill(0x20, texte.length);
    texte = t;
  }
  const total = 12 + 8 + texte.length + 8 + bin.length;
  const out = new ArrayBuffer(total), dv = new DataView(out), u8 = new Uint8Array(out);
  dv.setUint32(0, 0x46546c67, true);   // « glTF »
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, texte.length, true);
  dv.setUint32(16, 0x4e4f534a, true);  // « JSON »
  u8.set(texte, 20);
  const b = 20 + texte.length;
  dv.setUint32(b, bin.length, true);
  dv.setUint32(b + 4, 0x004e4942, true); // « BIN »
  u8.set(bin, b + 8);
  return out;
}
