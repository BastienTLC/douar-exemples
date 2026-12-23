// La lumière d'hiver, partagée par la neige et les sapins : un seul endroit dit la couleur du soleil, des ombres, du ciel
// et de la nuit. `L` est la direction de l'astre du moment (soleil, ou lune la nuit), `nuit` va de 0 à 1.
import type { Aspect, V3 } from '../types';

export const LUMIERE_WGSL = /* wgsl */ `
/** La part de soleil direct : un sol plat en reçoit toujours assez, une pente face à lui davantage, sans brûler. */
fn direct(n: vec3f, L: vec3f) -> f32 { return 1.0 - exp(-1.25 * max(dot(n, L), 0.0) / max(L.z, 0.22)); }
fn soleilCouleur(L: vec3f, nuit: f32) -> vec3f { return mix(mix(vec3f(1.0, 0.76, 0.54), vec3f(1.0, 0.982, 0.945), smoothstep(0.04, 0.34, L.z)), vec3f(0.33, 0.42, 0.64), nuit); }
fn ombreCouleur(L: vec3f, nuit: f32) -> vec3f { return mix(mix(vec3f(0.57, 0.62, 0.84), vec3f(0.615, 0.735, 0.915), smoothstep(0.04, 0.34, L.z)), vec3f(0.060, 0.090, 0.185), nuit); }
/** La neige : bleue du ciel à l'ombre, blanche et tiède au soleil. */
fn neige(jour: f32, ciel: f32, L: vec3f, nuit: f32) -> vec3f { return mix(ombreCouleur(L, nuit) * (0.52 + 0.48 * ciel), soleilCouleur(L, nuit), jour); }
`;

/** La lune : haute, au sud-est, pour que le relief se lise encore. */
const LUNE: V3 = [0.52, -0.46, 0.72];
/** Écrit la direction de l'astre du moment dans `o` (à partir de `i`). Le soleil couché laisse la place à la lune. */
export function astre(a: Aspect, o: Float32Array, i: number) {
  const az = (a.soleil[0] * Math.PI) / 180, el = (Math.max(a.soleil[1], 3) * Math.PI) / 180;
  if (a.nuit > 0.5) { o[i] = LUNE[0]; o[i + 1] = LUNE[1]; o[i + 2] = LUNE[2]; } else { o[i] = Math.sin(az) * Math.cos(el); o[i + 1] = Math.cos(az) * Math.cos(el); o[i + 2] = Math.sin(el); }
}
