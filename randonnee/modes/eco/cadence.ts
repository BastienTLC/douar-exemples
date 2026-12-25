// Deux économies que les shaders ne font pas, posées autour de la carte sans toucher à ses champs privés :
//
//   - la CADENCE : pendant un geste ou un vol, Douar dessine à chaque rafraîchissement de l'écran (60 ou 120 fois par
//     seconde). On retient `controls.update` et `controls.onChange`, publics tous les deux, jusqu'au tour suivant ; le
//     temps retenu est rendu d'un coup, donc le mouvement garde sa vitesse et arrive au même endroit.
//   - le POINT CENTRAL : même immobile, Douar relit au GPU le point visé toutes les 150 ms. Tant qu'aucune image n'a
//     été dessinée la réponse ne peut pas changer : on rend la précédente, et le GPU dort vraiment.
//
// Ce qui échappe à la cadence : une tuile qui arrive, et `jumpTo` (à appeler avec mesure).

import type { DouarMap, Hit } from '@parcelx/douar';

export interface Retenue { /** Images par seconde au plus ; 0 : autant que l'écran. */ cadence: number; retirer(): void }

export function retenir(map: DouarMap, cadence: number): Retenue {
  const c = map.controls, change = c.onChange, r: Retenue = { cadence, retirer };
  let vers = -1e9, retenu = 0, geste = false;
  const update = (dt: number): boolean => {
    const t = performance.now(); retenu += dt;
    // 3 ms de marge : un écran à 60 Hz tombe juste une image sur deux.
    if (r.cadence && t - vers < 1000 / r.cadence - 3) return false;
    if (geste) { geste = false; change?.(); }
    const bouge = Object.getPrototypeOf(c).update.call(c, Math.min(retenu, 0.1)) as boolean;
    retenu = 0; if (bouge) vers = t;
    return bouge;
  };
  const surGeste = () => { if (r.cadence) geste = true; else change?.(); };
  c.update = update; c.onChange = surGeste;
  // En vol rapide, Douar suspend l'eau et redemande une image à CHAQUE tour tant que la caméra ne bouge pas : nos tours
  // retenus en sont. Sans cette suspension la cadence tient ; l'eau pèse trop peu ici pour que cela compte.
  const suspend = map.meshes.pauseWhenFast; map.meshes.pauseWhenFast = false;

  let images = 0, lu: { x: number; y: number; n: number; hit: Hit | null } | null = null;
  const image = () => { images++; };
  const pick = (x: number, y: number): Promise<Hit | null> => {
    if (lu && lu.n === images && lu.x === x && lu.y === y) return Promise.resolve(lu.hit && { ...lu.hit, at: performance.now() });
    const n = images;
    return (Object.getPrototypeOf(map).pick.call(map, x, y) as Promise<Hit | null>).then((hit) => { if (n === images) lu = { x, y, n, hit }; return hit; });
  };
  map.on('render', image); map.pick = pick;

  function retirer() {
    map.off('render', image); map.meshes.pauseWhenFast = suspend;
    // Un autre module a pu envelopper à son tour : on ne retire que les nôtres.
    if (c.update === update) delete (c as Partial<typeof c>).update;
    if (c.onChange === surGeste) c.onChange = change;
    if (map.pick === pick) delete (map as Partial<DouarMap>).pick;
    if (geste) change?.();
  }
  return r;
}
