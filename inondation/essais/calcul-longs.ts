// Sur un vrai relief : vitesse (`?cas=vitesse&n=1024&pas=2`) et crue longue (`?cas=crue&n=…&pas=…&heures=…`).
// Ces cas relisent un vrai lieu gardé sur le disque (`calcul-garde.ts`) : ils ne font pas partie de la série ordinaire.

import type { Forcage, Lieu } from '../types';
import type { Cas } from './calcul';
import { flaques } from './calcul-flaques';
import { affiner, lieuGarde } from './calcul-garde';
import { champ, creer, forcage, gpu, image } from './calcul-outils';

const q = new URLSearchParams(location.search), nb = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);
let garde: Promise<Lieu> | null = null;
const lieu = () => garde ??= nb('pas', 4) === 1 ? lieuGarde(q.get('lieu') ?? 'vaison', nb('n', 1024), 2).then(affiner) : lieuGarde(q.get('lieu') ?? 'vaison', nb('n', 512), nb('pas', 4));

/** Un orage de 6 h et une crue de `pointe` m³/s sur l'entrée principale. */
function crue(l: Lieu, cumul: number, pointe: number, duree: number): Forcage {
  const pas = 0.25, n = Math.ceil(duree / pas) + 1, tri = (t: number, a: number, b: number, c: number) => Math.max(0, t < b ? (t - a) / (b - a) : (c - t) / (c - b)), mm = new Float32Array(n), grand = l.entrees.reduce((m, e, i, E) => (e.debitBase > E[m].debitBase ? i : m), 0);
  for (let i = 0; i < n; i++) mm[i] = tri(i * pas, 0, 2.5, 6);
  const s = mm.reduce((a, b) => a + b, 0) * pas; for (let i = 0; i < n; i++) mm[i] *= cumul / s;
  return { pluie: { pas, valeurs: mm }, debits: l.entrees.map((e, i) => ({ pas, valeurs: Float32Array.from({ length: n }, (_, k) => e.debitBase + (i === grand ? pointe : 0.02 * pointe) * tri(k * pas, 0.5, 4, 12)) })), duree, ruissellement: 0.5 };
}

const vitesse: Cas = async (o) => {
  const l = await lieu(), { n, pas } = l.grille, t0 = performance.now(), s = await creer(l, { regime: true, ...o }), tc = performance.now() - t0, d = await gpu();
  const f = crue(l, 100, nb('pointe', 600), 12); s.forcer(f, { humidite: 0.5, reseau: 10 }); s.reprendre();
  await s.simuler(nb('depart', 3) * 3600);
  let mieux = 0, actives = 0, tour = 0, cout = 0;
  // À plein : le GPU ne fait que cela. La meilleure de plusieurs fenêtres, d'autres pages se servent du même GPU.
  for (let k = 0; k < nb('fois', 6); k++) {
    const a = performance.now(), h = s.mesures()!.temps, np = s.mesures()!.pas; await s.simuler(1e9, 40, () => performance.now() - a < 700);
    await d.queue.onSubmittedWorkDone(); const ms = performance.now() - a, v = (s.mesures()!.temps - h) * 3600 / (ms / 1000);
    if (v > mieux) { mieux = v; actives = s.diagnostic.actives / s.diagnostic.tuiles; tour = s.diagnostic.dureeTour; cout = ms / ((s.mesures()!.pas - np) / 2 ** (o.niveaux ?? 4)); }
  }
  const m = s.mesures()!, c = await champ(s);
  image('hauteur', n, (k) => (l.bati[k] ? -1 : c.h[k]), 3, 768);
  const r = { nom: `Vitesse n=${n} pas=${pas} m`, attendu: 'pour information', obtenu: `${mieux.toFixed(0)} × le temps réel à plein GPU (12 h en ${(43200 / mieux).toFixed(0)} s) ; tour de ${tour.toFixed(2)} s en ${cout.toFixed(2)} ms, tuiles actives par pas ${(100 * actives).toFixed(1)} % ; création ${(tc / 1000).toFixed(1)} s dont régime ${(s.regime.reel / 1000).toFixed(1)} s (${(s.regime.simule / 60).toFixed(0)} min) ; à ${m.temps.toFixed(1)} h : inondé ${(m.inonde / 1e4).toFixed(1)} ha, sort ${m.sortie.toFixed(0)} m³/s, h ${m.hauteurMax.toFixed(1)} v ${m.vitesseMax.toFixed(1)}, erreur ${s.diagnostic.erreur.toExponential(1)}, refusés ${s.diagnostic.refuses}, plafonnées ${s.diagnostic.plafonnees}`, ok: null };
  s.detruire(); return [r];
};

/** Des réglages comparés depuis le même état, en pleine crue : `&variantes=[{"ordre":1},…]`. */
const variantes: Cas = async (o) => {
  type Dedans = { T: Record<string, GPUBuffer>; pl: Record<string, GPUComputePipeline>; G: Record<string, GPUBindGroup>; nt: number };
  const l = await lieu(), { n, pas } = l.grille, d = await gpu(), a = await creer(l, { regime: true, ...o }), A = a as unknown as Dedans, f = crue(l, 100, nb('pointe', 600), 12); a.forcer(f, { humidite: 0.5, reseau: 10 }); a.reprendre();
  await a.simuler(nb('depart', 3) * 3600);
  { const enc = d.createCommandEncoder(), p = enc.beginComputePass(); p.setPipeline(A.pl.garder); p.setBindGroup(0, A.G.poser); p.dispatchWorkgroups(A.nt, A.nt); p.end(); d.queue.submit([enc.finish()]); }
  const fixe: Forcage = { ...forcage(f.pluie.valeurs[12], f.debits.map((c) => c.valeurs[12])) }, liste = [{}, ...JSON.parse(q.get('variantes') ?? '[]')] as Partial<typeof o>[], R = liste.map(() => ({ v: 0, cout: 0, tour: 0, actives: 0, h: '' })), S = [];
  for (const x of liste) { const s = await creer(l, { ...o, ...x }), B = s as unknown as Dedans, enc = d.createCommandEncoder(); enc.copyBufferToBuffer(A.T.depart, 0, B.T.depart, 0, B.T.depart.size); d.queue.submit([enc.finish()]); s.forcer(fixe, { humidite: 0.5, reseau: 10 }); s.reprendre(); await s.simuler(20); S.push(s); }
  a.detruire();
  for (let k = 0; k < nb('fois', 5); k++) for (let i = 0; i < S.length; i++) {
    const s = S[i], r = R[i], m0 = s.mesures()!, h = m0.temps, np = m0.pas, t = performance.now(); await s.simuler(1e9, 40, () => performance.now() - t < 500); await d.queue.onSubmittedWorkDone();
    const ms = performance.now() - t, m = s.mesures()!, v = (m.temps - h) * 3.6e6 / ms; if (v > r.v) Object.assign(r, { v, cout: ms / ((m.pas - np) / 2 ** (liste[i].niveaux ?? 4)), tour: s.diagnostic.dureeTour, actives: s.diagnostic.actives / s.diagnostic.tuiles });
    const L = (s as unknown as Dedans).T.listes, b = d.createBuffer({ size: 32, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), enc = d.createCommandEncoder(); enc.copyBufferToBuffer(L, 0, b, 0, 32); d.queue.submit([enc.finish()]); await b.mapAsync(1); r.h = [...new Uint32Array(b.getMappedRange())].join(' '); b.destroy();
  }
  for (const s of S) s.detruire();
  return R.map((r, i) => ({ nom: `n=${n} pas=${pas} ${JSON.stringify(liste[i])}`, attendu: 'pour information', obtenu: `${r.v.toFixed(0)} × ; tour ${r.tour.toFixed(2)} s en ${r.cout.toFixed(2)} ms ; actives ${(100 * r.actives).toFixed(1)} % ; niveaux ${r.h}`, ok: null }));
};

/** Comme dans la page : une demande par image, avec un budget. */
const images: Cas = async (o) => {
  const l = await lieu(), s = await creer(l, { regime: true, ...o }), d = await gpu(), budgetMs = nb('budget', 9); s.forcer(crue(l, 100, nb('pointe', 600), 12), { humidite: 0.5, reseau: 10 }); s.reprendre();
  await s.simuler(3 * 3600); const h = s.mesures()!.temps, t0 = performance.now(), ecarts: number[] = []; let avant = t0;
  while (performance.now() - t0 < 8000) { await new Promise(requestAnimationFrame); const t = performance.now(); ecarts.push(t - avant); avant = t; const enc = d.createCommandEncoder(); s.avancer(enc, { secondesVoulues: 1e3, budgetMs }); d.queue.submit([enc.finish()]); }
  await d.queue.onSubmittedWorkDone(); await new Promise((ok) => setTimeout(ok, 200)); ecarts.sort((a, b) => a - b);
  const m = s.mesures()!, v = (m.temps - h) * 3600 / ((performance.now() - t0) / 1000); s.detruire();
  return [{ nom: `Par image, budget ${budgetMs} ms, n=${l.grille.n} pas=${l.grille.pas}`, attendu: 'pour information', obtenu: `${v.toFixed(0)} × ; image médiane ${ecarts[ecarts.length >> 1].toFixed(1)} ms, 95 % ${ecarts[Math.floor(ecarts.length * 0.95)].toFixed(1)} ms ; tour estimé ${s.diagnostic.coutTour.toFixed(2)} ms`, ok: null }];
};

const long: Cas = async (o) => {
  const l = await lieu(), { n } = l.grille, s = await creer(l, { regime: true, ...o }), H = nb('heures', 12); let vm = 0, ou = 0;
  s.forcer(crue(l, nb('cumul', 150), nb('pointe', 900), H), { humidite: 0.6, reseau: 10 }); s.reprendre();
  const suivi: string[] = []; let prochain = 0;
  await s.simuler(H * 3600, 40, (m) => { if (m.vitesseMax > vm) { vm = m.vitesseMax; ou = m.temps; } if (m.temps >= prochain) { suivi.push(`${m.temps.toFixed(1)} h : ${(m.inonde / 1e4).toFixed(1)} ha, v ${m.vitesseMax.toFixed(1)}, sort ${m.sortie.toFixed(0)}`); prochain += H / 12; } return true; });
  const d = s.diagnostic, m = s.mesures()!, c = await champ(s), hm = await s.hauteursMax(), touches = await s.touches(); console.log(suivi.join('\n')); console.log(l.reserves.join(' | '), 'touchés', [0, 1, 2, 3].map((k) => touches.filter((x) => x === k).length).join('/'), 'volumes', JSON.stringify(m.volumes));
  image('hauteur max', n, (k) => (l.bati[k] ? -1 : hm[k]), 3, 640); image('vitesse', n, (k) => (l.bati[k] ? -1 : Math.hypot(c.u[k], c.v[k])), 4, 640);
  s.detruire();
  return [{ nom: `Crue de ${H} h sur ${q.get('lieu') ?? 'vaison'} : cases illisibles`, attendu: '0', obtenu: String(d.illisibles), ok: d.illisibles === 0 },
    { nom: 'Crue : vitesses plafonnées à 20 m/s', attendu: '0', obtenu: `${d.plafonnees} (pic hors du lit ${vm.toFixed(1)} m/s à ${ou.toFixed(1)} h)`, ok: d.plafonnees === 0 },
    { nom: 'Crue : hauteurs négatives', attendu: '≤ 1 m³', obtenu: `${d.negatives} fois, ${d.volumeCree.toExponential(1)} m³`, ok: d.volumeCree < 1 }, { nom: 'Crue : bilan de masse', attendu: '≤ 1e-3', obtenu: d.erreur.toExponential(1), ok: Math.abs(d.erreur) < 1e-3 }];
};

/** Un lac dans le vrai relief, jusqu'à 30 m d'eau, entre des murs ou (`&mer`) ouvert sur un niveau imposé : rien ne doit bouger. Sans passages, qui ouvriraient des cours sèches sous le niveau du lac. */
const calme: Cas = async (o) => {
  const l = await lieu(), { n } = l.grille, N = n * n, haut = Array.from(l.fond).sort((a, b) => a - b)[N >> 2]; const x: Lieu = { ...l, eau0: l.fond.map((z, c) => (l.bati[c] ? 0 : Math.max(0, haut - z))), entrees: [], niveauAval: q.has('mer') ? haut : null, bati: l.bati.map((v, c) => (v || (!q.has('mer') && (c % n === 0 || c % n === n - 1 || c < n || c >= N - n)) ? 1 : 0)), lit: new Uint8Array(N).fill(1), solB: l.solB.map((v, i) => (i % 4 ? v : 0)) };
  const s = await creer(x, { ...o, sommeil: false, degager: false }); s.forcer(forcage(0), { humidite: 1, reseau: 0 }); await s.simuler(1200); const c = await champ(s); let v = 0; for (let k = 0; k < N; k++) if (c.h[k] > 0.001) v = Math.max(v, Math.hypot(c.u[k], c.v[k])); s.detruire();
  return [{ nom: 'Lac au repos sur le vrai relief, sans frottement, 20 min : vitesse (m/s)', attendu: '≤ 1e-3', obtenu: v.toExponential(1), ok: v < 1e-3 }];
};

/** Où va le temps du GPU : chaque passe d'un tour chronométrée à part, en pleine crue. */
const profil: Cas = async (o) => {
  type Dedans = { T: Record<string, GPUBuffer>; pl: Record<string, GPUComputePipeline>; G: Record<string, GPUBindGroup>; nt: number; tour: number; debuter(p: GPUComputePassEncoder, s: number, n: 0): void; arroser(p: GPUComputePassEncoder, n: number): void; bornes: Uint32Array; montrer(p: GPUComputePassEncoder): void };
  const l = await lieu(), d = await gpu(), s = await creer(l, { regime: true, ...o }), X = s as unknown as Dedans, { pl, G } = X, TOURS = 8, NOMS = ['piloter', 'classer', 'ordonner', 'pas fins', 'arroser'], nq = 2 * (NOMS.length * TOURS + 1);
  s.forcer(crue(l, 100, nb('pointe', 600), 12), { humidite: 0.5, reseau: 10 }); s.reprendre(); await s.simuler(nb('depart', 3) * 3600);
  console.log('bornes', X.bornes.join(' ')); if (q.has('borne')) X.bornes.fill(nb('borne', 1024));
  const qs = d.createQuerySet({ type: 'timestamp', count: nq }), res = d.createBuffer({ size: 8 * nq, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }), S = Array.from({ length: NOMS.length + 1 }, () => [] as number[]);
  for (let f = 0; f < 40; f++) {
    const enc = d.createCommandEncoder(), lu = d.createBuffer({ size: res.size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }); let k = 0;
    const passe = (faire: (p: GPUComputePassEncoder) => void) => { const p = enc.beginComputePass({ timestampWrites: { querySet: qs, beginningOfPassWriteIndex: k, endOfPassWriteIndex: k + 1 } }); k += 2; faire(p); p.end(); };
    { const p = enc.beginComputePass(); X.debuter(p, 1e6, 0); p.end(); }
    const pil = (nom: string, x: number, y: number) => passe((p) => { p.setPipeline(pl[nom]); p.setBindGroup(0, G.piloter); p.setBindGroup(1, G.voulu, [X.tour * 256]); p.dispatchWorkgroups(x, y); });
    for (let t = 0; t < TOURS; t++) {
      pil('piloter', 1, 1); pil('classer', X.nt / 8, X.nt / 8); pil('ordonner', 1, 1);
      passe((p) => { p.setPipeline(pl.avancer); p.setBindGroup(0, G.avancer); for (let i = 0; i < 16; i++) { p.setBindGroup(1, G.rangs, [i * 256]); p.dispatchWorkgroups(X.bornes[Math.min(4, 31 - Math.clz32((i + 1) & -(i + 1)))]); } });
      passe((p) => X.arroser(p, X.bornes[5]));
    }
    passe((p) => X.montrer(p));
    enc.resolveQuerySet(qs, 0, nq, res, 0); enc.copyBufferToBuffer(res, 0, lu, 0, res.size); d.queue.submit([enc.finish()]); await lu.mapAsync(GPUMapMode.READ);
    const v = new BigUint64Array(lu.getMappedRange()), sommes = new Array(NOMS.length + 1).fill(0); for (let i = 0; i < nq / 2; i++) sommes[i === nq / 2 - 1 ? NOMS.length : i % NOMS.length] += Number(v[2 * i + 1] - v[2 * i]) / 1e6; sommes.forEach((x, i) => S[i].push(i < NOMS.length ? x / TOURS : x)); lu.destroy();
  }
  const m = s.mesures()!, bas = S.map((v) => v.sort((a, b) => a - b)[4]); s.detruire(); void m;
  return [{ nom: `Profil d’un tour, n=${l.grille.n} pas=${l.grille.pas} (ms)`, attendu: 'pour information', obtenu: [...NOMS, 'montrer (par image)'].map((n, i) => `${n} ${bas[i].toFixed(3)}`).join(', ') + ` ; tuiles par pas ${(100 * s.diagnostic.actives / s.diagnostic.tuiles).toFixed(1)} %, refus ${s.diagnostic.refuses}`, ok: null }];
};
export const LONGS: Record<string, Cas> = { profil, flaques, vitesse, variantes, images, long, calme };
