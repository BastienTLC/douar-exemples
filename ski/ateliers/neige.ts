// Atelier de l'image. Paramètres d'adresse :
//   vue      ensemble | moyenne | gps | ras | ciel        heure   0 à 24        pentes, sobre, sans-sapins   1
//   piste    nom de la piste choisie (« @12 » : rang)      cap, recul, pente  réglages fins        niveau   0, 1, 2
//   neige    0 à 1 (tempête)                               usages, couleurs  bits affichés
import { lireStation, pointA } from '../donnees/station';
import { creerPistes } from '../rendu/pistes';
import { HIVER, reglages } from '../rendu/theme';
import { Moteur } from '../rendu/moteur';
import { ASPECT, ouvrir, vueStation } from '../scene';

const q = new URLSearchParams(location.search), nombre = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);
const s = await lireStation(q.get('station') ?? 'courchevel'), niveau = nombre('niveau', 1) as 0 | 1 | 2;
const nom = q.get('piste'), choisie = !nom ? -1 : nom[0] === '@' ? +nom.slice(1) : s.pistes.findIndex((p) => p.nom.toLowerCase() === nom.toLowerCase());
const h = nombre('heure', 14), a = ((h - 13) / 5) * (Math.PI / 2.2);
const aspect = { ...ASPECT, soleil: [180 + ((h - 13) / 5) * 62, Math.max(-5, 27 * Math.cos(a))] as [number, number], nuit: h < 7.5 || h > 18 ? 1 : 0, pentes: q.has('pentes'), sobre: q.has('sobre'), piste: q.has('muette') ? -1 : choisie, neige: nombre('neige', 0), usages: nombre('usages', ASPECT.usages), couleurs: nombre('couleurs', ASPECT.couleurs) };
const v = await ouvrir('carte', s, reglages(niveau), HIVER, aspect);
// Le niveau demandé, et non celui de cette machine.
v.moteur.detruire(); const moteur = new Moteur(v.map, aspect, niveau); moteur.station = s;
const pistes = await creerPistes(moteur); await pistes.charger(s); moteur.ajouter('pistes', pistes);
if (q.has('sans-sapins')) pistes.sapins!.visible = false;

const vue = q.get('vue') ?? 'ensemble', p = s.pistes[choisie < 0 ? s.pistes.findIndex((x) => x.usage === 0 && x.longueur > 1500) : choisie], m = nombre('a', p.longueur * 0.45);
const A = pointA(p, m), B = pointA(p, Math.min(p.longueur, m + 60)), cap = (Math.atan2(B[0] - A[0], B[1] - A[1]) * 180) / Math.PI, z = pistes.hauteur(A[0], A[1]) ?? A[2], vise = (d: number, pitch: number, dcap = 0) => ({ target: [A[0], A[1], z + 4] as [number, number, number], distance: nombre('recul', d), bearing: cap + dcap + nombre('cap', 0), pitch: nombre('pente', pitch) });
v.map.jumpTo(vue === 'ensemble' ? { ...vueStation(s), ...(q.has('pente') && { pitch: nombre('pente', 0) }) } : vue === 'moyenne' ? vise(2000, -38, 180) : vue === 'gps' ? vise(200, -30) : vue === 'ras' ? vise(28, -14) : vise(900, -2, 180));
Object.assign(window, { ski: { ...v, moteur, pistes, cible: A, piste: p } });
v.map.on('idle', () => { (window as unknown as { pret: boolean }).pret = true; });
