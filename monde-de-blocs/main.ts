// Monde de blocs : un jeu de blocs existant (BLOCKWORLD, three.js, MIT) dont le monde n'est plus tiré au
// hasard mais lu dans l'API Douar : un carré de 384 m d'un vrai lieu, un bloc pour un mètre.
//   - douar.ts : les données du carré (relief, bâti, arbres, nature du sol), par l'API HTTP ;
//   - monde.ts : ces données changées en blocs ;
//   - jeu/     : le jeu, presque tel quel (ce qui change est marqué « DOUAR » dans jeu/game.js).
// Du SDK, la page prend le client de l'API, les projections et le géocodage : pas de carte, le jeu a son moteur.

import { apiClient, geocode, GEOCODE_MIN_CHARS, type GeocodeResult, reverseGeocode, toL93, toWgs84 } from '@parcelx/douar';
import { charger } from './douar';
import { monde, type Blocs } from './monde';

// Le jeu et three.js sont deux scripts ordinaires, à côté du code : Vite donne leur adresse.
import JEU from './jeu/game.js?url';
import TROIS from './jeu/three.bundle.js?url';

// ---------------------------------------------------------------- réglages
const API_URL: string | undefined = import.meta.env.VITE_DOUAR_API;
const API_KEY: string = import.meta.env.VITE_DOUAR_KEY_MONDE_DE_BLOCS || import.meta.env.VITE_DOUAR_KEY || '';

/** Côté du monde, en blocs et en mètres : 24 tronçons de 16. */
const COTE = 384;

const LIEUX: Record<string, { nom: string; centre: [number, number] }> = {
  quimper: { nom: 'Quimper, la cathédrale', centre: [-4.1024, 47.9958] },
  'mont-saint-michel': { nom: 'Le Mont-Saint-Michel', centre: [-1.5115, 48.636] },
  paris: { nom: 'Paris, l’île de la Cité', centre: [2.3477, 48.8546] },
  'saint-malo': { nom: 'Saint-Malo, intra-muros', centre: [-2.0262, 48.6493] },
  carcassonne: { nom: 'Carcassonne, la cité', centre: [2.3634, 43.2061] },
  etretat: { nom: 'Étretat, la falaise d’Aval', centre: [0.2005, 49.7068] },
  chamonix: { nom: 'Chamonix', centre: [6.8696, 45.9232] },
};

const NOMS: Partial<Record<keyof Blocs, string>> = {
  GRASS: 'herbe', DIRT: 'terre', STONE: 'roche', SAND: 'sable', LOG: 'tronc', LEAVES: 'feuillage', PLANK: 'planches',
  GLASS: 'verre', BRICK: 'briques', GRAVEL: 'gravier', LAMP: 'lampe', COBBLE: 'pierre', ASPHALT: 'enrobé',
  SLATE: 'ardoise', ROOFTILE: 'tuile', PLASTER: 'enduit', CONCRETE: 'béton',
};
/** Les neuf blocs en main : de quoi bâtir comme autour de soi. */
const EN_MAIN: (keyof Blocs)[] = ['COBBLE', 'PLASTER', 'BRICK', 'PLANK', 'GLASS', 'SLATE', 'ROOFTILE', 'ASPHALT', 'LAMP'];

// ---------------------------------------------------------------- le jeu, vu d'ici
interface Jeu {
  NAMES: string[]; HOTBAR: number[];
  pos: { x: number; y: number; z: number }; yaw: number; pitch: number; tod: number; sens: number; fly: boolean; pending: number;
  lockFilter?: (e: MouseEvent) => boolean;
  update(dt: number): void; render(): void; resize(w: number, h: number): void;
  setTime(t: number): void; setPixelRatio(d: number): void; setShadows(taille: number): void; setViewDistance(blocs: number): void;
  select(i: number): void; ui(hote: HTMLElement): void; bindInput(el: HTMLElement): void;
}
declare global {
  interface Window {
    Blockworld: { BLOCK: Blocs; create(c: HTMLCanvasElement, o: Record<string, unknown>): Jeu };
  }
}

/** Les distances de vue proposées, en mètres (donc en blocs) ; 0 : tout le carré. */
const VUES = [64, 96, 128, 192, 256, 0];
/** Le réglage gardé d'une visite à l'autre, quand le navigateur le permet (pas dans un cadre cloisonné). */
const memoire = {
  lire: (cle: string) => { try { return localStorage.getItem(cle); } catch { return null; } },
  ecrire: (cle: string, v: string) => { try { localStorage.setItem(cle, v); } catch { /* tant pis */ } },
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const script = (src: string) => new Promise<void>((ok, non) => {
  const s = document.createElement('script');
  s.src = src;
  s.onload = () => ok();
  s.onerror = () => non(new Error('Le jeu n’a pas pu être chargé.'));
  document.head.append(s);
});

/** Embarqué dans une autre page (un <iframe>), l'exemple lui dit où il en est. */
function prevenir(etat: 'pret' | 'erreur', message?: string) {
  if (window.parent !== window) window.parent.postMessage({ source: 'douar-exemple', exemple: 'monde-de-blocs', etat, message }, '*');
}

/** Le lieu demandé : `?ville=quimper`, ou `?lieu=longitude,latitude&nom=…` (ce que fait la recherche d'adresse). */
function lieuDemande(): { cle: string; nom: string; centre: [number, number] } {
  const q = new URLSearchParams(location.search);
  const [lon, lat] = (q.get('lieu') ?? '').split(',').map(Number);
  if (Number.isFinite(lon) && Number.isFinite(lat) && lon > -6 && lon < 10 && lat > 41 && lat < 52)
    return { cle: '', nom: q.get('nom')?.slice(0, 80) || `${lat.toFixed(4)}° N, ${lon.toFixed(4)}° E`, centre: [lon, lat] };
  const cle = q.get('ville') ?? '';
  return cle in LIEUX ? { cle, ...LIEUX[cle] } : { cle: 'quimper', ...LIEUX.quimper };
}

async function demarrer() {
  const api = apiClient(API_URL, API_KEY);
  const lieu = lieuDemande();
  const menu = $('menu'), etat = $('etat'), barre = $('barre').firstElementChild as HTMLElement;
  menu.classList.add('menu--attente');
  etat.textContent = `${lieu.nom} : lecture du terrain…`;

  // ----- le carré de terrain autour du lieu, au mètre rond
  const [cx, cy] = toL93(lieu.centre[0], lieu.centre[1]);
  const emprise = { x0: Math.round(cx) - COTE / 2, y0: Math.round(cy) - COTE / 2, cote: COTE };
  let recu = 0;
  // Un lieu que personne n'a encore visité : le serveur bâtit ses tuiles à partir des données de l'IGN.
  const patience = setTimeout(() => ($('patience').hidden = false), 6000);
  const [donnees] = await Promise.all([
    charger(api, emprise, (nom) => {
      barre.style.width = `${(++recu / 5) * 100}%`;
      etat.textContent = `${lieu.nom} : ${nom} reçu…`;
    }),
    script(TROIS).then(() => script(JEU)),
  ]);
  clearTimeout(patience);
  $('patience').hidden = true;
  if (donnees.sol.every(Number.isNaN) && !donnees.batiments.length) throw new Error('Pas de données ici : le lieu est hors de France, ou en pleine mer.');

  // ----- les blocs
  etat.textContent = `${lieu.nom} : pose des blocs…`;
  await new Promise((ok) => setTimeout(ok, 30));     // le temps d'afficher la ligne
  const B = window.Blockworld.BLOCK;
  const m = monde(donnees, B);
  const DPR = window.devicePixelRatio || 1;
  const QUALITES = { haute: { ombres: 4096, max: Math.min(DPR, 2) }, moyenne: { ombres: 2048, max: Math.min(DPR, 1.5) }, legere: { ombres: 0, max: 1 } };
  type Qualite = keyof typeof QUALITES;
  const ORDRE: Qualite[] = ['haute', 'moyenne', 'legere'];
  let qualite: Qualite = DPR > 1 ? 'moyenne' : 'haute';
  let echelle = QUALITES[qualite].max;

  const c = $<HTMLCanvasElement>('c');
  const g = window.Blockworld.create(c, {
    w: innerWidth, h: innerHeight, cssSize: false, dpr: echelle, shadow: QUALITES[qualite].ombres,
    world: { wx: m.wx, wy: m.wy, wz: m.wz, sea: 0, spawn: m.depart, fill: m.remplir },
  });
  for (const [cle, nom] of Object.entries(NOMS)) g.NAMES[B[cle as keyof Blocs]] = nom;
  EN_MAIN.forEach((cle, i) => (g.HOTBAR[i] = B[cle]));
  g.select(0);
  g.ui($('ui'));
  g.setTime(0.36);
  // Le joueur regarde vers le centre du lieu, un peu de haut.
  g.yaw = Math.atan2(g.pos.x - COTE / 2, g.pos.z - COTE / 2) || 0;
  g.bindInput(c);
  // La distance de vue : `?vue=128`, sinon le dernier réglage, sinon tout le carré.
  const vueDite = Number(new URLSearchParams(location.search).get('vue') ?? memoire.lire('blocs-vue') ?? 0);
  let vue = VUES.includes(vueDite) ? vueDite : 0;
  g.setViewDistance(vue);
  // Seul le bouton « Jouer » capture la souris : le reste du menu se clique normalement.
  g.lockFilter = (e) => e.target === $('jouer');
  Object.assign(window, { game: g, douar: { donnees, monde: m } });

  // ----- le menu
  barre.style.width = '100%';
  etat.hidden = $('barre').hidden = true;
  $('pret').hidden = false;
  $('hud').hidden = false;
  menu.classList.remove('menu--attente');
  $('ou').textContent = lieu.nom;
  $('mesures').textContent = `${COTE} × ${COTE} m · 1 bloc = 1 m · ${m.compte.batiments} bâtiments · ${m.compte.arbres} arbres`;
  const annonce = $('annonce');
  let annonceT = 0;
  const dire = (s: string) => {
    annonce.textContent = s;
    annonceT = 1.6;
  };
  const capturee = () => document.pointerLockElement === c;
  document.addEventListener('pointerlockchange', () => (menu.hidden = capturee()));
  document.addEventListener('pointerlockerror', () => ($('note').textContent = 'Le navigateur a refusé de capturer la souris : cliquez de nouveau, ou ouvrez l’exemple dans son propre onglet.'));
  const choixVue = $<HTMLSelectElement>('vue');
  choixVue.innerHTML = VUES.map((v) => `<option value="${v}">${v ? `${v} m` : 'tout le carré'}</option>`).join('');
  const regler = (v: number) => {
    vue = v;
    g.setViewDistance(v);
    choixVue.value = String(v);
    memoire.ecrire('blocs-vue', String(v));
  };
  regler(vue);
  choixVue.addEventListener('change', () => regler(Number(choixVue.value)));
  addEventListener('keydown', (e) => {
    if (e.code === 'KeyV' && capturee()) {
      regler(VUES[(VUES.indexOf(vue) + 1) % VUES.length]);
      dire(vue ? `distance de vue ${vue} m` : 'distance de vue : tout le carré');
    }
    if (e.code !== 'KeyG' || !capturee()) return;
    qualite = ORDRE[(ORDRE.indexOf(qualite) + 1) % ORDRE.length];
    echelle = QUALITES[qualite].max;
    g.setShadows(QUALITES[qualite].ombres);
    g.setPixelRatio(echelle);
    dire(`qualité ${qualite}`);
  });
  addEventListener('resize', () => g.resize(innerWidth, innerHeight));

  // Changer de lieu recharge la page : un monde par visite.
  const choix = $<HTMLSelectElement>('ville');
  choix.innerHTML = (lieu.cle ? '' : '<option value="" selected hidden>—</option>') + Object.entries(LIEUX).map(([k, v]) => `<option value="${k}">${v.nom}</option>`).join('');
  if (lieu.cle) choix.value = lieu.cle;
  choix.addEventListener('change', () => (location.search = `?ville=${choix.value}`));
  const formulaire = $<HTMLFormElement>('ailleurs');
  // Ce qu'on tape dans le menu ne va pas au jeu (F vole, T avance l'heure, Espace saute).
  for (const type of ['keydown', 'keyup']) formulaire.addEventListener(type, (e) => e.stopPropagation());
  // L'adresse se complète pendant qu'on la tape : le géocodeur prend un texte inachevé (« 8 bd du po »).
  const champ = $<HTMLInputElement>('adresse'), liste = $('suggestions'), note = $('note');
  const aller = (r: GeocodeResult) => (location.search = `?lieu=${r.center[0].toFixed(5)},${r.center[1].toFixed(5)}&nom=${encodeURIComponent(r.label)}`);
  let trouves: GeocodeResult[] = [], actif = -1, enCours: AbortController | null = null, attente = 0;
  const montrer = () => {
    liste.replaceChildren(...trouves.map((r, i) => {
      const li = document.createElement('li');
      li.id = `suggestion-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === actif));
      const nom = document.createElement('b'), reste = document.createElement('span');
      nom.textContent = r.name;
      reste.textContent = r.type === 'poi' ? [r.category, r.city].filter(Boolean).join(' · ') : [r.postcode, r.city].filter(Boolean).join(' ');
      li.append(nom, reste);
      // mousedown, pas click : le champ ne doit pas perdre la main avant le choix
      li.addEventListener('mousedown', (e) => { e.preventDefault(); aller(r); });
      return li;
    }));
    liste.hidden = !trouves.length;
    champ.setAttribute('aria-expanded', String(trouves.length > 0));
    if (actif >= 0) champ.setAttribute('aria-activedescendant', `suggestion-${actif}`);
    else champ.removeAttribute('aria-activedescendant');
  };
  const chercher = async (texte: string) => {
    enCours?.abort();
    enCours = new AbortController();
    try {
      // Les lieux proches de celui où l'on joue d'abord.
      trouves = await geocode(api, texte, { limit: 6, places: true, proximity: lieu.centre, signal: enCours.signal });
      actif = -1;
      note.textContent = trouves.length || texte.length < GEOCODE_MIN_CHARS ? '' : 'Adresse introuvable.';
      montrer();
    } catch (e) {
      if ((e as Error).name !== 'AbortError') note.textContent = 'La recherche n’a pas répondu.';
    }
  };
  champ.addEventListener('input', () => {
    clearTimeout(attente);
    attente = window.setTimeout(() => chercher(champ.value.trim()), 160);
  });
  champ.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void valider();
    } else if (e.key === 'Escape' && trouves.length) {
      trouves = [];
      actif = -1;
      montrer();
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && trouves.length) {
      e.preventDefault();
      actif = (actif + (e.key === 'ArrowDown' ? 1 : -1) + trouves.length + (actif < 0 && e.key === 'ArrowUp' ? 1 : 0)) % trouves.length;
      montrer();
    }
  });
  champ.addEventListener('blur', () => (liste.hidden = true));
  champ.addEventListener('focus', () => (liste.hidden = !trouves.length));
  // Pas d'envoi de formulaire : dans un cadre cloisonné (l'exemple embarqué dans une page), il est interdit.
  const valider = async () => {
    const texte = champ.value.trim();
    if (!texte) return;
    if (trouves[Math.max(actif, 0)]) return aller(trouves[Math.max(actif, 0)]);
    clearTimeout(attente);
    note.textContent = 'Recherche…';
    await chercher(texte);
    if (trouves[0]) aller(trouves[0]);
  };
  formulaire.addEventListener('submit', (e) => e.preventDefault());
  $('y-aller').addEventListener('click', valider);

  // ----- la boucle : le temps passe, la résolution suit la cadence, l'affichage dit où l'on est
  let avant = performance.now(), images = 0, duree = 0, ips = 60, saute = false, lent = 0, vif = 0;
  let lieuVu: [number, number] | null = null, lieuQuand = 0, enVol = g.fly;
  const image = (maintenant: number) => {
    requestAnimationFrame(image);
    const pause = !capturee();
    if (pause && !g.pending && (saute = !saute)) return;        // en pause : une image sur deux
    const dt = Math.min(0.05, (maintenant - avant) / 1000);
    avant = maintenant;
    g.setTime((g.tod + dt / 1200) % 1);                        // une journée en vingt minutes
    g.update(dt);
    g.render();
    if (g.fly !== enVol) dire((enVol = g.fly) ? 'en vol' : 'à pied');

    images++;
    duree += dt;
    if (duree > 0.5) {
      ips = Math.round(images / duree);
      images = duree = 0;
      if (!pause && !g.pending) {
        const max = QUALITES[qualite].max;
        lent = ips < 48 ? lent + 1 : 0;
        vif = ips > 57 ? vif + 1 : 0;
        if (lent >= 3 && echelle > 0.6 * max) {
          echelle = Math.max(0.6 * max, echelle - 0.25);
          g.setPixelRatio(echelle);
          lent = 0;
        } else if (vif >= 8 && echelle < max) {
          echelle = Math.min(max, echelle + 0.25);
          g.setPixelRatio(echelle);
          vif = 0;
        }
      }
      // Où l'on est, dans le vrai monde : le jeu compte en blocs depuis le coin nord-ouest.
      const x = emprise.x0 + g.pos.x, y = emprise.y0 + COTE - g.pos.z;
      const [lon, lat] = toWgs84(x, y);
      $('position').textContent = `altitude ${(m.base + g.pos.y).toFixed(0)} m · ${lat.toFixed(5)}° N ${Math.abs(lon).toFixed(5)}° ${lon < 0 ? 'O' : 'E'}${g.fly ? ' · en vol' : ''}${g.pending ? ' · le monde se construit…' : ''}`;
      // Le nom de la rue : redemandé tous les 40 m, pas plus d'une fois toutes les cinq secondes.
      if ((!lieuVu || Math.hypot(x - lieuVu[0], y - lieuVu[1]) > 40) && maintenant - lieuQuand > 5000) {
        lieuQuand = maintenant;
        lieuVu = [x, y];
        reverseGeocode(api, [lon, lat]).then(([r]) => r && ($('lieu').textContent = r.street ? `${r.street}, ${r.city ?? ''}` : r.label), () => {});
      }
    }
    if (annonceT > 0) {
      annonceT -= dt;
      annonce.style.opacity = String(Math.min(1, annonceT * 2));
    }
  };
  requestAnimationFrame(image);
  prevenir('pret');
}

demarrer().catch((e: unknown) => {
  const message = e instanceof Error ? e.message : 'Le monde n’a pas pu être chargé.';
  const etat = $('etat');
  etat.textContent = message;
  etat.classList.add('erreur');
  $('barre').hidden = true;
  prevenir('erreur', message);
});
