// De quoi fabriquer un lieu sans données, et relire tout l'état d'un coup.

import { Solveur, type OptionsCalcul } from '../calcul';
import type { Courbe, Entree, Forcage, Lieu } from '../types';

let appareil: Promise<GPUDevice> | null = null;
export const erreurs: string[] = [];
/** Un appareil aux limites de celui de la carte. */
export function gpu(): Promise<GPUDevice> {
  return appareil ??= (async () => {
    const a = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!a) throw new Error('WebGPU absent');
    // Le chronomètre du GPU ne sert qu'au profil (`?cas=profil`) : le calcul, lui, n'en a pas.
    const d = await a.requestDevice({ requiredFeatures: a.features.has('timestamp-query') ? ['timestamp-query'] : [], requiredLimits: { maxBufferSize: a.limits.maxBufferSize, maxStorageBufferBindingSize: a.limits.maxStorageBufferBindingSize } });
    d.addEventListener('uncapturederror', (e) => { const t = (e as GPUUncapturedErrorEvent).error.message; erreurs.push(t); console.error(t); });
    return d;
  })();
}

export interface Plan {
  n: number; pas: number;
  /** Fond, eau (hauteur) et mur, au centre des cases (m depuis le coin). */
  fond: (x: number, y: number) => number; eau?: (x: number, y: number) => number; mur?: (x: number, y: number) => boolean;
  /** Murs tout autour. Vrai par défaut. */
  ferme?: boolean;
  manning?: number; sol?: [number, number, number, number]; gain?: number; raccord?: number; retenue?: number;
  entrees?: Entree[]; niveauAval?: number | null; z0?: number;
}
export function lieuDe(p: Plan): Lieu {
  const { n, pas } = p, N = n * n, z0 = p.z0 ?? 0, fond = new Float32Array(N), bati = new Uint8Array(N), eau0 = new Float32Array(N), solA = new Float32Array(4 * N), solB = new Float32Array(4 * N);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const c = j * n + i, x = (i + 0.5) * pas, y = (j + 0.5) * pas, bord = i === 0 || j === 0 || i === n - 1 || j === n - 1;
    fond[c] = z0 + p.fond(x, y); bati[c] = ((p.ferme ?? true) && bord) || p.mur?.(x, y) ? 1 : 0; eau0[c] = bati[c] ? 0 : Math.max(0, p.eau?.(x, y) ?? 0);
    solA.set(p.sol ?? [0, 0, 0, 0], 4 * c); solB.set([p.manning ?? 0.03, bati[c] ? 0 : p.gain ?? 1, p.raccord ?? 0, p.retenue ?? 0], 4 * c);
  }
  return {
    grille: { x0: 0, y0: 0, n, pas, z0 }, fond, sol: fond, bati, nature: new Uint8Array(N), lit: new Uint8Array(N), eau0, solA, solB, batiments: [], entrees: p.entrees ?? [], niveauAval: p.niveauAval ?? null,
    texture: { sable: 0, limon: 0, argile: 0, nom: '', source: 'defaut' }, parts: { impermeable: 0, bati: 0, vegetation: 0, culture: 0, eau: 0 }, lidar: false, reserves: [],
  };
}

export const courbe = (...valeurs: number[]): Courbe => ({ pas: 100, valeurs: new Float32Array(valeurs) });
export const forcage = (pluie: number, debits: number[] = []): Forcage => ({ pluie: courbe(pluie, pluie), debits: debits.map((q) => courbe(q)), duree: 100, ruissellement: 1 });
export const entree = (cases: number[], direction: [number, number], debitBase: number): Entree => ({ id: 0, nom: 'essai', cases: Uint32Array.from(cases), direction, point: [0, 0], debitBase });

export interface Champ { h: Float32Array; u: Float32Array; v: Float32Array; s: Float32Array }
export async function champ(s: Solveur): Promise<Champ> {
  const d = await gpu(), n = s.textures.etat.width, l = n * 16, b = d.createBuffer({ size: l * n, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), enc = d.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: s.textures.etat }, { buffer: b, bytesPerRow: l }, [n, n]); d.queue.submit([enc.finish()]);
  await b.mapAsync(GPUMapMode.READ);
  const f = new Float32Array(b.getMappedRange()), N = n * n, r: Champ = { h: new Float32Array(N), u: new Float32Array(N), v: new Float32Array(N), s: new Float32Array(N) };
  for (let c = 0; c < N; c++) { const h = f[4 * c]; r.h[c] = h; r.u[c] = h > 1e-6 ? f[4 * c + 1] / h : 0; r.v[c] = h > 1e-6 ? f[4 * c + 2] / h : 0; r.s[c] = f[4 * c + 3]; }
  b.destroy();
  return r;
}
export const creer = async (l: Lieu, o: Partial<OptionsCalcul> = {}) => Solveur.creer(await gpu(), l, { regime: false, ...o });

/** Hasard reproductible, et un relief accidenté fait de bosses. */
export function hasard(graine: number) { let s = graine >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export function bosses(cote: number, nb: number, haut: number, graine: number) {
  const r = hasard(graine), b = Array.from({ length: nb }, () => ({ x: r() * cote, y: r() * cote, l: cote * (0.02 + 0.1 * r()), h: haut * (r() - 0.4) }));
  return (x: number, y: number) => b.reduce((s, q) => s + q.h * Math.exp(-((x - q.x) ** 2 + (y - q.y) ** 2) / (q.l * q.l)), 0);
}

const PALETTE = [[247, 251, 255], [158, 202, 225], [66, 146, 198], [8, 81, 156], [8, 29, 88]];
/** Une vignette, nord en haut. */
export function image(titre: string, n: number, v: (c: number) => number, max: number, cote = 384) {
  const c = document.createElement('canvas'); c.width = c.height = n; c.style.width = c.style.height = `${cote}px`; c.title = titre;
  const g = c.getContext('2d')!, im = g.createImageData(n, n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = v(j * n + i), o = 4 * ((n - 1 - j) * n + i); if (x < 0) { im.data.set([60, 50, 45, 255], o); continue; }
    const t = Math.min(0.9999, x / max) * 4, k = Math.floor(t), a = PALETTE[k], b = PALETTE[k + 1]; for (let q = 0; q < 3; q++) im.data[o + q] = a[q] + (b[q] - a[q]) * (t - k); im.data[o + 3] = 255;
  }
  g.putImageData(im, 0, 0); document.getElementById('images')!.append(c);
}
