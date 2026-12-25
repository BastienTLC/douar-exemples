// Étape 1, autre voie : tirer les lieux et les chemins des GR d'un extrait de Geofabrik, quand Overpass sature (c'est la voie qu'OSM
// conseille pour un pays entier). Écrit les mêmes fichiers bruts que telecharger.mjs ; ce que ce dernier a déjà rapporté reste lu.
//   curl -L -A douar-exemples https://download.geofabrik.de/europe/france-latest.osm.pbf -o /tmp/brut/france.osm.pbf      (5 Go, ODbL)
//   puis les voisins, pour les abords : spain/aragon, navarra, cataluna, pais-vasco, andorra, italy/nord-ovest, switzerland
//   node --max-old-space-size=8192 randonnee/outils/extraire-pbf.mjs <dossier brut> <fichier.osm.pbf>
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { Grille, toL93 } from './geo.mjs';
import { blocs, ouvrir } from './pbf.mjs';
import { choisir } from './choix-gr.mjs';
import { relations } from './telecharger-gr.mjs';

const [brut, pbf] = process.argv.slice(2); if (!pbf) throw new Error('usage : node randonnee/outils/extraire-pbf.mjs <dossier brut> <fichier.osm.pbf>');
const nom = pbf.split('/').at(-1).split('.')[0], t0 = Date.now(), dire = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(0)} s : ${s}`);

/** La même sélection que la requête de telecharger.mjs. */
const lieu = (t) => /^(alpine_hut|wilderness_hut|camp_site|viewpoint)$/.test(t.tourism ?? '') || /^(shelter|drinking_water|toilets)$/.test(t.amenity ?? '') || /^(peak|saddle|spring|volcano)$/.test(t.natural ?? '') || t.mountain_pass === 'yes' || (/^(water_well|water_tap)$/.test(t.man_made ?? '') && t.drinking_water)
  || (t.natural === 'cave_entrance' && (t.shelter || t.shelter_type || t.tourism)) || t.waterway === 'waterfall' || t.highway === 'via_ferrata' || t.climbing === 'via_ferrata' || /via_ferrata/.test(t.sport ?? '') || (t.natural === 'water' && t.name && /^(lake|pond|reservoir|lagoon)$/.test(t.water ?? '')) || t.information === 'trailhead' || t.highway === 'trailhead'
  || /^(station|halt)$/.test(t.railway ?? '') || /^(convenience|supermarket|general|bakery)$/.test(t.shop ?? '') || (/^(hostel|guest_house|chalet)$/.test(t.tourism ?? '') && /g[iî]te|[ée]tape|hiking|refuge/i.test(`${t.hiking ? 'hiking' : ''} ${t.name ?? ''} ${t.guest_house ?? ''}`));
const autre = (t) => t.amenity === 'parking' || t.highway === 'bus_stop', panneau = (t) => /^(guidepost|route_marker|trailhead)$/.test(t.information ?? '');

const B = blocs(pbf), lire = ouvrir(pbf); dire(`${B.length} blocs`);
// Les objets sont rangés nœuds, chemins, relations : on trouve les frontières par dichotomie, sans tout ouvrir.
const premier = (sortes) => { let a = 0, b = B.length; while (a < b) { const m = (a + b) >> 1; if (sortes.includes(lire(B[m]).sorte)) b = m; else a = m + 1; } return a; };
const w0 = premier('wr'), r0 = premier('r'); dire(`chemins au bloc ${w0}, relations au bloc ${r0}`);
const E = [], bords = new Map(); // chemin membre → relations dont il donne la position
for (let i = r0; i < B.length; i++) lire(B[i]).objets(4, (id, t, membres) => { if (!lieu(t) && t.amenity !== 'parking') return; const e = { type: 'relation', id, tags: t, refs: null }; const m = membres().filter((x) => x.type === 'w' && x.role !== 'inner'); if (!m.length) return; e.m = m.map((x) => x.ref); for (const k of e.m) bords.set(k, null); E.push(e); });
dire(`${E.length} relations retenues`);
const { R, ici } = relations(brut), gr = new Set(choisir(R, ici).flatMap((i) => [...i.chemins, ...i.aCote].map((c) => c.id))), G = new Map();
for (let i = w0; i < r0; i++) lire(B[i]).objets(3, (id, t, refs) => { const g = gr.has(id), l = lieu(t) || t.amenity === 'parking', b = bords.has(id); if (!g && !l && !b) return; const r = refs(); if (g) G.set(id, r); if (b) bords.set(id, r); if (l) E.push({ type: 'way', id, tags: t, refs: r }); });
dire(`${G.size} chemins de GR sur ${gr.size}, ${E.length} objets surfaciques`);
for (const e of E) if (e.m) e.refs = e.m.flatMap((k) => bords.get(k) ?? []);

// Les nœuds arrivent par identifiant croissant : une liste triée et un curseur suffisent.
let n = 0; for (const r of G.values()) n += r.length; for (const e of E) n += e.refs.length;
let ids = new Float64Array(n); n = 0; for (const r of G.values()) for (const k of r) ids[n++] = k; for (const e of E) for (const k of e.refs) ids[n++] = k;
ids.sort(); { let k = 0; for (let i = 0; i < n; i++) if (!i || ids[i] !== ids[i - 1]) ids[k++] = ids[i]; ids = ids.subarray(0, k); }
const LA = new Float64Array(ids.length).fill(NaN), LO = new Float64Array(ids.length), P = []; let c = 0; dire(`${ids.length} points à chercher`);
for (let i = 0; i < w0; i++) lire(B[i]).noeuds((id) => { while (c < ids.length && ids[c] < id) c++; return ids[c] === id; }, (id, lat, lon, t) => {
  while (c < ids.length && ids[c] < id) c++; if (ids[c] === id) { LA[c] = lat; LO[c] = lon; }
  if (t && (panneau(t) || lieu(t) || autre(t))) P.push({ type: 'node', id, lat: +lat.toFixed(7), lon: +lon.toFixed(7), tags: t });
});
dire(`${P.length} nœuds nommés`);
const place = (k) => { let a = 0, b = ids.length - 1; while (a < b) { const m = (a + b) >> 1; if (ids[m] < k) a = m + 1; else b = m; } return ids[a] === k && !Number.isNaN(LA[a]) ? a : -1; };
for (const e of E) { let a = 90, b = -90, d = 180, f = -180; for (const k of e.refs) { const i = place(k); if (i < 0) continue; a = Math.min(a, LA[i]); b = Math.max(b, LA[i]); d = Math.min(d, LO[i]); f = Math.max(f, LO[i]); } if (a > b) continue; P.push({ type: e.type, id: e.id, center: { lat: +((a + b) / 2).toFixed(7), lon: +((d + f) / 2).toFixed(7) }, tags: e.tags }); }

// Les trois listes de la requête : lieux, abris collés à un arrêt, parkings et arrêts près d'un panneau.
const xy = (e) => toL93((e.center ?? e).lon, (e.center ?? e).lat), bus = new Grille(50), pan = new Grille(200);
for (const e of P) { if (e.tags.highway === 'bus_stop') bus.poser(...xy(e), 1); if (panneau(e.tags)) pan.poser(...xy(e), 1); }
const O = []; for (const e of P) { const p = xy(e); if (lieu(e.tags) || (autre(e.tags) && pan.autour(...p, 150).length)) O.push(e); if (e.tags.amenity === 'shelter' && bus.autour(...p, 25).length) O.push({ type: e.type, id: e.id }); }
const date = new Date(statSync(pbf).mtime).toISOString().slice(0, 10), tete = { osm3s: { timestamp_osm_base: process.argv.find((a) => a.startsWith('--date='))?.slice(7) ?? date } };
writeFileSync(`${brut}/osm/tout_${nom}.json`, JSON.stringify({ ...tete, elements: O }));
const W = [], neufs = []; for (const [id, r] of G) { const g = []; for (const k of r) { const i = place(k); if (i >= 0) g.push({ lat: LA[i], lon: LO[i] }); } if (g.length > 1) { W.push({ id, geometry: g }); neufs.push(id); } }
// Par lots : une chaîne JSON de plusieurs centaines de Mo ne passe pas.
for (let i = 0, k = 0; i < W.length; i += 60000, k++) writeFileSync(`${brut}/gr/chemins_${nom}-${k}.json`, JSON.stringify({ elements: W.slice(i, i + 60000) }));
writeFileSync(`${brut}/gr/ids_${nom}.json`, JSON.stringify(neufs)); dire(`${O.length} lieux, ${W.length} chemins`);
