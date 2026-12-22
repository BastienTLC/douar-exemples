// Les instruments du vol : horizon artificiel avec vitesse, hauteur et cap, et le radar du LiDAR embarqué
// (la distance mesurée tout autour, 72 secteurs). Dessinés à chaque image, donc sobres.

import type { EtatVol } from '../types';
import { nombre, T, toile } from './toile';

const rad = (d: number) => (d * Math.PI) / 180;

export function horizon(c: HTMLCanvasElement, e: EtatVol, hauteurSol: number) {
  const o = toile(c);
  if (!o) return;
  const { x, w, h } = o, cx = w / 2, cy = h / 2 - 6, px = 3.2, vs = Math.hypot(e.v[0], e.v[1]);
  x.save(); x.beginPath(); x.rect(0, 0, w, h); x.clip();
  x.translate(cx, cy); x.rotate(rad(-e.roulis)); x.translate(0, e.tangage * px);
  x.fillStyle = '#12303f'; x.fillRect(-w, -h * 3, w * 2, h * 3);
  x.fillStyle = '#1d2415'; x.fillRect(-w, 0, w * 2, h * 3);
  x.strokeStyle = T.encre; x.lineWidth = 1; x.beginPath(); x.moveTo(-w, 0); x.lineTo(w, 0); x.stroke();
  x.font = `9px ${T.mono}`; x.fillStyle = T.encre; x.textBaseline = 'middle'; x.textAlign = 'right'; x.globalAlpha = 0.7;
  for (let a = -40; a <= 40; a += 10) { if (!a) continue; const l = a % 20 ? 12 : 22; x.beginPath(); x.moveTo(-l, -a * px); x.lineTo(l, -a * px); x.stroke(); if (a % 20 === 0) x.fillText(String(Math.abs(a)), -l - 4, -a * px); }
  x.restore();
  // L'appareil, fixe.
  x.strokeStyle = T.citron; x.lineWidth = 2; x.beginPath(); x.moveTo(cx - 34, cy); x.lineTo(cx - 12, cy); x.lineTo(cx, cy + 7); x.lineTo(cx + 12, cy); x.lineTo(cx + 34, cy); x.stroke();
  // Rubans : vitesse à gauche, hauteur au-dessus du sol à droite.
  const ruban = (gauche: boolean, v: number, pas: number, k: number, unite: string) => {
    const a = gauche ? 0 : w - 52;
    x.fillStyle = 'rgba(4,9,12,.62)'; x.fillRect(a, 0, 52, h);
    x.save(); x.beginPath(); x.rect(a, 18, 52, h - 40); x.clip();
    x.font = `10px ${T.mono}`; x.textBaseline = 'middle'; x.textAlign = gauche ? 'right' : 'left'; x.strokeStyle = T.sombre; x.fillStyle = T.doux; x.lineWidth = 1;
    for (let q = Math.floor((v - cy / k) / pas) * pas; q < v + cy / k + pas; q += pas) { const y = cy - (q - v) * k; if (q < 0) continue; x.beginPath(); x.moveTo(gauche ? 52 : a, y); x.lineTo(gauche ? 46 : a + 6, y); x.stroke(); x.fillText(nombre(q), gauche ? 42 : a + 10, y); }
    x.restore();
    x.fillStyle = T.fond; x.fillRect(a, cy - 11, 52, 22); x.strokeStyle = T.encre; x.strokeRect(a + 0.5, cy - 10.5, 51, 21);
    x.fillStyle = T.encre; x.font = `500 14px ${T.mono}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(nombre(v), a + 26, cy + 0.5);
    x.fillStyle = T.doux; x.font = `9px ${T.mono}`; x.fillText(unite, a + 26, 9);
  };
  ruban(true, vs * 3.6, 10, 2.2, 'km/h'); ruban(false, Math.max(0, hauteurSol), 10, 2.2, 'm / sol');
  // Le cap, en bas.
  x.fillStyle = 'rgba(4,9,12,.8)'; x.fillRect(0, h - 22, w, 22);
  x.save(); x.beginPath(); x.rect(0, h - 22, w, 22); x.clip(); x.font = `10px ${T.mono}`; x.textAlign = 'center'; x.fillStyle = T.doux; x.strokeStyle = T.sombre;
  for (let a = Math.floor(e.cap / 15) * 15 - 90; a <= e.cap + 90; a += 15) { const p = cx + (a - e.cap) * 2.4, d = ((a % 360) + 360) % 360, nom = ({ 0: 'N', 90: 'E', 180: 'S', 270: 'O' } as Record<number, string>)[d]; x.fillStyle = nom ? T.encre : T.doux; if (d % 45 === 0 || nom) x.fillText(nom ?? String(d), p, h - 9); else { x.beginPath(); x.moveTo(p, h - 12); x.lineTo(p, h - 7); x.stroke(); } }
  x.restore();
  x.fillStyle = T.citron; x.beginPath(); x.moveTo(cx, h - 18); x.lineTo(cx - 4, h - 23); x.lineTo(cx + 4, h - 23); x.fill();
}

/** Le radar : ce que le LiDAR voit autour, cap en haut. `portee` en mètres au bord. */
export function radar(c: HTMLCanvasElement, secteurs: Float32Array | null, cap: number, marge: number, vent: { vitesse: number; cap: number }, connus: Float32Array | null = null, portee = 60) {
  const o = toile(c);
  if (!o) return;
  const { x, w, h } = o, cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2 - 10;
  // Racine carrée : les premiers mètres, ceux qui comptent, prennent la moitié du cadran.
  const r = (d: number) => Math.sqrt(Math.min(1, d / portee)) * R;
  x.strokeStyle = T.filet; x.lineWidth = 1; x.font = `9px ${T.mono}`; x.fillStyle = T.sombre; x.textAlign = 'left'; x.textBaseline = 'middle';
  for (const d of [5, 15, 30, 60]) { x.beginPath(); x.arc(cx, cy, r(d), 0, 7); x.stroke(); x.fillText(String(d), cx + 3, cy - r(d) + 6); }
  // En gris, ce que la carte connaît déjà à cette hauteur ; en couleur, ce que le LiDAR mesure en ce moment.
  if (connus) {
    x.fillStyle = T.doux; x.globalAlpha = 0.28;
    for (let i = 0; i < 72; i++) { const d = connus[i]; if (d >= portee) continue; const a = rad(i * 5 - cap - 90), b = a + rad(5); x.beginPath(); x.arc(cx, cy, r(d), a, b); x.arc(cx, cy, R, b, a, true); x.closePath(); x.fill(); }
    x.globalAlpha = 1;
  }
  if (secteurs) for (let i = 0; i < 72; i++) {
    const d = secteurs[i];
    if (!Number.isFinite(d) || d > portee) continue;
    const a = rad(i * 5 - cap - 90), b = a + rad(5) - 0.02;
    x.beginPath(); x.arc(cx, cy, r(d), a, b); x.arc(cx, cy, Math.min(R, r(d) + 5), b, a, true); x.closePath();
    x.fillStyle = d < marge ? T.rouge : d < marge * 2.5 ? T.ambre : T.bleu; x.globalAlpha = d < marge * 2.5 ? 1 : 0.75; x.fill(); x.globalAlpha = 1;
  }
  x.strokeStyle = T.rouge; x.globalAlpha = 0.5; x.setLineDash([2, 3]); x.beginPath(); x.arc(cx, cy, r(marge), 0, 7); x.stroke(); x.setLineDash([]); x.globalAlpha = 1;
  // Nord et vent.
  const an = rad(-cap - 90); x.fillStyle = T.encre; x.textAlign = 'center'; x.font = `500 10px ${T.mono}`; x.fillText('N', cx + Math.cos(an) * (R + 4), cy + Math.sin(an) * (R + 4));
  if (vent.vitesse > 0.2) { const v = rad(vent.cap - cap - 90), a = R - 2, b = R - 14; x.strokeStyle = T.doux; x.lineWidth = 1.5; x.beginPath(); x.moveTo(cx + Math.cos(v) * a, cy + Math.sin(v) * a); x.lineTo(cx + Math.cos(v) * b, cy + Math.sin(v) * b); x.stroke(); x.beginPath(); x.arc(cx + Math.cos(v) * b, cy + Math.sin(v) * b, 2.5, 0, 7); x.fillStyle = T.doux; x.fill(); }
  x.fillStyle = T.citron; x.beginPath(); x.moveTo(cx, cy - 7); x.lineTo(cx + 5, cy + 5); x.lineTo(cx, cy + 2); x.lineTo(cx - 5, cy + 5); x.closePath(); x.fill();
}
