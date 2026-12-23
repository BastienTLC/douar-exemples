// Atelier : un trajet, un GPS vrai ou simulé, le guidage et la sortie en toutes lettres, et le hors-ligne.
//   ?station=slug  ?sans-carte  ?horsligne (allume sw.js)  ?vite=8 (fois le temps réel)
import { lireStation } from '../donnees/station';
import { raison, trajet } from '../navigation/graphe';
import { Gps, simulerTrajet } from '../navigation/gps';
import { Guide } from '../navigation/guidage';
import { garder, installer } from '../navigation/horsligne';
import { Enregistreur } from '../navigation/sortie';
import { ouvrir } from '../scene';

const q = new URLSearchParams(location.search), $ = (id: string) => document.getElementById(id)!, W = window as unknown as Record<string, unknown>;
W.sw = await installer();
const s = await lireStation(q.get('station') ?? 'courchevel'), regles = { couleurMax: 2, sansTeleski: false } as const;
const grandes = s.pistes.filter((p) => p.usage === 0 && p.nomme && p.couleur < 3).sort((a, b) => b.longueur - a.longueur), a = grandes[0], b = grandes.find((p) => (trajet(s, a, p, regles)?.troncons.filter((t) => t.sorte === 'remontee').length ?? 0) > 1) ?? grandes[1], T = trajet(s, a, b, regles);
const carte = q.has('sans-carte') ? null : await ouvrir('carte', s, { terrain: 'mesh', buildings: 'mesh', vegetation: 'hidden', roads: 'hidden', water: 'hidden', colorMode: 'shaded', terrainColors: 'custom', terrainColor: '#f2f6fb', viewDistance: 14000, buildingsRadius: 1500, edl: false });
const guide = T && new Guide(T), sortie = Enregistreur.reprendre(s) ?? Enregistreur.commencer(s), km = (m: number) => (m / 1000).toFixed(1);
const gps = new Gps((p, etat) => {
  const g = p && guide?.avancer(p), o = p?.sur && (p.sur.sorte === 'piste' ? s.pistes : s.remontees)[p.sur.i], r = p ? sortie.ajouter(p) : sortie.sortie;
  $('dit').textContent = `${a.nom} → ${b.nom} : ${T ? `${km(T.longueur)} km, ${Math.round(T.duree / 60)} min` : raison(s, a, b, regles)}\nGPS ${etat}${p ? `, ${o?.nom ?? 'hors piste'}, ${(p.vitesse * 3.6).toFixed(0)} km/h, cap ${p.cap?.toFixed(0) ?? '?'}, ± ${p.precision.toFixed(0)} m` : ''}${g ? `\n${g.troncon.nom} encore ${g.reste.toFixed(0)} m, puis ${g.suivant?.nom ?? 'arrivée'}${g.horsTrajet ? ' (hors du trajet)' : ''}` : ''}\nSortie : ${km(r.distance)} km, ${r.denivele.toFixed(0)} m descendus, ${r.descentes} descentes`;
  W.etat = { etat, position: p, guidage: g, sortie: r };
}, carte ? (x, y) => carte.map.groundHeight(x, y) : undefined);
gps.ouvrir(s); addEventListener('pagehide', () => sortie.garder());
$('vrai').onclick = () => gps.demarrer(); $('faux').onclick = () => T && gps.demarrer(simulerTrajet(T, { bruit: 5, acceleration: +(q.get('vite') ?? 8) })); $('fin').onclick = () => gps.arreter(); $('gpx').onclick = () => void sortie.exporter();
Object.assign(W, { gps, carte, s, T });
if (carte) await new Promise<void>((ok) => { carte.map.on('idle', () => ok()); });
garder(); W.pret = true;
