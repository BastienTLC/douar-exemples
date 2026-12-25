// Lire une tuile de routes DRD1 de Douar (500 m de côté) : les axes et ce qui compte à pied, rien d'autre.
// Format : https://douar.parcelx.fr/documentation/ (« Routes (DRD1) »). Tout est vérifié avant d'être lu.

/** Nature BD TOPO, codée comme dans les tuiles. */
export const enum Nature { Inconnue, Autoroute, DeuxChaussees, Route, Bretelle, RondPoint, Empierree, Chemin, Sentier, Cyclable, Escalier }
/** Un morceau de tronçon : x, y, z à la suite (Lambert 93, IGN69). */
export interface Morceau {
  ligne: Float64Array; nature: Nature;
  /** 1 le plus important … 6 ; 0 inconnu. */
  importance: number;
  prive: boolean; tunnel: boolean;
  /** Bouts coupés par un carrefour dessiné : 1 le début, 2 la fin. */
  coupe: number;
}

/** Les morceaux d'une tuile ; lève une Error si l'octet dit n'importe quoi. */
export function lireTuile(tampon: ArrayBuffer): Morceau[] {
  const o = new Uint8Array(tampon), v = new DataView(tampon);
  if (o.length < 64 || v.getUint32(0, true) !== 0x31445244) throw new Error('tuile de routes illisible');
  const n = v.getUint32(4, true), p = v.getUint32(8, true);
  if (64 + 15 * n + 18 * p > o.length) throw new Error('tuile de routes tronquée');
  const pas = v.getFloat32(36, true), ox = v.getFloat64(40, true) - 256, oy = v.getFloat64(48, true) - 256, oz = v.getFloat64(56, true);
  // Plans « Δ » : octets bas puis octets hauts, différences zigzag cumulées sur 16 bits.
  const xyz = new Float64Array(3 * n), axe = (k: number, origine: number, unite: number) => {
    for (let i = 0, q = 0, d = 64 + 2 * n * k; i < n; i++) { const u = o[d + i] | (o[d + n + i] << 8); q = (q + ((u >>> 1) ^ -(u & 1))) & 0xffff; xyz[3 * i + k] = origine + q * unite; }
  };
  axe(0, ox, 1 / 64); axe(1, oy, 1 / 64); axe(2, oz, pas);
  const b = 64 + 15 * n, r: Morceau[] = [];
  for (let i = 0, s = 0; i < p; i++) {
    const c = o[b + i] | (o[b + p + i] << 8); if (c < 2 || s + c > n) throw new Error('tuile de routes incohérente');
    const f = o[b + 7 * p + i];
    r.push({ ligne: xyz.slice(3 * s, 3 * (s + c)), nature: o[b + 2 * p + i], importance: o[b + 3 * p + i], prive: (f & 128) !== 0, tunnel: ((o[b + 6 * p + i] << 24) >> 24) < 0, coupe: ((f >> 2) & 3) });
    s += c;
  }
  return r;
}
