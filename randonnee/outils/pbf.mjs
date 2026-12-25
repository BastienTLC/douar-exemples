// Lire un extrait OpenStreetMap (.osm.pbf) sans dépendance : juste ce qu'il faut pour en tirer quelques objets.
// Format : https://wiki.openstreetmap.org/wiki/PBF_Format
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

/** Un message protobuf, lu sur place. */
class Lecteur {
  constructor(b, p = 0, f = b.length) { this.b = b; this.p = p; this.f = f; }
  entier() { const b = this.b; let v = 0, m = 1, o; do { o = b[this.p++]; v += (o & 127) * m; m *= 128; } while (o > 127); return v; }
  /** Entier signé (zigzag) ; exact jusqu'à 2^53, bien assez ici. */
  signe() { const v = this.entier(); return v % 2 ? -(v + 1) / 2 : v / 2; }
  sauter(t) { if (t === 0) while (this.b[this.p++] > 127); else if (t === 1) this.p += 8; else if (t === 2) { const n = this.entier(); this.p += n; } else this.p += 4; }
  sous() { const n = this.entier(), l = new Lecteur(this.b, this.p, this.p + n); this.p += n; return l; }
  get fini() { return this.p >= this.f; }
}
/** Les blocs de données du fichier : { pos, taille } ; ne lit que les en-têtes. */
export function blocs(chemin) {
  const fd = openSync(chemin, 'r'), T = statSync(chemin).size, o = [], t4 = Buffer.alloc(4), h = Buffer.alloc(65536);
  for (let p = 0; p < T; ) {
    readSync(fd, t4, 0, 4, p); const n = t4.readUInt32BE(0); readSync(fd, h, 0, n, p + 4); const l = new Lecteur(h, 0, n); let type = '', taille = 0;
    while (!l.fini) { const k = l.entier(); if (k >> 3 === 1) { const m = l.entier(); type = h.toString('latin1', l.p, l.p + m); l.p += m; } else if (k >> 3 === 3) taille = l.entier(); else l.sauter(k & 7); }
    if (type === 'OSMData') o.push({ pos: p + 4 + n, taille }); p += 4 + n + taille;
  }
  closeSync(fd); return o;
}
export function ouvrir(chemin) {
  const fd = openSync(chemin, 'r');
  return (bloc) => {
    const z = Buffer.allocUnsafe(bloc.taille); readSync(fd, z, 0, bloc.taille, bloc.pos); const l = new Lecteur(z); let d = null;
    while (!l.fini) { const k = l.entier(); if (k >> 3 === 1 || k >> 3 === 3) { const n = l.entier(), s = z.subarray(l.p, l.p + n); l.p += n; d = k >> 3 === 1 ? s : inflateSync(s); } else l.sauter(k & 7); }
    if (!d) throw new Error('bloc compressé autrement que par zlib'); return new Bloc(d);
  };
}
class Bloc {
  constructor(b) {
    this.b = b; this.groupes = []; this.mots = []; this.grain = 100; this.lat0 = 0; this.lon0 = 0; this.cache = new Map(); const l = new Lecteur(b);
    while (!l.fini) {
      const k = l.entier(), c = k >> 3;
      if (c === 1) { const s = l.sous(); while (!s.fini) { s.entier(); const n = s.entier(); this.mots.push(s.p, s.p + n); s.p += n; } }
      else if (c === 2) this.groupes.push(l.sous()); else if (c === 17) this.grain = l.entier(); else if (c === 19) this.lat0 = l.entier(); else if (c === 20) this.lon0 = l.entier(); else l.sauter(k & 7);
    }
  }
  mot(i) { let s = this.cache.get(i); if (s === undefined) { s = this.b.toString('utf8', this.mots[2 * i], this.mots[2 * i + 1]); this.cache.set(i, s); } return s; }
  /** Le premier objet du bloc dit sa sorte : 'n' (dense ou non), 'w', 'r'. */
  get sorte() { const g = this.groupes[0]; if (!g) return ''; const l = new Lecteur(this.b, g.p, g.f); return ({ 1: 'n', 2: 'n', 3: 'w', 4: 'r' })[l.entier() >> 3] ?? ''; }
  /** noeud(id, lat, lon, attributs | null) ; `veut(id)` ou des attributs déclenchent l'appel. */
  noeuds(veut, noeud) {
    const { grain, lat0, lon0 } = this;
    for (const g of this.groupes) {
      const l = new Lecteur(this.b, g.p, g.f);
      while (!l.fini) {
        const k = l.entier(); if (k >> 3 !== 2) { l.sauter(k & 7); continue; }
        const d = l.sous(); let I, A, O, K = null; while (!d.fini) { const q = d.entier(), c = q >> 3; if (c === 1) I = d.sous(); else if (c === 8) A = d.sous(); else if (c === 9) O = d.sous(); else if (c === 10) K = d.sous(); else d.sauter(q & 7); }
        let id = 0, la = 0, lo = 0;
        while (!I.fini) {
          id += I.signe(); la += A.signe(); lo += O.signe(); let t = null;
          if (K && !K.fini) { let q = K.entier(); while (q) { const v = K.entier(); (t ??= {})[this.mot(q)] = this.mot(v); q = K.entier(); } }
          if (t || veut(id)) noeud(id, (lat0 + grain * la) / 1e9, (lon0 + grain * lo) / 1e9, t);
        }
      }
    }
  }
  /** objet(id, attributs, refs | membres) : chemins (champ 3) ou relations (champ 4). */
  objets(champ, objet) {
    for (const g of this.groupes) {
      const l = new Lecteur(this.b, g.p, g.f);
      while (!l.fini) {
        const k = l.entier(); if (k >> 3 !== champ) { l.sauter(k & 7); continue; }
        const w = l.sous(); let id = 0, K = null, V = null, R = null, T = null, S = null;
        while (!w.fini) { const q = w.entier(), c = q >> 3; if (c === 1) id = w.entier(); else if (c === 2) K = w.sous(); else if (c === 3) V = w.sous(); else if (c === 8) (champ === 3 ? (R = w.sous()) : (S = w.sous())); else if (c === 9) (champ === 4 ? (R = w.sous()) : w.sauter(q & 7)); else if (c === 10) (champ === 4 ? (T = w.sous()) : w.sauter(q & 7)); else w.sauter(q & 7); }
        const t = {}; if (K) while (!K.fini) t[this.mot(K.entier())] = this.mot(V.entier());
        objet(id, t, () => { const o = []; let r = 0; if (R) while (!R.fini) { r += R.signe(); o.push(champ === 3 ? r : { ref: r, type: 'nwr'[T.entier()], role: this.mot(S.entier()) }); } return o; });
      }
    }
  }
}
