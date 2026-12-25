// Atelier du mode économie. Paramètres d'adresse :
//   vue      ensemble (défaut) | marche | proche | large | rasant | falaise      nu=1     l'habillage de l'atelier `base`, pour comparer
//   teinte   nuit | rouge | contraste | papier      niveau   0, 1, 2      cap, recul   degrés, mètres
//   trace=1  un tracé de la palette      qualite  low, medium…  pour comparer
// Mesures, dans la console ou par capture.mjs --js : `mesurer()`, `debit()`, `repos(10)`, `geste(3)`.
import type { CameraOptions } from '@parcelx/douar';
import { ECO } from '../modes/eco';
import { Scene, VIGNEMALE } from '../scene';
import type { Habillage, Niveau } from '../types';
import { NU } from './base';

const q = new URLSearchParams(location.search), nu = q.has('nu'), H = nu ? NU : ECO;
const VUES: Record<string, CameraOptions> = {
  ensemble: VIGNEMALE,
  // Altitude donnée : sans elle, la caméra part de 0 m, donc sous la montagne.
  marche: { center: [-0.1385, 42.829], elevation: 1730, distance: 1500, pitch: -89, bearing: 200 },
  proche: { center: [-0.1385, 42.829], elevation: 1730, distance: 420, pitch: -50, bearing: 200 },
  large: { ...VIGNEMALE, elevation: 2800, distance: 14000, pitch: -60 },
  rasant: { center: [-0.1472, 42.7739], elevation: 3100, distance: 5000, pitch: -9, bearing: 200 },
  falaise: { center: [-0.1472, 42.7739], elevation: 2900, distance: 1800, pitch: -25, bearing: 200 },
};
const vue = { ...(VUES[q.get('vue') ?? ''] ?? VIGNEMALE), ...(q.has('cap') && { bearing: Number(q.get('cap')) }), ...(q.has('recul') && { distance: Number(q.get('recul')) }) };
// Le niveau demandé, et non celui de cette machine ; la qualité imposée pour comparer.
const h: Habillage = Object.create(H, { reglages: { value: (n: Niveau) => ({ ...H.reglages(q.has('niveau') ? (Number(q.get('niveau')) as Niveau) : n), ...(q.has('qualite') && { quality: q.get('qualite') }) }) } });
const s = await Scene.ouvrir('carte', h, vue), { map, moteur } = s;
if (!nu && q.has('teinte')) s.branche?.regler('teinte', q.get('teinte')!);
if (q.has('trace')) map.addFile('trace', './traces/pyrenees.gpx', { color: h.palette.trace, fit: false });

// Tout ce qui part au GPU, compté à la source.
let envois = 0; const file = moteur.device.queue, envoyer = file.submit.bind(file); file.submit = (l) => { envois++; envoyer(l); };
let images = 0; map.on('render', () => { images++; });
const dodo = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Pixels, durée d'une image complète (CPU et GPU, attendue jusqu'au bout) et octets reçus pour cette vue. */
async function mesurer(n = 60) {
  const c = map.canvas, d = moteur.canvas, t: number[] = [];
  for (let i = 0; i < n; i++) { const t0 = performance.now(); map.renderFrame(); await file.onSubmittedWorkDone(); t.push(performance.now() - t0); }
  t.sort((a, b) => a - b); const p = map.progress;
  return { carte: [c.width, c.height], second: [d.width, d.height], pixels: c.width * c.height + d.width * d.height, ms: +t[n >> 1].toFixed(2), tuiles: p.layers.terrain.loaded, octets: p.bytes, dessinees: map.meshes.drawn.terrain, triangles: map.meshes.drawn.terrain * 8192 };
}
/** Travail du GPU : `n` images envoyées d'affilée puis attendues ensemble, ce qui efface les attentes entre deux images. Et le temps CPU d'une image. */
async function debit(n = 200) {
  for (let i = 0; i < 40; i++) map.renderFrame(); await file.onSubmittedWorkDone();
  const t0 = performance.now(); for (let i = 0; i < n; i++) map.renderFrame(); const t1 = performance.now(); await file.onSubmittedWorkDone();
  return { total: +((performance.now() - t0) / n).toFixed(3), cpu: +((t1 - t0) / n).toFixed(3) };
}
/** Carte immobile : images et envois au GPU en `s` secondes. */
async function repos(sec = 10) { const a = [images, moteur.mesure.images, envois]; await dodo(sec * 1000); return { secondes: sec, carte: images - a[0], second: moteur.mesure.images - a[1], envois: envois - a[2] }; }
/** Un doigt qui fait glisser la carte pendant `sec` secondes, à la cadence de l'écran. */
async function geste(sec = 3) {
  const c = map.canvas, r = c.getBoundingClientRect(), x = r.width / 2, y = r.height / 2, e = (t: string, k: number) => c.dispatchEvent(new PointerEvent(t, { pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: x + k, clientY: y, bubbles: true }));
  c.setPointerCapture = () => {}; const a = images; let ecran = 0; const t0 = performance.now(); e('pointerdown', 0);
  while (performance.now() - t0 < sec * 1000) { await new Promise(requestAnimationFrame); ecran++; e('pointermove', 60 * Math.sin((performance.now() - t0) / 400)); }
  e('pointerup', 0); return { secondes: sec, ecran, images: images - a, parSeconde: +((images - a) / sec).toFixed(1) };
}
Object.assign(window, { scene: s, mesurer, debit, repos, geste });
map.on('idle', () => { (window as unknown as { pret: boolean }).pret = true; });
