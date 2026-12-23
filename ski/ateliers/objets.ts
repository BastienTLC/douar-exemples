// Atelier des objets : la station sur un relief blanc, un trajet et un skieur factices.
//   ?neige=0..1  ?nuit=1  ?pistes=0 (sans les lignes provisoires)  ?bouge=1 (le skieur descend)
import { lireStation, pointA } from '../donnees/station';
import { cibler, poserObjets } from '../objets';
import { ouvrir } from '../scene';
import type { Cadre, Passe, Piste, Position, Remontee, Trajet, Troncon } from '../types';

const q = new URLSearchParams(location.search), s = await lireStation(q.get('station') ?? 'courchevel');
const v = await ouvrir('carte', s, { terrain: 'mesh', buildings: 'hidden', vegetation: 'hidden', roads: 'hidden', water: 'hidden', colorMode: 'shaded', terrainColors: 'custom', terrainColor: q.has('nuit') ? '#3a4a72' : '#f2f6fb', viewDistance: 14000, edl: false });
v.moteur.device.addEventListener('uncapturederror', (e) => console.error((e as GPUUncapturedErrorEvent).error.message));
v.aspect.neige = +(q.get('neige') ?? 0); v.aspect.nuit = q.has('nuit') ? 1 : 0;
const objets = await poserObjets(v.moteur);

const tr = (o: Piste | Remontee): Troncon => ({ sorte: o.sorte, i: o.i, nom: o.nom, couleur: o.sorte === 'piste' ? o.couleur : -1, ligne: o.ligne, longueur: o.longueur, denivele: 0, duree: 60 });
/** Une piste longue, puis la remontée la plus proche de son arrivée, puis une autre piste depuis le haut. */
function trajetFactice(): Trajet {
  const p = s.pistes.filter((x) => x.usage === 0 && x.longueur > 1800 && x.nomme).sort((a, b) => b.longueur - a.longueur)[+(q.get('t') ?? 1)];
  const fin = pointA(p, p.longueur), r = s.remontees.filter((x) => x.type < 4 && x.longueur > 900).sort((a, b) => Math.hypot(a.ligne[0] - fin[0], a.ligne[1] - fin[1]) - Math.hypot(b.ligne[0] - fin[0], b.ligne[1] - fin[1]))[0], h = pointA(r, r.longueur);
  const p2 = s.pistes.filter((x) => x.usage === 0 && x.longueur > 1000 && x !== p).sort((a, b) => Math.hypot(a.ligne[0] - h[0], a.ligne[1] - h[1]) - Math.hypot(b.ligne[0] - h[0], b.ligne[1] - h[1]))[0];
  const lie = (a: number[], b: ArrayLike<number>): Troncon => ({ sorte: 'liaison', i: -1, nom: '', couleur: -1, ligne: new Float64Array([a[0], a[1], a[2], b[0], b[1], b[2]]), longueur: Math.hypot(a[0] - b[0], a[1] - b[1]), denivele: 0, duree: 20 });
  const troncons = [tr(p), lie(fin, r.ligne), tr(r), lie(h, p2.ligne), tr(p2)];
  return { troncons, ligne: new Float64Array(troncons.flatMap((t) => [...t.ligne])), longueur: troncons.reduce((a, t) => a + t.longueur, 0), descente: 0, montee: 0, duree: 0, couleurMax: 2 };
}
const trajet = trajetFactice(), piste = s.pistes[trajet.troncons[0].i];
/** Le skieur à `m` mètres du départ de la première piste. */
function skier(m: number, precision = 12): Position {
  const a = pointA(piste, m), b = pointA(piste, m + 12), cap = (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI, p: Position = { brute: [a[0], a[1]], point: [a[0], a[1]], z: a[2], precision, cap, vitesse: 11, sur: { sorte: 'piste', i: piste.i, distance: 0, abscisse: m }, instant: Date.now(), simulee: true };
  objets.skieur.mettre(p); objets.trajet.avancer(m); return p;
}
/** Derrière le skieur, comme la caméra de la page. */
function derriere(m: number, distance = 240, pitch = -30) { const p = skier(m); v.map.jumpTo({ target: [p.point[0], p.point[1], p.z!], distance, bearing: p.cap!, pitch }); return p; }
if (q.has('bouge')) { let m = 60; setInterval(() => derriere((m += 11)), 1000); }

/** Coût des passes d'ici, carte exclue, à la définition d'un téléphone (1170 px de large) : n images hors écran. */
async function mesurer(n = 240) {
  const m = v.moteur as unknown as { liste: Passe[]; groupe: GPUBindGroup; c: Cadre; image(): void }, d = v.moteur.device, pause = (ms: number) => new Promise((f) => setTimeout(f, ms));
  v.moteur.finesse = 1170 / v.map.canvas.width; for (let i = 0; i < 12; i++) { m.image(); await pause(30); }
  const w = v.moteur.canvas.width, h = v.moteur.canvas.height, vue = d.createTexture({ size: [w, h], format: v.moteur.format, usage: GPUTextureUsage.RENDER_ATTACHMENT }).createView(), r: Record<string, number | string> = { px: `${w}x${h}` };
  const serie = async (passes: Passe[]) => {
    const l: number[] = [];
    for (let k = 0; k < 7; k++) {
      await d.queue.onSubmittedWorkDone(); const t = performance.now();
      for (let i = 0; i < n; i += 20) { const e = d.createCommandEncoder(); for (let j = 0; j < 20; j++) { const p = e.beginRenderPass({ colorAttachments: [{ view: vue, loadOp: 'clear', storeOp: 'store' }] }); p.setBindGroup(0, m.groupe); for (const x of passes) x.dessiner?.(m.c, p); p.end(); } d.queue.submit([e.finish()]); }
      await d.queue.onSubmittedWorkDone(); l.push((performance.now() - t) / n);
    }
    return l.sort((a, b) => a - b)[3];
  };
  await serie(m.liste); const vide = await serie([]); r.vide = +vide.toFixed(3);
  for (const [k, p] of Object.entries(objets)) if (typeof p === 'object' && 'dessiner' in p) r[k] = +((await serie([p as Passe])) - vide).toFixed(3);
  r.tout = +((await serie(m.liste)) - vide).toFixed(3);
  let cpu = 0, max = 0; for (let i = 0; i < 90; i++) { v.map.camera.heading += 0.004; m.image(); cpu += v.moteur.mesure.cpu; max = Math.max(max, v.moteur.mesure.cpu); await pause(8); }
  v.moteur.finesse = 1; return { ...r, cpuMoyen: +(cpu / 90).toFixed(2), cpuMax: +max.toFixed(2) };
}
Object.assign(window, { ski: { ...v, objets, trajet, piste, skier, derriere, mesurer, cibler: (x: number, y: number) => cibler({ map: v.map, station: s, aspect: v.aspect, niveau: v.niveau }, x, y) } });
v.map.on('idle', () => { (window as unknown as { pret: boolean }).pret = true; });
