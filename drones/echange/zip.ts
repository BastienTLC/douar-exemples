// Le strict nécessaire du format ZIP pour les KMZ : écrire de petits fichiers, relire ceux des autres.
// Pas de ZIP64, pas de chiffrement. Les tailles viennent du répertoire central, seul endroit toujours juste.

const TABLE = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });

export function crc32(d: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < d.length; i++) c = TABLE[(c ^ d[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Passe des octets dans un flux du navigateur ; s'arrête au-delà de `max` octets (bombe à décompresser). */
async function passer(d: Uint8Array, flux: CompressionStream | DecompressionStream, max = Infinity): Promise<Uint8Array> {
  const lecteur = new Blob([d as BlobPart]).stream().pipeThrough(flux as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader();
  const blocs: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    n += value.length;
    if (n > max) { void lecteur.cancel().catch(() => {}); throw new Error('Archive refusée : son contenu dépasse la taille annoncée.'); }
    blocs.push(value);
  }
  const r = new Uint8Array(n);
  let o = 0;
  for (const b of blocs) { r.set(b, o); o += b.length; }
  return r;
}

export async function ecrireZip(fichiers: { nom: string; texte: string }[], date = new Date()): Promise<Uint8Array> {
  const enc = new TextEncoder(), locaux: Uint8Array[] = [], central: Uint8Array[] = [];
  const heure = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const jour = ((Math.max(1980, date.getFullYear()) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  let pos = 0, tailleCentral = 0;
  for (const f of fichiers) {
    const nom = enc.encode(f.nom), brut = enc.encode(f.texte), crc = crc32(brut);
    let corps = brut, methode = 0;
    if (typeof CompressionStream !== 'undefined') {
      try { const c = await passer(brut, new CompressionStream('deflate-raw')); if (c.length < brut.length) { corps = c as typeof brut; methode = 8; } } catch { /* sans compression */ }
    }
    // Champs communs aux deux en-têtes, de « version requise » à « taille du champ supplémentaire ». Bit 11 : UTF-8.
    const commun = (v: DataView, o: number) => {
      [20, 0x800, methode, heure, jour].forEach((x, i) => v.setUint16(o + i * 2, x, true));
      [crc, corps.length, brut.length].forEach((x, i) => v.setUint32(o + 10 + i * 4, x, true));
      v.setUint16(o + 22, nom.length, true);
    };
    const l = new Uint8Array(30 + nom.length), vl = new DataView(l.buffer);
    vl.setUint32(0, 0x04034b50, true); commun(vl, 4); l.set(nom, 30);
    const c = new Uint8Array(46 + nom.length), vc = new DataView(c.buffer);
    vc.setUint32(0, 0x02014b50, true); vc.setUint16(4, 20, true); commun(vc, 6); vc.setUint32(42, pos, true); c.set(nom, 46);
    locaux.push(l, corps); central.push(c);
    pos += l.length + corps.length; tailleCentral += c.length;
  }
  const fin = new Uint8Array(22), vf = new DataView(fin.buffer);
  vf.setUint32(0, 0x06054b50, true);
  vf.setUint16(8, fichiers.length, true); vf.setUint16(10, fichiers.length, true);
  vf.setUint32(12, tailleCentral, true); vf.setUint32(16, pos, true);
  const r = new Uint8Array(pos + tailleCentral + 22);
  let o = 0;
  for (const b of [...locaux, ...central, fin]) { r.set(b, o); o += b.length; }
  return r;
}

export interface Entree { nom: string; taille: number; lire(): Promise<Uint8Array> }

/** Les fichiers d'une archive. Messages en français, faits pour être montrés. */
export function ouvrirZip(d: Uint8Array, maxOctets = 300e6): Entree[] {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  let fin = -1;
  for (let i = d.length - 22; i >= Math.max(0, d.length - 22 - 65535); i--) if (v.getUint32(i, true) === 0x06054b50) { fin = i; break; }
  if (fin < 0) throw new Error('Archive KMZ illisible : le fichier est tronqué ou n’est pas un ZIP.');
  const nb = v.getUint16(fin + 10, true), r: Entree[] = [];
  let o = v.getUint32(fin + 16, true);
  if (o === 0xffffffff || nb === 0xffff) throw new Error('Archive ZIP64 non prise en charge : ce fichier est anormalement gros.');
  for (let k = 0; k < nb; k++) {
    if (o + 46 > d.length || v.getUint32(o, true) !== 0x02014b50) throw new Error('Archive KMZ abîmée : son sommaire est illisible.');
    const drapeaux = v.getUint16(o + 8, true), methode = v.getUint16(o + 10, true), crc = v.getUint32(o + 16, true);
    const comp = v.getUint32(o + 20, true), taille = v.getUint32(o + 24, true), n = v.getUint16(o + 28, true), local = v.getUint32(o + 42, true);
    const nom = new TextDecoder().decode(d.subarray(o + 46, o + 46 + n)).replace(/\\/g, '/');
    r.push({
      nom, taille,
      async lire() {
        if (drapeaux & 1) throw new Error(`« ${nom} » est protégé par un mot de passe.`);
        if (taille > maxOctets) throw new Error(`« ${nom} » est trop gros (${Math.round(taille / 1e6)} Mo).`);
        if (local + 30 > d.length || v.getUint32(local, true) !== 0x04034b50) throw new Error('Archive KMZ abîmée.');
        const debut = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true), corps = d.subarray(debut, debut + comp);
        if (methode !== 0 && methode !== 8) throw new Error(`« ${nom} » : compression ${methode} non prise en charge.`);
        let s: Uint8Array;
        try { s = methode ? await passer(corps, new DecompressionStream('deflate-raw'), taille) : corps; } catch (e) {
          throw e instanceof Error && e.message.startsWith('Archive') ? e : new Error(`« ${nom} » est abîmé dans l’archive.`);
        }
        if (s.length !== taille || crc32(s) !== crc) throw new Error(`« ${nom} » est abîmé dans l’archive (somme de contrôle fausse).`);
        return s;
      },
    });
    o += 46 + n + v.getUint16(o + 30, true) + v.getUint16(o + 32, true);
  }
  return r;
}
