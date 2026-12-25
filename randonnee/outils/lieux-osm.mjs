// OpenStreetMap (ODbL) → des lieux. Ce qui ne sert pas à qui marche reste dehors : arrêts de bus couverts, parkings privés, gouffres…
import { readFileSync, readdirSync } from 'node:fs';
import { Grille, toL93 } from './geo.mjs';
import { nettoyer } from './textes.mjs';

const oui = (v) => (v === undefined ? null : /^(yes|designated|public)$/.test(v) ? true : v === 'no' ? false : null);
const prive = (t) => /^(private|no|customers|permit|residents)$/.test(t.access ?? '');
const mort = (t) => t.ruins === 'yes' || t.disused === 'yes' || t.abandoned === 'yes' || t.demolished === 'yes';
/** Le genre, ou null. `ctx` : { montagne, sentier } à la demande (près d'un massif, d'un GR). */
function genreDe(t, collé, ctx) {
  const nom = t.name ?? '';
  if (t.tourism === 'alpine_hut') return mort(t) ? null : 'refuge';
  if (t.tourism === 'wilderness_hut') return mort(t) ? null : /bivou?ac|bivacco/i.test(nom) ? 'bivouac' : 'cabane';
  if (t.amenity === 'shelter') {
    if (mort(t) || prive(t)) return null; const s = t.shelter_type;
    if (/basic_hut|^hut$|wilderness_hut/.test(s ?? '')) return 'cabane'; if (s === 'rock_shelter') return 'grotte';
    if (/^(weather_shelter|picnic_shelter|lean_to)$/.test(s ?? '')) return ctx.sentier() || ctx.montagne() ? 'abri' : null;
    // Sans précision : un abribus une fois sur deux. On ne garde que ce qui est loin d'un arrêt, et en montagne ou sur un GR.
    return s === undefined && !collé && !t.highway && !t.public_transport && !t.bench_type && (ctx.montagne() || ctx.sentier(300)) ? 'abri' : null;
  }
  if (t.natural === 'cave_entrance') return t.shelter === 'yes' || (t.shelter_type && !prive(t)) ? 'grotte' : null;
  if (t.climbing === 'via_ferrata' || /via_ferrata/.test(t.sport ?? '')) return prive(t) ? null : 'viaferrata';
  if (t.highway === 'via_ferrata') return 'cable';
  if (/^(peak|volcano)$/.test(t.natural ?? '')) return nom ? 'sommet' : null;
  if (t.natural === 'saddle' || t.mountain_pass === 'yes') return nom ? 'col' : null;
  if (t.natural === 'spring') return prive(t) || !(nom || ctx.montagne() || ctx.sentier(2000)) ? null : 'source';
  if (t.amenity === 'drinking_water' || ((t.man_made === 'water_tap' || t.man_made === 'water_well') && t.drinking_water === 'yes')) return !prive(t) && t.drinking_water !== 'no' && !mort(t) && (ctx.montagne() || ctx.sentier()) ? 'fontaine' : null;
  if (t.waterway === 'waterfall') return nom ? 'cascade' : null;
  if (t.natural === 'water') return nom && ctx.montagne() ? 'lac' : null;
  const utile = () => ctx.montagne() || ctx.sentier(2000);
  if (t.tourism === 'viewpoint') return nom && utile() ? 'belvedere' : null;
  if (t.tourism === 'camp_site') return prive(t) || mort(t) || t.tents === 'no' || t.nudism === 'yes' || /naturist/i.test(nom) || t.camp_site === 'summercamp' || !utile() ? null : 'camping';
  if (/^(hostel|guest_house|chalet)$/.test(t.tourism ?? '')) return !prive(t) && (/[ée]tape|p[èe]lerin|randonneur|refuge/i.test(nom) || (t.tourism === 'hostel' && /g[iî]te/i.test(nom)) || t.hiking === 'yes') && !/r[ée]sid|éthic|hotel|hôtel/i.test(nom) ? 'gite' : null;
  if (/^(station|halt)$/.test(t.railway ?? '')) return !utile() || /subway|light_rail|tram|monorail|miniature/.test(`${t.station} ${t.usage}`) || t.subway === 'yes' || t.light_rail === 'yes' || t.usage === 'tourism' || t.tourism || !nom || mort(t) ? null : 'gare';
  if (t.amenity === 'toilets') return !prive(t) && (ctx.sentier(300) || (ctx.montagne() && ctx.sentier(1000))) ? 'toilettes' : null;
  if (/^(convenience|supermarket|general|bakery)$/.test(t.shop ?? '')) return !mort(t) && (ctx.sentier(300) || (ctx.montagne() && t.shop !== 'bakery' && ctx.sentier(1500))) ? 'ravitaillement' : null;
  if (t.amenity === 'parking') return prive(t) || /underground|multi-storey|street_side|lane|rooftop/.test(t.parking ?? '') || !(ctx.montagne() || ctx.sentier(250)) ? null : 'parking';
  if (t.highway === 'bus_stop') return nom && (ctx.montagne() || ctx.sentier(250)) ? 'bus' : null;
  return null;
}
const EPICERIE = { bakery: 'Boulangerie', supermarket: 'Supermarché', convenience: 'Épicerie', general: 'Magasin général' };
function remarque(t, genre) {
  const o = [];
  if (genre === 'source' || genre === 'fontaine') { if (t.intermittent === 'yes') o.push('Intermittente.'); if (/yes|summer|winter/.test(t.seasonal ?? '')) o.push('Saisonnière.'); }
  if (t.shelter_type) o.push({ picnic_shelter: 'Abri de pique-nique.', weather_shelter: 'Abri contre les intempéries.', lean_to: 'Abri ouvert sur un côté.', basic_hut: 'Cabane sommaire.' }[t.shelter_type] ?? '');
  if (genre === 'ravitaillement' && t.name) o.push(EPICERIE[t.shop] + '.');
  if (genre === 'camping') { if (t.backcountry === 'yes') o.push('Aire de bivouac.'); if (t.fee === 'no') o.push('Gratuit.'); }
  if (genre === 'parking') { if (t.depart) o.push('Départ de sentier signalé.'); if (t.fee === 'yes') o.push('Payant.'); if (t.capacity > 0) o.push(`${t.capacity} places.`); }
  if (t['via_ferrata_scale']) o.push(`Difficulté de via ferrata : ${t['via_ferrata_scale']}.`);
  if (t.fireplace === 'yes') o.push('Foyer ou cheminée.'); if (t.wheelchair === 'yes' && genre === 'toilettes') o.push('Accessible en fauteuil.');
  if (/^(refuge|cabane|bivouac|abri|grotte|gite|col|passage)$/.test(genre)) { const d = nettoyer(t['description:fr'] ?? t.description ?? ''); if (d && d.length < 400) o.push(d); }
  return o.filter(Boolean).join(' ');
}
/** Rayon où deux objets du même genre n'en font qu'un. */
const PRES = { refuge: 120, gite: 60, cabane: 60, bivouac: 60, abri: 20, grotte: 20, source: 8, fontaine: 100, sommet: 200, col: 250, belvedere: 60, lac: 400, cascade: 100, passage: 150, camping: 150, parking: 150, gare: 400, bus: 100, toilettes: 150, ravitaillement: 600, viaferrata: 400 };
const seul = new Set(['source', 'abri', 'fontaine', 'toilettes', 'parking', 'passage', 'viaferrata', 'refuge', 'cabane', 'bivouac', 'grotte', 'camping', 'ravitaillement']);

export function osm(brut, { garder, montagne, sentier }) {
  const E = new Map(), colles = new Set(), departs = new Grille(500); let date = '';
  for (const f of readdirSync(`${brut}/osm`).filter((f) => /^tout_/.test(f))) {
    const j = JSON.parse(readFileSync(`${brut}/osm/${f}`, 'utf8')); const d = j.osm3s?.timestamp_osm_base?.slice(0, 10); if (d && (!date || d < date)) date = d; /* la plus ancienne : ne rien promettre de plus frais */
    for (const e of j.elements) { const k = (e.type === 'relation' ? 'o' : e.type[0]) + e.id; /* « r » est à refuges.info */ if (!e.tags) colles.add(k); else if (!E.has(k)) E.set(k, e); }
  }
  for (const e of E.values()) { const p = e.center ?? e; const [x, y] = toL93(p.lon, p.lat); e.x = x; e.y = y; if (e.tags.information === 'trailhead' || e.tags.highway === 'trailhead') departs.poser(x, y, 1); }
  const L = [], ecartes = new Map();
  for (const [k, e] of E) {
    const t = e.tags, ctx = { montagne: () => (e.m ??= montagne(e.x, e.y)), sentier: (d = 1000) => sentier(e.x, e.y, d) };
    let g = genreDe(t, colles.has(k), ctx); if (!g) { continue; }
    if (!garder(e.x, e.y)) { ecartes.set(g, (ecartes.get(g) ?? 0) + 1); continue; }
    // Un câble sans nom de via ferrata est un passage équipé du sentier ; une vraie via ferrata a un nom ou une cotation.
    if (g === 'cable') g = /ferrata/i.test(t.name ?? '') || t.via_ferrata_scale > 0 ? 'viaferrata' : 'passage';
    if (g === 'parking' && departs.autour(e.x, e.y, 200).length) t.depart = 1;
    const nom = (t.name ?? t['name:fr'] ?? (g === 'ravitaillement' ? EPICERIE[t.shop] : '')).replace(/\s+/g, ' ').trim().slice(0, 90), ele = parseFloat((t.ele ?? '').replace(',', '.')), garde = g === 'refuge' || g === 'gite', cap = parseInt(t.capacity ?? t.beds ?? '', 10);
    const drink = t.amenity === 'drinking_water' ? true : oui(t.drinking_water);
    L.push({ pain: t.shop === 'bakery',
      lieu: { id: k, genre: g, nom, x: e.x, y: e.y, z: ele >= 0.5 && ele < 4900 ? Math.round(ele) : null, places: /^(refuge|gite|cabane|bivouac|abri|grotte)$/.test(g) && cap > 0 && cap < 400 ? cap : -1,
        poele: g === 'cabane' || g === 'refuge' || g === 'bivouac' ? oui(t.stove ?? t.heating) : null, eau: g === 'source' || g === 'fontaine' ? drink : /^(refuge|cabane|abri|bivouac|gite|grotte|camping)$/.test(g) ? (drink ?? oui(t.water)) : null,
        matelas: oui(t.mattress), couvertures: oui(t.blankets), latrines: garde || g === 'cabane' || g === 'bivouac' || g === 'abri' ? oui(t.toilets) : null, etat: prive(t) && g !== 'refuge' && g !== 'gite' ? 'ferme' : '' },
      fiche: { acces: '', remarque: remarque(t, g), telephone: garde ? tel(t.phone ?? t['contact:phone']) : '', site: garde ? adresse(t.website ?? t['contact:website'] ?? t.url) : '', majLe: /^\d{4}-\d\d-\d\d$/.test(t.check_date ?? '') ? t.check_date : '', ouverture: (t.opening_hours ?? '').length < 160 ? (t.opening_hours ?? '').trim() : '' },
      // Connu au-delà de la vallée : sert à classer une recherche, pas à juger.
      note: (t.wikidata || t.wikipedia ? 1 : 0) + (e.type !== 'node' ? 0.1 : 0) + Object.keys(t).length / 1000,
    });
  }
  // Une même chose saisie deux fois (point et bâtiment, chemin coupé en tronçons).
  L.sort((a, b) => b.note - a.note); const G = new Map(), o = [];
  for (const l of L) {
    // En ville, un GR longe cent commerces : un de chaque sorte (boulangerie, épicerie) par 600 m suffit à savoir où acheter.
    const g = l.lieu.genre, r = PRES[g], cle = g === 'ravitaillement' && l.pain ? 'pain' : g; let q = G.get(cle); if (!q) G.set(cle, (q = new Grille(Math.max(200, r))));
    if (q.autour(l.lieu.x, l.lieu.y, r).some(([, a]) => (g !== 'ravitaillement' && a.nom && l.lieu.nom ? a.nom.toLowerCase() === l.lieu.nom.toLowerCase() : seul.has(g)))) continue;
    q.poser(l.lieu.x, l.lieu.y, l.lieu); o.push(l);
  }
  return { lieux: o, date, lus: E.size, dehors: ecartes };
}
const tel = (s) => (s ?? '').split(/[;,/]/)[0].trim().slice(0, 24);
const adresse = (s) => { const u = (s ?? '').split(';')[0].trim(); return /^https?:\/\//.test(u) ? u : /^www\./.test(u) ? `https://${u}` : ''; };
