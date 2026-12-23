// La barre du haut : une seule recherche pour tout. Dans une station, ses pistes et remontées d'abord, puis les autres
// stations ; sinon les stations. Liste au clavier (haut, bas, entrée, échap) selon le motif « combobox » de l'ARIA.
import type { Actions, Fiche, Objet, Station } from '../types';
import { insigne, nomDe, espece } from './balise';
import { distance, entier, h, picto, plat } from './dom';

export interface Hote { actions: Actions; station(): Station | null; ouvrir(f: Fiche): void; choisir(o: Objet): void }
/** Plusieurs tronçons d'une même piste n'en font qu'une ligne : le plus long la représente. */
export function regrouper(objets: Objet[]): Objet[][] {
  const g = new Map<string, Objet[]>(); for (const o of objets) { const k = o.nomme ? `${o.sorte}|${o.nom}|${o.sorte === 'piste' ? `${o.couleur}|${o.usage}` : o.type}` : `${o.sorte}${o.i}`, l = g.get(k); if (l) l.push(o); else g.set(k, [o]); }
  return [...g.values()].map((l) => l.sort((a, b) => b.longueur - a.longueur));
}
export function ligneObjet(l: Objet[], onclick: () => void): HTMLButtonElement {
  const o = l[0], m = l.reduce((s, x) => s + x.longueur, 0), haut = Math.max(...l.map((x) => x.haut)), bas = Math.min(...l.map((x) => x.bas));
  return h('button.ligne', { onclick }, insigne(o), h('span.ligne__texte', null, h('b', null, nomDe(o)), h('small', null, `${espece(o)} · ${distance(m)}${o.sorte === 'piste' && o.usage === 1 ? '' : ` · ${o.sorte === 'piste' ? '−' : '+'}${entier(haut - bas)}\u202fm`}`)));
}
export function ligneStation(f: Fiche, par: string, onclick: () => void, domaine = false): HTMLButtonElement {
  const pistes = [f.km ? `${entier(f.km)}\u202fkm de pistes` : '', f.fond ? `${entier(f.fond)}\u202fkm de fond` : ''].filter(Boolean).join(' · ');
  return h('button.ligne', { onclick }, h('span.ligne__texte', null, h('b', null, f.nom), h('small', null, par ? `avec ${par} · ` : domaine ? 'Domaine relié · ' : '', pistes || `${entier(f.alt[0])} à ${entier(f.alt[1])}\u202fm`)), h('span.ligne__cote', null, h('small', null, `${entier(f.alt[1])}\u202fm`)));
}

export class Recherche {
  readonly champ = h('input.recherche__champ', { type: 'search', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'recherche-liste', 'aria-autocomplete': 'list', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'none', spellcheck: 'false', enterkeyhint: 'search' });
  private gauche = h('button.recherche__cote', { 'aria-label': 'Chercher', onclick: () => (this.ouverte ? this.fermer() : this.champ.focus()) }, picto('loupe'), picto('retour'));
  private vider = h('button.recherche__cote', { 'aria-label': 'Effacer', hidden: true, onclick: () => { this.champ.value = ''; this.champ.focus(); void this.chercher(); } }, picto('fermer'));
  readonly liste = h('div.recherche__liste', { id: 'recherche-liste', role: 'listbox', 'aria-label': 'Résultats', hidden: true });
  readonly racine = h('div.recherche', { role: 'search' }, h('div.recherche__barre', null, this.gauche, this.champ, this.vider), this.liste);
  private ouverte = false; private tour = 0; private rang = -1;

  constructor(private hote: Hote, private repos: () => HTMLElement[]) {
    this.champ.addEventListener('focus', () => { this.ouvrir(); void this.chercher(); });
    this.champ.addEventListener('input', () => void this.chercher());
    this.champ.addEventListener('keydown', (e) => {
      const l = this.options();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (l.length) this.viser((this.rang + (e.key === 'ArrowDown' ? 1 : l.length + (this.rang < 0 ? 0 : -1))) % l.length); }
      else if (e.key === 'Enter') { e.preventDefault(); l[Math.max(0, this.rang)]?.click(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.fermer(); }
    });
    // Un appui ailleurs referme ; faire défiler les résultats range le clavier sans perdre la liste.
    addEventListener('pointerdown', (e) => { if (this.ouverte && !this.racine.contains(e.target as Node)) this.fermer(); });
    this.liste.addEventListener('touchmove', () => { if (document.activeElement === this.champ) this.champ.blur(); }, { passive: true });
    // iOS pose le clavier par-dessus la page sans la rétrécir.
    const v = visualViewport; v?.addEventListener('resize', () => document.documentElement.style.setProperty('--clavier', `${Math.max(0, Math.round(innerHeight - v.height - v.offsetTop))}px`));
    this.situer();
  }
  situer() { const s = this.hote.station(); this.champ.placeholder = s ? 'Piste, remontée ou station' : 'Station, village ou domaine'; this.champ.setAttribute('aria-label', s ? `Chercher à ${s.nom} ou une autre station` : 'Chercher une station de ski'); }
  fermer() { this.ouverte = false; this.tour++; this.champ.value = ''; this.vider.hidden = true; this.liste.hidden = true; this.champ.setAttribute('aria-expanded', 'false'); this.gauche.setAttribute('aria-label', 'Chercher'); delete document.body.dataset.cherche; this.champ.blur(); this.viser(-1); }
  private ouvrir() { if (this.ouverte) return; this.ouverte = true; this.liste.hidden = false; this.champ.setAttribute('aria-expanded', 'true'); this.gauche.setAttribute('aria-label', 'Fermer la recherche'); document.body.dataset.cherche = ''; }
  private options() { return [...this.liste.querySelectorAll<HTMLButtonElement>('.ligne')]; }
  private viser(i: number) { this.rang = i; let id = ''; this.options().forEach((o, k) => { o.setAttribute('aria-selected', String(k === i)); if (k === i) { id = o.id; o.scrollIntoView({ block: 'nearest' }); } }); if (id) this.champ.setAttribute('aria-activedescendant', id); else this.champ.removeAttribute('aria-activedescendant'); }
  private async chercher() {
    const q = this.champ.value.trim(), tour = ++this.tour, s = this.hote.station(); this.vider.hidden = !q; const blocs: HTMLElement[] = [];
    if (!q) blocs.push(...this.repos());
    else {
      if (s) { const l = regrouper(this.hote.actions.chercherObjet(q)).slice(0, 8); if (l.length) blocs.push(h('h2', null, `À ${s.nom}`), ...l.map((g) => ligneObjet(g, () => { this.fermer(); this.hote.choisir(g[0]); }))); }
      try {
        const r = (await this.hote.actions.chercher(q)).filter((x) => x.fiche.slug !== s?.slug); if (tour !== this.tour) return;
        // « par » ne sert que s'il apprend quelque chose : pas quand le nom de la station répond déjà.
        if (r.length) blocs.push(...(blocs.length ? [h('h2', null, 'Stations')] : []), ...r.map((x) => ligneStation(x.fiche, plat(x.fiche.nom).includes(plat(q)) ? '' : x.par, () => { this.fermer(); this.hote.ouvrir(x.fiche); })));
      } catch { if (tour !== this.tour) return; blocs.push(h('p.vide', { role: 'status' }, 'La liste des stations n’est pas arrivée. Vérifiez le réseau, puis recommencez.')); }
      if (!blocs.length) blocs.push(h('p.vide', { role: 'status' }, `Rien pour « ${q.slice(0, 40)} ». Essayez le nom du village ou du domaine. Seules les stations françaises sont ici.`));
    }
    if (tour !== this.tour || !this.ouverte) return;
    this.liste.replaceChildren(...blocs); this.liste.scrollTop = 0; this.options().forEach((o, i) => { o.id = `resultat-${i}`; o.setAttribute('role', 'option'); o.tabIndex = -1; }); this.viser(-1);
  }
}
