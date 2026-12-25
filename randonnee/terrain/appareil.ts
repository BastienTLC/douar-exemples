// Le téléphone lui-même : batterie, écran allumé, réseau, alerte.

interface Pile extends EventTarget { level: number; charging: boolean }
let pile: Promise<Pile | null> | null = null;
const ouvrir = () => (pile ??= (navigator as Navigator & { getBattery?: () => Promise<Pile> }).getBattery?.().catch(() => null) ?? Promise.resolve(null));
/** null : le navigateur ne le dit pas (Safari, Firefox). */
export async function batterie(): Promise<{ niveau: number; charge: boolean } | null> { const b = await ouvrir(); return b && { niveau: b.level, charge: b.charging }; }
export async function surBatterie(dire: (b: { niveau: number; charge: boolean }) => void) {
  const b = await ouvrir(); if (!b) return; const f = () => dire({ niveau: b.level, charge: b.charging }); f(); b.addEventListener('levelchange', f); b.addEventListener('chargingchange', f);
}

/** L'écran allumé. Le verrou tombe seul quand la page se cache : on le reprend au retour. */
export class Eveil {
  private veut = false; private verrou: WakeLockSentinel | null = null;
  demander(oui: boolean) {
    if (oui === this.veut) return; this.veut = oui;
    if (oui) { document.addEventListener('visibilitychange', this.prendre); void this.prendre(); }
    else { document.removeEventListener('visibilitychange', this.prendre); void this.verrou?.release().catch(() => {}); this.verrou = null; }
  }
  private prendre = async () => {
    if (document.hidden || !this.veut || (this.verrou && !this.verrou.released)) return;
    try { const v = await navigator.wakeLock?.request('screen'); if (this.veut && v) this.verrou = v; else void v?.release(); } catch { /* refusé (batterie faible) : l'écran s'éteindra */ }
  };
}

/** Vrai avec du réseau, tout de suite puis à chaque changement. `navigator.onLine` dit seulement qu'une antenne répond. */
export function surReseau(dire: (enLigne: boolean) => void) { const f = () => dire(navigator.onLine); f(); addEventListener('online', f); addEventListener('offline', f); }

/** Deux notes et une vibration. iOS ne vibre pas depuis une page, et coupe le son si le bouton est sur silencieux. */
export class Sonnette {
  private ctx: AudioContext | null = null;
  /** À appeler dans un geste : sans lui, le navigateur garde le son muet. */
  armer() { try { this.ctx ??= new AudioContext(); if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {}); } catch { /* pas de son */ } }
  /** `perdu` : grave, deux fois ; sinon, une note claire : de retour sur la trace. */
  sonner(perdu: boolean) {
    try { navigator.vibrate?.(perdu ? [220, 120, 220] : 80); } catch { /* pas de vibreur */ }
    const c = this.ctx; if (!c || c.state !== 'running') return;
    (perdu ? [[660, 0], [440, 0.2]] : [[880, 0]]).forEach(([f, t]) => {
      const o = c.createOscillator(), g = c.createGain(), d = c.currentTime + t; o.frequency.value = f; o.type = 'triangle';
      g.gain.setValueAtTime(0, d); g.gain.linearRampToValueAtTime(0.35, d + 0.015); g.gain.exponentialRampToValueAtTime(0.001, d + 0.17);
      o.connect(g).connect(c.destination); o.start(d); o.stop(d + 0.18);
    });
  }
}
