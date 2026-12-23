// Un lieu chargé une fois, puis relu sur le disque : les essais ne redemandent rien à Douar ni à l'IGN.
// `?garde=http://localhost:5198` est un petit serveur de fichiers (GET, PUT) ; `&charger` autorise le premier chargement.

import { apiClient, toL93 } from '@parcelx/douar';
import { chargerLieu } from '../donnees';
import { LIEUX } from '../lieux';
import type { Lieu, V2 } from '../types';

const q = new URLSearchParams(location.search), SORTES = { Float32Array, Float64Array, Uint8Array, Uint16Array, Uint32Array, Int32Array } as const;

export async function lieuGarde(id: string, n: number, pas: number): Promise<Lieu> {
  const url = `${q.get('garde') ?? 'http://localhost:5198'}/${id}-${n}-${pas}.bin`, r = await fetch(url).catch(() => null);
  if (r?.status === 200) {
    const b = await r.arrayBuffer(), t = new Uint32Array(b, 0, 1)[0], base = (4 + t + 7) & ~7;
    return JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, t)), (_, v) => (v?.$ ? new SORTES[v.$ as keyof typeof SORTES](b, base + v.o, v.l) : v)) as Lieu;
  }
  if (!q.has('charger')) throw new Error(`${id} n=${n} pas=${pas} n’est pas gardé sur le disque (ajouter &charger pour le demander une fois à Douar)`);
  const l = await chargerLieu(apiClient(import.meta.env.VITE_DOUAR_API, import.meta.env.VITE_DOUAR_KEY_INONDATION || import.meta.env.VITE_DOUAR_KEY || ''), { centre: toL93(...LIEUX.find((x) => x.id === id)!.centre) as V2, n, pas });
  const morceaux: Uint8Array[] = []; let o = 0;
  const j = new TextEncoder().encode(JSON.stringify(l, (_, v) => { if (!ArrayBuffer.isView(v)) return v; const a = v as Float32Array, x = { $: a.constructor.name, o, l: a.length }; morceaux.push(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)); o += (a.byteLength + 7) & ~7; return x; }));
  const base = (4 + j.length + 7) & ~7, tout = new Uint8Array(base + o); new Uint32Array(tout.buffer, 0, 1)[0] = j.length; tout.set(j, 4); o = base; for (const m of morceaux) { tout.set(m, o); o += (m.length + 7) & ~7; }
  if (r) await fetch(url, { method: 'PUT', body: tout }).catch(() => {});
  return l;
}

/** Le milieu d'un lieu, deux fois plus fin : de quoi mesurer la vitesse à 1 m sans rien redemander. La rivière entre par l'est. */
export function affiner(l: Lieu): Lieu {
  const { n, pas, x0, y0, z0 } = l.grille, N = n * n, q = n / 4, de = new Uint32Array(N);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) de[j * n + i] = (q + (j >> 1)) * n + q + (i >> 1);
  const prendre = <T extends Float32Array | Uint8Array>(a: T, m = 1) => { const r = new (a.constructor as new (k: number) => T)(N * m); for (let k = 0; k < N; k++) for (let c = 0; c < m; c++) r[k * m + c] = a[de[k] * m + c]; return r; };
  // Le fond et l'eau : entre les quatre centres voisins, sinon chaque case de 2 m ferait une marche.
  const lisse = (a: Float32Array) => { const r = new Float32Array(N); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = q + (i - 0.5) / 2, y = q + (j - 0.5) / 2, a0 = Math.floor(x), b0 = Math.floor(y), u = x - a0, v = y - b0, k = b0 * n + a0; r[j * n + i] = (a[k] * (1 - u) + a[k + 1] * u) * (1 - v) + (a[k + n] * (1 - u) + a[k + n + 1] * u) * v; } return r; };
  const eau0 = prendre(l.eau0), grand = l.entrees.reduce((a, b) => (b.debitBase > a.debitBase ? b : a)), cases: number[] = []; for (let j = 0; j < n; j++) if (eau0[j * n + n - 1] > 0) cases.push(j * n + n - 1);
  return { ...l, grille: { x0: x0 + q * pas, y0: y0 + q * pas, n, pas: pas / 2, z0 }, fond: lisse(l.fond), sol: lisse(l.sol), bati: prendre(l.bati), nature: prendre(l.nature), lit: prendre(l.lit), eau0, solA: prendre(l.solA, 4), solB: prendre(l.solB, 4), batiments: [], entrees: [{ ...grand, cases: Uint32Array.from(cases), direction: [-1, 0] }] };
}
