// Contrôles des données figées, sans réseau : node randonnee/outils/essais-donnees.mjs
// Le module de la page lit les fichiers du disque, comme la page les lirait. Sort en erreur si un contrôle échoue.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { charger } from './charger-ts.mjs';
import { toL93 } from './geo.mjs';

const RACINE = new URL('../donnees/fichiers/', import.meta.url).pathname;
const { creerDonnees } = await charger('../donnees/index.ts'), { memeLieu } = await charger('../donnees/doublons.ts'), { plat, GENRES } = await charger('../donnees/codes.ts');
let lus = new Map(); const lire = async (f) => { const t = readFileSync(RACINE + f, 'utf8'); lus.set(f, gzipSync(t).length); return JSON.parse(t); };
const D = creerDonnees(lire); let ok = 0, ko = 0; const sauf = process.argv.includes('--tout');
const dire = (bon, quoi) => { if (bon) ok++; else ko++; if (!bon || sauf) console.log(bon ? '  ok ' : '  KO ', quoi); };
const titre = (t) => console.log(`\n${t}`), km = (m) => `${(m / 1000).toFixed(0)} km`;

titre('1. Lieux connus (nom cherché, genre, altitude et position publiées par ailleurs)');
// Positions et altitudes prises sur Wikidata, une troisième source ; sans position, on compare refuges.info et OpenStreetMap entre eux.
const TOIT = ['refuge', 'cabane', 'abri', 'bivouac', 'gite'], CONNUS = [
  ['Refuge du Goûter', 'refuge', 3817, 6.83018, 45.85312], ['Refuge du Couvercle', 'refuge', 2687, 6.96556, 45.91], ['Refuge des Merveilles', 'refuge', 2130, 7.45222, 44.0578], ['Refuge des Écrins', 'refuge', 3172, 6.38306, 44.94722],
  ['Refuge du Carro', 'refuge', 2760, 7.12307, 45.41985], ['Refuge Vallot', TOIT, 4351, 6.85213, 45.8394], ['Refuge du Lac Blanc', 'refuge', 2352, 6.89191, 45.98169], ['Refuge Wallon', 'refuge', 1865, -0.19477, 42.82002], ['Oulettes de Gaube', 'refuge', 2151, -0.14132, 42.79269],
  ["Refuge d'Usciolu", 'refuge', 1750], // Wikidata le met 1,9 km trop au nord ; refuges.info et OpenStreetMap sont d'accord entre eux
  ['Ciottulu di i Mori', 'refuge', 1999, 8.86813, 42.33496], ['Petra Piana', 'refuge', 1842, 9.05242, 42.1981], ['Refuge de Manganu', 'refuge', 1605, 8.98046, 42.21982],
  ['Vignemale', 'sommet', 3298, -0.1475, 42.77389], ['Mont Blanc', 'sommet', 4806, 6.865, 45.83278], ['Barre des Écrins', 'sommet', 4102, 6.35955, 44.92216], ['Puy de Sancy', 'sommet', 1885, 2.81417, 45.52833], ['Monte Cinto', 'sommet', 2706, 8.94583, 42.37972],
  ['Grand Ballon', 'sommet', 1424, 7.09806, 47.90083], ['Crêt de la Neige', 'sommet', 1720, 5.94361, 46.2725], ['Mont Ventoux', 'sommet', 1910, 5.28333, 44.16667], ['Canigou', 'sommet', 2784, 2.45656, 42.5189], ['Col de la Vanoise', 'col', 2517, 6.79193, 45.3904], ['Col du Bonhomme', 'col', 2329, 6.70667, 45.735],
  ['Refuge de Bayssellance', 'refuge', 2651], ['Pré Peyret', TOIT, 1603], ['Jasse du Play', TOIT, 1629], ['Chaumailloux', TOIT, 1650], ['Bergerie de Ballone', TOIT, 1440], ['Refuge Temple Écrins', 'refuge', 2410], ["Hourquette d'Ossoue", 'col', 2734],
];
const brutes = async (nom, G) => { const o = []; for (const s of ['refuges-info', 'osm']) for (const f of readdirSync(`${RACINE}${s}/cases`)) { const c = JSON.parse(readFileSync(`${RACINE}${s}/cases/${f}`, 'utf8')), [a, b] = f.replace('.json', '').split('_').map((v) => +v * 40000); let i = 0; for (let p = 0; p < c.g.length; p += 2) for (let j = 0, y = b; j < c.g[p + 1]; j++, i++) { y += c.y[i]; if (c.n[i] && plat(c.n[i]).includes(plat(nom)) && G.includes(GENRES[c.g[p]])) o.push({ s, n: c.n[i], x: c.x[i] + a, y }); } } return o; };
for (const [nom, genre, z, lon, lat] of CONNUS) {
  const G = [genre].flat(), rep = (await D.chercher(nom)).filter((q) => q.sorte === 'lieu' && G.includes(q.lieu.genre)).map((q) => q.lieu); let l, preuve;
  if (lon === undefined) { l = rep.find((q) => Math.abs(q.z - z) < 40) ?? rep[0]; const b = await brutes(nom, G), r = l && b.filter((q) => (q.s === 'osm') !== (l.source === 'osm')).map((q) => Math.hypot(q.x - l.x, q.y - l.y)).sort((p, q) => p - q)[0]; preuve = r === undefined ? 'une seule source' : `${Math.round(r)} m entre les deux sources`; dire(!!l && Math.abs(l.z - z) < 40 && !(r > 400), `${nom} : ${l ? `« ${l.nom} » ${l.genre} ${l.z} m (publié ${z}), ${preuve}, ${l.places} places, ${l.id}` : 'introuvable'}`); continue; }
  const [x, y] = toL93(lon, lat), d = (q) => Math.hypot(q.x - x, q.y - y); l = rep.sort((a, b) => d(a) - d(b))[0];
  dire(!!l && d(l) < 1000 && (!Number.isFinite(l.z) || Math.abs(l.z - z) < 40), `${nom} : ${l ? `« ${l.nom} » ${l.genre} ${l.z} m (publié ${z}), à ${Math.round(d(l))} m, ${l.places} places, ${l.id}` : 'introuvable'}`);
}

titre('2. Itinéraires : longueur calculée contre longueur annoncée, trous de plus de 200 m');
const GRS = [['GR 10', 850, 1000, 3], ['GR 20', 165, 205, 1], ['TMB', 160, 185, 1], ['GR 5', 1300, 2400, 25], ['GR 54', 165, 220, 4], ['GR 70', 215, 290, 3] /* le Monastier → Saint-Jean-du-Gard ; du Puy et vers Alès : 43 km de liaisons, à part */, ['GR 400', 125, 200, 6], ['GR 34', 1700, 2400, 60], ['HRP', 700, 950, 20], ['GR 58', 100, 260, 6]];
for (const [ref, min, max, trous] of GRS) {
  const i = (await D.chercher(ref)).find((q) => q.sorte === 'itineraire' && q.itineraire.ref.replace('TMB-IP', 'TMB') === ref)?.itineraire; if (!i) { dire(false, `${ref} : absent`); continue; }
  const t = await D.itineraire(i.id), sauts = t.morceaux.slice(1).map((m, k) => { const a = t.morceaux[k]; return Math.hypot(m[0] - a.at(-3), m[1] - a.at(-2)); }).filter((d) => d > 200), l = i.longueur / 1000;
  dire(l >= min && l <= max && t.trous <= trous && sauts.length === t.trous, `${ref} « ${i.nom} » : ${l.toFixed(0)} km (attendu ${min} à ${max}), ${t.morceaux.length} morceaux, ${t.trous} trous${sauts.length ? ` (le plus grand ${km(Math.max(...sauts))})` : ''}, ${i.balisage}, ${i.id}`);
}

titre('3. Toutes les données');
const tous = new Map(), massifs = await D.massifs(), ids = new Set(); let doubles = 0;
for (const s of ['refuges-info', 'osm']) for (const f of readdirSync(`${RACINE}${s}/cases`)) { const [a, b] = f.replace('.json', '').split('_').map((v) => +v * 40000); for (const l of await D.dans([a + 0.5, b + 0.5, a + 39999.5, b + 39999.5])) { if (!tous.has(l.id)) tous.set(l.id, l); } }
const L = [...tous.values()], compte = (f) => { const o = {}; for (const l of L) { const k = f(l); o[k] = (o[k] ?? 0) + 1; } return Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1])); };
console.log(L.length, 'lieux sans doublon', compte((l) => l.genre)); console.log(compte((l) => l.source), compte((l) => l.etat || 'ouvert'));
for (const l of L) { if (ids.has(l.id)) doubles++; ids.add(l.id); }
dire(doubles === 0, 'identifiants uniques'); dire(L.every((l) => l.nom && Number.isFinite(l.x) && Number.isFinite(l.y)), 'tout lieu a un nom et une position');
dire(L.every((l) => Number.isNaN(l.z) || (l.z > 0 && l.z < 4900)), `altitudes plausibles ou inconnues ${L.filter((l) => l.z <= 0 || l.z >= 4900).slice(0, 5).map((l) => `${l.nom} ${l.id} ${l.z}`)}`); dire(L.filter((l) => l.famille === 'refuge' || l.famille === 'abri').length > 5000, 'plus de 5 000 toits');
const GRANDS = { Alpes: [890000, 6250000, 1090000, 6610000], Pyrénées: [310000, 6130000, 700000, 6240000], Corse: [1155000, 6040000, 1245000, 6240000], 'Massif central': [580000, 6260000, 850000, 6560000], Jura: [880000, 6560000, 1000000, 6720000], Vosges: [950000, 6730000, 1080000, 6900000] };
for (const [n, e] of Object.entries(GRANDS)) { const d = L.filter((l) => l.x > e[0] && l.x < e[2] && l.y > e[1] && l.y < e[3]), c = (g) => d.filter((l) => g.includes(l.genre)).length; console.log(`  ${n} (emprise) : ${c(['refuge', 'gite'])} refuges et gîtes, ${c(['cabane', 'bivouac', 'abri', 'grotte'])} abris, ${c(['source', 'fontaine'])} eaux, ${c(['sommet'])} sommets, ${c(['col'])} cols, ${c(['passage'])} passages`); dire(c(['refuge', 'cabane']) > 60, `${n} n'est pas vide`); }
dire(massifs.length > 60 && massifs.every((m) => m.emprise[0] < m.emprise[2]), `${massifs.length} massifs`);

titre('4. Doublons');
const T = L.filter((l) => l.famille === 'refuge' || l.famille === 'abri'); let restes = [];
for (let i = 0; i < T.length; i++) for (let j = i + 1; j < T.length; j++) { const a = T[i], b = T[j]; if (Math.abs(a.x - b.x) > 60 || Math.abs(a.y - b.y) > 60 || a.source === b.source) continue; const d = Math.hypot(a.x - b.x, a.y - b.y); if (d < 60) restes.push([d, a, b]); }
console.log(`  ${restes.length} paires de sources différentes laissées à moins de 60 m`, restes.slice(0, 12).map(([d, a, b]) => `\n    ${a.nom} (${a.genre}) | ${b.nom} (${b.genre}) ${Math.round(d)} m`).join(''));
const l0 = (nom, genre, source) => ({ nom, nomme: !!nom, genre, source }), P = [
  ['Refuge Wallon', 'refuge', 'Refuge Wallon-Marcadau', 'refuge', 60, true], ['Refuge des Oulettes de Gaube', 'refuge', 'Oulettes de Gaube', 'refuge', 110, true], ['Refuge du Goûter', 'refuge', 'Ancien refuge du Goûter', 'refuge', 170, false],
  ['Refuge de la Pra', 'refuge', "Refuge d'hiver de la Pra", 'cabane', 25, false], ['Cabane du Berger', 'cabane', 'Cabane des Chasseurs', 'cabane', 40, false], ['Cabane de Pré Peyret', 'cabane', '', 'cabane', 30, true], ['Refuge de Vens', 'refuge', '', 'abri', 70, false], ['Source du Pas', 'source', '', 'source', 30, true], ['Fontaine du Pas', 'fontaine', 'Fontaine Froide', 'source', 60, false]];
for (const [a, ga, b, gb, d, v] of P) dire(memeLieu(l0(a, ga, 'refuges.info'), l0(b, gb, 'osm'), d) === v, `« ${a} » et « ${b || 'sans nom'} » (${gb}) à ${d} m : ${v ? 'le même' : 'deux lieux'}`);

titre('5. Vie privée : ce qui est publié ne contient ni courriel, ni numéro hors refuges gardés et gîtes');
const garde = new Set(['refuge', 'gite']); let tels = 0, sites = 0, fuites = [];
for (const l of L) { const f = await D.fiche(l), t = `${f.acces}\n${f.remarque}\n${f.ouverture}`; if (f.telephone) tels++; if (f.site) sites++; if (/[\w.]+@[\w-]+\.\w/.test(t) || /\b0[1-9]([ .-]?\d{2}){4}\b/.test(t) || (!garde.has(l.genre) && (f.telephone || f.site))) fuites.push(`${l.id} ${l.nom}`); }
dire(fuites.length === 0, `aucune fuite parmi ${L.length} fiches ${fuites.slice(0, 8).join(' ; ')}`); console.log(`  ${tels} téléphones et ${sites} sites, tous de refuges gardés ou de gîtes`);

titre('6. Le contrat, sur une vue');
const neuf = () => { lus = new Map(); return creerDonnees(lire); }, V = toL93(-0.1472, 42.7739), poids = () => `${[...lus.values()].reduce((a, b) => a + b, 0) / 1000 | 0} ko en ${lus.size} fichiers`;
{ const d = neuf(), t = performance.now(), l = await d.dans([V[0] - 7000, V[1] - 7000, V[0] + 7000, V[1] + 7000]); dire(l.length > 40, `vue de 14 km au Vignemale : ${l.length} lieux, ${(performance.now() - t).toFixed(0)} ms, ${poids()} (gzip)`); console.log('  ', ok && `${l.length} lieux, ${poids()}`);
  await d.reseau([V[0] - 7000, V[1] - 7000, V[0] + 7000, V[1] + 7000]); console.log('   avec le réseau de GR :', poids()); }
{ const p = await D.proches(V, ['refuge', 'abri'], 5); dire(p.length === 5 && p.every((l, i) => !i || Math.hypot(l.x - V[0], l.y - V[1]) >= Math.hypot(p[i - 1].x - V[0], p[i - 1].y - V[1])), `les plus proches du Vignemale : ${p.map((l) => l.nom).join(', ')}`); console.log('  ', p.map((l) => l.nom).join(', ')); }
{ const i = (await D.chercher('GR 20')).find((q) => q.sorte === 'itineraire').itineraire, t = await D.itineraire(i.id), n = await D.auLongDe(t.morceaux[0], 300, ['refuge', 'abri']); dire(n.length >= 12 && n.every((q, k) => !k || q.abscisse >= n[k - 1].abscisse), `toits à moins de 300 m du GR 20 : ${n.length}`); console.log('   GR 20 :', n.map((q) => `${q.lieu.nom} (km ${(q.abscisse / 1000).toFixed(0)})`).join(', ')); }
{ const l = await D.lieu('r315'); dire(l?.nom.includes('Envers'), `lieu('r315') : ${l?.nom}`); dire((await neuf().lieu('r315'))?.id === 'r315', 'un lieu gardé se retrouve sans avoir rien chargé'); dire((await D.lieu('r999999999')) === null, 'inconnu : null'); }
{ const d = neuf(), t = performance.now(), r = await d.chercher('oulettes'); dire(r.some((q) => q.sorte === 'lieu' && /Oulettes/.test(q.lieu.nom)), 'recherche sans accents'); console.log(`   « oulettes » à froid : ${(performance.now() - t).toFixed(0)} ms, ${poids()}`); }
dire((await D.chercher('chartreuse'))[0]?.sorte === 'massif', '« chartreuse » donne le massif'); dire(plat('Écrins œuf') === 'ecrins oeuf', 'accents');
{ const hors = creerDonnees(async () => { throw new Error('hors ligne'); }); dire(await hors.dans([V[0], V[1], V[0] + 1, V[1] + 1]).then(() => false, () => true), 'sans réseau ni copie : une erreur lisible'); }

titre('7. Poids');
const peser = (d) => readdirSync(d, { withFileTypes: true }).reduce((s, f) => { const p = `${d}/${f.name}`; if (f.isDirectory()) { const [a, b] = peser(p); return [s[0] + a, s[1] + b, s[2]]; } const n = statSync(p).size; return [s[0] + n, s[1] + 1]; }, [0, 0]);
const [o, n] = peser(RACINE); dire(o < 25e6, `${(o / 1e6).toFixed(1)} Mo en ${n} fichiers`); console.log(`  ${(o / 1e6).toFixed(1)} Mo en ${n} fichiers`);
console.log(`\n${ok} contrôles bons, ${ko} en échec`); process.exitCode = ko ? 1 : 0;
