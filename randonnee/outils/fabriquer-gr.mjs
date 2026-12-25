// Étape 2 : les itinéraires balisés (OpenStreetMap, ODbL) → donnees/fichiers/osm/gr/
//   node randonnee/outils/fabriquer-gr.mjs <dossier brut>
//   index.json          la liste (nom, réseau, longueur, balisage, emprise, trous)
//   fond/<case>.json    tracés simplifiés à 40 m, par case de 80 km ; un chemin commun à plusieurs GR n'y est qu'une fois
//   traces/<id>.json    chaque tracé à 10 m près, en morceaux ordonnés
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { Zone, alleger, longueur, toL93 } from './geo.mjs';
import { choisir } from './choix-gr.mjs';
import { chainer, couvert } from './chaine.mjs';
import { relations } from './telecharger-gr.mjs';

const brut = process.argv[2]; if (!brut) throw new Error('usage : node randonnee/outils/fabriquer-gr.mjs <dossier brut>');
const SORTIE = new URL('../donnees/fichiers/osm/gr/', import.meta.url).pathname, CASE = 80000, TROU = 200;
const france = new Zone(JSON.parse(readFileSync(`${brut}/france.json`, 'utf8')).geometry);

const chemins = new Map();
for (const f of readdirSync(`${brut}/gr`).filter((f) => /^chemins_/.test(f))) for (const w of JSON.parse(readFileSync(`${brut}/gr/${f}`, 'utf8')).elements) if (w.geometry?.length > 1) chemins.set(w.id, w.geometry.filter(Boolean).map((p) => toL93(p.lon, p.lat)));
console.log(chemins.size, 'chemins');

const { R, ici } = relations(brut), bruts = choisir(R, ici), I = [], bilan = { horsFrance: 0, courts: 0, doubles: [] };
// Au-delà de 15 km de la frontière, on n'est plus dans une carte de France ; en deçà, un tour transfrontalier reste entier.
const garde = new Map(), dedans = (id) => { let v = garde.get(id); if (v === undefined) { const L = chemins.get(id), m = L[L.length >> 1]; v = france.contient(m[0], m[1]) ? 2 : france.pres(m[0], m[1], 15000) ? 1 : 0; garde.set(id, v); } return v; };
for (const b of bruts) {
  const C = b.chemins.filter((c) => chemins.has(c.id)); if (!C.length) continue;
  const enFrance = C.filter((c) => dedans(c.id) === 2), lf = enFrance.reduce((s, c) => s + longueur(chemins.get(c.id)), 0), lt = C.reduce((s, c) => s + longueur(chemins.get(c.id)), 0);
  if (lf < 1000 || (lf / lt < 0.2 && !/^GR/.test(b.ref) && lf < 25000)) { bilan.horsFrance++; continue; }
  const garder = C.filter((c) => dedans(c.id) > 0), morceaux = chainer(garder.map((c) => ({ id: c.id, sens: c.sens, L: chemins.get(c.id) }))).filter((L) => longueur(L) > 1);
  const l = morceaux.reduce((s, L) => s + longueur(L), 0);
  // Une petite boucle locale rangée par erreur en « régional » : pas ici. Un GR court ou une variante restent.
  if (l < (b.variante || /^GR/.test(b.ref) ? 300 : 8000)) { bilan.courts++; continue; }
  I.push({ ...b, id: `${b.reunis ? 'g' : 'o'}${Math.min(...b.ids)}`, morceaux, l, coupe: garder.length < C.length, cles: garder.map((c) => c.id) });
}
// Le même tour saisi deux fois (un sens, puis l'autre) : on garde celui qui a le moins de trous.
const trousDe = (M) => { let n = 0; for (let i = 1; i < M.length; i++) if (Math.hypot(M[i][0][0] - M[i - 1].at(-1)[0], M[i][0][1] - M[i - 1].at(-1)[1]) > TROU) n++; return n; };
for (const i of I) { i.trous = trousDe(i.morceaux); const P = i.morceaux.flat(); let [a, b, c, d] = [Infinity, Infinity, -Infinity, -Infinity]; for (const [x, y] of P) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; } i.emprise = [a, b, c, d].map(Math.round); }
const mots = (i) => new Set(`${i.ref} ${i.nom}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter((m) => m.length > 2 || /\d/.test(m)));
const chevauche = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3], morts = new Set();
for (let a = 0; a < I.length; a++) for (let b = a + 1; b < I.length; b++) {
  const A = I[a], B = I[b]; if (morts.has(A) || morts.has(B) || A.variante || B.variante || !chevauche(A.emprise, B.emprise) || Math.abs(A.l - B.l) > 0.25 * Math.max(A.l, B.l)) continue;
  const ma = mots(A), mb = mots(B), communs = [...ma].filter((m) => mb.has(m)).length, memeRef = A.ref && A.ref === B.ref; if (!memeRef && communs < 2) continue;
  if (couvert(A.morceaux, B.morceaux) < 0.75 || couvert(B.morceaux, A.morceaux) < 0.75) continue;
  // Le numéro de GR d'abord, puis le tracé le plus entier.
  const cout = (i) => (/^GR/.test(i.ref) || !(/^GR/.test(A.ref) || /^GR/.test(B.ref)) ? 0 : 1000) + i.trous + i.morceaux.length / 10, perd = cout(A) > cout(B) ? A : B; morts.add(perd); bilan.doubles.push(`${perd.ref} ${perd.nom} (${perd.id}) = ${(perd === A ? B : A).id}`);
}
const vivants = I.filter((i) => !morts.has(i));
// Les variantes d'un perdant partent avec lui quand elles ne disent que « variante ».
const perdus = new Set([...morts].flatMap((m) => m.ids)), L0 = vivants.filter((i) => !(i.variante && !i.nomme && [...perdus].some((p) => descend(p, i.ids[0]))));
function descend(p, id, n = 0) { return n < 5 && (R.get(p)?.members ?? []).some((m) => m.type === 'relation' && (m.ref === id || descend(m.ref, id, n + 1))); }
const RANG = { national: 0, regional: 1, international: 2, local: 3 };
L0.sort((a, b) => a.variante - b.variante || RANG[a.reseau] - RANG[b.reseau] || b.l - a.l);

rmSync(SORTIE, { recursive: true, force: true }); mkdirSync(`${SORTIE}/fond`, { recursive: true }); mkdirSync(`${SORTIE}/traces`, { recursive: true });
const ecrire = (f, o) => { const t = JSON.stringify(o); writeFileSync(SORTIE + f, t); return t.length; };
/** Entiers en différences ; le premier point est entier. */
const plier = (L) => { const o = []; let a = 0, b = 0; for (const [x, y] of L) { const X = Math.round(x), Y = Math.round(y); o.push(X - a, Y - b); a = X; b = Y; } return o; };
/** Les carrés de 20 km traversés (x × 1000 + y), en différences. */
const passages = (i) => { const s = new Set(); for (const L of i.morceaux) for (const [x, y] of L) s.add(Math.floor(x / 20000) * 1000 + Math.floor(y / 20000)); let a = 0; return [...s].sort((p, q) => p - q).map((v) => { const d = v - a; a = v; return d; }); };
let poidsTraces = 0, poidsFond = 0; const cases = new Map(), dejaDit = new Set(), grille = [];
L0.forEach((i, n) => {
  poidsTraces += ecrire(`traces/${i.id}.json`, i.morceaux.map((L) => plier(alleger(L, 10))));
  // Le fond : seulement les chemins qu'un itinéraire plus important n'a pas déjà dits, coupés aux cases.
  const neufs = i.cles.filter((k) => !dejaDit.has(k)); for (const k of neufs) dejaDit.add(k);
  for (const L of chainer(neufs.map((k) => ({ id: k, sens: 0, L: chemins.get(k) })))) {
    if (longueur(L) < 60) continue;
    for (let s = 0, k = 1; k <= L.length; k++) {
      const c = (p) => `${Math.floor(p[0] / CASE)}_${Math.floor(p[1] / CASE)}`, ici2 = c(L[s]); if (k < L.length && c(L[k]) === ici2) continue;
      const bout = alleger(L.slice(s, Math.min(k + 1, L.length)), 40); if (bout.length > 1) { const l = cases.get(ici2); const v = [n, ...plier(bout)]; if (l) l.push(v); else cases.set(ici2, [v]); }
      s = k; if (k >= L.length) break;
    }
  }
  for (const L of i.morceaux) { let s = 0; for (let k = 1; k < L.length; k++) { s += Math.hypot(L[k][0] - L[k - 1][0], L[k][1] - L[k - 1][1]); if (s > 100) { grille.push(Math.round(L[k][0]), Math.round(L[k][1])); s = 0; } } }
});
for (const [k, l] of cases) poidsFond += ecrire(`fond/${k}.json`, l);
const poidsIndex = ecrire('index.json', { date: JSON.parse(readFileSync(`${brut}/gr/relations.json`, 'utf8')).osm3s?.timestamp_osm_base?.slice(0, 10) ?? '', cote: CASE, cases: [...cases.keys()], liste: L0.map((i) => [i.id, i.ref, i.nom, RANG[i.reseau], Math.round(i.l), i.balisage, i.emprise, i.trous, (i.variante ? 1 : 0) + (i.coupe || i.partiel ? 2 : 0), passages(i)]) });
writeFileSync(`${brut}/gr-points.json`, JSON.stringify(grille));
const Mo = (n) => (n / 1e6).toFixed(2) + ' Mo';
console.log(`${L0.length} itinéraires (${L0.filter((i) => !i.variante).length} hors variantes), ${Math.round(L0.reduce((s, i) => s + i.l, 0) / 1000)} km ; écartés : ${bilan.horsFrance} hors de France, ${bilan.courts} trop courts, ${bilan.doubles.length} en double`);
console.log(bilan.doubles.slice(0, 40).join('\n')); console.log(`index ${Mo(poidsIndex)}, fond ${Mo(poidsFond)} en ${cases.size} cases, tracés ${Mo(poidsTraces)}`);
