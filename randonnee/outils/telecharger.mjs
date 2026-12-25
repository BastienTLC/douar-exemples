// Étape 1 : demander les données brutes, une fois, et les garder HORS du dépôt.
//   node randonnee/outils/telecharger.mjs <dossier brut> [refuges|lieux|gr|relations]
// Une requête à la fois, avec pause ; une réponse déjà présente n'est jamais redemandée. Rien ici ne tourne dans la page.
//   refuges.info  API publique https://www.refuges.info/api/doc/ (CC BY-SA 2.0)
//   OpenStreetMap par Overpass https://overpass-api.de (ODbL 1.0)
//   <dossier>/france.json : contour de la métropole (IGN Admin Express, Licence Ouverte), pour savoir ce qui est à moins de 5 km de la
//   France ; pris sur https://github.com/gregoiredavid/france-geojson (metropole.geojson). Il ne sert qu'au tri, il n'est pas publié.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { Zone, toL93 } from './geo.mjs';

const [brut, quoi] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
// --serveur=https://… : une autre instance publique d'Overpass, quand la principale est tombée.
const OVERPASS = process.argv.find((a) => a.startsWith('--serveur='))?.slice(10) ?? 'https://overpass-api.de/api/interpreter';
if (!brut) throw new Error('usage : node randonnee/outils/telecharger.mjs <dossier brut> [refuges|lieux|gr|relations]');
mkdirSync(`${brut}/refuges`, { recursive: true }); mkdirSync(`${brut}/osm`, { recursive: true }); mkdirSync(`${brut}/gr`, { recursive: true });
const ENTETES = { 'User-Agent': 'douar-exemples' }, dormir = (s) => new Promise((r) => setTimeout(r, s * 1000));
const france = new Zone(JSON.parse(readFileSync(`${brut}/france.json`, 'utf8')).geometry);

/** Une requête, reprise sur saturation (Retry-After respecté), rangée dans `fichier`. */
async function demander(fichier, url, corps, pause) {
  const f = `${brut}/${fichier}`; if (existsSync(f)) return JSON.parse(readFileSync(f, 'utf8'));
  for (let essai = 0; essai < 8; essai++) {
    const t = Date.now(); let r;
    try { r = await fetch(url, { headers: ENTETES, ...(corps ? { method: 'POST', body: new URLSearchParams({ data: corps }) } : {}), signal: AbortSignal.timeout(400_000) }); }
    catch (e) { console.log(`  ${fichier} : ${e.message}, reprise`); await dormir(300); continue; } // refus de connexion : le serveur est tombé ou nous trouve trop pressés ; insister n'aide pas
    const texte = await r.text().catch(() => '');
    if (r.ok) {
      let j; try { j = JSON.parse(texte); } catch { j = null; }
      if (j && !/runtime error|timed out/i.test(j.remark ?? '')) { writeFileSync(f + '.tmp', texte); renameSync(f + '.tmp', f); console.log(`${fichier} : ${(texte.length / 1e6).toFixed(1)} Mo, ${((Date.now() - t) / 1000).toFixed(0)} s, ${(j.elements ?? j.features ?? []).length} objets`); await dormir(pause); return j; }
      console.log(`  ${fichier} : réponse incomplète (${j?.remark ?? 'illisible'})`);
    } else console.log(`  ${fichier} : ${r.status}, attendre ${r.headers.get('retry-after') ?? '?'} s`);
    if (r.status >= 400 && r.status < 500 && r.status !== 429 && r.status !== 406) throw new Error(`${fichier} : ${r.status} ${texte.slice(0, 300)}`);
    await dormir(Math.max(Number(r.headers.get('retry-after')) || 0, 30 * (essai + 1)));
  }
  throw new Error(`${fichier} : abandon`);
}
const overpass = (f, q) => demander(f, OVERPASS, q, 10);

/** Les carrés (en degrés) qui touchent la métropole ou ses abords. */
function carres(dl, dp) {
  const o = [];
  for (let lon = -5.5; lon < 9.8; lon += dl) for (let lat = 41.2; lat < 51.3; lat += dp) {
    let touche = false;
    for (let i = 0; i <= 12 && !touche; i++) for (let j = 0; j <= 12 && !touche; j++) touche = france.pres(...toL93(lon + (dl * i) / 12, lat + (dp * j) / 12), 8000);
    if (touche) o.push([lon, lat, lon + dl, lat + dp].map((v) => +v.toFixed(3)));
  }
  return o;
}

if (!quoi || quoi === 'refuges') {
  await demander('refuges/massifs.json', 'https://www.refuges.info/api/polygones?type_polygon=1&bbox=-5.5,41.2,9.8,51.3', null, 5);
  for (const b of carres(2.55, 1.7)) await demander(`refuges/${b.join('_')}.json`, `https://www.refuges.info/api/bbox?bbox=${b.join(',')}&type_points=all&format=geojson&detail=complet&format_texte=texte&nb_points=all`, null, 5);
}
if (!quoi || quoi === 'lieux') {
  const C = carres(1.7, 1.01); console.log(C.length, 'carrés');
  // Un seul appel par carré, en trois listes : les lieux ; les abris collés à un arrêt de bus (identifiants seuls, à écarter) ;
  // les parkings et arrêts de bus à moins de 150 m d'un panneau de randonnée.
  for (const [o, s, e, n] of C) await overpass(`osm/tout_${o}_${s}.json`, `[out:json][timeout:300][maxsize:1500000000][bbox:${s},${o},${n},${e}];
(nwr[tourism~"^(alpine_hut|wilderness_hut|camp_site|viewpoint)$"];nwr[amenity~"^(shelter|drinking_water|toilets)$"];node[natural~"^(peak|saddle|spring|volcano)$"];node[mountain_pass=yes];nwr[man_made~"^(water_well|water_tap)$"][drinking_water];nwr[natural=cave_entrance][~"^(shelter|shelter_type|tourism)$"~"."];nwr[waterway=waterfall];way[highway=via_ferrata];nwr[climbing=via_ferrata];nwr[sport~"via_ferrata"];nwr[natural=water][name][water~"^(lake|pond|reservoir|lagoon)$"];nwr[information=trailhead];node[highway=trailhead];
node[railway~"^(station|halt)$"];nwr[shop~"^(convenience|supermarket|general|bakery)$"];nwr[tourism~"^(hostel|guest_house|chalet)$"][~"^(hiking|gite|guest_house|name)$"~"gîte|gite|étape|etape|hiking|refuge",i];);out tags center qt;
node[highway=bus_stop]->.b;nwr[amenity=shelter](around.b:25);out ids qt;
node[information~"^(guidepost|route_marker|trailhead)$"]->.g;(nwr[amenity=parking](around.g:150);node[highway=bus_stop](around.g:150););out tags center qt;`);
}
// « relations » : la composition des GR seulement, quand les chemins viennent d'un extrait (extraire-pbf.mjs).
if (!quoi || quoi === 'gr' || quoi === 'relations') await (await import('./telecharger-gr.mjs')).default(overpass, brut, quoi === 'relations');
