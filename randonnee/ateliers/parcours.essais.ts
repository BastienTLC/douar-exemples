// Les essais des parcours, lancés par parcours.mjs. Chaque `verifier` qui échoue fait échouer le tout.
import { toL93, toWgs84 } from '@parcelx/douar';
import { creerOutils } from '../parcours/index';
import { cumuler, inverser, projeter } from '../parcours/ligne';
import { din } from '../parcours/mesurer';
import type { Lieu, OutilsParcours, Parcours } from '../types';
import { essayerReseau } from './parcours.reseau';

export interface Entrees { pyrenees: string; tuiles: Map<string, ArrayBuffer>; xmllint(t: string): Promise<boolean | null> }
let bon = true;
export function verifier(quoi: string, ok: boolean, detail = '') { if (!ok) bon = false; console.log(`  ${ok ? 'ok   ' : 'ÉCHEC'} ${quoi}${detail ? ' : ' + detail : ''}`); }
export const chrono = <T>(f: () => T): [T, number] => { const t = performance.now(), r = f(); return [r, performance.now() - t]; };
export const hasard = (g: number) => () => { g = (g + 0x6d2b79f5) | 0; let u = Math.imul(g ^ (g >>> 15), 1 | g); u = (u + Math.imul(u ^ (u >>> 7), 61 | u)) ^ u; return ((u ^ (u >>> 14)) >>> 0) / 4294967296; };
export const faire = (l: number[], libre?: Uint8Array): Parcours => ({ id: 'x', nom: 'Essai', ligne: new Float64Array(l), ...(libre && { libre }), reperes: [], origine: 'fichier', creeLe: 0 });
const H = { plat: 4000, montee: 300, descente: 500 }, hms = (s: number) => `${Math.floor(Math.round(s / 60) / 60)} h ${String(Math.round(s / 60) % 60).padStart(2, '0')}`;
const refus = (o: OutilsParcours, t: string, nom = 'a.gpx') => { try { o.lire(t, nom); return ''; } catch (e) { return (e as Error).message; } };
const pt = (lon: number, lat: number, z?: number | string, n = 'trkpt') => `<${n} lat="${lat}" lon="${lon}">${z === undefined ? '' : `<ele>${z}</ele>`}</${n}>`;

function lecture(o: OutilsParcours) {
  console.log('\nLecture');
  const lu = (t: string, nom = 'Ma_balade.gpx') => o.lire(t, nom), gp = (c: string, tete = '') => `${tete}<gpx version="1.1">${c}</gpx>`, trace = (c: string) => gp(`<trk><trkseg>${c}</trkseg></trk>`), A = pt(-0.14, 42.8, 1500), B = pt(-0.141, 42.801, 1520), C = pt(-0.142, 42.802, 1540), z = (p: Parcours) => [...p.ligne].filter((_, i) => i % 3 === 2);
  const a = lu(`\ufeff<?xml version="1.0"?>\n<g:gpx xmlns:g="http://www.topografix.com/GPX/1/1"><g:wpt lat='42.8' lon='-0.14'><g:name>Caf&#233; &amp; <![CDATA[<b>]]></g:name></g:wpt><g:trk><g:name>L’aller</g:name><g:trkseg><g:trkpt lon="-0.14" lat="42.8"><g:ele>1500</g:ele><g:extensions><g:ele>9</g:ele></g:extensions></g:trkpt><g:trkpt lat="42.801" lon="-0.141"/></g:trkseg></g:trk></g:gpx>`)[0];
  verifier('BOM, espaces de noms, apostrophes, CDATA, extensions', a.nom === 'L’aller' && a.reperes[0].nom === 'Café & <b>' && a.ligne[2] === 1500 && Number.isNaN(a.ligne[a.ligne.length - 1]));
  verifier('nom tiré du fichier', lu(trace(A + B))[0].nom === 'Ma balade');
  const v = lu(trace(A + B).replace(/(\d)\.(\d)/g, '$1,$2').replace('1,1', '1.1'))[0]; verifier('virgules décimales', Math.abs(v.ligne[0] - toL93(-0.14, 42.8)[0]) < 0.01);
  const d = lu(trace(A + A + A + B + B + C))[0], e = d.ligne; let max = 0, min = 9; for (let i = 3; i < e.length; i += 3) { const s = Math.hypot(e[i] - e[i - 3], e[i + 1] - e[i - 2]); max = Math.max(max, s); min = Math.min(min, s); } verifier('points doublés retirés, 40 m au plus entre deux points', min > 1 && max <= 40.001, `${min.toFixed(1)} à ${max.toFixed(1)} m`);
  verifier('altitudes toutes à 0 : inconnues', z(lu(trace(pt(-0.14, 42.8, 0) + pt(-0.141, 42.801, 0)))[0]).every(Number.isNaN));
  verifier('un 0 isolé en montagne : inconnu, les autres gardés', z(lu(trace(A + pt(-0.1402, 42.8002, '0.0') + pt(-0.1404, 42.8004, 1510)))[0]).filter(Number.isNaN).length > 0);
  verifier('le bord de mer reste à 0', z(lu(trace(pt(-2, 47.2, 3) + pt(-2.0002, 47.2, 0) + pt(-2.0004, 47.2, 2)))[0]).every((h) => h >= 0));
  verifier('segments proches reliés, lointains séparés', lu(gp(`<trk><name>T</name><trkseg>${A + B}</trkseg><trkseg>${C}</trkseg><trkseg>${pt(0.2, 42.9) + pt(0.201, 42.9)}</trkseg></trk>`)).map((p) => p.nom).join() === 'T (1),T (2)');
  const rte = lu(gp(`<rte><name>R</name><rtept lat="42.8" lon="-0.14"><extensions><gpxx:RoutePointExtension><gpxx:rpt lat="42.8005" lon="-0.1405"/><gpxx:rpt lat="42.8007" lon="-0.1409"/></gpxx:RoutePointExtension></extensions></rtept>${pt(-0.141, 42.801, 3, 'rtept')}</rte>`))[0]; verifier('route Garmin : le vrai chemin des extensions', projeter(rte.ligne, ...toL93(-0.1409, 42.8007)).d < 0.01);
  verifier('fichier coupé en route : ce qui est lisible', lu(`<gpx><trk><trkseg>${A + B + C}<trkpt lat="42.8`)[0].ligne.length >= 9);
  const kml = lu(`<kml><Document><name>Doc</name><Folder><Placemark><name>Gîte</name><Point><coordinates> -0.14, 42.8, 0 </coordinates></Point></Placemark><Placemark><name>Boucle</name><LineString><altitudeMode>clampToGround</altitudeMode><coordinates>\n-0.14, 42.8, 1500\n-0.141,42.801,1520 </coordinates></LineString></Placemark><Placemark><name>Montre</name><gx:Track><gx:coord>-0.14 42.8 1500</gx:coord><gx:coord>-0.142 42.802 1540</gx:coord></gx:Track></Placemark><Placemark><name>Zone</name><Polygon><outerBoundaryIs><LinearRing><coordinates>-0.1,42 -0.2,42 -0.1,43</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Folder></Document></kml>`, 'a.kml');
  verifier('KML : altitudes gardées, gx:Track, repère, zone écartée', kml.map((p) => p.nom).join() === 'Boucle,Montre' && kml[0].ligne[2] === 1500 && kml[0].reperes[0].nom === 'Gîte' && Number.isNaN(kml[0].reperes[0].point[2]));
  const [gx, gy] = toL93(-0.14, 42.8), gj = lu(JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'G' }, geometry: { type: 'MultiLineString', coordinates: [[[-0.14, 42.8, 5], [-0.141, 42.801]]] } }, { type: 'Feature', properties: null, geometry: { type: 'LineString', coordinates: [[gx, gy], [gx + 30, gy]] } }, { type: 'Feature', geometry: null }] }), 'x.geojson');
  verifier('GeoJSON, en degrés ou en Lambert 93', gj.length === 2 && gj[0].nom === 'G' && gj[1].ligne[0] === gx && gj[1].nom === 'x (2)');
  const E: [string, string, RegExp][] = [['vide', ' \n', /vide/], ['texte', 'bonjour', /Format inconnu/], ['KMZ', 'PK\u0003\u0004', /archive/], ['page web', '<!DOCTYPE html><html>', /page web/], ['GeoJSON coupé', '{"type":', /illisible/], ['sans trace', gp(''), /Aucune trace/], ['un seul point', trace(A), /Aucune trace/], ['repères seuls', gp(pt(-0.14, 42.8, 1, 'wpt')), /points de repère \(1\)/], ['Canaries', trace(pt(-15.4, 28.1) + pt(-15.41, 28.1)), /hors de France métropolitaine \(vers 28.1° N, 15.4° O\)/], ['coordonnées folles', trace(pt(999, 1e9) + '<trkpt lat="x"/>' + pt(0, 0)), /Aucune trace/]];
  for (const [n, t, r] of E) { const m = refus(o, t); verifier(`refus : ${n}`, r.test(m), m); }
  // --- hostile
  const rires = `<!DOCTYPE l [<!ENTITY a "ha"><!ENTITY b "${'&a;'.repeat(50)}"><!ENTITY x SYSTEM "file:///etc/passwd">]>`, [h, th] = chrono(() => lu(gp(`<trk><name>&b;&x;</name><trkseg>${A + B}</trkseg></trk>`, rires))[0].nom); verifier('entités jamais développées', h === '&b;&x;', `${th.toFixed(1)} ms`);
  const lourds: [string, string][] = [['200 000 balises emboîtées', '<gpx>' + '<a>'.repeat(200_000)], ['4 Mo de guillemet ouvert', `<gpx><trkpt lat="${'9'.repeat(4e6)}`], ['1 M de « < »', '<gpx>' + '<'.repeat(1e6)], ['commentaire sans fin', '<gpx><!--' + '-'.repeat(4e6)], ['400 000 fermantes', '<gpx>' + '</b>'.repeat(400_000)], ['attribut de 2 Mo', `<gpx><trk><trkseg><trkpt ${'a="1" '.repeat(350_000)} lat="1"/>`], ['JSON emboîté', '['.repeat(5000)], ['virgules KML', `<kml><Placemark><LineString><coordinates>${' ,'.repeat(5e5)}</coordinates></LineString></Placemark></kml>`]];
  let pire = 0, muet = ''; for (const [n, t] of lourds) { const [m, dt] = chrono(() => refus(o, t)); if (dt > pire) pire = dt; if (!m || dt > 1500) muet += ` ${n} (${dt.toFixed(0)} ms, « ${m} »)`; } verifier(`${lourds.length} fichiers piégés refusés vite`, !muet, muet || `${pire.toFixed(0)} ms au pire`);
}

function mesures(o: OutilsParcours, x: Entrees): Parcours[] {
  console.log('\nMesures de référence (pyrenees.gpx, 4 km/h, 300 m/h, 500 m/h)');
  const P = o.lire(x.pyrenees, 'pyrenees.gpx'), R: [number, number, number, number, number][] = [[1, 15.3, 2046, 266, 9 * 60 + 16], [2, 3.31, 123, 752, 140], [3, 18.8, 1595, 1453, 635]]; verifier('quatre traces, noms gardés', P.length === 4 && P[1].nom === 'Pont d’Espagne – Vignemale');
  for (const [i, km, mo, de, min] of R) {
    const m = o.mesurer(P[i], H), pc = (a: number, b: number) => Math.abs(a / b - 1) < 0.01;
    verifier(P[i].nom, pc(m.longueur / 1000, km) && pc(m.monte, mo) && Math.abs(m.descend - de) <= Math.max(3, 0.01 * de) && Math.abs(m.duree / 60 - min) <= 1.5 && m.complete, `${(m.longueur / 1000).toFixed(2)} km, +${m.monte.toFixed(0)} −${m.descend.toFixed(0)}, ${hms(m.duree)}, effort ${m.effort} (publié : ${km} km, +${mo} −${de}, ${hms(60 * min)})`);
  }
  const m = o.mesurer(P[0], H), n = m.cum.length; let croit = true, vite = 0; for (let i = 1; i < n; i++) if (m.temps[i] < m.temps[i - 1]) croit = false; for (let i = 0; i < n; i++) vite = Math.max(vite, Math.abs(m.pente[i]));
  verifier('le temps par point croît et finit sur le total', croit && m.temps[n - 1] === m.duree && Math.abs(m.duree - din(m.longueur, m.monte, m.descend)) < 1e-6); verifier('pentes plausibles', vite < 200, `${vite.toFixed(0)} % au plus`);
  // Plaine puis mur : la plaine garde un temps de plaine.
  const l: number[] = []; for (let i = 0; i <= 200; i++) l.push(5e5 + 40 * i, 6.2e6, i <= 125 ? 100 : 100 + (i - 125) * 12); const q = o.mesurer(faire(l), H); verifier('5 km plats puis 3 km à 30 %', Math.abs(q.monte - 900) < 1 && Math.abs(q.pente[160] - 30) < 0.1 && q.pente[60] === 0 && q.temps[125] > 0.75 * 4500 && q.temps[125] <= 4500, `${hms(q.temps[125])} de plaine, ${hms(q.duree)} en tout`);
  const br: number[] = [], hz = hasard(3); for (let i = 0; i < 500; i++) br.push(5e5 + 10 * i, 6.2e6, 100 + 2.8 * hz()); verifier('le tremblement du GPS ne compte pas', o.mesurer(faire(br), H).monte === 0);
  const t = faire(l.map((v, i) => (i % 3 === 2 && i > 300 && i < 420 ? NaN : v))), mt = o.mesurer(t, H); verifier('altitudes manquantes : mesuré, et dit incomplet', !mt.complete && Number.isFinite(mt.duree) && mt.temps.every(Number.isFinite) && Math.abs(mt.monte - 900) < 1); const sans = o.mesurer(faire([0, 0, NaN, 40, 0, NaN]), H); verifier('sans aucune altitude, rythme absurde', Number.isNaN(sans.haut) && sans.duree === 36 && o.mesurer(faire(l), { plat: 0, montee: -1, descente: NaN }).duree === q.duree);
  const inv = o.mesurer(inverser(P[3]), H), al = o.mesurer(P[3], H); verifier('à l’envers, montée et descente s’échangent', Math.abs(inv.monte - al.descend) < 0.02 * al.descend && Math.abs(inv.longueur - al.longueur) < 0.01);
  return P;
}

async function fichiers(o: OutilsParcours, P: Parcours[], x: Entrees) {
  console.log('\nGPX et lien');
  const p = { ...P[1], nom: 'Tour <du> « Pic » & \u0007 "co"', reperes: [{ nom: 'Refuge & co', point: [P[1].ligne[0], P[1].ligne[1], 1500] as [number, number, number] }, { nom: '<x>', point: [P[1].ligne[3], P[1].ligne[4], NaN] as [number, number, number] }] }, m = o.mesurer(p, H), t = o.gpx(p, m, new Date('2026-07-14T05:30:00Z')), r = o.lire(t, 'x.gpx')[0]; let e = 0, ez = 0;
  for (let i = 0; i < p.ligne.length; i += 3) { e = Math.max(e, Math.hypot(p.ligne[i] - r.ligne[i], p.ligne[i + 1] - r.ligne[i + 1])); ez = Math.max(ez, Math.abs(p.ligne[i + 2] - r.ligne[i + 2])); }
  const mr = o.mesurer(r, H); verifier('aller-retour GPX', r.ligne.length === p.ligne.length && e < 0.03 && ez <= 0.051 && r.nom === 'Tour <du> « Pic » & "co"' && r.reperes[1].nom === '<x>' && Math.abs(mr.monte - m.monte) < 0.01 * m.monte, `écart ${(100 * e).toFixed(1)} cm, ${ez.toFixed(2)} m en altitude`);
  const T = [...t.matchAll(/<time>([^<]+)/g)].map((q) => q[1]); verifier('heures estimées', T[1] === '2026-07-14T05:30:00Z' && T[T.length - 1] === new Date(Date.parse(T[1]) + 1000 * m.duree).toISOString().replace(/\.\d+Z/, 'Z') && !/<trkpt[^>]*><time/.test(o.gpx(p, m)), `${T[1]} → ${T[T.length - 1]}`);
  verifier('ordre du schéma GPX 1.1 : metadata, wpt, trk ; ele avant time', /^<\?xml[^]*<metadata>[^]*<\/metadata>\n(<wpt[^\n]*\n)+<trk><name>/.test(t) && !/<time>[^<]*<\/time><ele>/.test(t)); const v = await x.xmllint(t); verifier('XML bien formé pour un autre lecteur', v !== false, v === null ? 'xmllint absent' : 'xmllint');
  for (const q of P) {
    const u = o.lien(q), d = u && o.depuisLien(u); if (!u || !d) { verifier(`lien : ${q.nom}`, false, 'pas de lien'); continue; } let pire = 0; for (let i = 0; i < q.ligne.length; i += 3) pire = Math.max(pire, projeter(d.ligne, q.ligne[i], q.ligne[i + 1]).d); const a = o.mesurer(q, H), b = o.mesurer(d, H);
    verifier(`lien : ${q.nom}`, pire < 5 && d.nom === q.nom && Math.abs(b.longueur / a.longueur - 1) < 0.05 && Math.abs(b.monte / a.monte - 1) < 0.08, `${u.length} caractères, écart ${pire.toFixed(1)} m, ${(a.longueur / 1000).toFixed(1)} → ${(b.longueur / 1000).toFixed(1)} km, +${a.monte.toFixed(0)} → +${b.monte.toFixed(0)}`);
  }
  const lb = new Uint8Array(P[2].ligne.length / 3); lb.fill(1, 10, 20); const u = o.lien({ ...P[2], libre: lb, reperes: p.reperes })!, d = o.depuisLien(u)!; verifier('hors chemin et repères passent', !!d.libre && d.libre.some((q) => q === 1) && d.libre[0] === 0 && d.reperes[0].nom === 'Refuge & co' && u.startsWith('http://localhost/randonnee/?x=1#t='));
  const long: number[] = [], hz = hasard(5); for (let i = 0; i < 60_000; i++) long.push(6e5 + 40 * (i % 300) + 30 * hz(), 6.3e6 + 40 * Math.floor(i / 300) + 30 * hz(), 500); verifier('trop long : pas de lien', o.lien(faire(long)) === null);
  let faux = 0, lus = 0; const corps = u.split('#t=')[1], alpha = 'ABCxyz019-_'; for (let k = 0; k < 20_000; k++) { const s = [...corps]; for (let q = 0; q < 1 + 3 * hz(); q++) s[Math.floor(hz() * s.length)] = alpha[Math.floor(hz() * alpha.length)]; const c = k % 4 ? s.join('') : corps.slice(0, Math.floor(hz() * corps.length)); try { const w = o.depuisLien('#t=' + c); if (w && c !== corps) { lus++; if (!w.ligne.every(Number.isFinite) || w.ligne.length > 3e5) faux++; } } catch { faux++; } }
  verifier('20 000 liens abîmés', faux === 0 && lus < 20, `${lus} passent la somme de contrôle, aucun ne casse`); verifier('liens étrangers', ['', '#', '#t=', '#t=%%%', '#t=AAAA', 'https://x/#t=' + 'A'.repeat(1e6), '#a=1'].every((w) => o.depuisLien(w) === null)); verifier('fragment partagé avec d’autres', o.depuisLien('#mode=pro&t=' + corps) !== null);
}

async function altitudes() {
  console.log('\nAltitudes'); const vrai = globalThis.fetch, sol = (x: number, y: number) => 1000 + (x - 440_000) / 10 + (y - 6.19e6) / 20; let appels = 0, points = 0, limite = 1;
  globalThis.fetch = (async (u: string) => { const q = new URL(u).searchParams, lon = q.get('lon')!.split('|').map(Number), lat = q.get('lat')!.split('|').map(Number); if (appels++ < limite) return new Response('', { status: 429, headers: { 'retry-after': '0.05' } }); points += lon.length; if (lon.length > 120) return new Response('', { status: 400 }); return Response.json({ elevations: lon.map((v, i) => { const [x, y] = toL93(v, lat[i]); return x > 447_000 ? -99999 : sol(x, y); }) }); }) as typeof fetch;
  const l: number[] = []; for (let i = 0; i <= 400; i++) l.push(440_000 + 20 * i, 6.19e6, NaN); const o = creerOutils({ hauteur: (x, y) => (x < 441_000 ? sol(x, y) : null) }), p = faire(l), r = await o.altitudes(p); let pire = 0, trous = 0; for (let i = 0; i < l.length; i += 3) if (Number.isNaN(p.ligne[i + 2])) trous++; else pire = Math.max(pire, Math.abs(p.ligne[i + 2] - sol(p.ligne[i], p.ligne[i + 1])));
  verifier('relief, puis IGN (429 repris), trous de l’IGN laissés', r === p && pire < 0.5 && trous >= 49 && trous <= 52, `${appels} appels, ${points} points demandés pour 401 ; écart ${pire.toFixed(2)} m, ${trous} inconnus`);
  appels = points = limite = 0; const g: number[] = []; for (let i = 0; i <= 6000; i++) g.push(440_000 + i, 6.19e6, NaN); const lo = creerOutils({ hauteur: () => null }); await lo.altitudes(faire(g)); verifier('longue trace échantillonnée', points <= 260, `${appels} appels, ${points} points pour 6 001`);
  appels = points = 0; const c = l.map((v, i) => (i % 3 === 2 ? 1500 : v)); c[32] = c[35] = NaN; const pc = faire(c); await lo.altitudes(pc); verifier('petit trou interpolé, sans appel', appels === 0 && pc.ligne[32] === 1500);
  const a = new AbortController(), pr = lo.altitudes(faire(l), a.signal).then(() => 'fini', (e) => (e as Error).name); a.abort(); verifier('annulation', (await pr) === 'AbortError'); globalThis.fetch = (async () => { throw new TypeError('réseau'); }) as typeof fetch; Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true }); const q = faire(l); await lo.altitudes(q); verifier('sans réseau : inconnu, sans erreur', Number.isNaN(q.ligne[2])); Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true }); globalThis.fetch = vrai;
}

function decoupage(o: OutilsParcours) {
  console.log('\nÉtapes'); const l: number[] = []; for (let i = 0; i <= 1500; i++) l.push(5e5 + 40 * i, 6.2e6, 1000); const p = faire(l), m = o.mesurer(p, H), km = (s: number) => (s / 1000).toFixed(1); // 60 km plats : 15 h
  const nuit = (s: number, nom: string, plus: Partial<Lieu> = {}, ecart = 20) => ({ lieu: { id: nom, genre: 'refuge', famille: 'refuge', nom, nomme: true, x: 5e5 + s, y: 6.2e6, z: 1000, source: 'osm', places: -1, poele: null, eau: null, matelas: null, couvertures: null, latrines: null, etat: '', ...plus } as Lieu, abscisse: s, ecart }), dire = (e: ReturnType<OutilsParcours['etapes']>) => e.map((x) => `${km(x.a - x.de)} km ${x.nuit?.nom ?? '—'}${x.note ? ` [${x.note}]` : ''}`).join(' | '), tient = (e: ReturnType<OutilsParcours['etapes']>) => e[0].de === 0 && e[e.length - 1].a === m.longueur && e.every((x, i) => !i || x.de === e[i - 1].a) && Math.abs(e.reduce((s, x) => s + x.duree, 0) - m.duree) < 1 && e[e.length - 1].nuit === null;
  const a = o.etapes(p, m, 5, [nuit(9000, 'A'), nuit(19_000, 'B'), nuit(24_000, 'C'), nuit(39_500, 'D'), nuit(52_000, 'E')]); verifier('les abris les mieux placés', tient(a) && a.map((x) => x.nuit?.nom).join() === 'B,D,', dire(a));
  const b = o.etapes(p, m, 5, [nuit(20_000, 'Ruine', { etat: 'detruit' }), nuit(20_500, 'Source', { genre: 'source', famille: 'eau' }), nuit(21_000, 'Cabane', { genre: 'cabane', famille: 'abri', etat: 'cle' }, 600), nuit(40_000, 'Gîte', { genre: 'gite' })]); verifier('ni ruine ni source ; clé et détour dits', tient(b) && b[0].nuit?.nom === 'Cabane' && /600 m.*Clé/.test(b[0].note), dire(b));
  const c = o.etapes(p, m, 5, []); verifier('aucun abri : dit franchement', tient(c) && c.length === 3 && /Aucun abri connu ici\. Aucun abri connu plus loin/.test(c[0].note), dire(c));
  const d = o.etapes(p, m, 5, [nuit(27_000, 'Loin')]); verifier('abri trop loin : le plus proche est nommé, ou l’étape est dite longue', tient(d) && d.every((x, i) => i === d.length - 1 || x.note !== ''), dire(d));
  verifier('assez court : une étape, sans note', o.etapes(p, m, 16, [nuit(20_000, 'A')]).map((x) => x.note).join('/') === ''); verifier('heures absurdes', tient(o.etapes(p, m, 0, [])) && tient(o.etapes(p, m, NaN, [])) && o.etapes(faire([]), o.mesurer(faire([]), H), 5, []).length === 0);
  const [e, t] = chrono(() => o.etapes(p, m, 5, Array.from({ length: 400 }, (_, i) => nuit(150 * i, 'n' + i)))); verifier('400 abris', tient(e), `${t.toFixed(1)} ms`);
}

function vitesse(o: OutilsParcours) {
  console.log('\n100 000 points'); const hz = hasard(9), L: string[] = []; for (let i = 0; i < 100_000; i++) { const [lon, lat] = toWgs84(450_000 + 1.1 * i + hz(), 6.2e6 + 3000 * Math.sin(i / 4000) + hz()); L.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${(1500 + 500 * Math.sin(i / 3000)).toFixed(1)}</ele><time>2026-07-14T08:00:00Z</time><extensions><hr>120</hr></extensions></trkpt>`); }
  const t = `<gpx><trk><trkseg>${L.join('\n')}</trkseg></trk></gpx>`, [P, a] = chrono(() => o.lire(t, 'long.gpx')), [m, b] = chrono(() => o.mesurer(P[0], H)), [, c] = chrono(() => o.gpx(P[0], m, new Date())), [u, d] = chrono(() => o.lien(P[0])), [, e] = chrono(() => o.etapes(P[0], m, 6, []));
  verifier('fluide', a < 1500 && b < 100, `${(t.length / 1e6).toFixed(0)} Mo ; lire ${a.toFixed(0)} ms (${P[0].ligne.length / 3} points gardés), mesurer ${b.toFixed(0)}, écrire ${c.toFixed(0)}, lien ${d.toFixed(0)} (${u?.length ?? 'trop long'}), étapes ${e.toFixed(0)}`); verifier('la longueur tient', Math.abs(cumuler(P[0].ligne).at(-1)! / 1000 - m.longueur / 1000) < 1e-6, `${(m.longueur / 1000).toFixed(1)} km`);
}

export async function essayer(x: Entrees): Promise<boolean> {
  const o = creerOutils({ hauteur: () => null }); lecture(o); const P = mesures(o, x); await fichiers(o, P, x); await altitudes(); decoupage(o); vitesse(o); await essayerReseau(x, P);
  console.log(bon ? '\nTout est bon.' : '\nIL Y A DES ÉCHECS.'); return bon;
}
