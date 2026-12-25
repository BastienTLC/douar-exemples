// Les altitudes, lues dans l'API terrain de Douar par groupes de 4 × 4 tuiles, aux adresses que la carte demande elle-même
// (le navigateur n'en charge qu'une fois). Un groupe reçu reste en mémoire : revenir sur ses pas ne coûte rien.
//
// CODE D'UNE ALTITUDE, au CPU comme au GPU : z + 1000 si elle a été lue à cette maille, -(z + 1000) si elle est bouchée
// avec plus grossier (groupe pas encore reçu, hors des données). Une pente bouchée ne se montre pas comme une mesure.

import { API, CLE } from '../../cle';

export const Y0 = 6_000_000, DECALAGE = 1000;
/** Mailles d'un groupe et nœuds de son côté. */
export const GROUPE = 256, NOEUDS = GROUPE + 1;
const G = 64, L = G + 1, VIDE = 0xffff;
/** Maille (m) d'un niveau de tuiles. */
export const maille = (niveau: number) => 2_048_000 / 2 ** niveau / G;

/** Range un groupe (DTG1) dans un carré de 257 × 257 altitudes, rangée 0 au sud ; NaN où il n'y a rien. */
function ranger(buf: ArrayBuffer): Float32Array {
  const z = new Float32Array(NOEUDS * NOEUDS).fill(NaN), dv = new DataView(buf), o = new Uint8Array(buf), m = L * L;
  if (buf.byteLength < 8 || dv.getUint32(0, true) !== 0x31475444) throw new Error('Réponse de terrain illisible.');
  const n = dv.getUint32(4, true);
  for (let t = 0, ou = 8 + 16 * n; t < n; t++) {
    const e = 8 + 16 * t, long = dv.getUint32(e + 12, true), i0 = (dv.getUint32(e + 4, true) & 3) * G, j0 = (dv.getUint32(e + 8, true) & 3) * G;
    if (long >= 32 && o[ou + 5] === G && !(o[ou + 6] & 4)) {
      const bas = dv.getFloat32(ou + 16, true), pas = dv.getFloat32(ou + 20, true), c = ou + 32;
      for (let k = 0, v = 0; k < m; k++) {
        const d = o[c + k] | (o[c + m + k] << 8); v = (v + ((d >> 1) ^ -(d & 1))) & 0xffff;
        if (v !== VIDE) z[(j0 + Math.floor(k / L)) * NOEUDS + i0 + (k % L)] = bas + v * pas;
      }
    }
    ou += long;
  }
  return z;
}

export class Lecteur {
  private recus = new Map<string, Float32Array | null>(); private enCours = new Map<string, Promise<Float32Array | null>>();
  private file: (() => void)[] = []; private libres = 5; private fini = new AbortController();
  private base = (API ?? 'https://douar-api.parcelx.fr').replace(/\/+$/, '');
  /** `garde` : groupes gardés en mémoire (264 Ko chacun). */
  constructor(private garde: number) {}

  /** Un groupe déjà reçu ; undefined s'il ne l'est pas, null hors de France. */
  deja(niveau: number, gx: number, gy: number): Float32Array | null | undefined {
    const c = `${niveau}/${gx}/${gy}`, z = this.recus.get(c); if (z !== undefined) { this.recus.delete(c); this.recus.set(c, z); } return z;
  }
  /** Demande un groupe ; `utile` est relu quand son tour vient : la vue a pu partir ailleurs (rend alors undefined). */
  async lire(niveau: number, gx: number, gy: number, utile: () => boolean): Promise<Float32Array | null | undefined> {
    const c = `${niveau}/${gx}/${gy}`, connu = () => { const z = this.deja(niveau, gx, gy); return z === undefined ? this.enCours.get(c) : z; }; let vu = connu(); if (vu !== undefined) return vu;
    if (this.libres > 0) this.libres--; else await new Promise<void>((ok) => this.file.push(ok));
    const rendre = () => { const f = this.file.shift(); if (f) f(); else this.libres++; };
    vu = connu(); if (vu !== undefined || !utile() || this.fini.signal.aborted) { rendre(); return vu; }
    const p = this.charger(niveau, gx, gy).finally(() => { this.enCours.delete(c); rendre(); }); this.enCours.set(c, p);
    const z = await p; this.recus.set(c, z);
    if (this.recus.size > this.garde) this.recus.delete(this.recus.keys().next().value!);
    return z;
  }
  private async charger(niveau: number, gx: number, gy: number): Promise<Float32Array | null> {
    const url = `${this.base}/api/v1/terrain/${niveau - 2}/${gx}/${gy}/children?depth=2&r=1&key=${encodeURIComponent(CLE)}`, signal = this.fini.signal;
    for (let essai = 0; ; essai++) {
      const r = await fetch(url, { signal }).catch((e) => { if (signal.aborted || essai >= 3) throw e; return null; });
      if (r?.ok) return ranger(await r.arrayBuffer());
      if (r?.status === 404) return null;
      if (essai >= 3 || (r && r.status < 500 && r.status !== 429)) throw new Error(`Le relief n’arrive pas (${r?.status ?? 'réseau'}).`);
      await new Promise((ok) => setTimeout(ok, 800 * 2 ** essai));
    }
  }
  fermer() { this.fini.abort(); this.recus.clear(); for (const f of this.file.splice(0)) f(); }
}

/** Une grille carrée d'altitudes codées qui suit la vue, `cote` groupes de côté. */
export class Grille {
  readonly pas: number; readonly n: number; readonly code: Float32Array<ArrayBuffer>;
  /** Nœud (0, 0), Lambert 93 ; premier groupe. */
  x0 = NaN; y0 = NaN; gx = NaN; gy = NaN;
  constructor(readonly niveau: number, readonly cote: number) { this.pas = maille(niveau); this.n = cote * GROUPE + 1; this.code = new Float32Array(this.n * this.n).fill(-DECALAGE); }

  get etendue() { return this.cote * GROUPE * this.pas; }
  /** La vue est-elle trop loin du centre ? */
  loin(x: number, y: number): boolean {
    const p = GROUPE * this.pas, c = (this.cote * p) / 2; return !(Math.max(Math.abs(x - this.x0 - c), Math.abs(y - this.y0 - c)) < 0.8 * p);
  }
  centrer(x: number, y: number) {
    const p = GROUPE * this.pas, m = this.cote / 2; this.gx = Math.round(x / p - m); this.gy = Math.round((y - Y0) / p - m); this.x0 = this.gx * p; this.y0 = Y0 + this.gy * p;
  }
  contient(x: number, y: number, marge = 0) { return x >= this.x0 + marge && y >= this.y0 + marge && x <= this.x0 + this.etendue - marge && y <= this.y0 + this.etendue - marge; }
  /** Écrit le groupe (i, j) de la grille ; ce qui manque est bouché avec `gros`. */
  poser(i: number, j: number, z: Float32Array | null | undefined, gros: Grille | null) {
    const { n, pas, code } = this;
    for (let r = 0; r < NOEUDS; r++) for (let q = 0; q < NOEUDS; q++) {
      const k = (j * GROUPE + r) * n + i * GROUPE + q, v = z ? z[r * NOEUDS + q] : NaN;
      if (v === v) { code[k] = v + DECALAGE; continue; }
      // Un bord partagé avec un groupe déjà posé garde sa mesure.
      if (((r === 0 && j > 0) || (q === 0 && i > 0)) && code[k] > 0) continue;
      const g = gros?.altitude(this.x0 + (i * GROUPE + q) * pas, this.y0 + (j * GROUPE + r) * pas); code[k] = -((g ?? 0) + DECALAGE);
    }
  }
  /** Altitude interpolée, bouchée ou non ; null hors de la grille. */
  altitude(x: number, y: number): number | null {
    const u = (x - this.x0) / this.pas, v = (y - this.y0) / this.pas, i = Math.min(this.n - 2, Math.floor(u)), j = Math.min(this.n - 2, Math.floor(v)); if (!(i >= 0 && j >= 0 && u <= this.n - 1 && v <= this.n - 1)) return null;
    const c = this.code, k = j * this.n + i, a = u - i, b = v - j, z = (o: number) => Math.abs(c[k + o]) - DECALAGE;
    return (z(0) * (1 - a) + z(1) * a) * (1 - b) + (z(this.n) * (1 - a) + z(this.n + 1) * a) * b;
  }
  /** Vrai si les nœuds autour du point ont été lus à cette maille. */
  mesure(x: number, y: number): boolean {
    const i = Math.floor((x - this.x0) / this.pas), j = Math.floor((y - this.y0) / this.pas); if (!(i >= 1 && j >= 1 && i < this.n - 2 && j < this.n - 2)) return false;
    const c = this.code, k = j * this.n + i; return c[k] > 0 && c[k + 1] > 0 && c[k + this.n] > 0 && c[k + this.n + 1] > 0;
  }
  /** Dérivées (vers x, vers y) par la méthode de Horn (fenêtre de 3 × 3 nœuds), interpolées entre les quatre nœuds. */
  derivees(x: number, y: number): [number, number] | null {
    const u = (x - this.x0) / this.pas, v = (y - this.y0) / this.pas, i = Math.floor(u), j = Math.floor(v), n = this.n; if (!(i >= 1 && j >= 1 && i < n - 2 && j < n - 2)) return null;
    const c = this.code, z = (p: number, q: number) => Math.abs(c[q * n + p]), w = 8 * this.pas, a = u - i, b = v - j; let gx = 0, gy = 0;
    for (const [p, q, f] of [[i, j, (1 - a) * (1 - b)], [i + 1, j, a * (1 - b)], [i, j + 1, (1 - a) * b], [i + 1, j + 1, a * b]]) {
      gx += (f * (2 * (z(p + 1, q) - z(p - 1, q)) + z(p + 1, q + 1) - z(p - 1, q + 1) + z(p + 1, q - 1) - z(p - 1, q - 1))) / w;
      gy += (f * (2 * (z(p, q + 1) - z(p, q - 1)) + z(p + 1, q + 1) - z(p + 1, q - 1) + z(p - 1, q + 1) - z(p - 1, q - 1))) / w;
    }
    return [gx, gy];
  }
}
