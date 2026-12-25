// Atelier des parcours : tracer à la main sur la vraie carte, ouvrir un fichier, et essayer ce que Node n'a pas
// (IndexedDB, partage, relief chargé).   ?gaube=1 pose trois points, du Pont d'Espagne aux Oulettes   ?essais=1
import { toWgs84, type CameraOptions } from '@parcelx/douar';
import { API, CLE } from '../cle';
import { creerOutils, creerTraceur } from '../parcours';
import { DIN } from '../parcours/mesurer';
import { Scene } from '../scene';
import type { Parcours } from '../types';
import trace from '../traces/pyrenees.gpx?raw';
import { NU } from './base';

const q = new URLSearchParams(location.search), $ = (id: string) => document.getElementById(id)!, VUE: CameraOptions = { center: [-0.142, 42.812], distance: 9000, pitch: -52, bearing: 180 };
const s = await Scene.ouvrir('carte', NU, VUE), hauteur = (x: number, y: number) => s.map.groundHeight(x, y), outils = creerOutils({ hauteur }), T = creerTraceur({ hauteur, api: API, cle: CLE, altitudes: outils.altitudes });
const km = (m: number) => (m / 1000).toFixed(1).replace('.', ',') + ' km', hm = (x: number) => `${Math.floor(x / 3600)} h ${String(Math.floor((x % 3600) / 60)).padStart(2, '0')}`;

type Traits = { type: 'FeatureCollection'; features: object[] };
const donnees = (): Traits => {
  const f: object[] = [], p = T.parcours, l = p?.ligne; if (p && l) for (let i = 0, n = l.length / 3; i + 1 < n;) { const libre = p.libre![i], c: number[][] = []; do c.push(toWgs84(l[3 * i], l[3 * i + 1])); while (++i + 1 < n && p.libre![i] === libre); c.push(toWgs84(l[3 * i], l[3 * i + 1])); f.push({ type: 'Feature', properties: { couleur: libre ? '#e08a00' : '#d6246e' }, geometry: { type: 'LineString', coordinates: c } }); }
  for (const v of T.points) f.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: toWgs84(v[0], v[1]) } }); return { type: 'FeatureCollection', features: f };
};
s.map.addSource('trace', { type: 'geojson', data: donnees() as never }); const src = s.map.getSource('trace')!;
s.map.addLayer({ id: 'trace-l', type: 'line', source: 'trace', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': ['get', 'couleur'], 'line-width': 5 } });
s.map.addLayer({ id: 'trace-p', type: 'circle', source: 'trace', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-color': '#ffffff', 'circle-radius': 7, 'circle-stroke-color': '#1d5bd6', 'circle-stroke-width': 3 } });

const ETATS = { pret: '', cherche: ' · cherche un chemin…', 'sans-chemin': ' · aucun chemin par ici, tracé tout droit', 'hors-ligne': ' · pas de réseau, tracé tout droit' };
const boutons: [string, () => unknown, () => boolean][] = [['Annuler', () => T.annuler(), () => T.peutAnnuler], ['Refaire', () => T.refaire(), () => T.peutRefaire], ['Boucler', () => T.boucler(), () => T.points.length > 1], ['Aller-retour', () => T.allerRetour(), () => T.points.length > 1], ['Inverser', () => T.inverser(), () => T.points.length > 1], ['Effacer', () => T.effacer(), () => T.points.length > 0], ['Aimant', () => { T.aimant = !T.aimant; peindre(); }, () => true], ['Exporter', () => outils.exporter(T.parcours!), () => !!T.parcours]];
$('outils').innerHTML = boutons.map(([n]) => `<button>${n}</button>`).join('') + '<label class="b">Ouvrir<input type="file" accept=".gpx,.kml,.geojson,.json" hidden></label>';
const B = [...$('outils').querySelectorAll('button')]; B.forEach((b, i) => { b.onclick = () => void boutons[i][1](); });
$('outils').querySelector('input')!.onchange = async (e) => { const f = (e.target as HTMLInputElement).files![0]; try { T.commencer(await outils.altitudes(outils.lire(await f.text(), f.name)[0])); } catch (x) { $('titre').textContent = (x as Error).message; } };
function peindre() {
  const p = T.parcours; src.setData(donnees() as never); B.forEach((b, i) => { b.disabled = !boutons[i][2](); }); B[6].style.fontWeight = T.aimant ? '700' : '400'; if (!p) { $('titre').textContent = `Touchez la carte pour poser un point${ETATS[T.etat]}`; $('profil').innerHTML = ''; return; }
  const m = outils.mesurer(p, DIN), n = m.cum.length, pas = Math.max(1, Math.floor(n / 400)); $('titre').textContent = `${km(m.longueur)} · +${m.monte.toFixed(0)} m −${m.descend.toFixed(0)} m · ${hm(m.duree)} · effort ${m.effort}/5${m.complete ? '' : ' · altitudes incomplètes'}${ETATS[T.etat]}`;
  const h = Math.max(50, m.haut - m.bas), pts: string[] = []; for (let i = 0; i < n; i += pas) pts.push(`${((1000 * m.cum[i]) / m.longueur).toFixed(1)},${(95 - (90 * (p.ligne[3 * i + 2] - m.bas)) / h).toFixed(1)}`); $('profil').setAttribute('viewBox', '0 0 1000 100'); $('profil').innerHTML = `<polygon points="0,100 ${pts.filter((v) => !v.includes('NaN')).join(' ')} 1000,100" fill="#d6246e55"/>`;
}
T.surChange = peindre; T.commencer(); s.map.on('click', (h) => { if (h) void T.poser(h.pos[0], h.pos[1]); });
if (q.has('gaube')) { await T.poser(443_348, 6_199_770); await T.poser(443_025, 6_197_835); await T.poser(443_200, 6_193_900); }

async function essais() {
  const r: string[] = [], dire = (n: string, ok: boolean, d = '') => { r.push(`${ok ? 'ok   ' : 'ÉCHEC'} ${n}${d ? ' : ' + d : ''}`); }, P = outils.lire(trace, 'pyrenees.gpx'), p: Parcours = P[1];
  const relief: number[] = []; for (let i = 0; i < p.ligne.length; i += 3) { const h = hauteur(p.ligne[i], p.ligne[i + 1]); if (h !== null) relief.push(Math.abs(h - p.ligne[i + 2])); } relief.sort((a, b) => a - b); dire('relief chargé contre la trace', relief.length > 0 && relief[relief.length >> 1] < 15, `${relief.length} points sur ${p.ligne.length / 3}, écart médian ${relief[relief.length >> 1]?.toFixed(1)} m`);
  await outils.garder(p); await outils.garder({ ...P[2], libre: new Uint8Array(P[2].ligne.length / 3) }); let g = await outils.gardes(); const o = await outils.ouvrir(p.id); dire('IndexedDB : garder, lister, ouvrir', g.some((x) => x.id === p.id && Math.abs(x.monte - 2046) < 2) && !!o && o.ligne.every((v, i) => v === p.ligne[i]) && o.nom === p.nom, `${g.length} gardés`);
  await outils.oublier(p.id); await outils.oublier(P[2].id); g = await outils.gardes(); dire('oublier', !g.some((x) => x.id === p.id) && (await outils.ouvrir(p.id)) === null);
  let nom = '', taille = 0; const clic = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { nom = this.download; void fetch(this.href).then((x) => x.text()).then((t) => { taille = t.length; }); }; await outils.exporter(p); await new Promise((f) => setTimeout(f, 200)); const seul = nom, partages: File[] = []; dire('téléchargement', matchMedia('(pointer: coarse)').matches || (seul === 'pont-d-espagne-vignemale.gpx' && taille > 50_000), `${seul}, ${taille} octets`);
  const mm = window.matchMedia; window.matchMedia = () => ({ matches: true }) as MediaQueryList; Object.assign(navigator, { canShare: () => true, share: async (d: ShareData) => { partages.push(...d.files!); throw new DOMException('', 'AbortError'); } }); nom = ''; await outils.exporter(p); dire('feuille de partage, refermée sans rien télécharger', partages[0]?.name === 'pont-d-espagne-vignemale.gpx' && nom === ''); window.matchMedia = mm; HTMLAnchorElement.prototype.click = clic;
  const l = outils.lien(p)!; dire('lien', outils.depuisLien(l)?.nom === p.nom, `${l.length} caractères`); const t0 = performance.now(), doc = new DOMParser().parseFromString(outils.gpx(p), 'application/xml'); dire('GPX relu par le navigateur', !doc.querySelector('parsererror') && doc.querySelectorAll('trkpt').length === p.ligne.length / 3, `${(performance.now() - t0).toFixed(0)} ms`);
  $('essais').textContent = r.join('\n'); return r;
}
Object.assign(window, { scene: s, T, outils, ...(q.has('essais') ? { resultats: await essais() } : {}) }); s.map.on('idle', () => { (window as unknown as { pret: boolean }).pret = true; });
