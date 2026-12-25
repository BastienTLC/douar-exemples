// Ce que terrain.mjs exécute : des marches bruitées sur une vraie trace, et des valeurs de référence.
import { toL93, toWgs84 } from '@parcelx/douar';
import type { Guidage, Parcours, Position } from '../types';
import { coordonnees, utm } from '../terrain/coordonnees';
import { Marcheur, type MesureGps } from '../terrain/filtre';
import { Guide } from '../terrain/guidage';
import { devis, REVISION } from '../terrain/horsligne';
import { capDe, cumuler, denivele, ecartCap, hasard, pointA, segmentDe } from '../terrain/ligne';
import { lever, soleil } from '../terrain/soleil';
import { Enregistreur } from '../terrain/sortie';
import { adresses, couloir } from '../terrain/tuiles';

let bon = true;
const dire = (ok: boolean, quoi: string, detail = '') => { bon &&= ok; console.log(`${ok ? '  ok ' : ' RATÉ'}  ${quoi}${detail ? ' : ' + detail : ''}`); };
const q = (v: number[], p: number) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(p * v.length))] ?? NaN;
const parcours = (ligne: Float64Array, nom = ''): Parcours => ({ id: nom, nom, ligne, reperes: [], origine: 'fichier', creeLe: 0 });

function traces(gpx: string): Float64Array[] {
  return gpx.split('<trk>').slice(1).map((t) => { const O: number[] = []; for (const m of t.matchAll(/<trkpt lat="([-\d.]+)" lon="([-\d.]+)">\s*<ele>([-\d.]+)/g)) { const [x, y] = toL93(+m[2], +m[1]); O.push(x, y, +m[3]); } return Float64Array.from(O); });
}
const joindre = (...L: Float64Array[]) => { const O: number[] = []; for (const l of L) for (const v of l) O.push(v); return Float64Array.from(O); };
const renverser = (L: Float64Array) => { const O = new Float64Array(L.length), n = L.length / 3; for (let i = 0; i < n; i++) O.set(L.subarray(3 * i, 3 * i + 3), 3 * (n - 1 - i)); return O; };
const portion = (L: Float64Array, a: number, b: number) => { const c = cumuler(L), O = [...pointA(L, c, a)]; for (let i = 0; i < c.length; i++) if (c[i] > a && c[i] < b) O.push(L[3 * i], L[3 * i + 1], L[3 * i + 2]); O.push(...pointA(L, c, b)); return Float64Array.from(O); };

/** Le vrai marcheur : point, abscisse vraie sur la trace guidée (NaN hors d'elle), par seconde. */
interface Vrai { x: number; y: number; z: number; s: number }
interface Reglages { sigma: number; duree: number; graine: number; aberrantes?: number; periode?: number; trous?: [number, number][]; doppler?: boolean }
/** Marche le long d'une ligne ; `abscisse` : de la ligne marchée à la trace guidée. */
function* marcher(L: Float64Array, v: number | ((s: number) => number), abscisse: (s: number) => number, pauses: [number, number][] = []): Generator<Vrai> {
  const c = cumuler(L), fin = c[c.length - 1]; let s = 0; const P = [...pauses];
  while (s < fin) { const [x, y, z] = pointA(L, c, s), o = { x, y, z, s: abscisse(s) }; yield o; if (P.length && s >= P[0][0]) { const n = P.shift()![1]; for (let i = 0; i < n; i++) yield o; } s += typeof v === 'number' ? v : v(s); }
}
/** Un GPS de montagne : une erreur qui dure (Gauss-Markov), un peu de bruit blanc, des mesures folles, des silences. */
function* mesurer(V: Iterable<Vrai>, r: Reglages, t0 = 1.7e12): Generator<[MesureGps, Vrai]> {
  const H = hasard(r.graine), a = Math.exp(-1 / r.duree), b = r.sigma * Math.sqrt(1 - a * a); let ex = H.g() * r.sigma, ey = H.g() * r.sigma, i = 0, avant: Vrai | null = null;
  for (const o of V) {
    ex = ex * a + H.g() * b; ey = ey * a + H.g() * b; const n = i++, dx = avant ? o.x - avant.x : 0, dy = avant ? o.y - avant.y : 0; avant = o;
    if (n % (r.periode ?? 1) || r.trous?.some(([d, f]) => n >= d && n < f)) continue;
    const fou = H.u() < (r.aberrantes ?? 0) ? 80 + 300 * H.u() : 0, w = H.u() * 6.283, [lon, lat] = toWgs84(o.x + ex + H.g() + fou * Math.cos(w), o.y + ey + H.g() + fou * Math.sin(w));
    const vit = Math.hypot(dx, dy);
    yield [{ lon, lat, precision: Math.max(4, r.sigma * 1.4 * (0.8 + 0.4 * H.u())), altitude: o.z + 48 + H.g() * 6, cap: r.doppler && vit > 0.5 ? (Math.atan2(dx, dy) * 180) / Math.PI + H.g() * 12 : null, vitesse: r.doppler ? Math.max(0, vit + H.g() * 0.15) : null, instant: t0 + n * 1000 }, o];
  }
}
interface Bilan { erreurs: number[]; positions: number[]; sauts: number; fausses: number; alertes: number[]; g: Guidage | null; guide: Guide; suite: { p: Position; g: Guidage; o: Vrai }[] }
function suivre(trace: Float64Array, V: Iterable<Vrai>, r: Reglages): Bilan {
  const guide = new Guide(parcours(trace)), m = new Marcheur(() => null), B: Bilan = { erreurs: [], positions: [], sauts: 0, fausses: 0, alertes: [], g: null, guide, suite: [] }; let hors = false, s0 = NaN;
  for (const [x, o] of mesurer(V, r)) {
    const p = m.ajouter(x); if (!p) continue; const g = (B.g = guide.avancer(p)); B.positions.push(Math.hypot(p.point[0] - o.x, p.point[1] - o.y)); B.suite.push({ p, g, o });
    if (!Number.isNaN(o.s)) B.erreurs.push(Math.abs(g.abscisse - o.s));
    if (Math.abs(g.abscisse - s0) > 250 && !Number.isNaN(o.s)) B.sauts++; s0 = g.abscisse;
    if (g.horsTrace && !hors) { B.alertes.push(p.instant); if (!Number.isNaN(o.s)) B.fausses++; } hors = g.horsTrace;
  }
  return B;
}
const m = (v: number) => `${v.toFixed(v < 10 ? 1 : 0)} m`;
const bilan = (B: Bilan) => `abscisse à ${m(q(B.erreurs, 0.5))} (médiane), ${m(q(B.erreurs, 0.95))} (95 %), ${m(q(B.erreurs, 1))} au pire ; position ${m(q(B.positions, 0.5))} / ${m(q(B.positions, 0.95))}`;

export async function essayer(gpx: string, sdk: string, sw: string): Promise<boolean> {
  const T = traces(gpx), noms = ['Ardiden – Pont d’Espagne', 'Pont d’Espagne – Vignemale', 'Vignemale – Bayssellance', 'Bayssellance – brèche'];
  console.log('Marches bruitées (une mesure par seconde, 1 m/s)');
  T.forEach((L, i) => {
    const cum = cumuler(L), brut = suivre(L, marcher(L, 1, (s) => s), { sigma: 6, duree: 40, graine: i + 1, aberrantes: 0.004 });
    dire(q(brut.erreurs, 0.95) < 45 && brut.sauts === 0 && brut.fausses === 0 && !!brut.g?.arrive, `${noms[i]}, ${(cum[cum.length - 1] / 1000).toFixed(1)} km, erreur 6 m`, `${bilan(brut)} ; ${brut.sauts} saut, ${brut.fausses} fausse alerte, arrivée ${brut.g?.arrive ? 'vue' : 'MANQUÉE'}`);
  });
  const L = T[1], C = cumuler(L), fin = C[C.length - 1];
  { const B = suivre(L, marcher(L, 1, (s) => s), { sigma: 14, duree: 60, graine: 9, aberrantes: 0.01 }); dire(q(B.erreurs, 0.95) < 90 && B.sauts === 0 && B.fausses <= 1, 'falaise : erreur 14 m qui dure une minute', `${bilan(B)} ; ${B.fausses} fausse alerte en ${(B.suite.length / 3600).toFixed(1)} h`); }
  { const B = suivre(L, marcher(L, 1, (s) => s), { sigma: 6, duree: 40, graine: 3, periode: 12 }); dire(q(B.erreurs, 0.95) < 50 && B.sauts === 0 && B.fausses === 0, 'sobre : une mesure toutes les 12 s', bilan(B)); }
  { const B = suivre(L, marcher(L, 1, (s) => s), { sigma: 6, duree: 40, graine: 4, trous: [[1500, 3300], [6000, 6400]] }); const apres = B.suite.find((e) => e.p.instant >= 1.7e12 + 3330e3)!; dire(Math.abs(apres.g.abscisse - apres.o.s) < 50, 'trou de GPS de 30 min (écran éteint)', `30 s après le retour, abscisse à ${m(Math.abs(apres.g.abscisse - apres.o.s))}`); }

  console.log('Formes pièges');
  {
    const aller = portion(L, 2000, 5000), AR = joindre(aller, renverser(aller)), B = suivre(AR, marcher(AR, 1, (s) => s), { sigma: 6, duree: 40, graine: 5 });
    dire(q(B.erreurs, 0.99) < 80 && !!B.g?.arrive, 'aller-retour complet par le même sentier', `${bilan(B)} ; ${B.sauts} saut`);
    // Demi-tour 700 m avant le bout : l'abscisse doit finir par passer au retour.
    const court = joindre(portion(L, 2000, 4300), renverser(portion(L, 2000, 4300))), D = suivre(AR, marcher(court, 1, (s) => (s < 2300 ? s : s + 1400)), { sigma: 6, duree: 40, graine: 6 }), bascule = D.suite.find((e) => e.o.s > 3700 && Math.abs(e.g.abscisse - e.o.s) < 60);
    dire(!!bascule && bascule.o.s - 3700 < 250 && !!D.g?.arrive, 'demi-tour 700 m avant le bout', bascule ? `reconnu après ${m(bascule.o.s - 3700)}, arrivée ${D.g?.arrive ? 'vue' : 'MANQUÉE'}` : 'jamais reconnu');
  }
  {
    // Un huit de 2 × 2,5 km : le croisement, et le départ qui est aussi l'arrivée.
    const O: number[] = []; for (let i = 0; i <= 200; i++) { const a = (i / 200) * 2 * Math.PI; O.push(440000 + 600 * Math.sin(a), 6190000 + 500 * Math.sin(2 * a), 2000 + 100 * Math.sin(a)); }
    const H = Float64Array.from(O), B = suivre(H, marcher(H, 1, (s) => s), { sigma: 6, duree: 40, graine: 7 }), debut = B.suite.slice(0, 60).some((e) => e.g.arrive || e.g.abscisse > 200);
    dire(B.sauts === 0 && q(B.erreurs, 1) < 60 && !debut && !!B.g?.arrive, 'boucle en huit', bilan(B));
    const R = suivre(H, marcher(renverser(H), 1, () => NaN), { sigma: 5, duree: 40, graine: 8 }); dire(R.suite.some((e, i) => i < 700 && !!e) && R.guide.contresens, 'boucle prise à l’envers', `« à contresens » : ${R.guide.contresens}`);
  }
  {
    // Douze lacets de 120 m, espacés de 22 m.
    const O: number[] = []; for (let i = 0; i < 12; i++) for (let k = 0; k <= 6; k++) O.push(440000 + (i % 2 ? 120 - 20 * k : 20 * k), 6190000 + 22 * i + k * 1.5, 1800 + 14 * i + 2 * k);
    const Z = Float64Array.from(O), B = suivre(Z, marcher(Z, 0.8, (s) => s), { sigma: 5, duree: 40, graine: 11 }); dire(q(B.erreurs, 0.95) < 130, 'lacets serrés (22 m), GPS à 5 m', bilan(B));
    const D = suivre(Z, marcher(Z, 0.8, (s) => s), { sigma: 5, duree: 40, graine: 11, doppler: true }); dire(q(D.erreurs, 0.95) < 130, 'les mêmes, avec la vitesse Doppler', bilan(D));
  }
  {
    // Quitter la trace à 3 km, s'éloigner de 200 m, y revenir.
    const c0 = 3000, [ax, ay, az] = pointA(L, C, c0), cap = ((capDe(L, segmentDe(C, c0)) + 90) * Math.PI) / 180, bout = [ax + 200 * Math.sin(cap), ay + 200 * Math.cos(cap), az], w = joindre(portion(L, 0, c0), Float64Array.from(bout), portion(L, c0, fin));
    const B = suivre(L, marcher(w, 1, (s) => (s < c0 ? s : s < c0 + 400 ? NaN : s - 400)), { sigma: 6, duree: 40, graine: 12 }), k = B.suite.findIndex((e) => e.g.horsTrace), dehors = B.suite[k];
    const ecartVrai = dehors ? Math.hypot(dehors.o.x - ax, dehors.o.y - ay) : NaN, retour = dehors && Math.abs(ecartCap(dehors.g.capRetour ?? 0, (cap * 180) / Math.PI + 180)), revenu = B.suite.slice(k).find((e) => !e.g.horsTrace);
    dire(!!dehors && ecartVrai < 110 && B.alertes.length === 1 && !!revenu, 'sortie de trace', `alerte à ${m(ecartVrai)} de la trace, cap pour revenir juste à ${retour?.toFixed(0)}°, une seule alerte, levée à ${m(revenu?.g.ecart ?? NaN)}`);
  }

  console.log('Rythme et arrivée');
  {
    // Trente pour cent plus lent que la norme, partout.
    const N = Array.from({ length: Math.ceil(fin / 200) + 1 }, (_, i) => din(L, C, 200 * i)), v = (s: number) => { const i = Math.min(N.length - 2, Math.floor(s / 200)); return Math.max(0.12, (0.7 * 200) / Math.max(1, N[i + 1] - N[i])); };
    const lent = suivre(L, marcher(L, v, (s) => s), { sigma: 6, duree: 40, graine: 13 }), n = lent.suite.length, k = Math.floor(n / 2), g2 = lent.suite[k].g;
    dire(Math.abs(g2.dureeReste / (n - k) - 1) < 0.15, 'marcheur 30 % plus lent que prévu, à mi-temps', `reste annoncé ${(g2.dureeReste / 3600).toFixed(2)} h pour ${((n - k) / 3600).toFixed(2)} h vraies ; sans l'ajuster : ${((N[N.length - 1] - din(L, C, g2.abscisse)) / 3600).toFixed(2)} h ; allure ${lent.guide.allure.toFixed(2)}`);
  }

  console.log('Sortie enregistrée');
  {
    const D = denivele(L, 6), H = hauteurs(L, C), mar = new Marcheur(H), e = Enregistreur.commencer(1.7e12); let v = 0;
    for (const [x, o] of mesurer(marcher(L, 1, (s) => s, [[2500, 1800]]), { sigma: 6, duree: 40, graine: 14, aberrantes: 0.004 })) { const p = mar.ajouter(x); if (p) e.ajouter(p); v = o.s; if (v > 9000) break; }
    const k = segmentDe(C, v), s = e.sortie; dire(Math.abs(s.distance / v - 1) < 0.06 && Math.abs(s.monte / D.monte[k] - 1) < 0.12, 'distance et dénivelé, pause de 30 min comprise', `${(s.distance / 1000).toFixed(2)} km pour ${(v / 1000).toFixed(2)} ; +${s.monte.toFixed(0)} m pour ${D.monte[k].toFixed(0)}, −${s.descend.toFixed(0)} pour ${D.descend[k].toFixed(0)} ; en marche ${(s.enMouvement / 60).toFixed(0)} min pour ${(v / 60).toFixed(0)}`);
    e.garder(); const r = Enregistreur.reprendre(1.7e12 + 4 * 3600e3)!; dire(!!r && r.sortie.ligne.length === s.ligne.length && r.sortie.distance === s.distance && r.sortie.fin === null, 'reprise après fermeture', `${r?.sortie.ligne.length / 3} points relus`);
    const vieux = Enregistreur.reprendre(1.7e12 + 60 * 3600e3)!; dire(vieux.sortie.fin !== null, 'laissée ouverte deux jours : rendue terminée');
    // Deux heures assis au refuge : rien ne doit s'ajouter.
    const a = Enregistreur.commencer(1.7e12), M2 = new Marcheur(H); for (const [x] of mesurer((function* () { for (let i = 0; i < 7200; i++) yield { x: L[0], y: L[1], z: L[2], s: 0 }; })(), { sigma: 8, duree: 60, graine: 15 })) { const p = M2.ajouter(x); if (p) a.ajouter(p); } dire(a.sortie.distance < 150, 'deux heures immobile, GPS à 8 m', `${a.sortie.distance.toFixed(0)} m comptés, ${a.sortie.monte.toFixed(0)} m de montée`);
    const t = Enregistreur.commencer(1.7e12), M3 = new Marcheur(H); for (const [x, o] of mesurer(marcher(L, 1, (z) => z), { sigma: 6, duree: 40, graine: 16, trous: [[1200, 2400]] })) { const p = M3.ajouter(x); if (p) t.ajouter(p); v = o.s; if (v > 4000) break; } dire(t.trous > 1100 && t.sortie.distance > 3000 && t.sortie.distance < 4200, 'vingt minutes écran éteint', `${(t.sortie.distance / 1000).toFixed(2)} km comptés pour ${(v / 1000).toFixed(2)}, ${(t.trous / 60).toFixed(0)} min signalées sans GPS`);
  }

  console.log('Soleil (référence : US Naval Observatory)');
  const heure = (d: Date | null) => d ? new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(d) : '—';
  for (const [nom, lon, lat, jour, l, c, a, n] of [['Mont Blanc, 21 juin 2026', 6.8652, 45.8326, '2026-06-21', '05:42', '21:26', '05:04', '22:05'], ['Vignemale, 21 décembre 2026', -0.1472, 42.7739, '2026-12-21', '08:28', '17:30', '07:55', '18:02'], ['Paris, 29 mars 2026 (passage à l’heure d’été)', 2.3522, 48.8566, '2026-03-29', '07:35', '20:17', '07:03', '20:49']] as const) {
    const j = new Date(`${jour}T10:00:00Z`), s = lever(lon, lat, j), k = lever(lon, lat, j, -6), sec = (h: string) => h.split(':').reduce((t, v) => t * 60 + +v, 0) * (h.length === 5 ? 60 : 1), E = [[s.lever, l], [s.coucher, c], [k.lever, a], [k.coucher, n]].map(([d, h]) => sec(heure(d as Date)) - sec(h as string));
    dire(E.every((v) => Math.abs(v) <= 60), nom, `${heure(s.lever)} – ${heure(s.coucher)} (publié ${l} – ${c}) ; crépuscule ${heure(k.lever)} – ${heure(k.coucher)} (${a} – ${n})`);
  }
  for (const [lon, lat, quand, az, h] of [[6.8652, 45.8326, '2026-06-21T08:00:00Z', 98.746, 41.670 + 0.0188], [-0.1472, 42.7739, '2026-12-21T14:30:00Z', 215.661, 15.181 + 0.0607]] as const) { const s = soleil(lon, lat, Date.parse(quand)); dire(Math.abs(s[0] - az) < 0.05 && Math.abs(s[1] - h) < 0.05, `azimut et hauteur, ${quand}`, `${s[0].toFixed(3)}° / ${s[1].toFixed(3)}° (publié ${az}° / ${h.toFixed(3)}°)`); }

  console.log('Coordonnées (référence : PROJ, EPSG 32630 à 32632 et 2154)');
  for (const [nom, lon, lat, zone, est, nord, X, Y] of [['Vignemale', -0.1472, 42.7739, 30, 733385.44, 4739654.74, 442211.14, 6191178.7], ['Tour Eiffel', 2.2945, 48.8584, 31, 448252.0, 5411954.91, 648237.3, 6862271.68], ['Mont Blanc', 6.8652, 45.8326, 32, 334200.77, 5077664.59, 999929.39, 6533226.24], ['Bonifacio', 9.1592, 41.387, 32, 513310.35, 4581731.41, 1216153.3, 6051824.73], ['Ouessant', -5.096, 48.457, 30, 345037.81, 5369217.8, 102459.41, 6848074.08]] as const) {
    const u = utm(lon, lat), p = toL93(lon, lat), e = Math.hypot(u.est - est, u.nord - nord), f = Math.hypot(p[0] - X, p[1] - Y), k = coordonnees(p); dire(u.zone === zone && e < 0.02 && f < 0.02, nom, `UTM à ${(e * 1000).toFixed(0)} mm, Lambert 93 à ${(f * 1000).toFixed(0)} mm ; ${k.degres} · ${k.dms} · ${k.utm} · ${k.lambert}`);
  }

  console.log('Hors ligne');
  const rev = (nom: string) => new RegExp(`\\b${nom}: (\\d)`).exec(/terrain: 2,[\s\S]{0,140}/.exec(sdk)?.[0] ?? '')?.[1];
  dire(rev('terrain') === '2' && rev('terrainKids') === '1' && REVISION.water === `?r=${rev('water')}` && REVISION.buildings === `?r=${rev('buildings')}` && REVISION.roads === `?r=${rev('roads')}` && sw.includes('\\?r=2|'), 'révisions des tuiles : les mêmes que celles du SDK installé');
  T.forEach((l, i) => { const d = devis(l), M = couloir(l); dire(d.possible && new Set(adresses(M)).size === adresses(M).length, `devis ${noms[i]}`, `${(d.longueur / 1000).toFixed(1)} km : ${M.length} mères, ${d.requetes} requêtes (chemins ${d.chemins ? 'compris' : 'laissés'}), ${d.tuiles} tuiles, ${(d.octets / 1e6).toFixed(1)} Mo au plus`); });
  { const tout = devis(joindre(...T)); console.log(`       les quatre ensemble : ${(tout.longueur / 1000).toFixed(0)} km, ${tout.requetes} requêtes, ${(tout.octets / 1e6).toFixed(1)} Mo, possible : ${tout.possible}, chemins ${tout.chemins ? 'compris' : 'laissés'}`); const loin = devis(Float64Array.from([4.4e5, 6.19e6, 0, 5.4e5, 6.19e6, 0])); dire(!loin.possible && !!loin.raison, 'cent kilomètres : refusé, avec la raison', loin.raison); }
  console.log(bon ? '\nTout est bon.' : '\nIl y a des ratés.'); return bon;
}
/** Temps de la norme DIN 33466 jusqu'à l'abscisse s. */
function din(L: Float64Array, C: Float64Array, s: number) { const D = denivele(L); let t = 0; for (let i = 1; i < C.length && C[i] <= s; i++) { const p = (C[i] - C[i - 1]) / 4000, v = (D.monte[i] - D.monte[i - 1]) / 300 + (D.descend[i] - D.descend[i - 1]) / 500; t += 3600 * (Math.max(p, v) + Math.min(p, v) / 2); } return t; }
/** Le relief des essais : l'altitude de la trace au plus près. */
function hauteurs(L: Float64Array, C: Float64Array) { let k = 0; return (x: number, y: number) => { let d = Infinity, z = 0; const a = Math.max(0, k - 60), b = Math.min(C.length, k + 60); for (let i = a; i < b; i++) { const e = Math.hypot(L[3 * i] - x, L[3 * i + 1] - y); if (e < d) { d = e; z = L[3 * i + 2]; k = i; } } return z; }; }
