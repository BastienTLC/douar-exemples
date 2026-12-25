// Refuges, abris, eau, sommets, cols et GR : des fichiers figés par outils/, lus par cases. La page n'interroge personne.
// Hors ligne, tout ce qui a déjà été lu reste lisible (le service worker garde les fichiers) ; rien n'est redemandé deux fois.
import { Itineraires } from './itineraires';
import { LARGE, Magasin, type Emprise, type Lire } from './magasin';
import { chercher } from './recherche';
import { EXTRACTION } from './extraction';
import type { Donnees, Famille, Lieu, Massif, V2 } from '../types';

const parReseau: Lire = async (f) => { const r = await fetch(new URL(`./donnees/fichiers/${f}`, document.baseURI)); if (!r.ok) throw new Error(`${f} : ${r.status}`); return r.json(); };
/** Où l'on peut encore s'arrêter : ni fermé, ni détruit, ni tari. */
const utilisable = (l: Lieu) => l.etat !== 'ferme' && l.etat !== 'detruit';
const FAMILLES: Famille[] = ['refuge', 'abri', 'eau', 'sommet', 'col', 'danger', 'camp', 'depart', 'service'];

/** `lire` : une autre façon de lire les fichiers (essais sans navigateur). */
export function creerDonnees(lire: Lire = parReseau): Donnees {
  const m = new Magasin(lire), gr = new Itineraires(m), massifs = () => m.fichier<Massif[]>('refuges-info/massifs.json');
  const dans = async (e: Emprise, familles?: Famille[]) => {
    const large = Math.max(e[2] - e[0], e[3] - e[1]) > LARGE, l = large ? await m.apercu() : await m.couvrir(m.clesDe(e)), f = familles && new Set(familles);
    return l.filter((a) => a.x >= e[0] && a.x <= e[2] && a.y >= e[1] && a.y <= e[3] && (!f || f.has(a.famille)));
  };
  const proches = async (p: V2, familles: Famille[], n: number, rayon = 60_000) => {
    const f = new Set(familles);
    for (let r = Math.min(5000, rayon); ; r = Math.min(r * 2, rayon)) {
      const l = (await m.couvrir(m.clesDe([p[0] - r, p[1] - r, p[0] + r, p[1] + r]))).filter((a) => f.has(a.famille) && utilisable(a)).map((a) => ({ a, d: Math.hypot(a.x - p[0], a.y - p[1]) })).filter((q) => q.d <= r).sort((a, b) => a.d - b.d);
      if (l.length >= n || r >= rayon) return l.slice(0, n).map((q) => q.a);
    }
  };
  return {
    massifs, dans, proches,
    async auLongDe(ligne, ecart, familles) {
      const n = ligne.length / 3, f = new Set(familles), cles = new Set<string>(), pas = Math.max(ecart, 400), S = new Map<string, number[]>(), cum = new Float64Array(n);
      if (n < 2) return [];
      for (let i = 1; i < n; i++) {
        const x0 = ligne[3 * i - 3], y0 = ligne[3 * i - 2], x1 = ligne[3 * i], y1 = ligne[3 * i + 1]; cum[i] = cum[i - 1] + Math.hypot(x1 - x0, y1 - y0);
        const e: Emprise = [Math.min(x0, x1) - ecart, Math.min(y0, y1) - ecart, Math.max(x0, x1) + ecart, Math.max(y0, y1) + ecart];
        for (let a = Math.floor(e[0] / pas); a <= Math.floor(e[2] / pas); a++) for (let b = Math.floor(e[1] / pas); b <= Math.floor(e[3] / pas); b++) { const k = `${a}_${b}`, l = S.get(k); if (l) l.push(i); else S.set(k, [i]); }
        for (const k of m.clesDe(e)) cles.add(k);
      }
      const o: { lieu: Lieu; abscisse: number; ecart: number }[] = [];
      for (const l of await m.couvrir([...cles])) {
        if (!f.has(l.famille) || !utilisable(l)) continue; let d = Infinity, s = 0;
        for (const i of S.get(`${Math.floor(l.x / pas)}_${Math.floor(l.y / pas)}`) ?? []) {
          const x = ligne[3 * i - 3], y = ligne[3 * i - 2], dx = ligne[3 * i] - x, dy = ligne[3 * i + 1] - y, q = dx * dx + dy * dy, t = q ? Math.max(0, Math.min(1, ((l.x - x) * dx + (l.y - y) * dy) / q)) : 0, e = Math.hypot(l.x - x - t * dx, l.y - y - t * dy);
          if (e < d) { d = e; s = cum[i - 1] + t * Math.sqrt(q); }
        }
        if (d <= ecart) o.push({ lieu: l, abscisse: s, ecart: d });
      }
      return o.sort((a, b) => a.abscisse - b.abscisse);
    },
    lieu: (id) => m.lieu(id), fiche: (l) => m.fiche(l),
    chercher: (t, p) => chercher(t, p, m, gr, massifs, (q) => proches(q, FAMILLES, 400, 30_000)),
    itineraires: (e) => gr.dans(e), itineraire: (id) => gr.trace(id), reseau: (e) => gr.reseau(e),
    credits: [
      { nom: 'refuges.info : refuges, cabanes, points d’eau, passages délicats, massifs. Textes nettoyés des contacts privés', licence: 'CC BY-SA 2.0', url: 'https://www.refuges.info/', date: EXTRACTION.refuges },
      { nom: 'OpenStreetMap, © ses contributeurs : sommets, cols, sources, abris, départs, services et tracés des itinéraires', licence: 'ODbL 1.0', url: 'https://www.openstreetmap.org/copyright', date: EXTRACTION.osm },
      { nom: 'GR® et GRP® sont des marques déposées de la Fédération française de la randonnée pédestre. Les tracés affichés sont ceux d’OpenStreetMap, pas ceux de la Fédération', licence: 'marques déposées', url: 'https://www.ffrandonnee.fr/', date: EXTRACTION.osm },
    ],
  };
}
