// Ce que partagent les objets posés sur la montagne : couleurs, mélange, filtres et quelques lignes de WGSL.
import { VUE_WGSL } from '../rendu/moteur';
import type { Aspect, Couleur, Piste } from '../types';

/** Verte, bleue, rouge, noire, itinéraire, inconnue. */
export const TEINTES = ['#17a34a', '#1f6feb', '#e02f3c', '#1b2230', '#e98a00', '#64748b'] as const;
/** Les remontées choisies ou empruntées : une teinte qu'aucune piste ne porte. */
export const VIOLET = '#7c3aed';
export const teinte = (c: Couleur) => TEINTES[c === -1 ? 5 : c];
export const rgb = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
export const wgsl = (h: string) => `vec3f(${rgb(h).map((v) => v.toFixed(4)).join(', ')})`;

/** La piste passe-t-elle les filtres de couleur et d'usage ? */
export const affichee = (p: Piste, a: Aspect) => ((a.couleurs >> (p.couleur < 0 ? 5 : p.couleur)) & (a.usages >> p.usage) & 1) === 1;

const composante: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
export const MELANGE: GPUBlendState = { color: composante, alpha: composante };

export const COMMUN_WGSL = /* wgsl */ `${VUE_WGSL}
const NEANT = vec4f(0.0, 0.0, -1.0, 1.0);
fn clipDe(p: vec3f) -> vec4f { return V.vp * vec4f(p + V.ancre.xyz, 1.0); }
fn pixelDe(c: vec4f) -> vec2f { return vec2f(c.x / c.w * 0.5 + 0.5, 0.5 - c.y / c.w * 0.5) * V.ecran.xy; }
/** Comme \`visibilite\`, plus tolérante au loin : le relief y est simplifié et les traits sont près du sol. */
fn vu(px: vec2f, w: f32) -> f32 { return clamp((profondeur(px) - w) / (0.007 * w + 0.3) + 1.6, 0.0, 1.0); }
/** Visible en moyenne autour d'un point : un objet entier apparaît ou s'efface d'un bloc, sans se faire couper. */
fn vuAutour(px: vec2f, w: f32, r: f32) -> f32 { return 0.25 * (vu(px + vec2f(r, 0.0), w) + vu(px - vec2f(r, 0.0), w) + vu(px + vec2f(0.0, r), w) + vu(px - vec2f(0.0, r), w)); }
fn nuit() -> f32 { return V.soleil.w; }
/** Couleur éclairée : soleil, ciel, et le rebond de la neige par-dessous. */
fn eclairer(c: vec3f, n: vec3f) -> vec3f {
  let jour = vec3f(0.70, 0.73, 0.80) + vec3f(0.10) * n.z + vec3f(0.40, 0.36, 0.28) * max(dot(n, V.soleil.xyz), 0.0) + vec3f(0.12, 0.13, 0.15) * max(-n.z, 0.0);
  return c * mix(jour, vec3f(0.24, 0.30, 0.46) + 0.12 * n.z, nuit());
}
`;
