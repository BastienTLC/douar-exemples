// Les poignées posées sur la carte : départ, étapes, sommets d'une zone. De simples éléments HTML,
// replacés à chaque image de la carte ; on les tire, et la carte dit où ils tombent.

import type { DouarMap } from '@parcelx/douar';
import type { V3 } from '../types';

export interface Poignee { id: string; p: V3; texte?: string; classe?: string; titre: string; surDeplacer?: (p: V3, fini: boolean) => void; surClic?: () => void }

export class Marqueurs {
  private els = new Map<string, { el: HTMLElement; o: Poignee }>();
  constructor(private map: DouarMap, private hote: HTMLElement) { map.on('render', () => this.placer()); }

  montrer(liste: Poignee[]) {
    const garde = new Set(liste.map((o) => o.id));
    for (const [id, { el }] of this.els) if (!garde.has(id)) { el.remove(); this.els.delete(id); }
    for (const o of liste) {
      const vu = this.els.get(o.id);
      if (vu) { vu.o = o; vu.el.className = `marqueur ${o.classe ?? ''}`; vu.el.textContent = o.texte ?? ''; vu.el.title = o.titre; continue; }
      const el = document.createElement('div');
      el.className = `marqueur ${o.classe ?? ''}`; el.textContent = o.texte ?? ''; el.title = o.titre;
      this.hote.append(el);
      const e = { el, o };
      this.els.set(o.id, e);
      this.tirer(e);
    }
    this.placer();
  }

  private tirer(e: { el: HTMLElement; o: Poignee }) {
    let tient = false, bouge = false, attend = false;
    e.el.addEventListener('pointerdown', (ev) => { ev.preventDefault(); ev.stopPropagation(); tient = true; bouge = false; e.el.setPointerCapture(ev.pointerId); });
    e.el.addEventListener('pointermove', async (ev) => {
      if (!tient || !e.o.surDeplacer) return;
      bouge = true;
      if (attend) return;
      attend = true;
      const r = this.map.canvas.getBoundingClientRect(), hit = await this.map.pick(ev.clientX - r.left, ev.clientY - r.top);
      attend = false;
      if (hit && tient) { e.o.p = hit.pos; this.placer(); e.o.surDeplacer(hit.pos, false); }
    });
    const lacher = () => { if (!tient) return; tient = false; if (bouge) e.o.surDeplacer?.(e.o.p, true); else e.o.surClic?.(); };
    e.el.addEventListener('pointerup', lacher);
    e.el.addEventListener('pointercancel', lacher);
  }

  placer() {
    for (const { el, o } of this.els.values()) {
      const q = this.map.project(o.p);
      el.style.visibility = q ? '' : 'hidden';
      if (q) el.style.transform = `translate(${q[0].toFixed(1)}px, ${q[1].toFixed(1)}px)`;
    }
  }
}
