// Un canevas 2D net sur tous les écrans, et les couleurs que partagent les instruments.

export const T = {
  encre: '#ebeff2', doux: '#8c989f', sombre: '#56636b', filet: '#1c262c', papier: '#0b1216', fond: '#04090c',
  citron: '#bcf053', ambre: '#ffb020', rouge: '#ff4d3d', bleu: '#57c7ff', sol: '#27323a', solTrait: '#5b6972', obstacle: '#3a4750',
  mono: '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
} as const;

/** Taille le canevas à son cadre ; rend le contexte en pixels CSS, et ses dimensions. Null s'il est caché. */
export function toile(c: HTMLCanvasElement): { x: CanvasRenderingContext2D; w: number; h: number } | null {
  const w = c.clientWidth, h = c.clientHeight, r = Math.min(3, devicePixelRatio || 1);
  if (!w || !h) return null;
  if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
  const x = c.getContext('2d')!;
  x.setTransform(r, 0, 0, r, 0, 0);
  x.clearRect(0, 0, w, h);
  return { x, w, h };
}

/** La couleur d'un dégagement, comme sur le ruban de la carte. */
export const parDegagement = (d: number, marge: number) => (d < marge ? T.rouge : d < marge * 1.8 ? T.ambre : T.citron);
export const nombre = (v: number, n = 0) => v.toLocaleString('fr-FR', { minimumFractionDigits: n, maximumFractionDigits: n });
export const metres = (m: number) => (Math.abs(m) >= 1000 ? `${nombre(m / 1000, 2)} km` : `${nombre(m)} m`);
export const duree = (s: number) => `${Math.floor(s / 60)} min ${String(Math.floor(s % 60)).padStart(2, '0')}`;
