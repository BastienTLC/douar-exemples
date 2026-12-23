// Ce qui se lit en skiant : la consigne en haut, la vitesse et l'altitude en bas, et les messages. Ces blocs reçoivent
// des appels à chaque mesure ou à chaque image : le DOM est fabriqué une fois, puis seuls les textes qui changent s'écrivent.
import type { Guidage, Position, Station } from '../types';
import { COULEURS } from '../types';
import { insigneTroncon } from './balise';
import { distance, entier, h, picto, texte } from './dom';

export class Consigne {
  private place = h('span.consigne__insigne'); private nom = h('b.consigne__nom'); private reste = h('span.consigne__reste');
  private ensuiteInsigne = h('span'); private ensuiteNom = h('b'); private ensuite = h('p.consigne__ensuite', null, 'ensuite', this.ensuiteInsigne, this.ensuiteNom);
  private voix = h('p.sr', { 'aria-live': 'assertive' });
  readonly racine = h('section.consigne', { 'aria-label': 'Guidage', hidden: true }, h('div.consigne__ici', null, this.place, h('div', null, this.nom, this.reste)), this.ensuite, this.voix);
  private cle = '';
  montrer(g: Guidage | null, s: Station | null) {
    this.racine.hidden = !g; if (!g || !s) { this.cle = ''; return; }
    const de = (t: Guidage['troncon']) => insigneTroncon(t.i < 0 ? undefined : t.sorte === 'remontee' ? s.remontees[t.i] : s.pistes[t.i]);
    const etat = g.arrive ? 'arrive' : g.horsTrajet ? 'hors' : 'suivi', cle = `${etat}|${g.troncon.sorte}${g.troncon.i}${g.troncon.nom}|${g.suivant?.nom ?? ''}`;
    if (cle !== this.cle) {
      const avant = this.cle; this.cle = cle; this.racine.dataset.etat = etat; this.place.replaceChildren(g.arrive || g.horsTrajet ? h('span.plaque', null, picto(g.arrive ? 'ici' : 'alerte')) : de(g.troncon));
      texte(this.nom, g.arrive ? 'Vous y êtes' : g.horsTrajet ? 'Hors de l’itinéraire' : g.troncon.nom);
      this.ensuite.hidden = g.arrive || (!g.suivant && !g.horsTrajet); this.ensuite.firstChild!.nodeValue = g.horsTrajet ? 'rejoignez' : 'ensuite';
      const s2 = g.horsTrajet ? g.troncon : g.suivant; if (s2) { this.ensuiteInsigne.replaceChildren(de(s2)); texte(this.ensuiteNom, s2.nom); }
      const c = g.troncon.sorte === 'piste' ? `, ${COULEURS[g.troncon.couleur as 0] ?? ''}` : '';
      texte(this.voix, g.arrive ? 'Vous êtes arrivé.' : g.horsTrajet ? 'Vous avez quitté l’itinéraire.' : `${g.troncon.nom}${c}, encore ${distance(g.reste)}.${g.suivant ? ` Ensuite, ${g.suivant.nom}.` : ''}`);
      // Le téléphone est souvent dans la poche : une vibration dit qu'il y a quelque chose à lire.
      if (avant) navigator.vibrate?.(g.horsTrajet ? [90, 60, 90] : 60);
    }
    texte(this.reste, g.arrive ? '' : g.horsTrajet ? 'Revenez vers le tracé' : `encore ${distance(g.reste)}`);
  }
}

export class Compteur {
  private vitesse = h('b', null, '0'); private altitude = h('b', null, '–');
  readonly racine: HTMLButtonElement;
  constructor(ouvrir: () => void) { this.racine = h('button.compteur', { 'aria-label': 'Ma sortie', hidden: true, onclick: ouvrir }, h('span', null, this.vitesse, h('small', null, 'km/h')), h('span', null, this.altitude, h('small', null, 'm'))); }
  montrer(p: Position | null) { this.racine.hidden = !p; if (p) this.ecrire(p.vitesse, p.z); }
  ecrire(ms: number, z: number | null) { const v = ms * 3.6; texte(this.vitesse, v < 1.5 ? '0' : entier(v)); texte(this.altitude, z === null ? '–' : entier(z)); }
}

export class Messages {
  readonly racine = h('div.messages', { role: 'status', 'aria-live': 'polite' }); private minuteur = 0;
  dire(t: string, sorte: 'info' | 'erreur' = 'info') {
    clearTimeout(this.minuteur); const b = h('button.message', { 'data-sorte': sorte, onclick: () => b.remove() }, sorte === 'erreur' && picto('alerte'), h('span', null, t), h('span.sr', null, 'Toucher pour fermer'));
    this.racine.replaceChildren(b); this.minuteur = window.setTimeout(() => b.remove(), sorte === 'erreur' ? 9000 : 5000);
  }
}

/** Le chargement nomme la station demandée : on sait tout de suite si l'on a touché la bonne. */
export class Attente {
  private nom = h('b'); private quoi = h('small'); private barre = h('i'); private lue = '';
  readonly racine = h('div.attente', { role: 'status', hidden: true }, this.nom, this.quoi, h('span.attente__barre', { 'aria-hidden': 'true' }, this.barre));
  montrer(station: string, quoi: string | null, part?: number) {
    this.racine.hidden = quoi === null; if (quoi === null) return; const titre = station || quoi;
    if (this.lue !== titre) { this.lue = titre; texte(this.nom, titre); } texte(this.quoi, station && quoi !== station ? quoi : 'Chargement…');
    this.racine.classList.toggle('attente--vague', part === undefined); this.barre.style.transform = part === undefined ? '' : `scaleX(${Math.max(0.02, Math.min(1, part))})`;
  }
}
