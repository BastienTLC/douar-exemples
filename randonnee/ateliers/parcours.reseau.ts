// Les essais du réseau des chemins et du traceur : un graphe jouet dont on connaît la réponse, puis les vraies tuiles de
// la vallée de Gaube derrière un faux serveur (lent, qui refuse, qui tombe).
import { lireTuile, Nature, type Morceau } from '../parcours/drd1';
import { chercher, marchable } from '../parcours/graphe';
import { chemin, creerOutils, creerTraceur } from '../parcours/index';
import { cumuler, projeter } from '../parcours/ligne';
import { din } from '../parcours/mesurer';
import { Tuiles } from '../parcours/tuiles';
import type { Parcours, V2 } from '../types';
import { chrono, hasard, verifier, type Entrees } from './parcours.essais';

const X = 443_000, Y = 6_195_000, H = { plat: 4000, montee: 300, descente: 500 };
const m = (nature: Nature, pts: number[][], plus: Partial<Morceau> = {}): Morceau => ({ ligne: Float64Array.from(pts.flatMap(([x, y, z = 1000]) => [X + x, Y + y, z])), nature, importance: 5, prive: false, tunnel: false, coupe: 0, ...plus });
/** Toutes les tuiles autour sont « chargées » ; les morceaux sont dans une seule. */
const monde = (v: Morceau[]) => { const T = new Map<string, Morceau[]>(); for (let i = -3; i < 6; i++) for (let j = -3; j < 6; j++) T.set(`${X / 500 + i}/${(Y - 6e6) / 500 + j}`, []); T.set(`${X / 500}/${(Y - 6e6) / 500}`, v); return T; };
const aller = (v: Morceau[], a: number[], b: number[], rayon = 300) => chercher(monde(v), [X + a[0], Y + a[1], a[2] ?? 1000], [X + b[0], Y + b[1], b[2] ?? 1000], rayon).trouve;
const passe = (t: { ligne: Float64Array } | null, x: number, y: number) => !!t && projeter(t.ligne, X + x, Y + y).d < 1, long = (l: Float64Array) => (l.length ? cumuler(l)[l.length / 3 - 1] : 0);

function jouet() {
  console.log('\nGraphe jouet'); const S = Nature.Sentier, R = Nature.Route;
  // Un mur de 200 m de haut sur 400 m, ou 1 200 m de détour plat.
  const mur = m(S, [[0, 0, 1000], [200, 0, 1200], [400, 0, 1000]]), plat = m(S, [[0, 0], [0, 400], [400, 400], [400, 0]]), t = aller([mur, plat], [0, 0], [400, 0]); verifier('contourne un mur', passe(t, 200, 400) && Math.abs(t!.cout - din(1200, 0, 0)) < 1);
  verifier('passe une bosse', passe(aller([m(S, [[0, 0, 1000], [200, 0, 1010], [400, 0, 1000]]), plat], [0, 0], [400, 0]), 200, 0));
  // Le même mur, dans les deux sens.
  const raide = m(S, [[0, 0, 1000], [300, 0, 1200]]);
  const u = aller([raide], [0, 0, 1000], [300, 0, 1200])!, d = aller([raide], [300, 0, 1200], [0, 0, 1000])!; verifier('monter est plus long que descendre', Math.abs(u.cout - din(300, 200, 0)) < 1 && Math.abs(d.cout - din(300, 0, 200)) < 1, `${(u.cout / 60).toFixed(0)} et ${(d.cout / 60).toFixed(0)} min`);
  const rt = (k: number, plus: Partial<Morceau> = {}) => m(k, [[0, 0], [400, 0]], plus), sentier = m(S, [[0, 0], [200, 120], [400, 0]]); verifier('le sentier plutôt que la route', passe(aller([rt(R), sentier], [0, 0], [400, 0]), 200, 120)); verifier('la route plutôt qu’un long détour', passe(aller([rt(R), plat], [0, 0], [400, 0]), 200, 0));
  for (const [n, k, plus] of [['autoroute', Nature.Autoroute, {}], ['chaussées séparées', Nature.DeuxChaussees, {}], ['bretelle', Nature.Bretelle, {}], ['tunnel', R, { tunnel: true }]] as const) verifier(`jamais : ${n}`, aller([rt(k, plus)], [0, 0], [400, 0]) === null && passe(aller([rt(k, plus), plat], [0, 0], [400, 0]), 200, 400));
  const trou = (e: number, c = 0) => { const t = aller([m(S, [[0, 0], [200, 0]], { coupe: c && 2 }), m(S, [[200 + e, 0], [400, 0]], { coupe: c && 1 })], [0, 0], [400, 0]); return t && [...t.libre].some((v) => v) ? 'hors chemin' : t ? 'oui' : 'non'; };
  verifier('bouts disjoints : 0,2, 1,5, 8 et 30 m, 14 m au carrefour', [trou(0.2), trou(1.5), trou(8), trou(30), trou(14, 1)].join() === 'oui,oui,hors chemin,non,oui', [trou(0.2), trou(1.5), trou(8), trou(30), trou(14, 1)].join(', '));
  verifier('un pont ne rejoint pas la route dessous', aller([m(S, [[0, 0], [200, 0]]), m(S, [[200, 0, 1020], [400, 0, 1020]])], [0, 0], [400, 0, 1020], 50) === null);
  const l = aller([m(S, [[0, 0], [400, 0]])], [100, 60], [300, 0])!; verifier('un point à l’écart rejoint le chemin, marqué hors chemin', l.libre[0] === 1 && l.libre[1] === 0 && l.ligne[0] === X + 100 && Math.abs(long(l.ligne) - 260) < 1); verifier('trop loin : dit', chercher(monde([sentier]), [X, Y + 900], [X, Y], 300).loin.join() === 'true,false');
  // A* contre une recherche exhaustive, sur des réseaux au hasard.
  const hz = hasard(1); let faux = 0, nuls = 0; for (let k = 0; k < 300; k++) {
    const N = 14, P = Array.from({ length: N }, () => [40 + 420 * hz(), 40 + 420 * hz(), 1000 + 150 * hz()]), D = Array.from({ length: N }, (_, i) => Array.from({ length: N }, (_, j) => (i === j ? 0 : Infinity))), v: Morceau[] = [];
    for (let e = 0; e < 22; e++) { const i = Math.floor(N * hz()), j = Math.floor(N * hz()); if (i === j || D[i][j] < Infinity) continue; v.push(m(S, [P[i], P[j]])); const q = Math.hypot(P[i][0] - P[j][0], P[i][1] - P[j][1]), z = P[j][2] - P[i][2]; D[i][j] = din(q, Math.max(0, z), Math.max(0, -z)); D[j][i] = din(q, Math.max(0, -z), Math.max(0, z)); }
    for (let q = 0; q < N; q++) for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) D[i][j] = Math.min(D[i][j], D[i][q] + D[q][j]);
    const seuls = P.some((a, i) => P.some((b, j) => i < j && Math.hypot(a[0] - b[0], a[1] - b[1]) < 13)); if (seuls) continue; const r = chercher(monde(v), [X + P[0][0], Y + P[0][1], P[0][2]], [X + P[1][0], Y + P[1][1], P[1][2]], 0.4); if (!r.trouve) { nuls++; if (D[0][1] < Infinity) faux++; } else if (r.trouve.cout > D[0][1] + 0.01) faux++;
  } verifier('jamais moins bon que la recherche exhaustive', faux === 0 && nuls < 250, `300 réseaux au hasard, ${nuls} sans chemin`);
  // Une ville : 60 tuiles, une rue tous les 45 m, chaque carrefour rogné de 5 m comme dans les vraies tuiles.
  const ville = new Map<string, Morceau[]>(); let rues = 0; for (let i = 0; i < 12; i++) for (let j = 0; j < 5; j++) { const v: Morceau[] = [], x0 = 500 * i, y0 = 500 * j; for (let a = 0; a < 11; a++) for (let b = 0; b < 11; b++) { const x = x0 + 5 + 45 * a, y = y0 + 5 + 45 * b, X1 = a === 10 ? x0 + 500 : x + 40, Y1 = b === 10 ? y0 + 500 : y + 40; v.push(m(R, [[x + 5, y], [(x + X1) / 2, y], [X1, y]], { coupe: 3 }), m(R, [[x, y + 5], [x, (y + Y1) / 2], [x, Y1]], { coupe: 3 })); } rues += v.length; ville.set(`${X / 500 + i}/${(Y - 6e6) / 500 + j}`, v); }
  const [vt] = [0, 1, 2].map(() => chrono(() => chercher(ville, [X + 20, Y + 20], [X + 5900, Y + 1500], 300))).sort((a, b) => a[1] - b[1]); verifier('une ville dense reste rapide', !!vt[0].trouve && vt[1] < 250, `${rues} rues, 6 km : ${vt[1].toFixed(0)} ms, ${(long(vt[0].trouve?.ligne ?? new Float64Array()) / 1000).toFixed(1)} km`);
}

/** Le faux serveur Douar. */
class Serveur {
  demandes = 0; ensemble = 0; max = 0; delai = 0; refus = 0; panne = false; relais = 0; annulees = 0; inconnues = new Set<string>();
  constructor(readonly tuiles: Map<string, ArrayBuffer>) {}
  fetch = async (u: string | URL, o?: RequestInit): Promise<Response> => {
    const s = String(u); if (this.panne) throw new TypeError('réseau coupé');
    if (s.includes('/route?')) { this.relais++; const q = new URL(s).searchParams.get('points')!.split(';').map((p) => p.split(',').map(Number)), [a, b] = q; return Response.json({ profile: 'pedestrian', optimization: 'fastest', distance: 1, duration: 1, bbox: [0, 0, 1, 1], line: [a[0] + 20, a[1], 1500, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 1600, b[0], b[1], 1700], waypoints: [], legs: [], elevation: null, attribution: '', version: '' }); }
    const c = /roads\/12\/(\d+\/\d+)\?fit=0/.exec(s)?.[1]; if (!c) throw new Error('adresse inattendue ' + s); this.demandes++; this.max = Math.max(this.max, ++this.ensemble);
    try {
      await new Promise<void>((ok, non) => { const t = setTimeout(ok, this.delai); o?.signal?.addEventListener('abort', () => { clearTimeout(t); this.annulees++; non(new DOMException('', 'AbortError')); }); });
      if (this.refus > 0) { this.refus--; return new Response('', { status: this.refus % 2 ? 503 : 429, headers: { 'retry-after': '0.02' } }); }
      const b = this.tuiles.get(c); if (!b) { this.inconnues.add(c); return new Response('', { status: 404 }); } return new Response(b.slice(0));
    } finally { this.ensemble--; }
  };
}

export async function essayerReseau(x: Entrees, P: Parcours[]) {
  console.log('\nTuiles DRD1'); let n = 0, bouts = 0, joints = 0, pistes = 0; const tout: Morceau[] = [], [, td] = chrono(() => { for (const b of x.tuiles.values()) { const v = lireTuile(b); n++; tout.push(...v); } }); const E = tout.flatMap((q) => [[q.ligne[0], q.ligne[1]], [q.ligne.at(-3)!, q.ligne.at(-2)!]]);
  E.forEach((a, i) => { bouts++; if (E.some((b, j) => i !== j && Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.02)) joints++; }); pistes = tout.reduce((s, q) => s + long(q.ligne), 0);
  verifier('décodage', tout.length > 100 && tout.every((q) => q.ligne.every(Number.isFinite) && q.ligne[2] > 900 && q.ligne[2] < 3400 && marchable(q)), `${n} tuiles, ${tout.length} morceaux, ${(pistes / 1000).toFixed(1)} km en ${td.toFixed(0)} ms ; ${((100 * joints) / bouts).toFixed(0)} % des bouts se touchent à 2 cm près`);
  const b0 = [...x.tuiles.values()].find((b) => b.byteLength > 5000)!; let casse = 0; const hz = hasard(2); for (let k = 0; k < 500; k++) { const c = new Uint8Array(b0.slice(0, k % 2 ? b0.byteLength : Math.floor(hz() * b0.byteLength))); for (let q = 0; q < 5; q++) c[Math.floor(hz() * Math.min(c.length, 200))] = 255 * hz(); try { lireTuile(c.buffer); } catch (e) { if (!(e instanceof Error) || !/tuile/.test(e.message)) casse++; } } verifier('tuiles abîmées', casse === 0);
  jouet();

  console.log('\nVallée de Gaube, vraies tuiles, faux serveur'); const vrai = globalThis.fetch, s = new Serveur(x.tuiles); globalThis.fetch = s.fetch as typeof fetch; const ext = { hauteur: () => null, api: 'http://douar.test', cle: 'dk_essai', altitudes: async (p: Parcours) => p }, o = creerOutils(ext);
  const T = creerTraceur(ext); let changements = 0; T.surChange = () => { changements++; }; const pont: V2 = [443_348, 6_199_770], lac: V2 = [443_025, 6_197_835], oul: V2 = [443_200, 6_193_900], refuge: V2 = [443_400, 6_192_000];
  const t0 = performance.now(), p = (await chemin(pont, oul))!, froid = performance.now() - t0, vues = s.demandes, t1 = performance.now(); await chemin(pont, oul); const chaud = performance.now() - t1, q = o.mesurer(p, H);
  verifier('Pont d’Espagne → Oulettes de Gaube (5,9 km à vol d’oiseau)', q.longueur > 6500 && q.longueur < 8500 && q.monte > 550 && q.monte < 720 && s.inconnues.size === 0, `${(q.longueur / 1000).toFixed(1)} km, +${q.monte.toFixed(0)} −${q.descend.toFixed(0)}, ${(q.duree / 3600).toFixed(1)} h ; ${vues} tuiles${s.inconnues.size ? ', hors du jeu : ' + [...s.inconnues].join(' ') : ''}`);
  let pres = 0, de = 0; for (let i = 0; i < p.ligne.length; i += 3) { de++; if (projeter(P[1].ligne, p.ligne[i], p.ligne[i + 1]).d < 25) pres++; } verifier('c’est le chemin de la trace publiée', pres / de > 0.85, `${((100 * pres) / de).toFixed(0)} % des points à moins de 25 m`);
  const V = new Map([...x.tuiles].map(([c, b]) => [c, lireTuile(b)])); let astar = 0; for (let k = 0; k < 20; k++) { const [, d] = chrono(() => chercher(V, pont, oul, 300)); astar += k < 5 ? 0 : d / 15; } verifier('vite', astar < 50 && chaud < 100, `A* sur ${n} tuiles : ${astar.toFixed(1)} ms ; tout le calcul, tuiles en mémoire : ${chaud.toFixed(0)} ms, tuiles à lire : ${froid.toFixed(0)} ms`); verifier('quatre demandes à la fois au plus', s.max <= 4 && s.max > 1); verifier('tuiles redemandées : aucune', s.demandes === vues);

  console.log('\nTraceur'); T.commencer(); verifier('part de rien', T.actif && T.parcours === null && T.etat === 'pret'); await T.poser(...pont); verifier('un point : ramené sur le chemin, pas encore de tracé', T.points.length === 1 && T.parcours === null && Math.hypot(T.points[0][0] - pont[0], T.points[0][1] - pont[1]) < 50 && Number.isFinite(T.points[0][2]));
  const f = T.poser(...lac); verifier('état honnête pendant le calcul', T.etat === 'cherche' && T.parcours!.libre![0] === 1 && T.points.length === 2); await f; const l1 = long(T.parcours!.ligne); verifier('le chemin remplace la ligne droite', T.etat === 'pret' && l1 > 2300 && T.parcours!.libre!.some((v) => v === 0), `${l1.toFixed(0)} m, ${changements} avis`);
  await T.poser(...oul); await T.poser(...refuge); const av = s.demandes, l3 = T.parcours!.ligne; T.annuler(); T.annuler(); verifier('annuler deux fois', T.points.length === 2 && long(T.parcours!.ligne) === l1 && T.peutRefaire); T.refaire(); T.refaire(); verifier('refaire, sans rien recalculer', T.parcours!.ligne.every((v, i) => Object.is(v, l3[i])) && T.etat === 'pret' && !T.peutRefaire && s.demandes === av);
  const queue = T.parcours!.ligne.slice(-300); await T.deplacer(1, 443_100, 6_197_200); verifier('déplacer un point ne touche que ses deux voisins', T.parcours!.ligne.slice(-300).every((v, i) => Object.is(v, queue[i])) && T.points.length === 4);
  for (let k = 0; k < 10; k++) void T.deplacer(1, 443_100, 6_197_200 - 20 * k); await T.deplacer(1, 443_100, 6_197_000); T.annuler(); verifier('un glissement ne fait qu’un pas d’historique', Math.abs(T.points[1][1] - 6_197_835) < 50 && long(T.parcours!.ligne) === long(l3)); T.refaire();
  await T.inserer(1, 443_000, 6_196_000); verifier('insérer', T.points.length === 5 && Math.abs(T.points[2][1] - 6_196_000) < 60); await T.retirer(2); verifier('retirer', T.points.length === 4); await T.retirer(0); await T.retirer(T.points.length - 1); verifier('retirer les bouts', T.points.length === 2 && T.etat === 'pret');
  const ab = T.parcours!.ligne, lab = long(ab); T.inverser(); verifier('inverser', T.parcours!.ligne[0] === ab[ab.length - 3] && Math.abs(long(T.parcours!.ligne) - lab) < 0.01); T.inverser(); T.allerRetour(); const ar = T.parcours!; verifier('aller-retour', Math.abs(long(ar.ligne) - 2 * lab) < 0.01 && ar.ligne[0] === ar.ligne[ar.ligne.length - 3] && T.points.length === 3); T.annuler();
  await T.boucler(); const bo = T.parcours!.ligne; verifier('boucler revient au départ', Math.hypot(bo[0] - bo[bo.length - 3], bo[1] - bo[bo.length - 2]) < 1 && T.points.length === 3); T.annuler();
  T.aimant = false; await T.poser(443_000, 6_192_500); const li = T.parcours!; verifier('sans aimant : tout droit, marqué hors chemin, altitude inconnue', li.libre!.at(-2) === 1 && Number.isNaN(li.ligne.at(-1)!) && T.etat === 'pret'); T.aimant = true;
  const ec = (l: Float64Array) => { const c = cumuler(l); let e = 0; for (let i = 1; i < c.length; i++) e = Math.max(e, c[i] - c[i - 1]); return e; }; verifier('40 m au plus entre deux points', ec(li.ligne) <= 40); T.effacer(); verifier('effacer s’annule', T.points.length === 0 && T.parcours === null && (T.annuler(), (T.points.length as number) === 3));

  T.commencer(P[1]); const rp = T.parcours!, or = P[1].ligne; verifier('reprendre un fichier : tel quel, avec des points de reprise', rp.ligne.length === or.length && rp.ligne.every((v, i) => v === or[i]) && rp.id === P[1].id && T.points.length > 3 && T.points.length <= 40 && T.etat === 'pret', `${T.points.length} points`); const k0 = s.demandes; await T.retirer(T.points.length - 1); verifier('sans une tuile demandée', s.demandes === k0); const fini = T.finir(); verifier('finir', !!fini && !T.actif && T.parcours === null && !T.peutAnnuler);

  console.log('\nPannes'); const neuf = (api: string) => creerTraceur({ ...ext, api }); Object.assign(s, { refus: 6, demandes: 0 }); const A = neuf('http://a.test'); A.commencer(); await A.poser(...pont); await A.poser(...lac); verifier('429 et 503 repris', A.etat === 'pret' && (s.refus as number) === 0, `${s.demandes} demandes`);
  const B = neuf('http://b.test'); B.commencer(); s.delai = 40; s.annulees = 0; void B.poser(...pont); const g = B.poser(...oul); await new Promise((r) => setTimeout(r, 100)); B.annuler(); await g; await new Promise((r) => setTimeout(r, 30)); const reste = s.demandes; await new Promise((r) => setTimeout(r, 150)); verifier('annuler en plein calcul : plus rien n’est demandé', s.annulees > 0 && s.demandes <= reste + 4 && B.points.length === 1 && B.etat === 'pret', `${s.annulees} demandes coupées`);
  B.refaire(); verifier('refaire reprend le calcul', B.etat === 'cherche'); await new Promise<void>((r) => { B.surChange = () => { if (B.etat !== 'cherche') r(); }; }); verifier('… et le finit', B.etat === 'pret' && long(B.parcours!.ligne) > 6500); s.delai = 0;
  const ct = new AbortController(), an = chemin(pont, oul, ct.signal).then(() => 'fini', (e) => (e as Error).name); ct.abort(); verifier('chemin() annulé', (await an) === 'AbortError');
  s.panne = true; Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true }); const C = neuf('http://c.test'); C.commencer(); await C.poser(...pont); await C.poser(...lac); verifier('hors ligne : dit, et tracé tout droit', C.etat === 'hors-ligne' && C.parcours!.libre![0] === 1); verifier('chemin() hors ligne : null', (await chemin(pont, lac)) === null);
  s.panne = false; Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true }); await C.poser(443_100, 6_197_200); await new Promise<void>((r) => { const v = setInterval(() => { if (C.etat !== 'cherche') { clearInterval(v); r(); } }, 5); }); verifier('le geste suivant rattrape ce qui manquait', C.etat === 'pret' && long(C.parcours!.ligne) > 2900);
  const vide = new Tuiles('http://d.test', ''); verifier('hors de France : tuile vide', (await vide.demander('1/1')).length === 0);
  s.inconnues.clear(); s.relais = 0; const loin = (await chemin(pont, [450_000, 6_192_000]))!; verifier('plus de 6 km : le relais, un appel', s.relais === 1 && loin.libre![0] === 1 && s.inconnues.size === 0 && loin.ligne[0] === pont[0]); const D = neuf('http://e.test'); D.commencer(); await D.poser(441_000, 6_190_000); await D.poser(441_300, 6_190_100); verifier('aucun chemin : dit', D.etat === 'sans-chemin' && D.parcours!.libre![0] === 1);
  globalThis.fetch = vrai;
}
