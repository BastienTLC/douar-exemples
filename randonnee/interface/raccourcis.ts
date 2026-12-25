// Le clavier et le glisser-déposer, sur ordinateur.
import type { Contexte } from './contexte';
import { h } from './dom';
import { MODES } from './noms';
import { changerMode } from './vues/calques';

export function brancherClavier(c: Contexte, chercher: () => void, position: () => void, echap: () => boolean) {
  addEventListener('keydown', (e) => {
    if (e.defaultPrevented) return; const t = e.target as HTMLElement, tr = c.etat.traceur, champ = t.matches?.('input:not([type=range]):not([type=checkbox]),select,textarea');
    if (e.key === 'Escape') { if (echap()) e.preventDefault(); return; }
    if (champ) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && tr) { e.preventDefault(); if (e.shiftKey) tr.refaire(); else tr.annuler(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const m = MODES[Number(e.key) - 1]; if (m) { void changerMode(c, m.id); return; }
    const faire: Record<string, () => void> = {
      '/': chercher, t: () => { if (!tr) c.actions.tracer(true); }, o: () => c.ouvrirFichier(), a: () => c.aller('abris'), c: () => c.aller('calques'), g: position, n: () => c.actions.boussole(), f: () => c.actions.cadrer(), '?': () => c.aller('reglages'),
      m: () => { if (tr) { tr.aimant = !tr.aimant; c.refaire('traceur'); } },
    };
    const f = faire[e.key.toLowerCase()]; if (f) { e.preventDefault(); f(); }
  });
}
/** Un fichier lâché n'importe où sur la page s'ouvre. */
export function brancherDepot(ouvrir: (f: File) => void): HTMLElement {
  const voile = h('div.depose', { hidden: true }, h('p', null, 'Lâchez le fichier pour l’ouvrir'), h('small', null, 'GPX, KML ou GeoJSON')); let n = 0;
  const fichier = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files'), montrer = () => { voile.hidden = n <= 0; };
  addEventListener('dragenter', (e) => { if (fichier(e)) { e.preventDefault(); n++; montrer(); } });
  addEventListener('dragover', (e) => { if (fichier(e)) e.preventDefault(); });
  addEventListener('dragleave', (e) => { if (fichier(e)) { n--; montrer(); } });
  addEventListener('drop', (e) => { if (!fichier(e)) return; e.preventDefault(); n = 0; montrer(); const f = e.dataTransfer!.files[0]; if (f) ouvrir(f); });
  return voile;
}
