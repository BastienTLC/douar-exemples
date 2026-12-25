// L'atlas : noms et pictogrammes, tracés une seule fois par le navigateur à la définition exacte de l'écran, puis collés
// par le GPU. Rouge : le dessin ; vert : le dessin et son contour. Les couleurs viennent du shader : changer de mode ne
// retrace rien.
import { tracerPicto, type Signe } from './pictos';

export const ATLAS_L = 2048, ATLAS_H = 1536;
/** Place d'un dessin : coin dans l'atlas (px), taille (px CSS). */
export interface Case { u: number; v: number; l: number; h: number }
const NOM = 12.5, SOUS = 11, LIGNE = 14.5, BORD = 3;

export class Atlas {
  readonly texture: GPUTexture;
  /** Change quand tout ce qui a été tracé est à retracer. */
  version = 0;
  echelle = 0; police = 'system-ui, sans-serif';
  private toile = new OffscreenCanvas(ATLAS_L / 2, 200); private x = this.toile.getContext('2d')!;
  private cases = new Map<string, Case>(); private largeurs = new Map<string, { l: number; lignes: string[] }>();
  private u = 0; private v = 0; private etage = 0;

  constructor(private device: GPUDevice, page: HTMLElement) {
    this.texture = device.createTexture({ label: 'atlas', size: [ATLAS_L, ATLAS_H], format: 'rg8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    const lire = () => { const f = getComputedStyle(page).fontFamily; if (f && f !== this.police) { this.police = f; this.largeurs.clear(); this.vider(); } };
    lire(); void document.fonts?.ready.then(() => { this.largeurs.clear(); this.vider(); lire(); });
  }
  regler(echelle: number) { if (Math.abs(echelle - this.echelle) > 0.01) { this.echelle = echelle; this.largeurs.clear(); this.vider(); } }
  vider() { this.cases.clear(); this.u = this.v = this.etage = 0; this.version++; }

  private fonte(corps: number, gras: number) { this.x.font = `${gras} ${corps * this.echelle}px ${this.police}`; }
  /** Un nom sur une ligne, ou deux quand il est long ; `sous` : une ligne de plus, en petit. Taille sans tracer. */
  mesurer(texte: string, sous: string, corps = NOM): { l: number; h: number } {
    const k = `${corps}|${texte}`; let m = this.largeurs.get(k);
    if (!m) {
      this.fonte(corps, 600); const e = this.echelle, large = (t: string) => this.x.measureText(t).width / e; let lignes = [texte], l = large(texte);
      if (l > 118 && texte.includes(' ')) {
        const mots = texte.split(' '); let mieux = l; for (let i = 1; i < mots.length; i++) { const a = mots.slice(0, i).join(' '), b = mots.slice(i).join(' '), q = Math.max(large(a), large(b)); if (q < mieux - 1) { mieux = q; lignes = [a, b]; } } l = mieux;
      }
      if (l > 190) { l = 190; }
      this.largeurs.set(k, (m = { l: Math.ceil(l) + 2 * BORD, lignes }));
    }
    let l = m.l; if (sous) { this.fonte(SOUS, 500); l = Math.max(l, Math.ceil(this.x.measureText(sous).width / this.echelle) + 2 * BORD); }
    return { l, h: Math.round((corps / NOM) * LIGNE * m.lignes.length + (sous ? SOUS + 2.5 : 0) + 4) };
  }
  /** `gauche` : -1 texte calé à droite (posé à gauche du repère), 0 centré, 1 calé à gauche. null : atlas plein. */
  nom(texte: string, sous: string, cale: -1 | 0 | 1, corps = NOM): Case | null {
    const k = `${corps}|${cale}|${texte}|${sous}`, vu = this.cases.get(k); if (vu) return vu;
    const { l, h } = this.mesurer(texte, sous, corps), { lignes } = this.largeurs.get(`${corps}|${texte}`)!, c = this.x, e = this.echelle;
    return this.reserver(k, l, h, () => {
      c.textBaseline = 'alphabetic'; c.textAlign = cale < 0 ? 'right' : cale ? 'left' : 'center'; c.lineJoin = 'round';
      const X = (cale < 0 ? l - BORD : cale ? BORD : l / 2) * e, H = (corps / NOM) * LIGNE;
      for (const [style, trait] of [['#0f0', 3.6], ['#f00', 0]] as const) {
        c.fillStyle = c.strokeStyle = style; c.lineWidth = trait * e;
        const ecrire = (t: string, y: number) => { if (trait) c.strokeText(t, X, y * e, (l - 2 * BORD + 1) * e); c.fillText(t, X, y * e, (l - 2 * BORD + 1) * e); };
        this.fonte(corps, 600); lignes.forEach((t, i) => ecrire(t, 2 + H * i + H * 0.76)); if (sous) { this.fonte(SOUS, 500); ecrire(sous, 2 + H * lignes.length + SOUS * 0.86); }
      }
    });
  }
  picto(s: Signe, taille: number): Case | null {
    return this.cases.get(`${s}*${taille}`) ?? this.reserver(`${s}*${taille}`, taille + 6, taille + 6, () => { const e = this.echelle; tracerPicto(this.x, s, 3 * e, 3 * e, taille * e, '#0f0', 1.7 * e); tracerPicto(this.x, s, 3 * e, 3 * e, taille * e, '#f00'); });
  }
  private reserver(cle: string, l: number, h: number, tracer: () => void): Case | null {
    const e = this.echelle, L = Math.min(ATLAS_L / 2, Math.ceil(l * e) + 2), H = Math.min(200, Math.ceil(h * e) + 2);
    if (this.u + L > ATLAS_L) { this.u = 0; this.v += this.etage; this.etage = 0; } if (this.v + H > ATLAS_H) return null;
    const c = this.x; c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-over'; c.fillStyle = '#000'; c.fillRect(0, 0, L, H); c.globalCompositeOperation = 'lighter'; tracer();
    this.device.queue.copyExternalImageToTexture({ source: this.toile }, { texture: this.texture, origin: [this.u, this.v] }, [L, H]);
    const k = { u: this.u, v: this.v, l, h }; this.u += L; this.etage = Math.max(this.etage, H); this.cases.set(cle, k); return k;
  }
  detruire() { this.texture.destroy(); }
}
