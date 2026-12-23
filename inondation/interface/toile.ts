// Un canevas 2D net sur tous les écrans, et les couleurs que partagent les graphiques.

export const T = {
  encre: '#ebeff2', doux: '#8c989f', sombre: '#56636b', filet: '#1c262c', papier: '#0b1216', fond: '#04090c',
  citron: '#bcf053', ambre: '#ffb020', rouge: '#ff4d3d',
  pluie: '#8ad8ff', riviere: '#3987e5',
  mono: '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace', texte: '"Geologica", ui-sans-serif, system-ui, sans-serif',
} as const;

/** Taille le canevas à son cadre ; rend le contexte en pixels CSS, et ses dimensions. Null s'il est caché. */
export function toile(c: HTMLCanvasElement): { x: CanvasRenderingContext2D; w: number; h: number; r: number } | null {
  const w = c.clientWidth, h = c.clientHeight, r = Math.min(3, devicePixelRatio || 1);
  if (!w || !h) return null;
  if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
  const x = c.getContext('2d')!;
  x.setTransform(r, 0, 0, r, 0, 0);
  x.clearRect(0, 0, w, h);
  return { x, w, h, r };
}

/** Un élément, sa classe et ses enfants. Le texte reste du texte : rien de ce qui vient d'un service n'est lu comme du HTML. */
export function el<K extends keyof HTMLElementTagNameMap>(nom: K, classe = '', ...enfants: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(nom);
  if (classe) e.className = classe;
  e.append(...enfants);
  return e;
}
