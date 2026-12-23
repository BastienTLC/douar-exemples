// La feuille du bas, sur téléphone : repliée, elle laisse la carte ; dépliée, elle montre les réglages ou le
// résultat. On la tire par sa poignée ou ses onglets ; un geste vif suffit, sans aller au bout.

export class Feuille {
  constructor(private plan: HTMLElement, private poignee: HTMLElement, onglets: HTMLElement) {
    let y0 = 0, t0 = 0, haut = 0, tient = -1, bouge = false, fini = -1e9;
    const debut = (e: PointerEvent) => { if (!this.active || tient >= 0) return; tient = e.pointerId; y0 = e.clientY; t0 = e.timeStamp; haut = plan.offsetHeight; bouge = false; };
    const suite = (e: PointerEvent) => {
      if (e.pointerId !== tient) return;
      const d = y0 - e.clientY;
      if (!bouge && Math.abs(d) < 6) return;
      if (!bouge) { bouge = true; poignee.setPointerCapture(tient); plan.classList.add('tiree'); document.body.dataset.feuille = 'depliee'; }
      const max = this.max; let h = haut + d;
      if (h > max) h = max + (h - max) * 0.25;   // au-delà du bout, la feuille résiste
      plan.style.height = `${Math.max(56, h)}px`;
    };
    const fin = (e: PointerEvent) => {
      if (e.pointerId !== tient) return;
      tient = -1;
      if (!bouge) return;
      const d = y0 - e.clientY, v = d / Math.max(1, e.timeStamp - t0);
      plan.classList.remove('tiree'); plan.style.height = '';
      this.deplier(Math.abs(v) > 0.11 ? v > 0 : plan.offsetHeight > this.max / 2);
      fini = e.timeStamp;
    };
    for (const z of [poignee, onglets]) z.addEventListener('pointerdown', debut);
    addEventListener('pointermove', suite); addEventListener('pointerup', fin); addEventListener('pointercancel', fin);
    // Le clic qui suit un glissement ne doit pas la rebasculer.
    plan.addEventListener('click', (e) => { if (e.timeStamp - fini < 60) { e.stopPropagation(); e.preventDefault(); } }, true);
    poignee.addEventListener('click', () => this.deplier(!this.depliee));
    this.deplier(false);
  }
  private get max() { return Math.round(innerHeight * 0.56); }
  /** Vrai sur téléphone : ailleurs, la colonne est toujours ouverte. */
  get active() { return getComputedStyle(this.poignee).display !== 'none'; }
  get depliee() { return document.body.dataset.feuille === 'depliee'; }
  deplier(oui: boolean) { document.body.dataset.feuille = oui ? 'depliee' : 'repliee'; this.poignee.setAttribute('aria-expanded', String(oui)); this.plan.style.height = ''; }
}
