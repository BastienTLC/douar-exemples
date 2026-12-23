// Où va l'eau : une seule barre, qui se remplit. Sa longueur totale est toute l'eau attendue (la pluie sur la zone
// et ce que la rivière apporte) : on voit donc à la fois combien il en est venu, et ce qu'elle devient.

import type { Forcage, Grille, Mesures } from '../types';
import { integrale, pourcent, volume } from './textes';
import { el } from './toile';

type Part = { nom: string; aide: string; couleur: string; v: (m: Mesures['volumes']) => number };
// Couleurs vérifiées pour les daltoniens, dans cet ordre, sur le fond de la page.
const PARTS: Part[] = [
  { nom: 'Bue par le sol', aide: 'entrée dans la terre', couleur: '#c98500', v: (m) => m.infiltre },
  { nom: 'Encore sur place', aide: 'dans les rues, les champs et le lit', couleur: '#3987e5', v: (m) => m.stocke },
  { nom: 'Dans les égouts', aide: 'avalée par les grilles des rues', couleur: '#a85a9e', v: (m) => m.reseau },
  { nom: 'Partie en aval', aide: 'sortie de la zone', couleur: '#2ba98f', v: (m) => m.sorti },
];

export class Bilan {
  private blocs: HTMLElement[]; private valeurs: HTMLElement[]; private lignes: HTMLElement[]; private attendu = 0;
  constructor(private barre: HTMLElement, cles: HTMLElement, private total: HTMLElement) {
    this.blocs = PARTS.map((p) => { const b = el('i'); b.style.background = p.couleur; return b; });
    barre.replaceChildren(...this.blocs);
    this.valeurs = PARTS.map(() => el('b'));
    this.lignes = PARTS.map((p, i) => { const c = el('i'); c.style.background = p.couleur; return el('li', '', c, el('span', '', p.nom), this.valeurs[i]); });
    cles.replaceChildren(...this.lignes);
    this.montrer(null);
  }

  attendre(f: Forcage, g: Grille) { this.attendu = (integrale(f.pluie, f.duree) / 1000) * (g.n * g.pas) ** 2 + f.debits.reduce((s, d) => s + integrale(d, f.duree) * 3600, 0); }

  montrer(m: Mesures['volumes'] | null) {
    const v = PARTS.map((p) => (m ? Math.max(0, p.v(m)) : 0)), somme = v.reduce((a, b) => a + b, 0), tout = Math.max(somme, this.attendu, 1);
    this.total.textContent = somme > 0 ? volume(somme) : '';
    v.forEach((q, i) => {
      this.blocs[i].style.width = `${(q / tout) * 100}%`; this.blocs[i].hidden = q / tout < 0.001;
      this.valeurs[i].textContent = somme > 0 ? pourcent(q / somme) : '';
      this.lignes[i].title = `${volume(q)}, ${PARTS[i].aide}`; this.blocs[i].title = `${PARTS[i].nom} : ${volume(q)}`;
    });
    this.barre.setAttribute('aria-label', somme > 0 ? PARTS.map((p, i) => `${p.nom} : ${pourcent(v[i] / somme)}`).join(', ') : 'Rien encore');
  }
}
