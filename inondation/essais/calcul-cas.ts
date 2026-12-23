import { toucher } from '../calcul/touches';
import type { Cas, Ligne } from './calcul';
import { bosses, champ, creer, entree, forcage, hasard, image, lieuDe, type Champ } from './calcul-outils';

const G = 9.81, e2 = (v: number) => v.toExponential(1), pc = (v: number) => `${(100 * v).toFixed(2)} %`;
const juge = (nom: string, valeur: number, borne: number, dire: (v: number) => string = e2, note = ''): Ligne => ({ nom, attendu: `≤ ${dire(borne)}`, obtenu: dire(valeur) + note, ok: valeur <= borne });
/** Écart L1 relatif le long de la rangée du milieu. */
function ecart(n: number, obtenu: (i: number) => number, exact: (i: number) => number, a = 2, b = n - 2) { let s = 0, t = 0; for (let i = a; i < b; i++) { s += Math.abs(obtenu(i) - exact(i)); t += Math.abs(exact(i)); } return s / t; }
const sommeH = (c: Champ) => c.h.reduce((s, h) => s + h, 0);

/** Lac immobile, îles, berges, bâtiments, sur un fond quelconque. Le sommeil des tuiles est coupé, sinon rien ne serait éprouvé. */
const repos: Cas = async (o) => {
  const out: Ligne[] = [];
  for (const [nom, decal, fonds] of [['', 0, 0], [', altitudes à +300 m de z0', 300, 0], [', 20 m d’eau de plus', 0, 20]] as const) {   // l'eau profonde trahit un pas de temps trop long
    const n = 128, pas = 2, b = bosses(n * pas, 60, fonds ? 30 : 9, 3), r = hasard(8), bruit = Array.from({ length: n * n }, () => r() * 0.6), f = (x: number, y: number) => decal + 2 + b(x, y) + bruit[Math.floor(y / pas) * n + Math.floor(x / pas)];
    const l = lieuDe({ n, pas, fond: f, eau: (x, y) => decal + 3 + fonds - f(x, y), mur: (x, y) => (x > 60 && x < 90 && y > 100 && y < 130) || (x > 150 && x < 160 && y > 40 && y < 160), manning: 0 });
    const s = await creer(l, { ...o, sommeil: false }), a = await champ(s); await s.simuler(1800); const c = await champ(s);
    let v = 0, dh = 0, mouille = 0; for (let k = 0; k < n * n; k++) { if (c.h[k] > 1e-3) v = Math.max(v, Math.hypot(c.u[k], c.v[k])); dh = Math.max(dh, Math.abs(c.h[k] - a.h[k])); mouille += +(a.h[k] > 0); }
    out.push(juge(`Lac au repos, 30 min sans frottement : vitesse la plus forte où il y a plus de 1 mm d’eau (m/s)${nom}`, v, decal ? 5e-3 : fonds ? 1e-3 : 1e-4, e2, ` (${mouille} cases d’eau)`), juge(`Lac au repos : variation de hauteur (m)${nom}`, dh, decal || fonds ? 1e-3 : 5e-5));
    s.detruire();
  }
  return out;
};

/** Rupture de barrage : fond sec (Ritter) et mouillé (Stoker), sans frottement. */
const barrage: Cas = async (o) => {
  const n = 512, pas = 1, x0 = n * pas / 2, out: Ligne[] = [];
  for (const hd of [0, 0.4]) for (const axe of ['x', 'y'] as const) {
    const hg = 2, T = 40, cg = Math.sqrt(G * hg);
    const l = lieuDe({ n, pas, fond: () => 0, eau: (x, y) => ((axe === 'x' ? x : y) < x0 ? hg : hd), manning: 0 });
    const s = await creer(l, o); await s.simuler(T); const c = await champ(s), m = n / 2;
    let hm = 0, um = 0, S = 0;
    if (hd > 0) {   // état intermédiaire de Stoker : l'invariant de la détente rencontre le choc
      let a = hd, b = hg; for (let k = 0; k < 80; k++) { hm = (a + b) / 2; const u1 = 2 * (cg - Math.sqrt(G * hm)), u2 = (hm - hd) * Math.sqrt(0.5 * G * (1 / hm + 1 / hd)); if (u1 > u2) a = hm; else b = hm; }
      um = 2 * (cg - Math.sqrt(G * hm)); S = um * hm / (hm - hd);
    }
    const exact = (i: number): [number, number] => {
      const x = ((i + 0.5) * pas - x0) / T; if (x < -cg) return [hg, 0];
      if (hd > 0) { if (x > S) return [hd, 0]; if (x > um - Math.sqrt(G * hm)) return [hm, um]; } else if (x > 2 * cg) return [0, 0];
      return [(2 * cg - x) ** 2 / (9 * G), 2 / 3 * (x + cg)];
    };
    const idx = (i: number) => (axe === 'x' ? m * n + i : i * n + m), v = axe === 'x' ? c.u : c.v;
    const nom = `Rupture de barrage, fond ${hd ? 'mouillé (Stoker)' : 'sec (Ritter)'}, axe ${axe}`;
    out.push(juge(`${nom} : hauteur (L1)`, ecart(n, (i) => c.h[idx(i)], (i) => exact(i)[0]), 0.012, pc), juge(`${nom} : débit (L1)`, ecart(n, (i) => c.h[idx(i)] * v[idx(i)], (i) => exact(i)[0] * exact(i)[1]), 0.045, pc));
    if (hd) { let k = n - 3; while (c.h[idx(k)] < (hm + hd) / 2) k--; out.push(juge(`${nom} : position du front (cases d’écart)`, Math.abs(k + 1 - (x0 + S * T) / pas), 2, (v) => v.toFixed(1))); }
    s.detruire();
  }
  return out;
};

/** Thacker : une nappe plane qui tourne dans une cuvette parabolique, rives mouillées et séchées sans cesse. */
const thacker: Cas = async (o) => {
  const out: Ligne[] = [], errs: number[] = [];
  for (const n of [128, 256]) {
    const L = 128, pas = L / n, h0 = 2, a = 40, B = 20, w = Math.sqrt(2 * G * h0) / a, T = 2 * Math.PI / w;
    const f = (x: number, y: number) => h0 * (((x - L / 2) ** 2 + (y - L / 2) ** 2) / (a * a) - 1);
    const eau = (t: number) => (x: number, y: number) => Math.max(0, B * h0 / (a * a) * (2 * (x - L / 2) * Math.cos(w * t) + 2 * (y - L / 2) * Math.sin(w * t) - B) - f(x, y));
    const l = lieuDe({ n, pas, fond: f, eau: eau(0), manning: 0, z0: 0 });
    const s = await creer(l, o);
    // La vitesse exacte n'est pas nulle au départ : la nappe tourne d'un bloc, u = -Bω sin, v = Bω cos.
    await vitesses(s, l.eau0, () => [0, B * w]);
    const m = await s.simuler(3 * T); const c = await champ(s), ex = eau(3 * T);
    let e = 0, t = 0; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const h = ex((i + 0.5) * pas, (j + 0.5) * pas); e += Math.abs(c.h[j * n + i] - h); t += h; }
    errs.push(e / t); out.push(juge(`Cuvette de Thacker, 3 tours, ${n} × ${n} : hauteur (L1)`, e / t, n === 128 ? 0.12 : 0.06, pc), juge(`Cuvette de Thacker ${n} : masse`, Math.abs(m!.volumes.stocke) / (sommeH(c) * pas * pas), 2e-5));
    s.detruire();
  }
  out.push({ nom: 'Cuvette de Thacker : ordre observé', attendu: 'pour information', obtenu: Math.log2(errs[0] / errs[1]).toFixed(2), ok: null });
  return out;
};
/** Pose une vitesse de départ (les lieux n'en ont pas) : écrit dans les tampons du calcul, essais seulement. */
async function vitesses(s: Awaited<ReturnType<typeof creer>>, h: Float32Array, v: (c: number) => [number, number]) {
  const p = s as unknown as { T: { depart: GPUBuffer }; ordre: Uint32Array; device: GPUDevice }, d = new Float32Array(4 * h.length);
  p.ordre.forEach((c, k) => { const [a, b] = v(c); d.set([h[c], h[c] * a, h[c] * b, 0], 4 * k); });
  p.device.queue.writeBuffer(p.T.depart, 0, d); s.reprendre();
}

/** Écoulement permanent sur une bosse (Goutal et Maurel 1997), sans frottement : fluvial, puis transcritique avec ressaut. */
const bosse: Cas = async (o) => {
  const n = 256, pas = 25.6 / n, out: Ligne[] = [], z = (x: number) => (x > 8 && x < 12 ? 0.2 - 0.05 * (x - 10) ** 2 : 0);
  for (const [nom, q, aval, choc] of [['fluvial', 4.42, 2, false], ['transcritique avec ressaut', 0.18, 0.33, true]] as const) {
    const cases = Array.from({ length: n - 2 }, (_, j) => (j + 1) * n), l = lieuDe({ n, pas, fond: z, eau: (x) => aval - z(x), manning: 0, ferme: false, mur: (_, y) => y < pas || y > (n - 1) * pas, entrees: [entree(cases, [1, 0], q * (n - 2) * pas)], niveauAval: aval });
    for (const c of cases) l.lit[c] = 1;
    const s = await creer(l, o); await s.simuler(choc ? 400 : 200); const c = await champ(s), m = n / 2;
    // Bernoulli : q²/2gh² + h + z = E, de l'aval ; en amont du ressaut, E passe par la section critique au sommet.
    const hc = Math.cbrt(q * q / G), E2 = q * q / (2 * G * aval * aval) + aval, E1 = choc ? 1.5 * hc + 0.2 : E2;
    const racine = (E: number, torrent: boolean) => { let a = torrent ? 1e-3 : hc, b = torrent ? hc : 10; for (let k = 0; k < 80; k++) { const h = (a + b) / 2, e = q * q / (2 * G * h * h) + h; if ((e > E) === torrent) a = h; else b = h; } return (a + b) / 2; };
    const M = (h: number) => q * q / h + G * h * h / 2; let xc = 99;
    if (choc) for (let x = 10; x < 12; x += 0.001) if (M(racine(E1 - z(x), true)) < M(racine(E2 - z(x), false))) { xc = x; break; }
    const ex = (i: number) => { const x = (i + 0.5) * pas; return x > xc ? racine(E2 - z(x), false) : racine(Math.max(E1 - z(x), 1.5 * hc), choc && x > 10); };
    out.push(juge(`Bosse, ${nom} : hauteur (L1)`, ecart(n, (i) => c.h[m * n + i], ex, 4), 0.01, pc), juge(`Bosse, ${nom} : débit (L1)`, ecart(n, (i) => c.h[m * n + i] * c.u[m * n + i], () => q, 4), 0.02, pc));
    if (choc) { let k = Math.round(10.2 / pas), g = 0; for (let i = k; i < 12.5 / pas; i++) { const d = c.s[m * n + i + 1] - c.s[m * n + i - 1]; if (d > g) { g = d; k = i; } } out.push(juge('Bosse : place du ressaut (cases d’écart)', Math.abs((k + 0.5) - xc / pas), 3, (v) => v.toFixed(1), ` (exact x = ${xc.toFixed(2)} m)`)); }
    s.detruire();
  }
  return out;
};

/** Canal en pente : hauteur normale de Manning, du ruisseau au torrent, sortie libre. Fond incliné à travers les tuiles aussi (45°). */
const manning: Cas = async (o) => {
  const out: Ligne[] = [];
  for (const [S, q, man, pas] of [[0.001, 4, 0.03, 2], [0.01, 2, 0.04, 2], [0.1, 0.5, 0.05, 2], [0.3, 0.02, 0.05, 2]] as const) {
    const n = 128, cases = Array.from({ length: n - 2 }, (_, j) => (j + 1) * n), hn = (q * man / Math.sqrt(S)) ** 0.6, H = n * pas * S;
    const l = lieuDe({ n, pas, fond: (x) => H - S * x, eau: () => hn, manning: man, ferme: false, mur: (_, y) => y < pas || y > (n - 1) * pas, entrees: [entree(cases, [1, 0], q * (n - 2) * pas)] });
    const s = await creer(l, o), m = await s.simuler(3000); const c = await champ(s), r = n / 2 * n;
    let e = 0; for (let i = 6; i < n; i++) e = Math.max(e, Math.abs(c.h[r + i] / hn - 1));
    out.push(juge(`Uniforme de Manning, pente ${S * 100} %, h = ${hn.toFixed(3)} m (Fr ${(q / hn / Math.sqrt(G * hn)).toFixed(2)}) : hauteur, sortie comprise`, e, 0.01, pc, `, sort ${m!.sortie.toFixed(2)} m³/s pour ${(q * (n - 2) * pas).toFixed(2)}`));
    s.detruire();
  }
  return out;
};

/** Pluie sur un plan : la montée en q = α(Pt)^5/3 puis le palier q = Px de l'onde cinématique. */
const pluie: Cas = async (o) => {
  const out: Ligne[] = [];
  for (const [S, man, P, pas] of [[0.02, 0.03, 60, 2], [0.1, 0.1, 30, 2], [0.4, 0.05, 20, 2], [1.2, 0.05, 20, 1]] as const) {
    const n = 128, L = (n - 1) * pas, H = n * pas * S, p = P / 3.6e6, al = Math.sqrt(S) / man;
    const l = lieuDe({ n, pas, fond: (x) => H - S * x, manning: man, ferme: false, mur: (x, y) => y < pas || y > (n - 1) * pas || x < pas });
    const s = await creer(l, o); s.forcer(forcage(P), { humidite: 0, reseau: 0 });
    const tc = (L / (al * p ** (2 / 3))) ** 0.6, larg = (n - 2) * pas, r = n / 2 * n;
    await s.simuler(tc / 2); const a = await champ(s), hx = p * tc / 2, qa = al * hx ** (5 / 3);
    await s.simuler(tc * 3); const c = await champ(s), m = s.mesures()!;
    const nom = `Pluie ${P} mm/h, pente ${S * 100} % (film ${(1000 * (p * L / al) ** 0.6).toFixed(1)} mm, marche ${(S * pas * 1000).toFixed(0)} mm)`;
    out.push(juge(`${nom} : débit à mi-montée`, Math.abs(a.h[r + n - 3] * a.u[r + n - 3] / qa - 1), 0.03, pc), juge(`${nom} : profil du film au palier (L1)`, ecart(n, (i) => c.h[r + i], (i) => (p * (i + 0.5) * pas / al) ** 0.6, 8, n), 0.03, pc), juge(`${nom} : débit sorti`, Math.abs(m.sortie / (p * L * larg) - 1), 0.01, pc));
    s.detruire();
  }
  return out;
};

/** Infiltration : F - ψΔθ ln(1 + F/ψΔθ) = K t dès que l'eau stagne ; avant, toute la pluie entre (Mein et Larson). */
const infiltration: Cas = async (o) => {
  const out: Ligne[] = [];
  for (const [K, A, P, hum] of [[10, 60, 50, 0], [3, 150, 40, 0.5], [60, 20, 100, 0]] as const) {
    const n = 32, l = lieuDe({ n, pas: 2, fond: () => 0, sol: [K, A, 1e4, 0], retenue: 2 }), a = A * (1 - hum), s = await creer(l, o);
    s.forcer(forcage(P), { humidite: hum, reseau: 0 });
    let pire = 0; const retard = 2 / P;
    for (const h of [0.5, 1, 2, 4]) {
      const m = await s.simuler(h * 3600 - (s.mesures()?.temps ?? 0) * 3600), F = m!.volumes.infiltre / ((n - 2) ** 2 * 4) * 1000 - 2, t = h - retard;
      const Fp = K * a / (P - K), tp = Fp / P, g = (x: number) => x - a * Math.log(1 + x / a); let ex = P * t;
      if (t > tp) { let u = Fp, v = P * t; const but = K * (t - tp) + g(Fp); for (let k = 0; k < 80; k++) { ex = (u + v) / 2; if (g(ex) < but) u = ex; else v = ex; } }
      pire = Math.max(pire, Math.abs(F / ex - 1));
    }
    out.push(juge(`Green et Ampt, Ks ${K} mm/h, ψΔθ ${a} mm, pluie ${P} mm/h, 4 h : eau bue`, pire, 0.01, pc)); s.detruire();
  }
  const n = 32, s = await creer(lieuDe({ n, pas: 2, fond: () => 0, sol: [50, 100, 40, 2] }), o); s.forcer(forcage(60), { humidite: 0.5, reseau: 0 }); const m = await s.simuler(3 * 3600), F = m!.volumes.infiltre / ((n - 2) ** 2 * 4) * 1000;
  out.push(juge('Réserve de 20 mm pleine, puis drainage à 2 mm/h : eau bue en 3 h (écart à 20 + 2 × 2,66)', Math.abs(F / (20 + 2 * (3 - 1 / 3)) - 1), 0.01, pc)); s.detruire();
  return out;
};

/** Tout ensemble sur un relief accidenté : pluie, sol, réseau, rivière, bâtiments, sorties. Rien ne se perd. */
const masse: Cas = async (o) => {
  const n = 256, pas = 2, L = n * pas, b = bosses(L, 90, 6, 11), r = hasard(4), bruit = Array.from({ length: n * n }, () => r() * 0.3), cases: number[] = [];
  const murs = Array.from({ length: 40 }, () => [r() * L, r() * L, 8 + r() * 18, 6 + r() * 14]), axe = (x: number) => L / 2 + 40 * Math.sin(x / 90);
  const f = (x: number, y: number) => 12 - 0.02 * x + b(x, y) * Math.min(1, Math.abs(y - axe(x)) / 60) + bruit[Math.floor(y / pas) * n + Math.floor(x / pas)] - 2.5 * Math.exp(-(((y - axe(x)) / 8) ** 4));
  for (let j = 0; j < n; j++) if (Math.abs((j + 0.5) * pas - axe(1)) < 7) cases.push(j * n);
  const l = lieuDe({ n, pas, fond: f, eau: (x, y) => (Math.abs(y - axe(x)) < 7 ? 0.5 : 0), ferme: false, manning: 0.045, sol: [8, 60, 60, 1], raccord: 0.3, retenue: 1.5, mur: (x, y) => Math.abs(y - axe(x)) > 14 && murs.some((m) => x > m[0] && x < m[0] + m[2] && y > m[1] && y < m[1] + m[3]), entrees: [entree(cases, [1, 0.3], 5)] });
  const s = await creer(l, { regime: true, ...o }); s.forcer({ ...forcage(70, [120]), pluie: { pas: 0.5, valeurs: new Float32Array([0, 90, 90, 40, 0]) } }, { humidite: 0.3, reseau: 10 });
  const m = (await s.simuler(4 * 3600))!, c = await champ(s), d = s.diagnostic, v = m.volumes;
  image('hauteur', n, (k) => (l.bati[k] ? -1 : c.h[k]), 3);
  const out = [juge('Bilan de masse, 4 h de crue et de pluie avec tout : erreur', Math.abs(d.erreur), 1e-4, e2, ` (tombé ${v.tombe.toFixed(0)}, entré ${v.entre.toFixed(0)}, bu ${v.infiltre.toFixed(0)}, réseau ${v.reseau.toFixed(0)}, sorti ${v.sorti.toFixed(0)}, stocké ${v.stocke.toFixed(0)} m³)`),
    juge('Hauteurs négatives rattrapées (m³ créés)', d.volumeCree, 0.1, e2, ` (${d.negatives} fois)`), juge('Vitesses plafonnées ou cases illisibles', d.plafonnees + d.illisibles, 0, String, `, v max ${m.vitesseMax.toFixed(1)} m/s, h max ${m.hauteurMax.toFixed(1)} m`),
    juge('Régime de départ : la rivière sort ce qui entre (écart)', Math.abs((await regimeDe(s)) / 5 - 1), 0.05, pc, `, en ${(s.regime.reel / 1000).toFixed(1)} s pour ${(s.regime.simule / 60).toFixed(0)} min`)];
  s.detruire();
  return out;
};
async function regimeDe(s: Awaited<ReturnType<typeof creer>>) { s.forcer(forcage(0, [5]), { humidite: 0, reseau: 0 }); s.reprendre(); return (await s.simuler(300))!.sortie; }

/** Un relief symétrique doit donner une eau symétrique : gauche-droite, haut-bas, et en diagonale. */
const symetrie: Cas = async (o) => {
  const n = 128, pas = 2, L = n * pas, b = bosses(L / 2, 20, 4, 21), pli = (x: number) => Math.min(x, L - x), f = (x: number, y: number) => { const a = pli(x), c = pli(y); return b(Math.min(a, c), Math.max(a, c)) + b(Math.max(a, c), Math.min(a, c)); };
  const s = await creer(lieuDe({ n, pas, fond: f, eau: (x, y) => (Math.hypot(x - L / 2, y - L / 2) < 50 ? 8 - f(x, y) : 0), manning: 0.03, ferme: false }), o); s.forcer(forcage(40), { humidite: 0, reseau: 0 });
  await s.simuler(120); const c = await champ(s); let e = 0; const E = (a: number, d: number) => { e = Math.max(e, Math.abs(c.h[a] - c.h[d])); };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = j * n + i; E(k, j * n + n - 1 - i); E(k, (n - 1 - j) * n + i); E(k, i * n + j); }
  s.detruire(); return [juge('Symétrie après 2 min de rupture et de pluie : écart de hauteur (m)', e, 2e-3)];
};

/** Une digue tient l'eau, l'eau en place reste, la retirer la libère. */
const ouvrages: Cas = async (o) => {
  const n = 128, pas = 2, L = n * pas, l = lieuDe({ n, pas, fond: () => 0, eau: (x) => (x < 100 ? 0.1 : 0) }), s = await creer(l, o), droite = (c: Champ) => c.h.reduce((t, h, k) => t + ((k % n + 0.5) * pas > 130 ? h : 0), 0) * pas * pas;
  s.ouvrages([{ sorte: 'digue', ligne: [[118, -5], [104, 90], [124, L + 5]], hauteur: 1, largeur: 1 }]);
  await s.simuler(1200); const a = droite(await champ(s)), m = s.mesures()!; s.ouvrages([]); await s.simuler(1200); const b = droite(await champ(s)), d = s.diagnostic;
  s.detruire(); return [juge('Digue oblique : eau passée derrière (m³)', a, 1e-3), { nom: 'Digue retirée : l’eau s’étale', attendu: '≥ 500 m³', obtenu: `${b.toFixed(0)} m³`, ok: b > 500 }, juge('Digue : masse', Math.abs(d.erreur), 1e-5, e2, ` (h max ${m.hauteurMax.toFixed(2)} m)`)];
};

/** Une maison de biais et un immeuble à cour fermée, sur une pente, sous l'orage : l'eau doit les contourner ou les quitter. */
const murs: Cas = async (o) => {
  const n = 128, pas = 4, N = n * n, C = Math.cos(0.5), S = Math.sin(0.5), boite = (x: number, y: number, a: number, b: number) => Math.abs(x) < a && Math.abs(y) < b;
  const maison = (x: number, y: number) => boite((x - 160) * C + (y - 256) * S, (y - 256) * C - (x - 160) * S, 24, 14), cour = (x: number, y: number) => boite(x - 340, y - 256, 22, 22) && !boite(x - 340, y - 256, 10, 10);
  const l = lieuDe({ n, pas, fond: (x, y) => 60 - 0.04 * x - 0.03 * y, mur: (x, y) => maison(x, y) || cour(x, y), manning: 0.03, ferme: false }), out: Ligne[] = [];
  l.batiments = [maison, cour].map((f, i) => { const P: number[] = []; for (let k = 0; k < N; k++) if (!l.bati[k] && [[-pas, 0], [pas, 0], [0, -pas], [0, pas]].some(([a, b]) => f((k % n + 0.5) * pas + a, (Math.floor(k / n) + 0.5) * pas + b))) P.push(k); return { id: String(i), centre: [0, 0], sol: 0, toit: 9, pourtour: Uint32Array.from(P) }; });
  const tour = l.batiments.flatMap((b) => [...b.pourtour]), R: number[] = [];
  for (const degager of [false, true]) {
    const s = await creer(l, { ...o, degager }); s.forcer(forcage(60), { humidite: 1, reseau: 0 }); await s.simuler(2 * 3600); const c = await champ(s); R.push(Math.max(...tour.map((k) => c.h[k])));
    if (degager) { out.push(juge('Murs sur une pente, 120 mm : hauteur la plus forte au pied des murs (m), sous le seuil des 10 cm', R[1], 0.1, (v) => v.toFixed(3), ` (sans correction : ${R[0].toFixed(2)} ; ${s.sol.recoins} recoins, ${s.sol.passages} passage)`), juge('Murs : bâtiments touchés par cette pluie', (await s.touches()).filter((v) => v).length, 0, String), juge('Murs : masse', Math.abs(s.diagnostic.erreur), 1e-4, e2)); }
    s.detruire();
  }
  // Le critère seul : une flaque de trois cases contre le mur, puis une nappe de 1,2 m sur tout l'aval.
  const h = new Float32Array(N), P = l.batiments[1].pourtour, bord = Array.from(P).filter((k) => (k % n + 0.5) * pas > 362); for (const k of bord.slice(0, 3)) h[k] = 0.8;
  const flaque = toucher(l, h)[1]; for (let k = 0; k < N; k++) h[k] = !l.bati[k] && (k % n + 0.5) * pas > 335 ? 1.2 : 0; const nappe = toucher(l, h);
  out.push({ nom: 'Touché : flaque de 3 cases, puis nappe de 1,2 m', attendu: '0 puis 3, l’autre bâtiment 0', obtenu: `${flaque} puis ${nappe[1]}, l’autre ${nappe[0]}`, ok: flaque === 0 && nappe[1] === 3 && nappe[0] === 0 });
  return out;
};

/** Les pas de temps locaux contre un pas unique, et la mise en sommeil. */
const locaux: Cas = async (o) => {
  const n = 256, pas = 2, L = n * pas, b = bosses(L, 60, 5, 5), f = (x: number, y: number) => 10 - 0.02 * x + b(x, y), plan = lieuDe({ n, pas, fond: f, eau: (x, y) => (Math.hypot(x - 150, y - L / 2) < 60 ? 14 - f(x, y) : 0), manning: 0.04, ferme: false }), R: Champ[] = [], T: number[] = [];
  for (const x of [{ niveaux: 0, sommeil: false }, {}]) { const s = await creer(plan, { ...o, ...x }); s.forcer(forcage(30), { humidite: 0, reseau: 0 }); const t = performance.now(); await s.simuler(900); T.push(performance.now() - t); R.push(await champ(s)); s.detruire(); }
  let e = 0, t = 0; for (let k = 0; k < n * n; k++) { e += Math.abs(R[0].h[k] - R[1].h[k]); t += R[0].h[k]; }
  return [juge('Pas de temps locaux contre pas unique, 15 min : hauteur (L1)', e / t, 0.02, pc, `, ${(T[0] / T[1]).toFixed(1)} fois plus vite`)];
};

export const CAS: Record<string, Cas> = { repos, barrage, thacker, bosse, manning, pluie, infiltration, masse, symetrie, ouvrages, murs, locaux };
