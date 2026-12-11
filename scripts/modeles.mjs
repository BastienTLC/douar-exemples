// Les modèles 3D de l'exemple « jeu de piste » (jeu-de-piste/modeles), écrits en glTF binaire :
//   explorateur.glb  un personnage articulé (squelette, une texture, quatre animations) ;
//   balise.glb       un cristal à ramasser (animation de nœuds : il tourne et flotte).
// Tout est fabriqué ici, sans outil de modélisation : `npm run modeles`.
// Repère glTF : y vers le haut, l'avant du modèle vers +z, en mètres.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '../jeu-de-piste/modeles');

// ---------------------------------------------------------------- petits outils
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => {
  const l = Math.hypot(...a) || 1;
  return a.map((v) => v / l);
};
/** Couleur sRGB « #rrggbb » en linéaire (glTF attend du linéaire). */
const lin = (hex) => [1, 3, 5].map((i) => {
  const v = parseInt(hex.slice(i, i + 2), 16) / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});
/** Quaternion d'une rotation de `deg` degrés autour d'un axe. */
const quat = (axis, deg) => {
  const a = (deg * Math.PI) / 360, s = Math.sin(a), n = norm(axis);
  return [n[0] * s, n[1] * s, n[2] * s, Math.cos(a)];
};
const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];

/** Un maillage en construction : sommets (position, normale, uv, couleur, os) et triangles. */
class Mesh {
  pos = []; nor = []; uv = []; col = []; joint = []; idx = [];
  get count() { return this.pos.length / 3; }

  vertex(p, n, color, joint = 0, uv = [0.75, 0.5]) {
    this.pos.push(...p); this.nor.push(...norm(n)); this.uv.push(...uv); this.col.push(...color, 1); this.joint.push(joint);
    return this.count - 1;
  }

  /**
   * Une forme de révolution autour du segment a → b : `profile` donne, pour chaque anneau, la
   * position le long du segment (0..1, peut dépasser) et le rayon. Normales lisses.
   * `squash` aplatit la section (x, z) ; `uvOf` donne l'uv d'un point (sinon le coin blanc).
   */
  lathe(a, b, profile, color, joint, { sides = 12, squash = [1, 1], uvOf = null } = {}) {
    const axis = norm(sub(b, a)), len = Math.hypot(...sub(b, a));
    const side = norm(cross(Math.abs(axis[1]) > 0.9 ? X : Y, axis)), fwd = cross(axis, side);
    const base = this.count, rings = profile.length;
    for (let r = 0; r < rings; r++) {
      const [t, rad] = profile[r];
      // Pente du profil, pour la normale.
      const [t0, r0] = profile[Math.max(0, r - 1)], [t1, r1] = profile[Math.min(rings - 1, r + 1)];
      const dt = (t1 - t0) * len, dr = r1 - r0, l = Math.hypot(dt, dr) || 1;
      for (let s = 0; s <= sides; s++) {
        const ang = (s / sides) * 2 * Math.PI, cs = Math.cos(ang) * squash[0], sn = Math.sin(ang) * squash[1];
        const out = [side[0] * cs + fwd[0] * sn, side[1] * cs + fwd[1] * sn, side[2] * cs + fwd[2] * sn];
        const p = [a[0] + axis[0] * t * len + out[0] * rad, a[1] + axis[1] * t * len + out[1] * rad, a[2] + axis[2] * t * len + out[2] * rad];
        const no = [side[0] * cs / squash[0] ** 2 + fwd[0] * sn / squash[1] ** 2, side[1] * cs / squash[0] ** 2 + fwd[1] * sn / squash[1] ** 2, side[2] * cs / squash[0] ** 2 + fwd[2] * sn / squash[1] ** 2];
        const nn = norm(no);
        const n = [nn[0] * dt / l - axis[0] * dr / l, nn[1] * dt / l - axis[1] * dr / l, nn[2] * dt / l - axis[2] * dr / l];
        this.vertex(p, rad < 1e-6 ? (r === 0 ? axis.map((v) => -v) : axis) : n, color, joint, uvOf ? uvOf(p) : undefined);
      }
    }
    for (let r = 0; r < rings - 1; r++)
      for (let s = 0; s < sides; s++) {
        const i = base + r * (sides + 1) + s, j = i + sides + 1;
        this.idx.push(i, j, i + 1, i + 1, j, j + 1);
      }
  }

  /** Une capsule de a à b (demi-sphères aux bouts), rayons ra et rb. */
  capsule(a, b, ra, rb, color, joint, opts) {
    const len = Math.hypot(...sub(b, a)), cap = 4, profile = [];
    for (let k = 0; k <= cap; k++) {
      const ang = (k / cap) * Math.PI / 2;
      profile.push([-(ra * Math.cos(ang)) / len, ra * Math.sin(ang)]);
    }
    for (let k = cap; k >= 0; k--) {
      const ang = (k / cap) * Math.PI / 2;
      profile.push([1 + (rb * Math.cos(ang)) / len, rb * Math.sin(ang)]);
    }
    this.lathe(a, b, profile, color, joint, opts);
  }

  /** Un ellipsoïde de centre c et de rayons (x, y, z), entre deux latitudes (0 = bas, 1 = haut). */
  ellipsoid(c, r, color, joint, { from = 0, to = 1, rings = 8, ...opts } = {}) {
    const profile = [];
    for (let k = 0; k <= rings; k++) {
      const ang = (from + ((to - from) * k) / rings) * Math.PI;
      profile.push([(1 - Math.cos(ang)) / 2, Math.sin(ang)]);
    }
    this.lathe([c[0], c[1] - r[1], c[2]], [c[0], c[1] + r[1], c[2]], profile, color, joint, { ...opts, squash: [r[2], r[0]] });
  }

  /** Un triangle à facette (sommets propres, normale de la face). */
  facet(a, b, c, color, joint = 0) {
    const n = cross(sub(b, a), sub(c, a));
    const i = this.vertex(a, n, color, joint);
    this.vertex(b, n, color, joint);
    this.vertex(c, n, color, joint);
    this.idx.push(i, i + 1, i + 2);
  }
}

/** Un PNG RVBA sans dépendance. */
function png(w, h, rgba) {
  const crcTable = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Écrit un .glb : un maillage, ses nœuds, sa peau éventuelle, ses animations, sa texture éventuelle. */
function writeGlb(file, { meshes, nodes, scene, skin = null, animations = [], texture = null }) {
  const chunks = [], views = [], accessors = [];
  let size = 0;
  const view = (buf, target) => {
    const pad = (4 - (size % 4)) % 4;
    if (pad) chunks.push(Buffer.alloc(pad));
    size += pad;
    views.push({ buffer: 0, byteOffset: size, byteLength: buf.byteLength, ...(target ? { target } : {}) });
    chunks.push(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength));
    size += buf.byteLength;
    return views.length - 1;
  };
  const accessor = (arr, type, componentType, extra = {}, target) => {
    const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    accessors.push({ bufferView: view(arr, target), componentType, count: arr.length / n, type, ...extra });
    return accessors.length - 1;
  };
  const f32 = (a) => new Float32Array(a);

  const primitive = (mesh) => {
    const pos = f32(mesh.pos), min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i++) {
      min[i % 3] = Math.min(min[i % 3], pos[i]);
      max[i % 3] = Math.max(max[i % 3], pos[i]);
    }
    const attributes = {
      POSITION: accessor(pos, 'VEC3', 5126, { min, max }, 34962),
      NORMAL: accessor(f32(mesh.nor), 'VEC3', 5126, {}, 34962),
      TEXCOORD_0: accessor(f32(mesh.uv), 'VEC2', 5126, {}, 34962),
      COLOR_0: accessor(f32(mesh.col), 'VEC4', 5126, {}, 34962),
    };
    if (skin) {
      const j = new Uint8Array(mesh.count * 4), w = new Float32Array(mesh.count * 4);
      mesh.joint.forEach((k, i) => {
        j[i * 4] = k;
        w[i * 4] = 1;
      });
      attributes.JOINTS_0 = accessor(j, 'VEC4', 5121, {}, 34962);
      attributes.WEIGHTS_0 = accessor(w, 'VEC4', 5126, {}, 34962);
    }
    return { attributes, indices: accessor(new Uint16Array(mesh.idx), 'SCALAR', 5123, {}, 34963), material: 0 };
  };

  const json = {
    asset: { version: '2.0', generator: 'douar-exemples scripts/modeles.mjs' },
    scene: 0,
    scenes: [{ nodes: scene }],
    nodes,
    meshes: meshes.map((m) => ({ primitives: [primitive(m)] })),
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.9, ...(texture ? { baseColorTexture: { index: 0 } } : {}) } }],
  };
  if (skin) {
    const ibm = new Float32Array(skin.joints.length * 16);
    skin.pivots.forEach((p, k) => ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1], k * 16));
    json.skins = [{ joints: skin.joints, inverseBindMatrices: accessor(ibm, 'MAT4', 5126) }];
  }
  if (animations.length) {
    json.animations = animations.map((a) => {
      const samplers = [], channels = [];
      for (const c of a.channels) {
        const input = accessor(f32(c.times), 'SCALAR', 5126, { min: [c.times[0]], max: [c.times[c.times.length - 1]] });
        const output = accessor(f32(c.values.flat()), c.path === 'rotation' ? 'VEC4' : 'VEC3', 5126);
        samplers.push({ input, output, interpolation: 'LINEAR' });
        channels.push({ sampler: samplers.length - 1, target: { node: c.node, path: c.path } });
      }
      return { name: a.name, samplers, channels };
    });
  }
  if (texture) {
    json.images = [{ bufferView: view(texture), mimeType: 'image/png' }];
    json.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }];
    json.textures = [{ source: 0, sampler: 0 }];
  }
  json.accessors = accessors;
  json.bufferViews = views;
  const binPad = (4 - (size % 4)) % 4;
  if (binPad) chunks.push(Buffer.alloc(binPad));
  const bin = Buffer.concat(chunks);
  json.buffers = [{ byteLength: bin.length }];
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + text.length + 8 + bin.length, 8);
  const h1 = Buffer.alloc(8), h2 = Buffer.alloc(8);
  h1.writeUInt32LE(text.length, 0); h1.writeUInt32LE(0x4e4f534a, 4);
  h2.writeUInt32LE(bin.length, 0); h2.writeUInt32LE(0x004e4942, 4);
  mkdirSync(dirname(file), { recursive: true });
  const out = Buffer.concat([head, h1, text, h2, bin]);
  writeFileSync(file, out);
  console.log(`${file} : ${meshes.reduce((n, m) => n + m.count, 0)} sommets, ${meshes.reduce((n, m) => n + m.idx.length / 3, 0)} triangles, ${(out.length / 1024).toFixed(1)} ko`);
}

// ---------------------------------------------------------------- l'explorateur
function explorateur() {
  // Os : nom, parent, pivot (m, dans le repère du modèle).
  const bones = [
    ['Bassin', -1, [0, 0.86, 0]],
    ['Buste', 0, [0, 0.95, 0]],
    ['Tete', 1, [0, 1.42, 0]],
    ['BrasG', 1, [0.3, 1.34, 0]],
    ['AvantBrasG', 3, [0.34, 1.07, 0]],
    ['BrasD', 1, [-0.3, 1.34, 0]],
    ['AvantBrasD', 5, [-0.34, 1.07, 0]],
    ['CuisseG', 0, [0.12, 0.84, 0]],
    ['TibiaG', 7, [0.13, 0.46, 0]],
    ['CuisseD', 0, [-0.12, 0.84, 0]],
    ['TibiaD', 9, [-0.13, 0.46, 0]],
  ];
  const B = Object.fromEntries(bones.map((b, i) => [b[0], i]));
  const skinC = lin('#f2c29b'), pants = lin('#2d3f6b'), shoes = lin('#f4f1e6'), sole = lin('#3a3340');
  const bag = lin('#ffcf3f'), strap = lin('#8a5a2b'), cap = lin('#f6f4ee'), visor = lin('#e8503a'), hair = lin('#4a2f24'), eye = lin('#1e1a22');
  const sleeve = lin('#ee5a3c'), white = [1, 1, 1];
  const m = new Mesh();

  // Buste : la veste est dans la moitié gauche de la texture, projetée de face.
  const jacket = (p) => [0.02 + 0.46 * (0.5 + p[0] / 0.56), 0.03 + 0.94 * (1 - (p[1] - 0.86) / 0.62)];
  m.ellipsoid([0, 1.16, 0], [0.27, 0.3, 0.19], white, B.Buste, { uvOf: jacket, rings: 10, sides: 16 });
  m.ellipsoid([0, 0.9, 0], [0.23, 0.14, 0.17], pants, B.Bassin, { sides: 14 });
  // Sac à dos et ses bretelles.
  m.ellipsoid([0, 1.17, -0.2], [0.2, 0.24, 0.13], bag, B.Buste, { sides: 12 });
  m.ellipsoid([0, 1.33, -0.21], [0.16, 0.08, 0.11], lin('#f5b82e'), B.Buste, { sides: 10, rings: 6 });
  for (const s of [1, -1]) m.capsule([0.15 * s, 1.38, -0.1], [0.17 * s, 1.0, 0.15], 0.035, 0.035, strap, B.Buste, { sides: 6 });

  // Tête, cheveux, casquette, yeux.
  m.ellipsoid([0, 1.6, 0.01], [0.21, 0.2, 0.2], skinC, B.Tete, { sides: 16, rings: 10 });
  m.ellipsoid([0, 1.61, -0.02], [0.225, 0.21, 0.215], hair, B.Tete, { from: 0.42, to: 1, sides: 16, rings: 6 });
  m.ellipsoid([0, 1.66, 0], [0.228, 0.17, 0.222], cap, B.Tete, { from: 0.5, to: 1, sides: 16, rings: 6 });
  m.ellipsoid([0, 1.665, 0.2], [0.15, 0.022, 0.12], visor, B.Tete, { sides: 12, rings: 4 });
  m.ellipsoid([0, 1.83, 0], [0.035, 0.02, 0.035], visor, B.Tete, { sides: 8, rings: 4 });
  for (const s of [1, -1]) m.ellipsoid([0.075 * s, 1.59, 0.19], [0.024, 0.034, 0.016], eye, B.Tete, { sides: 8, rings: 5 });
  m.capsule([0, 1.4, 0], [0, 1.46, 0], 0.075, 0.075, skinC, B.Tete, { sides: 8 });

  for (const [s, up, fore] of [[1, B.BrasG, B.AvantBrasG], [-1, B.BrasD, B.AvantBrasD]]) {
    m.capsule([0.3 * s, 1.33, 0], [0.34 * s, 1.08, 0], 0.075, 0.065, sleeve, up, { sides: 10 });
    m.capsule([0.34 * s, 1.06, 0], [0.345 * s, 0.86, 0.02], 0.06, 0.052, skinC, fore, { sides: 10 });
    m.ellipsoid([0.345 * s, 0.8, 0.025], [0.06, 0.07, 0.065], skinC, fore, { sides: 8, rings: 6 });
  }
  for (const [s, thigh, shin] of [[1, B.CuisseG, B.TibiaG], [-1, B.CuisseD, B.TibiaD]]) {
    m.capsule([0.12 * s, 0.82, 0], [0.13 * s, 0.48, 0], 0.1, 0.082, pants, thigh, { sides: 10 });
    m.capsule([0.13 * s, 0.45, 0], [0.13 * s, 0.14, -0.01], 0.078, 0.066, pants, shin, { sides: 10 });
    m.ellipsoid([0.13 * s, 0.065, 0.045], [0.085, 0.065, 0.15], shoes, shin, { sides: 10, rings: 6 });
    m.ellipsoid([0.13 * s, 0.022, 0.045], [0.088, 0.022, 0.153], sole, shin, { sides: 10, rings: 4 });
  }

  // Texture : la veste à gauche (fermeture, bande claire, col, poches), du blanc à droite.
  const W = 128, H = 64, px = new Uint8Array(W * H * 4).fill(255);
  const put = (x, y, hex) => px.set([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), (y * W + x) * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < 64; x++) {
      let c = '#ee5a3c';
      if (y > 20 && y < 29) c = '#fff3e0';                       // bande de poitrine
      if (y >= 29 && y < 31) c = '#c9432b';
      if (y > 52) c = '#c9432b';                                 // ourlet
      if (y < 7) c = '#fff3e0';                                  // col
      if (Math.abs(x - 32) < 1.5 && y >= 5) c = '#7a2a1c';       // fermeture
      if (y > 38 && y < 41 && (Math.abs(x - 22) < 5 || Math.abs(x - 42) < 5)) c = '#c9432b';   // poches
      put(x, y, c);
    }

  // Animations : des sinusoïdes échantillonnées, bouclées.
  const N = 16;
  const loop = (duration, fn) => {
    const times = [], values = [];
    for (let k = 0; k <= N; k++) {
      times.push((duration * k) / N);
      values.push(fn((k % N) / N * 2 * Math.PI, k / N));
    }
    return { times, values };
  };
  const rot = (node, duration, fn) => ({ node, path: 'rotation', ...loop(duration, fn) });
  const pivot = (name) => {
    const b = bones[B[name]], p = b[1] >= 0 ? bones[b[1]][2] : [0, 0, 0];
    return sub(b[2], p);
  };
  const move = (name, duration, fn) => ({ node: B[name], path: 'translation', ...loop(duration, (a, u) => { const d = fn(a, u), p = pivot(name); return [p[0] + d[0], p[1] + d[1], p[2] + d[2]]; }) });
  const s = Math.sin, c = Math.cos;

  /** Marche ou course : amplitude des membres, rebond du bassin, inclinaison du buste. */
  const stride = (name, T, leg, knee, arm, elbow, bob, lean) => ({
    name,
    channels: [
      move('Bassin', T, (a) => [0, -bob * 0.6 + bob * Math.abs(s(a)), 0]),
      rot(B.Bassin, T, (a) => qmul(quat(Y, 5 * s(a)), quat(X, lean * 0.4))),
      rot(B.Buste, T, (a) => qmul(quat(Y, -9 * s(a)), quat(X, lean))),
      rot(B.Tete, T, (a) => qmul(quat(Y, 4 * s(a)), quat(X, -lean * 0.8))),
      rot(B.CuisseG, T, (a) => quat(X, -leg * s(a) - leg * 0.15)),
      rot(B.CuisseD, T, (a) => quat(X, leg * s(a) - leg * 0.15)),
      rot(B.TibiaG, T, (a) => quat(X, knee * (0.25 + 0.75 * Math.max(0, c(a + 0.5))))),
      rot(B.TibiaD, T, (a) => quat(X, knee * (0.25 + 0.75 * Math.max(0, -c(a + 0.5))))),
      rot(B.BrasG, T, (a) => qmul(quat(X, arm * s(a)), quat(Z, 6))),
      rot(B.BrasD, T, (a) => qmul(quat(X, -arm * s(a)), quat(Z, -6))),
      rot(B.AvantBrasG, T, (a) => quat(X, -elbow * (0.6 + 0.4 * s(a)))),
      rot(B.AvantBrasD, T, (a) => quat(X, -elbow * (0.6 - 0.4 * s(a)))),
    ],
  });
  const animations = [
    {
      name: 'Repos',
      channels: [
        move('Buste', 2.6, (a) => [0, 0.008 * s(a), 0]),
        rot(B.Buste, 2.6, (a) => quat(X, 1.5 * s(a))),
        rot(B.Tete, 2.6, (a) => qmul(quat(Y, 10 * s(a)), quat(X, 2 * c(a)))),
        rot(B.BrasG, 2.6, (a) => qmul(quat(Z, 7 + 2 * s(a)), quat(X, 3 * c(a)))),
        rot(B.BrasD, 2.6, (a) => qmul(quat(Z, -7 - 2 * s(a)), quat(X, -3 * c(a)))),
        rot(B.AvantBrasG, 2.6, () => quat(X, -12)),
        rot(B.AvantBrasD, 2.6, () => quat(X, -12)),
      ],
    },
    stride('Marche', 0.9, 30, 50, 28, 25, 0.025, 4),
    stride('Course', 0.56, 48, 95, 55, 80, 0.06, 13),
    {
      name: 'Joie',
      channels: [
        move('Bassin', 0.9, (_, u) => [0, 0.32 * Math.max(0, s(u * Math.PI)) ** 0.8, 0]),
        rot(B.BrasG, 0.9, (_, u) => quat(Z, 7 + 150 * s(u * Math.PI) ** 0.5)),
        rot(B.BrasD, 0.9, (_, u) => quat(Z, -7 - 150 * s(u * Math.PI) ** 0.5)),
        rot(B.AvantBrasG, 0.9, (_, u) => quat(X, -12 - 20 * s(u * Math.PI))),
        rot(B.AvantBrasD, 0.9, (_, u) => quat(X, -12 - 20 * s(u * Math.PI))),
        rot(B.Tete, 0.9, (_, u) => quat(X, -14 * s(u * Math.PI))),
        rot(B.CuisseG, 0.9, (_, u) => quat(X, -22 * s(u * Math.PI))),
        rot(B.CuisseD, 0.9, (_, u) => quat(X, -22 * s(u * Math.PI))),
        rot(B.TibiaG, 0.9, (_, u) => quat(X, 50 * s(u * Math.PI))),
        rot(B.TibiaD, 0.9, (_, u) => quat(X, 50 * s(u * Math.PI))),
      ],
    },
  ];

  // Nœuds : les os (0..n-1), puis le maillage.
  const nodes = bones.map(([name], i) => ({
    name,
    translation: pivot(name),
    children: bones.map((b, k) => (b[1] === i ? k : -1)).filter((k) => k >= 0),
  }));
  nodes.forEach((n) => !n.children.length && delete n.children);
  nodes.push({ name: 'Explorateur', mesh: 0, skin: 0 });
  writeGlb(join(OUT, 'explorateur.glb'), {
    meshes: [m], nodes, scene: [0, nodes.length - 1],
    skin: { joints: bones.map((_, i) => i), pivots: bones.map((b) => b[2]) },
    animations, texture: png(W, H, px),
  });
}

// ---------------------------------------------------------------- la balise
function balise() {
  const m = new Mesh();
  const gold = lin('#ffd23f'), light = lin('#fff2a8'), deep = lin('#ff9f1c'), ring = lin('#ffffff');
  // Un cristal à huit faces, pointe en bas, facettes franches.
  const n = 6, top = [0, 1.0, 0], bottom = [0, 0, 0], r = 0.34, mid = 0.62;
  for (let k = 0; k < n; k++) {
    const a0 = (k / n) * 2 * Math.PI, a1 = ((k + 1) / n) * 2 * Math.PI;
    const p0 = [r * Math.cos(a0), mid, r * Math.sin(a0)], p1 = [r * Math.cos(a1), mid, r * Math.sin(a1)];
    m.facet(top, p1, p0, k % 2 ? light : gold, 0);
    m.facet(bottom, p0, p1, k % 2 ? gold : deep, 0);
  }
  // Un anneau qui tourne à l'envers autour de lui (nœud 2).
  const R = 0.52, t = 0.035, seg = 20;
  const base = m.count;
  for (let k = 0; k <= seg; k++) {
    const a = (k / seg) * 2 * Math.PI, cx = Math.cos(a), cz = Math.sin(a);
    for (let q = 0; q < 4; q++) {
      const b = (q / 4) * 2 * Math.PI + Math.PI / 4, o = Math.cos(b) * t, up = Math.sin(b) * t;
      m.vertex([(R + o) * cx, 0.5 + up, (R + o) * cz], [Math.cos(b) * cx, Math.sin(b), Math.cos(b) * cz], ring, 1);
    }
  }
  for (let k = 0; k < seg; k++)
    for (let q = 0; q < 4; q++) {
      const i = base + k * 4 + q, j = base + k * 4 + ((q + 1) % 4);
      m.idx.push(i, i + 4, j, j, i + 4, j + 4);
    }

  // Deux maillages rigides : le cristal (nœud 1) et l'anneau (nœud 2), sous un nœud qui flotte.
  const part = (joint) => {
    const out = new Mesh(), map = new Map();
    for (let i = 0; i < m.count; i++)
      if (m.joint[i] === joint) map.set(i, out.vertex(m.pos.slice(i * 3, i * 3 + 3), m.nor.slice(i * 3, i * 3 + 3), m.col.slice(i * 4, i * 4 + 3)));
    for (let i = 0; i < m.idx.length; i += 3) if (map.has(m.idx[i])) out.idx.push(map.get(m.idx[i]), map.get(m.idx[i + 1]), map.get(m.idx[i + 2]));
    return out;
  };
  const T = 3.2, K = 16, times = [], spin = [], back = [], bob = [];
  for (let k = 0; k <= K; k++) {
    const u = k / K;
    times.push(T * u);
    spin.push(quat(Y, 360 * u));
    back.push(qmul(quat(Y, -360 * u), quat(X, 16)));
    bob.push([0, 0.12 * Math.sin(u * 2 * Math.PI), 0]);
  }
  writeGlb(join(OUT, 'balise.glb'), {
    scene: [0],
    meshes: [part(0), part(1)],
    nodes: [
      { name: 'Balise', children: [1, 2] },
      { name: 'Cristal', mesh: 0 },
      { name: 'Anneau', mesh: 1, rotation: quat(X, 16) },
    ],
    animations: [{
      name: 'Tourne',
      channels: [
        { node: 0, path: 'translation', times, values: bob },
        { node: 1, path: 'rotation', times, values: spin },
        { node: 2, path: 'rotation', times, values: back },
      ],
    }],
  });
}

explorateur();
balise();
