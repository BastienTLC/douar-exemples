// Atelier « Sur le terrain » : guidage, sortie, météo, soleil, secours et hors-ligne, branchés sur la carte nue.
//   ?simuler=4  GPS simulé     ?horsligne  sw.js allumé     ?gps  démarrer tout de suite     ?simple  la vraie carte simple
import { toL93, toWgs84 } from '@parcelx/douar';
import { API, CLE } from '../cle';
import { Scene } from '../scene';
import { creerTerrain, CREDIT_METEO, limiteNeige } from '../terrain/index';
import { cumuler, denivele, pointA } from '../terrain/ligne';
import type { HeureMeteo, Parcours, Sortie, V2 } from '../types';
import { NU } from './base';

const W = window as unknown as { pret: boolean }, P = new URLSearchParams(location.search), $ = (s: string) => document.querySelector(s) as HTMLElement;
let scene: Scene | null = null;
const terrain = creerTerrain({ hauteur: (x, y) => scene?.map.groundHeight(x, y) ?? null, api: API, cle: CLE });
const tenu = await terrain.installer();

const gpx = await (await fetch('./traces/pyrenees.gpx')).text(), i = Number(P.get('trace') ?? 2), brut = gpx.split('<trk>')[i + 1], O: number[] = [];
for (const m of brut.matchAll(/<trkpt lat="([-\d.]+)" lon="([-\d.]+)">\s*<ele>([-\d.]+)/g)) O.push(...toL93(+m[2], +m[1]), +m[3]);
const parcours: Parcours = { id: `atelier-${i}`, nom: /<name>([^<]+)/.exec(brut)![1], ligne: Float64Array.from(O), reperes: [], origine: 'fichier', creeLe: 0 }, L = parcours.ligne, C = cumuler(L);

const vals = new Map<string, string>(); let prevu = false;
const dire = (k: string, v: string, alerte = false) => { vals.set(k, alerte ? `<span class="alerte">${v}</span>` : v); if (!prevu) { prevu = true; requestAnimationFrame(() => { prevu = false; $('#tableau table').innerHTML = [...vals].map(([a, b]) => `<tr><td>${a}<td>${b}`).join(''); }); } };
const h = (d: Date | number | null) => (d === null ? '—' : new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(d)), km = (m: number) => `${(m / 1000).toFixed(2)} km`, duree = (s: number) => `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
dire('Parcours', `${parcours.nom}, ${km(C[C.length - 1])}, +${denivele(L).monte.at(-1)!.toFixed(0)} m`); dire('Hors ligne', tenu ? 'sw.js tient la page' : 'sw.js éteint');

let ici: V2 | null = null, faite = 0;
terrain.surPosition = (p, e) => { ici = p?.point ?? null; dire('GPS', p ? `${e}${p.simulee ? ', simulé' : ''} · à ${p.precision.toFixed(0)} m · ${p.z?.toFixed(0) ?? '?'} m · cap ${p.cap?.toFixed(0) ?? '—'}° · ${(p.vitesse * 3.6).toFixed(1)} km/h` : e); if (p) { const c = terrain.coordonnees(p.point); dire('Secours', `${c.degres}<br>${c.dms}<br>${c.utm}<br>${c.lambert}`); scene?.map.invalidate(); } marquer(); };
terrain.surGuidage = (g) => { if (!g) return; faite = g.abscisse; dire('Guidage', `${km(g.abscisse)} faits, ${km(g.reste)} restent, +${g.resteMonte.toFixed(0)} m −${g.resteDescend.toFixed(0)} m, ${duree(g.dureeReste)}, arrivée ${h(g.arrivee)} · allure ${terrain.allure.toFixed(2)}${g.arrive ? ' · arrivé' : ''}`); dire('Écart', g.horsTrace ? `HORS TRACE à ${g.ecart.toFixed(0)} m, revenir au ${g.capRetour?.toFixed(0)}°` : `${g.ecart.toFixed(0)} m`, g.horsTrace); };
const ditSortie = (s: Sortie | null) => dire('Sortie', s ? `${s.fin ? 'finie' : s.pause ? 'en pause' : 'en cours'} · ${km(s.distance)} · +${s.monte.toFixed(0)} −${s.descend.toFixed(0)} m · ${duree(s.enMouvement)} en marche · ${s.ligne.length / 3} points` : '—'); terrain.surSortie = ditSortie;
terrain.surReseau = (o) => dire('Réseau', o ? 'oui' : 'non'); dire('Réseau', terrain.enLigne ? 'oui' : 'non');
void terrain.batterie().then((b) => dire('Batterie', b ? `${(b.niveau * 100).toFixed(0)} %${b.charge ? ', en charge' : ''}` : 'inconnue'));

const [mx, my, mz] = pointA(L, C, C[C.length - 1] / 2), [lon, lat] = toWgs84(mx, my), s = terrain.soleil(lon, lat, new Date()), k = terrain.crepuscule(lon, lat, new Date());
dire('Soleil', `lever ${h(s.lever)}, coucher ${h(s.coucher)} · on y voit de ${h(k.aube)} à ${h(k.nuit)}`);
const meteo = () => terrain.meteo(lon, lat, mz).then((H: HeureMeteo[]) => { const p = H.filter((x) => x.instant > Date.now() - 36e5).slice(0, 4), e = terrain.meteoEtat(lon, lat, mz); dire('Météo', `${p.map((x) => `${h(x.instant)} ${x.temperature.toFixed(0)}° vent ${(x.vent * 3.6).toFixed(0)} km/h ${x.pluie ? `${x.pluie.toFixed(1)} mm ` : ''}${x.symbole}`).join('<br>')}<br>limite pluie-neige vers ${limiteNeige(p[0], mz)} m · calculée à ${h(e?.le ?? null)}${e?.perimee ? ' (dépassée)' : ''} · ${CREDIT_METEO.nom}, ${CREDIT_METEO.licence}`); return H.length; }, (e: Error) => { dire('Météo', e.message, true); return -1; });

const bouton = (nom: string, f: () => void) => { const b = document.createElement('button'); b.textContent = nom; b.onclick = f; $('#boutons').append(b); };
const depart = () => { terrain.guider(parcours); terrain.gps(true); terrain.eveil(true); };
const preparer = () => terrain.preparer(parcours, (p, o) => dire('Préparation', `${(p * 100).toFixed(0)} % · ${(o / 1e6).toFixed(1)} Mo`)).then((r) => { dire('Préparation', `${r.tuiles} tuiles, ${(r.octets / 1e6).toFixed(1)} Mo rangés`); return r; }, (e: Error) => { dire('Préparation', e.message, true); return e.message; });
bouton('Partir', depart); bouton('Enregistrer', () => terrain.enregistrer('demarrer')); bouton('Finir', () => terrain.enregistrer('finir')); bouton('Météo', () => void meteo()); bouton('Préparer', () => void preparer());

// Les marques : la trace et la position, projetées à la main ; objets/ fait cela bien mieux.
const toile = $('#marques') as HTMLCanvasElement, c2 = toile.getContext('2d')!;
function marquer() {
  const m = scene?.map; if (!m) return; const r = devicePixelRatio; if (toile.width !== innerWidth * r) { toile.width = innerWidth * r; toile.height = innerHeight * r; toile.style.width = innerWidth + 'px'; }
  c2.setTransform(r, 0, 0, r, 0, 0); c2.clearRect(0, 0, innerWidth, innerHeight); c2.lineWidth = 4; c2.lineJoin = 'round';
  for (const [a, b, t] of [[0, faite, '#8a8f98'], [faite, Infinity, '#d6246e']] as const) { c2.strokeStyle = t; c2.beginPath(); let suite = false; for (let n = 0; n < C.length; n++) { if (C[n] < a - 40 || C[n] > b + 40) continue; const q = m.project([L[3 * n], L[3 * n + 1], (m.groundHeight(L[3 * n], L[3 * n + 1]) ?? L[3 * n + 2]) + 2]); if (!q) { suite = false; continue; } if (suite) c2.lineTo(q[0], q[1]); else c2.moveTo(q[0], q[1]); suite = true; } c2.stroke(); }
  const q = ici && m.project([ici[0], ici[1], m.groundHeight(ici[0], ici[1]) ?? 0]); if (q) { c2.fillStyle = '#1d5bd6'; c2.strokeStyle = '#fff'; c2.beginPath(); c2.arc(q[0], q[1], 8, 0, 7); c2.fill(); c2.stroke(); }
}
const [clon, clat] = toWgs84(mx, my);
Object.assign(window, { terrain, parcours, preparer, meteo, depart });
try {
  scene = await Scene.ouvrir('carte', P.has('simple') ? (await import('../modes/simple/index')).SIMPLE : NU, { center: [clon, clat], elevation: mz, distance: Number(P.get('d') ?? 4200), pitch: -42, bearing: 200 }); Object.assign(window, { scene });
  scene.map.on('render', marquer); let n = 0; scene.map.on('idle', () => { marquer(); if (!n++ && tenu) void terrain.garderPage(); W.pret = true; });
} catch (e) { dire('Carte', String(e), true); }
if (P.has('gps')) depart();
