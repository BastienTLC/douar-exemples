// Chercher un lieu, un GR ou un massif par son nom : sans accents, par débuts de mots, le plus proche et le plus connu d'abord.
import { CASE, GENRES, GENERIQUES, VIDES, idLieu, lireNom, plat, type FichierCase } from './codes';
import type { Donnees, Lieu, Massif, V2 } from '../types';
import type { Fiche, Itineraires } from './itineraires';
import { SOURCES, type Magasin } from './magasin';

/** Un rayon : noms, codes (`lireNom` ; la note vaut l'altitude en km, + 5 si le lieu a sa page dans Wikidata), puis case et rang dans la case, en différences. */
interface Rayon { n: string[]; k: number[]; c: number[]; r: number[] }
type Reponse = Awaited<ReturnType<Donnees['chercher']>>[number];
const POIDS: Record<string, number> = { refuge: 1, gite: 0.8, cabane: 0.8, bivouac: 0.8, sommet: 0.75, col: 0.7, lac: 0.6, passage: 0.4, gare: 0.7, parking: 0.35, camping: 0.45 };

/** 0 : ne répond pas. Chaque mot demandé doit ouvrir un mot du nom ; un nom entier vaut plus. */
export function accord(nom: string, mots: string[], q: string): number {
  // « Mont Blanc / Monte Bianco » : l'un des deux noms suffit.
  const p = plat(nom); if (p === q || (nom.includes('/') && nom.split('/').some((s) => plat(s) === q))) return 4; const t = p.split(' '); let entiers = 0;
  for (const m of mots) { if (t.includes(m)) entiers++; else if (!t.some((s) => s.startsWith(m)) && !(m.length > 4 && p.replace(/ /g, '').includes(m))) return 0; }
  const utiles = t.filter((s) => !VIDES.has(s)).length; return 1 + entiers / mots.length + mots.length / Math.max(utiles, mots.length) + (p.startsWith(q) ? 0.5 : 0);
}
export async function chercher(texte: string, pres: V2 | undefined, m: Magasin, gr: Itineraires, massifs: () => Promise<Massif[]>, proches: (p: V2) => Promise<Lieu[]>): Promise<Reponse[]> {
  const q = plat(texte.replace(/\b(grp?|hrp|gta)\s*(?=\d)/gi, '$1 ')); if (q.length < 2) return [];
  const mots = q.split(' ').filter((s) => !VIDES.has(s)); if (!mots.length) return [];
  const loin = (x: number, y: number) => (pres ? Math.max(0, 1 - Math.hypot(x - pres[0], y - pres[1]) / 60000) : 0), o: { v: number; r: Reponse }[] = [];
  const [ms, its] = await Promise.all([massifs().catch(() => []), gr.toutes().then((t) => t.fiches).catch((): Fiche[] => [])]);
  for (const a of ms) { const v = accord(a.nom, mots, q); if (v) o.push({ v: v + 0.9, r: { sorte: 'massif', massif: a } }); }
  for (const f of its) {
    const i = f.itineraire, memeRef = !!i.ref && plat(i.ref) === q, v = Math.max(memeRef ? 5 : 0, accord(`${i.ref} ${i.nom}`, mots, q), accord(i.nom, mots, q)); if (!v) continue;
    o.push({ v: v + (f.variante ? -0.8 : 0.5) + Math.min(0.5, i.longueur / 2e6) + (i.reseau === 'national' ? 0.2 : 0), r: { sorte: 'itineraire', itineraire: i } });
  }
  const forts = mots.filter((s) => !GENERIQUES.has(s) && s.length > 1);
  if (forts.length || mots.length > 1) {
    // Le mot le plus long choisit le rayon ; quand tout est banal (« col du Pic »), chaque mot est rangé.
    const mot = [...(forts.length ? forts : mots)].sort((a, b) => b.length - a.length)[0].slice(0, 2), C: { v: number; s: number; c: number; r: number; n: string; x: number; y: number }[] = [];
    await Promise.all(SOURCES.map(async ({ dossier }, s) => {
      const ix = await m.index(dossier); if (!ix.noms.includes(mot)) return; const t = await m.fichier<Rayon>(`${dossier}/noms/${mot}.json`);
      for (let k = 0, c = 0, r = 0; k < t.n.length; k++) {
        if (t.c[k]) { c += t.c[k]; r = 0; } r += t.r[k]; const v = accord(t.n[k], mots, q); if (!v) continue;
        const [a, b] = ix.cases[c].split('_').map(Number), { genre, note, dx, dy } = lireNom(t.k[k]), x = a * CASE + dx, y = b * CASE + dy;
        C.push({ v: v + (POIDS[GENRES[genre]] ?? 0.3) + note * 0.12 + loin(x, y) * 1.5, s, c, r, n: plat(t.n[k]), x, y });
      }
    }));
    C.sort((a, b) => b.v - a.v); const pris: typeof C = [];
    for (const c of C) { if (pris.length >= 14) break; if (!pris.some((p) => p.n === c.n && Math.hypot(p.x - c.x, p.y - c.y) < 1500)) pris.push(c); }
    const vus = new Set<string>();
    for (const [c, l] of await Promise.all(pris.map(async (c) => {
      const d = SOURCES[c.s], cle = (await m.index(d.dossier)).cases[c.c]; await m.case(cle).catch(() => null);
      const f = await m.fichier<FichierCase>(`${d.dossier}/cases/${cle}.json`).catch(() => null); return [c, f ? await m.lieu(idLieu(f.i[c.r], c.s === 1)) : null] as const;
    }))) if (l && !vus.has(l.id)) { vus.add(l.id); o.push({ v: c.v - (l.etat === 'detruit' || l.etat === 'ferme' ? 1 : 0), r: { sorte: 'lieu', lieu: l } }); }
  } else if (pres && mots.length === 1) {
    // « refuge », « col », « source » : les plus proches de ce genre.
    for (const l of await proches(pres).catch(() => [])) if (plat(l.nom).split(' ').some((s) => s.startsWith(mots[0])) || l.genre.startsWith(mots[0])) o.push({ v: 2 + loin(l.x, l.y), r: { sorte: 'lieu', lieu: l } });
  }
  return o.sort((a, b) => b.v - a.v).slice(0, 20).map((x) => x.r);
}
