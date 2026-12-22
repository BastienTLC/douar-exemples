// Ce que les rayons du LiDAR touchent plus finement que des voxels de 2 m : les murs exacts (emprises BD TOPO,
// du sol au toit) et les vrais points LiDAR HD de la carte, rangés par voxel. Un impact sur une façade tombe
// sur le plan du mur ; sur un toit, sur le plan passé par les points voisins ; dans un arbre ou sur un câble,
// sur un point réellement mesuré.

import type { Monde } from '../types';
import type { Volume } from './volume';

/** Seaux de la table des points (une puissance de 2), un par voxel occupé, trois points chacun. */
const SEAUX = 1 << 20;
const LOT = 1 << 17;

/** Accès aux points rangés ; `table` (storage) et le groupe du volume doivent être déclarés. */
export const TABLE_WGSL = /* wgsl */ `
const SEAUX = ${SEAUX}u;
fn cleVoxel(v: vec3i) -> u32 { return u32(v.z * i32(G.n.x) * i32(G.n.y) + v.y * i32(G.n.x) + v.x) + 1u; }
fn melange(x: u32) -> u32 { var h = x * 0x9E3779B1u; h ^= h >> 15u; h *= 0x85EBCA77u; h ^= h >> 13u; return h; }
`;

const CONSTRUIRE = (volume: string) => /* wgsl */ `${volume}${TABLE_WGSL}
@group(0) @binding(0) var<storage, read> lot: array<vec4f>;
@group(0) @binding(1) var<storage, read_write> table: array<atomic<u32>>;
@group(0) @binding(2) var<uniform> N: vec4u;
@compute @workgroup_size(64) fn ranger(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= N.x) { return; }
  let p = lot[id.x]; let pas = vec3f(G.dims.w, G.dims.w, G.n.w);
  let v = vec3i(floor(p.xyz / pas));
  if (any(v < vec3i(0)) || any(v >= vec3i(G.n.xyz))) { return; }
  let q = vec3u(clamp(fract(p.xyz / pas), vec3f(0.0), vec3f(0.999)) * 1024.0);
  // Nature sur 2 bits : 0 végétation, 1 bâti, 2 le reste.
  let nat = select(select(2u, 1u, p.w == 2.0), 0u, p.w == 1.0);
  let mot = q.x | (q.y << 10u) | (q.z << 20u) | (nat << 30u);
  let cle = cleVoxel(v); let h = melange(cle);
  for (var k = 0u; k < 8u; k++) {
    let s = ((h + k) & (SEAUX - 1u)) * 4u;
    let r = atomicCompareExchangeWeak(&table[s], 0u, cle);
    if (r.exchanged || r.old_value == cle) { atomicStore(&table[s + 1u + (melange(id.x + N.y) % 3u)], mot | 1u); return; }
    if (r.old_value == 0u) { k--; }   // échec sans raison, permis par WGSL : on recommence
  }
}`;

export interface Relief {
  /** Deux vec4f par mur : ax, ay, bx, by | sol, toit, -, -. */
  murs: GPUBuffer;
  /** nx * ny + 1 débuts, puis les murs de chaque colonne. */
  colonnes: GPUBuffer;
  table: GPUBuffer;
  nMurs: number;
}

const pause = () => new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });

export class FabriqueRelief {
  private pl: Promise<GPUComputePipeline>;
  private g0: GPUBindGroupLayout;
  constructor(private volume: Volume, volumeCode: string) {
    const d = volume.device, c = GPUShaderStage.COMPUTE;
    this.g0 = d.createBindGroupLayout({ entries: [
      { binding: 0, visibility: c, buffer: { type: 'read-only-storage' } }, { binding: 1, visibility: c, buffer: { type: 'storage' } }, { binding: 2, visibility: c, buffer: { type: 'uniform' } },
    ] });
    this.pl = d.createComputePipelineAsync({ label: 'points par voxel', layout: d.createPipelineLayout({ bindGroupLayouts: [this.g0, volume.disposition] }), compute: { module: d.createShaderModule({ code: CONSTRUIRE(volumeCode) }), entryPoint: 'ranger' } });
  }

  /** Par petits morceaux : jamais plus de quelques millisecondes d'affilée sur le fil principal. */
  async faire(m: Monde): Promise<Relief | null> {
    const pl = await this.pl, d = this.volume.device, g = m.grille, perime = () => this.volume.monde !== m;
    let t0 = performance.now();
    const souffler = async () => { if (performance.now() - t0 > 4) { await pause(); t0 = performance.now(); } };

    // Les murs : chacun dans toutes les colonnes qu'il traverse.
    const murs: number[] = [], paires: number[] = [], compte = new Uint32Array(g.nx * g.ny + 1);
    for (const b of m.batiments) {
      for (const p of b.polygones) for (let i = 0; i < p.anneau.length; i++) {
        const a = p.anneau[i], c = p.anneau[(i + 1) % p.anneau.length];
        const ax = a[0] - g.x0, ay = a[1] - g.y0, bx = c[0] - g.x0, by = c[1] - g.y0, l = Math.hypot(bx - ax, by - ay);
        if (l < 0.05) continue;
        const id = murs.length / 8, n = Math.max(1, Math.ceil((l / g.pas) * 4));
        let avant = -1, dedans = false;
        for (let k = 0; k <= n; k++) {
          const ci = Math.floor((ax + ((bx - ax) * k) / n) / g.pas), cj = Math.floor((ay + ((by - ay) * k) / n) / g.pas);
          if (ci < 0 || cj < 0 || ci >= g.nx || cj >= g.ny) continue;
          const o = cj * g.nx + ci;
          if (o === avant) continue;
          avant = o; dedans = true; compte[o]++; paires.push(o, id);
        }
        if (dedans) murs.push(ax, ay, bx, by, p.sol - g.z0, p.toit - g.z0, 0, 0);
      }
      await souffler();
      if (perime()) return null;
    }
    const csr = new Uint32Array(compte.length + paires.length / 2);
    let s = compte.length;
    for (let i = 0; i < compte.length; i++) { csr[i] = s; s += compte[i]; }
    const ou = csr.slice(0, compte.length);
    for (let i = 0; i < paires.length; i += 2) csr[ou[paires[i]]++] = paires[i + 1];
    await pause(); t0 = performance.now();

    const tampon = (label: string, octets: number) => d.createBuffer({ label, size: Math.max(32, octets), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const r: Relief = { murs: tampon('murs', murs.length * 4), colonnes: tampon('murs par colonne', csr.byteLength), table: tampon('points par voxel', SEAUX * 16), nMurs: murs.length / 8 };
    d.queue.writeBuffer(r.murs, 0, new Float32Array(murs)); d.queue.writeBuffer(r.colonnes, 0, csr);

    const lot = tampon('lot', LOT * 16), n = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const groupe = d.createBindGroup({ layout: this.g0, entries: [lot, r.table, n].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    const total = m.points.length >> 2;
    for (let i = 0; i < total; i += LOT) {
      const k = Math.min(LOT, total - i);
      d.queue.writeBuffer(lot, 0, m.points as Float32Array<ArrayBuffer>, i * 4, k * 4);
      d.queue.writeBuffer(n, 0, new Uint32Array([k, i, 0, 0]));
      const enc = d.createCommandEncoder(), p = enc.beginComputePass();
      p.setPipeline(pl); p.setBindGroup(0, groupe); p.setBindGroup(1, this.volume.groupe!); p.dispatchWorkgroups(Math.ceil(k / 64)); p.end();
      d.queue.submit([enc.finish()]);
      await pause();
      if (perime()) { r.murs.destroy(); r.colonnes.destroy(); r.table.destroy(); lot.destroy(); n.destroy(); return null; }
    }
    lot.destroy(); n.destroy();
    return r;
  }
}
