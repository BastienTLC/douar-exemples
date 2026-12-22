// Le vol simulé : un drone qui suit sa trajectoire avec sa physique, le vent, sa batterie, et un pilote
// automatique qui réagit à ce que voit le LiDAR embarqué. Rien ici ne touche au DOM ni au GPU.

import { distance, hauteur } from '../monde/grille';
import type { Contraintes, EtatVol, FicheDrone, ModeVol, Monde, RetourLidar, Rotor, Trajectoire, V3 } from '../types';
import { puissance, RESERVE } from './energie';
import { bouclier, Memoire, pente, type Menace } from './evitement';
import { borne, Corps, type Ordre, RAD, tourner } from './physique';
import { altitudeRetour, Carotte, Chemin, type Etape, libre, terrain, tracer, ventMoyen, vitesseTenue } from './pilote';

export { tracer, type Etape } from './pilote';

export interface OptionsVol {
  fiche: FicheDrone; rotors: Rotor[]; monde: Monde; contraintes: Contraintes;
  /** Hauteur du centre de gravité au-dessus des patins (m) ; la moitié de la hauteur de la fiche par défaut. */
  pied?: number;
}
export interface Evenement { t: number; texte: string; niveau: 'info' | 'attention' | 'alerte' }
export interface Manettes { avant: number; droite: number; haut: number; lacet: number }

const PAS = 1 / 120, metres = (v: number) => `${v < 10 ? v.toFixed(1).replace('.', ',') : Math.round(v)} m`;

export class Vol {
  /** L'état courant. Le même objet est mis à jour à chaque appel : copier ce que l'on veut garder. */
  readonly etat: EtatVol;
  readonly journal: { t: number[]; p: number[]; v: number[]; batterie: number[]; degagement: number[] } = { t: [], p: [], v: [], batterie: [], degagement: [] };
  surObstacle: ((inconnus: V3[], s: number) => void) | null = null;
  surEvenement: ((e: Evenement) => void) | null = null;

  private readonly f: FicheDrone; private readonly monde: Monde; private readonly c: Contraintes;
  private readonly corps: Corps; private readonly memoire = new Memoire();
  private readonly ordre: Ordre = { a: [0, 0, 0], cap: 0, aile: false, moteurs: false };
  private readonly a: number; private readonly tau: number; private readonly rMin: number;
  private carotte: Carotte | null = null; private _trajectoire: Trajectoire | null = null;
  private phase: 'sol' | 'lancement' | 'vol' = 'sol';
  private enPause = false; private pilotage: Manettes | null = null; private ancre: V3 | null = null; private vM: V3 = [0, 0, 0];
  private retour = false; private urgence = false; private secours = false; private fini = false; private annonce30 = false;
  private evite = false; private depuisRoute = 0; private barrage = Infinity; private rayonRoute = 0;
  /** Là où la route frôle le plus les inconnus : au-delà, l'obstacle est dépassé. */
  private passage = { d: Infinity, s: 0 };
  private demande: { t: number; mur: number; n: number } | null = null;
  private secteurs: { p: V3; t: number }[] = []; private menaces: Menace[] = [];
  private capV = 0; private dCap = 0; private nacelle = 0; private corrige = 0;
  private horloge = { route: 0, energie: 0, journal: 0, contact: -99, appel: -99, annonce: -99, croisiere: false, aile: -99, peine: 0, trame: 0, tick: 0 };

  constructor(o: OptionsVol) {
    this.f = o.fiche; this.monde = o.monde; this.c = o.contraintes;
    this.corps = new Corps(o.fiche, o.rotors, o.monde, o.contraintes, o.pied ?? o.fiche.hauteur / 2);
    this.a = Math.max(1, Math.min(o.fiche.accelMax, this.corps.aMax));
    this.tau = 1.7 / this.corps.vivacite + 0.06;
    this.rMin = o.fiche.envergure / 2 + 0.8;
    this.rayonRoute = Math.max(this.rMin, 0.8 * o.contraintes.marge);
    const [x, y] = o.contraintes.depart;
    this.corps.poser([x, y, hauteur(o.monde.grille, o.monde.sol, x, y) + this.corps.pied], 0);
    this.etat = { t: 0, p: [...this.corps.p], v: [0, 0, 0], cap: 0, tangage: 0, roulis: 0, nacelle: 0, regimes: this.corps.regimes, wh: 0, batterie: 1, puissance: 0, vent: [0, 0, 0], mode: 'pret', s: 0, ecart: 0 };
  }

  get trajectoire() { return this._trajectoire; }
  /** Vrai dès que le drone rentre, de lui-même ou sur ordre : un nouveau calcul doit viser le départ. */
  get enRetour() { return this.retour; }
  /** Part de la masse portée par l'aile (VTOL), 0 à 1. */
  get portee() { return this.corps.portee; }

  private dire(texte: string, niveau: Evenement['niveau'] = 'info') { this.surEvenement?.({ t: this.etat.t, texte, niveau }); }
  /** Distance à tout ce qui est connu : la carte, et ce que le LiDAR a découvert. */
  private voir = (p: V3) => Math.min(distance(this.monde.grille, p), this.memoire.distance(p));

  suivre(t: Trajectoire) {
    if (!t.points.length) return;
    this._trajectoire = t;
    if (this.phase === 'sol') {
      // Au sol, le drone est posé au départ de la mission, prêt.
      const p = t.points[0].p, z = Math.max(this.solSous(p[0], p[1]), p[2] - hauteur(this.monde.grille, this.monde.sol, p[0], p[1]) < 3 ? p[2] : -1e9);
      this.corps.poser([p[0], p[1], z + this.corps.pied], t.points[0].cap * RAD);
      this.capV = this.corps.cap; this.nacelle = t.points[0].nacelle;
      this.carotte = new Carotte(new Chemin(t, this.f, 0.5 * this.a, this.bas(), 3), 0);
      this.retour = this.urgence = this.secours = this.fini = this.enPause = this.evite = false; this.demande = null; this.barrage = Infinity;
      this.etat.mode = 'pret'; this.ecrire();
      return;
    }
    const encore = t.points.some((q) => q.phase === 'mission' || q.phase === 'transit');
    if (encore && !this.urgence) this.retour = false;
    this.emprunter(t);
    if (this.evite && !this.demande && this.etat.t - this.horloge.annonce < 5) {
      const e = this.passage.d;
      this.horloge.annonce = -99;
      if (e > this.rMin) this.dire(e < 60 ? `Nouvelle route, je passe à ${metres(e)} de l’obstacle` : 'Nouvelle route, je repars');
    }
  }

  /** Prend une route en vol, sans à-coup : la carotte part de la position et de la vitesse du drone. */
  private emprunter(t: Trajectoire) {
    const p = this.bas();
    let ch = new Chemin(t, this.f, 0.5 * this.a, null), s = ch.proche(p, 0, Math.min(ch.longueur, 80));
    if (s.ecart > 8) s = ch.proche(p);
    if (s.ecart > 8) { ch = new Chemin(t, this.f, 0.5 * this.a, p); s = { s: 0, ecart: 0 }; }
    this.carotte = new Carotte(ch, s.s);
    this.carotte.raccorder(p, this.corps.v, this.a);
    this.demande = null; this.barrage = Infinity; this.fini = false; this.depuisRoute = 0;
    // Le planificateur mesure ses marges sur des voxels : on accepte la sienne, à un plancher près, sinon on
    // lui redemanderait sans fin la même route.
    this.passage = this.memoire.ecart(ch, s.s, s.s + 200);
    this.rayonRoute = borne(this.passage.d - 0.4, this.rMin + 0.4, Math.max(this.rMin + 0.4, 0.8 * this.c.marge));
    this.verifierRoute();
  }

  demarrer() {
    if (this.phase !== 'sol') { this.reprendre(); return; }
    if (!this.carotte) { this.dire('Aucune trajectoire à suivre', 'attention'); return; }
    if (this.etat.mode === 'pose') { this.dire('Déjà posé : choisissez une nouvelle trajectoire', 'attention'); return; }
    this.phase = 'lancement'; this.enPause = false;
    if (this.c.vent.vitesse > this.f.ventMax) this.dire(`Vent de ${Math.round(this.c.vent.vitesse)} m/s, au-delà des ${Math.round(this.f.ventMax)} m/s admis par l’appareil`, 'alerte');
    const part = this._trajectoire!.energie / (this.f.batterie * this.etat.batterie || 1);
    if (part > 1 - RESERVE) this.dire(`Le plan demande ${Math.round(part * 100)} % de la batterie : je rentrerai avant la fin`, 'attention');
    this.dire('Moteurs en marche');
  }
  pause() { if (this.phase !== 'sol' && !this.enPause && !this.urgence) { this.enPause = true; this.dire('Pause, je tiens ma position'); } }
  reprendre() { if (this.enPause) { this.enPause = false; this.dire('Je reprends la mission'); } }

  rentrer() { if (this.phase === 'vol' && !this.retour) this.revenir('Retour au départ', 'info'); }
  poser() { if (this.phase === 'vol') this.descendre('Je me pose', 'info'); else if (this.phase === 'lancement') { this.phase = 'sol'; this.etat.mode = 'pret'; } }

  manuel(m: Manettes | null) {
    if (m) {
      if (!this.pilotage) { this.vM = [...this.corps.v]; this.ancre = null; this.dire('Commande manuelle'); if (this.phase === 'sol') this.phase = 'lancement'; }
      const k = (v: number) => borne(Number.isFinite(v) ? v : 0, -1, 1);
      this.pilotage = { avant: k(m.avant), droite: k(m.droite), haut: k(m.haut), lacet: k(m.lacet) };
      return;
    }
    if (!this.pilotage) return;
    this.pilotage = null;
    if (this.phase !== 'vol') return;
    this.capV = this.corps.cap;
    if (!this._trajectoire || !this.carotte) { this.enPause = true; return; }
    // Rejoindre la route au plus près devant soi, par une droite libre ; sinon le planificateur s'en charge.
    const c = this.carotte.chemin, p = this.bas(), q: V3 = [0, 0, 0], m0 = this.c.marge * 0.6, pres = c.proche(p, this.carotte.s);
    for (let d = 0; d < 200 && pres.s + d <= c.longueur; d += 5) {
      c.point(pres.s + d, q);
      if (!libre(this.voir, p, q, Math.min(m0, Math.max(0.5, this.voir(p) - 0.5)))) continue;
      const s = pres.s + d, k = new Carotte(c, s);
      k.raccorder(p, this.corps.v, this.a);
      this.carotte = k; this.demande = null; this.verifierRoute();
      this.dire('Le pilote automatique reprend la main');
      return;
    }
    this.dire('Je cherche comment rejoindre la route', 'attention');
    this.demander(pres.s);
  }

  avancer(dt: number, lidar: RetourLidar | null): EtatVol {
    if (!(dt > 0)) return this.etat;
    dt = Math.min(dt, 4);
    this.horloge.trame = dt;
    if (lidar) this.recevoir(lidar);
    if (this.phase === 'sol' && this.etat.mode !== 'pose') { this.corps.pas(Math.min(dt, PAS), { ...this.ordre, moteurs: false }, this.solSous(this.corps.p[0], this.corps.p[1])); this.ecrire(); return this.etat; }
    // Toujours un nombre entier de pas, tous égaux et d'au plus 1/120 s : l'image tombe juste sur l'état.
    const n = Math.ceil(dt / PAS - 1e-6), h = dt / n;
    for (let i = 0; i < n; i++) this.pas(h);
    this.ecrire();
    return this.etat;
  }

  // ---------------------------------------------------------------- un pas

  private pas(h: number) {
    const e = this.etat, k = this.corps, H = this.horloge;
    if (this.phase === 'sol') { this.ordre.moteurs = false; k.pas(h, this.ordre, this.solSous(k.p[0], k.p[1])); e.puissance = 0; return; }
    e.t += h;
    if (this.phase === 'lancement') {
      this.ordre.moteurs = true; this.ordre.a.fill(0); this.ordre.cap = this.capV = k.cap;
      if (k.lance >= 1 && !this.enPause) { this.phase = 'vol'; if (!this.pilotage) this.dire('Décollage'); }
    } else if (H.tick++ % 2 === 0) this.piloter(h * 2);
    const zSol = this.solSous(k.p[0], k.p[1]), vAvant = k.v[2];
    k.pas(h, this.ordre, zSol);
    // --- la batterie
    const P = k.auSol ? 0.06 * this.f.puissanceStationnaire * k.lance : this.watts();
    e.puissance += (P - e.puissance) * Math.min(1, h / 0.2);
    e.wh += (P * h) / 3600; e.batterie = borne(1 - e.wh / this.f.batterie, 0, 1);
    if (this.phase === 'vol') {
      const pose = this.pilotage ? this.pilotage.haut <= 0.05 && vAvant < 0.05 : !!this.carotte?.chemin.pose && this.carotte.ici.phase === 'atterrissage';
      if (k.auSol && pose && (!this.pilotage || this.pilotage.haut < 0)) this.toucher();
      if (e.t >= H.route) { H.route = e.t + 0.1; this.verifierRoute(); }
      if (e.t >= H.energie) { H.energie = e.t + 1; this.surveillerBatterie(); this.memoire.nettoyer(e.t, this.monde.grille); }
    }
    if (e.t >= H.journal) {
      H.journal = e.t + 0.2;
      const j = this.journal, p = k.p;
      j.t.push(e.t); j.p.push(p[0], p[1], p[2]); j.v.push(Math.hypot(k.v[0], k.v[1], k.v[2])); j.batterie.push(e.batterie); j.degagement.push(Math.min(63.75, this.voir(p)));
    }
  }

  private watts() {
    const f = this.f, k = this.corps, v = k.vAir, m = k.v[2];
    if (!k.vtol) return puissance(f, v, m);
    // Pendant la transition, l'aile et les rotors se partagent le poids : la puissance aussi.
    const aile = puissance(f, Math.max(v, f.vitesseMin), m), rotors = puissance({ ...f, vitesseMin: 0 }, Math.min(v, f.vitesseMin), m);
    return rotors + (aile - rotors) * k.portee;
  }

  /** Altitude où poser les patins : le sol, ou le plateau (toit) d'où part et où finit la trajectoire. */
  private solSous(x: number, y: number) {
    let z = hauteur(this.monde.grille, this.monde.sol, x, y);
    const q = this._trajectoire?.points;
    if (q?.length) for (const r of [q[0], q[q.length - 1]]) {
      const dz = r.p[2] - z;
      if (dz > 0.3 && Math.abs(r.p[0] - x) < 3 && Math.abs(r.p[1] - y) < 3 && (r.phase === 'decollage' || r.phase === 'atterrissage')) z = Math.min(r.p[2], z + dz);
    }
    return z;
  }

  private toucher() {
    const q = !this.pilotage && this.carotte?.chemin.pose ? this._trajectoire!.points[this._trajectoire!.points.length - 1].p : null, p = this.corps.p;
    this.phase = 'sol'; this.etat.mode = 'pose'; this.pilotage = null; this.evite = false; this.enPause = false;
    this.dire(q ? `Posé à ${metres(Math.hypot(p[0] - q[0], p[1] - q[1]))} du point prévu, batterie ${Math.round(this.etat.batterie * 100)} %` : `Posé, batterie ${Math.round(this.etat.batterie * 100)} %`);
  }

  // ---------------------------------------------------------------- le pilote (60 fois par seconde)

  private piloter(h: number) {
    const k = this.corps, p = k.p, v = k.v, c = this.carotte, f = this.f, o = this.ordre, aile = k.portee;
    o.moteurs = true;
    const kv = 0.32 * k.vivacite * (1 - 0.6 * aile), kp = 0.45 * kv, vc: V3 = [0, 0, 0];
    let elan: V3 | null = null, capC = this.capV, nac = this.nacelle;
    if (this.pilotage || !c) {
      const m = this.pilotage ?? { avant: 0, droite: 0, haut: 0, lacet: 0 };
      // Sur les rotors, un VTOL reste sous sa vitesse de transition : la main ne passe pas sur l'aile.
      const vM = k.vtol ? 0.55 * f.vitesseMin : Math.min(f.vitesseMax, Math.max(12, f.vitesseCroisiere)), sc = Math.sin(k.cap), cc = Math.cos(k.cap);
      const but: V3 = [(m.avant * sc + m.droite * cc) * vM, (m.avant * cc - m.droite * sc) * vM, m.haut > 0 ? m.haut * f.monteeMax : m.haut * f.descenteMax];
      const haut = p[2] - k.pied - this.solSous(p[0], p[1]);
      if (but[2] < 0) but[2] = Math.max(but[2], -0.5 - 0.6 * Math.max(0, haut));
      if (but[2] > 0) but[2] = Math.min(but[2], Math.max(0, this.c.plafond - haut));
      const d = Math.hypot(but[0] - this.vM[0], but[1] - this.vM[1], but[2] - this.vM[2]), r = Math.min(1, (0.8 * this.a * h) / (d || 1));
      for (let i = 0; i < 3; i++) this.vM[i] += (but[i] - this.vM[i]) * r;
      if (Math.hypot(...but) < 0.05 && Math.hypot(...this.vM) < 0.2) this.ancre ??= [...p]; else this.ancre = null;
      for (let i = 0; i < 3; i++) vc[i] = this.vM[i] + (this.ancre ? borne(kp * (this.ancre[i] - p[i]), -2, 2) : 0);
      capC = this.capV + m.lacet * 0.5; o.aile = false;
    } else {
      // --- jusqu'où la carotte peut courir : pause, route coupée, vent de face.
      let cible = Infinity, mini = 0;
      if (this.enPause) cible = 0;
      if (this.barrage < Infinity) { const d = this.barrage - c.s - 1; cible = Math.min(cible, d <= 0 ? 0 : Math.sqrt(2 * 0.5 * this.a * d)); }
      const w = k.vent.moyen, T = c.ici.tan, wl = w[0] * T[0] + w[1] * T[1];
      cible = Math.min(cible, Math.max(0.6, vitesseTenue(f, w, wl)));
      if (this.pousse > 1.5) cible = Math.min(cible, 1.5);
      if (k.vtol) {
        const loin = c.chemin.lire(c.s + Math.max(6, c.v * 2.2), this.tmp).v, plan = Math.min(loin, cible), veut = Math.max(plan, plan - wl);
        o.aile = o.aile ? veut > 0.7 * f.vitesseMin : veut > 0.9 * f.vitesseMin;
        // Un avion tient sa vitesse air, pas sa vitesse sol : vent arrière, il va plus vite.
        if (o.aile && Math.min(loin, c.ici.v, cible) >= 0.95 * f.vitesseMin) mini = Math.min(f.vitesseMax + wl, wl + 1.12 * f.vitesseMin, c.ici.virage);
        this.annoncerAile();
      } else o.aile = false;
      const ici = c.ici, e: V3 = [ici.p[0] + c.decalage[0] - p[0], ici.p[1] + c.decalage[1] - p[1], ici.p[2] + c.decalage[2] + k.pied - p[2]];
      const retard = e[0] * T[0] + e[1] * T[1] + e[2] * T[2];
      const aP = k.vtol ? Math.min(3, 0.6 * f.accelMax) : 0.6 * this.a, aM = 0.75 * this.a;
      c.avancer(h, cible, retard, aP, aM, this.tau * (1 + aile), mini);
      // Le vent l'emporte malgré toute l'inclinaison : plus bas, il est moins fort.
      this.horloge.peine = !this.urgence && !k.auSol && Math.hypot(e[0], e[1]) > 12 && Math.hypot(...c.decalage) < 2 ? this.horloge.peine + h : 0;
      if (this.horloge.peine > 6) { this.urgence = true; this.descendre('Vent trop fort, je me pose', 'alerte'); return; }
      const q = c.ici;
      for (let i = 0; i < 3; i++) e[i] = q.p[i] + c.decalage[i] + (i === 2 ? k.pied : 0) - p[i];
      const l = Math.hypot(e[0], e[1], e[2]), m = Math.min(1, (0.3 * f.vitesseMax) / (kp * l + 1e-6));
      for (let i = 0; i < 3; i++) vc[i] = c.v * q.tan[i] + c.derive[i] + kp * e[i] * m;
      elan = c.elan; capC = q.cap; nac = q.nacelle;
      if (c.finie && c.chemin.pose) vc[2] -= 0.35;                // descendre encore, jusqu'au contact
      else if (c.finie && !this.fini) { this.fini = true; this.dire('Trajectoire terminée, j’attends en stationnaire'); }
    }
    this.corrige = this.proteger(vc);
    this.pousse += (this.corrige - this.pousse) * Math.min(1, h / 0.3);
    // Le bouclier a parlé : l'élan de la route ne compte plus.
    const g = elan ? borne(1 - this.corrige, 0, 1) : 0;
    // L'accélération change en un quart de seconde environ, pas d'un coup : le drone ne sursaute pas.
    const saut = (4 + 4 * borne(this.corrige, 0, 2)) * this.a * h;
    const vif = kv * (1 + (0.6 * aile) / (1 - 0.6 * aile) * borne(this.corrige, 0, 1));   // esquiver n'attend pas
    for (let i = 0; i < 3; i++) o.a[i] += borne(vif * (vc[i] - v[i]) + (elan ? elan[i] * g : 0) - o.a[i], -saut, saut);
    // --- cap et nacelle : amortis, vitesses de rotation bornées.
    const tx = borne(tourner(capC - this.capV) * 2.2, -1.5, 1.5);
    this.dCap += (tx - this.dCap) * Math.min(1, h * 5); this.capV = tourner(this.capV + this.dCap * h);
    if (this.pilotage) { this.dCap = this.pilotage.lacet * 1.5; }
    o.cap = this.capV;
    this.nacelle += borne((nac - this.nacelle) * 3, -70, 70) * h;
  }
  private pousse = 0; private muet = -99; private readonly tmp = { p: [0, 0, 0] as V3, tan: [0, 0, 1] as V3, courbe: [0, 0, 0] as V3, v: 0, cap: 0, nacelle: 0, phase: 'transit' as const, degagement: 0, virage: 0 };

  private annoncerAile() {
    const H = this.horloge, a = this.corps.portee;
    if (H.croisiere === a > 0.5 || (a > 0.4 && a < 0.95) || this.etat.t - H.aile < 20) return;
    H.croisiere = a > 0.5; H.aile = this.etat.t;
    this.dire(H.croisiere ? 'L’aile porte : rotors de sustentation arrêtés' : 'Retour sur les rotors');
  }

  /** Le bouclier : la carte, les inconnus en mémoire, et les secteurs du LiDAR. Rend la correction faite. */
  private proteger(vc: V3): number {
    const p = this.corps.p, g = this.monde.grille, l = this.menaces, a = 0.6 * this.a, marge = this.c.marge, ph = this.carotte?.ici.phase;
    const v = Math.hypot(...this.corps.v), portee = this.rayonRoute + v * this.tau + (v * v) / (2 * a) + 3, basse = !this.pilotage && (ph === 'decollage' || ph === 'atterrissage');
    l.length = 0;
    const D = distance(g, p);
    // Au décollage et à la pose, le sol est l'obstacle le plus proche, et c'est voulu.
    // Sur sa route, avec le dégagement prévu, le drone est là où le plan le veut : virer près d'un mur est normal.
    const prevu = this.pilotage ? Infinity : this.carotte?.ici.degagement ?? Infinity, surRoute = !this.pilotage && this.etat.ecart < 2 && D > prevu - 1.2 - this.etat.ecart;
    if (!basse && !surRoute && D < portee) {
      const n: V3 = [0, 0, 0];
      const mini = Math.max(Math.min(0.6 * marge, prevu - 1.2), Math.min(this.rMin, prevu * 0.6));
      if (pente(g, p, n) && !(this.pilotage && n[2] > 0.8)) l.push({ n, d: D, mini, a });
    }
    for (let i = 0; i < 4; i++) { const m = this.memoire.menace(p, portee, l); if (!m) break; m.mini = Math.max(this.rMin, this.rayonRoute - 0.2); l.push(m); }
    for (const s of this.secteurs) {
      if (this.etat.t - s.t > 1) continue;
      const x = p[0] - s.p[0], y = p[1] - s.p[1], d = Math.hypot(x, y);
      if (d > 0.1 && d < portee) l.push({ n: [x / d, y / d, 0], d, mini: this.rMin, a });
    }
    // Une aile freine mal mais vire bien : ce qui est sur le côté s'évite avec toute la gîte.
    const V = this.corps.v, gite = 0.6 * Math.max(0, 5 - this.a) * this.corps.portee;
    for (const m of l) m.a = a + gite * (1 - Math.min(1, Math.abs(m.n[0] * V[0] + m.n[1] * V[1] + m.n[2] * V[2]) / (v + 0.1)));
    if (!l.length) return 0;
    const x = bouclier(vc, l, this.tau), face = l[0];
    // Lancé sur l'aile droit vers un obstacle, on ne s'arrête pas à temps : la vitesse retirée devient une esquive,
    // du côté où l'on passait déjà, et vers le haut.
    if (gite > 0.3 && x > 1 && face.n[0] * V[0] + face.n[1] * V[1] < -0.6 * v) {
      let cote = face.n[0] * V[1] - face.n[1] * V[0] > 0 ? 1 : -1;
      if (Math.abs(face.n[0] * V[1] - face.n[1] * V[0]) < 0.05 * v) cote = this.corps.roulis < 0 ? -1 : 1;
      const h = Math.hypot(face.n[0], face.n[1]) || 1, e = Math.min(x, 0.7 * v);
      vc[0] += (cote * -face.n[1] * e) / h; vc[1] += (cote * face.n[0] * e) / h; vc[2] += Math.min(this.f.monteeMax, 0.3 * x);
    }
    return x;
  }

  // ---------------------------------------------------------------- le LiDAR et la route

  private recevoir(r: RetourLidar) {
    const t = this.etat.t, p = this.corps.p, g = this.monde.grille, connu = distance(g, p) - 1.5 * g.pas - 0.5;
    if (r.inconnus.length) this.memoire.ajouter(r.inconnus.filter((q) => q[2] > hauteur(g, this.monde.sol, q[0], q[1]) + 1), t);
    this.secteurs.length = 0;
    // Un secteur plus court que ce que dit la carte trahit un inconnu, même sans impact détaillé.
    if (connu > 0) for (let i = 0; i < r.secteurs.length; i++) {
      const d = r.secteurs[i], a = (i + 0.5) * (360 / r.secteurs.length) * RAD;
      if (d < connu && d > 0.2 && d < 3 * this.rMin + 6) this.secteurs.push({ t, p: [p[0] + Math.sin(a) * d, p[1] + Math.cos(a) * d, p[2]] });
    }
    if (r.inconnus.length && this.phase === 'vol') this.verifierRoute();
  }

  private verifierRoute() {
    const c = this.carotte, e = this.etat, v = Math.hypot(...this.corps.v);
    this.depuisRoute += 0.1;
    if (!c || this.pilotage || this.phase !== 'vol') { this.barrage = Infinity; return; }
    const arret = v * (this.tau + 2 * this.horloge.trame) + (v * v) / this.a + this.rayonRoute, vue = Math.max(arret, 4.5 * v, this.rayonRoute + 12);
    const k = this.memoire.coupe(c.chemin, c.s, c.s + vue, this.rayonRoute);
    this.barrage = k ? k.s : Infinity;
    if (k) {
      // Une route neuve encore coupée : laisser au LiDAR le temps d'en voir plus avant de redemander.
      if (!this.demande) { if (e.t - this.horloge.appel > 0.7) this.demander(k.s); }
      // Pas de réponse : on redemande, sans harceler (temps simulé et temps réel, le vol peut être accéléré).
      else if (e.t - this.demande.t > (this.demande.n < 3 ? 4 : 12) && performance.now() - this.demande.mur > 1500) this.demander(k.s);
    } else if (this.demande && this.memoire.n && this.evite) this.demande = null;
    if (this.evite && !this.demande && !k && this.depuisRoute > 2 && c.s > this.passage.s + 3 && this.memoire.distance(this.corps.p) > Math.min(12, 1.2 * this.passage.d + 2)) { this.evite = false; this.dire('Obstacle dépassé'); }
  }

  private demander(s: number) {
    const e = this.etat, n = (this.demande?.n ?? 0) + 1, d = this.memoire.distance(this.corps.p);
    this.demande = { t: e.t, mur: performance.now(), n }; this.horloge.appel = e.t;
    if (d < Infinity) {
      if (!this.evite || (n === 1 && e.t - this.muet > 6)) { this.horloge.annonce = this.muet = e.t; this.dire(this.surObstacle ? `Obstacle inconnu à ${metres(d)}, je contourne` : `Obstacle inconnu à ${metres(d)}, je m’arrête`, 'attention'); }
      else if (n === 3) this.dire('Pas encore d’autre route, j’attends en stationnaire', 'alerte');
      this.evite = true;
    }
    this.depuisRoute = 0;
    this.surObstacle?.(this.memoire.autour(this.corps.p, 150), s);
  }

  // ---------------------------------------------------------------- batterie, retour, pose

  private surveillerBatterie() {
    const e = this.etat, B = this.f.batterie, reste = B - e.wh;
    if (!this.annonce30 && e.batterie < 0.3) { this.annonce30 = true; this.dire('Batterie à 30 %', 'attention'); }
    const haut = Math.max(0, this.corps.p[2] - this.solSous(this.corps.p[0], this.corps.p[1])), descente = (puissance(this.f, 0, -2) * (haut / (0.6 * this.f.descenteMax) + 20)) / 3600;
    // Tant que la route se termine par une pose et que l'énergie y suffit, on la finit.
    const tient = !!this.carotte?.chemin.pose && !this.pilotage && !this.demande && reste > 1.05 * this.carotte.chemin.reste(this.carotte.s) + 0.01 * B;
    if (!this.urgence && !tient && reste < 0.05 * B + descente && this.carotte?.ici.phase !== 'atterrissage') {
      this.urgence = true;
      if (this.pilotage) { this.pilotage = null; this.capV = this.corps.cap; }
      this.descendre('Batterie critique, atterrissage d’urgence', 'alerte');
      return;
    }
    if (this.retour || this.urgence || this.secours) return;
    const besoin = this.energieRetour(), c = this.carotte;
    if (reste > besoin + RESERVE * B) return;
    // La mission rentre déjà, et pas plus cher : inutile de se dérouter.
    if (c?.chemin.pose && !this.enPause && !this.pilotage && c.chemin.reste(c.s) < 1.15 * besoin + 0.02 * B) return;
    if (this.pilotage) { this.secours = true; this.dire('Batterie : il est temps de rentrer', 'alerte'); return; }
    this.revenir(`Batterie à ${Math.round(e.batterie * 100)} %, je rentre`, 'attention');
  }

  /** Les étapes du retour : freiner droit devant, monter, filer, redescendre ; null si rien de droit ne passe. */
  private etapesRetour(voir: (p: V3) => number): Etape[] | null {
    const f = this.f, p = this.bas(), d = this.c.depart, z = this.solSous(d[0], d[1]), fin: V3 = [d[0], d[1], z], A = this.freiner(p);
    const v = Math.min(f.vitesseMax * 0.8, f.vitesseCroisiere);
    if (Math.hypot(A[0] - d[0], A[1] - d[1]) < 4) return [{ p, v: 3, phase: 'retour' }, { p: A, v: 8, phase: 'retour' }, { p: [d[0], d[1], A[2]], v: 3, phase: 'retour' }, { p: fin, v: f.descenteMax * 0.7, phase: 'atterrissage', nacelle: -90 }];
    const h = altitudeRetour(this.monde, this.c, voir, A, d, Math.max(this.rMin + 1, this.c.marge));
    if (h === null) return null;
    const bas = Math.min(h, z + 12);
    return [
      { p, v: 3, phase: 'retour' }, { p: A, v: Math.max(3, Math.hypot(...this.corps.v)), phase: 'retour' }, { p: [A[0], A[1], h], v: f.monteeMax * 0.8, phase: 'retour' },
      { p: [d[0], d[1], h], v, phase: 'retour' }, { p: [d[0], d[1], bas], v: f.descenteMax * 0.8, phase: 'retour', nacelle: -90 }, { p: fin, v: f.descenteMax * 0.6, phase: 'atterrissage', nacelle: -90 },
    ];
  }
  /** Position des patins : c'est elle que suit la trajectoire. */
  private bas(): V3 { const p = this.corps.p; return [p[0], p[1], p[2] - this.corps.pied]; }
  /** Où le drone sera une fois arrêté, si la voie est libre droit devant. */
  private freiner(p: V3): V3 {
    const v = this.corps.v, n = Math.hypot(v[0], v[1]), L = (n * n) / this.a;
    if (n < 2) return p;
    const q: V3 = [p[0] + (v[0] / n) * L, p[1] + (v[1] / n) * L, p[2]];
    return libre(this.voir, p, q, Math.min(this.c.marge * 0.6, Math.max(0.5, this.voir(p) - 0.5))) ? q : p;
  }

  private energieRetour(): number {
    const e = this.etapesRetour((p) => distance(this.monde.grille, p));
    if (e) return tracer(this.monde, this.f, this.c, e).energie;
    const j = this.journal.v.length, w = ventMoyen(this.c, 40), v = this.f.vitesseCroisiere;
    let L = 0;
    for (let i = 1; i < j; i++) L += this.journal.v[i] * 0.2;
    return (puissance(this.f, v + Math.hypot(...w)) * (L / v)) / 3600;
  }

  private revenir(texte: string, niveau: Evenement['niveau']) {
    let e = this.etapesRetour(this.voir);
    if (!e) {
      // Rien de droit ne passe (plafond, zone interdite) : on refait le chemin de l'aller, il était libre.
      const p = this.bas(), d = this.c.depart, J = this.journal.p, l: Etape[] = [{ p, v: 3, phase: 'retour' }], pts: V3[] = [];
      for (let i = J.length - 3; i >= 0; i -= 3) { const q: V3 = [J[i], J[i + 1], J[i + 2] - this.corps.pied], z = pts[pts.length - 1] ?? p; if (Math.hypot(q[0] - z[0], q[1] - z[1], q[2] - z[2]) > 3) pts.push(q); }
      // Un sommet est un arrêt : on n'en garde un que si la droite s'écarterait de plus de 1,5 m du chemin volé.
      const loin = (a: V3, b: V3, q: V3) => { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], k = borne(((q[0] - a[0]) * u[0] + (q[1] - a[1]) * u[1] + (q[2] - a[2]) * u[2]) / (u[0] ** 2 + u[1] ** 2 + u[2] ** 2 || 1), 0, 1); return Math.hypot(a[0] + u[0] * k - q[0], a[1] + u[1] * k - q[1], a[2] + u[2] * k - q[2]); };
      for (let i = 0, k = 0; i < pts.length; i++) if (i === pts.length - 1 || pts.slice(k, i + 1).some((q) => loin(l[l.length - 1].p, pts[i + 1], q) > 1.5)) { l.push({ p: pts[i], v: this.f.vitesseCroisiere * 0.8, phase: 'retour' }); k = i + 1; }
      l.push({ p: [d[0], d[1], this.solSous(d[0], d[1])], v: 1.5, phase: 'atterrissage', nacelle: -90 });
      e = l; texte += ' par le chemin de l’aller';
    }
    this.retour = true; this.enPause = false;
    this.dire(texte, niveau);
    this.prendreRoute(e);
  }

  private descendre(texte: string, niveau: Evenement['niveau']) {
    const p = this.bas(), A = this.freiner(p), q = terrain(this.monde, this.voir, A, this.f.envergure), f = this.f;
    this.enPause = false;
    const loin = Math.hypot(q[0] - A[0], q[1] - A[1]);
    this.dire(loin > 3 ? `${texte} à ${metres(loin)}, là où c’est dégagé` : texte, niveau);
    this.retour = true;
    this.prendreRoute([
      { p, v: 3, phase: 'retour' }, { p: A, v: Math.max(3, Math.hypot(...this.corps.v)), phase: 'retour' }, { p: [q[0], q[1], A[2]], v: Math.min(8, f.vitesseCroisiere), phase: 'retour', nacelle: -90 },
      { p: q, v: f.descenteMax * 0.7, phase: 'atterrissage', nacelle: -90 },
    ]);
  }

  private prendreRoute(e: Etape[]) {
    const t = tracer(this.monde, this.f, this.c, e, Math.hypot(...this.corps.v));
    if (!t.points.length) return;
    this._trajectoire = t;
    this.emprunter(t);
  }

  // ---------------------------------------------------------------- ce que lit la page

  private ecrire() {
    const e = this.etat, k = this.corps, c = this.carotte;
    for (let i = 0; i < 3; i++) { e.p[i] = k.p[i]; e.v[i] = k.v[i]; e.vent[i] = k.vent.moyen[i] + k.vent.rafale[i]; }
    e.cap = ((k.cap / RAD) % 360 + 360) % 360; e.tangage = k.tangageVu / RAD; e.roulis = k.roulis / RAD; e.nacelle = this.nacelle;
    if (c) {
      const q = c.chemin.proche(this.bas(), Math.max(0, c.s - 25), Math.min(c.chemin.longueur, c.s + 25));
      e.s = q.s; e.ecart = q.ecart;
    }
    if (this.phase === 'sol') { if (e.mode !== 'pose') e.mode = 'pret'; if (k.lance < 0.01) e.puissance = 0; return; }
    const ph = c?.ici.phase;
    const m: ModeVol = this.pilotage ? 'manuel' : this.enPause ? 'pause' : this.evite ? 'evitement' : this.phase === 'lancement' ? 'decollage' : ph === 'decollage' ? 'decollage' : ph === 'atterrissage' ? 'atterrissage' : this.retour || ph === 'retour' ? 'retour' : 'mission';
    e.mode = m;
    // Un contact ne devrait jamais arriver : s'il arrive, on le dit.
    if (e.t - this.horloge.contact > 5 && this.phase === 'vol' && ph !== 'atterrissage' && ph !== 'decollage') {
      const D = this.memoire.distance(k.p), haut = k.p[2] - k.pied - this.solSous(k.p[0], k.p[1]);
      if (D < 0.4 * this.f.envergure || (haut > 2 && distance(this.monde.grille, k.p) < 0.1)) { this.horloge.contact = e.t; this.dire('Contact avec un obstacle', 'alerte'); }
    }
  }
}
