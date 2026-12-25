// Ouvrir la carte Douar, y greffer le moteur, et changer d'habillage. Partagé par la page et par les ateliers.
import { DouarMap, type CameraOptions } from '@parcelx/douar';
import { API, CLE } from './cle';
import { Moteur } from './rendu/moteur';
import type { Aspect, Branche, Habillage, Niveau } from './types';

/** Le lieu d'essai de TOUS les ateliers : le Vignemale et la vallée de Gaube, déjà en cache chez Douar. */
export const VIGNEMALE: CameraOptions = { center: [-0.1472, 42.7739], elevation: 3270, distance: 5200, pitch: -38, bearing: 200 };

export function niveauAppareil(): Niveau {
  const tactile = matchMedia('(pointer: coarse)').matches, n = navigator as Navigator & { deviceMemory?: number };
  return !tactile ? 2 : (n.deviceMemory ?? 8) <= 4 || (n.hardwareConcurrency ?? 8) <= 4 ? 0 : 1;
}

export class Scene {
  habillage!: Habillage; branche: Branche | null = null; private tour = 0;
  private constructor(readonly map: DouarMap, readonly moteur: Moteur, readonly aspect: Aspect, readonly niveau: Niveau) {}

  static async ouvrir(conteneur: string | HTMLElement, h: Habillage, vue: CameraOptions = VIGNEMALE): Promise<Scene> {
    const niveau = niveauAppareil(), aspect: Aspect = { soleil: [225, 40], nuit: 0, sobre: h.id === 'eco' };
    const map = await DouarMap.create({ container: conteneur, accessKey: CLE, apiUrl: API, keyboard: false, loader: false, style: h.style, settings: h.reglages(niveau), theme: h.theme === 'clair' ? 'light' : 'dark', ...vue });
    const s = new Scene(map, new Moteur(map, aspect, niveau), aspect, niveau);
    await s.poser(h, true); return s;
  }
  /** Change de carte ; la caméra ne bouge pas. */
  async habiller(h: Habillage) { if (h !== this.habillage) await this.poser(h, false); }
  private async poser(h: Habillage, neuf: boolean) {
    const tour = ++this.tour; this.branche?.retirer(); this.branche = null; this.habillage = h; this.aspect.sobre = h.id === 'eco';
    this.moteur.finesse = h.finesse; this.moteur.cadence = h.cadence || 30;
    if (!neuf) {
      this.map.setTheme(h.theme === 'clair' ? 'light' : 'dark');
      const e = await this.map.setStyle(h.style); if (e.length) console.error(`shaders du mode ${h.id}`, e);
      this.map.set(h.reglages(this.niveau));
    }
    const b = (await h.brancher?.(this.moteur)) ?? null;
    if (tour !== this.tour) { b?.retirer(); return; }
    this.branche = b; this.map.invalidate(); this.moteur.redessiner();
  }
}
