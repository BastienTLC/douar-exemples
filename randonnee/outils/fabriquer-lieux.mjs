// Étape 3 (après fabriquer-gr) : refuges, abris, eau, sommets, départs… → donnees/fichiers/{refuges-info,osm}/
//   node randonnee/outils/fabriquer-lieux.mjs <dossier brut> [--retires=fichier.txt]   (relire ce que le nettoyage a retiré)
//   index.json          cases existantes, date, comptes            cases/<x_y>.json   les lieux d'une case de 40 km (codes.ts)
//   fiches/<x_y>.json   textes des fiches, rangés par identifiant  noms/<ab>.json     recherche, par début de mot
//   apercu.json         refuges et grands sommets de toute la France, pour une vue large
//   ids/<n>.json        identifiant → case, par tranches d'identifiants
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { Grille, Zone } from './geo.mjs';
import { charger } from './charger-ts.mjs';
import { massifs, refuges } from './lieux-refuges.mjs';
import { osm } from './lieux-osm.mjs';

const brut = process.argv[2]; if (!brut) throw new Error('usage : node randonnee/outils/fabriquer-lieux.mjs <dossier brut>');
const C = await charger('../donnees/codes.ts'), D = await charger('../donnees/doublons.ts');
const RACINE = new URL('../donnees/fichiers/', import.meta.url).pathname, IDS = 64;
const france = new Zone(JSON.parse(readFileSync(`${brut}/france.json`, 'utf8')).geometry);
const pts = JSON.parse(readFileSync(`${brut}/gr-points.json`, 'utf8')), gr = new Grille(500); for (let i = 0; i < pts.length; i += 2) gr.poser(pts[i], pts[i + 1], 0);
const sentier = (x, y, d) => gr.autour(x, y, d).length > 0;
/** Métropole, ses abords à 5 km, et 2 km autour d'un tour qui passe la frontière (TMB à Courmayeur, HRP en Espagne). */
const garder = (x, y) => france.pres(x, y, 5000) || (france.pres(x, y, 16000) && sentier(x, y, 2000));

// Les massifs : refuges.info en nomme jusqu'en plaine ; ceux-là gardent leur nom mais ne valent pas « montagne ».
const PLAINE = new Set(['5251', '5137', '5252', '5268', '433', '5457', '5170', '5515']);
const M = massifs(brut).map((m) => ({ ...m, zone: new Zone(m.geometrie) }));
const montagnes = M.filter((m) => !PLAINE.has(m.id)), montagne = (x, y) => montagnes.some((m) => m.zone.contient(x, y));

const retires = [], R = refuges(brut, retires), O = osm(brut, { garder, montagne, sentier });
const lr = R.lieux.filter((l) => garder(l.lieu.x, l.lieu.y));
const opt = process.argv.find((a) => a.startsWith('--retires=')); if (opt) writeFileSync(opt.slice(10), retires.join('\n'));

function ecrire(source, L, date) {
  const S = `${RACINE}${source}/`; for (const d of ['cases', 'fiches', 'noms', 'ids']) { rmSync(S + d, { recursive: true, force: true }); mkdirSync(S + d, { recursive: true }); }
  const poids = {}, put = (f, o) => { const t = JSON.stringify(o); writeFileSync(S + f, t); const k = f.split('/')[0]; poids[k] = (poids[k] ?? 0) + t.length; };
  const cases = new Map(); for (const l of L) { const k = C.cleCase(l.lieu.x, l.lieu.y); const c = cases.get(k); if (c) c.push(l); else cases.set(k, [l]); }
  const cles = [...cases.keys()].sort(), noms = new Map(), tousIds = [], ordre = (a, b) => C.GENRES.indexOf(a.lieu.genre) - C.GENRES.indexOf(b.lieu.genre) || Math.round(a.lieu.y) - Math.round(b.lieu.y);
  const colonnes = (l, cx, cy) => {
    const o = { g: [], x: [], y: [], n: [], i: [], z: [], p: [], f: [] }; let g0 = -1, y0 = 0;
    l.forEach(({ lieu: a }, k) => {
      const g = C.GENRES.indexOf(a.genre), y = Math.round(a.y) - cy, f = C.drapeaux(a); if (g !== g0) { o.g.push(g, 0); g0 = g; y0 = 0; } o.g[o.g.length - 1]++;
      o.x.push(Math.round(a.x) - cx); o.y.push(y - y0); y0 = y; o.n.push(a.nom); o.i.push(C.idFichier(a.id)); if (a.z !== null) o.z.push(k, a.z); if (a.places >= 0) o.p.push(k, a.places); if (f) o.f.push(k, f);
    });
    return o;
  };
  cles.forEach((k, ik) => {
    const [cx, cy] = k.split('_').map((v) => +v * C.CASE), l = cases.get(k).sort(ordre);
    put(`cases/${k}.json`, colonnes(l, cx, cy));
    const fiches = {}; for (const { lieu, fiche: f } of l) { const v = [f.acces, f.remarque, f.telephone, f.site, f.majLe, f.ouverture]; while (v.length && !v.at(-1)) v.pop(); if (v.length) fiches[C.idFichier(lieu.id)] = v; } put(`fiches/${k}.json`, fiches);
    l.forEach(({ lieu: a, note = 0 }, rang) => {
      tousIds.push([C.cleId(a.id), ik]); if (!a.nom || /^(toilettes|ravitaillement|bus)$/.test(a.genre)) return;
      // Position au km dans la case : de quoi classer par distance. L'altitude et la notoriété se lisent en une note de 0 à 9.
      const v = Math.min(9, Math.round((a.z ?? 0) / 1000) + (note >= 1 ? 5 : 0));
      for (const r of C.rayons(a.nom)) { let t = noms.get(r); if (!t) noms.set(r, (t = { n: [], k: [], c: [], r: [], ik: 0, rang: 0 })); if (t.ik !== ik) t.rang = 0; t.n.push(a.nom); t.k.push(C.codeNom(C.GENRES.indexOf(a.genre), v, a.x - cx, a.y - cy)); t.c.push(ik - t.ik); t.r.push(rang - t.rang); t.ik = ik; t.rang = rang; }
    });
  });
  for (const [r, t] of noms) put(`noms/${r}.json`, { n: t.n, k: t.k, c: t.c, r: t.r });
  // Identifiants triés, en différences, par tranches égales : de quoi retrouver un lieu gardé en favori.
  tousIds.sort((a, b) => a[0] - b[0]); const parTranche = Math.ceil(tousIds.length / IDS), tranches = [];
  for (let i = 0; i < tousIds.length; i += parTranche) { const t = tousIds.slice(i, i + parTranche); tranches.push(t[0][0]); let p = 0; put(`ids/${tranches.length - 1}.json`, { i: t.map(([v]) => { const d = v - p; p = v; return d; }), c: t.map((v) => v[1]) }); }
  // Vue large : de quoi se repérer sans charger cent cases.
  const large = L.filter(({ lieu: a, note = 0 }) => (a.genre === 'refuge' && !['ferme', 'detruit'].includes(a.etat)) || (a.genre === 'sommet' && note >= 1 && a.z > 700) || (a.genre === 'col' && note >= 1 && a.z > 1500)).sort(ordre);
  put('apercu.json', colonnes(large, 0, 0));
  const comptes = {}; for (const { lieu: a } of L) comptes[a.genre] = (comptes[a.genre] ?? 0) + 1;
  put('index.json', { date, cases: cles, noms: [...noms.keys()].sort(), tranches, comptes, total: L.length });
  const T = Object.values(poids).reduce((a, b) => a + b, 0);
  console.log(`${source} : ${L.length} lieux, ${cles.length} cases, ${(T / 1e6).toFixed(2)} Mo`, Object.fromEntries(Object.entries(poids).map(([k, v]) => [k, Math.round(v / 1000) + ' ko'])), comptes);
}
ecrire('refuges-info', lr, R.date); ecrire('osm', O.lieux, O.date);
writeFileSync(`${RACINE}../extraction.ts`, `// Écrit par outils/fabriquer-lieux.mjs : le jour où les données ont été relevées.\nexport const EXTRACTION = { refuges: '${new Date(statSync(`${brut}/refuges/massifs.json`).mtime).toISOString().slice(0, 10)}', osm: '${O.date}' };\n`);
console.log(`OSM : ${O.lus} objets lus ; hors zone :`, Object.fromEntries(O.dehors)); console.log(`refuges.info : ${R.lieux.length} lus, ${retires.length} phrases retirées`);

// Les massifs : nom, emprise, centre, et le nombre de toits ouverts, les deux sources dédoublonnées.
const plein = (l, source) => ({ ...l.lieu, source, nomme: !!l.lieu.nom, famille: C.FAMILLE[l.lieu.genre], z: l.lieu.z ?? NaN }), TOITS = new Set(['refuge', 'abri']);
const toitsR = lr.map((l) => plein(l, 'refuges.info')).filter((l) => TOITS.has(l.famille)), g = new Grille(500); for (const l of toitsR) g.poser(l.x, l.y, l);
const toits = [...toitsR, ...O.lieux.map((l) => plein(l, 'osm')).filter((l) => TOITS.has(l.famille) && !g.autour(l.x, l.y, D.RAYON_DOUBLON).some(([d, r]) => D.memeLieu(r, l, d)))].filter((l) => l.etat !== 'detruit' && l.etat !== 'ferme');
const liste = [];
for (const m of M) {
  const E = m.zone.emprise; let sx = 0, sy = 0, A = 0, dedans = 0, vus = 0;
  for (const a of m.zone.anneaux) for (let i = 1; i < a.length; i++) { const c = (a[i - 1][0] - E[0]) * (a[i][1] - E[1]) - (a[i][0] - E[0]) * (a[i - 1][1] - E[1]); A += c; sx += (a[i - 1][0] + a[i][0] - 2 * E[0]) * c; sy += (a[i - 1][1] + a[i][1] - 2 * E[1]) * c; }
  for (let i = 0; i < 20; i++) for (let j = 0; j < 20; j++) { const x = E[0] + ((i + 0.5) / 20) * (E[2] - E[0]), y = E[1] + ((j + 0.5) / 20) * (E[3] - E[1]); if (m.zone.contient(x, y)) { vus++; if (france.contient(x, y)) dedans++; } }
  // Un massif étranger qui déborde à peine n'est pas proposé.
  if (dedans / vus < 0.15) continue;
  liste.push({ id: m.id, nom: m.nom.replace(/^\p{Ll}/u, (s) => s.toUpperCase()), centre: [Math.round(E[0] + sx / (3 * A)), Math.round(E[1] + sy / (3 * A))], emprise: E.map(Math.round), abris: toits.filter((l) => m.zone.contient(l.x, l.y)).length });
}
liste.sort((a, b) => a.nom.localeCompare(b.nom, 'fr')); writeFileSync(`${RACINE}refuges-info/massifs.json`, JSON.stringify(liste));
console.log(`${liste.length} massifs, ${toits.length} toits ouverts :`, liste.map((m) => `${m.nom} ${m.abris}`).join(', '));
