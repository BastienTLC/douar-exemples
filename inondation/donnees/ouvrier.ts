// Le fil ouvrier : le réseau, le décodage, les lits et le sol, loin de l'image. Il reçoit les adresses Douar toutes
// faites (la clé reste l'affaire de la page).

import type { Lieu } from '../types';
import { assembler } from './assembler';
import type { Cadre } from './grille';
import { ErreurLieu, hydrographie, lireBati, lireTerrain, natureCosia, parLots, recevoir, solDouar, solIgn, type Adresse, type Bati, type Terrain } from './lecture';
import type { Profil } from './lit';
import { soilgrids, type Coins } from './sol';

export interface Ordre { cadre: Cadre; coins: Coins; adresses: Adresse[]; couverture: string }
export interface Etapes { reseau: number; calcul: number }
export type Reponse =
  | { quoi: 'avance'; texte: string; part: number }
  | { quoi: 'lieu'; lieu: Lieu; profils: Profil[]; ms: Etapes }
  | { quoi: 'erreur'; message: string };

export async function charger(o: Ordre, avancer: (texte: string, part: number) => void): Promise<{ lieu: Lieu; profils: Profil[]; ms: Etapes }> {
  const { cadre: g } = o, e = { x0: g.x0, y0: g.y0, cote: g.n * g.pas }, t0 = performance.now(), reserves: string[] = [];
  const attendues = { relief: o.adresses.filter((a) => a.sorte === 'terrain').length, bati: o.adresses.filter((a) => a.sorte === 'bati').length }, total = o.adresses.length + 4;
  let faites = 0, dernier = performance.now();
  const recu = (texte: string) => { faites++; dernier = performance.now(); avancer(texte, 0.85 * (faites / total)); };
  // Un lieu jamais visité : Douar va chercher les données à l'IGN. Le dire, plutôt que de laisser croire à une panne.
  const veille = setInterval(() => { if (performance.now() - dernier > 6000) avancer('Première visite ici : Douar va chercher le relief à l’IGN', 0.85 * (faites / total)); }, 2000);
  try {
    const relief = async () => {
      const t: Terrain = new Map(), couvert = recevoir(o.couverture, 15_000, 1).then((b) => (b ? JSON.parse(new TextDecoder().decode(b)).covered as number : 1)).catch(() => 1);
      try {
        await parLots(o.adresses.filter((a) => a.sorte === 'terrain'), 6, async (a) => { const b = await recevoir(a.url); if (b) lireTerrain(b, t); recu(`Relief : ${++vus} sur ${attendues.relief}`); });
        const sol = solDouar(t, g);
        if (sol.some((z) => z === z)) return { sol, lidar: (await couvert) > 0.5 };
      } catch (x) { if (x instanceof ErreurLieu) throw x; }
      reserves.push('Douar n’a pas répondu : le relief vient directement de l’IGN, il peut différer un peu de la carte.');
      return solIgn(e, g.n);
    };
    let vus = 0, batis = 0;
    const bati: Bati[] = [], suivre = <T>(texte: string, p: Promise<T>) => p.then((v) => (recu(texte), v));
    const [terrain, , nature, texture, eau] = await Promise.all([
      relief(),
      parLots(o.adresses.filter((a) => a.sorte === 'bati'), 4, async (a) => { const b = await recevoir(a.url); if (b) bati.push(...lireBati(b)); recu(`Bâtiments : ${++batis} sur ${attendues.bati}`); }),
      suivre('Nature du sol', natureCosia(e, g.n)),
      suivre('Texture du sol', soilgrids(o.coins)),
      suivre('Cours d’eau', hydrographie(e).catch(() => null)),
    ]);
    if (!eau) reserves.push('Les cours d’eau de la BD TOPO n’ont pas répondu : seule la pluie apporte de l’eau.');
    const t1 = performance.now();
    avancer('Lits, buses et sols', 0.88);
    const vusId = new Set<string>(), r = assembler({ cadre: g, coins: o.coins, ...terrain, bati: bati.filter((b) => !vusId.has(b.id) && vusId.add(b.id)), nature, texture, troncons: eau?.troncons ?? [], surfaces: eau?.surfaces ?? [], reserves });
    return { ...r, ms: { reseau: t1 - t0, calcul: performance.now() - t1 } };
  } finally { clearInterval(veille); }
}

if (typeof self !== 'undefined' && typeof document === 'undefined') self.onmessage = async (m: MessageEvent<Ordre>) => {
  const dire = (r: Reponse, transfert: Transferable[] = []) => (self as unknown as Worker).postMessage(r, transfert);
  try {
    const r = await charger(m.data, (texte, part) => dire({ quoi: 'avance', texte, part })), l = r.lieu;
    dire({ quoi: 'lieu', ...r }, [l.fond, l.sol, l.bati, l.nature, l.lit, l.eau0, l.solA, l.solB].map((a) => a.buffer as ArrayBuffer));
  } catch (x) {
    console.error(x);
    dire({ quoi: 'erreur', message: x instanceof ErreurLieu ? x.message : 'Les données de ce lieu n’ont pas pu être préparées. Réessayez dans un instant.' });
  }
};
