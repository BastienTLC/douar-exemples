// La distance de chaque voxel à l'obstacle le plus proche, en compute shader : une transformée euclidienne
// EXACTE, un axe après l'autre (x, puis y, puis z). Chaque passe cherche en s'éloignant et s'arrête dès que le
// chemin parcouru dépasse ce qu'elle a déjà : près des obstacles, là où sont presque tous les calculs utiles, c'est
// immédiat. Au-delà de 63,75 m la grille ne sait plus compter (255), on ne cherche pas plus loin.
//
// Trois tampons seulement (les voxels en bits, un octet puis deux par voxel) : tout tient dans les limites WebGPU
// par défaut, 84 Mo au plus par tampon pour 512 × 512 × 160. Le travail est coupé en tranches : la carte, qui
// partage le même GPU, continue de se dessiner entre deux.

const CODE = /* wgsl */ `
struct P { nx: u32, ny: u32, nz: u32, debut: u32, r: u32, rz: u32, pas2: f32, pasZ: f32 };
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> bits: array<u32>;
@group(0) @binding(2) var<storage, read_write> a: array<u32>;   // u8 : écart en x (255 = rien), puis la distance finale
@group(0) @binding(3) var<storage, read_write> b: array<u32>;   // u16 : distance au carré dans le plan, en voxels

fn ecartX(x: u32, rang: u32) -> u32 {
  let m = i32(x >> 5u); let s = x & 31u; let n = i32(p.nx >> 5u); let tour = i32(p.r >> 5u) + 1;
  var d = 255u;
  for (var i = 0; i <= tour && m - i >= 0; i++) {
    var v = bits[rang + u32(m - i)];
    if (i == 0) { v &= 0xffffffffu >> (31u - s); }
    if (v != 0u) { d = x - (u32(m - i) * 32u + firstLeadingBit(v)); break; }
  }
  for (var i = 0; i <= tour && m + i < n; i++) {
    var v = bits[rang + u32(m + i)];
    if (i == 0) { v &= 0xffffffffu << s; }
    if (v != 0u) { d = min(d, u32(m + i) * 32u + firstTrailingBit(v) - x); break; }
  }
  return select(d, 255u, d > p.r);
}

@compute @workgroup_size(8, 8, 1) fn passeX(@builtin(global_invocation_id) g: vec3u) {
  let k = g.z + p.debut; let ligne = k * p.ny + g.y; let rang = ligne * (p.nx >> 5u); let x = g.x * 4u;
  a[ligne * (p.nx >> 2u) + g.x] = ecartX(x, rang) | (ecartX(x + 1u, rang) << 8u) | (ecartX(x + 2u, rang) << 16u) | (ecartX(x + 3u, rang) << 24u);
}

fn carres(i: u32, d: u32, dy2: u32) -> vec2u {
  let v = (vec2u(a[i]) >> vec2u(d, d + 8u)) & vec2u(255u);
  return select(v * v + dy2, vec2u(65535u), v == vec2u(255u));
}

@compute @workgroup_size(8, 8, 1) fn passeY(@builtin(global_invocation_id) g: vec3u) {
  let k = g.z + p.debut; let x = g.x * 2u; let dec = (x & 2u) * 8u; let l = p.nx >> 2u; let o = k * p.ny * l + (x >> 2u);
  var m = vec2u(65535u);
  for (var d = 0u; d <= p.r; d++) {
    let d2 = d * d;
    if (d2 >= max(m.x, m.y)) { break; }
    if (g.y >= d) { m = min(m, carres(o + (g.y - d) * l, dec, d2)); }
    if (d > 0u && g.y + d < p.ny) { m = min(m, carres(o + (g.y + d) * l, dec, d2)); }
  }
  b[(k * p.ny + g.y) * (p.nx >> 1u) + g.x] = m.x | (m.y << 16u);
}

fn plan(i: u32, dz2: f32) -> vec4f {
  let v = vec2u(b[i], b[i + 1u]); let q = vec4u(v.x & 0xffffu, v.x >> 16u, v.y & 0xffffu, v.y >> 16u);
  return select(vec4f(q) * p.pas2 + dz2, vec4f(1e9), q == vec4u(65535u));
}

@compute @workgroup_size(8, 1, 8) fn passeZ(@builtin(global_invocation_id) g: vec3u) {
  if (g.z >= p.nz) { return; }
  let j = g.y + p.debut; let l = p.nx >> 1u; let s = p.ny * l; let o = j * l + g.x * 2u;
  var m = vec4f(4096.0);   // 64 m : le plafond de la grille
  for (var d = 0u; d <= p.rz; d++) {
    let dz = f32(d) * p.pasZ; let d2 = dz * dz;
    if (d2 >= max(max(m.x, m.y), max(m.z, m.w))) { break; }
    if (g.z >= d) { m = min(m, plan(o + (g.z - d) * s, d2)); }
    if (d > 0u && g.z + d < p.nz) { m = min(m, plan(o + (g.z + d) * s, d2)); }
  }
  let q = min(vec4u(sqrt(m) * 4.0 + 0.5), vec4u(255u));
  a[(g.z * p.ny + j) * (p.nx >> 2u) + g.x] = q.x | (q.y << 8u) | (q.z << 16u) | (q.w << 24u);
}
`;

const PASSES = ['passeX', 'passeY', 'passeZ'] as const;
type Outils = { disposition: GPUBindGroupLayout; passes: GPUComputePipeline[] };
const outils = new WeakMap<GPUDevice, Promise<Outils>>();

function preparer(device: GPUDevice): Promise<Outils> {
  let o = outils.get(device);
  if (!o) {
    const C = GPUShaderStage.COMPUTE, module = device.createShaderModule({ label: 'distances', code: CODE });
    const disposition = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: C, buffer: { type: 'uniform', hasDynamicOffset: true } }, { binding: 1, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: C, buffer: { type: 'storage' } }, { binding: 3, visibility: C, buffer: { type: 'storage' } }] });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [disposition] });
    o = Promise.all(PASSES.map((entryPoint) => device.createComputePipelineAsync({ layout, compute: { module, entryPoint } }))).then((passes) => ({ disposition, passes }));
    outils.set(device, o);
  }
  return o;
}

/** Laisse passer une image : le fil principal ne reste jamais pris plus de quelques millisecondes. */
const souffler = () => new Promise<void>((ok) => setTimeout(ok, 0));

/**
 * Quarts de mètre (0 à 255), au format de `Grille.dist`. `bits` : un bit par voxel, rangées de nx / 32 mots (nx
 * multiple de 32). Échoue si l'appareil est perdu ou trop petit : l'appelant passe alors au processeur.
 */
export async function distancesGPU(device: GPUDevice, bits: Uint32Array, nx: number, ny: number, nz: number, pas: number, pasZ: number, signal?: AbortSignal): Promise<Uint8Array> {
  const N = nx * ny * nz, r = Math.ceil(63.75 / pas), rz = Math.ceil(63.75 / pasZ);
  if (nx % 32 || r > 180) throw new Error('grille non prise en charge par le GPU');
  if (2 * N > Math.min(device.limits.maxStorageBufferBindingSize, device.limits.maxBufferSize)) throw new Error('grille trop grande pour ce GPU');
  const { disposition, passes } = await preparer(device);
  signal?.throwIfAborted();
  const S = GPUBufferUsage.STORAGE, tampons: GPUBuffer[] = [];
  const tampon = (size: number, usage: number) => { const t = device.createBuffer({ size, usage }); tampons.push(t); return t; };
  try {
    const TR = 8, CASE = device.limits.minUniformBufferOffsetAlignment, uni = tampon(2 * TR * CASE, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    const plein = tampon(bits.byteLength, S | GPUBufferUsage.COPY_DST), a = tampon(N, S | GPUBufferUsage.COPY_SRC), b = tampon(2 * N, S), lu = tampon(N, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
    device.queue.writeBuffer(plein, 0, bits as Uint32Array<ArrayBuffer>);
    // Les passes x et y avancent par tranches d'altitude, la passe z par bandes du sud au nord.
    const tk = Math.ceil(nz / TR), tj = Math.ceil(ny / TR), u = new ArrayBuffer(2 * TR * CASE);
    for (let t = 0; t < 2 * TR; t++) {
      new Uint32Array(u, t * CASE, 6).set([nx, ny, nz, t < TR ? t * tk : (t - TR) * tj, r, rz]);
      new Float32Array(u, t * CASE + 24, 2).set([pas * pas, pasZ]);
    }
    device.queue.writeBuffer(uni, 0, u);
    const groupe = device.createBindGroup({ layout: disposition, entries: [{ binding: 0, resource: { buffer: uni, size: 32 } }, ...[plein, a, b].map((buffer, i) => ({ binding: i + 1, resource: { buffer } }))] });
    const lancer = async (passe: number, t: number, x: number, y: number, z: number) => {
      const enc = device.createCommandEncoder(), c = enc.beginComputePass();
      c.setPipeline(passes[passe]); c.setBindGroup(0, groupe, [t * CASE]); c.dispatchWorkgroups(x, y, z); c.end();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      signal?.throwIfAborted();
    };
    for (let t = 0; t < TR; t++) {
      const h = Math.min(tk, nz - t * tk);
      if (h <= 0) break;
      await lancer(0, t, nx / 32, Math.ceil(ny / 8), h);
      await lancer(1, t, nx / 16, Math.ceil(ny / 8), h);
    }
    for (let t = 0; t < TR; t++) {
      const h = Math.min(tj, ny - t * tj);
      if (h > 0) await lancer(2, TR + t, nx / 32, h, Math.ceil(nz / 8));
    }
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(a, 0, lu, 0, N);
    device.queue.submit([enc.finish()]);
    await lu.mapAsync(GPUMapMode.READ);
    const out = new Uint8Array(N), bloc = nx * ny * 16;
    for (let o = 0; o < N; o += bloc) { out.set(new Uint8Array(lu.getMappedRange(o, Math.min(bloc, N - o))), o); await souffler(); signal?.throwIfAborted(); }
    lu.unmap();
    // Un tampon refusé faute de mémoire laisse des zéros partout : tout serait obstacle.
    if (out[N - 1] === 0 && !(bits[bits.length - 1] >>> 31)) throw new Error('le GPU n’a rien calculé');
    return out;
  } finally { for (const t of tampons) t.destroy(); }
}
