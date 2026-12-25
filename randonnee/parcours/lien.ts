// Un parcours entier dans un lien, sans serveur : #t=… (le fragment n'est jamais envoyé au site).
//
// Octets, en base64url : version (1), drapeaux (1 altitudes, 2 parties hors chemin), nom, repères, puis les points en
// différences zigzag de 7 bits par octet, au mètre, et une somme de contrôle : un lien coupé par une messagerie se
// reconnaît. Tracé simplifié à moins de 5 m (4 de simplification, 0,7 d'arrondi).
// À la lecture, tout est suspect : tailles bornées, coordonnées en France, noms nettoyés.
import type { Parcours, V3 } from '../types';
import { choisir, densifier, identifiant, nommer, simplifier } from './ligne';

const VERSION = 1, CARACTERES_MAX = 8000, LU_MAX = 20_000, X0 = 600_000, Y0 = 6_600_000, REPERES_MAX = 20, LONGUEUR_MAX = 2_000_000;

export function lien(p: Parcours): string | null {
  const page = typeof location === 'undefined' ? '' : location.href.replace(/#.*$/, '');
  // D'abord avec les altitudes (le lien se lit sans réseau), de plus en plus grossières, puis sans.
  for (const alt of [5, 10, 20, Infinity]) { const t = coder(p, alt); if (t && t.length <= CARACTERES_MAX) return `${page}#t=${t}`; }
  return null;
}

function coder(p: Parcours, alt: number): string | null {
  const n = p.ligne.length / 3; if (n < 2) return null;
  let z = Number.isFinite(alt); for (let i = 2; z && i < p.ligne.length; i += 3) if (!Number.isFinite(p.ligne[i])) z = false;
  const f = p.libre, garde = simplifier(p.ligne, 4, z ? alt : Infinity, f && ((i) => f[i] !== f[i - 1] && i < n - 1)), l = choisir(p.ligne, garde), o: number[] = [VERSION, (z ? 1 : 0) | (f?.some(Boolean) ? 2 : 0)];
  if (l.length / 3 > CARACTERES_MAX) return null;
  const nat = (v: number) => { while (v > 127) { o.push((v & 127) | 128); v = Math.floor(v / 128); } o.push(v); }, rel = (v: number) => nat(v < 0 ? -2 * v - 1 : 2 * v);
  const texte = (t: string, max: number) => { const e = new TextEncoder().encode(nommer(t, '', max)); nat(e.length); for (const c of e) o.push(c); };
  texte(p.nom, 80); const R = p.reperes.slice(0, REPERES_MAX); nat(R.length); let x = 0, y = 0, h = 0;
  for (const r of R) { texte(r.nom, 40); rel(Math.round(r.point[0]) - X0); rel(Math.round(r.point[1]) - Y0); }
  nat(l.length / 3); x = X0; y = Y0;
  for (let i = 0; i < l.length; i += 3) {
    const a = Math.round(l[i]), b = Math.round(l[i + 1]); rel(a - x); rel(b - y); x = a; y = b;
    if (z) { const c = Math.round(l[i + 2]); rel(c - h); h = c; }
  }
  if (o[1] & 2) { let q = 0, s = 0; for (const i of garde) { const v = f![i]; if (v !== q) { nat(s); q = v; s = 0; } s++; } nat(s); }
  const c = somme(o); o.push(c & 255, c >> 8);
  let s = ''; for (const v of o) s += String.fromCharCode(v); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
/** Fletcher 16. */
function somme(o: ArrayLike<number>, n = o.length): number { let a = 1, b = 0; for (let i = 0; i < n; i++) { a = (a + o[i]) % 255; b = (b + a) % 255; } return a | (b << 8); }

export function depuisLien(url: string): Parcours | null {
  try {
    const m = /#(?:[^#]*&)?t=([A-Za-z0-9_-]+)/.exec(url); if (!m || m[1].length > LU_MAX) return null;
    const brut = atob(m[1].replace(/-/g, '+').replace(/_/g, '/')), o = Uint8Array.from(brut, (c) => c.charCodeAt(0)), fin = o.length - 2; let k = 2;
    if (o.length < 10 || o[0] !== VERSION || o[1] > 3 || somme(o, fin) !== (o[fin] | (o[fin + 1] << 8))) return null;
    const nat = () => { let v = 0, f = 1; for (let i = 0; i < 5; i++) { if (k >= fin) throw 0; const c = o[k++]; v += (c & 127) * f; if (c < 128) return v; f *= 128; } throw 0; }, rel = () => { const v = nat(); return v % 2 ? -(v + 1) / 2 : v / 2; };
    const texte = (sinon: string, max: number) => { const t = nat(); if (t > 400 || k + t > fin) throw 0; k += t; return nommer(new TextDecoder().decode(o.subarray(k - t, k)), sinon, max); };
    const ici = (x: number, y: number) => { if (!(x > 0 && x < 1_400_000 && y > 5_900_000 && y < 7_300_000)) throw 0; };
    const nom = texte('Parcours reçu', 80), nr = nat(), reperes: { nom: string; point: V3 }[] = []; if (nr > REPERES_MAX) return null;
    for (let i = 0; i < nr; i++) { const t = texte('Repère', 40), x = X0 + rel(), y = Y0 + rel(); ici(x, y); reperes.push({ nom: t, point: [x, y, NaN] }); }
    const n = nat(); if (n < 2 || n > LU_MAX) return null; const l = new Float64Array(3 * n); let x = X0, y = Y0, h = 0, L = 0;
    for (let i = 0; i < n; i++) {
      const dx = rel(), dy = rel(); x += dx; y += dy; ici(x, y); if (i) L += Math.hypot(dx, dy); if (o[1] & 1) { h += rel(); if (h < -100 || h > 5000) return null; }
      l[3 * i] = x; l[3 * i + 1] = y; l[3 * i + 2] = o[1] & 1 ? h : NaN;
    }
    if (L > LONGUEUR_MAX || L < 1) return null;
    let libre: Uint8Array | undefined; if (o[1] & 2) { libre = new Uint8Array(n); for (let i = 0, q = 0; i < n; q ^= 1) { const s = nat(); if (i + s > n || (!s && i)) return null; libre.fill(q, i, i + s); i += s; } }
    if (k !== fin) return null;
    const d = densifier(l, libre); return { id: identifiant(), nom, ligne: d.ligne, ...(d.libre && { libre: d.libre }), reperes, origine: 'lien', creeLe: Date.now() };
  } catch { return null; }
}
