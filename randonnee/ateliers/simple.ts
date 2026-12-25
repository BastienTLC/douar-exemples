// Atelier : le mode simple. ?vue=pres|loin|haut|aplomb|rasant|lac|chalet, ?nuit=0..1, ?niveau=0..2, ?courbes=0, ?noms=0, ?trace=1
import type { CameraOptions } from '@parcelx/douar';
import { SIMPLE } from '../modes/simple';
import { Scene, VIGNEMALE } from '../scene';
import type { Habillage, Niveau } from '../types';

const VUES: Record<string, CameraOptions> = {
  loin: VIGNEMALE,
  pres: { center: [-0.1392, 42.8362], elevation: 1735, distance: 320, pitch: -32, bearing: 190 },
  chalet: { center: [-0.1392, 42.8344], elevation: 1735, distance: 110, pitch: -22, bearing: 160 },
  haut: { center: [-0.1472, 42.7739], elevation: 2500, distance: 30000, pitch: -50, bearing: 0 },
  aplomb: { center: [-0.1472, 42.7739], distance: 5200, pitch: -89, bearing: 0 },
  rasant: { center: [-0.1400, 42.7960], elevation: 2250, distance: 2200, pitch: -9, bearing: 195 },
  lac: { center: [-0.1395, 42.8310], elevation: 1725, distance: 1500, pitch: -28, bearing: 190 },
};
const q = new URLSearchParams(location.search), n = q.get('niveau');
const h: Habillage = n === null ? SIMPLE : { ...SIMPLE, reglages: () => SIMPLE.reglages(Number(n) as Niveau) };
const s = await Scene.ouvrir('carte', h, VUES[q.get('vue') ?? 'loin']);
s.aspect.nuit = Number(q.get('nuit') ?? 0);
for (const cle of ['courbes', 'noms']) if (q.get(cle) === '0') s.branche?.regler(cle, false);
if (q.get('trace')) {
  // La trace d'essai, aux couleurs de la palette : pour juger si le fond reste calme dessous.
  const p = SIMPLE.palette, gpx = new URL('../traces/pyrenees.gpx', import.meta.url).href;
  s.map.addSource('trace', { type: 'geojson', data: gpx });
  s.map.addLayer({ id: 'bord', type: 'line', source: 'trace', paint: { 'line-color': p.traceBord, 'line-width': p.largeurTrace + 4 } });
  s.map.addLayer({ id: 'coeur', type: 'line', source: 'trace', paint: { 'line-color': p.trace, 'line-width': p.largeurTrace } });
}
s.moteur.redessiner();
Object.assign(window, { scene: s });
s.map.on('idle', () => { (window as unknown as { pret: boolean }).pret = true; });
