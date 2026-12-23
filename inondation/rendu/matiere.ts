// La trame commune : une tuile de 256 px qui se répète, avec ses réductions. Une seule lecture filtrée donne des
// rides, des nuages ou de la mousse, sans grouillement au loin (la réduction aplatit d'elle-même les pentes).
//   rouge, vert : pente des rides (est, nord), 0,5 = plat ;  bleu : bruit de nuages ;  alpha : bulles de mousse.

const N = 256;

function tuile(): Uint8Array[] {
  let g = 20251223;
  const alea = () => { g = (Math.imul(g, 1664525) + 1013904223) >>> 0; return g / 4294967296; };
  const cos = new Float32Array(N), pi2 = 2 * Math.PI, R = new Float32Array(N * N * 4);
  for (let i = 0; i < N; i++) cos[i] = Math.cos((pi2 * i) / N);
  // Rides : des ondes entières sur la tuile, dans toutes les directions, plus faibles quand elles sont courtes.
  for (let k = 0; k < 56; k++) {
    const f = 4 + 24 * alea() ** 1.6, a = alea() * pi2, kx = Math.round(f * Math.cos(a)), ky = Math.round(f * Math.sin(a)), ph = Math.floor(alea() * N), amp = 1 / (1 + 0.10 * Math.hypot(kx, ky));
    const l = Math.hypot(kx, ky) || 1;
    for (let y = 0; y < N; y++) for (let x = 0, o = y * N * 4; x < N; x++, o += 4) { const c = cos[(((kx * x + ky * y + ph) % N) + N) % N] * amp; R[o] += (c * kx) / l; R[o + 1] += (c * ky) / l; }
  }
  // Nuages : bruit de valeur sur cinq octaves, périodique.
  const lisse = (t: number) => t * t * (3 - 2 * t);
  for (let o = 0, cote = 4, amp = 0.5; o < 6; o++, cote *= 2, amp *= 0.56) {
    const v = Float32Array.from({ length: cote * cote }, alea), pas = N / cote;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const u = x / pas, w = y / pas, i = Math.floor(u), j = Math.floor(w), a = lisse(u - i), b = lisse(w - j), i1 = (i + 1) % cote, j1 = (j + 1) % cote;
      R[(y * N + x) * 4 + 2] += amp * ((v[j * cote + i] * (1 - a) + v[j * cote + i1] * a) * (1 - b) + (v[j1 * cote + i] * (1 - a) + v[j1 * cote + i1] * a) * b);
    }
  }
  // Mousse : distance au germe le plus proche ; les parois des bulles sont blanches.
  const G = 26, germes = Array.from({ length: G * G }, () => [alea(), alea()]);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = (x / N) * G, w = (y / N) * G, i = Math.floor(u), j = Math.floor(w);
    let d1 = 9, d2 = 9;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const q = germes[((j + b + G) % G) * G + ((i + a + G) % G)], d = Math.hypot(i + a + q[0] - u, j + b + q[1] - w);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    R[(y * N + x) * 4 + 3] = 1 - Math.min(1, (d2 - d1) * 1.5);
  }
  let e = 0, bas = 9, haut = -9;
  for (let i = 0; i < N * N; i++) { e += R[4 * i] ** 2 + R[4 * i + 1] ** 2; bas = Math.min(bas, R[4 * i + 2]); haut = Math.max(haut, R[4 * i + 2]); }
  e = Math.sqrt(e / (2 * N * N));
  for (let i = 0; i < N * N; i++) {
    R[4 * i] = 0.5 + (0.17 * R[4 * i]) / e; R[4 * i + 1] = 0.5 + (0.17 * R[4 * i + 1]) / e; R[4 * i + 2] = (R[4 * i + 2] - bas) / (haut - bas);
  }
  const niveaux: Uint8Array[] = [];
  for (let c = N, src = R; ; c /= 2) {
    niveaux.push(Uint8Array.from(src, (v) => Math.max(0, Math.min(255, Math.round(v * 255)))));
    if (c === 1) return niveaux;
    const m = c / 2, dst = new Float32Array(m * m * 4);
    for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) for (let k = 0; k < 4; k++) {
      const o = (2 * y * c + 2 * x) * 4 + k;
      dst[(y * m + x) * 4 + k] = (src[o] + src[o + 4] + src[o + 4 * c] + src[o + 4 * c + 4]) / 4;
    }
    src = dst;
  }
}

export function creerTrame(d: GPUDevice): GPUTexture {
  const n = tuile(), t = d.createTexture({ label: 'trame', size: [N, N], format: 'rgba8unorm', mipLevelCount: n.length, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  n.forEach((o, i) => d.queue.writeTexture({ texture: t, mipLevel: i }, o as Uint8Array<ArrayBuffer>, { bytesPerRow: 4 * (N >> i) }, [N >> i, N >> i]));
  return t;
}
