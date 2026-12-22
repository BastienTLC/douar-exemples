// Transformée de distance euclidienne exacte (Felzenszwalb et Huttenlocher), sur le processeur : la
// référence des tests, et le secours sans calcul GPU.

/** `occupe` : 1 = obstacle. Rend des quarts de mètre (0 à 255), au format de `Grille.dist`. */
export function distances(occupe: Uint8Array, nx: number, ny: number, nz: number, pas: number, pasZ: number): Uint8Array {
  const INF = 1e12, f = new Float32Array(occupe.length), n = Math.max(nx, ny, nz);
  for (let i = 0; i < f.length; i++) f[i] = occupe[i] ? 0 : INF;
  const g = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const ligne = (o: number, saut: number, m: number, p: number) => {
    const p2 = p * p;
    let k = -1;
    for (let q = 0; q < m; q++) {
      g[q] = f[o + q * saut];
      if (g[q] >= INF) continue;
      let s = -Infinity;
      while (k >= 0) {
        const r = v[k];
        s = (g[q] - g[r] + p2 * (q * q - r * r)) / (2 * p2 * (q - r));
        if (s > z[k]) break;
        k--;
      }
      if (k < 0) s = -Infinity;
      v[++k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    if (k < 0) return;
    for (let q = 0, c = 0; q < m; q++) { while (z[c + 1] < q) c++; f[o + q * saut] = p2 * (q - v[c]) ** 2 + g[v[c]]; }
  };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) ligne((k * ny + j) * nx, 1, nx, pas);
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) ligne(k * ny * nx + i, nx, ny, pas);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) ligne(j * nx + i, nx * ny, nz, pasZ);
  const out = new Uint8Array(f.length);
  for (let i = 0; i < f.length; i++) out[i] = Math.min(255, Math.round(Math.sqrt(f[i]) * 4));
  return out;
}
