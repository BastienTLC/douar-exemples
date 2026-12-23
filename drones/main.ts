// Drones : préparer, simuler et exporter le vol d'un drone autonome sur la carte LiDAR HD de Douar.
//   - monde/        : le LiDAR HD devient un volume de distances aux obstacles, calculé sur le GPU ;
//   - trajectoire/  : une trajectoire sûre y est cherchée, lissée et minutée (dans un fil à part) ;
//   - vol/          : la physique du drone et son pilote automatique ;
//   - rendu/        : tout ce qui se dessine par-dessus la carte, sur le même GPU et avec sa profondeur ;
//   - analyses/     : zones aériennes, réception GNSS, liaison radio, bilan avant vol ;
//   - echange/      : GPX, KML, QGroundControl, ArduPilot, DJI ;
//   - flotte/       : les drones, modélisés en code.
// Ce fichier relie le tout : l'état de la page, les gestes, la boucle d'image.

import { addSearchControl, apiClient, DouarMap, toL93, toWgs84, UnsupportedError, type GeoJSON } from '@parcelx/douar';
import { bilan, gnssLeLong, liaisonLeLong, masqueZones, meilleurPoste, zonesDrones, type Constat, type ZoneDrone } from './analyses';
import { exporter, FORMATS, importer, type Import } from './echange';
import { FLOTTE } from './flotte';
import { hangar } from './interface/hangar';
import { horizon, radar } from './interface/instruments';
import { Marqueurs, type Poignee } from './interface/marqueurs';
import { Minicarte } from './interface/minicarte';
import { Profil } from './interface/profil';
import { duree, metres, nombre } from './interface/toile';
import { chargerMonde, colonne, decouvrir, dedans, distance, hauteur } from './monde';
import { PasseCables } from './rendu/cables';
import { PasseChamp } from './rendu/champ';
import { AtelierDrones, axes, PasseDrones, Vitrine } from './rendu/drone';
import { PasseLidar } from './rendu/lidar';
import { Moteur } from './rendu/moteur';
import { fabriquer, PasseSurprises } from './rendu/surprises';
import { PasseTrace } from './rendu/trace';
import { Volume } from './rendu/volume';
import { PasseReperes, PasseZones } from './rendu/zones';
import { FLUIDE, OPERATION, TERRAIN } from './theme';
import { Planificateur } from './trajectoire';
import { NATURE, type Batiment, type Contraintes, type Drone, type Mission, type Monde, type ObstacleSurprise, type RetourLidar, type Trajectoire, type V2, type V3 } from './types';
import { Vol } from './vol';

const API_URL: string | undefined = import.meta.env.VITE_DOUAR_API;
const API_KEY: string = import.meta.env.VITE_DOUAR_KEY_DRONES || import.meta.env.VITE_DOUAR_KEY || '';
const RESERVE_SORTIE = 24;    // m : on ne pose rien plus près du bord de la zone

type TypeMission = Mission['type'];
type ModeCamera = 'libre' | 'suivre' | 'bord' | 'dessus';
interface Lieu { nom: string; c: [number, number]; mission: TypeMission; drone?: string; cap?: number;
  /** Réglages propres au lieu, et étapes en mètres depuis son centre (départ d'abord). */
  plafond?: number; marge?: number; prudence?: number; etapes?: V2[] }
const LIEUX: Lieu[] = [
  { nom: 'Paris, sous les toits', c: [2.33165, 48.8715], mission: 'trajet', drone: 'm350', plafond: 18, marge: 3, prudence: 0.2, etapes: [[-190, -150], [40, 60], [250, 190]] },
  { nom: 'Serre-Ponçon, 225 kV', c: [6.266, 44.471], mission: 'trajet', drone: 'm350' },
  { nom: 'Paris, façades', c: [2.33165, 48.8715], mission: 'inspection', drone: 'm350' },
  { nom: 'Lyon, colline de Fourvière', c: [4.823, 45.7625], mission: 'releve', drone: 'noa' },
  { nom: 'Quimper, livraison', c: [-4.1027, 47.996], mission: 'trajet', drone: 'cargo' },
];

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const rad = (d: number) => (d * Math.PI) / 180;
const ecart = (a: number, b: number) => ((b - a + 540) % 360) - 180;
const borne = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Embarqué dans une autre page, l'exemple lui dit où il en est. Rien de privé dans ce message. */
function prevenir(etat: 'pret' | 'erreur', message?: string) {
  if (window.parent !== window) window.parent.postMessage({ source: 'douar-exemple', exemple: 'drones', etat, message }, '*');
}

async function demarrer() {
  const q = new URLSearchParams(location.search), demande = q.get('lieu')?.split(',').map(Number);
  let lieu: Lieu = demande?.length === 2 && demande.every(Number.isFinite) ? { nom: 'Lieu choisi', c: demande as [number, number], mission: 'trajet' } : LIEUX[0];
  if (LIEUX[+(q.get('exemple') ?? NaN)]) lieu = LIEUX[+q.get('exemple')!];
  if (q.has('mission')) lieu = { ...lieu, mission: q.get('mission') as TypeMission };

  let map: DouarMap;
  try {
    map = await DouarMap.create({ container: 'carte', apiUrl: API_URL, accessKey: API_KEY, center: lieu.c, distance: 620, pitch: -38, bearing: lieu.cap ?? 20, style: OPERATION, theme: 'dark', keyboard: false });
  } catch (e) {
    const texte = e instanceof UnsupportedError ? 'Cet exemple demande WebGPU : Chrome ou Edge 113+, Safari 26+, Firefox 141+.' : 'La carte n’a pas pu démarrer.';
    $('attente-texte').textContent = texte;
    prevenir('erreur', texte);
    return;
  }
  const api = apiClient(API_URL, API_KEY);

  // ------------------------------------------------ le rendu greffé sur la carte
  const moteur = new Moteur(map), volume = new Volume(moteur.device), atelier = new AtelierDrones(moteur.device, moteur.format, moteur.disposition);
  moteur.nuit = true;
  const champ = new PasseChamp(moteur, volume), zonesP = new PasseZones(moteur), surprisesP = new PasseSurprises(moteur), trace = new PasseTrace(moteur), drones = new PasseDrones(atelier), lidar = new PasseLidar(moteur, volume), cables = new PasseCables(moteur), reperes = new PasseReperes(moteur);
  lidar.options.persistance = 4;   // s : au-delà, le nuage cacherait la rue
  // L'ordre compte : la lumière sur la carte d'abord, les volumes, puis les traits et les points.
  for (const [nom, passe] of Object.entries({ reperes, champ, surprises: surprisesP, cables, trace, drones, lidar, zones: zonesP })) moteur.ajouter(nom, passe);

  // ------------------------------------------------ l'état
  let monde: Monde | null = null, zones: ZoneDrone[] = [];
  let drone: Drone = FLOTTE.find((d) => d.fiche.id === (q.get('drone') ?? lieu.drone)) ?? FLOTTE[0];
  let rotors = drone.construire().rotors;
  let type: TypeMission = lieu.mission;
  let trajectoire: Trajectoire | null = null, vol: Vol | null = null, pilote: V3 | null = null;
  let surprises: ObstacleSurprise[] = [], outil: ObstacleSurprise['sorte'] | null = null, dessin = false;
  let rythme = 1, enPause = false, aLaMain = false, retour: RetourLidar | null = null, neuf = false;
  let modeCamera: ModeCamera = 'libre';
  const touches = new Set<string>();
  const plan = {
    depart: [0, 0] as V2,
    etapes: [] as { x: number; y: number; z?: number }[],
    zone: [] as V2[], releve: { resolution: 2, avant: 0.8, lateral: 0.7, croise: false },
    batiment: null as Batiment | null, inspection: { recul: 10, pasVertical: 6 },
    ligne: [] as V2[], suivi: { hauteur: 25, decalage: 0 },
    fichier: null as Import | null, reparer: true,
    marge: 4, plafond: 120, plancher: 12, vitesse: 10, prudence: 0.4, vent: { vitesse: 3, cap: 250 }, retour: true, eviterZones: true,
  };
  const planif = new Planificateur(), minicarte = new Minicarte($('minicarte') as HTMLCanvasElement), profil = new Profil($('profil') as HTMLCanvasElement, $('bulle')), marqueurs = new Marqueurs(map, $('marqueurs'));

  // ------------------------------------------------ dire où l'on en est
  const etat = (texte: string | null, part = 0, erreur = false) => {
    $('etat').hidden = texte == null;
    $('etat').classList.toggle('erreur', erreur);
    if (texte != null) { $('etat-texte').textContent = texte; $('etat-barre').style.transform = `scaleX(${borne(part, 0, 1)})`; }
  };
  const consigne = (texte: string | null, bouton?: { nom: string; faire: () => void }) => {
    const c = $('consigne');
    c.hidden = !texte; c.textContent = texte ?? '';
    if (bouton) { const b = document.createElement('button'); b.type = 'button'; b.textContent = bouton.nom; b.onclick = bouton.faire; c.append(b); }
  };
  const sol = (x: number, y: number) => (monde ? hauteur(monde.grille, monde.sol, x, y) : map.groundHeight(x, y) ?? 0);
  const auSol = (p: V2): V3 => [p[0], p[1], sol(p[0], p[1])];
  const enDegres = (p: V2) => toWgs84(p[0], p[1]) as [number, number];

  // ------------------------------------------------ un lieu : son volume d'obstacles
  let chargement: AbortController | null = null;
  async function ouvrir(l: Lieu, centre?: V2) {
    chargement?.abort();
    const ici = (chargement = new AbortController()), c = centre ?? (toL93(...l.c) as V2);
    arreter();
    lieu = l; monde = null;
    plan.plafond = l.plafond ?? 120; plan.prudence = l.prudence ?? 0.4; if (l.marge) plan.marge = l.marge;
    majContraintes(); trajectoire = null; zones = []; surprises = [];
    trace.trajectoire(null, plan.marge); champ.trajectoire(null, plan.marge); zonesP.mettre([]); surprisesP.mettre([]); lidar.vider(); lidar.surprises([]); cables.mettre(null);
    drones.poser('drone', null); marqueurs.montrer([]); $('bas').hidden = true; $('constats').innerHTML = '';
    plan.etapes = []; minicarte.vider(); majReglages();
    majActions(); majImprevus();
    void map.flyTo({ center: enDegres(c), distance: 620, pitch: -38, bearing: l.cap ?? 20, duration: 900 });
    try {
      const m = await chargerMonde(api, { centre: c, device: moteur.device, signal: ici.signal, avancer: (t, p) => { if (!ici.signal.aborted) etat(t, p); } });
      if (ici.signal.aborted) return;
      monde = m;
      const g = m.grille;
      moteur.grille = { origine: [g.x0, g.y0, g.z0], taille: [g.nx * g.pas, g.ny * g.pas, g.nz * g.pasZ], pas: g.pas, pasZ: g.pasZ };
      volume.charger(m); cables.mettre(m); planif.charger(m); minicarte.charger(m);
      etat(m.lidar ? null : 'Pas de LiDAR HD ici : arbres et câbles inconnus.', 1);
      missionParDefaut(type, c); couper();
      aCadrer = true;
      calculer();
      zonesDrones({ x0: g.x0, y0: g.y0, cote: g.nx * g.pas }, ici.signal).then((r) => {
        if (ici.signal.aborted || !monde) return;
        zones = r.zones;
        const cx = g.x0 + (g.nx * g.pas) / 2, cy = g.y0 + (g.ny * g.pas) / 2;
        // L'agglomération couvre toute la ville : le bilan la signale, la hachurer cacherait la carte.
        zonesP.mettre(zones.filter((z) => z.sorte !== 'agglomeration').map((z) => ({ anneaux: z.anneaux, plafond: z.plafond, solMoyen: sol(cx, cy) })));
        calculer();
      }, () => {});   // rejet : seulement si l'on a changé de lieu ; une panne se lit dans r.panne et le bilan la dit
    } catch (e) {
      if (ici.signal.aborted) return;
      etat(e instanceof Error ? e.message : 'La zone n’a pas pu être lue.', 0, true);
    }
  }

  /** Le point libre le plus proche : sol nu, à `r` mètres de tout, pour décoller. */
  function clairiere(x: number, y: number, r = 6): V2 {
    const g = monde!.grille;
    let mieux: V2 = [x, y], note = Infinity;
    for (let a = 0; a < 90; a++) for (let d = 0; d < 260; d += 6) {
      const p: V2 = [x + Math.sin(rad(a * 4)) * d, y + Math.cos(rad(a * 4)) * d];
      if (!dedans(g, [...p, 0], RESERVE_SORTIE) || d >= note) break;
      const o = colonne(g, ...p), z = monde!.sol[o];
      if (monde!.nature[o] === NATURE.sol && monde!.dessus[o] - z < 0.8 && distance(g, [...p, z + r + 1]) >= r) { mieux = p; note = d; break; }
    }
    return mieux;
  }

  /** Une mission déjà posée à l'ouverture : on voit tout de suite un vol, puis on le change. */
  function missionParDefaut(t: TypeMission, c?: V2) {
    if (!monde) return;
    const g = monde.grille, o: V2 = c ?? [g.x0 + (g.nx * g.pas) / 2, g.y0 + (g.ny * g.pas) / 2];
    if (c) { const e = lieu.etapes?.[0] ?? [-190, -150]; plan.depart = clairiere(o[0] + e[0], o[1] + e[1]); plan.etapes = []; plan.zone = []; plan.batiment = null; plan.ligne = []; plan.fichier = null; }
    if (t === 'trajet' && !plan.etapes.length) { plan.etapes = (lieu.etapes?.slice(1) ?? [[40, 60], [250, 190]] as V2[]).map(([x, y]) => { const p = clairiere(o[0] + x, o[1] + y); return { x: p[0], y: p[1] }; }); }
    if (t === 'releve' && !plan.zone.length) plan.zone = [[-110, -70], [120, -90], [140, 60], [10, 120], [-120, 70]].map(([x, y]) => [o[0] + x, o[1] + y] as V2);
    if (t === 'inspection' && !plan.batiment) {
      // Le bâtiment le plus haut près du centre.
      const note = (b: Batiment) => { const p = b.polygones[0]; if (!p) return -1; const d = Math.hypot(p.anneau[0][0] - o[0], p.anneau[0][1] - o[1]); return d > 260 ? -1 : Math.max(...b.polygones.map((k) => k.toit - k.sol)) - d * 0.05; };
      choisirBatiment(monde.batiments.reduce<Batiment | null>((a, b) => (note(b) > (a ? note(a) : 0) ? b : a), null));
    }
    if (t === 'suivi' && !plan.ligne.length) plan.ligne = [[-210, -60], [-90, 10], [30, -20], [160, 70], [260, 60]].map(([x, y]) => [o[0] + x, o[1] + y] as V2);
  }

  function choisirBatiment(b: Batiment | null) {
    if (plan.batiment) map.removeFeatureState('buildings', plan.batiment.id);
    plan.batiment = b;
    if (b) map.setFeatureState('buildings', b.id, { highlight: true });
  }

  // ------------------------------------------------ le calcul
  let calcul: AbortController | null = null, attenteCalcul = 0;
  const mission = (): Mission | null => {
    if (type === 'trajet') return plan.etapes.length ? { type, points: plan.etapes } : null;
    if (type === 'releve') return plan.zone.length > 2 && !dessin ? { type, zone: plan.zone, ...plan.releve, angle: 'auto' } : null;
    if (type === 'inspection') return plan.batiment ? { type, batiment: plan.batiment, ...plan.inspection } : null;
    if (type === 'suivi') return plan.ligne.length > 1 && !dessin ? { type, ligne: plan.ligne, ...plan.suivi } : null;
    if (!plan.fichier) return null;
    // Un fichier sans altitudes se suit à hauteur constante.
    return plan.fichier.points.some((p) => !Number.isFinite(p[2])) ? { type: 'suivi', ligne: plan.fichier.points.map((p) => [p[0], p[1]] as V2), ...plan.suivi } : { type: 'importee', points: plan.fichier.points, reparer: plan.reparer };
  };
  const contraintes = (): Contraintes => ({
    marge: plan.marge, plafond: plan.plafond, plancher: plan.plancher, vitesse: Math.min(plan.vitesse, drone.fiche.vitesseMax), vent: plan.vent, prudence: plan.prudence,
    zones: monde && plan.eviterZones && zones.length ? masqueZones(zones, monde.grille, { sol: monde.sol, agglomeration: false }) : null, depart: plan.depart, retour: plan.retour,
  });

  function calculer(delai = 0) {
    clearTimeout(attenteCalcul);
    attenteCalcul = window.setTimeout(async () => {
      calcul?.abort();
      if (!monde || vol) return;
      const m = mission(), ici = (calcul = new AbortController());
      poserMarqueurs(); poserDessins();
      if (!m) { montrerTrajectoire(null); return; }
      try {
        const t = await planif.calculer(m, contraintes(), drone.fiche, { signal: ici.signal });
        if (ici.signal.aborted || vol) return;
        // Rien à voler : on dit pourquoi, au lieu de montrer un vol de zéro mètre.
        if (t.longueur < 1) { montrerTrajectoire(null); etat(t.alertes[t.alertes.length - 1] ?? 'Aucune trajectoire sûre ici.', 0, true); return; }
        montrerTrajectoire(t); etat(null);
      } catch (e) {
        if (ici.signal.aborted) return;
        montrerTrajectoire(null);
        etat(e instanceof Error ? e.message : 'Aucune trajectoire trouvée.', 0, true);
      }
    }, delai);
  }

  /** Amène toute la mission dans l'image, entre les panneaux. */
  let aCadrer = false;
  function cadrer(t: Trajectoire) {
    const xs = t.points.map((p) => p.p[0]), ys = t.points.map((p) => p.p[1]), zs = t.points.map((p) => p.p[2]), a: V3 = [Math.min(...xs), Math.min(...ys), Math.min(...zs)], b: V3 = [Math.max(...xs), Math.max(...ys), Math.max(...zs)];
    // Le cap qui met la plus grande longueur en travers de l'image.
    let cap = lieu.cap ?? 20, mieux = -1;
    if (lieu.cap == null) for (let c = 0; c < 180; c += 15) { const u = t.points.map((p) => p.p[0] * Math.cos(rad(c)) - p.p[1] * Math.sin(rad(c))), l = Math.max(...u) - Math.min(...u); if (l > mieux) { mieux = l; cap = c > 90 ? c - 180 : c; } }
    void map.flyTo({ target: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, a[2] + (b[2] - a[2]) * 0.3], distance: borne(Math.hypot(b[0] - a[0], b[1] - a[1]) * 1.14 + 50, 150, 1100), pitch: -34, bearing: cap, duration: 1400 });
  }
  function montrerTrajectoire(t: Trajectoire | null, revele = true) {
    trajectoire = t;
    if (t && aCadrer && t.longueur) { aCadrer = false; cadrer(t); }
    trace.trajectoire(t, plan.marge); trace.s = 0; champ.trajectoire(t, plan.marge); champ.position(null);
    if (revele) { trace.revelation = champ.revelation = 0; } else { trace.revelation = champ.revelation = 1; }
    minicarte.trajectoire = t; minicarte.marge = plan.marge; minicarte.dessiner();
    $('bas').hidden = !t;
    profil.montrer(t, monde, plan.marge, plan.plafond);
    if (t && !vol) {
      const a = t.points[0], b = t.points.find((p) => Math.hypot(p.p[0] - a.p[0], p.p[1] - a.p[1]) > 4) ?? a;
      drones.poser('drone', { p: posee(plan.depart), cap: (Math.atan2(b.p[0] - a.p[0], b.p[1] - a.p[1]) * 180) / Math.PI, tangage: 0, roulis: 0, regimes: [], sol: sol(...plan.depart) });
    }
    majActions(); majChiffres();
    map.invalidate();
    void verifier();
  }
  /** Le drone posé : ses patins touchent le sol. */
  const posee = (p: V2): V3 => [p[0], p[1], sol(...p) + drone.fiche.hauteur / 2];

  /** Ce que l'on sait du vol avant de partir : GNSS, liaison, règles. */
  let verif = 0;
  async function verifier() {
    const n = ++verif, t = trajectoire, m = monde;
    if (!t || !m) { $('constats').innerHTML = ''; return; }
    const poste = await meilleurPoste(m, plan.depart, t).catch(() => null);
    if (n !== verif) return;
    pilote = poste?.p ?? [plan.depart[0], plan.depart[1], sol(...plan.depart) + 1.7];
    const [g, l, liste] = await Promise.all([gnssLeLong(m, t), liaisonLeLong(m, pilote, t), bilan({ monde: m, trajectoire: t, fiche: drone.fiche, contraintes: contraintes(), zones, pilote })]).catch((e) => { console.error(e); return [null, null, []] as const; });
    if (n !== verif) return;
    profil.bandes = { gnss: g ?? undefined, liaison: l ?? undefined };
    profil.rafraichir();
    minicarte.pilote = pilote; minicarte.dessiner();
    const tout: Constat[] = [...liste, ...t.alertes.map((a): Constat => ({ niveau: 'attention', titre: 'Trajet adapté', detail: a }))];
    if (surprises.length && !drone.fiche.lidar) tout.unshift({ niveau: 'attention', titre: 'Cet appareil n’a pas de LiDAR', detail: 'Il ne verra pas les imprévus que vous avez posés.' });
    montrerConstats(tout);
    poserMarqueurs();
  }

  function montrerConstats(liste: Constat[]) {
    const rang = { bloquant: 0, attention: 1, ok: 2 }, signe = { bloquant: '×', attention: '!', ok: '✓' };
    $('constats').replaceChildren(...[...liste].sort((a, b) => rang[a.niveau] - rang[b.niveau]).map((c) => {
      const li = document.createElement('li'), d = document.createElement('details'), s = document.createElement('summary'), i = document.createElement('i'), n = document.createElement('span'), p = document.createElement('p');
      li.className = `constat ${c.niveau}`; i.textContent = signe[c.niveau]; n.textContent = c.titre; p.textContent = c.detail;
      if (c.source) { const a = document.createElement('a'); a.href = c.source; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Source'; p.append(' ', a); }
      s.append(i, n); d.append(s, p); li.append(d);
      if (c.s != null) s.addEventListener('click', () => { if (trajectoire && !d.open) regarder(profil.indice(c.s!)); });
      return li;
    }));
  }
  /** Amène la caméra sur un point de la trajectoire. */
  function regarder(i: number) { const p = trajectoire!.points[i]; void map.flyTo({ target: p.p, distance: 120, pitch: -28, bearing: p.cap, duration: 700 }); }

  // ------------------------------------------------ ce qui se pose sur la carte
  function poserMarqueurs() {
    if (!monde || vol) { marqueurs.montrer([]); return; }
    const l: Poignee[] = [{ id: 'depart', p: auSol(plan.depart), texte: 'D', classe: 'depart', titre: 'Départ : à glisser', surDeplacer: (p, fini) => { plan.depart = [p[0], p[1]]; if (fini) calculer(); } }];
    const sommets = (pts: V2[], nom: string) => pts.forEach((p, i) => l.push({ id: `${nom}${i}`, p: auSol(p), classe: 'sommet', titre: 'À glisser. Un clic le retire.', surDeplacer: (q, fini) => { pts[i] = [q[0], q[1]]; poserDessins(); if (fini) calculer(); }, surClic: () => { if (pts.length > (nom === 'zone' ? 3 : 2)) { pts.splice(i, 1); calculer(); } } }));
    if (type === 'trajet') plan.etapes.forEach((e, i) => l.push({ id: `etape${i}`, p: [e.x, e.y, monde ? hauteur(monde.grille, monde.dessus, e.x, e.y) : 0], texte: String(i + 1), titre: 'Étape : à glisser', surDeplacer: (p, fini) => { e.x = p[0]; e.y = p[1]; if (fini) calculer(); } }));
    if (type === 'releve') sommets(plan.zone, 'zone');
    if (type === 'suivi') sommets(plan.ligne, 'ligne');
    if (pilote && trajectoire) l.push({ id: 'pilote', p: pilote, texte: 'P', classe: 'pilote', titre: 'Où se tenir pour garder le drone en vue le plus longtemps' });
    marqueurs.montrer(l);
  }

  const VIDE: GeoJSON = { type: 'FeatureCollection', features: [] };
  let couchesPretes = false;
  function poserDessins() {
    if (!couchesPretes) {
      couchesPretes = true;
      map.addSource('emprises', { type: 'geojson', data: VIDE }); map.addSource('dessin', { type: 'geojson', data: VIDE });
      map.addLayer({ id: 'emprises', type: 'fill', source: 'emprises', paint: { 'fill-color': '#57c7ff', 'fill-opacity': 0.035 } });
      map.addLayer({ id: 'dessin-fond', type: 'fill', source: 'dessin', paint: { 'fill-color': '#bcf053', 'fill-opacity': 0.08 } });
      map.addLayer({ id: 'dessin-trait', type: 'line', source: 'dessin', paint: { 'line-color': '#bcf053', 'line-width': 2, 'line-opacity': 0.8 } });
    }
    const pts = (type === 'releve' ? plan.zone : type === 'suivi' ? plan.ligne : []).map(enDegres), ferme = type === 'releve' && pts.length > 2 && !dessin;
    map.getSource('dessin')!.setData(pts.length < 2 ? VIDE : { type: 'Feature', properties: {}, geometry: ferme ? { type: 'Polygon', coordinates: [[...pts, pts[0]]] } : { type: 'LineString', coordinates: pts } });
    const photos = type === 'releve' && couches.emprises && trajectoire ? trajectoire.photos.slice(0, 900) : [];
    map.getSource('emprises')!.setData(photos.length ? { type: 'FeatureCollection', features: photos.map((f) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [[...f.emprise, f.emprise[0]].map((p) => enDegres([p[0], p[1]]))] } })) } : VIDE);
  }

  map.on('click', (hit) => {
    if (!hit || !monde || vol) return;
    const p: V2 = [hit.pos[0], hit.pos[1]];
    if (!dedans(monde.grille, hit.pos, RESERVE_SORTIE)) { etat('Hors de la zone analysée. Cherchez une adresse pour en ouvrir une autre.', 0, true); setTimeout(() => etat(null), 3500); return; }
    if (outil) { ajouterImprevu(fabriquer(outil, auSol(p), map.camera.heading * 180 / Math.PI + 90, `I${Date.now()}`)); choisirOutil(null); return; }
    if (type === 'trajet') { plan.etapes.push({ x: p[0], y: p[1] }); majReglages(); calculer(); }
    else if (type === 'releve' && dessin) { plan.zone.push(p); poserMarqueurs(); poserDessins(); }
    else if (type === 'suivi' && dessin) { plan.ligne.push(p); poserMarqueurs(); poserDessins(); }
    else if (type === 'inspection') {
      const id = hit.features.find((f) => f.layer === 'buildings')?.id, dans = (a: V2[]) => { let k = false; for (let i = 0, j = a.length - 1; i < a.length; j = i++) if (a[i][1] > p[1] !== a[j][1] > p[1] && p[0] < ((a[j][0] - a[i][0]) * (p[1] - a[i][1])) / (a[j][1] - a[i][1]) + a[i][0]) k = !k; return k; };
      const b = monde.batiments.find((x) => x.id === id) ?? monde.batiments.find((x) => x.polygones.some((y) => dans(y.anneau)));
      if (b) { choisirBatiment(b); calculer(); }
    }
  });
  minicarte.surClic = (p) => { if (monde) void map.flyTo({ target: auSol(p), distance: 260, duration: 600 }); };

  // ------------------------------------------------ le panneau de gauche
  const AIDES: Record<TypeMission, string> = {
    trajet: 'Cliquez la carte pour ajouter une étape. Le trajet contourne tout seul les obstacles.',
    releve: 'Des photos régulières au-dessus d’une zone, en suivant le relief.',
    inspection: 'Cliquez un bâtiment : le drone en fait le tour, étage par étage.',
    suivi: 'Une ligne à hauteur constante : route, rivière, ligne électrique.',
    importee: 'Une trace GPS ou une mission existante, vérifiée contre le LiDAR.',
  };
  const curseur = (nom: string, v: number, min: number, max: number, pas: number, dire: (v: number) => string, change: (v: number) => void) => {
    const l = document.createElement('label'), t = document.createElement('span'), o = document.createElement('output'), i = document.createElement('input');
    l.className = 'reglage'; t.textContent = nom; o.textContent = dire(v);
    Object.assign(i, { type: 'range', min: String(min), max: String(max), step: String(pas), value: String(v) });
    i.addEventListener('input', () => { o.textContent = dire(+i.value); change(+i.value); });
    l.append(t, o, i);
    return l;
  };
  const coche = (nom: string, v: boolean, change: (v: boolean) => void) => {
    const l = document.createElement('label'), i = document.createElement('input');
    l.className = 'coche'; l.append(nom, i); i.type = 'checkbox'; i.checked = v;
    i.addEventListener('change', () => change(i.checked));
    return l;
  };
  const ligne = (nom: string, faire: () => void) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'ligne'; b.textContent = nom; b.addEventListener('click', faire); return b; };
  const vite = () => calculer(160);

  function dessiner(quoi: 'zone' | 'ligne') {
    dessin = true; plan[quoi].length = 0; montrerTrajectoire(null); poserMarqueurs(); poserDessins();
    consigne(quoi === 'zone' ? 'Cliquez les coins de la zone' : 'Cliquez les points de la ligne', { nom: 'Terminer', faire: () => { dessin = false; consigne(null); if (plan[quoi].length < (quoi === 'zone' ? 3 : 2)) missionParDefaut(type); calculer(); } });
  }

  function majReglages() {
    document.querySelectorAll<HTMLElement>('#missions button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.mission === type)));
    $('aide').textContent = AIDES[type];
    const r = $('reglages');
    r.replaceChildren();
    if (type === 'trajet') {
      const ol = document.createElement('ol');
      ol.className = 'points';
      plan.etapes.forEach((e, i) => {
        const li = document.createElement('li'), b = document.createElement('b'), n = document.createElement('span'), h = document.createElement('input'), x = document.createElement('button');
        b.textContent = String(i + 1); n.textContent = e.z == null ? 'hauteur calculée' : 'hauteur fixée';
        Object.assign(h, { type: 'number', min: '2', max: '500', placeholder: 'auto', value: e.z == null ? '' : String(Math.round(e.z - sol(e.x, e.y))) });
        h.setAttribute('aria-label', `Hauteur de l’étape ${i + 1} au-dessus du sol, en mètres`);
        h.addEventListener('change', () => { e.z = h.value === '' ? undefined : sol(e.x, e.y) + +h.value; n.textContent = e.z == null ? 'hauteur calculée' : 'hauteur fixée'; calculer(); });
        x.type = 'button'; x.textContent = '×'; x.setAttribute('aria-label', `Retirer l’étape ${i + 1}`);
        x.addEventListener('click', () => { plan.etapes.splice(i, 1); majReglages(); calculer(); });
        li.append(b, n, h, x); ol.append(li);
      });
      r.append(ol);
      if (plan.etapes.length > 1) r.append(ligne('Tout effacer', () => { plan.etapes = []; majReglages(); calculer(); }));
    } else if (type === 'releve') {
      const v = plan.releve;
      r.append(
        curseur('Détail au sol', v.resolution, 0.5, 8, 0.1, (x) => `${nombre(x, 1)} cm/px`, (x) => { v.resolution = x; vite(); }),
        curseur('Recouvrement avant', v.avant, 0.5, 0.9, 0.05, (x) => `${nombre(x * 100)} %`, (x) => { v.avant = x; vite(); }),
        curseur('Recouvrement latéral', v.lateral, 0.4, 0.85, 0.05, (x) => `${nombre(x * 100)} %`, (x) => { v.lateral = x; vite(); }),
        coche('Double passage croisé', v.croise, (x) => { v.croise = x; calculer(); }), ligne('Dessiner une autre zone', () => dessiner('zone')),
      );
    } else if (type === 'inspection') {
      const v = plan.inspection;
      r.append(curseur('Distance au mur', v.recul, 4, 30, 0.5, (x) => `${nombre(x, 1)} m`, (x) => { v.recul = x; vite(); }), curseur('Entre deux tours', v.pasVertical, 2, 15, 0.5, (x) => `${nombre(x, 1)} m`, (x) => { v.pasVertical = x; vite(); }));
    } else {
      const v = plan.suivi, sansZ = plan.fichier?.points.some((p) => !Number.isFinite(p[2]));
      if (type === 'importee') {
        r.append(ligne(plan.fichier ? `${plan.fichier.nom} · changer` : 'Choisir un fichier', () => $('fichier').click()));
        plan.fichier?.avertissements.forEach((a) => { const p = document.createElement('p'); p.className = 'aide'; p.textContent = a; r.append(p); });
        if (plan.fichier && !sansZ) r.append(coche('Réparer les passages dangereux', plan.reparer, (x) => { plan.reparer = x; calculer(); }));
      }
      if (type === 'suivi' || sansZ) r.append(curseur('Hauteur au-dessus de tout', v.hauteur, 5, 100, 1, (x) => `${nombre(x)} m`, (x) => { v.hauteur = x; vite(); }), curseur('Décalage de côté', v.decalage, -40, 40, 1, (x) => `${nombre(x)} m`, (x) => { v.decalage = x; vite(); }));
      if (type === 'suivi') r.append(ligne('Dessiner une autre ligne', () => dessiner('ligne')));
    }
  }

  const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  function majContraintes() {
    const f = drone.fiche, resume = () => ($('resume-contraintes').textContent = `${nombre(plan.marge, 1)} m · ${nombre(plan.plafond)} m · ${nombre(plan.vitesse * 3.6)} km/h`);
    plan.vitesse = borne(plan.vitesse, Math.max(1, f.vitesseMin), f.vitesseMax);
    const suite = () => { resume(); vite(); };
    $('contraintes').replaceChildren(
      curseur('Marge aux obstacles', plan.marge, 1, 20, 0.5, (x) => `${nombre(x, 1)} m`, (x) => { plan.marge = x; suite(); }),
      curseur('Hauteur maxi', plan.plafond, 10, 150, 1, (x) => `${nombre(x)} m`, (x) => { plan.plafond = x; suite(); }),
      curseur('Vitesse', plan.vitesse, Math.max(1, f.vitesseMin), f.vitesseMax, 0.5, (x) => `${nombre(x * 3.6)} km/h`, (x) => { plan.vitesse = x; suite(); }),
      curseur('Prudence', plan.prudence, 0, 1, 0.05, (x) => (x < 0.25 ? 'au plus court' : x < 0.65 ? 'équilibrée' : 'loin de tout'), (x) => { plan.prudence = x; suite(); }),
      curseur('Vent', plan.vent.vitesse, 0, 20, 0.5, (x) => `${nombre(x * 3.6)} km/h`, (x) => { plan.vent = { ...plan.vent, vitesse: x }; suite(); }),
      curseur('Vent venant de', plan.vent.cap, 0, 350, 10, (x) => `${POINTS[Math.round(x / 45) % 8]} ${x}°`, (x) => { plan.vent = { ...plan.vent, cap: x }; suite(); }),
      coche('Revenir au départ', plan.retour, (x) => { plan.retour = x; calculer(); }),
      coche('Éviter les zones interdites, hors agglomération', plan.eviterZones, (x) => { plan.eviterZones = x; calculer(); }),
    );
    resume();
  }

  let nuit = true;
  /** Le style de la carte, allégé tant que l'on ne demande pas le rendu fin : la carte se redessine à chaque image du vol. */
  async function habiller() {
    await map.setStyle(nuit ? OPERATION : TERRAIN);
    if (!couches.fin) map.set(FLUIDE);
    reperes.visible = nuit && couches.reperes;
    moteur.redessiner();
  }
  const couches = { reperes: true, fin: false, zones: true, cables: true, couloir: true, bulle: true, coupe: false, nuage: true, rideau: true, emprises: true, reel: false };
  /** À bord, la lumière du couloir et les rayons gêneraient la vue : la caméra ne montre que ce qu'elle verrait. */
  function regler() { champ.mode = couches.coupe ? 'coupe' : couches.couloir && !(vol && modeCamera === 'bord') ? 'couloir' : 'aucun'; lidar.options.rayons = couches.nuage && !(vol && modeCamera === 'bord'); }
  let coupe = 20;
  /** La coupe : la distance aux obstacles à une hauteur donnée au-dessus du départ, comme une carte marine. */
  function couper() { if (monde) champ.coupeZ = sol(...plan.depart) + coupe; moteur.redessiner(); }
  const hauteurCoupe = curseur('Hauteur de la coupe', coupe, 2, 120, 1, (x) => `${nombre(x)} m`, (x) => { coupe = x; couper(); });
  hauteurCoupe.hidden = true;
  function majCouches() {
    const c = (nom: string, k: keyof typeof couches, faire: () => void) => coche(nom, couches[k], (v) => { couches[k] = v; faire(); moteur.redessiner(); });
    $('couches').replaceChildren(
      c('Couloir de sécurité', 'couloir', regler),
      c('Bulle d’arrêt d’urgence', 'bulle', () => { if (!couches.bulle) champ.arret(null); }),
      c('Coupe du dégagement', 'coupe', () => { regler(); hauteurCoupe.hidden = !couches.coupe; couper(); }), hauteurCoupe,
      c('Zones aériennes', 'zones', () => (zonesP.visible = couches.zones)),
      c('Câbles et mâts', 'cables', () => (cables.visible = couches.cables)),
      c('Points du LiDAR embarqué', 'nuage', () => { lidar.options.nuage = couches.nuage; regler(); }),
      c('Rideau jusqu’au sol', 'rideau', () => (trace.rideau = couches.rideau)),
      c('Emprise des photos', 'emprises', poserDessins),
      c('Grille Lambert 93', 'reperes', () => (reperes.visible = nuit && couches.reperes)),
      c('Rendu fin, plus lent', 'fin', () => void habiller()),
      c('Drone à sa vraie taille', 'reel', () => (drones.tailleMini = couches.reel ? 0 : 56)),
    );
  }

  // ------------------------------------------------ les imprévus
  function ajouterImprevu(o: ObstacleSurprise) { surprises.push(o); majImprevus(); if (!vol) void verifier(); }
  function majImprevus() {
    surprisesP.mettre(surprises); lidar.surprises(surprises);
    minicarte.surprises = surprises.map((s) => [s.capsules[0].a[0], s.capsules[0].a[1]]); minicarte.dessiner();
    $('resume-imprevus').textContent = surprises.length ? String(surprises.length) : 'aucun';
    $('effacer-imprevus').hidden = !surprises.length;
    moteur.redessiner();
  }
  function choisirOutil(o: ObstacleSurprise['sorte'] | null) {
    outil = o;
    document.querySelectorAll<HTMLElement>('#imprevus button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sorte === o)));
    consigne(o ? 'Cliquez où poser l’obstacle' : null, o ? { nom: 'Annuler', faire: () => choisirOutil(null) } : undefined);
  }
  document.querySelectorAll<HTMLElement>('#imprevus button').forEach((b) => b.addEventListener('click', () => choisirOutil(outil === b.dataset.sorte ? null : (b.dataset.sorte as ObstacleSurprise['sorte']))));
  $('effacer-imprevus').addEventListener('click', () => { surprises = []; majImprevus(); void verifier(); });

  /** Une grue dont la flèche coupe la route, devant le drone. */
  $('surprendre').addEventListener('click', () => surprendre());
  function surprendre() {
    if (!trajectoire || !monde) return;
    const t = trajectoire, s0 = vol ? vol.etat.s + 90 : t.longueur * 0.3, p = t.points;
    const vol0 = p.filter((x) => (x.phase === 'transit' || x.phase === 'mission') && x.s > s0 && x.s < s0 + 260);
    // Là où la route est droite et assez haute pour qu'une grue y soit crédible.
    const i = vol0.length ? vol0.reduce((a, b) => (b.p[2] - b.sol > a.p[2] - a.sol && b.degagement > 8 ? b : a)) : p[Math.floor(p.length / 2)];
    const j = p[Math.min(p.length - 1, p.indexOf(i) + 4)], cap = Math.atan2(j.p[0] - i.p[0], j.p[1] - i.p[1]), cote: V2 = [Math.cos(cap), -Math.sin(cap)];
    // Une grue au-dessus des toits ; dans une rue, une nacelle élévatrice ; bien au-dessus du sol, un ballon échappé.
    const rue = i.p[2] - i.sol < 26, sorte = rue ? 'nacelle' : i.p[2] - i.sol > 60 ? 'ballon' : 'grue', angle = (cap * 180) / Math.PI - 90, id = `I${Date.now()}`, ecartCote = sorte === 'grue' ? 14 : 0;
    let pied = auSol([i.p[0] + cote[0] * ecartCote, i.p[1] + cote[1] * ecartCote]);
    const essai = fabriquer(sorte, pied, angle, id).capsules, z = i.p[2];
    if (rue) {
      // Le bras monte en biais : c'est l'endroit où il passe à la hauteur du drone qui doit être sur la route.
      const coupes = essai.filter((c) => Math.min(c.a[2], c.b[2]) <= z && Math.max(c.a[2], c.b[2]) >= z && Math.abs(c.a[2] - c.b[2]) > 0.5).map((c) => { const k = (z - c.a[2]) / (c.b[2] - c.a[2]); return [c.a[0] + (c.b[0] - c.a[0]) * k, c.a[1] + (c.b[1] - c.a[1]) * k]; });
      if (coupes.length) pied = auSol([2 * i.p[0] - coupes[0][0], 2 * i.p[1] - coupes[0][1]]);
    } else if (sorte === 'ballon') {
      const c = essai.reduce((a, b) => (b.r > a.r ? b : a));
      pied = [2 * i.p[0] - c.a[0], 2 * i.p[1] - c.a[1], pied[2] + z - (c.a[2] + c.b[2]) / 2];
    } else {
      // La plus longue pièce horizontale est la flèche. Trop haute, la grue s'enfonce : un mât plus court, rien d'autre ne change.
      const fleche = essai.reduce((a, b) => (Math.hypot(b.a[0] - b.b[0], b.a[1] - b.b[1]) > Math.hypot(a.a[0] - a.b[0], a.a[1] - a.b[1]) ? b : a));
      pied = [pied[0], pied[1], pied[2] + Math.min(6, z - (fleche.a[2] + fleche.b[2]) / 2)];
    }
    const o = fabriquer(sorte, pied, angle, id);
    ajouterImprevu(o);
  }

  // ------------------------------------------------ le vol
  function decoller() {
    if (!trajectoire || !monde) return;
    calcul?.abort();
    vol = new Vol({ fiche: drone.fiche, rotors, monde, contraintes: contraintes() });
    vol.surEvenement = (e) => {
      const li = document.createElement('li'), t = document.createElement('time'), s = document.createElement('span');
      t.textContent = `${Math.floor(e.t / 60)}:${String(Math.floor(e.t % 60)).padStart(2, '0')}`; s.textContent = e.texte; s.className = e.niveau;
      li.append(t, s); $('journal').prepend(li);
      while ($('journal').children.length > 40) $('journal').lastChild!.remove();
    };
    vol.surObstacle = async (inconnus, s) => {
      const v = vol!, t = v.trajectoire;
      if (!t) return;
      planif.decouvrir(inconnus);
      try {
        const n = await planif.rejoindre(v.etat.p, v.etat.v, t, s, contraintes(), drone.fiche);
        if (vol !== v) return;
        v.suivre(n);
        montrerTrajectoire(n, false);
        $('calcul').textContent = `route recalculée en ${nombre(n.calcul.ms)} ms`;
      } catch (e) { console.warn(e); }
    };
    $('journal').innerHTML = ''; $('avant').hidden = true; $('pendant').hidden = false; $('commandes').hidden = false;
    document.body.dataset.etat = 'vol';
    for (const id of ['missions', 'reglages', 'bloc-contraintes', 'appareil']) $(id).inert = true;
    trace.effacer(); lidar.vider(); retour = null; enPause = false; rythme = 1; $('rythme').textContent = '×1'; $('pause').textContent = 'Pause'; piloter(false);
    trace.revelation = champ.revelation = 1;
    vol.suivre(trajectoire); vol.demarrer();
    poserMarqueurs(); majActions();
    camera(modeCamera === 'libre' ? 'suivre' : modeCamera);
  }
  function arreter() {
    if (!vol) return;
    vol = null; lidar.poser(null); champ.position(null); champ.arret(null); trace.s = 0; minicarte.drone = null; piloter(false);
    $('avant').hidden = false; $('pendant').hidden = true; $('commandes').hidden = true;
    document.body.dataset.etat = 'plan';
    for (const id of ['missions', 'reglages', 'bloc-contraintes', 'appareil']) $(id).inert = false;
    if (modeCamera !== 'libre') camera('libre');
    calculer();
  }
  function piloter(oui: boolean) { aLaMain = oui; touches.clear(); $('main').setAttribute('aria-pressed', String(oui)); if (!oui) vol?.manuel(null); consigne(oui ? 'Z S Q D pour avancer et aller de côté, flèches pour monter et tourner' : null, oui ? { nom: 'Rendre la main', faire: () => piloter(false) } : undefined); }

  $('voler').addEventListener('click', () => (vol ? arreter() : decoller()));
  $('arreter').addEventListener('click', arreter);
  $('pause').addEventListener('click', () => { if (!vol) return; enPause = !enPause; if (enPause) vol.pause(); else vol.reprendre(); $('pause').textContent = enPause ? 'Reprendre' : 'Pause'; });
  $('rythme').addEventListener('click', () => { rythme = rythme >= 8 ? 1 : rythme * 2; $('rythme').textContent = `×${rythme}`; });
  $('main').addEventListener('click', () => piloter(!aLaMain));
  $('rentrer').addEventListener('click', () => vol?.rentrer());

  const NOMS: Record<string, string> = { pret: 'Prêt', decollage: 'Décollage', mission: 'En mission', evitement: 'Évitement', retour: 'Retour', atterrissage: 'Atterrissage', pose: 'Posé', pause: 'En pause', manuel: 'Pilotage manuel' };
  let affiche = 0;
  /** Distance à plat au premier obstacle connu, par secteur de 5° : on avance de la distance libre à chaque pas. */
  const autour = new Float32Array(72);
  function alentours(p: V3) {
    for (let i = 0; i < 72; i++) {
      const a = rad(i * 5 + 2.5), sx = Math.sin(a), sy = Math.cos(a);
      let d = 0;
      for (let n = 0; n < 40 && d < 60; n++) { const l = distance(monde!.grille, [p[0] + sx * d, p[1] + sy * d, p[2]]); if (l < 1.2) break; d += Math.max(1, l); }
      autour[i] = d;
    }
    return autour;
  }
  function instruments(t: number) {
    if (!vol || !monde || t - affiche < 33) return;
    affiche = t;
    const e = vol.etat, s = sol(e.p[0], e.p[1]), d = distance(monde.grille, e.p);
    $('mode').textContent = NOMS[e.mode] ?? e.mode; $('mode').parentElement!.className = `mode ${e.mode}`;
    $('temps').textContent = duree(e.t);
    horizon($('horizon') as HTMLCanvasElement, e, e.p[2] - s);
    radar($('radar') as HTMLCanvasElement, retour?.secteurs ?? null, e.cap, plan.marge, plan.vent, alentours(e.p));
    $('jauge').style.transform = `scaleX(${borne(e.batterie, 0, 1)})`; $('jauge').style.background = e.batterie < 0.2 ? 'var(--rouge)' : e.batterie < 0.35 ? 'var(--ambre)' : '';
    $('batterie').textContent = `${nombre(e.batterie * 100)} % · ${nombre(e.puissance)} W`;
    $('lecture').textContent = drone.fiche.lidar ? `${nombre(lidar.bilan.points / 1e6, 2)} M points · obstacle à ${d >= 63 ? '60+' : nombre(d, 1)} m` : `obstacle à ${d >= 63 ? '60+' : nombre(d, 1)} m`;
    minicarte.drone = { p: e.p, cap: e.cap }; minicarte.dessiner();
    if (!aLaMain) { profil.s = e.s; profil.dessiner(); }
  }

  // ------------------------------------------------ la caméra
  const cam = { cap: 0, inclinaison: -18, distance: 26, azimut: 0, cible: [0, 0, 0] as V3, d: 26, pret: false };
  function camera(m: ModeCamera) {
    modeCamera = m; cam.pret = false;
    regler();
    document.querySelectorAll<HTMLElement>('#camera button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.camera === m)));
    // En poursuite, les gestes tournent autour du drone au lieu de déplacer la carte.
    const libre = m === 'libre' || (!vol && m !== 'dessus');
    map.setInteractive(libre || (m === 'dessus' && !vol));
    if (m === 'dessus' && !vol && monde) { const g = monde.grille; void map.flyTo({ target: auSol([g.x0 + g.nx * g.pas / 2, g.y0 + g.ny * g.pas / 2]), distance: 900, pitch: -89, bearing: 0, duration: 800 }); }
    if (m === 'suivre') Object.assign(cam, { inclinaison: -14, azimut: 0, distance: Math.max(4, drone.fiche.envergure * 7) });
    if (m === 'dessus') cam.distance = 180;
    if ((m === 'suivre' || m === 'bord') && !vol) void map.flyTo({ target: posee(plan.depart), distance: Math.max(3, drone.fiche.envergure * 5), pitch: -14, bearing: 30, duration: 900 });
  }
  document.querySelectorAll<HTMLElement>('#camera button').forEach((b) => b.addEventListener('click', () => camera(b.dataset.camera as ModeCamera)));
  let tient: { x: number; y: number } | null = null;
  map.canvas.addEventListener('pointerdown', (e) => { if (!map.interactive) { tient = { x: e.clientX, y: e.clientY }; map.canvas.setPointerCapture(e.pointerId); } });
  map.canvas.addEventListener('pointermove', (e) => { if (!tient) return; cam.azimut -= (e.clientX - tient.x) * 0.3; cam.inclinaison = borne(cam.inclinaison - (e.clientY - tient.y) * 0.25, -88, 12); tient = { x: e.clientX, y: e.clientY }; });
  map.canvas.addEventListener('pointerup', () => (tient = null));
  map.canvas.addEventListener('wheel', (e) => { if (map.interactive) return; e.preventDefault(); cam.distance = borne(cam.distance * Math.exp(e.deltaY * 0.0012), 3, 600); }, { passive: false });

  function filmer(dt: number) {
    if (!vol || !monde || modeCamera === 'libre') return;
    const e = vol.etat, lisse = (k: number) => (cam.pret ? 1 - Math.exp(-dt * k) : 1);
    if (modeCamera === 'bord') {
      const [d, a, h] = axes(e.cap, e.tangage, e.roulis), o = oeilDrone;
      cam.cap += ecart(cam.cap, e.cap + (vol ? 0 : 0)) * lisse(9); cam.inclinaison += (borne(e.nacelle, -89, 20) - cam.inclinaison) * lisse(6);
      cam.pret = true;
      map.jumpTo({ position: [0, 1, 2].map((i) => e.p[i] + d[i] * o[0] + a[i] * (o[1] + 0.12) + h[i] * o[2]) as V3, bearing: cam.cap, pitch: cam.inclinaison });
      return;
    }
    const dessus = modeCamera === 'dessus', vs = Math.hypot(e.v[0], e.v[1]);
    cam.cap += ecart(cam.cap, dessus ? 0 : e.cap + cam.azimut) * lisse(2.4);
    for (let i = 0; i < 3; i++) cam.cible[i] += (e.p[i] + e.v[i] * (dessus ? 0 : 0.12) - cam.cible[i]) * lisse(9);
    let voulu = cam.distance + (dessus ? 0 : vs * 0.22);
    const inc = dessus ? -88 : cam.inclinaison;
    // La caméra ne traverse pas les murs : elle s'approche du drone quand il n'y a plus la place.
    if (!dessus) {
      const c = rad(cam.cap), p = rad(inc), dir: V3 = [-Math.sin(c) * Math.cos(p), -Math.cos(c) * Math.cos(p), -Math.sin(p)];
      let r = 2;
      while (r < voulu) { const l = distance(monde.grille, [cam.cible[0] + dir[0] * r, cam.cible[1] + dir[1] * r, cam.cible[2] + dir[2] * r]); if (l < 1.2) break; r += Math.max(0.6, l * 0.8); }
      voulu = Math.max(3, Math.min(voulu, r - 0.8));
    }
    cam.d += (voulu - cam.d) * lisse(voulu < cam.d ? 8 : 1.6);
    cam.pret = true;
    map.jumpTo({ target: cam.cible, distance: cam.d, bearing: cam.cap, pitch: inc });
  }

  // ------------------------------------------------ la boucle d'image
  let avant = performance.now(), oeilDrone: V3 = [0, 0, 0], capteur: V3 = [0, 0, 0];
  lidar.surRetour = (r) => {
    retour = r; neuf = true;
  };
  const image = (t: number) => {
    requestAnimationFrame(image);
    const dt = Math.min(0.1, (t - avant) / 1000);
    avant = t;
    if (trace.revelation < 1) { trace.revelation = champ.revelation = Math.min(1, trace.revelation + dt / 1.5); map.invalidate(); }
    if (!vol || !monde) return;
    if (aLaMain) {
      const k = (a: string, b: string) => (touches.has(a) ? 1 : 0) - (touches.has(b) ? 1 : 0);
      vol.manuel({ avant: k('KeyW', 'KeyS'), droite: k('KeyD', 'KeyA'), haut: k('ArrowUp', 'ArrowDown'), lacet: k('ArrowRight', 'ArrowLeft') });
    }
    const recu = neuf ? retour : null;
    neuf = false;
    // En accéléré, le LiDAR verrait moins de points par mètre : l'évitement se joue en temps réel.
    const e = vol.avancer(dt * (vol.etat.mode === 'evitement' ? 1 : rythme), recu);
    // Ce que le LiDAR vient de découvrir entre dans le volume, sur le GPU comme pour le calcul.
    if (recu?.inconnus.length) {
      const b = decouvrir(monde.grille, recu.inconnus);
      if (b) { volume.recopier(monde.grille, b); planif.decouvrir(recu.inconnus); for (const s of surprises) if (!surprisesP.vus.has(s.id)) { surprisesP.vus.add(s.id); } }
    }
    const s = sol(e.p[0], e.p[1]), a = axes(e.cap, e.tangage, e.roulis);
    drones.poser('drone', modeCamera === 'bord' ? null : { p: e.p, cap: e.cap, tangage: e.tangage, roulis: e.roulis, regimes: e.regimes, sol: s });
    if (drone.fiche.lidar && e.mode !== 'pose') lidar.poser({ p: [0, 1, 2].map((i) => e.p[i] + a[0][i] * capteur[0] + a[1][i] * capteur[1] + a[2][i] * capteur[2]) as V3, axes: a, fiche: drone.fiche.lidar }); else lidar.poser(null);
    trace.s = e.s; trace.passer(e.p, s); champ.position(e.p);
    champ.arret(couches.bulle && modeCamera !== 'bord' && e.mode !== 'pose' ? { p: e.p, v: e.v, accel: drone.fiche.accelMax } : null);
    filmer(dt);
    instruments(t);
    map.invalidate();
  };

  // ------------------------------------------------ chiffres et boutons
  function majActions() {
    const b = $<HTMLButtonElement>('voler');
    b.textContent = vol ? 'Arrêter le vol' : 'Décoller'; b.disabled = !vol && !trajectoire;
    $<HTMLButtonElement>('exporter').disabled = !trajectoire; $<HTMLButtonElement>('surprendre').disabled = !trajectoire;
  }
  function majChiffres() {
    const t = trajectoire, f = drone.fiche;
    if (!t) { $('chiffres').innerHTML = ''; $('calcul').textContent = ''; return; }
    const part = t.energie / f.batterie, l: [string, string, string][] = [
      ['Distance', metres(t.longueur), ''], ['Durée', duree(t.duree), ''],
      ['Batterie', `${nombre(part * 100)} %`, part > 0.8 ? 'alerte' : part > 0.65 ? 'attention' : ''],
      ['Au plus près', `${nombre(t.degagementMin, 1)} m`, t.degagementMin < plan.marge * 0.95 ? 'alerte' : ''],
      ['Au plus haut', `${nombre(t.hauteurMax)} m`, t.hauteurMax > plan.plafond + 0.5 ? 'alerte' : ''],
    ];
    if (t.photos.length) l.push(['Photos', nombre(t.photos.length), '']);
    $('chiffres').innerHTML = l.map(([a, b, c]) => `<div class="${c}"><dt>${a}</dt><dd>${b}</dd></div>`).join('');
    if (!vol) $('calcul').textContent = `calculé en ${nombre(t.calcul.ms)} ms`;
  }
  profil.surPoint = (i, glisse) => {
    if (i == null || !trajectoire) { return; }
    if (glisse && !vol) { const p = trajectoire.points[i]; map.jumpTo({ target: p.p, distance: 90, pitch: -24, bearing: p.cap }); drones.poser('drone', { p: p.p, cap: p.cap, tangage: 0, roulis: 0, regimes: rotors.map(() => 0.6), sol: p.sol }); champ.position(p.p); moteur.redessiner(); }
  };

  // ------------------------------------------------ appareil
  const apercu = new Vitrine(atelier, $('apercu') as HTMLCanvasElement, moteur.disposition);
  let grande: Vitrine | null = null;
  const vitrine = () => (grande ??= new Vitrine(atelier, $('hangar-canvas') as HTMLCanvasElement, moteur.disposition));
  function prendre(d: Drone) {
    drone = d;
    const m = d.construire(), f = d.fiche;
    rotors = m.rotors; oeilDrone = m.camera; capteur = m.lidar;
    apercu.montrer(d); drones.mettre('drone', d);
    $('appareil-nom').textContent = f.nom;
    $('appareil-faits').textContent = `${nombre(f.masse, f.masse < 10 ? 1 : 0)} kg · ${f.estimes.includes('autonomie') ? '≈ ' : ''}${nombre(f.autonomie)} min · ${f.lidar ? 'LiDAR' : 'sans LiDAR'}`;
    plan.vitesse = Math.min(f.vitesseCroisiere, 12);
    if (f.famille === 'vtol') plan.vitesse = f.vitesseCroisiere;
    plan.marge = Math.max(f.famille === 'cage' ? 1.5 : 4, Math.ceil(f.envergure * 2) / 2 + (f.famille === 'cage' ? 0 : 2));
    majContraintes(); calculer();
  }
  const choixAppareil = hangar(FLOTTE, vitrine, prendre);
  $('appareil').addEventListener('click', () => choixAppareil.ouvrir(drone));

  // ------------------------------------------------ fichiers
  const menu = $('menu-export'), boutonExport = $('exporter');
  menu.replaceChildren(...FORMATS.map((f) => {
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('role', 'menuitem'); b.innerHTML = '<b></b><span></span><small></small>';
    b.querySelector('b')!.textContent = f.nom; b.querySelector('span')!.textContent = f.extension; b.querySelector('small')!.textContent = f.pour;
    b.addEventListener('click', async () => {
      if (!trajectoire) return;
      try {
        const r = await exporter(f.id, trajectoire, drone.fiche, { nom: `Vol ${lieu.nom}`, solDepart: sol(...plan.depart), vitesse: plan.vitesse });
        const a = document.createElement('a'), url = URL.createObjectURL(r.blob);
        a.href = url; a.download = r.nom; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        notes.replaceChildren(...[`${r.nom} enregistré.`, ...r.notes].map((n) => { const p = document.createElement('p'); p.textContent = n; return p; }));
      } catch (e) { etat(e instanceof Error ? e.message : 'L’export a échoué.', 0, true); }
    });
    return b;
  }));
  // Ce que le fichier dit et ne dit pas (référence d'altitude, limites de l'appareil) reste à lire sous la liste.
  const notes = document.createElement('div');
  notes.className = 'notes'; menu.append(notes);
  boutonExport.addEventListener('click', () => { notes.replaceChildren(); menu.hidden = !menu.hidden; boutonExport.setAttribute('aria-expanded', String(!menu.hidden)); });
  document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !(e.target as Element).closest('.actions')) { menu.hidden = true; boutonExport.setAttribute('aria-expanded', 'false'); } });

  async function lireFichier(f: File) {
    if (vol) arreter();
    etat(`Lecture de ${f.name}`, 0.3);
    try {
      const lire = () => importer(f, { solEn: (x, y) => (monde && dedans(monde.grille, [x, y, 0]) ? sol(x, y) : null) });
      let r = await lire();
      const pts: V2[] = r.zone?.length ? r.zone : r.points.map((p) => [p[0], p[1]]);
      if (!pts.length) throw new Error('Ce fichier ne contient aucun point.');
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), c: V2 = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
      const large = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      type = r.zone?.length ? 'releve' : 'importee';
      if (!monde || !pts.every((p) => dedans(monde!.grille, [...p, 0], 10))) {
        await ouvrir({ nom: r.nom || f.name, c: enDegres(c), mission: type }, c);
        if (!monde) return;
        r = await lire();   // les hauteurs relatives au décollage demandent le sol de la bonne zone
      }
      if (large > 1000) r.avertissements.unshift('Le vol dépasse la zone de 1 km : seule la partie centrale est vérifiée.');
      if (r.zone?.length) plan.zone = r.zone;
      else {
        const p0 = r.points[0];
        plan.fichier = { ...r, nom: r.nom || f.name };
        plan.fichier.points = plan.fichier.points.filter((p) => dedans(monde!.grille, p, 4));
        plan.depart = clairiere(p0[0], p0[1], 3);
      }
      majReglages(); etat(null); calculer();
    } catch (e) { etat(e instanceof Error ? e.message : 'Fichier illisible.', 0, true); }
  }
  $<HTMLInputElement>('fichier').addEventListener('change', (e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void lireFichier(f); (e.target as HTMLInputElement).value = ''; });
  addEventListener('dragover', (e) => { e.preventDefault(); $('depot').hidden = false; });
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('depot').hidden = true; });
  addEventListener('drop', (e) => { e.preventDefault(); $('depot').hidden = true; const f = e.dataTransfer?.files[0]; if (f) void lireFichier(f); });

  // ------------------------------------------------ le reste des commandes
  document.querySelectorAll<HTMLElement>('#missions button').forEach((b) => b.addEventListener('click', () => {
    const t = b.dataset.mission as TypeMission;
    if (dessin) { dessin = false; consigne(null); }
    if (type === 'inspection' && t !== 'inspection' && plan.batiment) map.removeFeatureState('buildings', plan.batiment.id);
    type = t; missionParDefaut(type); aCadrer = true;
    if (type === 'inspection' && plan.batiment) choisirBatiment(plan.batiment);
    majReglages(); calculer();
    if (type === 'importee' && !plan.fichier) $('fichier').click();
  }));
  document.querySelectorAll<HTMLElement>('#style button').forEach((b) => b.addEventListener('click', async () => {
    document.querySelectorAll<HTMLElement>('#style button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    nuit = b.dataset.style === 'operation';
    moteur.nuit = nuit;
    map.setTheme(nuit ? 'dark' : 'light');
    await habiller();
  }));
  const lieux = $<HTMLSelectElement>('lieux');
  lieux.innerHTML = '<option value="" disabled>Lieux d’exemple</option>' + LIEUX.map((l, i) => `<option value="${i}">${l.nom}</option>`).join('');
  const rang = LIEUX.findIndex((l) => l.nom === lieu.nom);
  lieux.value = rang < 0 ? '' : String(rang);
  lieux.addEventListener('change', () => {
    const l = LIEUX[+lieux.value], d = FLOTTE.find((x) => x.fiche.id === l.drone);
    type = l.mission; if (d) prendre(d);
    majReglages(); void ouvrir(l).then(majReglages); lieux.blur();
  });
  addSearchControl(map, { container: $('recherche'), placeholder: 'Adresse, lieu, commune', fly: false, geocode: { limit: 6 }, onSelect: (r) => { lieux.value = ''; void ouvrir({ nom: r.name, c: r.center, mission: type }).then(majReglages); } });
  const saisie = (e: KeyboardEvent) => (e.target as Element).closest?.('input:not([type="range"]):not([type="checkbox"]), textarea, select, dialog');
  addEventListener('keydown', (e) => {
    if (saisie(e) || e.metaKey || e.ctrlKey) return;
    if (aLaMain) { touches.add(e.code); e.preventDefault(); return; }
    if (e.code === 'Space' && !(e.target as Element).closest?.('button, summary, input')) { e.preventDefault(); if (vol) $('pause').click(); else if (trajectoire) decoller(); }
    if (e.key === 'Escape') { choisirOutil(null); }
    if (e.key === 'c') { const l: ModeCamera[] = ['libre', 'suivre', 'bord', 'dessus']; camera(l[(l.indexOf(modeCamera) + 1) % 4]); }
  });
  addEventListener('keyup', (e) => touches.delete(e.code));

  Object.assign(window, { drones: { get surprises() { return surprises; }, map, moteur, champ, lidar, trace, plan, planif, get monde() { return monde; }, get vol() { return vol; }, get trajectoire() { return trajectoire; }, decoller, arreter, surprendre, camera, calculer, ouvrir } });

  // ------------------------------------------------ premier affichage
  document.body.dataset.etat = 'plan';
  $('attente').classList.add('finie');
  map.set(FLUIDE);
  prendre(drone); majReglages(); majCouches();
  requestAnimationFrame(image);
  await ouvrir(lieu);
  majReglages();
  prevenir(monde ? 'pret' : 'erreur');
}

void demarrer();
