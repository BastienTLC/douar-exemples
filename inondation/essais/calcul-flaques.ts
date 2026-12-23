// L'eau comptée comme inondation est-elle vraie ? `?cas=flaques&exemple=vaison&n=512&pas=4&h=1.3` Rivières au débit ordinaire : tout vient de la pluie.
// Chaque case sous plus de 10 cm est rangée : ruissellement en route, creux du terrain, ou eau retenue par les seuls murs.

import { hyetogramme } from '../bassin';
import { LIEUX } from '../lieux';
import type { Forcage, Lieu } from '../types';
import type { Cas } from './calcul';
import { lieuGarde } from './calcul-garde';
import { champ, creer, image } from './calcul-outils';

const q = new URLSearchParams(location.search), nb = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);
const voisins = (k: number, n: number) => { const i = k % n; return [i ? k - 1 : -1, i < n - 1 ? k + 1 : -1, k >= n ? k - n : -1, k < n * n - n ? k + n : -1]; };

/** Niveau où l'eau déborderait de chaque case (Barnes 2014) ; bords et lits sont des sorties. */
export function remplir(l: Lieu, murs: boolean): Float32Array {
  const { n } = l.grille, N = n * n, s = new Float32Array(N).fill(Infinity), tas: [number, number][] = [];
  const mettre = (z: number, k: number) => { let i = tas.push([z, k]) - 1; while (i) { const p = (i - 1) >> 1; if (tas[p][0] <= tas[i][0]) break; [tas[p], tas[i]] = [tas[i], tas[p]]; i = p; } };
  const prendre = () => { const r = tas[0], d = tas.pop()!; if (tas.length) { tas[0] = d; for (let i = 0; ;) { let m = i; for (const f of [2 * i + 1, 2 * i + 2]) if (f < tas.length && tas[f][0] < tas[m][0]) m = f; if (m === i) break; [tas[m], tas[i]] = [tas[i], tas[m]]; i = m; } } return r; };
  for (let k = 0; k < N; k++) if (!(murs && l.bati[k]) && (l.lit[k] || voisins(k, n).includes(-1))) { s[k] = l.fond[k]; mettre(s[k], k); }
  while (tas.length) { const [z, k] = prendre(); if (z > s[k]) continue; for (const v of voisins(k, n)) if (v >= 0 && s[v] === Infinity && !(murs && l.bati[v])) { s[v] = Math.max(z, l.fond[v]); mettre(s[v], v); } }
  return s;   // Infinity : cour fermée
}

export const flaques: Cas = async (o) => {
  const e = LIEUX.find((x) => x.id === (q.get('exemple') ?? 'vaison'))!;
  const l = await lieuGarde(e.id, nb('n', 512), nb('pas', 4)), { n, pas } = l.grille, N = n * n, ha = pas * pas / 1e4;
  const c = e.scenario, grand = Math.max(0, ...l.entrees.map((x) => x.debitBase)), f: Forcage = { pluie: hyetogramme(c.pluie), debits: l.entrees.map((x) => ({ pas: 1, valeurs: new Float32Array([x.debitBase, x.debitBase + nb('pointe', 0) * (x.debitBase === grand ? 1 : 0), x.debitBase + nb('pointe', 0) * (x.debitBase === grand ? 1 : 0)]) })), duree: c.pluie.duree, ruissellement: 0 };
  const t0 = performance.now(), s = await creer(l, { regime: true, degager: !q.has('brut'), ...o }), tc = performance.now() - t0; s.forcer(f, { humidite: c.humidite, reseau: c.reseau }); s.reprendre();
  const A = remplir(l, true), S = remplir(l, false), sortie: string[] = [];
  if (q.has('trous')) {   // les creux dus aux murs, un par un
    const v8 = (k: number) => { let m = 0; for (const a of voisins(k, n)) if (a >= 0) for (const b of [a, ...voisins(a, n)]) if (b >= 0) m = Math.max(m, Math.abs(l.fond[b] - l.fond[k])); return m; };
    const trou = (k: number) => !l.bati[k] && !l.lit[k] && A[k] - Math.max(l.fond[k], S[k]) > 0.05, vu = new Uint8Array(N), T: { a: number; p: number; petit: number; cour: boolean }[] = [];
    for (let k = 0; k < N; k++) if (trou(k) && !vu[k]) { const p = [k]; vu[k] = 1; for (let i = 0; i < p.length; i++) for (const v of voisins(p[i], n)) if (v >= 0 && !vu[v] && trou(v)) { vu[v] = 1; p.push(v); } T.push({ a: p.length, p: Math.max(...p.map((c) => A[c] - l.fond[c])), petit: p.filter((c) => A[c] - l.fond[c] <= v8(c)).length, cour: A[k] === Infinity }); }
    for (const cour of [true, false]) for (const [a, b] of [[1, 1], [2, 4], [5, 12], [13, 40], [41, 1e9]]) { const G = T.filter((t) => t.cour === cour && t.a >= a && t.a <= b), P = G.map((t) => t.p).sort((x, y) => x - y); console.log(cour ? 'cour' : 'recoin', `${a} à ${b} cases : ${G.length}, ${(G.reduce((t, x) => t + x.a, 0) * ha).toFixed(2)} ha, profondeur médiane ${P[P.length >> 1]?.toFixed(2)} 90 % ${P[Math.floor(P.length * 0.9)]?.toFixed(2)}, cases sous le dénivelé local ${(G.reduce((t, x) => t + x.petit, 0) * ha).toFixed(2)} ha`); }
    s.detruire(); return [];
  }
  for (const h of (q.get('h') ?? '1.3,4').split(',').map(Number)) {
    await s.simuler((h - (s.mesures()?.temps ?? 0)) * 3600); const m = s.mesures()!, x = await champ(s), t1 = performance.now(), T = await s.touches(), tt = performance.now() - t1, C = { route: 0, creux: 0, murs: 0, cour: 0 };
    const sorte = (k: number): keyof typeof C => (A[k] === Infinity ? 'cour' : A[k] - Math.max(l.fond[k], S[k]) > 0.05 ? 'murs' : S[k] - l.fond[k] > 0.05 ? 'creux' : 'route');
    const mouille = (k: number) => x.h[k] > 0.1 && !l.lit[k] && !l.bati[k]; let volCour = 0;
    // Étendues d'un seul tenant.
    const vu = new Uint8Array(N), taille = new Uint32Array(N), parTaille = [0, 0, 0, 0];
    for (let k = 0; k < N; k++) { if (mouille(k)) { C[sorte(k)] += ha; } if (A[k] === Infinity && !l.bati[k]) volCour += x.h[k] * pas * pas; if (!mouille(k) || vu[k]) continue; const p = [k]; vu[k] = 1; for (let i = 0; i < p.length; i++) for (const v of voisins(p[i], n)) if (v >= 0 && !vu[v] && mouille(v)) { vu[v] = 1; p.push(v); } for (const v of p) taille[v] = p.length; const a = p.length * pas * pas; parTaille[a < 100 ? 0 : a < 400 ? 1 : a < 2000 ? 2 : 3] += a / 1e4; }
    let une = 0; const cause = { route: 0, creux: 0, murs: 0, cour: 0 };
    for (const b of l.batiments) { const w = [...b.pourtour].filter((k) => x.h[k] > 0.1 && !l.lit[k]); if (w.length) { une++; cause[sorte(w.reduce((a, k) => (x.h[k] > x.h[a] ? k : a), w[0]))]++; } }
    const F = (v: Record<string, number>) => Object.entries(v).map(([k, y]) => `${k} ${y < 100 ? y.toFixed(1) : y.toFixed(0)}`).join(', ');
    sortie.push(`à ${m.temps.toFixed(2)} h, inondé ${(m.inonde / 1e4).toFixed(1)} ha { ${F(C)} } ; par étendue <100 m² ${parTaille[0].toFixed(1)}, <400 ${parTaille[1].toFixed(1)}, <2000 ${parTaille[2].toFixed(1)}, plus ${parTaille[3].toFixed(1)} ; bâtiments ${l.batiments.length}, une case mouillée ${une} { ${F(cause)} }, touches() en ${tt.toFixed(0)} ms ${T.filter((v) => v > 0).length} (${[1, 2, 3].map((v) => T.filter((y) => y === v).length).join('/')}) ; eau des cours ${volCour.toFixed(0)} m³, h max ${m.hauteurMax.toFixed(2)}, masse ${s.diagnostic.erreur.toExponential(1)}`);
    image(`eau à ${h} h`, n, (k) => (l.bati[k] ? -1 : x.h[k]), 1, 700);
  }
  let cours = 0; for (let k = 0; k < N; k++) if (A[k] === Infinity && !l.bati[k]) cours += ha;
  s.detruire();
  return sortie.map((t) => ({ nom: `Flaques, ${e.id} n=${n} pas=${pas}, cours fermées ${cours.toFixed(1)} ha, ${s.sol.recoins} recoins relevés, ${s.sol.passages} passages, créé en ${tc.toFixed(0)} ms`, attendu: 'pour information', obtenu: t, ok: null }));
};
