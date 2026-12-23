// Fabrique ski/stations/ : la liste des stations et, pour chacune, ses pistes, ses remontées et ses forêts.
// Se lance à la main, rarement (une fois par saison) ; la page ne lit ensuite que ces fichiers.
//
//   1. Télécharger dans un dossier ski_areas.geojson, lifts.geojson et runs.geojson depuis
//      https://tiles.openskimap.org/geojson/ (OpenSkiMap, données OpenStreetMap, licence ODbL ; ~1 Go)
//   2. node ski/outils/stations.mjs <dossier> [--seulement=courchevel,avoriaz]
//
// Altitudes : RGE ALTI, demandées une fois au service d'altimétrie de l'IGN (~5 000 points par requête), gardées
// dans <dossier>/altitudes.json. Forêts : le masque forêt de l'IGN, une image par station (10 m par pixel).

import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { deflateSync, inflateSync } from 'node:zlib';

const dossier = process.argv[2];
if (!dossier) throw new Error('usage : node ski/outils/stations.mjs <dossier OpenSkiData>');
const seulement = process.argv.find((a) => a.startsWith('--seulement='))?.slice(12).split(',');
const SORTIE = new URL('../stations/', import.meta.url).pathname;
mkdirSync(SORTIE, { recursive: true });

// ---------------------------------------------------------------- lecture
async function lire(nom) {
  const out = [];
  for await (let l of createInterface({ input: createReadStream(`${dossier}/${nom}.geojson`) })) {
    if (!l.includes('"iso3166_1Alpha2":"FR"')) continue;
    if (l.endsWith(',')) l = l.slice(0, -1);
    out.push(JSON.parse(l));
  }
  return out;
}
const [aires, remontees, pistes] = await Promise.all([lire('ski_areas'), lire('lifts'), lire('runs')]);
const enFrance = (f) => f.properties.places?.some((p) => p.iso3166_1Alpha2 === 'FR');

// ---------------------------------------------------------------- codes (les mêmes que ski/types.ts)
const DIFF = { novice: 0, easy: 1, intermediate: 2, advanced: 3, expert: 3, extreme: 3, freeride: 4 };
const USAGE = ['downhill', 'nordic', 'skitour', 'hike', 'sled', 'connection', 'snow_park', 'playground'];
const usage = (u) => { for (const k of ['downhill', 'nordic', 'skitour', 'snow_park', 'sled', 'hike', 'playground', 'connection']) if (u.includes(k)) return USAGE.indexOf(k); return -1; };
const LIFT = { gondola: 0, cable_car: 1, chair_lift: 2, mixed_lift: 3, funicular: 4, railway: 4, platter: 5, 'drag_lift': 5, 't-bar': 5, 'j-bar': 5, rope_tow: 6, magic_carpet: 7 };

// ---------------------------------------------------------------- géométrie
const MX = (lat) => 111320 * Math.cos((lat * Math.PI) / 180), MY = 111132;
const dist = (a, b) => Math.hypot((a[0] - b[0]) * MX(a[1]), (a[1] - b[1]) * MY);
/** Douglas-Peucker, tolérance en mètres. */
function alleger(L, tol) {
  if (L.length < 3) return L;
  const k = MX(L[0][1]), garde = new Uint8Array(L.length); garde[0] = garde[L.length - 1] = 1;
  const pile = [[0, L.length - 1]];
  while (pile.length) {
    const [a, b] = pile.pop(), ax = L[a][0] * k, ay = L[a][1] * MY, dx = L[b][0] * k - ax, dy = L[b][1] * MY - ay, n2 = dx * dx + dy * dy;
    let pire = tol, i0 = -1;
    for (let i = a + 1; i < b; i++) {
      const px = L[i][0] * k - ax, py = L[i][1] * MY - ay, t = n2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / n2)) : 0;
      const d = Math.hypot(px - t * dx, py - t * dy); if (d > pire) { pire = d; i0 = i; }
    }
    if (i0 > 0) { garde[i0] = 1; pile.push([a, i0], [i0, b]); }
  }
  return L.filter((_, i) => garde[i]);
}
/** Des sommets au plus tous les `pas` mètres : de quoi lire un profil. */
function densifier(L, pas) {
  const out = [L[0]];
  for (let i = 1; i < L.length; i++) {
    const n = Math.ceil(dist(L[i - 1], L[i]) / pas);
    for (let j = 1; j <= n; j++) out.push([L[i - 1][0] + ((L[i][0] - L[i - 1][0]) * j) / n, L[i - 1][1] + ((L[i][1] - L[i - 1][1]) * j) / n]);
  }
  return out;
}
const e6 = (v) => Math.round(v * 1e6);
const cle = (p) => e6(p[0]) + ',' + e6(p[1]);
const lignes = (g) => (g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : []);

for (const f of pistes) f.L = lignes(f.geometry).filter((l) => l.length > 1).map((l) => densifier(alleger(l, f.geometry.type.includes('Polygon') ? 2.5 : 1.2), f.geometry.type.includes('Polygon') ? 1e9 : 40));
for (const f of remontees) f.L = lignes(f.geometry).filter((l) => l.length > 1).map((l) => densifier(alleger(l, 1), 50));

// ---------------------------------------------------------------- les stations retenues
const parAire = new Map(aires.map((a) => [a.properties.id, { a, pistes: [], remontees: [] }]));
for (const f of pistes) if (enFrance(f) && usage(f.properties.uses) >= 0) for (const s of f.properties.skiAreas ?? []) parAire.get(s.properties.id)?.pistes.push(f);
for (const f of remontees) if (f.properties.status === 'operating' && enFrance(f) && f.properties.liftType in LIFT) for (const s of f.properties.skiAreas ?? []) parAire.get(s.properties.id)?.remontees.push(f);

const km = (f) => f.L.reduce((s, l) => s + l.slice(1).reduce((t, p, i) => t + dist(l[i], p), 0), 0) / 1000;
const kmDe = (S, u) => S.pistes.filter((f) => f.geometry.type === 'LineString' && usage(f.properties.uses) === u).reduce((s, f) => s + km(f), 0);
/** Noms que l'on cherche et que les données ne portent pas. */
const ALIAS = {
  'Les Trois Vallées': ['3 Vallées', 'Courchevel', 'Méribel', 'Val Thorens', 'Les Menuires', 'La Tania', 'Brides-les-Bains', 'Saint-Martin-de-Belleville', 'Orelle'],
  'Les Portes du Soleil': ['Avoriaz', 'Morzine', 'Les Gets', 'Châtel', 'Abondance'],
  Paradiski: ['La Plagne', 'Les Arcs', 'Peisey-Vallandry'],
  'La Plagne': ['Montchavin', 'Les Coches', 'Champagny-en-Vanoise', 'Belle Plagne', 'Plagne Bellecôte'],
  'Les Arcs': ['Peisey-Vallandry', 'Arc 1800', 'Arc 1950', 'Arc 2000', 'Arc 1600', 'Bourg-Saint-Maurice', 'Villaroger'],
  "Tignes - Val d'Isère": ['Tignes', "Val d'Isère", 'Espace Killy', 'Val Claret', 'La Daille'],
  'Le Grand Massif': ['Flaine', 'Samoëns', 'Morillon', 'Les Carroz', 'Sixt'],
  "Alpe d'Huez Grand Domaine": ["L'Alpe d'Huez", 'Oz-en-Oisans', 'Vaujany', 'Auris-en-Oisans', 'Villard-Reculas'],
  'Les Deux Alpes': ['2 Alpes', 'Venosc'], 'Serre-Chevalier': ['Serre Chevalier', 'Briançon', 'Chantemerle', 'Villeneuve', 'Le Monêtier-les-Bains'],
  'Espace Diamant': ['Les Saisies', 'Crest-Voland', 'Notre-Dame-de-Bellecombe', 'Praz-sur-Arly', 'Flumet'],
  'Evasion Mont Blanc': ['Megève', 'Combloux', 'Saint-Gervais', 'Saint-Nicolas-de-Véroce', 'La Giettaz'],
  'Les Sybelles': ['La Toussuire', 'Le Corbier', "Saint-Sorlin-d'Arves", "Saint-Jean-d'Arves", 'Les Bottières', 'Saint-Colomban-des-Villards'],
  'Grand Tourmalet': ['La Mongie', 'Barèges', 'Pic du Midi'], 'Espace Lumière': ['Pra-Loup', "Val d'Allos", 'La Foux'],
  'Forêt Blanche : Vars/Risoul': ['Vars', 'Risoul'], 'Galibier-Thabor': ['Valloire', 'Valmeinier'],
  'Brévent/Flégère (Chamonix)': ['Chamonix', 'Brévent', 'La Flégère'], 'Le Grand Domaine': ['Valmorel', 'Saint-François-Longchamp', 'Doucy'],
  'Super Besse': ['Super Besse', 'Le Mont-Dore', 'Sancy'], 'Val Cenis': ['Lanslebourg', 'Termignon'], Peyragudes: ['Peyresourde', 'Les Agudes'], 'Les 7 Laux': ['Prapoutel', 'Le Pleynet', 'Pipay'],
};
/** Écritures à corriger pour l'affichage. */
const NOMS = {
  'Evasion Mont Blanc': 'Évasion Mont-Blanc', 'Forêt Blanche : Vars/Risoul': 'La Forêt Blanche', 'Brévent/Flégère (Chamonix)': 'Chamonix, Brévent-Flégère', 'Font-Romeu Pyrénées 2000, Font-Romeu': 'Font-Romeu',
  'Les Angles, Els Angles': 'Les Angles', 'Domaine skiable Valberg': 'Valberg', 'Les Trois Vallées': 'Les 3 Vallées', 'Les Ménuires': 'Les Menuires', 'Pra-Loup 1600': 'Pra-Loup', 'Super Besse': 'Super-Besse, Mont-Dore',
  "Metabief - Mont d'or": "Métabief - Mont d'Or", 'La Pierre Saint-Martin, San Martingo Harria': 'La Pierre Saint-Martin', 'Chaillol, Chalhòl': 'Chaillol', 'Station de Chambourguet-Sancy-La Stèle(Ski alpin et de Fond)': 'Chambourguet-Sancy',
  'Le Sauze 1400 / Le Super-Sauze 1700': 'Le Sauze', 'Station de ski du Schnepfenried': 'Le Schnepfenried', 'Station de ski Bleymard Mont Lozère': 'Mont Lozère', 'Domaine Autrans - Méaudre': 'Autrans-Méaudre',
  "Alpe d'Huez Grand Domaine": "Alpe d'Huez", 'Domaine Skiable Saint-Léger-Les-Mélèzes': 'Saint-Léger-les-Mélèzes', 'Station du Col de Rousset': 'Col de Rousset', 'Station de Ski de Brameloup': 'Brameloup',
};
/** Un domaine à cheval sur deux départements : celui de la plupart de ses remontées, sinon celui de la source. */
const DEPARTEMENTS = { "Ballon d'Alsace": '90' };
function departement(s) {
  const c = {}, code = (p) => (p.iso3166_1Alpha2 === 'FR' ? p.iso3166_2?.slice(3) : undefined);
  for (const r of s.remontees) for (const d of new Set((r.properties.places ?? []).map(code).filter(Boolean))) c[d] = (c[d] ?? 0) + 1;
  return DEPARTEMENTS[s.nom] ?? Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] ?? s.a.properties.places?.map(code).find(Boolean) ?? '';
}
/** Une piste sous un toit n'a pas de montagne. */
const EXCLUES = /Snowhall/;
const slug = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’]/g, '-').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

let S = [...parAire.values()].filter(({ a, pistes: P }) => a.properties.name && a.properties.status === 'operating' && P.length);
for (const s of S) { s.brut = s.a.properties.name; s.nom = NOMS[s.brut] ?? s.brut; s.alpin = kmDe(s, 0); s.fond = kmDe(s, 1); }
// Moins d'un kilomètre : un téléski de village, pas une carte.
S = S.filter((s) => (s.alpin >= 1 || s.fond >= 3) && !EXCLUES.test(s.brut));
// Un domaine surtout étranger n'a que des miettes ici : Douar s'arrête à la frontière.
const kmMonde = (s) => ['downhill', 'nordic'].reduce((t, k) => t + Object.values(s.a.properties.statistics?.runs?.byActivity?.[k]?.byDifficulty ?? {}).reduce((u, d) => u + d.lengthInKm, 0), 0);
S = S.filter((s) => (s.alpin + s.fond) / Math.max(1, kmMonde(s)) > 0.5);
// Deux fiches pour le même domaine (« Chamrousse », « Domaine Skiable Chamrousse ») : la plus fournie reste.
S.sort((a, b) => b.alpin + b.fond - (a.alpin + a.fond));
const pris = new Map();
S = S.filter((s) => { const k = slug(s.nom).replace(/^(domaine-)?(skiable-)?(station-)?(de-|du-|d-)?/, ''); if (pris.has(k)) return false; pris.set(k, s); s.slug = slug(s.nom); return true; });
// Un domaine relié contient ses stations : au moins 80 % de leurs pistes, et nettement plus grand.
const ens = new Map(S.map((s) => [s, new Set(s.pistes.map((f) => f.properties.id))]));
for (const s of S) s.dans = S.filter((g) => g !== s && ens.get(g).size > 1.3 * ens.get(s).size && s.pistes.filter((f) => ens.get(g).has(f.properties.id)).length > 0.8 * s.pistes.length).map((g) => g.slug);
if (seulement) S = S.filter((s) => seulement.includes(s.slug));
console.log(`${S.length} stations, dont ${S.filter((s) => s.alpin >= 1).length} de ski alpin`);

// ---------------------------------------------------------------- altitudes (RGE ALTI)
const fAlt = `${dossier}/altitudes.json`, alt = new Map(existsSync(fAlt) ? JSON.parse(readFileSync(fAlt, 'utf8')) : []);
const utiles = new Set(S.flatMap((s) => [...s.pistes.filter((f) => f.geometry.type === 'LineString'), ...s.remontees]));
const manque = [...new Set([...utiles].flatMap((f) => f.L.flat().map(cle)))].filter((k) => !alt.has(k));
console.log(`altitudes : ${alt.size} connues, ${manque.length} à demander`);
const lots = []; for (let i = 0; i < manque.length; i += 4000) lots.push(manque.slice(i, i + 4000));
await Promise.all([0, 1, 2].map(async () => {
  for (let lot; (lot = lots.shift());) for (let essai = 0; ; essai++) try {
    const c = lot.map((k) => k.split(',').map((v) => (v / 1e6).toFixed(6)));
    const r = await fetch('https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(60000),
      body: JSON.stringify({ lon: c.map((p) => p[0]).join('|'), lat: c.map((p) => p[1]).join('|'), resource: 'ign_rge_alti_wld', delimiter: '|', indent: 'false', measures: 'false', zonly: 'true' }) });
    if (!r.ok) throw new Error(r.status);
    const { elevations } = await r.json();
    if (elevations.length !== lot.length) throw new Error('réponse incomplète');
    lot.forEach((k, i) => alt.set(k, elevations[i] > -1000 ? Math.round(elevations[i] * 10) / 10 : null));
    break;
  } catch (e) { if (essai > 6) throw e; await new Promise((ok) => setTimeout(ok, 1500 * 2 ** essai)); }
}));
if (manque.length) writeFileSync(fAlt, JSON.stringify([...alt]));

// ---------------------------------------------------------------- forêts : PNG de l'IGN lu, réécrit en 1 bit
function lirePng(b) {
  let o = 8, w, h, type, prof; const id = []; let pal, trns;
  while (o < b.length) { const n = b.readUInt32BE(o), t = b.toString('latin1', o + 4, o + 8), d = b.subarray(o + 8, o + 8 + n); o += 12 + n; if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); prof = d[8]; type = d[9]; } else if (t === 'IDAT') id.push(d); else if (t === 'PLTE') pal = d; else if (t === 'tRNS') trns = d; }
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type], bpp = Math.max(1, (ch * prof) / 8), pas = Math.ceil((w * ch * prof) / 8), z = inflateSync(Buffer.concat(id)), out = Buffer.alloc(pas * h);
  for (let y = 0; y < h; y++) { const f = z[y * (pas + 1)]; for (let x = 0; x < pas; x++) { const v = z[y * (pas + 1) + 1 + x], a = x >= bpp ? out[y * pas + x - bpp] : 0, u = y ? out[(y - 1) * pas + x] : 0, c = x >= bpp && y ? out[(y - 1) * pas + x - bpp] : 0; let p = 0; if (f === 1) p = a; else if (f === 2) p = u; else if (f === 3) p = (a + u) >> 1; else if (f === 4) { const q = a + u - c, da = Math.abs(q - a), du = Math.abs(q - u), dc = Math.abs(q - c); p = da <= du && da <= dc ? a : du <= dc ? u : c; } out[y * pas + x] = v + p; } }
  /** Vrai si le pixel est peint (opaque et pas blanc). */
  const peint = (x, y) => { if (type === 3) { const bit = (out[y * pas + ((x * prof) >> 3)] >> (8 - prof - ((x * prof) & 7))) & ((1 << prof) - 1); if (trns && bit < trns.length && trns[bit] < 128) return false; return pal[bit * 3] + pal[bit * 3 + 1] + pal[bit * 3 + 2] < 740; } const i = y * pas + x * ch; if (type === 6 && out[i + 3] < 128) return false; if (type === 4 && out[i + 1] < 128) return false; return ch < 3 ? out[i] < 247 : out[i] + out[i + 1] + out[i + 2] < 740; };
  return { w, h, peint };
}
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const bloc = (t, d) => { const b = Buffer.concat([Buffer.from(t, 'latin1'), d]); let c = 0xffffffff; for (const v of b) c = CRC[(c ^ v) & 255] ^ (c >>> 8); const o = Buffer.alloc(b.length + 8); o.writeUInt32BE(d.length, 0); b.copy(o, 4); o.writeUInt32BE((c ^ 0xffffffff) >>> 0, b.length + 4); return o; };
function ecrirePng1({ w, h, peint }) {
  const pas = Math.ceil(w / 8), z = Buffer.alloc((pas + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (peint(x, y)) z[y * (pas + 1) + 1 + (x >> 3)] |= 128 >> (x & 7);
  const e = Buffer.alloc(13); e.writeUInt32BE(w, 0); e.writeUInt32BE(h, 4); e[8] = 1; e[9] = 0;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), bloc('IHDR', e), bloc('IDAT', deflateSync(z, { level: 9 })), bloc('IEND', Buffer.alloc(0))]);
}
// Lambert 93 (IGN, GRS80)
const N = 0.725607765053267, C = 11754255.426096, XS = 700000, YS = 12655612.049876, EX = 0.0818191910428158, R = Math.PI / 180;
function l93([lon, lat]) { const p = lat * R, L = Math.log(Math.tan(Math.PI / 4 + p / 2) * ((1 - EX * Math.sin(p)) / (1 + EX * Math.sin(p))) ** (EX / 2)), r = C * Math.exp(-N * L), g = N * (lon - 3) * R; return [XS + r * Math.sin(g), YS - r * Math.cos(g)]; }

const PAS_FORET = 10, MARGE = 1200;
async function foret(s, b) {
  const x0 = Math.floor((b[0] - MARGE) / 100) * 100, y0 = Math.floor((b[1] - MARGE) / 100) * 100, w = Math.ceil((b[2] + MARGE - x0) / PAS_FORET), h = Math.ceil((b[3] + MARGE - y0) / PAS_FORET), f = `${SORTIE}${s.slug}.png`;
  if (!existsSync(f) || process.argv.includes('--forets')) for (let essai = 0; ; essai++) try {
    const r = await fetch(`https://data.geopf.fr/wms-r/wms?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=IGNF_MASQUE-FORET.2021-2023&STYLES=&FORMAT=image/png&TRANSPARENT=true&CRS=EPSG:2154&BBOX=${x0},${y0},${x0 + w * PAS_FORET},${y0 + h * PAS_FORET}&WIDTH=${w}&HEIGHT=${h}`, { signal: AbortSignal.timeout(90000) });
    if (!r.ok || !r.headers.get('content-type')?.includes('png')) throw new Error(`forêt ${s.slug} ${w}×${h} : ${r.status} ${(await r.text()).slice(0, 200)}`);
    writeFileSync(f, ecrirePng1(lirePng(Buffer.from(await r.arrayBuffer())))); break;
  } catch (e) { if (essai > 4) throw e; await new Promise((ok) => setTimeout(ok, 2000 * 2 ** essai)); }
  return { x0, y0, l: w, h, pas: PAS_FORET };
}

// ---------------------------------------------------------------- écriture
/** Une ligne en entiers, chaque sommet en différence avec le précédent : lon et lat ×1e6, altitude ×10. */
function coder(L, avecZ = true) { const o = []; let a = [0, 0, 0], z = 0; for (const p of L) { z = alt.get(cle(p)) ?? z; const q = [e6(p[0]), e6(p[1]), Math.round(z * 10)]; o.push(q[0] - a[0], q[1] - a[1]); if (avecZ) o.push(q[2] - a[2]); a = q; } return o; }
const propre = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== false && v !== ''));
const index = [];
async function ecrire(s) {
  const P = [], A = [], M = [];
  for (const f of s.pistes) {
    const p = f.properties, base = { id: p.id.slice(0, 12), n: p.name, r: p.ref, d: p.difficulty in DIFF ? DIFF[p.difficulty] : -1, u: usage(p.uses) };
    if (f.geometry.type === 'LineString') P.push(propre({ ...base, s: p.oneway === true || (base.u === 0 && p.oneway !== false) ? 1 : 0, g: p.grooming, e: p.lit === true ? 1 : 0, c: p.snowmaking === true ? 1 : 0, p: coder(f.L[0]) }));
    else A.push(propre({ ...base, p: f.L.map((l) => coder(l, false)) }));
  }
  for (const f of s.remontees) { const p = f.properties; for (const l of f.L) M.push(propre({ id: p.id.slice(0, 12), n: p.name, t: LIFT[p.liftType], c: p.capacity, o: p.occupancy, m: p.duration, p: coder(l) })); }
  const pts = [...s.pistes, ...s.remontees].flatMap((f) => f.L.flat()), lon = pts.map((p) => p[0]), lat = pts.map((p) => p[1]);
  const mm = (v, f) => v.reduce((a, b) => f(a, b)), emprise = [mm(lon, Math.min), mm(lat, Math.min), mm(lon, Math.max), mm(lat, Math.max)].map((v) => +v.toFixed(5));
  const X = pts.map(l93), b = [mm(X.map((p) => p[0]), Math.min), mm(X.map((p) => p[1]), Math.min), mm(X.map((p) => p[0]), Math.max), mm(X.map((p) => p[1]), Math.max)];
  const z = pts.map((p) => alt.get(cle(p))).filter((v) => v > 0);
  const bois = await foret(s, b), dep = departement(s);
  const n = (d) => s.pistes.filter((f) => f.geometry.type === 'LineString' && usage(f.properties.uses) === 0 && DIFF[f.properties.difficulty] === d && f.properties.name).reduce((e, f) => e.add(f.properties.name), new Set()).size;
  const communes = new Set([...s.pistes, ...s.remontees].flatMap((f) => f.properties.places?.map((p) => p.localized?.en?.locality) ?? []).filter(Boolean));
  const fiche = { slug: s.slug, nom: s.nom, dep, alt: [Math.round(mm(z, Math.min)), Math.round(mm(z, Math.max))], km: Math.round(s.alpin), fond: Math.round(s.fond), couleurs: [0, 1, 2, 3].map(n), rm: new Set(s.remontees).size, centre: [+((emprise[0] + emprise[2]) / 2).toFixed(4), +((emprise[1] + emprise[3]) / 2).toFixed(4)], dans: s.dans };
  index.push({ ...fiche, aussi: [...new Set([...(ALIAS[s.brut] ?? []), ...communes])].filter((c) => c !== s.nom).slice(0, 24) });
  writeFileSync(`${SORTIE}${s.slug}.json`, JSON.stringify({ ...fiche, emprise, site: s.a.properties.websites?.[0], foret: bois, pistes: P, aires: A, remontees: M }));
}
const file = [...S];
await Promise.all([0, 1, 2].map(async () => { for (let s; (s = file.shift());) await ecrire(s); }));
if (!seulement) { index.sort((a, b) => b.km - a.km || b.fond - a.fond); writeFileSync(`${SORTIE}index.json`, JSON.stringify(index)); }
console.log('écrit', index.length);
