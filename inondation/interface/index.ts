// L'interface de l'exemple « Inondation » : une colonne (on règle, puis on lit), une frise en bas, le reste à la
// carte. Elle ne calcule rien : elle dit à la page ce que l'on demande (`Actions`), et montre ce qu'on lui donne.
//
// Déroulé attendu de la page :
//   new Interface(map, LIEUX, actions)
//   chargement('Vaison-la-Romaine')            une nouvelle zone : tout est remis à zéro
//     etape('relief', 0.4) … etape('stations', 1)
//     lieu(lieu, { nom, scenario, exemple })   la zone fine est là : on peut lancer
//     bassin(b) · stations(s) · officiel(o)    quand ils arrivent, dans n'importe quel ordre ; null = rien ici
//   forcage(f)                                 après chaque `actions.scenario`, avant tout lancement
//   mesures(m, batiments)                      quelques fois par seconde ; fini() quand le temps utile est passé
//
// Changer un réglage pendant que l'eau coule, c'est commencer un nouvel essai : l'interface appelle `reprendre`
// (heure 0, à l'arrêt) puis `scenario`. Les trois chiffres de l'essai d'avant restent écrits dessous, lus à la
// même heure : c'est ainsi que l'on voit ce que change une digue ou un sol déjà mouillé.

import { addSearchControl, type DouarMap } from '@parcelx/douar';
import { TEINTES } from '../rendu/palettes';
import type { Accord, Bassin, Exemple, Forcage, FormePluie, Lieu, Mesures, Scenario, Sonde, Station, V3, Vue } from '../types';
import { CarteBassin, ModeleBassin } from './bassin';
import { Bilan } from './bilan';
import { Feuille } from './feuille';
import { Frise } from './frise';
import { corps, debit, delai, heures, km2, metres, nombre, repere, surface } from './textes';
import { el, T, toile } from './toile';

export type Outil = 'sonde' | 'digue' | 'fosse';
export type Etape = 'relief' | 'sol' | 'bassin' | 'stations';
/** Une légende : un dégradé avec ses repères, ou des classes nommées. */
export interface Legende { titre: string; paliers?: { texte: string; couleur: string; /** un mot dessous : « genou » */ mot?: string }[]; classes?: { nom: string; couleur: string }[] }

export interface Actions {
  /** Un exemple de la liste, ou un lieu cherché. */
  lieu(e: Exemple): void; ici(lon: number, lat: number, nom?: string): void;
  /** À chaque réglage, une fois par image au plus. */
  scenario(s: Scenario): void;
  /** `reprendre` : revenir à l'heure 0, à l'arrêt. */
  jouer(): void; pause(): void; reprendre(): void;
  /** Multiplicateur de la vitesse ordinaire : 0,5, 1, 2 ou 4. */
  rythme(x: number): void;
  vue(v: Vue): void; pluie(visible: boolean): void; courants(visible: boolean): void;
  /** L'outil au départ est `sonde`. Revenir à `sonde` termine le tracé en cours. */
  outil(o: Outil | null): void; effacerOuvrages(): void;
  officiel(visible: boolean): void; finesse(f: 'rapide' | 'fine'): void;
}

type Phase = 'vide' | 'chargement' | 'pret' | 'joue' | 'pause' | 'fini' | 'erreur';
interface Essai { t: number[]; surface: number[]; batiments: number[]; hauteur: number[] }

const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;
const CUMULS = [0, 5, 10, 15, 20, 30, 40, 50, 60, 70, 80, 90, 100, 120, 140, 160, 180, 200, 225, 250, 275, 300, 350, 400, 450, 500];
const DUREES = [0.5, 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 18, 24, 36, 48, 72];
const RYTHMES = [1, 2, 4, 0.5];
const PERIODES = [10, 50, 100] as const;
const ETAPES: [Etape, string][] = [['relief', 'Relief LiDAR'], ['sol', 'Nature du sol'], ['bassin', 'Bassin de la rivière'], ['stations', 'Débits mesurés']];
const LEGENDES: Record<Vue, Legende> = {
  eau: { titre: 'L’eau', classes: [{ nom: 'Rivière ordinaire', couleur: TEINTES.ordinaire }, { nom: 'Crue', couleur: TEINTES.crue }] },
  hauteur: { titre: 'Hauteur d’eau', paliers: [{ texte: '10 cm', couleur: '#d3ecfb', mot: 'cheville' }, { texte: '50 cm', couleur: '#7dbdea', mot: 'genou' }, { texte: '1 m', couleur: '#2f7fd0', mot: 'taille' }, { texte: '2 m', couleur: '#123f8c', mot: 'tête' }] },
  vitesse: { titre: 'Vitesse du courant, km/h', paliers: [{ texte: '0', couleur: '#26323a' }, { texte: '2', couleur: '#a9782c' }, { texte: '4', couleur: '#e08a1e', mot: 'à pied' }, { texte: '8', couleur: '#ffd9a0', mot: 'en courant' }] },
  sol: { titre: 'Place restante dans le sol', paliers: [{ texte: 'plein', couleur: '#2b5d7d' }, { texte: 'à moitié', couleur: '#7f7a55' }, { texte: 'sec', couleur: '#d2a45a' }] },
};
const calme = matchMedia('(prefers-reduced-motion: reduce)');
const presser = (hote: Element, cle: string, v: string | null) => hote.querySelectorAll<HTMLButtonElement>(`[data-${cle}]`).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[cle] === v)));

export class Interface {
  /** Ce qui est réglé. */
  scenario: Scenario = { pluie: { cumul: 100, duree: 6, forme: 'orage' }, humidite: 0.55, reseau: 20, amont: { mode: 'pluie' } };
  vue: Vue = 'eau'; outil: Outil = 'sonde';

  private phase: Phase = 'vide'; private terrain: Lieu | null = null; private exemple: Exemple | null = null; private modele: ModeleBassin | null = null; private station: Station | null = null; private f: Forcage | null = null;
  private temps = 0; private cible = 0; private allure = 0; private recu = 0; private image = 0; private apercu = 0; private rythme = 1;
  private essai: Essai = { t: [], surface: [], batiments: [], hauteur: [] }; private avant: Essai | null = null; private nbOuvrages = 0; private neufs = false;
  private annuelle: number | null = null; private legendesVues = { ...LEGENDES }; private pointSonde: V3 | null = null; private attendu = 0; private pointeVoulue: number | null = null; private manque: string[] = [];
  private frise = new Frise($('frise-canevas'), $('frise-bulle')); private bilan = new Bilan($('bilan-barre'), $('bilan-cles'), $('bilan-total'));
  private petite = new CarteBassin($('bassin-canevas')); private large = new CarteBassin($('grand-canevas'), true); private feuille: Feuille;

  constructor(private map: DouarMap | null, exemples: Exemple[], private a: Actions) {
    $('attente').classList.add('finie');
    this.feuille = new Feuille($('plan'), $('poignee'), document.querySelector<HTMLElement>('.onglets')!);

    // ---------------------------------------------- le lieu
    if (map) addSearchControl(map, { container: $('recherche'), placeholder: innerWidth < 720 || innerHeight <= 500 ? 'Chercher' : 'Chercher une commune, une rue', fly: false, geocode: { limit: 6 }, onSelect: (r) => { (document.activeElement as HTMLElement | null)?.blur(); a.ici(r.center[0], r.center[1], r.name); } });
    $('lieux-liste').replaceChildren(...exemples.map((e) => { const b = el('button', '', el('b', '', e.nom), el('small', '', e.commune)); b.type = 'button'; b.dataset.id = e.id; b.onclick = () => { this.fermerMenus(); a.lieu(e); }; return el('li', '', b); }));
    for (const id of ['lieux', 'affichage']) $(`${id}-bouton`).addEventListener('click', () => { const l = $(`${id}-liste`), ouvrir = l.hidden; this.fermerMenus(); l.hidden = !ouvrir; $(`${id}-bouton`).setAttribute('aria-expanded', String(ouvrir)); if (ouvrir && id === 'lieux') (l.querySelector<HTMLElement>('[aria-current]') ?? l.querySelector('button'))?.focus(); });
    addEventListener('pointerdown', (e) => { if (!(e.target as Element).closest?.('.deroulant')) this.fermerMenus(); });

    // ---------------------------------------------- les réglages
    const regler = (id: string, liste: number[] | null, faire: (v: number) => void) => { const i = $<HTMLInputElement>(id); if (liste) i.max = String(liste.length - 1); i.addEventListener('input', () => { faire(liste ? liste[+i.value] : +i.value); this.change(); }); };
    regler('cumul', CUMULS, (v) => (this.scenario.pluie.cumul = v));
    regler('duree', DUREES, (v) => (this.scenario.pluie.duree = v));
    regler('reseau', null, (v) => (this.scenario.reseau = v));
    const choisir = (id: string, cle: string, faire: (v: string) => void) => $(id).addEventListener('click', (e) => { const b = (e.target as Element).closest<HTMLButtonElement>(`[data-${cle}]`); if (b && !b.disabled) faire(b.dataset[cle]!); });
    choisir('formes', 'forme', (v) => { this.scenario.pluie.forme = v as FormePluie; this.change(); });
    choisir('sol', 'humidite', (v) => { this.scenario.humidite = +v; this.change(); });
    choisir('amont', 'amont', (v) => { this.scenario.amont = v === 'debit' ? { mode: 'debit', pointe: this.pointeVoulue ?? this.crues()[0]?.q ?? 10 } : { mode: v as 'pluie' | 'calme' }; this.change(); });
    choisir('crues', 'pointe', (v) => { this.pointeVoulue = +v; this.scenario.amont = { mode: 'debit', pointe: +v }; this.change(); });

    // ---------------------------------------------- lancer, lire, revenir
    $('lancer').addEventListener('click', () => this.lancer());
    $('lire').addEventListener('click', () => this.basculer());
    $('debut').addEventListener('click', () => this.revenir());
    $('rythme').addEventListener('click', () => { this.rythme = RYTHMES[(RYTHMES.indexOf(this.rythme) + 1) % RYTHMES.length]; $('rythme').textContent = `×${nombre(this.rythme, 1)}`; $('rythme').setAttribute('aria-label', `Vitesse de lecture : ${nombre(this.rythme, 1)} fois`); a.rythme(this.rythme); });

    // ---------------------------------------------- la carte
    choisir('vues', 'vue', (v) => this.montrerVue(v as Vue));
    choisir('outils', 'outil', (v) => this.prendre(v === this.outil ? 'sonde' : (v as Outil)));
    $('effacer').addEventListener('click', () => { a.effacerOuvrages(); this.ouvrages(0); });
    const coche = (id: string, faire: (v: boolean) => void) => $<HTMLInputElement>(id).addEventListener('change', (e) => faire((e.target as HTMLInputElement).checked));
    coche('voir-pluie', (v) => a.pluie(v)); coche('voir-courants', (v) => a.courants(v)); coche('voir-officiel', (v) => a.officiel(v));
    choisir('finesse', 'finesse', (v) => { presser($('finesse'), 'finesse', v); a.finesse(v as 'rapide' | 'fine'); });
    map?.on('render', () => this.placerSonde());

    // ---------------------------------------------- onglets et fenêtres
    document.querySelectorAll<HTMLButtonElement>('.onglets [data-onglet]').forEach((b, i, tous) => {
      b.addEventListener('click', () => { const deja = document.body.dataset.onglet === b.dataset.onglet; this.onglet(b.dataset.onglet as 'regler' | 'resultat'); this.feuille.deplier(!(deja && this.feuille.depliee)); });
      b.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const s = tous[1 - i]; s.focus(); this.onglet(s.dataset.onglet as 'regler' | 'resultat'); } });
    });
    const sources = $<HTMLDialogElement>('sources'), grand = $<HTMLDialogElement>('grand-bassin');
    for (const id of ['sources-bouton', 'mention']) $(id).addEventListener('click', () => sources.showModal());
    $('bassin-agrandir').addEventListener('click', () => { grand.showModal(); if (!this.enCours) this.apercevoir(); });
    for (const d of [sources, grand]) d.addEventListener('click', (e) => { if (e.target === d || (e.target as Element).closest('[data-fermer]')) d.close(); });
    addEventListener('keydown', (e) => this.touche(e));
    new ResizeObserver(() => this.dessinerFormes()).observe($('formes'));

    // ---------------------------------------------- le bandeau : fermé, il le reste le temps de la visite
    try { if (sessionStorage.getItem('bandeau') === 'ferme') $('bandeau').hidden = true; } catch { /* stockage refusé dans un cadre : il s'affiche */ }
    $('bandeau-fermer').addEventListener('click', () => {
      $('bandeau').hidden = true;
      try { sessionStorage.setItem('bandeau', 'ferme'); } catch { /* rien à retenir */ }
    });

    this.onglet('regler'); this.montrerVue('eau', true); this.majReglages(); this.phaser('vide');
  }

  // ================================================================ ce que la page appelle

  /** La carte ne peut pas démarrer (WebGPU absent…) : plein écran, sans retour. */
  impossible(texte: string) { $('attente').classList.remove('finie'); $('attente-texte').textContent = texte; }

  /** Une nouvelle zone se prépare. */
  chargement(nom: string) {
    this.arreter(); this.terrain = null; this.modele = null; this.station = null; this.f = null; this.avant = null; this.pointeVoulue = null; this.annuelle = null; this.manque = []; this.viderEssai();
    this.ouvrages(0); this.sonde(null); this.officiel(null); this.erreur(null); this.prendre('sonde');
    $('lieux-nom').textContent = nom; $('chargement-nom').textContent = nom;
    $('chargement-etapes').replaceChildren(...ETAPES.map(([e, t]) => { const l = el('li', '', el('span', '', t), el('i', '', el('b'))); l.dataset.etape = e; return l; }));
    this.petite.charger(null); this.large.charger(null); this.frise.montrer(null); this.bilan.montrer(null); this.poserTemps(0);
    $('bassin').hidden = true; $('bloc-faits').hidden = true; $('bloc-reserves').hidden = true;
    this.onglet('regler'); this.phaser('chargement');
  }
  /** Où en est une étape, de 0 à 1. `echec` : elle a manqué, on continue sans elle. */
  etape(e: Etape, part: number, echec = false) {
    const l = document.querySelector<HTMLElement>(`[data-etape="${e}"]`);
    if (!l) return;
    l.className = echec ? 'echec' : part >= 1 ? 'fait' : part > 0 ? 'cours' : '';
    l.querySelector('b')!.style.transform = `scaleX(${Math.min(1, Math.max(0, part))})`;
    if ([...document.querySelectorAll('#chargement-etapes li')].every((x) => x.matches('.fait, .echec'))) $('chargement').hidden = this.terrain != null;
  }
  /** La zone fine est prête. `exemple` : null pour un lieu cherché. */
  lieu(l: Lieu, o: { nom: string; scenario: Scenario; exemple?: Exemple | null }) {
    this.terrain = l; this.exemple = o.exemple ?? null; this.scenario = structuredClone(o.scenario);
    if (this.scenario.amont.mode === 'debit') this.pointeVoulue = this.scenario.amont.pointe;
    $('lieux-nom').textContent = o.nom;
    document.querySelectorAll<HTMLElement>('#lieux-liste button').forEach((b) => (b.dataset.id === this.exemple?.id ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
    this.reserver();
    const faits = this.exemple?.faits ?? [];
    $('bloc-faits').hidden = !faits.length;
    $('faits').replaceChildren(...(this.exemple?.phrase ? [el('li', '', this.exemple.phrase)] : []), ...faits.map((f) => { const s = el('a', '', f.source); s.href = f.url; s.target = '_blank'; s.rel = 'noopener'; return el('li', '', f.texte, ' ', s); }));
    if ([...document.querySelectorAll('#chargement-etapes li')].every((x) => x.matches('.fait, .echec'))) $('chargement').hidden = true;
    this.phaser('pret'); this.majReglages();
  }
  /** Le bassin de la rivière, ou null si rien n'entre dans la zone. */
  bassin(b: Bassin | null) {
    if (!this.terrain) return;
    this.modele = b && this.terrain.entrees.length ? new ModeleBassin(b, this.terrain.grille) : null;
    $('bassin').hidden = !this.modele;
    this.petite.charger(this.modele); this.large.charger(this.modele);
    this.reserver(); this.majReglages(); this.nourrir();
  }
  stations(s: Station[]) {
    const e = this.modele?.principale ?? 0;
    this.station = s.filter((x) => x.entree === e).sort((p, q) => +!!q.crues - +!!p.crues || p.distance - q.distance)[0] ?? null;
    this.manque = this.station?.crues || !this.terrain?.entrees.length ? [] : ['Aucune station de mesure sur cette rivière : on ne peut pas choisir une crue connue.'];
    this.reserver(); this.majReglages(); this.nourrir();
  }
  /** La pluie et les débits du scénario demandé : la frise les montre avant même de lancer. */
  forcage(f: Forcage) {
    this.f = f;
    if (this.terrain) this.bilan.attendre(f, this.terrain.grille);
    this.nourrir(); this.dire(); this.reserver();
    if (this.phase === 'pret') this.apercevoir();
  }
  /** Un relevé du calcul. `batiments` : combien ont été touchés depuis le départ. */
  mesures(m: Mesures, batiments: number) {
    if (!this.enCours) return;
    const t = performance.now(), dt = (t - this.recu) / 1000, dh = m.temps - this.cible;
    if (dt > 0.01 && dt < 3 && dh > 0) this.allure = this.allure ? this.allure * 0.7 + (dh / dt) * 0.3 : dh / dt;
    this.recu = t; this.cible = m.temps;
    const e = this.essai;
    if (!e.t.length || m.temps > e.t[e.t.length - 1]) { e.t.push(m.temps); e.surface.push(m.inondeMax); e.batiments.push(batiments); e.hauteur.push(m.hauteurMax); }
    this.bilan.montrer(m.volumes); this.chiffres();
    if (calme.matches || this.phase !== 'joue') this.poserTemps(m.temps);
  }
  /** Le temps utile est passé : le calcul s'est arrêté. */
  fini() { this.poserTemps(this.cible); this.phaser('fini'); }
  /** Le calcul s'est mis en pause de lui-même (onglet caché, carte graphique perdue). null : il repart. */
  suspendu(raison: string | null) {
    if (raison) { if (this.phase === 'joue') this.phaser('pause'); this.consigne(raison, { nom: 'Continuer', faire: () => { this.consigne(null); this.basculer(); } }); }
    else { this.consigne(null); if (this.phase === 'pause') this.phaser('joue'); }
  }
  /** Ce que l'on lit au point touché ; `p` en Lambert 93, `sol` : « Argile », « Route ». null : rien. */
  sonde(s: Sonde | null, o?: { p?: V3; sol?: string; lit?: boolean }) {
    const c = $('sonde');
    c.hidden = !s;
    if (!s) { this.pointSonde = null; return; }
    if (o?.p) this.pointSonde = o.p;
    const [h, u] = metres(s.hauteur), sec = s.hauteur < 0.01, [hm, um] = metres(s.hauteurMax), rang = (n: string, v: string) => el('div', '', el('dt', '', n), el('dd', '', v)), lignes: HTMLElement[] = [];
    if (!sec) lignes.push(rang('Courant', `${nombre(s.vitesse * 3.6, 1)} km/h`));
    if (s.hauteurMax > s.hauteur + 0.05) lignes.push(rang('Au plus haut', `${hm} ${um}`));
    if (Number.isFinite(s.arrivee) && s.arrivee >= 0 && !o?.lit) lignes.push(rang('Eau arrivée à', heures(s.arrivee)));
    if (o?.sol) lignes.push(rang(o.sol, s.reserve > 0 ? (s.infiltre >= s.reserve * 0.98 ? 'plein' : `rempli à ${nombre((s.infiltre / s.reserve) * 100)} %`) : 'étanche'));
    const fermer = el('button', 'fermer', '×'); fermer.type = 'button'; fermer.setAttribute('aria-label', 'Fermer'); fermer.onclick = () => this.sonde(null);
    c.replaceChildren(el('p', '', el('b', '', sec ? 'Au sec' : h), sec ? '' : ` ${u}`, el('span', '', sec ? '' : o?.lit ? 'dans la rivière' : corps(s.hauteur))), ...(lignes.length ? [el('dl', '', ...lignes)] : []), fermer);
    this.placerSonde();
  }
  /** La carte officielle du lieu et l'accord avec le calcul (null tant que rien n'est inondé) ; null : elle n'existe pas ici. */
  officiel(o: { nom: string; accord: Accord | null } | null) {
    $('officiel').hidden = !o;
    if (!o) { $<HTMLInputElement>('voir-officiel').checked = false; return; }
    const a = o.accord, ecart = a ? (a.manque > a.exces * 1.5 ? ' Le calcul inonde moins.' : a.exces > a.manque * 1.5 ? ' Le calcul inonde plus.' : '') : '';
    $('officiel-phrase').textContent = a ? `D’accord à ${nombre(a.part * 100)} %.${ecart}` : 'Les zones inondables connues de l’État.';
    $('officiel').title = o.nom;
  }
  /** Les couleurs du rendu, pour que la légende dise vrai. */
  legendes(l: Partial<Record<Vue, Legende>>) { Object.assign(this.legendesVues, l); this.montrerVue(this.vue, true); }
  /** Combien de digues et de fossés sont posés. En ajouter un propose de relancer. */
  ouvrages(n: number) { if (n > this.nbOuvrages && this.temps > 0) this.neufs = true; if (!n) this.neufs = false; this.nbOuvrages = n; $('effacer').hidden = !n; this.phaser(this.phase); }
  /** La pluie d'une année ordinaire à cet endroit (mm), si on la connaît : sinon la comparaison parle de la France. */
  climat(mmParAn: number | null) { this.annuelle = mmParAn; this.majReglages(); }
  /** Un mot en haut de la carte, avec une action au plus. */
  consigne(texte: string | null, bouton?: { nom: string; faire: () => void }) {
    const c = $('consigne'); c.hidden = !texte; c.classList.remove('erreur'); c.replaceChildren(texte ?? '');
    if (bouton) { const b = el('button', '', bouton.nom); b.type = 'button'; b.onclick = bouton.faire; c.append(b); }
  }
  /** Quelque chose a raté. Pendant un chargement, la préparation s'arrête là. null : c'est réglé. */
  erreur(texte: string | null, reessayer?: () => void) {
    this.consigne(texte, reessayer && { nom: 'Réessayer', faire: () => { this.erreur(null); reessayer(); } });
    if (texte) { $('consigne').classList.add('erreur'); if (this.phase === 'chargement') this.phaser('erreur'); }
  }

  // ================================================================ le déroulé

  private get enCours() { return this.phase === 'joue' || this.phase === 'pause' || this.phase === 'fini'; }
  private viderEssai() { this.essai = { t: [], surface: [], batiments: [], hauteur: [] }; this.chiffres(); }
  private arreter() { cancelAnimationFrame(this.image); this.image = 0; this.apercu = 0; this.temps = this.cible = this.allure = 0; }

  private phaser(p: Phase) {
    this.phase = p; document.body.dataset.phase = p;
    const pret = p !== 'vide' && p !== 'chargement' && p !== 'erreur', b = $<HTMLButtonElement>('lancer'), l = $<HTMLButtonElement>('lire');
    if (p === 'chargement') $('chargement').hidden = false; if (p === 'erreur') $('chargement').hidden = true;
    $('regler').inert = !pret;
    b.disabled = l.disabled = !pret; $<HTMLButtonElement>('debut').disabled = !this.enCours;
    const crue = this.scenario.amont.mode === 'debit' && !this.scenario.pluie.cumul;
    b.textContent = p === 'chargement' ? 'Préparation du lieu…' : p === 'vide' ? 'Choisissez un lieu' : p === 'erreur' ? 'Lieu indisponible' : this.enCours ? (this.neufs ? 'Relancer avec l’ouvrage' : 'Recommencer') : this.scenario.pluie.cumul ? 'Lancer la pluie' : crue ? 'Lancer la crue' : 'Lancer';
    b.classList.toggle('discret', this.enCours && !this.neufs && p !== 'fini');
    l.classList.toggle('joue', p === 'joue'); l.setAttribute('aria-label', p === 'joue' ? 'Pause' : p === 'fini' ? 'Recommencer' : p === 'pause' ? 'Continuer' : 'Lancer');
    $('resultat-vide').hidden = this.enCours; $('trois').hidden = $('bilan').hidden = !this.enCours;
    this.dire();
    if (p === 'joue' && !this.image) this.image = requestAnimationFrame((t) => this.boucle(t, t));
  }

  /** Repart de l'heure 0 ; l'essai qui s'achève devient la comparaison. */
  private revenir() {
    if (this.enCours) { if (this.essai.t.length > 3) this.avant = this.essai; this.a.pause(); this.a.reprendre(); }
    this.arreter(); this.neufs = false; this.viderEssai(); this.bilan.montrer(null); this.poserTemps(0); this.phaser('pret');
  }
  private lancer() {
    if (!this.terrain || $<HTMLButtonElement>('lancer').disabled) return;
    if (this.attendu) { cancelAnimationFrame(this.attendu); this.attendu = 0; this.a.scenario(structuredClone(this.scenario)); }
    this.revenir(); this.arreter(); this.poserTemps(0);
    this.a.jouer(); this.recu = performance.now(); this.phaser('joue');
    this.onglet('resultat'); if (this.feuille.active) this.feuille.deplier(false);
  }
  private basculer() {
    if (this.phase === 'joue') { this.a.pause(); this.phaser('pause'); this.poserTemps(this.cible); }
    else if (this.phase === 'pause') { this.consigne(null); this.a.jouer(); this.recu = performance.now(); this.phaser('joue'); }
    else this.lancer();
  }

  /** Entre deux relevés, l'heure avance à l'allure mesurée : la frise et les gouttes ne sautent pas. 30 images par seconde, pour laisser la carte respirer. */
  private boucle(t: number, dernier: number) {
    if (t - dernier < 32) { this.image = requestAnimationFrame((u) => this.boucle(u, dernier)); return; }
    const dt = Math.min(0.2, (t - dernier) / 1000);
    if (this.phase === 'joue' && !calme.matches) {
      const vise = this.cible + this.allure * Math.min(0.6, (t - this.recu) / 1000);
      this.poserTemps(Math.max(this.temps, this.temps + (vise - this.temps) * Math.min(1, dt * 6)));
    } else if (this.apercu) {
      // L'aperçu : tout l'épisode en quelques secondes, sur la seule carte du bassin.
      const k = (t - this.apercu) / 7000;
      if (k >= 1 && !$<HTMLDialogElement>('grand-bassin').open) { this.apercu = 0; this.eau(0); } else { if (k >= 1.1) this.apercu = t; this.eau(Math.min(1, k) * (this.f?.duree ?? 1)); }
    }
    this.image = this.phase === 'joue' || this.apercu ? requestAnimationFrame((u) => this.boucle(u, t)) : 0;
  }
  private apercevoir() {
    if (calme.matches || !this.modele || !this.f || this.scenario.amont.mode === 'calme') { this.eau(0); return; }
    this.apercu = performance.now();
    if (!this.image) this.image = requestAnimationFrame((t) => this.boucle(t, t));
  }
  private eau(t: number) { this.petite.temps = this.large.temps = t; this.petite.dessiner(); if ($<HTMLDialogElement>('grand-bassin').open) this.large.dessiner(); }
  private poserTemps(t: number) {
    this.temps = t; this.apercu = 0; this.frise.temps = t; this.frise.dessiner(); this.eau(t);
    const h = heures(t); if ($('heure').textContent !== h) { $('heure').textContent = h; this.dire(); }
  }

  /** Un réglage vient de changer. */
  private change() {
    if (this.enCours) this.revenir();
    this.majReglages();
    if (!this.attendu) this.attendu = requestAnimationFrame(() => { this.attendu = 0; if (this.terrain) this.a.scenario(structuredClone(this.scenario)); });
  }

  // ================================================================ l'écriture

  /** Les tailles de crue proposées : celles de la station, et celle de l'exemple si elle n'y est pas. */
  private crues() {
    const s = this.station, l = s?.crues ? PERIODES.map((p) => ({ nom: `${p} ans`, q: s.crues![p] * s.facteur })) : [], e = this.exemple?.crue;
    return e ? [{ nom: e.nom, q: e.pointe }, ...l.filter((c) => Math.abs(c.q / e.pointe - 1) >= 0.02)] : l;
  }

  private majReglages() {
    const { pluie: p, humidite, reseau, amont } = this.scenario, plusPres = (l: number[], v: number) => l.reduce((m, x, i) => (Math.abs(x - v) < Math.abs(l[m] - v) ? i : m), 0);
    const pose = (id: string, v: number, dit: string) => { const i = $<HTMLInputElement>(id); i.value = String(v); i.setAttribute('aria-valuetext', dit); i.style.setProperty('--part', `${(v / +i.max) * 100}%`); };
    pose('cumul', plusPres(CUMULS, p.cumul), `${nombre(p.cumul)} millimètres`); pose('duree', plusPres(DUREES, p.duree), p.duree < 1 ? `${p.duree * 60} minutes` : `${nombre(p.duree, 1)} heures`); pose('reseau', reseau, `${nombre(reseau)} millimètres par heure`);
    $('cumul-valeur').textContent = nombre(p.cumul); $('duree-valeur').textContent = p.duree < 1 ? nombre(p.duree * 60) : nombre(p.duree, 1); $('duree-unite').textContent = p.duree < 1 ? 'min' : 'h';
    $('repere').textContent = repere(p.cumul, this.annuelle); $('repere').title = this.annuelle ? `Il y tombe ${nombre(this.annuelle)} mm par an en moyenne.` : 'Il tombe 935 mm par an en moyenne en France.';
    $('reseau-valeur').textContent = reseau ? `${nombre(reseau)} mm/h` : 'bouchés';
    presser($('formes'), 'forme', p.forme); this.dessinerFormes();
    const sols = [...$('sol').querySelectorAll<HTMLButtonElement>('button')], s = plusPres(sols.map((b) => +b.dataset.humidite!), humidite); sols.forEach((b, i) => b.setAttribute('aria-pressed', String(i === s)));

    // La rivière : sans cours d'eau, le choix disparaît ; sans station, la crue choisie aussi.
    const sans = this.terrain != null && !this.terrain.entrees.length, crues = this.crues(), nom = this.nomRiviere();
    $('amont').hidden = sans; $('riviere-nom').textContent = sans ? 'La rivière' : nom ?? 'La rivière';
    presser($('amont'), 'amont', amont.mode);
    const bc = $('amont').querySelector<HTMLButtonElement>('[data-amont="debit"]')!; bc.disabled = !crues.length; bc.title = crues.length ? '' : 'Aucune station de mesure sur cette rivière';
    $('crues').hidden = sans || amont.mode !== 'debit' || !crues.length;
    $('crues').replaceChildren(...crues.map((c) => { const b = el('button', '', el('b', '', c.nom), el('small', '', debit(c.q))); b.type = 'button'; b.dataset.pointe = String(c.q); b.setAttribute('aria-pressed', String(amont.mode === 'debit' && Math.abs(c.q / amont.pointe - 1) < 0.02)); return b; }));
    $('riviere-aide').textContent = this.aideRiviere(sans);
    if (this.phase !== 'chargement') this.phaser(this.phase); else this.dire();
  }

  private nomRiviere() { const e = this.terrain?.entrees; if (!e?.length) return null; const n = (e.find((x) => x.id === this.modele?.principale) ?? e[this.modele?.principale ?? 0] ?? e[0]).nom; return e.length > 1 ? `${n} et ${e.length - 1} autre${e.length > 2 ? 's' : ''}` : n; }
  private aideRiviere(sans: boolean) {
    const { amont } = this.scenario, s = this.station, base = this.terrain?.entrees.reduce((t, e) => t + e.debitBase, 0) ?? 0;
    if (sans) return 'Aucun cours d’eau n’entre ici : seule la pluie compte.';
    if (amont.mode === 'calme') return `Elle garde son débit ordinaire${base ? `, ${debit(base)}` : ''}.`;
    if (amont.mode === 'pluie') return this.modele ? '' : 'La même pluie tombe sur tout son bassin.';
    const vraie = this.exemple?.crue;
    if (vraie && Math.abs(amont.pointe / vraie.pointe - 1) < 0.02) return `Le débit de pointe estimé pour la crue de ${vraie.nom}.`;
    const p = s?.crues && PERIODES.find((q) => Math.abs((s.crues![q] * s.facteur) / amont.pointe - 1) < 0.04), mesure = s ? `${s.annees < 20 ? 'seulement ' : ''}${s.annees} ans de mesures` : '';
    if (p) return `Une chance sur ${p} chaque année, d’après ${mesure}.`;
    if (s?.crues) { const q = [...PERIODES].reverse().find((k) => s.crues![k] * s.facteur < amont.pointe); return q ? `Plus que la crue de ${q} ans, d’après ${mesure}.` : `Moins que la crue de 10 ans, d’après ${mesure}.`; }
    return 'Le débit de cet exemple. Aucune station de mesure ici.';
  }

  private reserver() {
    const l = [...(this.terrain?.reserves ?? []), ...(this.modele?.b.reserves ?? []), ...(this.exemple?.reserves ?? []), ...((this.f as { reserves?: string[] } | null)?.reserves ?? []), ...this.manque];
    $('bloc-reserves').hidden = !l.length; $('reserves-nombre').textContent = String(l.length || ''); $('reserves').replaceChildren(...l.map((t) => el('li', '', t)));
  }

  /** Donne le scénario aux graphiques ; la crue connue la plus proche sous la pointe la situe. */
  private nourrir() {
    const f = this.f, s = this.station;
    this.frise.montrer(f); this.frise.temps = this.temps;
    const sous = f && s?.crues ? [2, 5, ...PERIODES].map((p) => ({ p, q: s.crues![p as 2] * s.facteur })).filter((c) => c.q < this.frise.crete.q * 1.02).pop() : null;
    this.frise.seuil = sous ? { nom: `crue de ${sous.p} ans`, debit: sous.q } : null;
    this.frise.dessiner();
    for (const c of [this.petite, this.large]) c.scenario(f, this.scenario.amont.mode, this.scenario.pluie.cumul);
  }

  /** Les phrases qui suivent l'heure : sous le bassin, à côté de l'horloge, et sur la feuille repliée. */
  private dire() {
    const m = this.modele, c = this.frise.crete, { pluie: p, amont } = this.scenario, plate = amont.mode === 'calme' || !this.frise.aRiviere, reste = c.h - this.temps;
    const suit = amont.mode === 'pluie' && p.cumul > 0, aire = m ? km2(m.surface) : '';
    const base = !m ? '' : m.tronque ? `${suit ? `La même pluie tombe sur ${aire} en amont, et plus loin` : `Bassin de plus de ${aire}`} : la vraie crue serait plus forte.` : `${suit ? `La même pluie tombe sur ${aire} en amont` : `Bassin de ${aire}`}. ${suit ? 'La' : 'L’eau la'} plus lointaine met ${delai(m.loin)} à arriver.`;
    $('bassin-phrase').textContent = this.enCours && !plate ? (reste > 0.05 ? `Le plus gros de la crue arrive dans ${delai(reste)}.` : 'Le plus gros est passé, la rivière redescend.') : base;
    $('grand-titre').textContent = this.nomRiviere() ?? ''; $('grand-phrase').textContent = `${base} Montrez un endroit pour voir le chemin de son eau.`;
    $('bassin-canevas').setAttribute('aria-label', `Carte du bassin. ${base}`);
    $('heure-aide').textContent = this.phase === 'joue' && this.allure > 0 ? `1 s = ${this.allure >= 1 ? `${nombre(this.allure, 1)} h` : `${nombre(this.allure * 60, this.allure < 0.05 ? 1 : 0)} min`}` : this.f && !this.enCours ? `sur ${nombre(this.f.duree)} h` : this.phase === 'pause' ? 'en pause' : this.phase === 'fini' ? 'terminé' : '';
    const r = $('resume'), e = this.essai, i = e.t.length - 1;
    r.hidden = !this.terrain;
    r.textContent = document.body.dataset.onglet === 'resultat' && i >= 0 ? `${surface(e.surface[i]).join(' ')} · ${nombre(e.batiments[i])} bâtiment${e.batiments[i] > 1 ? 's' : ''} · ${metres(e.hauteur[i]).join(' ')}` : `${nombre(p.cumul)} mm en ${delai(p.duree)} · ${amont.mode === 'pluie' ? 'la rivière suit' : amont.mode === 'calme' ? 'rivière calme' : `crue de ${debit(amont.pointe)}`}`;
  }

  private chiffres() {
    const e = this.essai, i = e.t.length - 1, a = this.avant, poser = (id: string, v: [string, string]) => $(`r-${id}`).replaceChildren(v[0], el('small', '', v[1]));
    poser('surface', i < 0 ? ['0', 'ha'] : surface(e.surface[i])); poser('batiments', [nombre(i < 0 ? 0 : e.batiments[i]), '']); poser('hauteur', i < 0 ? ['0', 'cm'] : metres(e.hauteur[i]));
    // L'essai d'avant, lu à la même heure : comparer deux maximums pris à des heures différentes tromperait. S'il s'est arrêté avant, on se tait.
    let k = -1; if (a && i >= 0 && e.t[i] <= a.t[a.t.length - 1] + (this.f?.duree ?? 0) * 0.03) { let b = 0, c = a.t.length - 1; while (b < c) { const d = (b + c + 1) >> 1; if (a.t[d] <= e.t[i]) b = d; else c = d - 1; } k = b; }
    const dit = (id: string, t: string) => ($(`a-${id}`).textContent = k < 0 ? '' : `avant : ${t}`);
    dit('surface', k < 0 ? '' : surface(a!.surface[k]).join(' ')); dit('batiments', k < 0 ? '' : nombre(a!.batiments[k])); dit('hauteur', k < 0 ? '' : metres(a!.hauteur[k]).join(' '));
    this.dire();
  }

  /** Les trois averses, dessinées comme dans la frise : des barres qui tombent. */
  private dessinerFormes() {
    const F: Record<FormePluie, number[]> = { orage: [0.12, 0.3, 1, 0.72, 0.42, 0.26, 0.16, 0.1], cevenol: [0.3, 0.62, 0.36, 0.5, 1, 0.55, 0.8, 0.3], continue: [0.42, 0.5, 0.54, 0.55, 0.55, 0.54, 0.5, 0.42] };
    document.querySelectorAll<HTMLButtonElement>('#formes button').forEach((b) => { const o = toile(b.querySelector('canvas')!); if (!o) return; o.x.fillStyle = b.getAttribute('aria-pressed') === 'true' ? T.pluie : T.sombre; F[b.dataset.forme as FormePluie].forEach((v, i) => o.x.fillRect(i * (o.w / 8) + 1, 0, o.w / 8 - 2, v * o.h)); });
  }

  // ================================================================ la carte et les fenêtres

  private montrerVue(v: Vue, tais = false) {
    this.vue = v; presser($('vues'), 'vue', v);
    const l = this.legendesVues[v], c = $('legende');
    if (l.paliers) {
      const n = l.paliers.length, d = el('i', 'degrade'); d.style.background = `linear-gradient(90deg, ${l.paliers.map((p, i) => `${p.couleur} ${(i / (n - 1)) * 100}%`).join(', ')})`;
      c.replaceChildren(el('p', '', l.titre), d, el('ol', '', ...l.paliers.flatMap((p, i) => { if (!p.texte) return []; const li = el('li', '', p.texte, ...(p.mot ? [el('small', '', p.mot)] : [])); li.style.left = `${(i / (n - 1)) * 100}%`; if (i === 0) li.style.translate = '0'; if (i === n - 1) li.style.translate = '-100%'; return [li]; })));
      c.classList.toggle('mots', l.paliers.some((p) => p.mot));
    } else c.replaceChildren(...(l.classes ?? []).map((k) => { const i = el('i'); i.style.background = k.couleur; return el('span', '', i, k.nom); }));
    c.classList.toggle('classes', !l.paliers);
    if (!tais) this.a.vue(v);
  }
  private prendre(o: Outil) {
    if (o === this.outil) return;
    this.outil = o; presser($('outils'), 'outil', o); this.a.outil(o);
    if (o === 'sonde') this.consigne(null);
    else { this.sonde(null); this.consigne(`Touchez la carte pour tracer ${o === 'digue' ? 'la digue' : 'le fossé'}, point après point.`, { nom: 'Terminer', faire: () => this.prendre('sonde') }); }
  }
  /** L'étiquette suit le point quand la carte bouge ; sans carte, elle se pose au milieu. */
  private placerSonde() {
    const c = $('sonde'); if (c.hidden) return;
    const r = $('carte').getBoundingClientRect(), p = this.map && this.pointSonde ? this.map.project(this.pointSonde) : [r.width / 2, r.height / 2];
    c.style.visibility = p && p[0] > 0 && p[1] > 0 && p[0] < r.width && p[1] < r.height ? '' : 'hidden';
    if (p) c.style.transform = `translate(${Math.round(r.left + p[0])}px, ${Math.round(r.top + p[1])}px) translate(-50%, calc(-100% - 12px))`;
  }
  private onglet(o: 'regler' | 'resultat') {
    document.body.dataset.onglet = o;
    document.querySelectorAll<HTMLButtonElement>('.onglets [data-onglet]').forEach((b) => { const v = b.dataset.onglet === o; b.setAttribute('aria-selected', String(v)); b.tabIndex = v ? 0 : -1; });
    $('regler').hidden = o !== 'regler'; $('resultat').hidden = o !== 'resultat';
    document.querySelector(`[data-place="${o}"]`)!.append($('bassin'));
    this.petite.dessiner(); this.dessinerFormes(); this.dire();
  }
  private fermerMenus() { for (const id of ['lieux', 'affichage']) { $(`${id}-liste`).hidden = true; $(`${id}-bouton`).setAttribute('aria-expanded', 'false'); } }

  /** Espace : lancer ou pause. R : recommencer. 1 à 4 : les vues. Échap : poser l'outil. */
  private touche(e: KeyboardEvent) {
    const c = e.target as Element;
    if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]') || c.closest?.('input:not([type="range"]):not([type="checkbox"]), textarea')) return;
    if (e.key === ' ' && !c.closest?.('button, summary, input, a')) { e.preventDefault(); if (!$<HTMLButtonElement>('lire').disabled) this.basculer(); }
    else if (e.key === 'r' && this.enCours) this.lancer();
    else if (/^[1-4]$/.test(e.key)) this.montrerVue((['eau', 'hauteur', 'vitesse', 'sol'] as const)[+e.key - 1]);
    else if (e.key === 'Escape') {
      const ouvert = document.querySelector('.deroulant [aria-expanded="true"]') as HTMLElement | null;
      if (ouvert) { this.fermerMenus(); ouvert.focus(); } else if (this.outil !== 'sonde') this.prendre('sonde'); else this.sonde(null);
    }
  }
}
