// Les pictogrammes : une seule famille, sur une grille de 24, traits de 2,2 à bouts ronds et aplats francs. Dessinés ici
// et nulle part ailleurs ; la carte les trace dans son atlas, l'interface les reçoit en SVG (`picto`).
import type { Genre } from '../types';

/** `f` : aplat (règle pair-impair, pour les fenêtres) ; sinon un trait d'épaisseur `t`. */
interface Forme { d: string; f?: boolean; t?: number }
/** Signes du parcours, en plus des genres de lieux. */
export type Signe = Genre | 'arrivee' | 'debut' | 'nuit';
const rond = (x: number, y: number, r: number): Forme => ({ d: `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`, f: true });
const vague = (y: number): Forme => ({ d: `M2.6 ${y}c2.1-2.1 4.2-2.1 6.3 0s4.2 2.1 6.3 0 4.2-2.1 6.2 0`, t: 2.3 });

const FORMES: Record<Signe, Forme[]> = {
  // Dormir : la maison pleine est gardée, la maison en trait ne l'est pas, le toit seul n'a pas de murs.
  refuge: [{ d: 'M12 2.6 22.4 11.6H19.6V21H14.6V14.8H9.4V21H4.4V11.6H1.6zM15.8 3.4h3.2v5.6l-3.2-2.8z', f: true }],
  gite: [{ d: 'M2.9 5.5v14M2.9 16h18.2v3.5M21.1 16v-2.4a3.4 3.4 0 0 0-3.4-3.4h-6.6V16' }, rond(7, 11.6, 2.1)],
  cabane: [{ d: 'M2.4 12 12 3.9 21.6 12', t: 2.5 }, { d: 'M5.4 10.6V20h13.2v-9.4M12 20v-5' }],
  bivouac: [{ d: 'M2.5 19.6v-4.4a9.5 9.7 0 0 1 19 0v4.4h-6.3v-4a3.2 3.2 0 0 0-6.4 0v4z', f: true }],
  abri: [{ d: 'M2.4 10.4 21.6 5.2', t: 3 }, { d: 'M6 10.4V20.4M18 7.4v13' }],
  grotte: [{ d: 'M1.6 20.6 5.4 9.8 10.6 3.8 17 5.8 22.4 20.6H16.6v-2.8a4.6 4.8 0 0 0-9.2 0v2.8z', f: true }],
  source: [{ d: 'M12 2.4C12 2.4 5 10.2 5 14.9a7 7 0 0 0 14 0C19 10.2 12 2.4 12 2.4z', f: true }],
  fontaine: [{ d: 'M3 9.4h9.6a5 5 0 0 1 5 5v.4', t: 3.4 }, { d: 'M9 8.6V4.4M5.6 4.2h6.8' }, { d: 'M17.6 17.2s-2 2.2-2 3.6a2 2 0 0 0 4 0c0-1.4-2-3.6-2-3.6z', f: true }],
  sommet: [{ d: 'M12 3 22.6 20.4H1.4z', f: true }],
  col: [{ d: 'M4.6 3.6c5 5 5 11.8 0 16.8M19.4 3.6c-5 5-5 11.8 0 16.8', t: 2.8 }],
  belvedere: [rond(12, 17.4, 2.6), { d: 'M2.6 17.4h3.8M17.6 17.4h3.8M5.4 10.8 8 13.4M18.6 10.8 16 13.4M12 8v3.8' }],
  lac: [vague(6.6), vague(12.2), vague(17.8)],
  cascade: [{ d: 'M3.6 3.8H10v11.4M14.6 3.8v11.4M19 7v8.2' }, vague(20)],
  passage: [{ d: 'M12 3.8v9.6', t: 4 }, rond(12, 19.2, 2.3)],
  camping: [{ d: 'M12 4.4 22.4 20.6H15.4L12 14.4 8.6 20.6H1.6z', f: true }, { d: 'M10.2 2.4 12 5.4 13.8 2.4', t: 1.8 }],
  parking: [{ d: 'M7.8 20.4V4.4h5.4a4.9 4.9 0 0 1 0 9.8H7.8', t: 3.4 }],
  gare: [{ d: 'M7 2.6h10a3 3 0 0 1 3 3v9.6a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V5.6a3 3 0 0 1 3-3zM7 6.2v4.8h10V6.2zM7.1 14.5a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0-2.5 0zM14.4 14.5a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0-2.5 0z', f: true }, { d: 'M7.2 18.6 5 21.6M16.8 18.6 19 21.6' }],
  bus: [{ d: 'M1.6 7.2A2.4 2.4 0 0 1 4 4.8H17.2C20.4 4.8 22.4 9.2 22.4 12.4V17.4H1.6zM4.2 7.6v4h4.2v-4zM10.6 7.6v4h4.2v-4zM17 7.6v4h3c-.3-1.9-1.2-4-2.4-4z', f: true }, rond(7, 17.8, 2.6), rond(17.2, 17.8, 2.6)],
  toilettes: [{ d: 'M1.8 7.4 4 16.6 6.5 9.4 9 16.6 11.2 7.4M21.8 9.3A4.5 4.7 0 1 0 21.8 14.7', t: 2.3 }],
  ravitaillement: [{ d: 'M4.6 2.8v5.4a3.2 3.2 0 0 0 6.4 0V2.8M7.8 2.8V21.2M17.8 21.2V2.8c-3 1.8-4 5.4-3.8 10.6h3.8' }],
  viaferrata: [{ d: 'M7.2 2.6v18.8M16.8 2.6v18.8', t: 2.6 }, { d: 'M7.2 6.6h9.6M7.2 12h9.6M7.2 17.4h9.6' }],
  arrivee: [{ d: 'M5.6 21.4V3', t: 2.6 }, { d: 'M5.6 3.4H20.4L17 8.2 20.4 13H5.6z', f: true }],
  debut: [rond(12, 12, 5)],
  nuit: [{ d: 'M20.6 14.8A9 9 0 1 1 10.2 3.2a7.2 7.2 0 0 0 10.4 11.6z', f: true }],
};

/** Le signe en SVG, à la couleur du texte qui l'entoure (`currentColor`). */
export function picto(genre: Signe): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${FORMES[genre].map((f) => (f.f ? `<path d="${f.d}" fill="currentColor" fill-rule="evenodd" stroke="none"/>` : `<path d="${f.d}" stroke-width="${f.t ?? 2.2}"/>`)).join('')}</svg>`;
}

/** Trace un signe de `taille` px, son coin en (x, y). `contour` : px ajoutés tout autour. */
export function tracerPicto(c: OffscreenCanvasRenderingContext2D, genre: Signe, x: number, y: number, taille: number, couleur: string, contour = 0) {
  c.save(); c.translate(x, y); c.scale(taille / 24, taille / 24); c.lineCap = c.lineJoin = 'round'; c.fillStyle = c.strokeStyle = couleur; const e = (contour * 48) / taille;
  for (const f of FORMES[genre]) { const p = new Path2D(f.d); if (f.f) { c.fill(p, contour ? 'nonzero' : 'evenodd'); if (e) { c.lineWidth = e; c.stroke(p); } } else { c.lineWidth = (f.t ?? 2.2) + e; c.stroke(p); } }
  c.restore();
}
