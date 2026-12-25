// Atelier des objets : la trace d'exemple, un réseau, des lieux FACTICES (tirés au sort, noms d'essai), une position.
//   ?palette=clair|noir|sombre  ?lieux=3000  ?points=20000  ?pente=1  ?brouillon=1  ?position=0  ?choisi=1  ?pictos=1
import { toL93 } from '@parcelx/douar';
import { creerObjets, picto, CameraRando, type Signe } from '../objets';
import { abscisses, pointA } from '../objets/trace';
import { Scene } from '../scene';
import type { Cadre, Famille, Genre, Habillage, Itineraire, Lieu, Mesure, Palette, Parcours, Passe, Position, V3 } from '../types';
import gpx from '../traces/pyrenees.gpx?raw';
import { NU, PALETTE } from './base';

const q = new URLSearchParams(location.search), nom = q.get('palette') ?? 'clair';
const NOIR: Palette = { trace: '#ff8a1f', traceBord: '#000000', traceFaite: '#6b4a2a', gr: '#b06a2c', grBord: '#000000', brouillon: '#3fd0ff', position: '#3fd0ff', precision: '#3fd0ff', texte: '#e8e6df', halo: '#000000', lieux: { refuge: '#ff8a1f', abri: '#ffc46b', eau: '#4fc3ff', sommet: '#c9c6bd', col: '#a8b0a0', danger: '#ff5a4a', camp: '#7fd08a', depart: '#9db4ff', service: '#a3a7b0' }, repere: 'nu', largeurTrace: 4, reperesMax: 28, tracePente: false };
const SOMBRE: Palette = { ...PALETTE, trace: '#ffcf3d', traceBord: '#10151c', traceFaite: '#7d8590', gr: '#e59a5a', grBord: '#10151c', brouillon: '#5fd4ff', position: '#5fb4ff', precision: '#5fb4ff', texte: '#f2f5f7', halo: '#10151c', lieux: { refuge: '#ff9d5c', abri: '#e3c08f', eau: '#66bdff', sommet: '#dfe5ea', col: '#b9c6bd', danger: '#ff6b5e', camp: '#86d69a', depart: '#a9bcff', service: '#b3bac6' }, repere: 'contour', largeurTrace: 5, reperesMax: 70 };
const palettes: Record<string, Palette> = { clair: { ...PALETTE, gr: '#8a5a1f' }, noir: NOIR, sombre: SOMBRE }, palette = { ...palettes[nom], tracePente: q.has('pente') };
const fonds: Record<string, string> = { clair: '#dfe4d8', noir: '#000000', sombre: '#39424d' };
const h: Habillage = { ...NU, id: nom === 'noir' ? 'eco' : 'simple', finesse: +(q.get('finesse') ?? 1), palette, theme: nom === 'clair' ? 'clair' : 'sombre', style: { ...NU.style, settings: { ...NU.style.settings, terrainColor: fonds[nom], ...(nom === 'noir' ? { skyColor: '#000000' } : {}) }, ...(nom === 'noir' ? { shaders: { terrain: 'fn surface(s: Surface) -> vec3f { let h = s.position.z; return vec3f(0.10) * step(0.93, fract(s.world.z / 50.0)); }' } } : {}) } };

if (q.has('pictos')) {
  const g: Signe[] = ['refuge', 'gite', 'cabane', 'bivouac', 'abri', 'grotte', 'source', 'fontaine', 'sommet', 'col', 'belvedere', 'lac', 'cascade', 'passage', 'camping', 'parking', 'gare', 'bus', 'toilettes', 'ravitaillement', 'viaferrata', 'debut', 'arrivee', 'nuit'];
  document.body.insertAdjacentHTML('beforeend', `<div id="pictos">${g.map((x) => `<div><b>${x}</b>${[48, 24, 16].map((t) => `<span style="width:${t}px;height:${t}px">${picto(x)}</span>`).join('')}</div>`).join('')}</div>`);
}
const s = await Scene.ouvrir('carte', h), m = s.moteur, o = await creerObjets(m), camera = new CameraRando(s.map, () => s.aspect.sobre);
m.device.addEventListener('uncapturederror', (e) => console.error((e as GPUUncapturedErrorEvent).error.message));
o.palette(palette);

const pts: V3[][] = gpx.split('<trkseg>').slice(1).map((t) => [...t.matchAll(/lat="([\d.-]+)" lon="([\d.-]+)"><ele>([\d.-]+)/g)].map((k) => [...toL93(+k[2], +k[1]), +k[3]] as V3));
const lignes = pts.map((p) => Float64Array.from(p.flat()));
/** La trace, resserrée à \`n\` points (essai de charge). */
function parcours(l: Float64Array, n: number): Parcours {
  let ligne = l; if (n) { const c = abscisses(l), t = c[c.length - 1]; ligne = new Float64Array(3 * n); const r: V3 = [0, 0, 0]; for (let i = 0; i < n; i++) ligne.set(pointA(l, c, (t * i) / (n - 1), r), 3 * i); }
  return { id: 'essai', nom: 'Essai', ligne, reperes: [], origine: 'fichier', creeLe: 0 };
}
function mesurer(p: Parcours): Mesure {
  const cum = abscisses(p.ligne), n = cum.length, pente = new Float32Array(n), a: V3 = [0, 0, 0], b: V3 = [0, 0, 0]; for (let i = 0; i < n; i++) { pointA(p.ligne, cum, cum[i] - 30, a); pointA(p.ligne, cum, cum[i] + 30, b); pente[i] = ((b[2] - a[2]) / 60) * 100; }
  return { cum, temps: cum.map((x) => x / 1.1), pente, longueur: cum[n - 1], monte: 0, descend: 0, haut: 0, bas: 0, duree: 0, effort: 3, complete: true };
}
const tout = Float64Array.from(lignes.slice(0, 4).flatMap((l) => [...l])), p = parcours(q.has('points') ? tout : lignes[1], +(q.get('points') ?? 0)), mesure = mesurer(p);

// Des lieux factices, toujours les mêmes, autour du Vignemale ; certains sur la trace.
let g = 7; const h01 = () => ((g = (g * 48271) % 2147483647) / 2147483647);
const GENRES: [Genre, Famille, number][] = [['refuge', 'refuge', 1], ['gite', 'refuge', 0.6], ['cabane', 'abri', 3], ['bivouac', 'abri', 0.8], ['abri', 'abri', 1.2], ['grotte', 'abri', 0.6], ['source', 'eau', 5], ['fontaine', 'eau', 1.5], ['sommet', 'sommet', 6], ['col', 'col', 4], ['lac', 'sommet', 2], ['cascade', 'sommet', 1.2], ['belvedere', 'sommet', 1], ['passage', 'danger', 1.5], ['camping', 'camp', 0.8], ['parking', 'depart', 1], ['bus', 'depart', 1], ['gare', 'depart', 0.2], ['toilettes', 'service', 1], ['ravitaillement', 'service', 0.6], ['viaferrata', 'danger', 0.3]];
const NOMS = ['d’essai', 'du Test', 'de la Hourquette factice', 'des Exemples', 'Longue-Épreuve', 'de Nulle-Part', 'du Grand Brouillon', 'des Oulettes factices'], TITRE: Partial<Record<Genre, string>> = { gite: 'Gîte', abri: 'Abri', viaferrata: 'Via ferrata', belvedere: 'Belvédère', sommet: 'Pic', parking: 'Parking' };
function lieu(i: number, x: number, y: number, z: number, k?: number): Lieu {
  let t = h01() * GENRES.reduce((a, b) => a + b[2], 0), j = 0; while ((t -= GENRES[j][2]) > 0) j++; const [genre, famille] = GENRES[k ?? j], titre = TITRE[genre] ?? genre[0].toUpperCase() + genre.slice(1), nomme = famille !== 'eau' && famille !== 'service' ? h01() > 0.15 : false;
  return { id: `f${i}`, genre, famille, nom: nomme ? `${titre} ${NOMS[Math.floor(h01() * NOMS.length)]}` : titre, nomme, x, y, z, source: 'osm', places: -1, poele: null, eau: null, matelas: null, couvertures: null, latrines: null, etat: h01() > 0.96 ? 'ferme' : '' };
}
const c0 = toL93(-0.1472, 42.79), lieux: Lieu[] = [], nl = +(q.get('lieux') ?? 260), etendue = nl > 1000 ? 26000 : 14000;
for (let i = 0; i < nl; i++) { if (i % 9 === 0) { const a = pointA(p.ligne, mesure.cum, h01() * mesure.longueur); lieux.push(lieu(i, a[0] + 8, a[1] - 6, a[2])); } else { const x = c0[0] + (h01() - 0.5) * etendue, y = c0[1] + (h01() - 0.5) * etendue; lieux.push(lieu(i, x, y, s.map.groundHeight(x, y) ?? NaN)); } }
if (nl) { const a = pointA(p.ligne, mesure.cum, 6200); lieux.push({ ...lieu(9999, a[0] + 20, a[1], a[2], 0), nom: 'Refuge des Oulettes factices', nomme: true, places: 80, etat: '' }); }

const it = (id: string, ref: string, reseau: Itineraire['reseau']): Itineraire => ({ id, ref, nom: ref, reseau, longueur: 0, balisage: '', emprise: [0, 0, 0, 0] });
const reseau = [lignes[0], lignes[2], lignes[3]].map((ligne, i) => ({ itineraire: it(`g${i}`, ['GR 10', 'HRP', 'GR T 27'][i], (['national', 'international', 'regional'] as const)[i]), ligne }));
if (!q.has('nu')) { o.reseau(reseau); o.lieux(lieux); }
if (q.has('avant')) o.itineraire({ ...reseau[1].itineraire, morceaux: [reseau[1].ligne, reseau[2].ligne], trous: 0 });
o.parcours(p, mesure); if (q.has('avance')) o.avance(+q.get('avance')!);
o.etapes([0, 1].map((i) => ({ de: i * 7000, a: (i + 1) * 7000, duree: 0, monte: 0, descend: 0, nuit: null, note: '' })));
function placer(a: number, precision = 14): Position { const u = pointA(p.ligne, mesure.cum, a), v = pointA(p.ligne, mesure.cum, a + 25, [0, 0, 0]), x: Position = { point: [u[0], u[1]], z: u[2], precision, cap: (Math.atan2(v[0] - u[0], v[1] - u[1]) * 180) / Math.PI, vitesse: 1.1, instant: Date.now(), simulee: true }; o.position(x); return x; }
if (q.get('position') !== '0') placer(+(q.get('position') ?? 4300), +(q.get('precision') ?? 14));
if (q.has('brouillon')) { const l: number[] = []; for (let i = 0; i < 500; i++) l.push(p.ligne[3 * i], p.ligne[3 * i + 1], p.ligne[3 * i + 2]); const b = { ...p, ligne: Float64Array.from(l), libre: Uint8Array.from({ length: 500 }, (_, i) => (i > 200 && i < 290 ? 1 : 0)) }, k = (i: number): V3 => [l[3 * i], l[3 * i + 1], l[3 * i + 2]]; o.parcours(null); o.brouillon(b, [k(0), k(120), k(200), k(290), k(400), k(499)]); }
if (q.has('choisi')) o.choisir(lieux[lieux.length - 1]);

/** Coût GPU des passes d'ici, carte exclue, à la définition d'un téléphone. */
async function cout(largeur = 1170, n = 120) {
  const x = m as unknown as { liste: Passe[]; passes: Map<string, { p: Passe }>; groupe: GPUBindGroup; c: Cadre; image(): void }, d = m.device; m.finesse = largeur / s.map.canvas.width; for (let i = 0; i < 20; i++) { x.image(); await new Promise((f) => setTimeout(f, 25)); }
  const w = m.canvas.width, hh = m.canvas.height, vue = d.createTexture({ size: [w, hh], format: m.format, usage: GPUTextureUsage.RENDER_ATTACHMENT }).createView(), r: Record<string, number | string> = { px: `${w}x${hh}` };
  const serie = async (l: Passe[]) => { const t: number[] = []; for (let k = 0; k < 5; k++) { await d.queue.onSubmittedWorkDone(); const a = performance.now(); for (let i = 0; i < n; i += 10) { const e = d.createCommandEncoder(); for (let j = 0; j < 10; j++) { const rp = e.beginRenderPass({ colorAttachments: [{ view: vue, loadOp: 'clear', storeOp: 'store' }] }); rp.setBindGroup(0, x.groupe); for (const u of l) u.dessiner?.(x.c, rp); rp.end(); } d.queue.submit([e.finish()]); } await d.queue.onSubmittedWorkDone(); t.push((performance.now() - a) / n); } return t.sort((a, b) => a - b)[2]; };
  await serie(x.liste); const vide = await serie([]); for (const [k, { p: u }] of x.passes) r[k] = +((await serie([u])) - vide).toFixed(3); r.tout = +((await serie(x.liste)) - vide).toFixed(3);
  let cpu = 0, max = 0; for (let i = 0; i < 120; i++) { s.map.camera.heading += 0.004; x.image(); cpu += m.mesure.cpu; max = Math.max(max, m.mesure.cpu); await new Promise((f) => setTimeout(f, 8)); } m.finesse = 1; return { ...r, cpuMoyen: +(cpu / 120).toFixed(2), cpuMax: +max.toFixed(2) };
}
Object.assign(window, { scene: s, o, camera, p, mesure, lieux, reseau, placer, cout, palettes, pointA, etat: () => (o as unknown as { r: { etat(): unknown } }).r.etat() });
s.map.on('idle', () => { (window as unknown as { pret: boolean }).pret = true; });
