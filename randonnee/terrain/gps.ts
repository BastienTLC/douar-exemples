// L'appareil : géolocalisation, boussole, veille, économie. Aucune position ne quitte le téléphone.
//
// Deux façons d'écouter : en continu (une mesure par seconde), ou « sobre » : une mesure toutes les 12 à 40 s, la puce
// GPS dormant entre deux. Au réveil d'un téléphone, le navigateur a coupé la géolocalisation sans le dire : on rebranche.
// Caps : du quadrillage Lambert 93, celui de la carte. La boussole donne le nord magnétique et se trompe elle-même de
// 5 à 15° (métal, aimant de la coque) : elle n'est lue qu'à l'arrêt.

import type { EtatGps, Position } from '../types';
import { Marcheur, type MesureGps } from './filtre';
import { cumuler, ecartCap, hasard, pointA } from './ligne';
import { toWgs84 } from '@parcelx/douar';

/** D'où viennent les mesures : le téléphone, ou une simulation. `demarrer` rend de quoi arrêter. */
export interface Source {
  readonly simulee: boolean;
  /** `periode` : ms entre deux mesures ; 0 : en continu. */
  demarrer(mesure: (m: MesureGps) => void, erreur: (e: 'refuse' | 'absent') => void, periode: () => number): () => void;
}
const fini = (v: number | null) => (v !== null && Number.isFinite(v) ? v : null);

export const telephone: Source = {
  simulee: false,
  demarrer(mesure, erreur, periode) {
    if (!('geolocation' in navigator) || !isSecureContext) { erreur('absent'); return () => {}; }
    const G = navigator.geolocation; let id = 0, attente = 0, stop = false, mode = -1;
    const lire = ({ coords: c, timestamp }: GeolocationPosition) => mesure({ lon: c.longitude, lat: c.latitude, precision: c.accuracy, altitude: fini(c.altitude), cap: fini(c.heading), vitesse: fini(c.speed), instant: timestamp });
    const rate = (e: GeolocationPositionError) => { if (e.code === e.PERMISSION_DENIED) { arreter(); erreur('refuse'); } };
    const arreter = () => { stop = true; clearTimeout(attente); if (id) G.clearWatch(id); id = 0; };
    const tour = () => {
      if (stop) return; const p = periode();
      if (p === 0) { if (mode !== 0) { mode = 0; id = G.watchPosition(lire, rate, { enableHighAccuracy: true, maximumAge: 1000, timeout: 30000 }); } attente = window.setTimeout(tour, 4000); return; }
      if (id) { G.clearWatch(id); id = 0; } mode = 1; const t = performance.now(), suite = () => { if (!stop) attente = window.setTimeout(tour, Math.max(1000, periode() - (performance.now() - t))); };
      G.getCurrentPosition((m) => { if (!stop) lire(m); suite(); }, (e) => { rate(e); suite(); }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 });
    };
    tour(); return arreter;
  },
};

/** Marcher sans bouger de sa chaise : une mesure par seconde simulée le long de la ligne, bruit qui dure compris. */
export function simuler(ligne: Float64Array, temps: ArrayLike<number> | null, acceleration: number, depart = 0): Source {
  const cum = cumuler(ligne), fin = cum[cum.length - 1] ?? 0, H = hasard(7); let s = depart, bx = 0, by = 0, t = Date.now();
  return {
    simulee: true,
    demarrer(mesure, erreur) {
      if (cum.length < 2) { erreur('absent'); return () => {}; }
      let k = 0;
      const pas = () => {
        while (k + 2 < cum.length && cum[k + 1] < s) k++;
        const l = cum[k + 1] - cum[k], dt = temps ? temps[k + 1] - temps[k] : l / 1.1, v = Math.min(2.2, Math.max(0.25, dt > 0 ? l / dt : 1.1));
        bx = bx * 0.95 + H.g() * 1.1; by = by * 0.95 + H.g() * 1.1; t += 1000;
        const [x, y, z] = pointA(ligne, cum, s), [lon, lat] = toWgs84(x + bx, y + by);
        mesure({ lon, lat, precision: 8, altitude: Number.isFinite(z) ? z : null, cap: null, vitesse: null, instant: t });
        s = Math.min(fin, s + v);
      };
      pas(); const id = setInterval(pas, 1000 / acceleration); return () => clearInterval(id);
    },
  };
}

/** La boussole : iOS la donne toute faite, ailleurs elle se calcule de l'orientation. À appeler DANS un geste (iOS). */
async function ecouterBoussole(dire: (cap: number) => void): Promise<() => void> {
  const D = window.DeviceOrientationEvent as (typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> }) | undefined; if (!D) return () => {};
  if (D.requestPermission && (await D.requestPermission().catch(() => 'denied')) !== 'granted') return () => {};
  const lire = (e: DeviceOrientationEvent & { webkitCompassHeading?: number }) => {
    let cap: number; const ecran = screen.orientation?.angle ?? 0;
    if (typeof e.webkitCompassHeading === 'number') { if (e.webkitCompassHeading < 0) return; cap = e.webkitCompassHeading + ecran; }
    else if (e.absolute && e.alpha !== null && e.beta !== null && e.gamma !== null) {
      const r = Math.PI / 180, a = e.alpha * r, b = e.beta * r, g = e.gamma * r, sa = Math.sin(a), ca = Math.cos(a), sb = Math.sin(b), cb = Math.cos(b), sg = Math.sin(g), cg = Math.cos(g);
      // À plat, on vise avec le haut de l'écran ; tenu droit devant soi, avec le dos du téléphone.
      cap = Math.abs(cb * cg) > 0.5 ? Math.atan2(-sa * cb, ca * cb) / r + ecran : Math.atan2(-ca * sg - sa * sb * cg, -sa * sg + ca * sb * cg) / r;
    } else return;
    dire((cap + 720) % 360);
  };
  const nom = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
  addEventListener(nom, lire as EventListener); return () => removeEventListener(nom, lire as EventListener);
}

export class Gps {
  etat: EtatGps = 'eteint'; position: Position | null = null;
  /** Une sortie s'enregistre : on n'arrête rien quand la page se cache (le téléphone, lui, coupera s'il veut). */
  enregistre = false;
  /** Peu de batterie, ou demandé : mesures espacées. */
  sobre = false;
  /** Hors de la trace, ou près d'un choix : on regarde plus souvent, même sobre. */
  presse = false;
  private marcheur: Marcheur; private source: Source | null = null; private stop: (() => void) | null = null; private stopBoussole: (() => void) | null = null;
  private garde = 0; private recu = 0; private boussole: number | null = null; private dit = 0; private tour = 0;

  constructor(private dire: (p: Position | null, e: EtatGps, mesure: boolean) => void, private sol: (x: number, y: number) => number | null) { this.marcheur = this.neuf(); }
  /** iOS donne l'altitude au niveau de la mer ; ailleurs, le décalage s'apprend sur le relief. */
  private neuf() { return new Marcheur(this.sol, typeof navigator !== 'undefined' && /iP(hone|ad|od)/.test(navigator.userAgent) ? 0 : null); }
  get allume() { return this.source !== null; }

  /** À appeler depuis un geste : iOS n'accorde la boussole que là. */
  demarrer(source: Source = telephone) {
    this.arreter(); this.source = source; this.marcheur = this.neuf(); const n = ++this.tour; this.changer('cherche', null);
    if (!source.simulee) void ecouterBoussole(this.tourner).then((s) => { if (this.tour === n) this.stopBoussole = s; else s(); });
    this.brancher(); document.addEventListener('visibilitychange', this.visibilite);
    this.garde = window.setInterval(() => { if (this.etat === 'actif' && this.stop && performance.now() - this.recu > Math.max(15000, 2.5 * this.periode())) this.changer('cherche', this.position); }, 5000);
  }
  arreter() {
    if (!this.source) return; this.tour++; this.debrancher(); this.stopBoussole?.(); this.stopBoussole = null; this.boussole = null; clearInterval(this.garde); this.source = null;
    document.removeEventListener('visibilitychange', this.visibilite); this.changer('eteint', null);
  }
  private periode = () => (!this.sobre ? 0 : this.presse ? 8000 : this.marcheur.arret ? 40000 : 12000);
  private brancher() {
    if (this.stop || !this.source) return; let mort = false;
    const s = this.source.demarrer(this.mesurer, (e) => { mort = true; this.debrancher(); this.changer(e, null); }, this.periode);
    if (mort) s(); else this.stop = s;
  }
  private debrancher() { this.stop?.(); this.stop = null; }
  private changer(e: EtatGps, p: Position | null, mesure = false) { this.etat = e; this.position = p; this.dire(p, e, mesure); }

  private mesurer = (m: MesureGps) => {
    const p = this.marcheur.ajouter(m, this.source?.simulee); if (!p) return; this.recu = performance.now();
    if (p.vitesse < 0.45 && this.boussole !== null) p.cap = this.boussole;
    this.changer('actif', p, true);
  };
  private tourner = (cap: number) => {
    this.boussole = this.boussole === null ? cap : (this.boussole + ecartCap(this.boussole, cap) * 0.25 + 360) % 360;
    const p = this.position, t = performance.now(); if (!p || p.vitesse >= 0.45 || document.hidden || t - this.dit < 120 || (p.cap !== null && Math.abs(ecartCap(p.cap, this.boussole)) < 2)) return;
    this.dit = t; this.changer(this.etat, { ...p, cap: this.boussole });
  };
  private visibilite = () => {
    if (document.hidden) { if (!this.enregistre && !this.source?.simulee) this.debrancher(); return; }
    // Au réveil, l'écoute d'avant peut être morte sans erreur : on en ouvre une neuve.
    if (!this.source?.simulee) this.debrancher(); this.brancher();
    if (this.etat === 'actif' && performance.now() - this.recu > 15000) this.changer('cherche', this.position);
  };
}
