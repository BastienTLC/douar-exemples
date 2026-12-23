// Avant qu'une station soit ouverte, il n'y a pas de carte : un massif inventé tient la place. Un relief de bruit,
// lu par colonnes de l'avant vers l'arrière (« voxel space »), en quatre tons de neige. Calculé une fois, puis une image fixe.
const T = 256;
function relief(graine: number) {
  const g = new Float32Array(T * T), A = new Float32Array(T * T);
  let s = graine; const hasard = () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; for (let i = 0; i < g.length; i++) g[i] = hasard();
  const G = (i: number, j: number) => g[(j & 255) * T + (i & 255)];
  const lire = (x: number, y: number) => { const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b); return (G(i, j) * (1 - u) + G(i + 1, j) * u) * (1 - v) + (G(i, j + 1) * (1 - u) + G(i + 1, j + 1) * u) * v; };
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    let f = 5, a = 0.52, h = 0, w = 1; for (let o = 0; o < 6; o++) { const n = 1 - Math.abs(2 * lire((x / T) * f + o * 7.3, (y / T) * f + o * 3.1) - 1), r = n * n * w; h += r * a; w = Math.min(1, r * 1.6); f *= 2.03; a *= 0.47; }
    A[y * T + x] = h;
  }
  return A;
}
export function decor(toile: HTMLCanvasElement, nuit: boolean) {
  const e = Math.min(1, 460 / Math.max(1, innerWidth)) * (innerWidth < 500 ? 1.15 : 1.5), W = Math.max(120, Math.round(innerWidth * e)), H = Math.max(160, Math.round(innerHeight * e)); toile.width = W; toile.height = H;
  const c = toile.getContext('2d'); if (!c) return; const im = c.createImageData(W, H), px = new Uint32Array(im.data.buffer), A = relief(4321);
  const alt = (x: number, y: number) => { x = ((x % T) + T) % T; y = ((y % T) + T) % T; const i = x | 0, j = y | 0, u = x - i, v = y - j, i1 = (i + 1) % T, j1 = (j + 1) % T; return (A[j * T + i] * (1 - u) + A[j * T + i1] * u) * (1 - v) + (A[j1 * T + i] * (1 - u) + A[j1 * T + i1] * u) * v; };
  const rvb = (r: number, g: number, b: number) => (255 << 24) | (b << 16) | (g << 8) | r, mele = (a: number[], b: number[], k: number) => rvb(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k);
  const ciel = nuit ? [[9, 16, 30], [38, 56, 88]] : [[92, 160, 214], [226, 239, 247]], air = ciel[1], tons = nuit ? [[104, 124, 160], [74, 93, 130], [52, 69, 104], [35, 49, 80]] : [[255, 255, 255], [226, 236, 246], [176, 200, 224], [126, 158, 194]], bois = nuit ? [[22, 38, 54], [12, 22, 34]] : [[74, 112, 116], [38, 70, 80]];
  for (let y = 0; y < H; y++) px.fill(mele(ciel[0], ciel[1], Math.min(1, y / (H * 0.42))), y * W, y * W + W);
  const haut = new Int32Array(W).fill(H), horizon = H * 0.3, ech = H * 0.98, ox = 40, oy = 210, champ = Math.min(1.1, (0.62 * W) / H + 0.12);
  for (let z = 7; z < 150; z *= 1.0052) {
    const k = Math.min(1, Math.max(0, (z - 30) / 130)) ** 1.1; const r = z * 0.012 + 0.35;
    for (let x = 0; x < W; x++) {
      const X = ox + (x / W - 0.5) * 2 * champ * z, Y = oy - z, relief = 0.42 + 0.78 * Math.min(1, z / 46), a = alt(X, Y); let h = a * relief, v = 0;
      // Sous la limite des arbres, un sapin par case, décalé au hasard : un cône posé sur le relief.
      if (h < 0.4 + 0.1 * Math.sin(X * 0.35 + Y * 0.21)) {
        const i = Math.floor(X / 0.34), j = Math.floor(Y / 0.34), n = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453, r = n - Math.floor(n), dx = X / 0.34 - i - 0.5 - (r - 0.5) * 0.4, cone = 1 - 2.7 * Math.hypot(dx, Y / 0.34 - j - 0.5 - (((n * 7.3) % 1) + 1) % 1 * 0.5 + 0.25);
        if (r < 0.8 && cone > 0) { h += cone * (0.012 + 0.012 * r); v = mele(dx < 0 ? bois[0] : bois[1], air, k * 0.8); }
      }
      const y = Math.max(0, Math.round(horizon + ((1.06 - h) * 46 * ech) / (z * 1.55 + 18) - H * 0.02)); if (y >= haut[x]) continue;
      if (!v) { const ombre = (alt(X - r, Y) - alt(X + r, Y)) / r + 0.55 * (alt(X, Y + r) - alt(X, Y - r)) / r; v = mele(tons[ombre > 0.012 ? 0 : ombre > -0.022 ? 1 : ombre > -0.062 ? 2 : 3], air, k * 0.86); }
      for (let j = y; j < haut[x]; j++) px[j * W + x] = v; haut[x] = y;
    }
  }
  c.putImageData(im, 0, 0);
}
