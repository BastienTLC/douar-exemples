// Archéologie : chercher des mottes, des enceintes et des tumulus sous la forêt, depuis le navigateur.
//
//   terrain.ts     le sol nu (MNT LiDAR HD) d'un carré : à 1 m pour chercher, à 0,5 m pour un site ;
//   moteur.ts      la détection, répartie entre plusieurs fils (ouvrier.ts, detecteur.ts) : rien ne part sur un serveur ;
//   sources.ts     le croisement avec les sites recensés, les noms de lieux et les cartes anciennes ;
//   ici            la carte et l'interface.
//
// Ce que l'exemple prend au SDK :
//   - DouarMap.create(...)              la carte : la forêt en points LiDAR, le sol en maillage
//   - map.set({ vegetation })           retirer les arbres
//   - map.setShader('terrain', …)       le relief en or et bleu : ce qui dépasse, ce qui creuse
//   - map.toCanvas()                    la forêt, photographiée pour se dissoudre au-dessus du sol nu
//   - map.addSource / addLayer          le tour des formes trouvées, drapé sur le relief
//   - map.flyTo, map.project            aller voir une piste, poser son numéro
//   - fetchTerrain(api, { bounds })     les altitudes du sol nu, sur lesquelles tout se calcule
//   - addSearchControl(map)             la recherche d'un lieu

import { addSearchControl, apiClient, DouarMap, toWgs84, UnsupportedError, type Settings } from '@parcelx/douar';
import { boucher, reliefLocal } from './detecteur';
import { analyser } from './moteur';
import { croiser, imageIgn, pister, type Piste } from './sources';
import { carreAutour, lireSol, type Carre, type Pas } from './terrain';

const API_URL: string | undefined = import.meta.env.VITE_DOUAR_API;
const API_KEY: string = import.meta.env.VITE_DOUAR_KEY_ARCHEOLOGIE || import.meta.env.VITE_DOUAR_KEY || '';

/** Des ouvrages connus et recensés par l'IGN, sous les arbres : de quoi juger l'outil (Lambert 93). */
const LIEUX: { nom: string; x: number; y: number; cote: 1000 | 2000 }[] = [
  { nom: 'Le Camp Romain, forêt de Rambouillet (78)', x: 616372, y: 6849337, cote: 1000 },
  { nom: 'Deux enceintes à Saint-Léger-en-Yvelines (78)', x: 612450, y: 6850940, cote: 2000 },
  { nom: 'Camp de César, Belforêt-en-Perche (61)', x: 515018, y: 6812212, cote: 1000 },
  { nom: 'Ancien camp romain, Loubajac (65)', x: 447466, y: 6231654, cote: 1000 },
  { nom: 'Le Camp Romain, Villiers-le-Duc (21)', x: 831885, y: 6747167, cote: 1000 },
];

// Un téléphone n'a pas la mémoire d'un ordinateur : même finesse, mais moins de tuiles gardées et 2 pixels par point.
const TACTILE = matchMedia('(pointer: coarse)').matches;
// Rien que du LiDAR : ni eau, ni routes, ni volumes de bâtiments. Chaque tuile de 500 m de ces couches demande
// plusieurs requêtes à l'IGN (BD TOPO, modèles de surface) la première fois, pour un décor qu'on ne regarde pas.
// Et pas d'horizon : ce qui est tout entier dans la brume n'est ni demandé, ni dessiné. La portée est de 600 m
// (`viewDistance`), ou d'une fois et demie la hauteur de la caméra : vu de haut, juste de quoi tenir le carré.
const COMMUN: Partial<Settings> = {
  terrain: 'mesh', roads: 'hidden', water: 'hidden', labels: 'hidden',
  appearFx: 'none', adaptive: false, budgetMB: TACTILE ? 512 : 1536, maxDpr: TACTILE ? 2 : 3, edl: false,
  fog: 0, distanceFog: true, viewDistance: 600, viewHeight: 1.5, fogDepth: 0.25,
  skyColor: '#04090c', fogColor: '#04090c', orthoVivid: 0.2,
};
// Le plus fin que Douar sache servir : le relief jusqu'à 0,5 m, et de près tous les points (voir `finesse`).
// Les bâtiments sont dans le nuage de points de la forêt, déjà chargé ; le sol nu s'en passe.
const VUES: Record<'foret' | 'sol', Partial<Settings>> = {
  foret: { vegetation: 'points', buildings: 'points', colorMode: 'ortho', edl: true, edlStrength: 0.4, exposure: 1.75 },
  sol: { vegetation: 'hidden', buildings: 'hidden', colorMode: 'shaded', edl: false, exposure: 1 },
};

/**
 * Le sol nu : une lumière rasante de deux côtés, et la courbure du relief en couleur (or : une crête, bleu :
 * un creux). La courbure est la divergence de la normale, lue sur les pixels voisins.
 */
const SOL = /* wgsl */ `
fn surface(s: Surface) -> vec3f {
  // De loin, une maille du relief couvre plusieurs mètres et lisse les talus : on accentue d'autant.
  let loin = clamp(s.depth / 260.0, 1.0, 4.5);
  let n = normalize(vec3f(s.normal.xy * (1.0 + 0.45 * (loin - 1.0)), s.normal.z));
  let ax = dpdx(s.position.xy); let ay = dpdy(s.position.xy);
  let nx = dpdx(n.xy); let ny = dpdy(n.xy);
  let det = ax.x * ay.y - ax.y * ay.x;
  let inv = select(0.0, 1.0 / det, abs(det) > 1e-9);
  let courbe = (nx.x * ay.y - ny.x * ax.y - nx.y * ay.x + ny.y * ax.x) * inv;
  let k = clamp(courbe * 3.2 * sqrt(loin), -1.0, 1.0);
  let l1 = max(dot(n, normalize(vec3f(-0.7, 0.6, 0.42))), 0.0);
  let l2 = max(dot(n, normalize(vec3f(0.6, 0.55, 0.6))), 0.0);
  let plat = 0.42 / length(vec3f(0.7, 0.6, 0.42));
  let jour = 0.5 + 1.15 * (l1 - plat) + 0.3 * (l2 - 0.59);
  let base = vec3f(0.60, 0.575, 0.53) * clamp(jour + 0.32, 0.06, 1.7);
  let teinte = select(vec3f(0.10, 0.17, 0.34), vec3f(1.0, 0.76, 0.36), k > 0.0);
  return mix(base, teinte * (0.45 + 0.7 * jour), abs(k) * 0.72);
}`;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const attente = $('attente'), attenteTexte = $('attente-texte'), etat = $('etat');
const calme = matchMedia('(prefers-reduced-motion: reduce)').matches;

/** La page hôte (le site Douar affiche l'exemple dans un cadre) apprend que l'exemple est prêt, ou pourquoi il ne l'est pas. */
function prevenir(statut: 'pret' | 'erreur', message?: string) {
  if (window.parent !== window) window.parent.postMessage({ source: 'douar-exemple', exemple: 'archeologie', etat: statut, message }, '*');
}

// ---------------------------------------------------------------- état
let map: DouarMap;
let vue: 'foret' | 'sol' = 'foret';
let cote: 1000 | 2000 = 1000;
let pistes: Piste[] = [];
let ouverte = 0;
let enCours: AbortController | null = null;
/** Le relief local du dernier carré cherché : les vignettes y sont découpées. */
let releve: { c: Carre; relief: Float32Array } | null = null;

/** Sous cette distance (m), la forêt montre tous ses points ; au-dessus, un sur quatre suffit à l'œil. */
const PRES = 500;
/**
 * La qualité de la vue. Le sol nu reste au plus fin : son relief est déjà lu pour la recherche. La forêt vue de
 * haut demanderait en `ultra` bien plus de tuiles de points, chacune lue à l'IGN la première fois.
 */
function finesse(v: 'foret' | 'sol', distance: number): Partial<Settings> {
  return { quality: v === 'sol' || distance < PRES ? 'ultra' : 'high' };
}
/** La qualité suit la caméra ; un peu de jeu autour du seuil, pour ne pas hésiter. */
function suivre() {
  const { quality } = finesse(vue, map.controls.focusDist * (map.settings.quality === 'ultra' ? 0.85 : 1));
  if (quality !== map.settings.quality) map.set({ quality });
}

const attendre = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
/**
 * Ce qui fait la vue (le relief ; avec la forêt, aussi les arbres et la photo) est presque tout chargé.
 * L'événement `idle` du SDK attend tout, jusqu'au bâti de l'horizon : ici, seul compte ce qu'on va montrer.
 */
function prete(v: 'foret' | 'sol'): boolean {
  const p = map.progress.layers;
  return p.terrain.wanted > 0 && (v === 'sol' ? ['terrain'] as const : ['terrain', 'points', 'imagery'] as const)
    .every((k) => p[k].loaded + p[k].failed >= 0.96 * p[k].wanted);
}
/** Attend que la vue soit prête, `max` ms au plus. */
async function complete(v: 'foret' | 'sol', max: number) {
  const fin = performance.now() + max;
  await attendre(400);   // la carte a demandé ses tuiles
  while (performance.now() < fin && !prete(v)) await attendre(120);
}

// ---------------------------------------------------------------- forêt ou sol nu
async function montrer(v: 'foret' | 'sol', fondu = true) {
  if (v === vue) return;
  vue = v;
  for (const b of document.querySelectorAll<HTMLButtonElement>('#vue button')) b.setAttribute('aria-pressed', String(b.dataset.vue === v));
  // Une vue à moitié chargée ferait une image trouée : on passe alors sans effet.
  const image = fondu && !calme && prete(v === 'sol' ? 'foret' : 'sol') ? await map.toCanvas().catch(() => null) : null;
  if (vue !== v) return;
  const dissoudre = image && poserVoile(image);
  map.set({ ...VUES[v], ...finesse(v, map.controls.focusDist) });
  await map.setShader('terrain', v === 'sol' ? SOL : null);
  tracer();
  if (dissoudre) { await complete(v, 15000); await dissoudre(); }
}

/** Pose l'image de la vue par-dessus la carte ; la fonction rendue l'efface grain par grain, du centre vers les bords. */
function poserVoile(image: HTMLCanvasElement): () => Promise<void> {
  const voile = $<HTMLCanvasElement>('voile'), ctx = voile.getContext('2d')!;
  const W = (voile.width = image.width), H = (voile.height = image.height), G = Math.round((2.5 * W) / map.canvas.clientWidth);
  ctx.drawImage(image, 0, 0);
  voile.style.display = 'block';
  const large = Math.ceil(W / G), haut = Math.ceil(H / G), n = large * haut, quand = new Float32Array(n);
  // Le centre de l'onde : la piste ouverte, sinon le milieu de la carte.
  const p = pistes.find((q) => q.id === ouverte), e = p && map.project([p.x, p.y, map.groundHeight(p.x, p.y) ?? 0]);
  const k = W / map.canvas.clientWidth, cx = (e ? e[0] * k : W / 2) / G, cy = (e ? e[1] * k : H / 2) / G;
  const loin = Math.hypot(Math.max(cx, large - cx), Math.max(cy, haut - cy));
  for (let j = 0; j < haut; j++) for (let i = 0; i < large; i++) quand[j * large + i] = (Math.hypot(i - cx, (j - cy) * 1.5) / (loin * 1.2)) * 0.75 + Math.random() ** 2 * 0.25;
  const ordre = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => quand[a] - quand[b]);
  const mien = (jeton = Symbol());
  return () => new Promise((ok) => {
    const t0 = performance.now(), duree = 1700;
    let fait = 0;
    const image = (t: number) => {
      if (mien !== jeton) { ok(); return; }
      const u = Math.min(1, (t - t0) / duree), front = u * u * (3 - 2 * u);
      while (fait < n && quand[ordre[fait]] <= front) { const q = ordre[fait++]; ctx.clearRect((q % large) * G, Math.floor(q / large) * G, G, G); }
      if (u < 1 && fait < n) requestAnimationFrame(image);
      else { voile.style.display = 'none'; ok(); }
    };
    requestAnimationFrame(image);
  });
}
let jeton = Symbol();
/** Un geste pendant l'effet : le voile est une image fixe, il s'en va aussitôt. */
function leverVoile() { jeton = Symbol(); $('voile').style.display = 'none'; }

// ---------------------------------------------------------------- le tracé et les numéros
const COULEUR = { connu: '#bcf053', autre: '#ffb547' };

function tracer() {
  const anneau = (points: [number, number][], properties: Record<string, unknown>) => ({
    type: 'Feature' as const, properties, geometry: { type: 'LineString' as const, coordinates: [...points, points[0]] },
  });
  const f = pistes.map((p) => anneau(p.contour, { id: p.id, couleur: p.connu ? COULEUR.connu : COULEUR.autre, large: p.id === ouverte ? 2.5 : 1.5, force: !ouverte || p.id === ouverte ? 1 : 0.45 }));
  if (releve) {
    const { x0, y0, cote: d } = releve.c;
    f.push(anneau([[x0, y0], [x0 + d, y0], [x0 + d, y0 + d], [x0, y0 + d]], { id: 0, couleur: '#ebeff2', large: 1, force: 0.6 }));
  }
  const data = { type: 'FeatureCollection' as const, features: f };
  const source = map.getSource('pistes');
  if (source) source.setData(data);
  else {
    map.addSource('pistes', { type: 'geojson', data, crs: 'EPSG:2154' });
    map.addLayer({ id: 'pistes', type: 'line', source: 'pistes', interactive: false, paint: { 'line-color': ['get', 'couleur'], 'line-width': ['get', 'large'], 'line-opacity': ['get', 'force'] } });
  }
}

const numeros = new Map<number, HTMLElement>();
function placer() {
  for (const p of pistes) {
    const el = numeros.get(p.id);
    if (!el) continue;
    // Au bord nord du tour, pour laisser voir la forme.
    const haut = p.contour.reduce((m, q) => (q[1] > m[1] ? q : m));
    const e = map.project([haut[0], haut[1], (map.groundHeight(haut[0], haut[1]) ?? 0) + 2]);
    el.style.display = e ? '' : 'none';
    if (e) el.style.transform = `translate(${e[0].toFixed(1)}px, ${e[1].toFixed(1)}px)`;
  }
}

// ---------------------------------------------------------------- la recherche
async function chercher(x: number, y: number) {
  enCours?.abort();
  const ici = (enCours = new AbortController()), signal = ici.signal;
  const c = carreAutour(x, y, cote), api = apiClient(API_URL, API_KEY);
  pistes = []; ouverte = 0; releve = { c, relief: new Float32Array(0) };
  lister(); tracer();
  const barre = $('avance-barre'), avancer = (v: number) => { barre.style.transform = `scaleX(${v})`; };
  $('avance').hidden = false; avancer(0.02);
  $('chercher').textContent = 'Arrêter';
  etat.textContent = 'Lecture du sol sous les arbres…';
  // Une zone que personne n'a encore regardée vient de l'IGN : mieux vaut le dire que laisser croire à une panne.
  const lent = setTimeout(() => { if (!signal.aborted) etat.textContent = 'Lecture du sol sous les arbres… Première visite de cette zone : une minute environ.'; }, 8000);
  try {
    const croisement = croiser(c, signal);
    croisement.catch(() => {});
    const sol = await lireSol(api, c, signal, (fait, total) => avancer((0.6 * fait) / total));
    clearTimeout(lent);
    etat.textContent = 'Recherche des formes…';
    const r = await analyser(sol, c.cote, (p) => avancer(0.6 + 0.35 * p), signal);
    if (r.vides > 0.9) throw new Error('Pas de LiDAR HD ici : essayez ailleurs en France.');
    etat.textContent = 'Croisement avec les sites recensés…';
    const ctx = await croisement;
    signal.throwIfAborted();
    releve = { c, relief: r.relief };
    pistes = pister(r.anomalies, c, ctx);
    const connus = pistes.filter((p) => p.connu).length, km = (c.cote / 1000) ** 2;
    etat.textContent = `${km} km² analysé${km > 1 ? 's' : ''} en ${(r.ms / 1000).toFixed(1).replace('.', ',')} s dans la page. `
      + (pistes.length ? `${pistes.length} forme${pistes.length > 1 ? 's' : ''}, dont ${connus} site${connus > 1 ? 's' : ''} recensé${connus > 1 ? 's' : ''}.` : 'Aucune forme fermée assez nette.')
      + (ctx.absentes.length ? ` Sans réponse : ${ctx.absentes.join(', ')}.` : '');
    lister();
    tracer();
    // La forêt a le temps d'être vue avant de disparaître.
    await complete('foret', 20000);
    signal.throwIfAborted();
    await montrer('sol');
  } catch (e) {
    if (signal.aborted) { if (enCours === ici) etat.textContent = 'Recherche arrêtée.'; return; }
    etat.textContent = e instanceof Error ? e.message : 'La recherche a échoué.';
  } finally {
    clearTimeout(lent);
    if (enCours === ici) { enCours = null; $('avance').hidden = true; $('chercher').textContent = 'Chercher ici'; }
  }
}

const emprise = (p: Piste) => Math.max(60, p.diametre * 1.9);

/** Peint le relief local (m, un point tous les `pas` mètres) autour d'une piste, dans les couleurs de la carte. */
function vignette(p: Piste, px: number, { c, relief } = releve!, pas: Pas = 1): HTMLCanvasElement {
  const el = document.createElement('canvas'), n = c.cote / pas;
  el.width = el.height = px;
  const ctx = el.getContext('2d')!, im = ctx.createImageData(px, px), large = emprise(p);
  const lire = (x: number, y: number) => {
    const u = Math.min(n - 1.001, Math.max(0, x / pas - 0.5)), v = Math.min(n - 1.001, Math.max(0, y / pas - 0.5)), i = u | 0, j = v | 0, fu = u - i, fv = v - j, k = j * n + i;
    return (relief[k] * (1 - fu) + relief[k + 1] * fu) * (1 - fv) + (relief[k + n] * (1 - fu) + relief[k + n + 1] * fu) * fv;
  };
  for (let b = 0; b < px; b++) for (let a = 0; a < px; a++) {
    const x = p.x - c.x0 + (a / px - 0.5) * large, y = c.y0 + c.cote - p.y + (b / px - 0.5) * large;
    const h = lire(x, y), pente = ((h - lire(x + pas, y + pas)) * 120) / pas, v = Math.max(-1, Math.min(1, h / 1.8)), k = (b * px + a) * 4;
    im.data[k] = 118 + pente + (v > 0 ? 110 : 85) * v;
    im.data[k + 1] = 114 + pente + (v > 0 ? 75 : 72) * v;
    im.data[k + 2] = 106 + pente + (v > 0 ? 5 : 30) * v;
    im.data[k + 3] = 255;
  }
  ctx.putImageData(im, 0, 0);
  return el;
}

const el = <K extends keyof HTMLElementTagNameMap>(nom: K, classe = '', texte = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(nom);
  if (classe) e.className = classe;
  if (texte) e.textContent = texte;
  return e;
};
const metres = (v: number) => (v < 10 ? v.toFixed(1).replace('.', ',') : String(Math.round(v))) + ' m';

function lister() {
  $('pistes').replaceChildren(...pistes.map((p) => {
    const li = el('li', `piste${p.connu ? ' connu' : ''}`), b = el('button'), t = el('div');
    li.dataset.id = String(p.id);
    b.type = 'button';
    t.append(
      el('b', '', `${p.id}. ${p.connu ? p.connu.nom : p.titre}`),
      el('small', '', `${metres(p.diametre)} de large, ${metres(p.hauteur)} de relief`),
      el('small', 'statut', p.connu ? `Recensé : ${p.connu.genre}` : p.indice ? `Non recensé, près de « ${p.indice.nom} »` : 'Non recensé dans ces bases'),
    );
    b.append(vignette(p, 128), t);
    b.addEventListener('click', () => void ouvrir(p.id));
    li.append(b);
    return li;
  }));
  $('numeros').replaceChildren();
  numeros.clear();
  for (const p of pistes) {
    const n = el('span', `numero${p.connu ? ' connu' : ''}`, String(p.id));
    numeros.set(p.id, n);
    $('numeros').append(n);
  }
  if (map) placer();
}

/** Le même endroit, relu au plus fin (0,5 m) quand on ouvre la piste. */
async function affiner(p: Piste, cadre: HTMLElement) {
  const c = carreAutour(p.x, p.y, Math.ceil((emprise(p) + 125) / 125) * 125, 0.5);
  try {
    const { z } = boucher(await lireSol(apiClient(API_URL, API_KEY), c, new AbortController().signal, () => {}, 0.5), c.cote / 0.5);
    const relief = reliefLocal(z, c.cote / 0.5, c.cote / 0.5, 28);
    cadre.querySelector('canvas')!.replaceWith(vignette(p, Math.round(292 * Math.min(3, Math.max(2, devicePixelRatio))), { c, relief }, 0.5));
    cadre.querySelector('figcaption')!.textContent = `Le sol nu, une mesure tous les 0,5 m (${Math.round(emprise(p))} m de côté)`;
  } catch { /* l'image à 1 m reste */ }
}

function detail(p: Piste): HTMLElement {
  const d = el('div', 'detail'), images = el('div', 'images'), sol = el('figure', 'sol');
  sol.append(vignette(p, 584), el('figcaption', '', 'Le sol nu'));
  void affiner(p, sol);
  const large = Math.max(200, p.diametre * 3);
  for (const [couche, legende, etendue] of [['photo', 'Photo', large], ['etatmajor', 'État-major, XIXᵉ', 1000], ['cassini', 'Cassini, XVIIIᵉ', 3000]] as const) {
    const f = el('figure'), im = el('img');
    im.src = imageIgn(couche, p, etendue); im.alt = legende; im.loading = 'lazy';
    f.append(im, el('figcaption', '', legende));
    images.append(f);
  }
  const mesures = el('div', 'mesures');
  for (const v of [{ nom: 'tour fermé', valeur: p.fermeture }, ...p.vues]) {
    const i = el('i');
    i.style.setProperty('--v', `${Math.round(Math.min(1, v.valeur) * 100)}%`);
    mesures.append(el('span', '', v.nom), i, el('span', '', String(Math.round(Math.min(1, v.valeur) * 100))));
  }
  d.append(el('p', '', `${p.connu ? `${p.titre}. ` : ''}${p.idee}.${p.doute ? ` Attention : ${p.doute}.` : ''}`), sol, images, mesures);
  if (p.connu) {
    const s = el('p', '', `Source : ${p.connu.source}`);
    s.style.marginTop = '10px';
    if (p.connu.lien) { const a = el('a', '', 'voir la fiche'); a.href = p.connu.lien; a.target = '_blank'; a.rel = 'noopener'; s.append(', ', a); }
    d.append(s);
  }
  return d;
}

/** Ouvre une piste : on y va, forêt debout, puis les arbres s'effacent. */
async function ouvrir(id: number) {
  const p = pistes.find((q) => q.id === id);
  if (!p) return;
  const meme = ouverte === id;
  ouverte = meme ? 0 : id;
  for (const li of document.querySelectorAll<HTMLElement>('.piste')) {
    li.querySelector('.detail')?.remove();
    const ici = li.dataset.id === String(ouverte);
    li.classList.toggle('ouverte', ici);
    if (ici) { li.append(detail(p)); li.scrollIntoView({ block: 'nearest' }); }
  }
  leverVoile();
  tracer();
  if (meme) return;
  const petit = matchMedia('(max-width: 720px)').matches, distance = Math.max(130, p.diametre * (petit ? 3.6 : 2.5)), cap = 20;
  // La fiche couvre le bas de la carte sur téléphone, la gauche ailleurs : on vise à côté de la forme, pour qu'elle
  // tombe au milieu de ce qui reste visible (à cette distance, un pixel vaut à peu près 0,93 × distance / hauteur).
  const recul = petit ? 0.24 * distance : 0, cote = petit ? 0 : (167 * 0.93 * distance) / innerHeight;
  const sin = Math.sin((cap * Math.PI) / 180), cos = Math.cos((cap * Math.PI) / 180);
  const vx = p.x - recul * sin - cote * cos, vy = p.y - recul * cos + cote * sin;
  const vol = map.flyTo({ target: [vx, vy, map.groundHeight(p.x, p.y) ?? (await map.queryElevation(...toWgs84(p.x, p.y)))], distance, bearing: cap, pitch: -42, duration: 1800 });
  await montrer('foret', false);
  await vol;
  await complete('foret', 10000);
  if (ouverte === id) await montrer('sol');
}

// ---------------------------------------------------------------- le bandeau
/** Fermé, il le reste le temps de la visite (le stockage peut être refusé dans un cadre). */
function bandeau() {
  const b = $('bandeau');
  try { if (sessionStorage.getItem('bandeau') === 'ferme') b.hidden = true; } catch { /* il s'affiche */ }
  $('bandeau-fermer').addEventListener('click', () => {
    b.hidden = true;
    leverVoile();   // la carte change de taille : l'image posée dessus ne tomberait plus en face
    try { sessionStorage.setItem('bandeau', 'ferme'); } catch { /* rien à retenir */ }
  });
}

// ---------------------------------------------------------------- départ
/** Montre toute la zone, vue de haut. */
function cadrer(x: number, y: number, z: number, d: number, duree: number) {
  // Un peu à l'ouest : la fiche couvre la gauche de la carte.
  const o = { target: [x - (innerWidth > 720 ? 0.14 * d : 0), y, z] as [number, number, number], distance: d * 1.25, bearing: 0, pitch: -58 };
  if (duree) return map.flyTo({ ...o, duration: duree });
  map.jumpTo(o);
  return Promise.resolve();
}

async function aller(x: number, y: number, duree = 1800) {
  leverVoile();
  const z = await map.queryElevation(...toWgs84(x, y)).catch(() => 100);
  void montrer('foret', false);
  const vol = cadrer(x, y, z, cote, duree);
  await Promise.all([vol, chercher(x, y)]);
}

function choisirCote(v: 1000 | 2000) {
  cote = v;
  for (const b of document.querySelectorAll<HTMLButtonElement>('#cote button')) b.setAttribute('aria-pressed', String(Number(b.dataset.cote) === v));
}

function brancher() {
  const lieux = $<HTMLSelectElement>('lieux');
  lieux.append(new Option('Essayer un lieu connu…', ''), ...LIEUX.map((l, i) => new Option(l.nom, String(i))));
  lieux.addEventListener('change', () => {
    const l = LIEUX[Number(lieux.value)];
    if (!lieux.value || !l) return;
    choisirCote(l.cote);
    void aller(l.x, l.y);
  });
  $('chercher').addEventListener('click', async () => {
    if (enCours) { enCours.abort(); return; }
    lieux.value = '';
    // Le point du sol au milieu de la carte visible.
    const r = map.canvas.getBoundingClientRect(), hit = await map.pick(r.width / 2, r.height / 2);
    if (!hit) { etat.textContent = 'Placez le sol au milieu de la carte, puis relancez.'; return; }
    void aller(hit.pos[0], hit.pos[1], 900);
  });
  for (const b of document.querySelectorAll<HTMLButtonElement>('#cote button')) b.addEventListener('click', () => choisirCote(Number(b.dataset.cote) as 1000 | 2000));
  for (const b of document.querySelectorAll<HTMLButtonElement>('#vue button')) b.addEventListener('click', () => { leverVoile(); void montrer(b.dataset.vue as 'foret' | 'sol'); });
  map.canvas.addEventListener('pointerdown', leverVoile);
  map.canvas.addEventListener('wheel', leverVoile, { passive: true });
}

async function demarrer() {
  const q = new URLSearchParams(location.search), l = LIEUX[Math.min(LIEUX.length - 1, Math.max(0, Number(q.get('lieu')) || 0))];
  try {
    map = await DouarMap.create({
      container: 'carte', apiUrl: API_URL, accessKey: API_KEY, theme: 'dark', loader: false,
      center: toWgs84(l.x, l.y), elevation: 150, distance: l.cote * 1.45, bearing: 0, pitch: -52,
      settings: { ...COMMUN, ...VUES.foret, ...finesse('foret', l.cote * 1.45) },
    });
  } catch (e) {
    attenteTexte.textContent = e instanceof UnsupportedError
      ? 'Cette carte demande WebGPU : Chrome ou Edge 113+, Safari 26+, Firefox 141+.'
      : `La carte n’a pas pu démarrer. ${e instanceof Error ? e.message : ''}`;
    prevenir('erreur', attenteTexte.textContent);
    return;
  }
  map.on('error', (e) => { attenteTexte.textContent = e.message; attente.classList.remove('finie'); prevenir('erreur', e.message); });
  map.on('render', placer);
  map.on('render', suivre);
  addSearchControl(map, { position: 'top-right', placeholder: 'Aller à une commune, une forêt…', flyOptions: { distance: 1500, pitch: -52 } });
  brancher();
  $<HTMLSelectElement>('lieux').value = String(LIEUX.indexOf(l));
  choisirCote(l.cote);
  attente.classList.add('finie');
  prevenir('pret');
  Object.assign(window, { douar: { map, get pistes() { return pistes; }, ouvrir, montrer } });
  await aller(l.x, l.y, 0);
}

bandeau();
void demarrer();
