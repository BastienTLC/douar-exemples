// Le réseau des chemins de l'IGN, pour aimanter un tracé dessus.
//
// Douar sert la BD TOPO par tuiles de 500 m : /api/v1/roads/12/{x}/{y} (format DRD1, décrit dans
// https://douar.parcelx.fr/documentation/reference/api-http). Chaque tuile donne les tronçons, du
// sentier à la route, avec leur nature et l'altitude LiDAR HD de chaque sommet. On en fait un graphe
// dans la page : accrochage d'un point au tronçon le plus proche, puis plus court chemin (A*) entre
// deux points accrochés. Tout est en Lambert 93 (mètres) et en IGN69. Du SDK on ne prend que
// `apiClient` (les adresses, avec la clé).

import type { ApiUrl } from '@parcelx/douar';

export type P3 = [number, number, number];

/** Natures BD TOPO d'un tronçon (plan B2 du format DRD1). */
export const NATURE = { chaussee: 3, rondPoint: 5, empierree: 6, chemin: 7, sentier: 8, cyclable: 9, escalier: 10 } as const;

// Ce qu'un marcheur emprunte, et ce que chaque mètre lui « coûte » : à longueur égale, le tracé préfère
// le sentier à la route. Les autoroutes, les routes à deux chaussées et les bretelles sont écartées.
const COUT: Record<number, number> = { 3: 1.25, 5: 1.25, 6: 1.05, 7: 1, 8: 1, 9: 1.1, 10: 1 };

/** Un point posé sur le réseau : le tronçon, et où il tombe dessus. */
export interface Accroche { x: number; y: number; z: number; arete: number; t: number; distance: number; nature: number }

/** Une polyligne du réseau, pour le dessiner. */
export interface Ligne { nature: number; points: [number, number][] }

const Y0 = 6_000_000, TUILE = 500;
const CASE = 250;      // grille de recherche des tronçons (m)
const SOUDURE = 2.5;   // deux bouts de tronçon plus proches que cela sont le même carrefour (m)
const CARREFOUR = 16;  // deux bouts coupés par un même carrefour routier sont reliés jusqu'à cette distance (m)

/** Une colonne de u16 écrite en deux plans d'octets (les bas, puis les hauts). */
const u16 = (o: Uint8Array, debut: number, n: number, i: number) => o[debut + i] | (o[debut + n + i] << 8);
/** La même, en différences zigzag d'une valeur à la suivante. */
function deltas(o: Uint8Array, debut: number, n: number): Uint16Array {
  const out = new Uint16Array(n);
  let v = 0;
  for (let i = 0; i < n; i++) {
    const d = u16(o, debut, n, i);
    v = (v + ((d >> 1) ^ -(d & 1))) & 0xffff;
    out[i] = v;
  }
  return out;
}

// ---------------------------------------------------------------- graphe
export class Reseau {
  // Nœuds : un par sommet de tronçon ; les bouts qui se touchent partagent le leur.
  private nx: number[] = [];
  private ny: number[] = [];
  private nz: number[] = [];
  // Arêtes : un segment de tronçon chacune.
  private aa: number[] = [];
  private ab: number[] = [];
  private al: number[] = [];   // longueur (m, en pente)
  private an: number[] = [];   // nature
  private voisines: number[][] = [];
  private grille = new Map<string, number[]>();
  private bouts = new Map<string, { noeud: number; coupe: boolean }[]>();
  // État d'une recherche, réutilisé d'une fois sur l'autre.
  private cout = new Float64Array(0);
  private avant = new Int32Array(0);
  private vu = new Uint32Array(0);
  private tour = 0;

  get aretes() { return this.aa.length; }

  private noeud(x: number, y: number, z: number): number {
    this.nx.push(x); this.ny.push(y); this.nz.push(z); this.voisines.push([]);
    return this.nx.length - 1;
  }

  private arete(a: number, b: number, nature: number) {
    if (a === b) return;
    const plat = Math.hypot(this.nx[a] - this.nx[b], this.ny[a] - this.ny[b]);
    if (plat < 1e-3) return;
    const k = this.aa.length;
    this.aa.push(a); this.ab.push(b); this.an.push(nature);
    this.al.push(Math.hypot(plat, this.nz[a] - this.nz[b]));
    this.voisines[a].push(k); this.voisines[b].push(k);
    const x0 = Math.floor(Math.min(this.nx[a], this.nx[b]) / CASE), x1 = Math.floor(Math.max(this.nx[a], this.nx[b]) / CASE);
    const y0 = Math.floor(Math.min(this.ny[a], this.ny[b]) / CASE), y1 = Math.floor(Math.max(this.ny[a], this.ny[b]) / CASE);
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const cle = `${cx}/${cy}`, liste = this.grille.get(cle);
      if (liste) liste.push(k); else this.grille.set(cle, [k]);
    }
  }

  /**
   * Le nœud d'un bout de tronçon. Les tuiles calent les axes sur le LiDAR : deux tronçons qui se
   * rejoignent n'ont pas tout à fait le même dernier sommet, et un carrefour routier rogne ses branches
   * de quelques mètres. On soude donc les bouts voisins, et on relie ceux d'un même carrefour.
   */
  private bout(x: number, y: number, z: number, coupe: boolean, nature: number): number {
    const cx = Math.floor(x / CARREFOUR), cy = Math.floor(y / CARREFOUR);
    let proche = -1, dProche = SOUDURE;
    const aRelier: number[] = [];
    for (let j = cy - 1; j <= cy + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
      for (const b of this.bouts.get(`${i}/${j}`) ?? []) {
        const d = Math.hypot(this.nx[b.noeud] - x, this.ny[b.noeud] - y);
        if (d < dProche) { dProche = d; proche = b.noeud; }
        else if (coupe && b.coupe && d < CARREFOUR) aRelier.push(b.noeud);
      }
    }
    if (proche >= 0) return proche;
    const n = this.noeud(x, y, z);
    for (const autre of aRelier) this.arete(n, autre, nature);
    const cle = `${cx}/${cy}`, liste = this.bouts.get(cle);
    if (liste) liste.push({ noeud: n, coupe }); else this.bouts.set(cle, [{ noeud: n, coupe }]);
    return n;
  }

  /** Ajoute les tronçons d'une tuile DRD1 au graphe ; rend ses polylignes, pour les dessiner. */
  ajouter(buf: ArrayBuffer): Ligne[] {
    const dv = new DataView(buf), o = new Uint8Array(buf);
    if (buf.byteLength < 64 || dv.getUint32(0, true) !== 0x31445244) throw new Error('Tuile de routes illisible.');
    const n = dv.getUint32(4, true), p = dv.getUint32(8, true);
    const pas = dv.getFloat32(36, true), ox = dv.getFloat64(40, true), oy = dv.getFloat64(48, true), oz = dv.getFloat64(56, true);
    // Section A : les sommets (x, y, z en différences) ; section B : les morceaux (nombre de sommets, nature, drapeaux).
    const A = 64, B = A + 15 * n;
    const xs = deltas(o, A, n), ys = deltas(o, A + 2 * n, n), zs = deltas(o, A + 4 * n, n);
    const lignes: Ligne[] = [];
    let s = 0;
    for (let k = 0; k < p; k++) {
      const nb = u16(o, B, p, k), nature = o[B + 2 * p + k], niveau = (o[B + 6 * p + k] << 24) >> 24, bord = o[B + 7 * p + k];
      const debut = s;
      s += nb;
      // Ni les voies rapides, ni les tunnels.
      if (!(nature in COUT) || niveau < 0 || nb < 2) continue;
      const points: [number, number][] = [];
      let precedent = -1;
      for (let i = 0; i < nb; i++) {
        const x = ox + xs[debut + i] / 64 - 256, y = oy + ys[debut + i] / 64 - 256, z = oz + zs[debut + i] * pas;
        points.push([x, y]);
        const auBout = i === 0 || i === nb - 1;
        const coupe = i === 0 ? (bord & 4) !== 0 : (bord & 8) !== 0;
        const ici = auBout ? this.bout(x, y, z, coupe, nature) : this.noeud(x, y, z);
        if (precedent >= 0) this.arete(precedent, ici, nature);
        precedent = ici;
      }
      lignes.push({ nature, points });
    }
    return lignes;
  }

  /** Le point du réseau le plus proche de (x, y), à `rayon` mètres au plus. */
  accrocher(x: number, y: number, rayon: number): Accroche | null {
    let meilleur: Accroche | null = null, dMax = rayon;
    const x0 = Math.floor((x - rayon) / CASE), x1 = Math.floor((x + rayon) / CASE);
    const y0 = Math.floor((y - rayon) / CASE), y1 = Math.floor((y + rayon) / CASE);
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      for (const k of this.grille.get(`${cx}/${cy}`) ?? []) {
        const a = this.aa[k], b = this.ab[k];
        const ux = this.nx[b] - this.nx[a], uy = this.ny[b] - this.ny[a];
        const t = Math.min(1, Math.max(0, ((x - this.nx[a]) * ux + (y - this.ny[a]) * uy) / (ux * ux + uy * uy)));
        const px = this.nx[a] + ux * t, py = this.ny[a] + uy * t, d = Math.hypot(px - x, py - y);
        // À distance égale, le sentier l'emporte sur la route qu'il longe.
        if (d * COUT[this.an[k]] < dMax) {
          dMax = d * COUT[this.an[k]];
          meilleur = { x: px, y: py, z: this.nz[a] + (this.nz[b] - this.nz[a]) * t, arete: k, t, distance: d, nature: this.an[k] };
        }
      }
    }
    return meilleur;
  }

  /** Le plus court chemin du réseau entre deux points accrochés ; `null` si rien ne les relie. */
  itineraire(de: Accroche, vers: Accroche): P3[] | null {
    const direct = Math.hypot(vers.x - de.x, vers.y - de.y);
    if (de.arete === vers.arete) return [[de.x, de.y, de.z], [vers.x, vers.y, vers.z]];
    const n = this.nx.length;
    if (this.cout.length < n + 1) {
      const taille = Math.ceil((n + 1) * 1.5);
      this.cout = new Float64Array(taille); this.avant = new Int32Array(taille); this.vu = new Uint32Array(taille);
      this.tour = 0;
    }
    const tour = ++this.tour, { cout, avant, vu, nx, ny } = this;
    const limite = Math.min(60_000, direct * 5 + 3_000);
    const tas = new Tas();
    const ouvrir = (noeud: number, c: number, par: number) => {
      if (vu[noeud] === tour && cout[noeud] <= c) return;
      vu[noeud] = tour; cout[noeud] = c; avant[noeud] = par;
      tas.pousser(noeud, c + Math.hypot(nx[noeud] - vers.x, ny[noeud] - vers.y));
    };
    // Les deux points tombent au milieu d'un segment : on part de ses deux bouts, on arrive par les deux autres.
    const lDe = this.al[de.arete] * COUT[this.an[de.arete]], lVers = this.al[vers.arete] * COUT[this.an[vers.arete]];
    ouvrir(this.aa[de.arete], lDe * de.t, -1);
    ouvrir(this.ab[de.arete], lDe * (1 - de.t), -1);
    const finA = this.aa[vers.arete], finB = this.ab[vers.arete];
    let meilleur = Infinity, dernier = -1;
    while (tas.taille > 0) {
      const noeud = tas.tirer(), c = cout[noeud];
      if (c + Math.hypot(nx[noeud] - vers.x, ny[noeud] - vers.y) >= meilleur) break;
      if (noeud === finA || noeud === finB) {
        const fin = c + (noeud === finA ? lVers * vers.t : lVers * (1 - vers.t));
        if (fin < meilleur) { meilleur = fin; dernier = noeud; }
      }
      for (const k of this.voisines[noeud]) {
        const suivant = this.aa[k] === noeud ? this.ab[k] : this.aa[k];
        const c2 = c + this.al[k] * COUT[this.an[k]];
        if (c2 <= limite) ouvrir(suivant, c2, noeud);
      }
    }
    if (dernier < 0) return null;
    const chemin: P3[] = [[vers.x, vers.y, vers.z]];
    for (let i = dernier; i >= 0; i = avant[i]) chemin.push([nx[i], ny[i], this.nz[i]]);
    chemin.push([de.x, de.y, de.z]);
    return chemin.reverse();
  }
}

/** Un tas binaire : le nœud de plus petite priorité d'abord. */
class Tas {
  private noeuds: number[] = [];
  private prio: number[] = [];
  get taille() { return this.noeuds.length; }
  pousser(noeud: number, p: number) {
    const { noeuds, prio } = this;
    let i = noeuds.length;
    noeuds.push(noeud); prio.push(p);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (prio[parent] <= p) break;
      noeuds[i] = noeuds[parent]; prio[i] = prio[parent];
      i = parent;
    }
    noeuds[i] = noeud; prio[i] = p;
  }
  tirer(): number {
    const { noeuds, prio } = this;
    const tete = noeuds[0], noeud = noeuds.pop()!, p = prio.pop()!;
    const n = noeuds.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let fils = 2 * i + 1;
        if (fils >= n) break;
        if (fils + 1 < n && prio[fils + 1] < prio[fils]) fils++;
        if (prio[fils] >= p) break;
        noeuds[i] = noeuds[fils]; prio[i] = prio[fils];
        i = fils;
      }
      noeuds[i] = noeud; prio[i] = p;
    }
    return tete;
  }
}

// ---------------------------------------------------------------- chargement des tuiles
type Etat = 'demandee' | 'prete' | 'absente';

/** Le réseau, chargé tuile par tuile à la demande. */
export class Chemins {
  readonly reseau = new Reseau();
  /** Les polylignes de chaque tuile chargée, par « x/y ». */
  readonly lignes = new Map<string, Ligne[]>();
  /** Appelée à chaque tuile reçue. */
  surChangement: () => void = () => {};
  /** La raison du dernier refus de l'API (clé, solde), s'il y en a eu un. */
  erreur: string | null = null;
  private etats = new Map<string, Etat>();
  private file: { x: number; y: number; fini: () => void }[] = [];
  private enCours = 0;

  constructor(private api: ApiUrl, private simultanees = 6) {}

  /** Nombre de tuiles demandées qui ne sont pas encore arrivées. */
  get attente() { return this.file.length + this.enCours; }

  /** Vrai si toutes les tuiles qui touchent le rectangle sont chargées. */
  couvre(x0: number, y0: number, x1: number, y1: number): boolean {
    for (const [tx, ty] of tuiles(x0, y0, x1, y1)) if ((this.etats.get(`${tx}/${ty}`) ?? 'demandee') === 'demandee') return false;
    return true;
  }

  /** Charge les tuiles qui touchent le rectangle (Lambert 93), `max` au plus ; se résout quand elles sont là. */
  demander(x0: number, y0: number, x1: number, y1: number, max = 64): Promise<void> {
    const attentes: Promise<void>[] = [];
    for (const [x, y] of tuiles(x0, y0, x1, y1).slice(0, max)) {
      const cle = `${x}/${y}`;
      if (this.etats.has(cle)) continue;
      this.etats.set(cle, 'demandee');
      attentes.push(new Promise((fini) => this.file.push({ x, y, fini })));
    }
    this.avancer();
    return Promise.all(attentes).then(() => undefined);
  }

  private avancer() {
    while (this.enCours < this.simultanees && this.file.length) {
      const { x, y, fini } = this.file.shift()!;
      this.enCours++;
      void this.charger(x, y).finally(() => { this.enCours--; fini(); this.surChangement(); this.avancer(); });
    }
  }

  private async charger(x: number, y: number) {
    const cle = `${x}/${y}`;
    try {
      const r = await fetch(this.api(`/api/v1/roads/12/${x}/${y}`));
      if (r.status === 401 || r.status === 403) this.erreur = 'La clé Douar est refusée pour cette page.';
      if (r.status === 402) this.erreur = 'Le solde du compte Douar est épuisé.';
      if (!r.ok) { this.etats.set(cle, 'absente'); return; }   // 404 : hors de France
      this.lignes.set(cle, this.reseau.ajouter(await r.arrayBuffer()));
      this.etats.set(cle, 'prete');
    } catch {
      this.etats.delete(cle);   // réseau coupé : la tuile sera redemandée
    }
  }
}

/** Les tuiles de 500 m qui touchent un rectangle, les plus proches de son centre d'abord. */
function tuiles(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const out: [number, number][] = [];
  for (let ty = Math.floor((Math.min(y0, y1) - Y0) / TUILE); ty <= Math.floor((Math.max(y0, y1) - Y0) / TUILE); ty++)
    for (let tx = Math.floor(Math.min(x0, x1) / TUILE); tx <= Math.floor(Math.max(x0, x1) / TUILE); tx++) out.push([tx, ty]);
  const mx = (x0 + x1) / 2 / TUILE - 0.5, my = ((y0 + y1) / 2 - Y0) / TUILE - 0.5;
  return out.sort((a, b) => Math.hypot(a[0] - mx, a[1] - my) - Math.hypot(b[0] - mx, b[1] - my));
}
