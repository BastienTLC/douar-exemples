// Le strict nécessaire pour écrire du DOM sans framework : une fabrique, des pictogrammes, des nombres à la française.
// `texte()` n'écrit que si la valeur change : le GPS et la caméra appellent l'interface à chaque image.

type Enfant = Node | string | number | false | null | undefined;
type Attributs = Record<string, unknown>;

/** `h('button.fort', { onclick }, 'Y aller')` : balise et classes, attributs (ou écouteurs), enfants. */
export function h<K extends keyof HTMLElementTagNameMap>(quoi: K | `${K}.${string}`, a?: Attributs | null, ...enfants: (Enfant | Enfant[])[]): HTMLElementTagNameMap[K] {
  const [balise, ...classes] = quoi.split('.'), e = document.createElement(balise) as HTMLElementTagNameMap[K];
  if (classes.length) e.className = classes.join(' ');
  if (balise === 'button') e.setAttribute('type', 'button');
  for (const k in a) {
    const v = a[k]; if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener); else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of enfants.flat()) if (c !== false && c !== null && c !== undefined) e.append(c instanceof Node ? c : String(c));
  return e;
}
export function texte(n: Node, s: string) { if (n.textContent !== s) n.textContent = s; }
export function attribut(e: Element, nom: string, v: string) { if (e.getAttribute(nom) !== v) e.setAttribute(nom, v); }

/** Le stockage peut être interdit (iframe en bac à sable, navigation privée) : l'application s'en passe. */
export const memoire = {
  lire<T>(cle: string, defaut: T): T { try { const v = localStorage.getItem('ski-' + cle); return v ? (JSON.parse(v) as T) : defaut; } catch { return defaut; } },
  ecrire(cle: string, v: unknown) { try { localStorage.setItem('ski-' + cle, JSON.stringify(v)); } catch { /* rien à garder */ } },
};

// ---------------------------------------------------------------- pictogrammes (24 × 24, au trait)
const TRACES = {
  loupe: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>',
  retour: '<path d="M14.5 5 7.5 12l7 7"/>',
  suite: '<path d="m9.5 5 7 7-7 7"/>',
  bas: '<path d="m5 9.5 7 7 7-7"/>',
  fermer: '<path d="m6 6 12 12M18 6 6 18"/>',
  ici: '<path d="M20.5 3.5 3.5 10.6l7 2.9 2.9 7z"/>',
  suivi: '<path class="plein" d="M20.5 3.5 3.5 10.6l7 2.9 2.9 7z"/>',
  interdit: '<path d="M20.5 3.5 3.5 10.6l7 2.9 2.9 7z"/><path d="m4 4 16 16"/>',
  calques: '<path d="m12 3.5 9 5-9 5-9-5zM3.5 13l8.5 4.7 8.5-4.7M3.5 17l8.5 4.5L20.5 17"/>',
  ensemble: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  echange: '<path d="M8 4v15M8 19l-4-4M8 19l4-4M16 20V5M16 5l-4 4M16 5l4 4"/>',
  lecture: '<path class="plein" d="M7 4.5v15l12-7.5z"/>',
  arret: '<path class="plein" d="M6 6h12v12H6z"/>',
  alerte: '<path d="M12 4 2.8 20h18.4zM12 10v5M12 17.4v.2"/>',
  dehors: '<path d="M10 5H5v14h14v-5M14 4h6v6M20 4l-9 9"/>',
  export: '<path d="M12 3.5v11M12 14.5l-4-4M12 14.5l4-4M4.5 16v4h15v-4"/>',
  partager: '<path d="M12 15V3M12 3 8 7M12 3l4 4M8 10.500H5.500v10h13v-10H16"/>',
  ajouter: '<path d="M4 4h16v16H4zM12 8v8M8 12h8"/>',
  valider: '<path d="m4.500 12.500 5 5 10-11"/>',
  neige: '<path d="M12 2.5v19M3.8 7.2l16.4 9.6M20.2 7.2 3.8 16.8M9.5 4 12 6.4 14.5 4M9.5 20l2.5-2.4 2.5 2.4M4 10.6l3.3-.9-.9-3.3M20 13.4l-3.3.9.9 3.3M20 10.6l-3.3-.9.9-3.3M4 13.4l3.3.9-.9 3.3"/>',
  // Les remontées, par rang de REMONTEES.
  cabine: '<path d="M3 6.5 21 3M12 5v4M6 9h12v10H6zM6 14h12M12 9v5"/>',
  siege: '<path d="M3 5.5 21 2.5M12 4v8M7 12v6h10M7 14.5h9"/>',
  teleski: '<path d="M3 5.5 21 2.5M12 4v11M7.5 15h9"/>',
  rail: '<path d="M6 4h12v12H6zM6 10h12M8 20l1.5-4M16 20l-1.5-4M7 18.5h10"/>',
  tapis: '<path d="m3 17 15-8M6 20l15-8M3 17l3 3M18 9l3 3M9 13.8l3 3M13 11.7l3 3"/>',
  // Hors du ski alpin.
  fond: '<path d="M8 21 11 3M13 21l3-18M4.500 14.500h4M15.500 9.500h4"/>',
  rando: '<path d="M3 19 10 7l4 6 2-3 5 9M12 20v-6"/>',
  raquette: '<path d="M12 3c4 0 5 4 4.2 8.500L14 20h-4L7.800 11.500C7 7 8 3 12 3zM7.500 9h9M8.500 14h7M12 5v15"/>',
  luge: '<path d="M3 17h15a3 3 0 0 0 3-3M5 11h13M7 11v6M15 11v6"/>',
} as const;
export type Picto = keyof typeof TRACES;
export function picto(nom: Picto): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'picto'); s.innerHTML = TRACES[nom]; return s;
}
// ---------------------------------------------------------------- nombres
const FIN = '\u202f', ENTIER = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }), DIXIEME = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const sain = (v: number) => (Number.isFinite(v) ? v : 0);
export const entier = (v: number) => ENTIER.format(Math.round(sain(v)) || 0).replace('-', '−');
/** Une distance comme on la dit : « 80 m », « 450 m », « 3,2 km ». */
export const distance = (m: number) => { m = Math.max(0, sain(m)); return m < 995 ? `${Math.round(m / 10) * 10}${FIN}m` : `${m < 99500 ? DIXIEME.format(m / 1000) : entier(m / 1000)}${FIN}km`; };
export const metres = (m: number) => `${entier(m)}${FIN}m`;
export const degres = (v: number) => `${entier(v)}°`;
export const kmh = (v: number) => `${entier(v)}${FIN}km/h`;
export const duree = (s: number) => { const m = Math.max(1, Math.round(sain(s) / 60)); return m < 60 ? `${m}${FIN}min` : `${Math.floor(m / 60)}${FIN}h${FIN}${String(m % 60).padStart(2, '0')}`; };
export const pluriel = (n: number, un: string, des = un + 's') => `${entier(n)} ${n < 2 ? un : des}`;
export const plat = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const DEPARTEMENTS: Record<string, string> = { '01': 'Ain', '03': 'Allier', '04': 'Alpes-de-Haute-Provence', '05': 'Hautes-Alpes', '06': 'Alpes-Maritimes', '07': 'Ardèche', '09': 'Ariège', '11': 'Aude', '12': 'Aveyron', '15': 'Cantal', '25': 'Doubs', '26': 'Drôme', '2A': 'Corse-du-Sud', '2B': 'Haute-Corse', '31': 'Haute-Garonne', '38': 'Isère', '39': 'Jura', '42': 'Loire', '43': 'Haute-Loire', '48': 'Lozère', '63': 'Puy-de-Dôme', '64': 'Pyrénées-Atlantiques', '65': 'Hautes-Pyrénées', '66': 'Pyrénées-Orientales', '67': 'Bas-Rhin', '68': 'Haut-Rhin', '71': 'Saône-et-Loire', '73': 'Savoie', '74': 'Haute-Savoie', '84': 'Vaucluse', '88': 'Vosges', '90': 'Territoire de Belfort' };
export const departement = (d: string) => DEPARTEMENTS[d] ?? d;
