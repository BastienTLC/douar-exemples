// Randonnée : un lecteur de traces GPX sur la carte 3D Douar, et un traceur d'itinéraire aimanté sur
// les chemins de l'IGN.
//
// Ce que l'exemple prend au SDK :
//   - DouarMap.create(...)                   la carte : relief LiDAR HD, photo aérienne, noms des sommets
//   - parseGeoFile(texte)                    lit un GPX, un KML ou un GeoJSON (dans trace.ts)
//   - map.addSource / addLayer / setData     le tracé, drapé sur le relief
//   - map.flyTo(...)                         cadre la trace, va au point cliqué sur le profil
//   - map.on('hover' | 'click')              le point du terrain sous la souris (Lambert 93, altitude)
//   - map.project([x, y, z])                 où poser une étiquette HTML sur la carte
//   - map.groundHeight(x, y)                 l'altitude du sol déjà chargé
//   - map.jumpTo(...)                        la caméra qui survole le parcours
//   - addSearchControl(map)                  la recherche d'un lieu
// Et à l'API HTTP : les tronçons de la BD TOPO (chemins.ts), pour l'aimant.

import { addSearchControl, apiClient, DouarMap, PRESETS, toWgs84, UnsupportedError, type Hit } from '@parcelx/douar';
import { Chemins, type Accroche, type P3 } from './chemins';
import { Profil } from './profil';
// La trace de démonstration : du pic d'Ardiden à la brèche de Roland, par le Vignemale.
import DEMO from './traces/pyrenees.gpx?url';
import { classeDePente, completerAltitudes, creerTrace, ecrireGpx, heures, km, lireFichier, mesurer, metres, nomDeFichier, penteA, PENTES, pointA, type Mesure, type Repere, type Trace } from './trace';

// ---------------------------------------------------------------- réglages
const API_URL: string | undefined = import.meta.env.VITE_DOUAR_API;
const API_KEY: string = import.meta.env.VITE_DOUAR_KEY_RANDONNEE || import.meta.env.VITE_DOUAR_KEY || '';

const VIF = '#ff2e88', PALE = '#ffc2dc';
const AIMANT_PX = 24;                   // l'aimant attrape un chemin à cette distance du pointeur, à l'écran
const FONDS = {
  photo: { colorMode: 'ortho', contours: false },
  // Teintes d'altitude, ombrage et courbes de niveau tous les 20 m, comme une carte de montagne.
  relief: { colorMode: 'shaded', contours: true, contourInterval: 20 },
} as const;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const attente = $('attente'), attenteTexte = $('attente-texte');
const params = new URLSearchParams(location.search);

/** La page hôte (le site Douar affiche l'exemple dans un cadre) apprend que l'exemple est prêt, ou pourquoi il ne l'est pas. */
function prevenir(etat: 'pret' | 'erreur', message?: string) {
  if (window.parent !== window) window.parent.postMessage({ source: 'douar-exemple', exemple: 'randonnee', etat, message }, '*');
}

// ---------------------------------------------------------------- état
let map: DouarMap;
let chemins: Chemins;
let profil: Profil;
let traces: Trace[] = [];
let reperes: Repere[] = [];
let courante = 0;
let mesure: Mesure = mesurer(creerTrace('', []));
let parPente = false;

/** Un point posé par le traceur, et le tronçon qui le relie au suivant. */
interface Pose { x: number; y: number; z: number; accroche: Accroche | null; rayon: number; aRevoir: boolean }
interface Troncon { points: P3[]; libre: boolean; aRevoir: boolean; sonde: boolean }
const brouillon = { actif: false, indice: -1, poses: [] as Pose[], troncons: [] as Troncon[], historique: [] as Pose[][], aimant: true };

const trace = () => traces[courante];

// ---------------------------------------------------------------- épingles : du HTML posé sur la carte
interface Epingle { el: HTMLElement; pos: P3 }
const epingles = new Set<Epingle>();
const calque = $('epingles');

function epingler(contenu: HTMLElement, pos: P3): Epingle {
  const el = document.createElement('div');
  el.className = 'epingle';
  el.append(contenu);
  calque.append(el);
  const e = { el, pos };
  epingles.add(e);
  return e;
}
function retirer(e: Epingle | null) { if (e) { e.el.remove(); epingles.delete(e); } }
function element(classe: string, texte = ''): HTMLElement {
  const el = document.createElement('div');
  el.className = classe; el.textContent = texte;
  return el;
}
/** Replace chaque épingle sur son point : à chaque image de la carte. */
function placer() {
  for (const e of epingles) {
    const [x, y, z] = e.pos;
    // Sur le sol tel que la carte le dessine ; à défaut, à l'altitude connue du point.
    const p = map.project([x, y, map.groundHeight(x, y) ?? (Number.isNaN(z) ? (Number.isFinite(mesure.zMin) ? mesure.zMin : 0) : z)]);
    e.el.style.display = p ? '' : 'none';
    if (p) e.el.style.transform = `translate(${p[0].toFixed(1)}px, ${p[1].toFixed(1)}px)`;
  }
}

let bouts: Epingle[] = [];        // départ, arrivée, repères du fichier
let poignees: Epingle[] = [];     // points du traceur
let curseur: Epingle | null = null;
let viseur: Epingle | null = null;

function montrerCurseur(s: number | null) {
  const t = trace();
  if (s === null || !t || t.x.length < 2) { retirer(curseur); curseur = null; return; }
  const p = pointA(t, mesure, s);
  if (curseur) curseur.pos = [p.x, p.y, p.z]; else curseur = epingler(element('curseur'), [p.x, p.y, p.z]);
  placer();
}

// ---------------------------------------------------------------- le tracé sur la carte
type Coords = [number, number][];
const ligne = (coordonnees: Coords[], proprietes: Record<string, unknown> = {}) => ({ type: 'Feature' as const, properties: proprietes, geometry: { type: 'MultiLineString' as const, coordinates: coordonnees } });
const collection = (features: ReturnType<typeof ligne>[]) => ({ type: 'FeatureCollection' as const, features });

/** La trace courante, découpée en morceaux de même couleur : classe de pente, sur chemin ou à main levée. */
function morceaux(t: Trace, m: Mesure) {
  const par = new Map<string, Coords[]>();
  let cle = '', enCours: Coords = [];
  for (let i = 0; i < t.x.length - 1; i++) {
    const k = `${classeDePente(penteA(t, m, i))}/${t.libre?.[i] ?? 0}`;
    if (k !== cle) {
      cle = k; enCours = [[t.x[i], t.y[i]]];
      const liste = par.get(k);
      if (liste) liste.push(enCours); else par.set(k, [enCours]);
    }
    enCours.push([t.x[i + 1], t.y[i + 1]]);
  }
  return collection([...par].map(([k, lignes]) => ligne(lignes, { pente: Number(k.split('/')[0]), libre: k.endsWith('/1') })));
}

function couleurDuTrace() {
  map.setPaintProperty('trace', 'line-color', parPente
    ? ['match', ['get', 'pente'], ...PENTES.flatMap((p, k) => [k, p.couleur]), VIF]
    : ['case', ['get', 'libre'], PALE, VIF]);
}

function installerCouches() {
  const vide = collection([]);
  for (const id of ['chemins', 'autres', 'trace', 'apercu']) map.addSource(id, { type: 'geojson', data: vide, crs: 'EPSG:2154' });
  // Le réseau des chemins, montré pendant qu'on trace : on voit où l'aimant peut accrocher.
  map.addLayer({ id: 'chemins', type: 'line', source: 'chemins', drape: 'ground', interactive: false, layout: { visibility: 'none' },
    paint: { 'line-color': ['match', ['get', 'nature'], 8, '#ffffff', 7, '#ffe9a8', '#c9d3d8'], 'line-width': ['match', ['get', 'nature'], 8, 1.6, 7, 1.8, 1.4], 'line-opacity': 0.85 } });
  // Les autres traces du fichier, en retrait ; un clic dessus les choisit.
  map.addLayer({ id: 'autres-bord', type: 'line', source: 'autres', drape: 'ground', interactive: false, paint: { 'line-color': '#16221b', 'line-width': 5, 'line-opacity': 0.45 } });
  map.addLayer({ id: 'autres', type: 'line', source: 'autres', drape: 'ground', paint: { 'line-color': '#ffffff', 'line-width': 2.5 } });
  // La trace courante : un liseré blanc, puis sa couleur. Elle passe aussi sur les arbres : en forêt, on la suit encore.
  map.addLayer({ id: 'trace-bord', type: 'line', source: 'trace', drape: 'all', interactive: false, paint: { 'line-color': '#ffffff', 'line-width': 8 } });
  map.addLayer({ id: 'trace', type: 'line', source: 'trace', drape: 'all', interactive: false, paint: { 'line-width': 4.5 } });
  // Le tronçon que poserait un clic, sous le pointeur du traceur.
  map.addLayer({ id: 'apercu', type: 'line', source: 'apercu', drape: 'ground', interactive: false, paint: { 'line-color': VIF, 'line-width': 3, 'line-opacity': 0.75 } });
  couleurDuTrace();
}

// ---------------------------------------------------------------- affichage de la trace courante
function ecrireFiche() {
  const t = trace(), ok = !!t && t.x.length > 1;
  $('c-distance').textContent = ok ? km(mesure.longueur) : '–';
  $('c-duree').textContent = ok ? heures(mesure.duree) : '–';
  $('c-monte').textContent = ok && Number.isFinite(mesure.zMin) ? `+${metres(mesure.monte)}` : '–';
  $('c-descend').textContent = ok && Number.isFinite(mesure.zMin) ? `−${metres(mesure.descend)}` : '–';
  $('c-haut').textContent = ok ? metres(mesure.zMax) : '–';
  $('c-bas').textContent = ok ? metres(mesure.zMin) : '–';
  const note = $('note'), horsChemin = t?.libre?.some((l) => l === 1);
  const mots = [
    ok && !mesure.complete && (cherche.has(t) ? 'Altitudes en cours de lecture…' : 'Des altitudes manquent (hors de France, ou service de l’IGN saturé) : dénivelé partiel.'),
    ok && horsChemin && 'En rose pâle : hors des chemins connus.',
  ].filter(Boolean);
  note.hidden = !mots.length; note.textContent = mots.join(' ');
  $<HTMLButtonElement>('exporter').disabled = !ok;
  $<HTMLButtonElement>('survol').disabled = !ok;
  const vide = $('profil-vide');
  vide.hidden = ok && Number.isFinite(mesure.zMin);
  vide.textContent = brouillon.actif && !ok ? 'Cliquez sur la carte pour poser le départ, puis les points de passage : le tracé suit les chemins.' : ok ? 'Lecture des altitudes…' : '';
}

/** Redessine tout ce qui dépend de la trace courante : lignes, épingles, fiche, profil. */
function afficher() {
  const t = trace();
  mesure = mesurer(t);
  void map.getSource('trace')!.setData(morceaux(t, mesure));
  void map.getSource('autres')!.setData(collection(traces.flatMap((autre, i) => (i === courante || autre.x.length < 2 ? [] : [ligne([Array.from(autre.x, (x, k) => [x, autre.y[k]] as [number, number])], { indice: i })]))));
  bouts.forEach(retirer);
  bouts = [];
  const n = t.x.length;
  if (n > 1 && !brouillon.actif) {
    bouts.push(epingler(element('pastille pastille--depart', 'D'), [t.x[0], t.y[0], t.z[0]]));
    bouts.push(epingler(element('pastille pastille--arrivee', 'A'), [t.x[n - 1], t.y[n - 1], t.z[n - 1]]));
  }
  for (const r of reperes.slice(0, 40)) if (r.nom) bouts.push(epingler(element('repere', r.nom), [r.x, r.y, r.z]));
  montrerCurseur(null);
  profil.definir(t, mesure);
  ecrireFiche();
  placer();
  altitudes(t);
}

/** Les altitudes qui manquent à une trace se lisent en tâche de fond ; la fiche et le profil suivent. */
const cherche = new WeakSet<Trace>(), cherchees = new WeakSet<Trace>();
function altitudes(t: Trace) {
  // Une fois par trace : ce qui manque encore après (hors de France) manquera toujours. Le brouillon du
  // traceur lit les siennes tronçon par tronçon (`sonder`).
  if (cherchees.has(t) || t === traces[brouillon.indice] || !t.z.some(Number.isNaN)) return;
  cherchees.add(t); cherche.add(t);
  void completerAltitudes(t, (x, y) => map.groundHeight(x, y)).then(() => {
    cherche.delete(t);
    if (t === trace()) afficher();
  });
  ecrireFiche();
}

/** Cadre la trace courante : toute son emprise, vue de trois quarts. */
function cadrer(duree: number) {
  const t = trace();
  if (t.x.length < 2) return Promise.resolve();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < t.x.length; i++) { x0 = Math.min(x0, t.x[i]); x1 = Math.max(x1, t.x[i]); y0 = Math.min(y0, t.y[i]); y1 = Math.max(y1, t.y[i]); }
  const z = Number.isFinite(mesure.zMin) ? (mesure.zMin + mesure.zMax) / 2 : map.groundHeight((x0 + x1) / 2, (y0 + y1) / 2) ?? 1000;
  // Une vue inclinée écrase le nord-sud : il compte moins que l'est-ouest, lui-même rapporté à la forme de la fenêtre.
  const forme = map.canvas.clientWidth / Math.max(1, map.canvas.clientHeight);
  const distance = Math.max(600, Math.max((x1 - x0) / forme, (y1 - y0) * 0.8) * 1.45 + 300);
  return map.flyTo({ target: [(x0 + x1) / 2, (y0 + y1) / 2, z], distance, bearing: 0, pitch: -50, duration: duree });
}

function remplirEtapes() {
  const menu = $<HTMLSelectElement>('etape');
  menu.replaceChildren(...traces.map((t, i) => new Option(t.nom, String(i))));
  menu.value = String(courante);
  menu.hidden = traces.length < 2;
  $<HTMLInputElement>('nom').value = trace()?.nom ?? '';
}

function choisir(i: number, cadre = true) {
  if (brouillon.actif && i !== brouillon.indice) quitterLeTraceur();
  arreterSurvol();
  courante = i;
  remplirEtapes();
  afficher();
  if (cadre) void cadrer(1400);
}

function ouvrir(texte: string, nomFichier: string, etape = 0) {
  const lu = lireFichier(texte, nomFichier);
  quitterLeTraceur();
  traces = lu.traces; reperes = lu.reperes;
  brouillon.indice = -1; brouillon.poses = []; brouillon.troncons = []; brouillon.historique = [];
  choisir(Math.min(Math.max(0, etape), traces.length - 1));
}

// ---------------------------------------------------------------- le traceur
/** Rayon de l'aimant, en mètres, au point pointé : quelques pixels à l'écran. */
function rayonAimant(pos: P3): number {
  const c = map.camera, d = Math.hypot(pos[0] - c.pos[0], pos[1] - c.pos[1], pos[2] - c.pos[2]);
  const fov = c.fovY > 3 ? (c.fovY * Math.PI) / 180 : c.fovY;
  return Math.min(300, Math.max(8, ((2 * d * Math.tan(fov / 2)) / Math.max(1, map.canvas.clientHeight)) * AIMANT_PX));
}

/** Un point posé là où l'on pointe : sur le chemin le plus proche si l'aimant en trouve un. */
function poser(pos: P3, aimant: boolean): Pose {
  const rayon = rayonAimant(pos);
  void chemins.demander(pos[0] - rayon - 250, pos[1] - rayon - 250, pos[0] + rayon + 250, pos[1] + rayon + 250, 9);
  const a = aimant ? chemins.reseau.accrocher(pos[0], pos[1], rayon) : null;
  // Pas de chemin, mais les tuiles du coin ne sont pas encore arrivées : le point sera accroché à leur arrivée.
  const aRevoir = aimant && !a && !chemins.couvre(pos[0] - rayon, pos[1] - rayon, pos[0] + rayon, pos[1] + rayon);
  return a ? { x: a.x, y: a.y, z: a.z, accroche: a, rayon, aRevoir: false } : { x: pos[0], y: pos[1], z: pos[2], accroche: null, rayon, aRevoir };
}

/** Le tronçon entre deux points : par les chemins s'ils y sont tous deux, tout droit sinon. */
function relier(a: Pose, b: Pose): Troncon {
  if (a.accroche && b.accroche) {
    const marge = 400, x0 = Math.min(a.x, b.x) - marge, y0 = Math.min(a.y, b.y) - marge, x1 = Math.max(a.x, b.x) + marge, y1 = Math.max(a.y, b.y) + marge;
    const chemin = chemins.reseau.itineraire(a.accroche, b.accroche);
    if (chemin) return { points: chemin, libre: false, aRevoir: false, sonde: true };
    // Rien ne les relie encore : peut-être les tuiles entre les deux manquent-elles.
    const couvert = chemins.couvre(x0, y0, x1, y1);
    if (!couvert) void chemins.demander(x0, y0, x1, y1, 100);
    return { points: toutDroit(a, b), libre: true, aRevoir: !couvert, sonde: false };
  }
  return { points: toutDroit(a, b), libre: true, aRevoir: a.aRevoir || b.aRevoir, sonde: false };
}

/** Une ligne droite, avec un point tous les 25 m : leur altitude se lira dans le relief. */
function toutDroit(a: Pose, b: Pose): P3[] {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 25)), out: P3[] = [];
  for (let k = 0; k <= n; k++) out.push([a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n, k === 0 ? a.z : k === n ? b.z : NaN]);
  return out;
}

/** Les altitudes d'un tronçon tracé à main levée : gardées avec lui, d'une retouche à l'autre. */
function sonder(tr: Troncon) {
  if (tr.sonde) return;
  tr.sonde = true;
  const t: Trace = { nom: '', x: Float64Array.from(tr.points, (p) => p[0]), y: Float64Array.from(tr.points, (p) => p[1]), z: Float64Array.from(tr.points, (p) => p[2]) };
  void completerAltitudes(t, (x, y) => map.groundHeight(x, y)).then(() => {
    tr.points.forEach((p, i) => { p[2] = t.z[i]; });
    if (brouillon.troncons.includes(tr)) reconstruire();
  });
}

/** Refait la trace du brouillon à partir de ses points et de ses tronçons. */
function reconstruire() {
  const { poses, troncons } = brouillon;
  const points: P3[] = [], libres: boolean[] = [];
  troncons.forEach((tr, k) => {
    tr.points.forEach((p, i) => { if (k && i === 0) return; points.push(p); libres.push(tr.libre); });
    if (tr.libre) sonder(tr);
  });
  if (!troncons.length && poses.length) points.push([poses[0].x, poses[0].y, poses[0].z]);
  libres.shift();   // un drapeau par segment : le premier point n'en ouvre pas
  const ancienne = traces[brouillon.indice];
  traces[brouillon.indice] = creerTrace(ancienne?.nom ?? 'Mon itinéraire', points, [...libres, false]);
  poignees.forEach(retirer);
  poignees = poses.map((p, i) => {
    const el = element(`pastille pastille--point${p.accroche ? '' : ' libre'}`, i === 0 ? 'D' : String(i));
    el.title = 'Glisser pour déplacer · double-clic pour retirer';
    saisir(el, i);
    return epingler(el, [p.x, p.y, p.z]);
  });
  for (const id of ['annuler', 'effacer']) $<HTMLButtonElement>(id).disabled = !poses.length;
  for (const id of ['boucler', 'retour']) $<HTMLButtonElement>(id).disabled = poses.length < 2;
  if (courante === brouillon.indice) afficher();
}

function memoriser() {
  brouillon.historique.push(brouillon.poses.slice());
  if (brouillon.historique.length > 200) brouillon.historique.shift();
}
function relierTout() {
  const { poses } = brouillon;
  brouillon.troncons = poses.slice(1).map((p, i) => relier(poses[i], p));
  reconstruire();
}
function ajouter(pose: Pose) {
  memoriser();
  const { poses, troncons } = brouillon;
  if (poses.length) troncons.push(relier(poses[poses.length - 1], pose));
  poses.push(pose);
  reconstruire();
}
function annuler() {
  const avant = brouillon.historique.pop();
  if (!avant) return;
  brouillon.poses = avant;
  relierTout();
}
function boucler() {
  const { poses } = brouillon;
  if (poses.length > 1) ajouter({ ...poses[0] });
}
function allerRetour() {
  const { poses } = brouillon;
  if (poses.length < 2) return;
  memoriser();
  brouillon.poses = [...poses, ...poses.slice(0, -1).reverse().map((p) => ({ ...p }))];
  relierTout();
}
function effacer() {
  if (!brouillon.poses.length) return;
  memoriser();
  brouillon.poses = [];
  relierTout();
}

/** Glisser un point du tracé : il suit le pointeur (et l'aimant), ses deux tronçons sont refaits. */
function saisir(el: HTMLElement, i: number) {
  let bouge = false, attend = false;
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    el.setPointerCapture(e.pointerId);
    bouge = false;
  });
  el.addEventListener('pointermove', (e) => {
    if (!el.hasPointerCapture(e.pointerId) || attend) return;
    attend = true;
    const cadre = map.canvas.getBoundingClientRect();
    void map.pick(e.clientX - cadre.left, e.clientY - cadre.top).then((hit) => {
      attend = false;
      if (!hit || !el.hasPointerCapture(e.pointerId)) return;
      if (!bouge) { memoriser(); bouge = true; }
      const { poses, troncons } = brouillon, pose = poser(hit.pos, brouillon.aimant && !e.altKey);
      poses[i] = pose;
      if (i > 0) troncons[i - 1] = relier(poses[i - 1], pose);
      if (i < poses.length - 1) troncons[i] = relier(pose, poses[i + 1]);
      // Pendant le geste : la ligne et la poignée seulement, le reste au lâcher.
      const points = troncons.flatMap((tr) => tr.points.map((p) => [p[0], p[1]] as [number, number]));
      void map.getSource('trace')!.setData(collection([ligne([points], { pente: 0, libre: false })]));
      poignees[i].pos = [pose.x, pose.y, pose.z];
      placer();
    });
  });
  const lacher = (e: PointerEvent) => { if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId); if (bouge) reconstruire(); };
  el.addEventListener('pointerup', lacher);
  el.addEventListener('pointercancel', lacher);
  el.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    memoriser();
    brouillon.poses = brouillon.poses.filter((_, k) => k !== i);
    relierTout();
  });
}

/** Sous le pointeur du traceur : le point qu'un clic poserait, et le tronçon qui y mènerait. */
let pointe: Hit | null = null, apercuPrevu = false, alt = false;
function apercu() {
  apercuPrevu = false;
  if (!brouillon.actif || !pointe) {
    retirer(viseur); viseur = null;
    void map.getSource('apercu')!.setData(collection([]));
    return;
  }
  const pose = poser(pointe.pos, brouillon.aimant && !alt), pos: P3 = [pose.x, pose.y, pose.z];
  if (viseur) viseur.pos = pos; else viseur = epingler(element('viseur'), pos);
  viseur.el.firstElementChild!.classList.toggle('libre', !pose.accroche);
  const dernier = brouillon.poses[brouillon.poses.length - 1];
  const chemin = dernier?.accroche && pose.accroche ? chemins.reseau.itineraire(dernier.accroche, pose.accroche) : null;
  const points = chemin ?? (dernier ? [[dernier.x, dernier.y, dernier.z], pos] : []);
  void map.getSource('apercu')!.setData(collection(points.length ? [ligne([points.map((p) => [p[0], p[1]] as [number, number])])] : []));
  placer();
}
function prevoirApercu() { if (!apercuPrevu) { apercuPrevu = true; requestAnimationFrame(apercu); } }

/** À chaque tuile de chemins reçue : le réseau dessiné, les points et les tronçons qui l'attendaient. */
let reseauPrevu = 0;
function reseauChange() {
  clearTimeout(reseauPrevu);
  reseauPrevu = window.setTimeout(() => {
    const etat = $('etat-chemins');
    etat.textContent = chemins.erreur ?? (chemins.attente ? `Lecture des chemins… (${chemins.attente} tuile${chemins.attente > 1 ? 's' : ''} ; un lieu jamais visité demande jusqu'à une minute)` : '');
    if (!brouillon.actif) return;
    const parNature = new Map<number, Coords[]>();
    for (const lignes of chemins.lignes.values()) for (const l of lignes) {
      const liste = parNature.get(l.nature);
      if (liste) liste.push(l.points); else parNature.set(l.nature, [l.points]);
    }
    void map.getSource('chemins')!.setData(collection([...parNature].map(([nature, lignes]) => ligne(lignes, { nature }))));
    const { poses, troncons } = brouillon;
    let change = false;
    poses.forEach((p, i) => {
      if (!p.aRevoir) return;
      const a = chemins.reseau.accrocher(p.x, p.y, p.rayon);
      if (a) { poses[i] = { ...p, x: a.x, y: a.y, z: a.z, accroche: a, aRevoir: false }; change = true; }
      else if (chemins.couvre(p.x - p.rayon, p.y - p.rayon, p.x + p.rayon, p.y + p.rayon)) p.aRevoir = false;
    });
    if (change) { relierTout(); return; }
    troncons.forEach((tr, i) => {
      if (!tr.aRevoir) return;
      const neuf = relier(poses[i], poses[i + 1]);
      if (!neuf.libre || !neuf.aRevoir) { troncons[i] = neuf; change = true; }
    });
    if (change) reconstruire();
    prevoirApercu();
  }, 250);
}

function ouvrirLeTraceur() {
  arreterSurvol();
  if (brouillon.indice < 0) {
    brouillon.indice = traces.length;
    traces.push(creerTrace('Mon itinéraire', []));
  }
  brouillon.actif = true;
  courante = brouillon.indice;
  remplirEtapes();
  $('outils').hidden = false;
  $('tracer').setAttribute('aria-pressed', 'true');
  $('carte').classList.add('trace');
  map.setLayoutProperty('chemins', 'visibility', 'visible');
  // Les chemins autour de ce qu'on regarde.
  const c = map.center?.pos ?? map.camera.pos;
  void chemins.demander(c[0] - 750, c[1] - 750, c[0] + 750, c[1] + 750, 16);
  reconstruire();
  reseauChange();
}
function quitterLeTraceur() {
  if (!brouillon.actif) return;
  brouillon.actif = false;
  $('outils').hidden = true;
  $('tracer').setAttribute('aria-pressed', 'false');
  $('carte').classList.remove('trace');
  map.setLayoutProperty('chemins', 'visibility', 'none');
  poignees.forEach(retirer);
  poignees = [];
  pointe = null;
  apercu();
  // Un brouillon vide ne reste pas dans la liste.
  if (traces[brouillon.indice]?.x.length < 2 && traces.length > 1) {
    traces.splice(brouillon.indice, 1);
    brouillon.indice = -1; brouillon.poses = []; brouillon.troncons = []; brouillon.historique = [];
    courante = Math.min(courante, traces.length - 1);
  }
  remplirEtapes();
  afficher();
}

// ---------------------------------------------------------------- le survol du parcours
const vol = { actif: false, s: 0, cap: 0, quand: 0, image: 0 };

function survoler(quand: number) {
  if (!vol.actif) return;
  const t = trace(), dt = Math.min(0.1, (quand - vol.quand) / 1000);
  vol.quand = quand;
  // Quelques minutes pour le parcours entier : assez lent pour que le relief ait le temps d'arriver.
  vol.s += dt * Math.min(120, Math.max(30, mesure.longueur / 180));
  if (vol.s >= mesure.longueur) { arreterSurvol(); return; }
  const ici = pointA(t, mesure, vol.s), devant = pointA(t, mesure, Math.min(mesure.longueur, vol.s + 400));
  // La caméra regarde vers l'avant du parcours ; son cap tourne en douceur dans les lacets.
  const cap = (Math.atan2(devant.x - ici.x, devant.y - ici.y) * 180) / Math.PI;
  const ecart = ((cap - vol.cap + 540) % 360) - 180;
  vol.cap += ecart * Math.min(1, dt * 0.9);
  const z = Number.isNaN(ici.z) ? map.groundHeight(ici.x, ici.y) ?? mesure.zMin : ici.z;
  map.jumpTo({ target: [ici.x, ici.y, z], distance: 1300, bearing: vol.cap, pitch: -30 });
  profil.curseur(vol.s);
  montrerCurseur(vol.s);
  vol.image = requestAnimationFrame(survoler);
}
function lancerSurvol() {
  const t = trace();
  if (!t || t.x.length < 2) return;
  quitterLeTraceur();
  const debut = pointA(t, mesure, 0), devant = pointA(t, mesure, Math.min(mesure.longueur, 250));
  Object.assign(vol, { actif: true, s: 0, cap: (Math.atan2(devant.x - debut.x, devant.y - debut.y) * 180) / Math.PI, quand: performance.now() });
  $('survol').setAttribute('aria-pressed', 'true');
  $('survol').textContent = 'Arrêter';
  vol.image = requestAnimationFrame(survoler);
}
function arreterSurvol() {
  if (!vol.actif) return;
  vol.actif = false;
  cancelAnimationFrame(vol.image);
  $('survol').setAttribute('aria-pressed', 'false');
  $('survol').textContent = 'Survoler';
}

// ---------------------------------------------------------------- la carte pointe la trace
/** La distance, le long de la trace courante, du point le plus proche de `pos` ; `null` s'il est loin. */
function distanceSousLePointeur(pos: P3): number | null {
  const t = trace();
  if (!t || t.x.length < 2) return null;
  let meilleur = rayonAimant(pos), s: number | null = null;
  for (let i = 0; i < t.x.length - 1; i++) {
    const ux = t.x[i + 1] - t.x[i], uy = t.y[i + 1] - t.y[i], l2 = ux * ux + uy * uy;
    const u = l2 ? Math.min(1, Math.max(0, ((pos[0] - t.x[i]) * ux + (pos[1] - t.y[i]) * uy) / l2)) : 0;
    const d = Math.hypot(t.x[i] + ux * u - pos[0], t.y[i] + uy * u - pos[1]);
    if (d < meilleur) { meilleur = d; s = mesure.d[i] + Math.sqrt(l2) * u; }
  }
  return s;
}

// ---------------------------------------------------------------- démarrage
async function demarrer() {
  // La trace d'abord : elle dit où ouvrir la carte. `?gpx=` : l'adresse d'un autre fichier.
  const adresse = params.get('gpx') ?? DEMO;
  let lu: ReturnType<typeof lireFichier>;
  try {
    const r = await fetch(adresse);
    if (!r.ok) throw new Error(`Le fichier a répondu ${r.status}.`);
    lu = lireFichier(await r.text(), adresse);
  } catch (e) {
    attenteTexte.textContent = `La trace n'a pas pu être lue. ${e instanceof Error ? e.message : ''}`;
    prevenir('erreur', attenteTexte.textContent);
    return;
  }
  traces = lu.traces; reperes = lu.reperes;
  // Par défaut l'étape de la brèche de Roland, la dernière du fichier de démonstration.
  courante = Math.min(traces.length - 1, Math.max(0, Number(params.get('etape') ?? (adresse === DEMO ? 4 : 1)) - 1));
  const t = trace(), milieu = t.x.length >> 1;

  try {
    map = await DouarMap.create({
      container: 'carte', apiUrl: API_URL, accessKey: API_KEY,
      center: toWgs84(t.x[milieu], t.y[milieu]), elevation: 1500, distance: 9000, bearing: 0, pitch: -42,
      theme: 'light',
      settings: {
        ...PRESETS.lod1, ...FONDS.photo,
        // Les sentiers et les chemins se dessinent aussi, pas seulement les routes.
        roads: 'mesh', roadNatures: ['motorway', 'dual', 'single', 'ramp', 'roundabout', 'gravel', 'track', 'path', 'cycleway', 'stairs'],
        labels: '2d', labelKinds: ['city', 'hamlet', 'relief', 'water', 'nature', 'poi'],
        appearFx: 'none', budgetMB: 512,
      },
    });
  } catch (e) {
    attenteTexte.textContent = e instanceof UnsupportedError
      ? 'Cette carte demande WebGPU : Chrome ou Edge 113+, Safari 26+, Firefox 141+.'
      : `La carte n'a pas pu démarrer. ${e instanceof Error ? e.message : ''}`;
    prevenir('erreur', attenteTexte.textContent);
    return;
  }
  map.on('error', (e) => { attenteTexte.textContent = e.message; attente.classList.remove('finie'); prevenir('erreur', e.message); });

  chemins = new Chemins(apiClient(API_URL, API_KEY));
  chemins.surChangement = reseauChange;
  profil = new Profil($<HTMLCanvasElement>('profil'), {
    survol: (s) => { if (!vol.actif) montrerCurseur(s); },
    clic: (s) => {
      arreterSurvol();
      const p = pointA(trace(), mesure, s);
      void map.flyTo({ target: [p.x, p.y, Number.isNaN(p.z) ? mesure.zMin : p.z], distance: 900, pitch: -30, duration: 1200 });
    },
  });
  installerCouches();
  map.on('render', placer);
  addSearchControl(map, { position: 'top-right', placeholder: 'Aller à un lieu, un sommet…', flyOptions: { distance: 3500, pitch: -40 } });

  // La carte : le pointeur montre un point de la trace (ou le prochain point du traceur), un clic le pose.
  map.on('hover', (hit) => {
    if (brouillon.actif) { pointe = hit; prevoirApercu(); return; }
    if (vol.actif) return;
    const s = hit ? distanceSousLePointeur(hit.pos) : null;
    profil.curseur(s);
    montrerCurseur(s);
  });
  map.on('click', (hit) => {
    if (!hit) return;
    if (brouillon.actif) { ajouter(poser(hit.pos, brouillon.aimant && !alt)); prevoirApercu(); return; }
    const indice = hit.geojson?.layer === 'autres' ? Number(hit.geojson.properties.indice) : NaN;
    if (Number.isInteger(indice)) choisir(indice, false);
  });
  // Un geste sur la carte rend la main pendant le survol.
  map.canvas.addEventListener('pointerdown', arreterSurvol);
  map.canvas.addEventListener('wheel', arreterSurvol, { passive: true });

  brancher();
  remplirEtapes();
  afficher();
  await cadrer(0);
  // La carte est prête quand elle a fini de charger ce qu'elle voit ; pas plus de 8 s d'attente.
  await Promise.race([new Promise((ok) => map.on('idle', ok)), new Promise((ok) => setTimeout(ok, 8000))]);
  attente.classList.add('finie');
  prevenir('pret');
  Object.assign(window, { douar: { map, chemins, brouillon } });
}

/** Les boutons, le clavier, le dépôt d'un fichier. */
function brancher() {
  $<HTMLSelectElement>('etape').addEventListener('change', (e) => choisir(Number((e.target as HTMLSelectElement).value)));
  $<HTMLInputElement>('nom').addEventListener('change', (e) => {
    trace().nom = (e.target as HTMLInputElement).value.trim() || 'Trace';
    remplirEtapes();
  });
  $('plier').addEventListener('click', () => {
    const pliee = $('fiche').classList.toggle('pliee');
    $('plier').textContent = pliee ? '+' : '–';
    $('plier').setAttribute('aria-expanded', String(!pliee));
  });

  // Sur un téléphone la fiche s'ouvre repliée : la carte d'abord.
  if (matchMedia('(max-width: 720px)').matches) $('plier').click();

  // Un fichier : par le bouton, ou déposé sur la page.
  const fichier = $<HTMLInputElement>('fichier');
  const lire = async (f: File) => {
    try { ouvrir(await f.text(), f.name); }
    catch (e) { const note = $('note'); note.hidden = false; note.textContent = e instanceof Error ? e.message : 'Fichier illisible.'; }
  };
  $('ouvrir').addEventListener('click', () => fichier.click());
  fichier.addEventListener('change', () => { if (fichier.files?.[0]) void lire(fichier.files[0]); fichier.value = ''; });
  const depot = $('depot');
  let dedans = 0;
  window.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { dedans++; depot.hidden = false; } });
  window.addEventListener('dragleave', () => { if (--dedans <= 0) { dedans = 0; depot.hidden = true; } });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dedans = 0; depot.hidden = true;
    if (e.dataTransfer?.files[0]) void lire(e.dataTransfer.files[0]);
  });

  $('exporter').addEventListener('click', () => {
    const t = trace(), lien = document.createElement('a');
    const points: Repere[] = t === traces[brouillon.indice]
      ? brouillon.poses.map((p, i, tous) => ({ nom: i === 0 ? 'Départ' : i === tous.length - 1 ? 'Arrivée' : `Point ${i}`, x: p.x, y: p.y, z: p.z }))
      : reperes;
    lien.href = URL.createObjectURL(new Blob([ecrireGpx(t, mesure, points)], { type: 'application/gpx+xml' }));
    lien.download = nomDeFichier(t.nom);
    lien.click();
    setTimeout(() => URL.revokeObjectURL(lien.href), 1000);
  });

  $('tracer').addEventListener('click', () => (brouillon.actif ? quitterLeTraceur() : ouvrirLeTraceur()));
  $('terminer').addEventListener('click', quitterLeTraceur);
  $('annuler').addEventListener('click', annuler);
  $('boucler').addEventListener('click', boucler);
  $('retour').addEventListener('click', allerRetour);
  $('effacer').addEventListener('click', effacer);
  $<HTMLInputElement>('aimant').addEventListener('change', (e) => { brouillon.aimant = (e.target as HTMLInputElement).checked; prevoirApercu(); });
  $('survol').addEventListener('click', () => (vol.actif ? arreterSurvol() : lancerSurvol()));

  for (const bouton of $('fond').querySelectorAll('button')) bouton.addEventListener('click', () => {
    const fond = bouton.dataset.fond as keyof typeof FONDS;
    map.set(FONDS[fond]);
    // Sur la photo le tracé a un liseré clair, sur le relief aux teintes claires un liseré sombre.
    map.setPaintProperty('trace-bord', 'line-color', fond === 'photo' ? '#ffffff' : '#16221b');
    for (const b of $('fond').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === bouton));
  });
  const legende = $('legende');
  legende.replaceChildren(...PENTES.map((p) => { const li = document.createElement('li'); li.style.borderTopColor = p.couleur; li.textContent = p.nom.replace('moins de ', '< ').replace('plus de ', '> ').replace(' à ', '–'); return li; }));
  $<HTMLInputElement>('pente').addEventListener('change', (e) => {
    parPente = (e.target as HTMLInputElement).checked;
    legende.hidden = !parPente;
    couleurDuTrace();
  });

  // Clavier : Alt suspend l'aimant le temps d'un point, Ctrl + Z annule, Échap termine.
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Alt') { alt = true; prevoirApercu(); }
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && brouillon.actif) { e.preventDefault(); annuler(); }
    if (e.key === 'Escape') { if (vol.actif) arreterSurvol(); else quitterLeTraceur(); }
  });
  window.addEventListener('keyup', (e) => { if (e.key === 'Alt') { alt = false; prevoirApercu(); } });
  window.addEventListener('blur', () => { alt = false; });
}

void demarrer();
