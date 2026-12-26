// Navigation : un GPS de voiture sur la carte Douar. Un itinéraire calculé sur les routes de l'IGN,
// une flèche qui le suit en simulant la conduite, la caméra derrière elle, le bandeau des consignes
// en haut et l'heure d'arrivée en bas, de jour ou de nuit. Tout passe par l'API publique du SDK :
//   - DouarMap.create({ style })   : la carte, habillée par theme.ts (réglages et shaders WGSL) ;
//   - map.route() / setRoute()     : l'itinéraire, ses consignes en français, son tracé sur le relief ;
//   - map.addModel({ data })       : la flèche, un .glb écrit dans la page (fleche.ts) ;
//   - map.jumpTo()                 : la caméra qui suit, à chaque image ;
//   - addSearchControl()           : « Où allez-vous ? », la recherche d'adresse du SDK ;
//   - map.on('click')              : toucher la carte change de destination.
// Le reste (vitesse simulée, bandeau, heure d'arrivée) est du code de page ordinaire.

import { addSearchControl, DouarMap, toL93, UnsupportedError, type Model, type Route, type RouteStep, type V3 } from '@parcelx/douar';
import { flecheGlb } from './fleche';
import { JOUR, NUIT, TRACE } from './theme';

// ---------------------------------------------------------------- réglages
const API_URL: string | undefined = import.meta.env.VITE_DOUAR_API;
const API_KEY: string = import.meta.env.VITE_DOUAR_KEY_NAVIGATION || import.meta.env.VITE_DOUAR_KEY || '';

interface Lieu { nom: string; c: [number, number] }
/** Chaque ville : une boucle de lieux, parcourus l'un après l'autre. */
const VILLES: Record<string, { nom: string; lieux: Lieu[] }> = {
  paris: {
    nom: 'Paris',
    lieux: [
      { nom: 'Opéra Garnier', c: [2.33165, 48.87150] },
      { nom: 'Musée du Louvre', c: [2.33520, 48.86090] },
      { nom: 'Notre-Dame de Paris', c: [2.34880, 48.85390] },
      { nom: 'Place de la Concorde', c: [2.32180, 48.86600] },
    ],
  },
  quimper: {
    nom: 'Quimper',
    lieux: [
      { nom: 'Gare de Quimper', c: [-4.09250, 47.99470] },
      { nom: 'Cathédrale Saint-Corentin', c: [-4.10170, 47.99560] },
      { nom: 'Locmaria', c: [-4.11250, 47.99040] },
    ],
  },
  lyon: {
    nom: 'Lyon',
    lieux: [
      { nom: 'Place Bellecour', c: [4.83200, 45.75780] },
      { nom: 'Basilique de Fourvière', c: [4.82300, 45.76250] },
      { nom: 'Hôtel de Ville', c: [4.83570, 45.76720] },
    ],
  },
  marseille: {
    nom: 'Marseille',
    lieux: [
      { nom: 'Vieux-Port', c: [5.37240, 43.29470] },
      { nom: 'Notre-Dame de la Garde', c: [5.37120, 43.28440] },
      { nom: 'Mucem', c: [5.36120, 43.29640] },
    ],
  },
};

const CROISIERE = 13.9;      // m/s : 50 km/h en ville
const VIRAGE = 6.5;          // m/s au plus serré d'un virage
const ACCEL = 2.2, FREIN = 3.2;
const TAILLE_FLECHE = 9;     // le modèle fait 1,8 m : 16 m sur la carte, lisible de loin, comme sur un GPS

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const deg = (r: number) => (r * 180) / Math.PI;
const rad = (d: number) => (d * Math.PI) / 180;
/** Écart d'angle le plus court, de -180 à 180. */
const ecart = (a: number, b: number) => ((b - a + 540) % 360) - 180;

// ---------------------------------------------------------------- l'itinéraire, mesuré
/** Un itinéraire et ce qu'il faut pour s'y déplacer : distance cumulée à chaque sommet, consignes. */
class Trajet {
  readonly n: number;
  readonly cum: Float64Array;
  readonly total: number;
  readonly steps: RouteStep[];

  constructor(readonly route: Route, public vers: string, sol: (x: number, y: number) => number | null) {
    const L = route.line;
    this.n = L.length / 3;
    this.cum = new Float64Array(this.n);
    for (let i = 1; i < this.n; i++) this.cum[i] = this.cum[i - 1] + Math.hypot(L[i * 3] - L[i * 3 - 3], L[i * 3 + 1] - L[i * 3 - 2]);
    this.total = this.cum[this.n - 1];
    // Sans altitudes (z NaN), le sol chargé les donne, sinon la dernière connue.
    let z = 0;
    for (let i = 0; i < this.n; i++) {
      if (!Number.isFinite(L[i * 3 + 2])) L[i * 3 + 2] = sol(L[i * 3], L[i * 3 + 1]) ?? z;
      z = L[i * 3 + 2];
    }
    this.steps = route.legs.flatMap((l) => l.steps).filter((s) => s.type !== 'depart' && s.type !== 'waypoint');
  }

  /** Le sommet juste avant la distance d. */
  sommet(d: number) {
    let lo = 0, hi = this.n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (this.cum[m] <= d) lo = m;
      else hi = m;
    }
    return lo;
  }

  /** Le point à la distance d du départ. */
  point(d: number): V3 {
    d = Math.max(0, Math.min(this.total, d));
    const i = this.sommet(d), L = this.route.line;
    const seg = this.cum[i + 1] - this.cum[i] || 1, t = (d - this.cum[i]) / seg;
    return [L[i * 3] + (L[i * 3 + 3] - L[i * 3]) * t, L[i * 3 + 1] + (L[i * 3 + 4] - L[i * 3 + 1]) * t, L[i * 3 + 2] + (L[i * 3 + 5] - L[i * 3 + 2]) * t];
  }

  /** Le cap (degrés depuis le nord) entre deux distances. */
  cap(a: number, b: number) {
    const p = this.point(a), q = this.point(b);
    return deg(Math.atan2(q[0] - p[0], q[1] - p[1]));
  }

  /** Le plus grand changement de cap dans les `long` mètres devant d : ce qui dit de ralentir. */
  virage(d: number, long: number) {
    const c0 = this.cap(d, d + 6);
    let max = 0;
    for (let k = 8; k <= long; k += 8) max = Math.max(max, Math.abs(ecart(c0, this.cap(d + k, d + k + 6))));
    return max;
  }

  /** La prochaine manœuvre après la distance d, et la suivante. */
  prochaines(d: number): [RouteStep | null, RouteStep | null] {
    const i = this.steps.findIndex((s) => this.cum[s.index] > d + 2);
    return i < 0 ? [null, null] : [this.steps[i], this.steps[i + 1] ?? null];
  }

  /** La voie où l'on roule : le nom de la dernière manœuvre passée. */
  rue(d: number) {
    let nom = this.route.legs[0]?.steps[0]?.name ?? '';
    for (const s of this.route.legs.flatMap((l) => l.steps)) {
      if (this.cum[s.index] > d) break;
      if (s.name) nom = s.name;
    }
    return nom;
  }

  /** Ce qui reste à tracer : de la position d jusqu'à l'arrivée. */
  reste(d: number): Route {
    const i = this.sommet(d), L = this.route.line, p = this.point(d);
    const line = new Float64Array(3 + (this.n - 1 - i) * 3);
    line.set(p, 0);
    line.set(L.subarray((i + 1) * 3), 3);
    return { ...this.route, line, waypoints: [this.route.waypoints[this.route.waypoints.length - 1]] };
  }
}

// ---------------------------------------------------------------- le bandeau
const PICTOS: Record<string, string> = {
  straight: 'M12 21V4M6 10l6-6 6 6',
  left: 'M17 21v-8a4 4 0 0 0-4-4H5M10 4L5 9l5 5',
  right: 'M7 21v-8a4 4 0 0 1 4-4h8M14 4l5 5-5 5',
  'slight left': 'M15 21v-7L8 7M8 13V7h6',
  'slight right': 'M9 21v-7l7-7M16 13V7h-6',
  'sharp left': 'M16 4v9a4 4 0 0 1-4 4H6M10 21l-4-4 4-4',
  'sharp right': 'M8 4v9a4 4 0 0 0 4 4h6M14 21l4-4-4-4',
  uturn: 'M8 21V9a4 4 0 0 1 8 0v4M12 10l4 4 4-4',
  roundabout: 'M12 21v-6M12 15a4 4 0 1 1 4-4v-1M13 7l3 3 3-3',
  arrive: 'M12 22s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
};

function picto(step: RouteStep | null) {
  let k = 'straight';
  if (!step || step.type === 'arrive') k = 'arrive';
  else if (step.type === 'roundabout') k = 'roundabout';
  else if (step.type === 'uturn') k = 'uturn';
  else if (step.side && step.side in PICTOS) k = step.side;
  const fill = k === 'arrive' ? ' fill-rule="evenodd" fill="currentColor" stroke="none"' : '';
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${PICTOS[k]}"${fill}/></svg>`;
}

/** 840 m, 1,2 km : arrondi comme le dit un GPS. */
function metres(m: number) {
  if (m >= 1000) return `${(m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: m >= 10_000 ? 0 : 1 })} km`;
  if (m >= 100) return `${Math.round(m / 50) * 50} m`;
  return `${Math.max(10, Math.round(m / 10) * 10)} m`;
}

/** La consigne, raccourcie : « Tournez à droite » et la rue à part. */
function consigne(step: RouteStep | null) {
  if (!step || step.type === 'arrive') return { action: 'Arrivée', rue: '' };
  const action = step.text.replace(/\s+(sur|vers|dans|en direction de)\s+.*$/i, '');
  return { action, rue: step.name || '' };
}

/**
 * La première vue est là : le relief, ce qu'il porte, et la nature du sol proche, qui le colore. L'événement `idle` du
 * SDK attend aussi celle du lointain, bien plus lente : elle peut arriver ensuite. `max` : l'attente la plus longue (ms).
 */
async function vueChargee(map: DouarMap, max: number) {
  const fin = performance.now() + max;
  // Deux fois de suite : une couche compte ses tuiles quand une image se dessine.
  for (let vues = 0; vues < 2 && performance.now() < fin;) {
    await new Promise((ok) => setTimeout(ok, 100));
    const p = map.progress.layers;
    // `imagery` compte des cercles autour de la caméra, les proches d'abord : la moitié suffit.
    const la = p.terrain.wanted > 0 && !map.renderer.compiling
      && (['terrain', 'buildings', 'vegetation', 'roads', 'water', 'imagery'] as const)
        .every((k) => p[k].loaded + p[k].failed >= (k === 'imagery' ? 0.5 : 0.95) * p[k].wanted);
    vues = la ? vues + 1 : 0;
  }
}

// ---------------------------------------------------------------- l'application
async function demarrer() {
  const attente = $('attente'), texte = $('attente-texte');
  const demandee = new URLSearchParams(location.search).get('ville') ?? '';
  let ville = demandee in VILLES ? demandee : 'paris';
  let nuit = new URLSearchParams(location.search).get('nuit') === '1';
  const depart = VILLES[ville].lieux[0];

  let map: DouarMap;
  try {
    map = await DouarMap.create({
      container: 'carte',
      apiUrl: API_URL,
      accessKey: API_KEY,
      center: depart.c,
      distance: 260,
      pitch: -50,
      bearing: 0,
      style: nuit ? NUIT : JOUR,
      theme: nuit ? 'dark' : 'light',
      keyboard: false,
      settings: { adaptive: false, appearFx: 'none', budgetMB: 512 },
    });
  } catch (e) {
    texte.textContent = e instanceof UnsupportedError
      ? 'Cet exemple demande WebGPU : Chrome ou Edge 113+, Safari 26+, Firefox 141+.'
      : 'La carte n’a pas pu démarrer.';
    prevenir('erreur', texte.textContent);
    return;
  }
  Object.assign(window, { douar: { map } });

  const fleche: Model = await map.addModel('fleche', { data: flecheGlb(), center: depart.c, scale: TAILLE_FLECHE, lift: 0.5 });

  // ------------------------------------------------ l'état de la conduite
  let trajet: Trajet | null = null;
  let d = 0, v = 0;                 // distance parcourue (m), vitesse (m/s)
  let pos: V3 = [0, 0, 0], capFleche = 0;
  let arrivee = 0;                  // performance.now() de l'arrivée, 0 en route
  let etape = 0;                    // le lieu visé dans la boucle de la ville
  let calcul = 0;                   // numéro de la dernière demande d'itinéraire
  let trajetTicket = 0;             // celle du trajet suivi
  let rythme = 1;
  let roule = false;                // la conduite attend que la première vue soit chargée
  let suivre = true, vue3d = true;
  const cam = { cible: [0, 0, 0] as V3, cap: 0, inclinaison: -50, distance: 260, pret: false };

  // Le tracé part de la pointe de la flèche : il est peint sur tout ce que la carte montre, la flèche
  // comprise, et la cacherait.
  const stylerTrace = () => (trajet ? map.setRoute(trajet.reste(Math.min(trajet.total - 1, d + 0.62 * TAILLE_FLECHE)), nuit ? TRACE.nuit : TRACE.jour) : map.setRoute(null));

  /**
   * Calcule l'itinéraire vers un point (Lambert 93) et le prend : depuis la flèche, ou depuis `de`.
   * Tout est demandé en Lambert 93, le repère de la flèche et des clics.
   */
  async function allerVers(vers: [number, number], nom: string | Promise<string>, de?: [number, number]) {
    const ticket = ++calcul;
    $('guidage').classList.add('calcul');
    $('action').textContent = 'Calcul de l’itinéraire…';
    $('rue-consigne').textContent = typeof nom === 'string' ? nom : '';
    // Un nom encore attendu (recherche inverse) : « Point choisi », remplacé dès qu'il arrive.
    let appele = typeof nom === 'string' ? nom : 'Point choisi';
    if (typeof nom !== 'string') {
      void nom.then((n) => {
        if (ticket !== calcul) return;
        appele = n;
        if (trajet && trajetTicket === ticket) trajet.vers = n;
        else $('rue-consigne').textContent = n;
        majPanneau(true);
      });
    }
    try {
      const route = await map.route({ points: [de ?? [pos[0], pos[1]], vers], crs: 'EPSG:2154', profile: 'car' });
      if (ticket !== calcul) return;
      trajet = new Trajet(route, appele, (x, y) => map.groundHeight(x, y));
      trajetTicket = ticket;
      d = 0;
      arrivee = 0;
      $('guidage').classList.remove('calcul', 'arrive');
      stylerTrace();
      majPanneau(true);
    } catch {
      if (ticket !== calcul) return;
      $('guidage').classList.remove('calcul');
      $('action').textContent = 'Pas d’itinéraire vers ce point';
      $('rue-consigne').textContent = 'Essayez une rue voisine';
    }
  }

  const allerVersLieu = (l: Lieu, de?: Lieu) => allerVers(toL93(...l.c), l.nom, de && toL93(...de.c));

  /** Le lieu suivant de la boucle de la ville. */
  function suivant() {
    const lieux = VILLES[ville].lieux;
    etape = (etape + 1) % lieux.length;
    void allerVersLieu(lieux[etape]);
  }

  // ------------------------------------------------ le panneau
  let dernierPanneau = 0;
  function majPanneau(force = false) {
    const t = performance.now();
    if (!force && t - dernierPanneau < 200) return;
    dernierPanneau = t;
    if (!trajet) return;
    const [step, puis] = trajet.prochaines(d);
    const reste = Math.max(0, trajet.total - d);
    const { action, rue } = consigne(step);
    if (arrivee) {
      $('picto').innerHTML = picto(null);
      $('distance-consigne').textContent = '';
      $('action').textContent = 'Vous êtes arrivé';
      $('rue-consigne').textContent = trajet.vers;
    } else {
      const avant = step ? trajet.cum[step.index] - d : reste;
      $('picto').innerHTML = picto(step);
      $('distance-consigne').textContent = metres(avant);
      $('action').textContent = action;
      $('rue-consigne').textContent = rue || (step?.type === 'arrive' ? trajet.vers : '');
    }
    $('puis').hidden = !puis || arrivee > 0 || (step ? trajet.cum[puis.index] - trajet.cum[step.index] > 250 : true);
    if (puis) $('puis-picto').innerHTML = picto(puis);
    // L'heure d'arrivée : la durée de l'IGN, au prorata de ce qui reste.
    const secondes = trajet.route.duration * (reste / Math.max(1, trajet.total));
    const minutes = Math.max(arrivee ? 0 : 1, Math.round(secondes / 60));
    const heure = new Date(Date.now() + secondes * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    $('duree').textContent = `${minutes} min`;
    $('reste').textContent = metres(reste);
    $('heure').textContent = heure;
    $('vers').textContent = trajet.vers;
    $('vitesse').textContent = String(Math.round(v * 3.6));
    $('rue-actuelle').textContent = trajet.rue(d) || ' ';
  }

  // ------------------------------------------------ la boucle d'image
  let avant = performance.now();
  const image = (maintenant: number) => {
    const dt = Math.min(0.2, (maintenant - avant) / 1000);
    avant = maintenant;
    if (trajet) {
      const T = trajet;
      if (!roule) {
        // À l'arrêt au départ.
      } else if (!arrivee) {
        // Vitesse visée : celle d'un virage serré devant, ou de l'arrêt à l'arrivée.
        const angle = T.virage(d, 32);
        let vise = CROISIERE - (CROISIERE - VIRAGE) * Math.min(1, angle / 80);
        vise = Math.min(vise, Math.sqrt(2 * 1.6 * Math.max(0, T.total - d)) + 0.6);
        v += Math.max(-FREIN * dt, Math.min(ACCEL * dt, vise - v)) * rythme;
        d = Math.min(T.total, d + v * dt * rythme);
        if (T.total - d < 0.8) {
          arrivee = maintenant;
          v = 0;
          $('guidage').classList.add('arrive');
          majPanneau(true);
        }
      } else if (maintenant - arrivee > 5000) {
        suivant();
        arrivee = maintenant + 1e9;   // une seule demande
      }
      pos = T.point(d);
      // La flèche regarde un peu devant elle : pas de tremblement sur les sommets serrés.
      capFleche += ecart(capFleche, T.cap(d - 3, d + 9)) * Math.min(1, dt * 8);
      fleche.setPosition([pos[0], pos[1]]).setBearing(capFleche);

      if (suivre) {
        // La caméra suit derrière la flèche ; elle recule avec la vitesse, tourne en douceur.
        const ahead = vue3d ? 12 + v * 0.8 : 0;
        const c = rad(capFleche);
        const cible: V3 = [pos[0] + Math.sin(c) * ahead, pos[1] + Math.cos(c) * ahead, pos[2]];
        const voulu = { cap: arrivee ? cam.cap + 6 * dt : capFleche, inclinaison: vue3d ? -38 : -80, distance: vue3d ? 170 + v * 3 : 520 };
        const k = cam.pret ? Math.min(1, dt * 2.2) : 1;
        cam.cap += ecart(cam.cap, voulu.cap) * (arrivee ? 1 : k * 0.9);
        cam.inclinaison += (voulu.inclinaison - cam.inclinaison) * k;
        cam.distance += (voulu.distance - cam.distance) * k;
        for (let i = 0; i < 3; i++) cam.cible[i] += (cible[i] - cam.cible[i]) * (cam.pret ? Math.min(1, dt * 4) : 1);
        cam.pret = true;
        // Rien ne bouge : la carte ne redessine pas, et peut dire qu'elle a fini de charger (idle).
        const pose = [cam.cible[0], cam.cible[1], cam.cible[2], cam.distance, cam.cap, cam.inclinaison];
        if (pose.some((x, i) => !(Math.abs(x - posee[i]) <= 0.01))) {
          posee = pose;
          map.jumpTo({ target: cam.cible, distance: cam.distance, bearing: cam.cap, pitch: cam.inclinaison });
        }
      }
      if (maintenant - dernierTrace > 350 && roule && !arrivee) {
        dernierTrace = maintenant;
        stylerTrace();
      }
      majPanneau();
    }
    requestAnimationFrame(image);
  };
  let dernierTrace = 0;
  let posee: number[] = [];
  requestAnimationFrame(image);

  // ------------------------------------------------ gestes : la main reprend la caméra
  let appui: { x: number; y: number } | null = null;
  const lacher = () => {
    if (!suivre) return;
    suivre = false;
    $('recentrer').hidden = false;
  };
  map.canvas.addEventListener('pointerdown', (e) => (appui = { x: e.clientX, y: e.clientY }));
  map.canvas.addEventListener('pointermove', (e) => {
    if (appui && Math.hypot(e.clientX - appui.x, e.clientY - appui.y) > 6) lacher();
  });
  window.addEventListener('pointerup', () => (appui = null));
  map.canvas.addEventListener('wheel', lacher, { passive: true });
  $('recentrer').addEventListener('click', () => {
    // Reprendre d'où la main a laissé la caméra : son cap et son inclinaison, puis glisser.
    const s = map.camera.state;
    cam.cap = deg(s.heading);
    cam.inclinaison = deg(s.pitch);
    const f = [Math.sin(s.heading) * Math.cos(s.pitch), Math.cos(s.heading) * Math.cos(s.pitch), Math.sin(s.pitch)];
    cam.cible = [s.pos[0] + f[0] * cam.distance, s.pos[1] + f[1] * cam.distance, s.pos[2] + f[2] * cam.distance];
    suivre = true;
    $('recentrer').hidden = true;
  });

  // Toucher la carte : y aller. Le nom du lieu arrive après, par la recherche inverse.
  map.on('click', (hit) => {
    if (!hit) return;
    const [x, y] = hit.pos;
    const nom = map.reverseGeocode([x, y]).then(
      ([r]) => (r ? (r.street ? `${r.housenumber ? r.housenumber + ' ' : ''}${r.street}` : r.label) : 'Point choisi'),
      () => 'Point choisi',
    );
    void allerVers([x, y], nom);
  });

  // ------------------------------------------------ commandes
  const recherche = addSearchControl(map, {
    container: $('recherche'),
    placeholder: 'Où allez-vous ?',
    fly: false,
    geocode: { limit: 5 },
    onSelect: (r) => {
      void allerVers(r.position, r.name);
      recherche.clear();
      recherche.input.blur();
    },
  });

  recherche.element.classList.add('douar-search-up');   // la liste s'ouvre vers le haut, au-dessus de la feuille

  $('jour-nuit').addEventListener('click', async () => {
    nuit = !nuit;
    document.documentElement.classList.toggle('nuit', nuit);
    $('jour-nuit').setAttribute('aria-pressed', String(nuit));
    map.setTheme(nuit ? 'dark' : 'light');
    await map.setStyle(nuit ? NUIT : JOUR);
    map.set({ adaptive: false, appearFx: 'none' });
    stylerTrace();
  });
  $('vue').addEventListener('click', () => {
    vue3d = !vue3d;
    $('vue').textContent = vue3d ? '2D' : '3D';
    $('vue').setAttribute('aria-label', vue3d ? 'Vue de dessus' : 'Vue 3D');
  });
  $('rythme').addEventListener('click', () => {
    rythme = rythme === 1 ? 2 : rythme === 2 ? 4 : 1;
    $('rythme').textContent = `×${rythme}`;
  });
  $('ensemble').addEventListener('click', () => {
    if (!trajet) return;
    lacher();
    void map.fitRoute({ pitch: -60, duration: 1200 });
  });

  const choix = $<HTMLSelectElement>('ville');
  choix.innerHTML = Object.entries(VILLES).map(([k, x]) => `<option value="${k}">${x.nom}</option>`).join('');
  choix.value = ville;
  choix.addEventListener('change', async () => {
    ville = choix.value;
    etape = 1;
    const [a, b] = VILLES[ville].lieux;
    trajet = null;
    map.setRoute(null);
    cam.pret = false;
    suivre = true;
    $('recentrer').hidden = true;
    map.jumpTo({ center: a.c, distance: 260, pitch: -50, bearing: 0 });
    fleche.setCenter(a.c);
    await allerVersLieu(b, a);
    choix.blur();
  });

  document.documentElement.classList.toggle('nuit', nuit);
  $('jour-nuit').setAttribute('aria-pressed', String(nuit));

  // ------------------------------------------------ premier trajet
  etape = 1;
  const [a, b] = VILLES[ville].lieux;
  await allerVersLieu(b, a);
  await vueChargee(map, 8000);
  attente.classList.add('finie');
  roule = true;
  prevenir('pret');
}

/**
 * Embarqué dans une autre page (un <iframe>), l'exemple lui dit où il en est : prêt, ou pourquoi il
 * ne peut pas démarrer. Rien de privé dans ce message : toute page peut le recevoir.
 */
function prevenir(etat: 'pret' | 'erreur', message?: string) {
  if (window.parent !== window) window.parent.postMessage({ source: 'douar-exemple', exemple: 'navigation', etat, message }, '*');
}

void demarrer();
