// Le profil d'une piste, vu de côté : l'altitude en hauteur, la pente en teinte (mêmes seuils que la couche « pentes »
// de la carte). Le doigt y promène un jalon : le piquet de bord de piste, à bout orange. Sans doigt, il est planté à
// l'endroit le plus raide, ce qu'on veut savoir avant de s'engager.
import type { Piste } from '../types';
import { disque } from './balise';
import { attribut, degres, distance, h, metres, texte } from './dom';

const SEUILS = [0, 10, 20, 30, 35, 40, 45], N = 160, HAUT = 148, MARGE_HAUT = 46, MARGE_BAS = 6;
export const nomSeuil = (i: number) => (i === SEUILS.length - 1 ? `plus de ${SEUILS[i]}°` : `${SEUILS[i]} à ${SEUILS[i + 1]}°`);

export function profil(p: Piste): HTMLElement {
  const n = p.cum.length, z = new Float64Array(N), pente = new Float64Array(N), pas = p.longueur / (N - 1);
  for (let i = 0, a = 0; i < N; i++) { const s = i * pas; while (a < n - 2 && p.cum[a + 1] < s) a++; const L = p.cum[a + 1] - p.cum[a] || 1, k = Math.min(1, Math.max(0, (s - p.cum[a]) / L)); z[i] = p.ligne[3 * a + 2] + (p.ligne[3 * a + 5] - p.ligne[3 * a + 2]) * k; }
  // Pente sur 60 m au moins, comme `penteMax` : un sommet faux ne fait pas un mur.
  const d = Math.max(1, Math.round(30 / Math.max(pas, 0.1))); let raide = 0;
  for (let i = 0; i < N; i++) { const a = Math.max(0, i - d), b = Math.min(N - 1, i + d); pente[i] = (Math.atan(Math.abs(z[a] - z[b]) / Math.max(1, (b - a) * pas)) * 180) / Math.PI; if (pente[i] > pente[raide]) raide = i; }
  // La teinte est lissée pour se lire d'un coup d'œil, sauf au-dessus de 30° : un passage raide ne se gomme pas.
  const D = Math.max(d, 5), teinte = pente.map((v, i) => { if (v >= 30) return v; const a = Math.max(0, i - D), b = Math.min(N - 1, i + D); return Math.min(29.9, (Math.atan(Math.abs(z[a] - z[b]) / ((b - a) * pas || 1)) * 180) / Math.PI); });
  const rang = (v: number) => { let r = 0; while (r < SEUILS.length - 1 && v >= SEUILS[r + 1]) r++; return r; };
  let bas = Infinity, haut = -Infinity; for (const v of z) { bas = Math.min(bas, v); haut = Math.max(haut, v); }
  const ampli = Math.max(haut - bas, 40);

  const lu = h('p.profil__lu', null, h('b'), h('span')), toile = h('canvas.profil__toile', { tabindex: 0, role: 'slider', 'aria-label': 'Profil d’altitude, du départ à l’arrivée', 'aria-valuemin': 0, 'aria-valuemax': N - 1 });
  const cles = h('ul.profil__cles'); const vus = new Set(Array.from(teinte, rang));
  for (const r of [...vus].sort((a, b) => a - b)) cles.append(h('li', null, h('i', { 'data-seuil': r }), nomSeuil(r)));
  const racine = h('figure.profil', { 'data-couleur': disque(p.couleur, '', p.usage).dataset.couleur }, lu, toile, h('figcaption', null, cles));
  let i = raide, touche = false;
  const lire = () => {
    texte(lu.firstChild!, touche ? degres(pente[i]) : 'Le plus raide'); texte(lu.lastChild!, `${touche ? '' : 'est '}à ${metres(z[i])}, ${distance(i * pas)} après le départ`);
    attribut(toile, 'aria-valuenow', String(i)); attribut(toile, 'aria-valuetext', `${metres(z[i])}, pente ${degres(pente[i])}, ${distance(i * pas)} après le départ`);
  };
  const dessiner = () => {
    const l = toile.clientWidth; if (!l) return; const r = Math.min(3, devicePixelRatio || 1), c = toile.getContext('2d')!, st = getComputedStyle(racine), v = (nom: string) => st.getPropertyValue(nom).trim();
    toile.width = Math.round(l * r); toile.height = Math.round(HAUT * r); c.scale(r, r);
    const X = (k: number) => 3 + (k / (N - 1)) * (l - 6), Y = (a: number) => MARGE_HAUT + (1 - (a - bas) / ampli) * (HAUT - MARGE_HAUT - MARGE_BAS - 14);
    for (let k = 0; k < N - 1; k++) { c.fillStyle = v(`--pente-${rang(Math.max(teinte[k], teinte[k + 1]))}`); c.beginPath(); c.moveTo(X(k) - 0.3, HAUT); c.lineTo(X(k) - 0.3, Y(z[k])); c.lineTo(X(k + 1) + 0.3, Y(z[k + 1])); c.lineTo(X(k + 1) + 0.3, HAUT); c.fill(); }
    c.strokeStyle = v('--encre'); c.lineWidth = 2.5; c.lineJoin = 'round'; c.beginPath(); for (let k = 0; k < N; k++) c.lineTo(X(k), Y(z[k])); c.stroke();
    // Le jalon.
    const x = Math.min(l - 5, Math.max(5, X(i))), y = Y(z[i]);
    c.fillStyle = v('--cerne'); c.fillRect(x - 5, y - 40, 10, 42); c.fillStyle = v('--teinte'); c.fillRect(x - 3, y - 38, 6, 38); c.fillStyle = v('--jalon'); c.fillRect(x - 3, y - 38, 6, 13);
  };
  const viser = (e: PointerEvent) => { const b = toile.getBoundingClientRect(); i = Math.max(0, Math.min(N - 1, Math.round(((e.clientX - b.left - 3) / (b.width - 6)) * (N - 1)))); touche = true; lire(); dessiner(); };
  toile.addEventListener('pointerdown', (e) => { toile.setPointerCapture(e.pointerId); viser(e); });
  toile.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || e.pressure > 0) viser(e); });
  toile.addEventListener('keydown', (e) => {
    const s = { ArrowRight: 2, ArrowUp: 2, ArrowLeft: -2, ArrowDown: -2, PageUp: 16, PageDown: -16, Home: -N, End: N }[e.key]; if (!s) return;
    e.preventDefault(); i = Math.max(0, Math.min(N - 1, i + s)); touche = true; lire(); dessiner();
  });
  lire(); new ResizeObserver(dessiner).observe(toile); return racine;
}
