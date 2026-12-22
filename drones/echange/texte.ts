// Petits outils de texte partagés par l'import et l'export.

let debut = 0;
/** Rend la main au navigateur toutes les 6 ms : un gros journal se lit sans figer l'image. */
export async function souffler(): Promise<void> {
  if (performance.now() - debut < 6) return;
  await new Promise((r) => setTimeout(r));
  debut = performance.now();
}

/** Une ligne de texte par élément, en rendant la main : un relevé de 20 000 points s'écrit sans figer l'image. */
export async function chaque<T>(l: readonly T[], f: (x: T, i: number) => string): Promise<string[]> {
  const r: string[] = [];
  for (let i = 0; i < l.length; i++) { r.push(f(l[i], i)); if ((i & 127) === 127) await souffler(); }
  return r;
}

/** Octets → texte : marque d'ordre, UTF-16, encodage déclaré par le XML, sinon UTF-8 puis Windows-1252. */
export async function lireTexte(d: Uint8Array): Promise<string> {
  if (d[0] === 0xff && d[1] === 0xfe) return decouper(d, 'utf-16le');
  if (d[0] === 0xfe && d[1] === 0xff) return decouper(d, 'utf-16be');
  const tete = String.fromCharCode(...d.subarray(0, 200)), declare = /^\s*<\?xml[^>]*encoding\s*=\s*["']([\w-]+)["']/i.exec(tete)?.[1];
  if (declare && !/^utf-?8$/i.test(declare)) { try { return await decouper(d, declare); } catch { /* encodage inconnu : on tente l'UTF-8 */ } }
  try { return await decouper(d, 'utf-8', true); } catch { return decouper(d, 'windows-1252'); }
}

/** Décode par tranches de 512 Ko : 40 Mo d'un coup figeraient l'image. */
async function decouper(d: Uint8Array, encodage: string, fatal = false): Promise<string> {
  const t = new TextDecoder(encodage, { fatal }), r: string[] = [];
  for (let i = 0; i < d.length; i += 1 << 19) { r.push(t.decode(d.subarray(i, i + (1 << 19)), { stream: true })); await souffler(); }
  return r.join('') + t.decode();
}

/** Un nombre écrit à la française ou à l'anglaise ; NaN si ce n'en est pas un. */
export function nombre(s: string | undefined): number {
  if (s === undefined) return NaN;
  let t = s.trim().replace(/[\s\u00a0\u202f]/g, '');
  if (!t) return NaN;
  if (t.includes(',') && !t.includes('.')) t = t.replace(',', '.');
  return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t) ? Number(t) : NaN;
}

/** Nombre à n décimales au plus, sans zéros inutiles, ni « -0 », ni notation « 1e-7 » (interdite en XML). */
export function court(v: number, n = 2): string {
  if (!Number.isFinite(v)) return '0';
  const t = v.toFixed(n), c = t.includes('.') ? t.replace(/\.?0+$/, '') : t;
  return c === '-0' ? '0' : c;
}

/** 48.8, « 48,8 » : pour les phrases montrées à l'écran. */
export const fr = (v: number, n = 1) => v.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: n });

export const nomFichier = (nom: string) =>
  nom.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'vol';
