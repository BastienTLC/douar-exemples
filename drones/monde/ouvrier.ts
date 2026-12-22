// Le fil ouvrier : le réseau, le décodage et les voxels, loin de l'image. Il reçoit les adresses toutes faites
// (la clé reste l'affaire de la page), rend le volume, et reste là pour calculer les distances si le GPU manque.

import { distances } from './edt';
import { ErreurMonde, lireBati, lirePoints, lireTerrain, parLots, recevoir, type Bati, type Emprise, type Nuage, type Sorte, type Terrain } from './lecture';
import { voxeliser, type Volume } from './voxels';

export interface Adresse { sorte: Sorte; x: number; y: number; url: string }
export type Ordre =
  | { quoi: 'charger'; emprise: Emprise; pas: number; adresses: Adresse[]; detail: Adresse[] }
  | { quoi: 'distances' };
export type Reponse =
  | { quoi: 'avance'; etape: string; part: number }
  | { quoi: 'volume'; volume: Volume; lidar: boolean; octets: number; ms: { reseau: number; detail: number; voxels: number } }
  | { quoi: 'distances'; dist: Uint8Array }
  | { quoi: 'erreur'; message: string };

const dire = (r: Reponse, transfert: Transferable[] = []) => (self as unknown as Worker).postMessage(r, transfert);
const NOMS: Record<Sorte, string> = { terrain: 'Terrain', bati: 'Bâtiments', points: 'Points LiDAR', detail: 'Lignes électriques' };
const CABLES = 6;   // points de sursol pérenne qui valent d'aller chercher le détail d'un carré de 250 m
let volume: Volume | null = null;

async function charger(o: Extract<Ordre, { quoi: 'charger' }>) {
  const { emprise, pas } = o, t0 = performance.now(), origine: [number, number] = [emprise.x0, emprise.y0];
  const terrain: Terrain = new Map(), bati: Bati[] = [], nuages: [string, Nuage][] = [], cables = new Map<string, number>();
  let octets = 0, faites = 0, lidar = false, dernier = performance.now();
  const total = o.adresses.length, reste: Partial<Record<Sorte, number>> = {}, somme: Partial<Record<Sorte, number>> = {};
  for (const a of o.adresses) somme[a.sorte] = reste[a.sorte] = (reste[a.sorte] ?? 0) + 1;

  // Un lieu jamais visité : Douar va chercher les données à l'IGN. Le dire, plutôt que de laisser croire à une panne.
  const veille = setInterval(() => { if (performance.now() - dernier > 6000) dire({ quoi: 'avance', etape: 'Première visite ici : Douar va chercher les données à l’IGN', part: 0.75 * (faites / total) }); }, 2000);
  try {
    // Le plus lourd d'abord : les points font attendre, le reste arrive pendant ce temps.
    const ordre: Sorte[] = ['points', 'terrain', 'bati', 'detail'];
    await parLots([...o.adresses].sort((a, b) => ordre.indexOf(a.sorte) - ordre.indexOf(b.sorte)), 6, async (a) => {
      const r = await recevoir(a.url);
      if (r) {
        octets += r.octets;
        if (a.sorte === 'terrain') lireTerrain(r.corps, terrain);
        else if (a.sorte === 'bati') bati.push(...lireBati(r.corps));
        else {
          const g = lirePoints(r.corps, origine);
          if (g.lidar) {
            lidar = true; nuages.push([a.url, g]);
            for (let i = 0; i < g.n; i++) if (g.classes[i] === 64) { const c = `${Math.floor((g.xyz[3 * i] + origine[0]) / 250)}/${Math.floor((g.xyz[3 * i + 1] + origine[1] - 6_000_000) / 250)}`; cables.set(c, (cables.get(c) ?? 0) + 1); }
          }
        }
      }
      faites++; reste[a.sorte]!--; dernier = performance.now();
      const vu = ordre.find((s) => reste[s]);
      dire({ quoi: 'avance', etape: vu ? `${NOMS[vu]} : ${somme[vu]! - reste[vu]!} sur ${somme[vu]}` : 'Données reçues', part: 0.75 * (faites / total) });
    });
    const t1 = performance.now();

    // Là où passe un câble, quatre fois plus de points : un fil n'en renvoie que quelques-uns.
    const fins = o.detail.filter((a) => (cables.get(`${a.x}/${a.y}`) ?? 0) >= CABLES);
    let lus = 0;
    await parLots(fins, 6, async (a) => {
      const r = await recevoir(a.url);
      // Seul le sursol sert : garder la végétation ferait des carrés plus denses que d'autres à l'affichage.
      if (r) { octets += r.octets; nuages.push([a.url, sursol(lirePoints(r.corps, origine))]); }
      dernier = performance.now();
      dire({ quoi: 'avance', etape: `${NOMS.detail} : ${++lus} carrés sur ${fins.length}`, part: 0.75 + 0.1 * (lus / fins.length) });
    });
    const t2 = performance.now();
    clearInterval(veille);

    dire({ quoi: 'avance', etape: 'Mise en volume des obstacles', part: 0.87 });
    // Rangés par adresse : le même lieu rend le même volume, quel que soit l'ordre d'arrivée.
    nuages.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    volume = voxeliser(emprise, pas, terrain, bati, nuages.map((g) => g[1]));
    const t3 = performance.now(), v = volume;
    // Les bits sont copiés : ils restent ici pour le secours sur le processeur.
    dire({ quoi: 'volume', volume: v, lidar, octets, ms: { reseau: t1 - t0, detail: t2 - t1, voxels: t3 - t2 } }, [v.sol.buffer, v.dessus.buffer, v.nature.buffer, v.points.buffer] as ArrayBuffer[]);
  } finally { clearInterval(veille); }
}

/** Les seuls points de câbles, pylônes, ponts et « non classés ». */
function sursol(g: Nuage): Nuage {
  const garde: number[] = [];
  for (let i = 0; i < g.n; i++) if (g.classes[i] === 64 || g.classes[i] === 1 || g.classes[i] === 17) garde.push(i);
  const xyz = new Float32Array(3 * garde.length), classes = new Uint8Array(garde.length);
  garde.forEach((i, k) => { xyz.set(g.xyz.subarray(3 * i, 3 * i + 3), 3 * k); classes[k] = g.classes[i]; });
  return { lidar: g.lidar, n: garde.length, xyz, classes };
}

self.onmessage = async (e: MessageEvent<Ordre>) => {
  try {
    if (e.data.quoi === 'charger') await charger(e.data);
    else if (volume) {
      const { bits, nx, ny, nz, pas, pasZ } = volume, occupe = new Uint8Array(nx * ny * nz);
      for (let i = 0; i < occupe.length; i++) occupe[i] = (bits[i >> 5] >>> (i & 31)) & 1;
      const dist = distances(occupe, nx, ny, nz, pas, pasZ);
      dire({ quoi: 'distances', dist }, [dist.buffer as ArrayBuffer]);
    }
  } catch (x) {
    console.error(x);
    dire({ quoi: 'erreur', message: x instanceof ErreurMonde ? x.message : 'Le volume de ce lieu n’a pas pu être calculé.' });
  }
};
