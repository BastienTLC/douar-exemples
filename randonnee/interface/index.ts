// L'interface de « Randonnée » : la carte est l'application, l'interface tient au bord. Deux moments. PRÉPARER : la
// recherche en haut, une feuille que le pouce tire (un panneau à gauche sur ordinateur, avec le profil sous la carte).
// MARCHER : quatre grands nombres, et le panneau jaune du prochain but. « M'abriter » et « SOS » ne quittent jamais
// l'écran. Un seul écran à la fois dans la feuille ; `pile` dit d'où l'on vient. La page appelle `vue` à chaque image.
import type { Actions, Couverture, Interface, Lieu, Mode, Services, V2 } from '../types';
import { ecranPanne } from './annonces';
import type { Contexte, Ecran, Etat, Vue } from './contexte';
import { Attente, LectureContinue, Messages, Panneau } from './direct';
import { attribut, h, memoire, texte } from './dom';
import { bureau, Feuille, large, type Cran } from './feuille';
import { DEFAUT } from './noms';
import { picto } from './pictos';
import { Profil } from './profil';
import { brancherClavier, brancherDepot } from './raccourcis';
import { Recherche } from './recherche';
import { creerRetour } from './retour';
import { abris } from './vues/abris';
import { accueil } from './vues/accueil';
import { calques } from './vues/calques';
import { gps, survol } from './vues/gps';
import { itineraire } from './vues/itineraire';
import { lieu } from './vues/lieu';
import { bilan, marche } from './vues/marche';
import { parcours } from './vues/parcours';
import { DIN, reglages } from './vues/reglages';
import { LegendeCarte } from './calque';
import { traceur } from './vues/traceur';
import { urgence } from './vues/urgence';

export { annoncer, PANNES } from './annonces';
export { definirPalette, definirPictos } from './pictos';
import { pleinJour } from './nombres';
export { pleinJour } from './nombres';
export { definirPentes } from './profil';
/** La carte choisie la dernière fois sur cet appareil ; null à la première visite. */
export const modeGarde = () => memoire.lire<Mode | null>('mode', null);

const VUES: Record<Ecran, (c: Contexte) => Vue> = { accueil, parcours, lieu, itineraire, calques, abris, urgence, reglages, gps, traceur, marche, bilan, survol };

/** `depart` en plus du contrat : l'heure de départ choisie, que `instant` (la lumière montrée) ne change pas toujours. */
export function creerInterface(actions: Actions, services: Services): Interface & { readonly depart: Date } {
  const racine = document.getElementById('interface') ?? document.body.appendChild(h('div', { id: 'interface' })), corps = document.body, garde = memoire.lire;
  const demain = new Date(); if (demain.getHours() >= 10) demain.setDate(demain.getDate() + 1); demain.setHours(8, 0, 0, 0);
  const etat: Etat = {
    mode: 'simple', options: [], parcours: null, mesure: null, autour: null, garde: false, onglet: 'chemin', heures: 6, etapes: null, lieu: null, itineraire: null, traceur: null, mesureTrace: null,
    position: null, gps: 'eteint', suivi: false, guidage: null, sortie: null, survol: { actif: false, abscisse: 0 }, centre: null, cap: 0, lecture: null, enLigne: services.terrain.enLigne !== false,
    depart: demain, lumiere: pleinJour(new Date()), rythme: { ...DIN, ...garde('rythme', {}) }, familles: garde('familles', DEFAUT), gr: garde('gr', true), alerte: services.terrain.alerte !== false, eveil: false,
  };
  let pile: Ecran[] = ['accueil'], vue: Vue = { titre: '', corps: [] }, interne = false, demande = false, refaisant = false, batterieDite = false;

  // ---------------------------------------------------------------- ce qui flotte sur la carte
  const aiguille = h('span.aiguille', { 'aria-hidden': 'true' }), bGps = h('button.outil.outil--gps', { onclick: () => toucherGps() }, picto('ici')), bCalques = h('button.outil', { 'aria-label': 'Carte et calques', title: 'Carte et calques (C)', onclick: () => (sommet() === 'calques' ? c.retour() : c.aller('calques')) }, picto('calques'));
  const colonne = h('div.colonne', { role: 'group', 'aria-label': 'Carte' }, bCalques, h('button.outil', { 'aria-label': 'Boussole : nord en haut', title: 'Nord en haut (N)', onclick: () => actions.boussole() }, aiguille), bGps);
  const secours = h('div.secours', { role: 'group', 'aria-label': 'Secours' }, h('button.outil.outil--sos', { 'aria-label': 'Urgence : appeler, dicter ma position', onclick: () => c.aller('urgence', 2) }, 'SOS'), h('button.outil.outil--abri', { title: 'Où m’abriter ? (A)', onclick: () => c.aller('abris') }, picto('toit'), h('span', null, 'M’abriter')));
  const credit = h('button.credit', { onclick: () => c.aller('reglages', 2) }, 'IGN, © OpenStreetMap, refuges.info');
  const panneau = new Panneau(), lecture = new LectureContinue(), mesure = new LegendeCarte(() => couvrir()), messages = new Messages(), attente = new Attente(), dock = h('section.dock', { 'aria-label': 'Profil', hidden: true });
  const feuille = new Feuille([colonne, secours, credit]);
  const profil = new Profil((a) => actions.curseur(a), (l) => c.choisirLieu(l));
  const choisir = h('input', { type: 'file', hidden: true, tabindex: -1, 'aria-label': 'Fichier GPX, KML ou GeoJSON', accept: matchMedia('(pointer: fine)').matches ? '.gpx,.kml,.geojson,.json' : null, onchange: () => { const f = choisir.files?.[0]; if (f) ouvrir(f); choisir.value = ''; } });
  const ouvrir = (f: File) => void c.tenter(() => actions.ouvrirFichier(f), `« ${f.name} » ne s’est pas ouvert.`);

  // ---------------------------------------------------------------- la feuille
  const titre = h('h1', { tabindex: -1 }), sous = h('p.quand-ouvert'), replie = h('p.quand-replie'), titres = h('div.feuille__titres', null, titre, sous, replie), sommet = () => pile[pile.length - 1];
  const fond = (): Ecran => (etat.survol.actif ? 'survol' : etat.traceur ? 'traceur' : etat.guidage || (etat.sortie && !etat.sortie.fin) ? 'marche' : etat.parcours ? 'parcours' : 'accueil');
  feuille.entete.addEventListener('click', (e) => { if (feuille.cran === 0 && !(e.target as Element).closest('button,input,a,[data-glisse]')) feuille.aller(1); });
  function peindre(cran?: Cran) {
    const e = sommet(), pris = refaisant, dedans = feuille.racine.contains(document.activeElement), place = feuille.corps.scrollTop; vue = VUES[e](c); texte(titre, vue.titre); titre.title = vue.titre; texte(sous, vue.sous ?? ''); texte(replie, vue.replie ?? vue.sous ?? ''); if (!vue.tete) titres.prepend(titre);
    const ferme = e === 'parcours' || pile.length > 1 ? h('button.rond', { 'aria-label': e === 'parcours' ? 'Fermer le parcours' : 'Fermer', onclick: () => (e === 'parcours' && pile.length === 1 ? actions.fermerParcours() : c.retour()) }, picto('fermer')) : null;
    titre.className = vue.tete ? 'sr' : ''; feuille.entete.replaceChildren(...(vue.tete ? [...(e === 'survol' ? [] : [titre]), ...vue.tete] : [vue.repere, titres, vue.sansRetour ? null : ferme]).filter((x): x is HTMLElement => !!x));
    feuille.racine.dataset.ecran = corps.dataset.ecran = e; feuille.remplir(...vue.corps.filter((x) => x !== profil.racine || !bureau.matches)); ranger();
    if (pris) feuille.corps.scrollTop = place; else { const v = cran ?? vue.cran ?? 1; feuille.aller(large.matches && !v ? 1 : v); if (dedans && !vue.tete) titre.focus({ preventScroll: true }); }
    bCalques.setAttribute('aria-pressed', String(e === 'calques'));
  }
  /** Sur ordinateur, le profil vit sous la carte, quel que soit l'écran ouvert. */
  function ranger() { const la = bureau.matches && !!(etat.parcours || etat.traceur?.parcours); if (la && profil.racine.parentNode !== dock) dock.replaceChildren(profil.racine); if (dock.hidden === la) { dock.hidden = !la; corps.toggleAttribute('data-dock', la); } couvrir(); }
  const lacher = () => { if (!etat.lieu && !etat.itineraire) return; etat.lieu = null; etat.itineraire = null; interne = true; actions.choisirLieu(null); interne = false; };
  const c: Contexte = {
    actions, services, etat, profil,
    aller(e, cran) { recherche.fermer(); if (e !== 'lieu' && e !== 'itineraire' && (sommet() === 'lieu' || sommet() === 'itineraire')) { pile.pop(); lacher(); } if (sommet() !== e) pile = [...pile.filter((x) => x !== e), e]; peindre(cran); },
    retour() { if (pile.length < 2) return; const e = pile.pop(); if (e === 'lieu' || e === 'itineraire') lacher(); peindre(); },
    base(cran) { pile = [fond()]; lacher(); peindre(cran); },
    refaire(e) {
      if (e && sommet() !== e) return;
      // Au clavier, ce qu'on vient de toucher garde le focus : même rang dans l'écran reconstruit.
      const l = () => [...feuille.corps.querySelectorAll<HTMLElement>('button,input,select,a')], i = l().indexOf(document.activeElement as HTMLElement); refaisant = true; peindre(); refaisant = false; if (i >= 0) l()[i]?.focus({ preventScroll: true });
    },
    dire: (t, s) => messages.dire(t, s),
    async tenter(f, siRate) { try { await f(); return true; } catch (x) { console.error(x); const m = x instanceof Error && x.name === 'Error' ? x.message : ''; if (!(x instanceof DOMException && x.name === 'AbortError')) messages.dire(!etat.enLigne ? `${siRate} Vous êtes sans réseau.` : m || siRate, 'erreur'); return false; } },
    choisirLieu(l) { montrerLieu(l); interne = true; actions.choisirLieu(l); interne = false; },
    ouvrirFichier: () => choisir.click(),
    partir() { demande = true; actions.gps(true); actions.suivre(true); actions.guider(true); services.terrain.enregistrer('demarrer'); pile = ['marche']; peindre(0); },
    arreter() { const s = etat.sortie; if (s && !s.fin) services.terrain.enregistrer('finir'); actions.guider(false); actions.suivre(false); actions.gps(false); services.terrain.eveil(false); etat.eveil = false; etat.guidage = null; panneau.montrer(etat, ''); profil.avance(null); pile = [etat.parcours ? 'parcours' : 'accueil', ...(s ? (['bilan'] as const) : [])]; peindre(); },
    regler(cle, v) {
      const o = etat.options.find((x) => x.cle === cle); if (o) (o as { valeur: typeof v }).valeur = v; actions.option(cle, v);
      // Le secteur part avec les deux bords affichés : la carte garde le sien de côté quand « Tous » est choisi.
      if (cle === 'secteurDe' && v !== 'tous') { const a = etat.options.find((x) => x.cle === 'secteurA'); if (a) actions.option('secteurA', a.valeur); }
      mesure.montrer(etat.options); if (cle === 'calque' || cle === 'secteurDe' || cle === 'filtrer') c.refaire('calques');
    },
    partirA(d) { etat.depart = d; profil.partirA(d); c.eclairer(pleinJour(d)); c.refaire('parcours'); },
    eclairer(d) { etat.lumiere = d; actions.instant(d); },
    ici() { const p = etat.position; if (p) return { point: p.point, z: p.z, sur: true }; const x = etat.centre; return x ? { point: x, z: etat.lecture?.altitude ?? null, sur: false } : null; },
  };
  const recherche = new Recherche(c, () => retour.suivre()), depot = brancherDepot(ouvrir);
  racine.replaceChildren(lecture.mire, h('div.haut', null, recherche.racine, panneau.racine, lecture.racine, mesure.racine, attente.racine, messages.racine), credit, secours, colonne, dock, feuille.racine, choisir, depot);
  document.getElementById('amorce')?.remove(); feuille.surPose = () => couvrir(); addEventListener('resize', () => couvrir());
  bureau.addEventListener('change', () => { if (!bureau.matches) dock.replaceChildren(); c.refaire(); });

  function montrerLieu(l: Lieu) { etat.lieu = l; etat.itineraire = null; pile = [...pile.filter((x) => x !== 'lieu' && x !== 'itineraire'), 'lieu']; peindre(feuille.cran === 2 ? 1 : undefined); }

  // ---------------------------------------------------------------- reculer : Échap, le bouton Retour, le geste
  function reculer(): boolean {
    if (recherche.ouverte) recherche.fermer(); else if (pile.length > 1) c.retour(); else if (etat.survol.actif) actions.survoler(false); else if (etat.traceur) { if (etat.traceur.points.length < 2) actions.tracer(false); else messages.dire('Terminez le tracé, ou fermez-le avec la croix.'); }
    else if (sommet() === 'marche') { if (feuille.cran && !large.matches) feuille.aller(0); else messages.dire('Pour finir, touchez « Arrêter ».'); } else if (etat.parcours) actions.fermerParcours(); else return false; return true;
  }
  const retour = creerRetour(() => recherche.ouverte || pile.length > 1 || fond() !== 'accueil', reculer);
  new MutationObserver(retour.suivre).observe(corps, { attributes: true, attributeFilter: ['data-ecran'] });
  brancherClavier(c, () => recherche.champ.focus(), () => toucherGps(), reculer);

  // ---------------------------------------------------------------- le GPS
  function toucherGps() { if (etat.gps === 'eteint') { demande = true; actions.gps(true); actions.suivre(true); } else if (etat.gps === 'actif') actions.suivre(!etat.suivi); else if (etat.gps === 'cherche') { actions.suivre(false); actions.gps(false); } else c.aller('gps'); }
  let cleGps = '';
  function boutonGps() {
    const s = etat.suivi && etat.gps === 'actif', k = etat.gps + s; if (k === cleGps) return; cleGps = k; bGps.dataset.etat = etat.gps; bGps.replaceChildren(picto(etat.gps === 'refuse' || etat.gps === 'absent' ? 'interdit' : s ? 'suivi' : 'ici')); attribut(bGps, 'aria-pressed', String(s));
    const nom = { eteint: 'Ma position', cherche: 'Recherche de la position. Toucher pour arrêter', actif: s ? 'Ne plus me suivre' : 'Me suivre', refuse: 'Position refusée : que faire', absent: 'Pas de signal : que faire' }[etat.gps]; bGps.setAttribute('aria-label', nom); bGps.title = `${nom} (G)`;
  }
  /** En marche, batterie basse : la carte Éco, proposée une seule fois. */
  async function veiller() { if (batterieDite || etat.mode === 'eco' || fond() !== 'marche') return; const b = await services.terrain.batterie().catch(() => null); if (b && !b.charge && b.niveau <= 0.2 && !batterieDite) { batterieDite = true; messages.dire(`Batterie à ${Math.round(b.niveau * 100)} %. La carte Éco la ménage : bouton Carte, puis Éco.`); } }
  setInterval(() => void veiller(), 60_000);

  // ---------------------------------------------------------------- la place que l'on prend à la carte
  let couverture: Couverture = { haut: 0, bas: 0, gauche: 0, droite: 0 };
  function couvrir() {
    const f = feuille.racine.getBoundingClientRect(), L = large.matches, visibles = [recherche.racine, panneau.racine].map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0);
    const n: Couverture = { haut: L ? 0 : Math.round(Math.max(0, ...visibles.map((r) => r.bottom))), bas: Math.round(L ? (dock.hidden ? 0 : innerHeight - dock.getBoundingClientRect().top) : feuille.couvert), gauche: L ? Math.round(f.right) : 0, droite: 0 };
    if (n.haut === couverture.haut && n.bas === couverture.bas && n.gauche === couverture.gauche) return; couverture = n; ui.surCouverture?.(n);
  }
  const vivre = () => { if (sommet() === 'marche' || sommet() === 'urgence' || sommet() === 'traceur' || sommet() === 'survol') vue.vivre?.(); };
  const tracer = () => { const t = etat.traceur, p = t?.parcours ?? null; etat.mesureTrace = p ? services.parcours.mesurer(p, etat.rythme) : null; profil.lieux([]); profil.etapes(null); profil.donnees(p, etat.mesureTrace); };
  const montrerProfil = () => { profil.donnees(etat.parcours, etat.mesure); profil.partirA(etat.depart); profil.lieux(etat.autour?.lieux ?? []); profil.etapes(etat.etapes && etat.etapes.length > 1 ? etat.etapes : null); };

  let cap = NaN, haut = '';
  const ui: Interface & { readonly depart: Date } = {
    get depart() { return etat.depart; }, get couverture() { return couverture; }, surCouverture: null,
    chargement: (q, part) => attente.montrer(q, part),
    mode(m, options) {
      etat.mode = m; etat.options = options.map((o) => ({ ...o })); mesure.montrer(etat.options); document.documentElement.dataset.mode = m; memoire.ecrire('mode', m); teindre();
      lecture.montrer(m === 'pro' ? etat.lecture : null); profil.redessiner(); c.refaire('calques'); requestAnimationFrame(couvrir);
    },
    parcours(p, m) {
      const neuf = p?.id !== etat.parcours?.id; etat.parcours = p; etat.mesure = m; corps.toggleAttribute('data-parcours', !!p);
      if (neuf) { etat.autour = null; etat.etapes = null; etat.onglet = 'chemin'; etat.garde = false; if (p) services.parcours.gardes().then((l) => { if (etat.parcours?.id === p.id && l.some((x) => x.id === p.id)) { etat.garde = true; c.refaire('parcours'); } }).catch(() => {}); }
      if (!etat.traceur) montrerProfil(); if (neuf || (!p && sommet() === 'parcours')) c.base(); else c.refaire('parcours');
    },
    autour(a) { etat.autour = a; if (!etat.traceur) profil.lieux(a?.lieux ?? []); c.refaire('parcours'); vivre(); },
    lieu(l) { if (interne || l?.id === etat.lieu?.id) return; if (l) montrerLieu(l); else { etat.lieu = null; if (sommet() === 'lieu') { pile.pop(); peindre(); } } },
    itineraire(i) { if (interne || i?.id === etat.itineraire?.id) return; etat.itineraire = i; if (i) { etat.lieu = null; pile = [...pile.filter((x) => x !== 'lieu' && x !== 'itineraire'), 'itineraire']; peindre(); } else if (sommet() === 'itineraire') { pile.pop(); peindre(); } },
    traceur(t) {
      const debut = !!t !== !!etat.traceur, dessin = !!t?.parcours; etat.traceur = t; if (t) tracer(); else { etat.mesureTrace = null; if (debut) montrerProfil(); }
      if (debut) c.base(); else if (sommet() === 'traceur') { vue.vivre?.(); if (dessin !== corps.hasAttribute('data-trace')) c.refaire('traceur'); else ranger(); } corps.toggleAttribute('data-trace', dessin);
    },
    position(p, e) {
      const change = e !== etat.gps; etat.position = p; etat.gps = e; boutonGps(); panneau.montrer(etat, haut); vivre(); if (!change) return;
      // L'explication ne s'ouvre que si l'on vient de demander sa position, jamais seule au milieu d'autre chose.
      if (demande && (e === 'refuse' || e === 'absent') && sommet() !== 'urgence') c.aller('gps'); else if (e === 'actif' && sommet() === 'gps') c.retour(); else if (e === 'actif' && sommet() === 'abris') c.refaire(); if (e !== 'cherche') demande = false;
    },
    suivi(oui) { etat.suivi = oui; boutonGps(); },
    guidage(g) {
      const debut = !!g !== !!etat.guidage; etat.guidage = g; if (debut) { haut = etat.parcours ? `Fin : ${etat.parcours.nom}` : 'Fin du parcours'; if (g ? sommet() !== 'marche' : pile[0] === 'marche') c.base(); } panneau.montrer(etat, haut); vivre(); if (debut) couvrir();
    },
    sortie(s) { const debut = !!s && !s.fin && !(etat.sortie && !etat.sortie.fin); etat.sortie = s; if (debut && pile[0] !== 'marche') c.base(); else vivre(); },
    survol(oui, abscisse = 0) { const s = etat.survol, change = s.actif !== oui; s.actif = oui; s.abscisse = abscisse; if (change) c.base(oui ? 0 : undefined); else vivre(); profil.curseur(oui ? abscisse : null); },
    curseur: (a) => profil.curseur(a),
    vue(g, centre: V2, l) {
      etat.centre = centre; const v = Math.round(g); if (v !== cap) { cap = etat.cap = v; aiguille.style.transform = `rotate(${-v}deg)`; if (etat.guidage?.horsTrace) panneau.montrer(etat, haut); }
      if (l !== etat.lecture) { etat.lecture = l; if (etat.mode === 'pro') lecture.montrer(l); }
    },
    reseau(oui) { if (oui === etat.enLigne && corps.hasAttribute('data-hors') !== oui) return; etat.enLigne = oui; corps.toggleAttribute('data-hors', !oui); },
    message: (t, s) => messages.dire(t, s),
    panne(t, x) { attente.montrer(null); corps.dataset.panne = ''; racine.querySelector('.panne')?.remove(); const p = ecranPanne(t, x, () => c.aller('urgence', 2)); racine.prepend(p); p.querySelector('h1')!.focus(); },
  };
  // La page change `data-mode` et `data-teinte` elle-même : la barre du navigateur et le profil suivent.
  function teindre() { const f = getComputedStyle(document.documentElement).getPropertyValue('--fond').trim(); for (const x of document.querySelectorAll('meta[name=theme-color]')) x.setAttribute('content', f); profil.redessiner(); }
  new MutationObserver(teindre).observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode', 'data-teinte'] });
  document.documentElement.dataset.mode ??= 'simple'; boutonGps(); corps.toggleAttribute('data-hors', !etat.enLigne); peindre();
  // Les préférences de cet appareil, dites à la page une fois qu'elle a reçu son interface.
  setTimeout(() => { if (Object.keys(garde('rythme', {})).length) actions.rythme({ ...etat.rythme }); actions.familles(etat.familles); actions.gr(etat.gr); });
  return ui;
}
