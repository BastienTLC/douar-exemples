// Inondation : régler la pluie, voir où elle ruisselle, où le sol la boit, et quand la rivière déborde.
//   - donnees/   : le lieu (relief LiDAR HD, bâti, nature et texture du sol, lit des rivières), dans un fil à part ;
//   - bassin/    : ce qui tombe en amont et met des heures à venir, les stations de mesure, la pluie dans le temps ;
//   - calcul/    : les équations de Saint-Venant sur le GPU, avec l'infiltration case par case ;
//   - rendu/     : l'eau, la pluie et les courants, dessinés sur la carte avec sa profondeur ;
//   - interface/ : la colonne, la frise, la petite carte du bassin.
// Ce fichier relie le tout : le lieu ouvert, l'heure qui avance, les gestes sur la carte.

import { apiClient, DouarMap, toL93, toWgs84, UnsupportedError, type GeoJSON, type Hit } from '@parcelx/douar';
import { bassinFige, chargerBassin, figer, chargerStations, forcage as forcer } from './bassin';
import { Solveur } from './calcul';
import { chargerAlea, chargerLieu, comparer, type AleaDetaille } from './donnees';
import { Interface, type Outil } from './interface';
import { LIEUX } from './lieux';
import { FLUIDE, ORAGE, PALETTES, Rendu, TOUCHES } from './rendu';
import type { Bassin, Courbe, Exemple, Forcage, Lieu, Ouvrage, Scenario, Station, V2 } from './types';

const API_URL: string | undefined = import.meta.env.VITE_DOUAR_API;
const API_KEY: string = import.meta.env.VITE_DOUAR_KEY_INONDATION || import.meta.env.VITE_DOUAR_KEY || '';
/** À la vitesse ordinaire, tout l'épisode tient en ce temps (s), si la carte graphique suit. */
const SEANCE = 80;
const FINESSES = { rapide: { n: 512, pas: 4 }, fine: { n: 1024, pas: 2 } } as const;
/** Une digue à hauteur d'homme, un fossé de bord de route. */
const DIGUE = { hauteur: 2, largeur: 4 }, FOSSE = { hauteur: 1.5, largeur: 4 };
const NOMS_SOL: Record<number, string> = { 1: 'Bâti', 2: 'Sol tassé', 3: 'Bitume', 4: 'Piscine', 5: 'Sol nu', 6: 'Eau', 8: 'Conifères', 9: 'Feuillus', 10: 'Broussailles', 11: 'Vigne', 12: 'Pelouse', 13: 'Culture', 14: 'Labour', 15: 'Serre', 16: 'Coupe', 18: 'Route' };

const $ = (id: string) => document.getElementById(id)!;
/** Valeur d'une courbe à une heure donnée. */
const lire = (c: Courbe, t: number) => { const u = t / c.pas, i = Math.floor(u), v = c.valeurs; return i < 0 || i >= v.length ? 0 : v[i] + ((v[i + 1] ?? 0) - v[i]) * (u - i); };

/** Embarqué dans une autre page, l'exemple lui dit où il en est. Rien de privé dans ce message. */
function prevenir(etat: 'pret' | 'erreur', message?: string) {
  if (window.parent !== window) window.parent.postMessage({ source: 'douar-exemple', exemple: 'inondation', etat, message }, '*');
}

/** Le scénario d'un lieu cherché : un gros orage sur un sol ordinaire. */
const ORDINAIRE: Scenario = { pluie: { cumul: 100, duree: 6, forme: 'orage' }, humidite: 0.55, reseau: 20, amont: { mode: 'pluie' } };

async function demarrer() {
  const q = new URLSearchParams(location.search), nombre = (cle: string) => { const v = parseFloat(q.get(cle) ?? ''); return Number.isFinite(v) ? v : null; };
  const demande = q.get('lieu')?.split(',').map(Number), libre = demande?.length === 2 && demande.every(Number.isFinite) ? (demande as [number, number]) : null;
  const premier = LIEUX.find((l) => l.id === q.get('exemple')) ?? LIEUX[0];

  let map: DouarMap;
  try {
    map = await DouarMap.create({ container: 'carte', apiUrl: API_URL, accessKey: API_KEY, center: libre ?? premier.centre, ...(libre ? { distance: 900, pitch: -38, bearing: 0 } : premier.camera), style: ORAGE, theme: 'dark', keyboard: false });
  } catch (e) {
    const texte = e instanceof UnsupportedError ? 'Cet exemple demande WebGPU : Chrome ou Edge 113+, Safari 26+, Firefox 141+.' : 'La carte n’a pas pu démarrer.';
    $('attente-texte').textContent = texte; prevenir('erreur', texte);
    return;
  }
  const api = apiClient(API_URL, API_KEY), rendu = new Rendu(map);

  // ------------------------------------------------ l'état
  let lieu: Lieu | null = null, bassin: Bassin | null = null, stations: Station[] = [], alea: AleaDetaille | null = null;
  let solveur: Solveur | null = null, courbes: Forcage | null = null, scenario: Scenario = ORDINAIRE;
  let joue = false, rythme = 1, finesse: keyof typeof FINESSES = q.get('finesse') === 'fine' ? 'fine' : 'rapide';
  let ouvrages: Ouvrage[] = [], trace: Ouvrage | null = null, outil: Outil = 'sonde', point: V2 | null = null;
  let chargement: AbortController | null = null, ouvert: { e: Exemple | null; nom: string; c: [number, number] } | null = null;
  let touches = new Uint8Array(0), nbTouches = 0, essai = 0;

  // ------------------------------------------------ l'interface
  const ui = new Interface(map, LIEUX, {
    lieu: (e) => void ouvrir(e, e.nom, e.centre, true),
    ici: (lon, lat, nom) => void ouvrir(null, nom ?? 'Lieu choisi', [lon, lat], true),
    scenario: (s) => { scenario = s; calculerForcage(); },
    jouer: () => { joue = true; }, pause: () => { joue = false; }, reprendre: () => revenir(),
    rythme: (x) => { rythme = x; },
    vue: (v) => { rendu.vue = v; map.invalidate(); },
    pluie: (v) => { rendu.options.pluie = v; }, courants: (v) => { rendu.options.courants = v; },
    outil: (o) => { outil = o ?? 'sonde'; trace = null; dessinerOuvrages(); },
    effacerOuvrages: () => { ouvrages = []; trace = null; poserOuvrages(); },
    officiel: (v) => { rendu.officiel(v ? masque() : null); if (v) void accorder(); },
    finesse: (f) => { if (f === finesse) return; finesse = f; if (ouvert) void ouvrir(ouvert.e, ouvert.nom, ouvert.c, false, scenario); },
  });
  // La suite de couleurs entière, mais quatre repères au plus : la hauteur se lit sur un corps, la vitesse sur un pas.
  const REPERES = {
    hauteur: { 0.1: ['10 cm', 'cheville'], 0.5: ['50 cm', 'genou'], 1: ['1 m', 'taille'], 2: ['2 m', 'tête'] },
    vitesse: { 0.25: ['1'], 1: ['4', 'à pied'], 2: ['7'], 3: ['11', 'en courant'] },
    sol: { [-1]: ['étanche'], 10: ['sec'], 50: ['à moitié'], 95: ['plein'] },
  } as const;
  const paliers = (v: keyof typeof REPERES) => PALETTES[v].paliers.map((p) => { const [texte, mot] = (REPERES[v] as Record<number, readonly string[]>)[p.valeur] ?? ['']; return { couleur: p.couleur, texte, mot }; });
  ui.legendes({
    hauteur: { titre: PALETTES.hauteur.titre, paliers: paliers('hauteur') },
    vitesse: { titre: `${PALETTES.vitesse.titre}, km/h`, paliers: paliers('vitesse') },
    sol: { titre: PALETTES.sol.titre, paliers: paliers('sol') },
  });

  // ------------------------------------------------ un lieu
  /** Les calculs des lieux quittés : le rendu lit encore leurs textures jusqu'à ce que le lieu suivant soit là. */
  const quittes: Solveur[] = [];
  async function ouvrir(e: Exemple | null, nom: string, c: [number, number], voler: boolean, garder?: Scenario) {
    chargement?.abort();
    const ici = (chargement = new AbortController()), s = ici.signal;
    ouvert = { e, nom, c }; joue = false; essai++;
    if (solveur) quittes.push(solveur);
    solveur = null; lieu = null; bassin = null; stations = []; alea = null; courbes = null; ouvrages = []; trace = null; point = null;
    rendu.officiel(null); rendu.meteo = { intensite: 0, nuages: 0.45, mouille: 0 }; map.removeFeatureState('buildings'); touches = new Uint8Array(0); nbTouches = 0; dessinerOuvrages();
    ui.chargement(nom);
    prevenir('pret');   // le chargement se voit dans la page : celle qui l'embarque n'a plus à s'inquiéter
    // Les limites du lieu quitté retiendraient la caméra en route.
    map.setMaxBounds(null);
    const vue = e?.camera ?? { distance: 900, pitch: -38, bearing: 0 }, vol = voler ? map.flyTo({ center: c, ...vue, duration: 1400 }) : null;
    bouge = false;
    try {
      const l = await chargerLieu(api, { centre: toL93(...c) as V2, ...FINESSES[finesse], signal: s, avancer: (_, p) => { if (!s.aborted) { ui.etape('relief', Math.min(1, p / 0.7)); ui.etape('sol', Math.max(0, (p - 0.5) / 0.5)); } } });
      if (s.aborted) return;
      const calcul = await Solveur.creer(map.renderer.device, l);
      if (s.aborted) { calcul.detruire(); return; }
      ui.etape('relief', 1); ui.etape('sol', 1);
      lieu = l; solveur = calcul;
      void Promise.resolve(vol).then(() => { if (!s.aborted && !bouge && !garder) poserCamera(l, c, vue); });
      const cote = l.grille.n * l.grille.pas, coin = [l.grille.x0 + cote / 2, l.grille.y0 + cote / 2];
      const [o, su] = toWgs84(coin[0] - cote, coin[1] - cote), [es, no] = toWgs84(coin[0] + cote, coin[1] + cote);
      map.setMaxBounds([o, su, es, no], { maxHeight: 6000 });
      rendu.charger(l, calcul.textures);
      for (const q of quittes.splice(0)) q.detruire();
      const moi = essai;
      calcul.surMesures = (m) => { if (moi === essai && solveur === calcul) relever(m); };

      // L'amont arrive ensuite : sans rivière, ou s'il manque, la zone reçoit au moins sa propre pluie.
      if (l.entrees.length) {
        try { bassin = (e && (await bassinFige(e.id, l.entrees, l.grille, s))) ?? await chargerBassin(l.entrees, l.grille, s, (_, p) => { if (!s.aborted) ui.etape('bassin', p); }); ui.etape('bassin', 1); }
        catch (x) { if (s.aborted) return; console.warn(x); l.reserves.push('Le relief en amont n’a pas répondu : la rivière garde son débit ordinaire.'); ui.etape('bassin', 1, true); }
      } else ui.etape('bassin', 1);
      if (s.aborted) return;
      scenario = structuredClone(garder ?? e?.scenario ?? ORDINAIRE);
      if (!garder) for (const [cle, faire] of Object.entries({ cumul: (v: number) => (scenario.pluie.cumul = v), duree: (v: number) => (scenario.pluie.duree = v), humidite: (v: number) => (scenario.humidite = v), reseau: (v: number) => (scenario.reseau = v), debit: (v: number) => (scenario.amont = { mode: 'debit', pointe: v }) })) { const v = nombre(cle); if (v != null && v >= 0) faire(v); }
      ui.lieu(l, { nom, scenario, exemple: e }); ui.bassin(bassin);
      calculerForcage();
      // On peut déjà lancer. Les mesures et la carte officielle viennent ensuite, sans changer un essai en cours.
      await Promise.all([
        l.entrees.length ? chargerStations(l, l.grille, bassin, s).then((r) => { if (s.aborted) return; stations = r; ui.etape('stations', 1); ui.stations(r); if (!joue && !solveur?.mesures()?.temps) calculerForcage(); }, (x) => { if (s.aborted) return; console.warn(x); ui.etape('stations', 1, true); ui.stations([]); }) : ui.etape('stations', 1),
        chargerAlea(l.grille, s).then((r) => { if (s.aborted) return; alea = r; ui.officiel(r && { nom: nomAlea(), accord: null }); }, () => {}),
      ]);
    } catch (x) {
      if (s.aborted) return;
      console.error(x); const texte = x instanceof Error ? x.message : 'Le lieu n’a pas pu être préparé.';
      ui.erreur(texte, () => void ouvrir(e, nom, c, false, garder)); prevenir('erreur', texte);
    }
  }

  /** La carte démarre sans connaître l'altitude : en montagne, la caméra se retrouve sous le sol. Le relief lu la remet à sa place. */
  let bouge = false;
  for (const geste of ['pointerdown', 'wheel', 'keydown']) $('carte').addEventListener(geste, () => (bouge = true), { passive: true, capture: true });
  function poserCamera(l: Lieu, c: [number, number], vue: Exemple['camera']) {
    const g = l.grille, [x, y] = toL93(...c), i = Math.floor((x - g.x0) / g.pas), j = Math.floor((y - g.y0) / g.pas), z = l.sol[j * g.n + i];
    if (!(z > -50)) return;
    // Où l'on devrait être : on ne bouge que si la caméra en est loin.
    const r = Math.PI / 180, plat = vue.distance * Math.cos(vue.pitch * r), p = map.camera.pos;
    const ecart = Math.hypot(p[0] - x + plat * Math.sin(vue.bearing * r), p[1] - y + plat * Math.cos(vue.bearing * r), p[2] - z + vue.distance * Math.sin(vue.pitch * r));
    if (ecart > 60) map.jumpTo({ center: c, elevation: z, ...vue });
  }

  function calculerForcage() {
    if (!lieu || !solveur) return;
    courbes = forcer(lieu, bassin, stations, scenario);
    solveur.forcer(courbes, { humidite: scenario.humidite, reseau: scenario.reseau });
    ui.forcage(courbes);
  }

  /** Heure 0 : la rivière à son débit ordinaire, le sol comme le scénario le veut. */
  function revenir() {
    joue = false; essai++;
    const calcul = solveur; if (!calcul) return;
    const moi = essai;
    calcul.surMesures = (m) => { if (moi === essai && solveur === calcul) relever(m); };
    void calcul.reprendre(); rendu.meteo = { intensite: 0, nuages: 0.45, mouille: 0 };
    map.removeFeatureState('buildings'); touches = new Uint8Array(0); nbTouches = 0;
    if (alea) ui.officiel({ nom: nomAlea(), accord: null });
  }

  // ------------------------------------------------ l'heure avance
  rendu.avantImage = (enc, dt) => {
    if (!solveur || !courbes) return;
    const secondes = joue ? ((courbes.duree * 3600) / SEANCE) * rythme * dt : 0;
    solveur.avancer(enc, { secondesVoulues: secondes, budgetMs: rythme > 1 ? 15 : rendu.options.qualite === 'belle' ? 9 : 11 });
  };

  let accordA = 0, touchesA = 0;
  function relever(m: NonNullable<ReturnType<Solveur['mesures']>>) {
    if (!courbes) return;
    const pluie = lire(courbes.pluie, m.temps), fait = m.temps >= courbes.duree;
    if (joue || fait) rendu.meteo = { intensite: fait ? 0 : pluie, nuages: pluie > 0.5 ? 0.9 : 0.6, mouille: Math.min(1, m.volumes.tombe > 0 ? Math.max(pluie / 5, 0.4) : 0) };
    if (!joue) return;
    ui.mesures(m, nbTouches);
    const t = performance.now();
    if (t - touchesA > 900) { touchesA = t; void marquer(); }
    if (t - accordA > 5000 && alea) { accordA = t; void accorder(); }
    if (point) void sonder();
    if (fait) { joue = false; void Promise.all([marquer(), accorder()]).then(() => { ui.mesures(m, nbTouches); ui.fini(); }); }
  }

  /** Les bâtiments dont le pied est dans l'eau prennent une teinte, d'autant plus forte que l'eau est haute. */
  async function marquer() {
    const calcul = solveur, l = lieu, moi = essai; if (!calcul || !l) return;
    const v = await calcul.touches();
    if (moi !== essai || solveur !== calcul) return;
    let n = 0;
    v.forEach((k, i) => { if (k) n++; if (k && k !== touches[i]) map.setFeatureState('buildings', l.batiments[i].id, { color: TOUCHES[k - 1] }); });
    touches = v.slice(); nbTouches = n;
  }

  // ------------------------------------------------ la carte officielle
  // La crue moyenne (centennale environ) se compare au calcul. Le zonage d'un PPRI est un règlement : il se montre, sans note d'accord.
  const crue = () => alea?.masques.moyen ?? alea?.masques.frequent ?? alea?.masques.extreme ?? null;
  const masque = () => crue() ?? alea?.zonage ?? null, nomAlea = () => (crue() ? alea!.nom : alea!.nomZonage);
  async function accorder() {
    const calcul = solveur, l = lieu, m = crue(), moi = essai; if (!calcul || !l || !m || !alea) return;
    const h = await calcul.hauteursMax();
    if (moi !== essai || solveur !== calcul) return;
    // Les murs sont écartés : la carte officielle couvre les bâtiments, le calcul n'y met jamais d'eau.
    ui.officiel({ nom: alea.nom, accord: calcul.mesures()?.inondeMax ? comparer(h, m, l.lit.map((x, k) => x | l.bati[k])) : null });
  }

  // ------------------------------------------------ les gestes
  async function sonder() {
    const calcul = solveur, l = lieu, p = point; if (!calcul || !l || !p) return;
    if ($('sonde').hidden && sondeOuverte) { point = null; sondeOuverte = false; return; }
    const s = await calcul.sonder(...p);
    if (p !== point || solveur !== calcul) return;
    const g = l.grille, k = Math.floor((p[1] - g.y0) / g.pas) * g.n + Math.floor((p[0] - g.x0) / g.pas);
    ui.sonde(s, s ? { p: [p[0], p[1], l.fond[k] + s.hauteur], sol: NOMS_SOL[l.nature[k]] ?? 'Sol', lit: l.lit[k] === 1 } : undefined);
    sondeOuverte = !!s; if (!s) point = null;
  }
  let sondeOuverte = false;

  map.on('click', (h: Hit | null) => {
    if (!h || !lieu) return;
    const p: V2 = [h.pos[0], h.pos[1]];
    if (outil === 'sonde') { point = p; sondeOuverte = false; void sonder(); return; }
    if (!trace) { trace = { sorte: outil, ligne: [p], ...(outil === 'digue' ? DIGUE : FOSSE) }; dessinerOuvrages(); return; }
    trace.ligne.push(p);
    if (!ouvrages.includes(trace)) ouvrages.push(trace);
    poserOuvrages();
  });

  function poserOuvrages() { solveur?.ouvrages(ouvrages); dessinerOuvrages(); ui.ouvrages(ouvrages.length); }
  function dessinerOuvrages() {
    const liste = trace && !ouvrages.includes(trace) ? [...ouvrages, trace] : ouvrages;
    const data: GeoJSON = { type: 'FeatureCollection', features: liste.map((o) => ({ type: 'Feature', properties: { sorte: o.sorte }, geometry: o.ligne.length > 1 ? { type: 'LineString', coordinates: o.ligne.map((p) => toWgs84(...p) as [number, number]) } : { type: 'Point', coordinates: toWgs84(...o.ligne[0]) as [number, number] } })) };
    const s = map.getSource('ouvrages');
    if (s) { s.setData(data); return; }
    map.addSource('ouvrages', { type: 'geojson', data });
    const couleur = ['match', ['get', 'sorte'], 'digue', '#bcf053', '#ffb020'] as never;
    map.addLayer({ id: 'ouvrages-trait', type: 'line', source: 'ouvrages', paint: { 'line-color': couleur, 'line-width': 4 } });
    map.addLayer({ id: 'ouvrages-points', type: 'circle', source: 'ouvrages', paint: { 'circle-color': couleur, 'circle-radius': 5 } });
  }

  // Une machine modeste passe d'elle-même au rendu léger. La carte ne redessine que si la vue change : on compte donc
  // les vraies images de la page, sur deux secondes, pendant que l'eau coule.
  let images = 0, depuis = performance.now(), lentes = 0;
  const veiller = (t: number) => {
    images++;
    if (t - depuis > 2000) {
      const ips = (images * 1000) / (t - depuis); images = 0; depuis = t;
      lentes = joue && !document.hidden && ips < 22 ? lentes + 1 : 0;
      if (lentes >= 3) { rendu.options.qualite = 'fluide'; map.set(FLUIDE); return; }
    }
    requestAnimationFrame(veiller);
  };
  requestAnimationFrame(veiller);
  map.on('lost', () => { joue = false; ui.erreur('La carte graphique s’est arrêtée. Rechargez la page.'); prevenir('erreur', 'GPU perdu'); });

  if (import.meta.env.DEV) Object.assign(window, { inondation: { map, rendu, ui, get solveur() { return solveur; }, get lieu() { return lieu; }, get bassin() { return bassin; }, get stations() { return stations; }, get courbes() { return courbes; }, get alea() { return alea; }, comparer, figer: () => lieu && bassin && figer(bassin as Parameters<typeof figer>[0], lieu.entrees, lieu.grille) } });
  await ouvrir(libre ? null : premier, libre ? 'Lieu choisi' : premier.nom, libre ?? premier.centre, false);
}

void demarrer();
