// La recherche : un champ toujours au même endroit. Au téléphone les réponses prennent l'écran ; sur ordinateur elles
// tombent sous le champ. Pas de <form> : la page peut vivre dans un cadre qui les interdit.
import type { Trouvaille } from '../types';
import type { Contexte } from './contexte';
import { h, memoire } from './dom';
import { balise, picto, repereFamille } from './pictos';

type Garde = Pick<Trouvaille, 'titre' | 'detail' | 'famille'>;
export class Recherche {
  readonly champ = h('input', { type: 'search', placeholder: 'Sommet, refuge, GR, commune', 'aria-label': 'Chercher un sommet, un refuge, un GR, un massif ou une commune', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'trouvailles', 'aria-autocomplete': 'list', enterkeyhint: 'search', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' });
  private liste = h('ul', { id: 'trouvailles', role: 'listbox', 'aria-label': 'Résultats' }); private etat = h('p.recherche__etat', { role: 'status' });
  private boite = h('div.recherche__boite', { hidden: true }, this.etat, this.liste);
  private cote = h('button.recherche__cote', { 'aria-label': 'Chercher', onclick: () => (this.ouverte ? this.fermer() : this.champ.focus()) }, picto('loupe'));
  readonly racine = h('div.recherche', { role: 'search' }, h('div.recherche__barre', null, this.cote, this.champ, h('span.recherche__hors', { title: 'Sans réseau' }, picto('reseauCoupe'), h('span.sr', null, 'Sans réseau')), h('button.recherche__cote', { 'aria-label': 'Réglages, sources et limites', onclick: () => { this.fermer(); this.c.aller('reglages', 2); } }, picto('menu'))), this.boite);
  ouverte = false; private tour = 0; private attente = 0; private choix = -1; private vues: Trouvaille[] = [];

  constructor(private c: Contexte, private surOuverture: () => void) {
    this.champ.addEventListener('focus', () => this.ouvrir()); this.champ.addEventListener('input', () => this.taper());
    this.champ.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); if (this.champ.value) { this.champ.value = ''; this.taper(); } else this.fermer(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); this.designer(this.choix + (e.key === 'ArrowDown' ? 1 : -1)); }
      else if (e.key === 'Enter' && this.vues.length) { e.preventDefault(); this.prendre(this.vues[Math.max(0, this.choix)]); }
    });
    addEventListener('pointerdown', (e) => { if (this.ouverte && !this.racine.contains(e.target as Node)) this.fermer(); });
    // Le clavier du téléphone couvre le bas de la page : la liste s'arrête au-dessus.
    visualViewport?.addEventListener('resize', () => document.documentElement.style.setProperty('--clavier', `${Math.max(0, Math.round(innerHeight - visualViewport!.height))}px`));
  }
  ouvrir() { if (this.ouverte) return; this.ouverte = true; this.boite.hidden = false; this.champ.setAttribute('aria-expanded', 'true'); document.body.dataset.cherche = ''; this.cote.replaceChildren(picto('retour')); this.cote.setAttribute('aria-label', 'Fermer la recherche'); this.surOuverture(); this.taper(); }
  fermer() { if (!this.ouverte) return; this.ouverte = false; this.tour++; clearTimeout(this.attente); this.boite.hidden = true; this.champ.setAttribute('aria-expanded', 'false'); delete document.body.dataset.cherche; this.cote.replaceChildren(picto('loupe')); this.cote.setAttribute('aria-label', 'Chercher'); this.champ.value = ''; this.champ.blur(); this.surOuverture(); }

  private taper() {
    clearTimeout(this.attente); const t = this.champ.value.trim(), tour = ++this.tour; this.choix = -1; this.champ.removeAttribute('aria-activedescendant');
    if (t.length < 2) { this.vues = []; const r = memoire.lire<Garde[]>('recherches', []); this.etat.textContent = r.length ? 'Dernières recherches' : 'Tapez au moins deux lettres : « Vignemale », « GR 10 », « Wallon ».'; this.liste.replaceChildren(...r.map((g) => ligne(g, () => { this.champ.value = g.titre; this.champ.focus(); this.taper(); }))); return; }
    this.attente = window.setTimeout(async () => {
      if (!this.vues.length) this.etat.textContent = 'Recherche…';
      try {
        const l = (await this.c.actions.chercher(t)).slice(0, 40); if (tour !== this.tour) return; this.vues = l;
        this.etat.textContent = l.length ? '' : `Rien pour « ${t} ».${this.c.etat.enLigne ? '' : ' Sans réseau, les communes ne sont pas cherchées.'}`; this.liste.replaceChildren(...l.map((x, i) => ligne(x, () => this.prendre(x), i)));
      } catch { if (tour === this.tour) { this.vues = []; this.liste.replaceChildren(); this.etat.textContent = this.c.etat.enLigne ? 'La recherche n’a pas répondu. Réessayez.' : 'Sans réseau, cette recherche n’est pas possible.'; } }
    }, 140);
  }
  private designer(i: number) {
    const n = this.vues.length; if (!n) return; this.choix = (i + n) % n;
    [...this.liste.children].forEach((e, k) => { const la = k === this.choix; e.setAttribute('aria-selected', String(la)); if (la) { this.champ.setAttribute('aria-activedescendant', e.id); e.scrollIntoView({ block: 'nearest' }); } });
  }
  private prendre(x: Trouvaille) {
    const g: Garde = { titre: x.titre, detail: x.detail, famille: x.famille }; memoire.ecrire('recherches', [g, ...memoire.lire<Garde[]>('recherches', []).filter((r) => r.titre !== g.titre || r.detail !== g.detail)].slice(0, 6));
    this.fermer(); void this.c.tenter(() => this.c.actions.aller(x), `${x.titre} ne s’est pas ouvert.`);
  }
}
const signe = (f: Trouvaille['famille']) => (f === 'itineraire' ? balise('national') : f === 'massif' || f === 'commune' ? h('span.repere', { 'data-famille': f }, picto(f === 'massif' ? 'cadrer' : 'ici')) : repereFamille(f));
const ligne = (x: Garde, prendre: () => void, i = -1) => h('li', { role: 'option', id: i < 0 ? null : `trouvaille-${i}`, 'aria-selected': 'false', onclick: prendre }, signe(x.famille), h('span.deux', null, h('b', null, x.titre), x.detail && h('small', null, x.detail)));
