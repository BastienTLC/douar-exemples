// Ce qui flotte sur la carte et change tout seul : le panneau indicateur, la lecture du point visé, les messages, l'attente.
import type { Lecture } from '../types';
import type { Etat } from './contexte';
import { attribut, h, texte } from './dom';
import { degres, distance, duree, ilYA, metres, rose, versLe } from './nombres';
import { picto, repere } from './pictos';

/** Le panneau jaune des sentiers : le prochain but et le temps pour y aller. Rouge et tourné vers la trace quand on s'en écarte. */
export class Panneau {
  private signe = h('span.panneau__signe'); private nom = h('b.panneau__nom'); private sous = h('span.panneau__sous'); private temps = h('span.panneau__temps');
  readonly racine = h('div.panneau', { hidden: true, role: 'status' }, this.signe, h('span.panneau__textes', null, this.nom, this.sous), this.temps);
  private cle = ''; private fleche: SVGElement | null = null;
  montrer(e: Etat, fin: string) {
    const g = e.guidage, perdu = !!g && e.gps !== 'actif', p = g?.prochain ?? null; this.racine.hidden = !g; if (!g) return;
    const etat = perdu ? 'muet' : g.arrive ? 'but' : g.horsTrace ? 'hors' : 'but', cle = `${etat}|${g.arrive}|${p?.lieu.id ?? ''}`; this.racine.dataset.etat = etat;
    if (cle !== this.cle) {
      this.cle = cle; this.fleche = null;
      if (etat === 'hors') this.signe.replaceChildren((this.fleche = picto('fleche'))); else this.signe.replaceChildren(perdu ? picto('interdit') : g.arrive ? picto('valider') : p ? repere(p.lieu.genre) : picto('suite'));
    }
    if (this.fleche) { const t = `rotate(${Math.round((g.capRetour ?? 0) - e.cap)}deg)`; if (this.fleche.style.transform !== t) this.fleche.style.transform = t; this.fleche.style.opacity = g.capRetour === null ? '0' : ''; }
    const [n, s, t] = perdu ? ['Position perdue', e.position ? `Dernière ${ilYA(e.position.instant)}` : 'Le GPS cherche', '']
      : g.arrive ? ['Arrivé', fin, '']
      : g.horsTrace ? ['Hors de la trace', g.capRetour === null ? 'Rejoignez-la' : `Elle est ${versLe(g.capRetour)}`, distance(g.ecart)]
      : p ? [p.lieu.nom, distance(p.distance), duree(p.duree)] : [fin, distance(g.reste), duree(g.dureeReste)];
    texte(this.nom, n); texte(this.sous, s); texte(this.temps, t);
  }
}

/** En carte Pro : altitude, pente, versant et soleil du point au centre de l'écran, en continu. */
export class LectureContinue {
  private z = h('b'); private p = h('b'); private v = h('b'); private s = h('b');
  readonly racine = h('dl.lecture', { hidden: true, 'aria-label': 'Point au centre de l’écran' }, ...([['Alt.', this.z], ['Pente', this.p], ['Versant', this.v], ['Lumière', this.s]] as const).map(([n, b]) => h('div', null, h('dt', null, n), h('dd', null, b))));
  readonly mire = h('span.mire', { 'aria-hidden': 'true', hidden: true });
  montrer(l: Lecture | null) {
    const cache = !l; if (this.racine.hidden !== cache) this.racine.hidden = this.mire.hidden = cache; if (!l) return;
    texte(this.z, metres(l.altitude)); texte(this.p, degres(l.pente)); texte(this.v, l.pente !== null && l.pente < 3 ? 'plat' : rose(l.exposition)); texte(this.s, l.soleil === null ? '–' : l.soleil ? 'soleil' : 'ombre');
  }
}

export class Messages {
  readonly racine = h('div.messages', { role: 'status', 'aria-live': 'polite' }); private minuteur = 0;
  dire(t: string, sorte: 'info' | 'erreur' = 'info') {
    clearTimeout(this.minuteur); const m = h('p.message', { 'data-sorte': sorte }, sorte === 'erreur' && picto('alerte'), h('span', null, t), h('button', { 'aria-label': 'Fermer le message', onclick: () => m.remove() }, picto('fermer')));
    attribut(this.racine, 'aria-live', sorte === 'erreur' ? 'assertive' : 'polite'); this.racine.replaceChildren(m);
    // Le temps de lire, plus long pour une erreur.
    this.minuteur = window.setTimeout(() => m.remove(), Math.max(sorte === 'erreur' ? 8000 : 4000, t.length * 75));
  }
}

/** Une ligne et une barre qui avance ; ne paraît qu'après 250 ms, pour ne pas clignoter. */
export class Attente {
  private quoi = h('span'); private barre = h('i'); private part = h('b'); private minuteur = 0;
  readonly racine = h('div.attente', { hidden: true, role: 'progressbar', 'aria-label': 'Chargement', 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('p', null, this.quoi, this.part), this.barre);
  montrer(quoi: string | null, part?: number) {
    if (quoi === null) { clearTimeout(this.minuteur); this.minuteur = 0; this.racine.hidden = true; return; }
    const su = typeof part === 'number' && Number.isFinite(part), x = su ? Math.max(0, Math.min(1, part)) : 0; texte(this.quoi, quoi); texte(this.part, su ? `${Math.round(x * 100)} %` : '');
    this.racine.toggleAttribute('data-libre', !su); this.barre.style.transform = su ? `scaleX(${x.toFixed(3)})` : '';
    if (su) attribut(this.racine, 'aria-valuenow', String(Math.round(x * 100))); else this.racine.removeAttribute('aria-valuenow');
    if (this.racine.hidden && !this.minuteur) this.minuteur = window.setTimeout(() => { this.minuteur = 0; this.racine.hidden = false; }, 250);
  }
}
