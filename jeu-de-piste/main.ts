// Jeu de piste : un personnage marche dans une vraie ville, sur la carte Douar en thème « aventure »,
// et ramasse des balises. Tout passe par l'API publique du SDK :
//   - DouarMap.create({ style: 'aventure', interactive: false }) : la carte, sans sa navigation ;
//   - map.addModel(...)   : le personnage et les balises, des fichiers .glb animés ;
//   - map.groundHeight()  : la hauteur du sol sous les pieds, lue dans le terrain chargé ;
//   - map.jumpTo(...)     : la caméra qui suit, à chaque image ;
//   - map.reverseGeocode(): le nom de la rue où l'on se trouve.
// Le reste (manette, gestes, règles du jeu) est du code de page ordinaire.

import { DouarMap, toL93, UnsupportedError, type Model } from '@parcelx/douar';

// Les modèles sont à côté du code : Vite donne leur adresse.
import BALISE from './modeles/balise.glb?url';
import EXPLORATEUR from './modeles/explorateur.glb?url';

// ---------------------------------------------------------------- réglages
/** Adresse de l'API et clé de la page : variables d'environnement de Vite (voir le README). */
const API_URL: string | undefined = import.meta.env.VITE_DOUAR_API;
const API_KEY: string = import.meta.env.VITE_DOUAR_KEY_JEU_DE_PISTE || import.meta.env.VITE_DOUAR_KEY || '';

const VILLES: Record<string, { nom: string; centre: [number, number]; cap: number }> = {
  quimper: { nom: 'Quimper', centre: [-4.1024, 47.9958], cap: 20 },
  paris: { nom: 'Paris', centre: [2.3212, 48.8656], cap: -65 },
  chamonix: { nom: 'Chamonix', centre: [6.8696, 45.9232], cap: 150 },
  'saint-malo': { nom: 'Saint-Malo', centre: [-2.0262, 48.6493], cap: 0 },
};

/** Le personnage est grossi pour se lire sur la carte, comme dans les jeux du genre. */
const TAILLE = 2.6;
const VITESSE = 9;            // m/s, manette à fond
const NB_BALISES = 7;
const PORTEE = 4.2;           // m : distance à laquelle une balise est ramassée
const PRES = 45, LOIN = 190;  // m : couronne où les balises apparaissent

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------------------------------------------------------------- entrées
/** La manette et le clavier : une direction à l'écran, x vers la droite, y vers le haut, 0 à 1. */
const entree = { x: 0, y: 0 };
const touches = new Set<string>();

function manette() {
  const socle = $('manette'), pouce = $('pouce');
  let doigt = -1;
  const lire = (e: PointerEvent) => {
    const r = socle.getBoundingClientRect(), rayon = r.width / 2 - 20;
    let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy);
    if (d > rayon) {
      dx *= rayon / d;
      dy *= rayon / d;
    }
    pouce.style.transform = `translate(${dx}px, ${dy}px)`;
    entree.x = dx / rayon;
    entree.y = -dy / rayon;
  };
  const lacher = (e: PointerEvent) => {
    if (e.pointerId !== doigt) return;
    doigt = -1;
    entree.x = entree.y = 0;
    pouce.style.transform = '';
    socle.classList.remove('tenue');
  };
  socle.addEventListener('pointerdown', (e) => {
    doigt = e.pointerId;
    capturer(socle, doigt);
    socle.classList.add('tenue');
    lire(e);
    $('aide').classList.add('vue');
  });
  socle.addEventListener('pointermove', (e) => e.pointerId === doigt && lire(e));
  socle.addEventListener('pointerup', lacher);
  socle.addEventListener('pointercancel', lacher);

  // Clavier : les touches par leur place (ZQSD sur un clavier français, WASD ailleurs), et les flèches.
  const utiles = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'KeyQ', 'KeyE'];
  window.addEventListener('keydown', (e) => {
    if (!utiles.includes(e.code) || e.metaKey || e.ctrlKey) return;
    touches.add(e.code);
    e.preventDefault();
    $('aide').classList.add('vue');
  });
  window.addEventListener('keyup', (e) => touches.delete(e.code));
  window.addEventListener('blur', () => touches.clear());
}

/** Le geste reste à l'élément où il a commencé, même quand le doigt en sort. */
function capturer(el: HTMLElement, doigt: number) {
  try {
    el.setPointerCapture(doigt);
  } catch {
    /* pointeur déjà relâché */
  }
}

/** La direction demandée, manette ou clavier, de longueur 1 au plus. */
function direction(): [number, number] {
  let x = entree.x, y = entree.y;
  const t = (...codes: string[]) => (codes.some((c) => touches.has(c)) ? 1 : 0);
  x += t('KeyD', 'ArrowRight') - t('KeyA', 'ArrowLeft');
  y += t('KeyW', 'ArrowUp') - t('KeyS', 'ArrowDown');
  const l = Math.hypot(x, y);
  return l > 1 ? [x / l, y / l] : [x, y];
}

/** La vue : son cap (degrés), sa distance au personnage, tournés et approchés par les gestes. */
const vue = { cap: 0, distance: 46, inclinaison: -34 };

function gestes() {
  const zone = $('gestes');
  const doigts = new Map<number, { x: number; y: number }>();
  let ecart = 0;
  zone.addEventListener('pointerdown', (e) => {
    capturer(zone, e.pointerId);
    doigts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    ecart = 0;
  });
  zone.addEventListener('pointermove', (e) => {
    const d = doigts.get(e.pointerId);
    if (!d) return;
    if (doigts.size === 1) {
      vue.cap -= (e.clientX - d.x) * 0.35;
      vue.inclinaison = Math.max(-70, Math.min(-18, vue.inclinaison - (e.clientY - d.y) * 0.15));
    }
    d.x = e.clientX;
    d.y = e.clientY;
    if (doigts.size === 2) {
      const [a, b] = [...doigts.values()];
      const now = Math.hypot(a.x - b.x, a.y - b.y);
      if (ecart) zoom(ecart / now);
      ecart = now;
    }
  });
  const fin = (e: PointerEvent) => {
    doigts.delete(e.pointerId);
    ecart = 0;
  };
  zone.addEventListener('pointerup', fin);
  zone.addEventListener('pointercancel', fin);
  zone.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoom(Math.exp(e.deltaY * 0.0015));
  }, { passive: false });
}

function zoom(facteur: number) {
  vue.distance = Math.max(22, Math.min(260, vue.distance * facteur));
}

// ---------------------------------------------------------------- le jeu
interface Balise { modele: Model; x: number; y: number }

async function partie(map: DouarMap, ville: keyof typeof VILLES) {
  const { centre, cap } = VILLES[ville];
  let [x, y] = toL93(centre[0], centre[1]);
  // Le sol sous les pieds : le terrain chargé par la carte, et d'ici là l'altimétrie de l'IGN.
  let z = await map.queryElevation(centre[0], centre[1]);
  vue.cap = cap;

  const heros = await map.addModel('heros', {
    url: EXPLORATEUR,
    position: [x, y, z],
    bearing: cap,
    scale: TAILLE,
    animation: 'Repos',
    shadow: true,
  });

  // Les balises : le même fichier pour toutes, lu une seule fois.
  const hasard = (a: number, b: number) => a + Math.random() * (b - a);
  const place = (vers?: number): [number, number] => {
    // Plutôt devant soi quand on marche, n'importe où au départ.
    const angle = vers === undefined ? hasard(0, 2 * Math.PI) : vers + hasard(-1.3, 1.3);
    const d = hasard(PRES, LOIN);
    return [x + Math.sin(angle) * d, y + Math.cos(angle) * d];
  };
  const balises: Balise[] = await Promise.all(Array.from({ length: NB_BALISES }, async (_, i) => {
    const [bx, by] = place();
    const modele = await map.addModel(`balise-${i}`, {
      url: BALISE,
      position: [bx, by],
      lift: 1.6,
      scale: 3.2,
      animation: 'Tourne',
      shadow: 1.1,
    });
    return { modele, x: bx, y: by };
  }));

  $('score').textContent = '0';
  let score = 0, parcouru = 0, capHeros = cap, joie = 0, zVue = z;
  let lieuVu: [number, number] | null = null, lieuDemande = 0;
  let arret = false;
  let avant = performance.now();

  const image = (maintenant: number) => {
    if (arret) return;
    requestAnimationFrame(image);
    const dt = Math.min(0.1, (maintenant - avant) / 1000);
    avant = maintenant;

    // La vue tourne aussi au clavier.
    vue.cap += ((touches.has('KeyE') ? 1 : 0) - (touches.has('KeyQ') ? 1 : 0)) * 90 * dt;

    // La direction de la manette est lue dans le repère de la vue : « haut » s'éloigne de la caméra.
    const [jx, jy] = direction();
    const force = Math.hypot(jx, jy);
    const a = (vue.cap * Math.PI) / 180;
    const est = jx * Math.cos(a) + jy * Math.sin(a), nord = -jx * Math.sin(a) + jy * Math.cos(a);
    if (force > 0.05) {
      const pas = VITESSE * dt;
      x += est * pas;
      y += nord * pas;
      parcouru += force * pas;
      // Le personnage se tourne vers sa marche, par le plus court.
      const voulu = (Math.atan2(est, nord) * 180) / Math.PI;
      const ecart = ((voulu - capHeros + 540) % 360) - 180;
      capHeros += ecart * Math.min(1, dt * 10);
    }
    z = map.groundHeight(x, y) ?? z;
    heros.setPosition([x, y, z]).setBearing(capHeros);
    if (maintenant < joie) heros.play('Joie', { loop: false, fade: 0.1 });
    else if (force > 0.6) heros.play('Course', { speed: 0.75 + 0.35 * force });
    else if (force > 0.05) heros.play('Marche', { speed: 0.7 + force });
    else heros.play('Repos');

    // La caméra suit le personnage, un peu au-dessus de sa tête, sans à-coup sur le relief.
    zVue += (z - zVue) * Math.min(1, dt * 6);
    map.jumpTo({ target: [x, y, zVue + 1.4 * TAILLE], distance: vue.distance, bearing: vue.cap, pitch: vue.inclinaison });

    // Les balises : ramassée à portée, replacée devant quand elle est trop loin derrière.
    let proche: Balise | null = null, dProche = Infinity;
    for (const b of balises) {
      let d = Math.hypot(b.x - x, b.y - y);
      if (d < PORTEE) {
        score++;
        joie = maintenant + 850;
        gain(score);
        [b.x, b.y] = place(force > 0.05 ? Math.atan2(est, nord) : undefined);
        b.modele.setPosition([b.x, b.y]);
        d = Math.hypot(b.x - x, b.y - y);
      } else if (d > LOIN * 2.2) {
        [b.x, b.y] = place(force > 0.05 ? Math.atan2(est, nord) : undefined);
        b.modele.setPosition([b.x, b.y]);
        d = Math.hypot(b.x - x, b.y - y);
      }
      if (d < dProche) {
        dProche = d;
        proche = b;
      }
    }
    if (proche) {
      // La flèche pointe vers la balise la plus proche, dans le repère de l'écran.
      const vers = (Math.atan2(proche.x - x, proche.y - y) * 180) / Math.PI - vue.cap;
      $('cap').hidden = false;
      $('cap').querySelector('svg')!.style.transform = `rotate(${vers}deg)`;
      $('cap-m').textContent = `${Math.round(dProche)} m`;
    }
    $('distance').textContent = Math.round(parcouru).toLocaleString('fr-FR');

    // Le nom du lieu : redemandé tous les 40 m, pas plus d'une fois toutes les quatre secondes.
    if ((!lieuVu || Math.hypot(x - lieuVu[0], y - lieuVu[1]) > 40) && maintenant - lieuDemande > 4000) {
      lieuDemande = maintenant;
      lieuVu = [x, y];
      map.reverseGeocode([x, y, z]).then(
        ([r]) => r && !arret && ($('lieu').textContent = r.street ? `${r.street}, ${r.city ?? ''}` : r.label),
        () => {},
      );
    }
  };
  requestAnimationFrame(image);

  return () => {
    arret = true;
    heros.remove();
    for (const b of balises) b.modele.remove();
  };
}

function gain(score: number) {
  $('score').textContent = String(score);
  for (const [id, classe] of [['score', 'saute'], ['gain', 'monte']] as const) {
    const el = $(id);
    el.classList.remove(classe);
    void el.offsetWidth;   // relance l'animation
    el.classList.add(classe);
  }
  $('gain').textContent = '+1';
}

// ---------------------------------------------------------------- démarrage
/**
 * Embarqué dans une autre page (un <iframe>), l'exemple lui dit où il en est : prêt, ou pourquoi il
 * ne peut pas démarrer. Rien de privé dans ce message : toute page peut le recevoir.
 */
function prevenir(etat: 'pret' | 'erreur', message?: string) {
  if (window.parent !== window) window.parent.postMessage({ source: 'douar-exemple', exemple: 'jeu-de-piste', etat, message }, '*');
}

/**
 * La première vue est là : le relief, ce qu'il porte, et la nature du sol proche, qui le colore. L'événement `idle` du
 * SDK demande une caméra immobile : ici, elle suit le personnage à chaque image, il ne viendrait jamais.
 * `max` : l'attente la plus longue (ms).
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

async function demarrer() {
  const attente = $('attente'), texte = $('attente-texte');
  const choix = $<HTMLSelectElement>('ville');
  choix.innerHTML = Object.entries(VILLES).map(([k, v]) => `<option value="${k}">${v.nom}</option>`).join('');
  const demandee = new URLSearchParams(location.search).get('ville') ?? '';
  let ville = demandee in VILLES ? demandee : 'quimper';
  choix.value = ville;

  let map: DouarMap;
  try {
    map = await DouarMap.create({
      container: 'carte',
      apiUrl: API_URL,
      accessKey: API_KEY,
      center: VILLES[ville].centre,
      distance: vue.distance,
      bearing: VILLES[ville].cap,
      pitch: vue.inclinaison,
      style: 'aventure',
      theme: 'light',
      // Le jeu tient la caméra : la carte ne lit ni la souris, ni le clavier, ni la molette.
      interactive: false,
      keyboard: false,
      scrollZoom: false,
      // Des arbres plus petits que nature : le personnage reste visible sous les alignements.
      // appearFx 'none' : les tuiles arrivent sans fondu tramé, qui se voit trop quand on marche.
      settings: { quality: 'high', adaptive: false, budgetMB: 384, treeScale: 0.8, appearFx: 'none' },
    });
  } catch (e) {
    texte.textContent = e instanceof UnsupportedError
      ? 'Ce jeu demande WebGPU : Chrome ou Edge 113+, Safari 26+, Firefox 141+.'
      : 'La carte n’a pas pu démarrer.';
    prevenir('erreur', texte.textContent);
    return;
  }
  manette();
  gestes();

  let fin = await partie(map, ville);
  await vueChargee(map, 6000);
  attente.classList.add('finie');
  prevenir('pret');

  choix.addEventListener('change', async () => {
    fin();
    ville = choix.value;
    $('lieu').textContent = '…';
    fin = await partie(map, ville);
    choix.blur();
  });
  Object.assign(window, { douar: { map } });
}

void demarrer();
