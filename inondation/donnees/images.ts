// Lire les deux formats d'image que rendent les services : le PNG (CoSIA, cartes d'aléa) et le GeoTIFF de
// SoilGrids. À la main, pour rester sans dépendance et parce qu'un canevas peut retoucher les couleurs (profils,
// alpha prémultiplié), alors qu'ici une couleur est un code.

export interface Image { l: number; h: number; /** 4 octets par pixel, rangée 0 en haut. */ rgba: Uint8Array }

/** Décompresse un flux zlib. */
async function gonfler(morceaux: Uint8Array[]): Promise<Uint8Array> {
  const flux = new Blob(morceaux as BlobPart[]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(flux).arrayBuffer());
}

export async function lirePng(buf: ArrayBuffer): Promise<Image> {
  const o = new Uint8Array(buf), dv = new DataView(buf);
  if (o.length < 33 || dv.getUint32(0) !== 0x89504e47) throw new Error('Ce n’est pas un PNG.');
  const l = dv.getUint32(16), h = dv.getUint32(20), bits = o[24], type = o[25], idat: Uint8Array[] = [];
  if (o[28] || bits > 8) throw new Error('PNG non géré.');
  let palette = new Uint8Array(0), alpha = new Uint8Array(0);
  for (let p = 8; p + 8 <= o.length;) {
    const long = dv.getUint32(p), nom = String.fromCharCode(...o.subarray(p + 4, p + 8)), d = o.subarray(p + 8, p + 8 + long);
    if (nom === 'PLTE') palette = d.slice(); else if (nom === 'tRNS') alpha = d.slice(); else if (nom === 'IDAT') idat.push(d);
    p += 12 + long;
  }
  const canaux = [1, 0, 3, 1, 2, 0, 4][type], bpp = Math.max(1, (canaux * bits) >> 3), rang = Math.ceil((l * canaux * bits) / 8);
  const z = await gonfler(idat), rgba = new Uint8Array(4 * l * h);
  let avant = new Uint8Array(rang), ligne = new Uint8Array(rang);
  for (let y = 0; y < h; y++) {
    const d = y * (rang + 1), filtre = z[d];
    for (let x = 0; x < rang; x++) {
      const a = x >= bpp ? ligne[x - bpp] : 0, b = avant[x], c = x >= bpp ? avant[x - bpp] : 0;
      let p = 0;
      if (filtre === 1) p = a; else if (filtre === 2) p = b; else if (filtre === 3) p = (a + b) >> 1;
      else if (filtre === 4) { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      ligne[x] = z[d + 1 + x] + p;
    }
    for (let x = 0, q = 4 * y * l; x < l; x++, q += 4) {
      if (type === 3 || type === 0) {
        const v = bits === 8 ? ligne[x] : (ligne[(x * bits) >> 3] >> (8 - bits - ((x * bits) & 7))) & ((1 << bits) - 1);
        if (type === 3) { rgba[q] = palette[3 * v]; rgba[q + 1] = palette[3 * v + 1]; rgba[q + 2] = palette[3 * v + 2]; rgba[q + 3] = v < alpha.length ? alpha[v] : 255; }
        else { rgba[q] = rgba[q + 1] = rgba[q + 2] = (v * 255) / ((1 << bits) - 1); rgba[q + 3] = 255; }
      } else {
        const s = x * canaux, gris = canaux < 3;
        rgba[q] = ligne[s]; rgba[q + 1] = ligne[gris ? s : s + 1]; rgba[q + 2] = ligne[gris ? s : s + 2]; rgba[q + 3] = canaux % 2 ? 255 : ligne[s + canaux - 1];
      }
    }
    [avant, ligne] = [ligne, avant];
  }
  return { l, h, rgba };
}

/** Une carte de nombres : rangée 0 au nord, coin nord-ouest et taille de pixel dans le repère demandé. */
export interface Carte { l: number; h: number; x0: number; y0: number; px: number; py: number; v: Int16Array }

/** GeoTIFF à un canal, entiers 16 bits, en tuiles ou en bandes, nu ou « deflate », avec ou sans prédicteur horizontal. */
export async function lireTiff(buf: ArrayBuffer): Promise<Carte> {
  const dv = new DataView(buf), pb = dv.getUint16(0) === 0x4949;
  if (!pb && dv.getUint16(0) !== 0x4d4d) throw new Error('Ce n’est pas un TIFF.');
  const TAILLE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 12: 8 }, tags = new Map<number, number[]>(), ifd = dv.getUint32(4, pb);
  for (let i = 0, n = dv.getUint16(ifd, pb); i < n; i++) {
    const e = ifd + 2 + 12 * i, type = dv.getUint16(e + 2, pb), c = dv.getUint32(e + 4, pb), t = TAILLE[type];
    if (!t) continue;
    const ou = t * c > 4 ? dv.getUint32(e + 8, pb) : e + 8;
    tags.set(dv.getUint16(e, pb), Array.from({ length: c }, (_, k) => type === 12 ? dv.getFloat64(ou + 8 * k, pb) : type === 4 ? dv.getUint32(ou + 4 * k, pb) : type === 3 ? dv.getUint16(ou + 2 * k, pb) : dv.getUint8(ou + k)));
  }
  const lire = (t: number, defaut: number) => tags.get(t)?.[0] ?? defaut, l = lire(256, 0), h = lire(257, 0), comp = lire(259, 1);
  if (lire(258, 1) !== 16 || lire(277, 1) !== 1 || ![1, 8, 32946].includes(comp)) throw new Error('GeoTIFF non géré.');
  const tuiles = tags.has(324), tl = tuiles ? lire(322, l) : l, th = tuiles ? lire(323, h) : lire(278, h);
  const debuts = tags.get(tuiles ? 324 : 273)!, longs = tags.get(tuiles ? 325 : 279)!, parRang = Math.ceil(l / tl), v = new Int16Array(l * h);
  for (let k = 0; k < debuts.length; k++) {
    let o = new Uint8Array(buf, debuts[k], longs[k]);
    if (comp !== 1) o = await gonfler([o]) as typeof o;
    const d = new DataView(o.buffer, o.byteOffset, o.byteLength), X = (k % parRang) * tl, Y = Math.floor(k / parRang) * th;
    for (let y = 0; y < th && Y + y < h; y++) for (let x = 0, s = 0; x < tl; x++) {
      const p = 2 * (y * tl + x);
      if (p + 2 > o.byteLength) break;
      const q = d.getInt16(p, pb);
      s = lire(317, 1) === 2 ? s + q : q;   // prédicteur 2 : chaque valeur est l'écart à sa voisine
      if (X + x < l) v[(Y + y) * l + X + x] = s;
    }
  }
  const e = tags.get(33550) ?? [1, 1], a = tags.get(33922) ?? [0, 0, 0, 0, 0, 0];
  return { l, h, x0: a[3] - a[0] * e[0], y0: a[4] + a[1] * e[1], px: e[0], py: e[1], v };
}
