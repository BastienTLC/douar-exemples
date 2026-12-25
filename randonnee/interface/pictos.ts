// Les signes de l'interface (24 × 24, au trait), et les repères de lieux : ceux de objets/ quand on nous les donne
// (`definirPictos`), sinon un signe simple par famille.
import type { Famille, Genre, Itineraire, Mode, Palette } from '../types';
import { h } from './dom';

const TRACES = {
  loupe: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.500 15.500 5 5"/>',
  retour: '<path d="M14.500 5 7.500 12l7 7"/>',
  suite: '<path d="m9.500 5 7 7-7 7"/>',
  bas: '<path d="m5 9.500 7 7 7-7"/>',
  fermer: '<path d="m6 6 12 12M18 6 6 18"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  ici: '<path d="M20.500 3.500 3.500 10.600l7 2.900 2.900 7z"/>',
  suivi: '<path class="plein" d="M20.500 3.500 3.500 10.600l7 2.900 2.900 7z"/>',
  interdit: '<path d="M20.500 3.500 3.500 10.600l7 2.900 2.900 7zM4 4l16 16"/>',
  calques: '<path d="m12 3.500 9 5-9 5-9-5zM3.500 13l8.500 4.700 8.500-4.700"/>',
  cadrer: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  tracer: '<circle cx="5.500" cy="18.500" r="2.500"/><circle cx="18.500" cy="5.500" r="2.500"/><path d="M8 18.500h6.500a3.200 3.200 0 0 0 0-6.500h-5a3.200 3.200 0 0 1 0-6.500H16"/>',
  fichier: '<path d="M6 3h8l5 5v13H6zM14 3v5h5M12.500 18v-6.500M12.500 11.500 10 14M12.500 11.500 15 14"/>',
  export: '<path d="M12 3.500v11M12 14.500l-4-4M12 14.500l4-4M4.500 16v4h15v-4"/>',
  partager: '<path d="M12 15V3M12 3 8 7M12 3l4 4M8 10.500H5.500v10h13v-10H16"/>',
  garder: '<path d="M6.500 3.500h11v17l-5.500-4.500-5.500 4.500z"/>',
  garde: '<path class="plein" d="M6.500 3.500h11v17l-5.500-4.500-5.500 4.500z"/>',
  horsLigne: '<path d="M7 2.500h10v19H7zM12 7v7M12 14l-2.500-2.500M12 14l2.500-2.500M10.500 18.500h3"/>',
  reseauCoupe: '<path d="M3 9.500a13 13 0 0 1 18 0M6.500 13.300a8 8 0 0 1 11 0M10 17a3 3 0 0 1 4 0M4 4l16 16"/>',
  inverser: '<path d="M4 8h15M19 8l-4-4M19 8l-4 4M20 16H5M5 16l4-4M5 16l4 4"/>',
  survoler: '<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="3"/>',
  renommer: '<path d="M4 20l1-4.500L16.500 4l3.500 3.500L8.500 19zM14 6.500l3.500 3.500"/>',
  corbeille: '<path d="M4 6.500h16M9 6.500V4h6v2.500M6 6.500 7 20.500h10l1-14M10 10.500v6M14 10.500v6"/>',
  annuler: '<path d="M4 9h10.500a5 5 0 0 1 0 10H9M4 9l4.500-4.500M4 9l4.500 4.500"/>',
  refaire: '<path d="M20 9H9.500a5 5 0 0 0 0 10H15M20 9l-4.500-4.500M20 9l-4.500 4.500"/>',
  boucle: '<path d="M19.500 9.500A8 8 0 1 0 20 13M20 4.500v5h-5"/>',
  allerRetour: '<path d="M4 8.500h16M20 8.500 16 4.500M20 15.500H4M4 15.500l4 4"/>',
  aimant: '<path d="M5 4v8a7 7 0 0 0 14 0V4h-4.500v8a2.500 2.500 0 0 1-5 0V4zM5 8h4.500M14.500 8H19"/>',
  valider: '<path d="m4.500 12.500 5 5 10-11"/>',
  pause: '<path class="plein" d="M7 5h3v14H7zM14 5h3v14h-3z"/>',
  lecture: '<path class="plein" d="M7 4.500v15l12-7.500z"/>',
  arret: '<path class="plein" d="M6 6h12v12H6z"/>',
  toit: '<path d="M2.500 12.500 12 4l9.500 8.500M5.500 10v10h13V10M10 20v-5.500h4V20"/>',
  telephone: '<path d="M5 3.500h4l1.500 5L8 10.500a12 12 0 0 0 5.500 5.500l2-2.500 5 1.500v4c0 1-.8 1.500-1.500 1.500C10.500 20 4 13.500 3.500 5c0-.7.500-1.500 1.500-1.500z"/>',
  sms: '<path d="M3.500 4.500h17v12h-9l-4.500 4v-4H3.500zM8 9h8M8 12.500h5"/>',
  copier: '<path d="M8.500 8.500h11v12h-11zM15.500 8.500v-5h-11v12h4"/>',
  alerte: '<path d="M12 4 2.800 20h18.400zM12 10v5M12 17.400v.2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.500M12 7.400v.2"/>',
  fleche: '<path class="plein" d="M12 2.500 20 21l-8-4.500L4 21z"/>',
  soleil: '<circle cx="12" cy="12" r="4"/><path d="M12 2.500v3M12 18.500v3M2.500 12h3M18.500 12h3M5.300 5.300l2.100 2.100M16.600 16.600l2.100 2.100M18.700 5.300l-2.100 2.100M7.400 16.600l-2.100 2.100"/>',
  lune: '<path d="M19.500 14.500A8.500 8.500 0 0 1 9.500 4.500a8.500 8.500 0 1 0 10 10z"/>',
  eclaircie: '<path d="M8 6.500a4 4 0 0 1 7 1.800M10 2v2M4.500 5l1.500 1.300M3 10.500h2M7 20h9.500a4 4 0 0 0 .5-8 5.500 5.500 0 0 0-10.500 1A3.600 3.600 0 0 0 7 20z"/>',
  nuages: '<path d="M7 18.500h9.500a4.500 4.500 0 0 0 .5-9A6 6 0 0 0 5.700 11 3.800 3.800 0 0 0 7 18.500z"/>',
  pluie: '<path d="M7 14.500h9.500a4.200 4.200 0 0 0 .5-8.400A6 6 0 0 0 5.700 7.500 3.500 3.500 0 0 0 7 14.500zM8 17.500l-1 3.500M12.500 17.500l-1 3.500M17 17.500l-1 3.500"/>',
  neige: '<path d="M7 14.500h9.500a4.200 4.200 0 0 0 .5-8.400A6 6 0 0 0 5.700 7.500 3.500 3.500 0 0 0 7 14.500zM7.500 18v.2M12 18v.2M16.500 18v.2M9.700 21.200v.2M14.300 21.200v.2"/>',
  orage: '<path d="M7 14h9.500a4.200 4.200 0 0 0 .5-8.400A6 6 0 0 0 5.700 7 3.500 3.500 0 0 0 7 14zM12.500 12l-3 5h4l-2.500 5"/>',
  oui: '<circle cx="12" cy="4.500" r="2.300"/><path d="M12 10v7M12 10 5.500 3M12 10l6.500-7M12 17l-3 5.500M12 17l3 5.500"/>',
  non: '<circle cx="12" cy="4.500" r="2.300"/><path d="M12 10v7M12 10l6.500-7M12 10l-6.500 6.500M12 17l-3 5.500M12 17l3 5.500"/>',
} as const;
export type Picto = keyof typeof TRACES;
function svg(dedans: string, classe = 'picto', vue = '0 0 24 24'): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', vue); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', classe); s.innerHTML = dedans; return s;
}
export const picto = (nom: Picto) => svg(TRACES[nom]);

// ---------------------------------------------------------------- les lieux
/** Un SVG entier, ou le `d` d'un tracé 24 × 24. */
export type Signe = Genre | 'debut' | 'arrivee' | 'nuit';
export type FabriquePicto = (genre: Signe) => string | SVGElement | null | undefined;
let fabrique: FabriquePicto | null = null, teintes: Partial<Record<Famille, string>> = {};
/** Les pictogrammes de la carte (objets/), pour que la liste et la carte montrent le même signe. */
export function definirPictos(f: FabriquePicto) { fabrique = f; }
/** Les couleurs de la carte affichée, pour les repères et la légende. Facultatif. */
export function definirPalette(p: Pick<Palette, 'lieux' | 'gr' | 'trace' | 'traceFaite'>) {
  teintes = p.lieux; const s = document.documentElement.style;
  s.setProperty('--trace', p.trace); s.setProperty('--trace-faite', p.traceFaite); s.setProperty('--gr', p.gr);
  for (const f in p.lieux) s.setProperty(`--lieu-${f}`, p.lieux[f as Famille]);
}
export const teinte = (f: Famille) => teintes[f];
const REPLI: Record<Famille, string> = {
  refuge: '<path class="plein" d="M12 4 3 11.500h2V20h5v-5h4v5h5v-8.500h2z"/>', abri: '<path d="M3 12.500 12 5l9 7.500M5.500 11v9h13v-9"/>', eau: '<path class="plein" d="M12 3s6.500 7.500 6.500 11.500a6.500 6.500 0 0 1-13 0C5.500 10.500 12 3 12 3z"/>',
  sommet: '<path class="plein" d="M12 5 21 20H3z"/>', col: '<path d="M3 6c4 0 5 9 9 9s5-9 9-9"/>', danger: '<path d="M12 4 2.800 20h18.400zM12 10v5M12 17.400v.2"/>',
  camp: '<path d="M12 5 3 20h18zM12 12l-4 8M12 12l4 8"/>', depart: '<path d="M8 20V5h5a4 4 0 0 1 0 8.500H8"/>', service: '<circle cx="12" cy="12" r="6"/>',
};
const FAMILLE: Record<Genre, Famille> = { refuge: 'refuge', gite: 'refuge', cabane: 'abri', bivouac: 'abri', abri: 'abri', grotte: 'abri', source: 'eau', fontaine: 'eau', sommet: 'sommet', col: 'col', belvedere: 'sommet', lac: 'eau', cascade: 'eau', passage: 'danger', camping: 'camp', parking: 'depart', gare: 'depart', bus: 'depart', toilettes: 'service', ravitaillement: 'service', viaferrata: 'danger' };
const PREMIER: Record<Famille, Genre> = { refuge: 'refuge', abri: 'cabane', eau: 'source', sommet: 'sommet', col: 'col', danger: 'passage', camp: 'camping', depart: 'parking', service: 'ravitaillement' };
/** Le signe d'un lieu, dans la couleur de sa famille. */
export function repere(genre: Genre): HTMLElement {
  const f = FAMILLE[genre], e = h('span.repere', { 'data-famille': f, 'aria-hidden': 'true' }); let d: ReturnType<FabriquePicto> = null;
  try { d = fabrique?.(genre); } catch { /* repli */ }
  if (d instanceof Element) e.append(d); else if (d?.trimStart().startsWith('<svg')) { e.innerHTML = d; } else e.append(svg(!d ? REPLI[f] : d.trimStart().startsWith('<') ? d : `<path d="${d.replace(/[^\w\s.,+-]/g, '')}"/>`));
  return e;
}
/** Un signe du parcours posé sur la carte ; null tant que la fabrique ne le connaît pas. */
export function signe(s: Signe): HTMLElement | null {
  let d: ReturnType<FabriquePicto> = null; try { d = fabrique?.(s); } catch { /* absent */ } if (!d) return null;
  const e = h('span.repere', { 'aria-hidden': 'true' }); if (d instanceof Element) e.append(d); else e.innerHTML = d; return e;
}
export const repereFamille = (f: Famille) => repere(PREMIER[f]);

/** Un itinéraire : le trait qu'il a sur la carte. Pas le balisage peint sur les arbres, qui est une marque déposée de la FFRandonnée. */
export const balise = (r: Itineraire['reseau']) => h('span.balise', { 'data-reseau': r, 'aria-hidden': 'true' });

/** La même montagne, dessinée comme chaque carte la dessine : le choix se lit sans texte. */
export function vignette(m: Mode): SVGSVGElement {
  const CRETE = 'M0 46 14 34l9 5L41 13l10 12 9-7 17 20 13-9 16 14';
  const dessins: Record<Mode, string> = {
    simple: `<path fill="#dfe9ee" d="M0 0h106v66H0z"/><path fill="#a9bfa4" d="${CRETE}V66H0z"/><path fill="#c9d6bd" d="M41 13 30 34l9 5-6 27h73V43L90 29l-13 9-17-20-9 7z"/><path fill="#fff" d="m41 13-7 13 5-2 4 5 4-6 4 2z"/><path fill="none" stroke="#fff" stroke-width="5" d="M8 66c14-4 12-14 26-15s18 5 28-3 12-14 24-13"/><path fill="none" stroke="#d6246e" stroke-width="2.600" d="M8 66c14-4 12-14 26-15s18 5 28-3 12-14 24-13"/>`,
    eco: `<path d="M0 0h106v66H0z"/><g fill="none" stroke="#6d6d6d"><path stroke="#d8d8d8" stroke-width="1.400" d="${CRETE}"/><path d="M0 56c18-10 30-4 41-20s14 8 26 2 18 12 39 14M20 66c10-6 16-4 22-15s14 8 24 6 16 5 26 9"/></g><path fill="none" stroke="#ffcd1c" stroke-width="2.600" d="M8 66c14-4 12-14 26-15s18 5 28-3 12-14 24-13"/>`,
    pro: `<path fill="#14181b" d="M0 0h106v66H0z"/><path fill="#30383c" d="${CRETE}V66H0z"/><path fill="#e8c23a" d="m41 13-12 24 8 6 12-16z"/><path fill="#e07a26" d="m41 13 8 14 6 18 9-10-13-10z"/><path fill="#b3362c" d="m60 18 6 20 14 8-3-8z"/><path fill="none" stroke="#5d686d" stroke-width=".8" d="M0 50c18-6 24 2 40 0s20-6 34-2 20 2 32 0M0 58c20-6 28 2 44 0s24-4 34-1 18 2 28 1M4 42c10-4 14 0 22 0"/><path fill="none" stroke="#fff" stroke-width="1.800" d="M8 66c14-4 12-14 26-15s18 5 28-3 12-14 24-13"/>`,
  };
  return svg(dessins[m], 'vignette', '0 0 106 66');
}
