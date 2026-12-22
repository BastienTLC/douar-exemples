// Le bilan avant vol : ce que la page a pu vérifier, et ce qui reste au télépilote. Il ne conclut JAMAIS « vol
// autorisé ». Les règles citées ont été relues à la source le 2026-12-22 ; chaque constat donne son adresse.

import type { Contraintes, FicheDrone, Monde, Trajectoire, V3 } from '../types';
import { NATURE } from '../types';
import { RESERVE, ventA } from '../vol/energie';
import { dec, echantillons, metres, respirer } from './commun';
import { gnssLeLong } from './gnss';
import { liaisonLeLong } from './liaison';
import { dansZone, plafondIci, SOURCE_ZONES, zonesLues, type ZoneDrone } from './zones';

export interface Constat {
  niveau: 'ok' | 'attention' | 'bloquant';
  titre: string;
  detail: string;
  /** Où sur la trajectoire (m). */
  s?: number;
  source?: string;
}

export const SOURCES = {
  ouverte: 'https://www.ecologie.gouv.fr/politiques-publiques/exploitation-drones-categorie-ouverte',
  specifique: 'https://www.ecologie.gouv.fr/politiques-publiques/exploitation-drones-categorie-specifique',
  /** Arrêté « Espace » du 3 décembre 2020, version en vigueur (modifié par l'arrêté du 23 décembre 2025). */
  espace: 'https://www.legifrance.gouv.fr/loda/id/JORFTEXT000042635803/',
  espace2025: 'https://www.legifrance.gouv.fr/jorf/id/JORFTEXT000053166739',
  /** Règlement (UE) 2020/639 : conditions A1, A2, A3, STS-01 et STS-02. */
  sts: 'https://eur-lex.europa.eu/eli/reg_impl/2020/639/oj/fra',
  /** AESA, décision 2025/018/R, A.5.2.5 : distance de vue directe selon la taille de l'appareil. */
  vue: 'https://www.easa.europa.eu/sites/default/files/dfu/annex_to_ed_decision_2025-018-r_1_2.pdf',
  signalement: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F35675/0_1?idFicheParent=F34630',
  sia: 'https://www.sia.aviation-civile.gouv.fr/',
} as const;

/** Distance (m) où l'on distingue encore l'assiette de l'appareil à l'œil nu, d'après l'AESA ; 1 500 m au plus. */
export const porteeVue = (f: FicheDrone) => Math.min(1500, f.famille === 'vtol' ? 490 * f.envergure + 30 : 327 * f.envergure + 20);

const auSol = (ph: string) => ph === 'decollage' || ph === 'atterrissage';

export async function bilan(o: { monde: Monde; trajectoire: Trajectoire; fiche: FicheDrone; contraintes: Contraintes; zones: ZoneDrone[]; pilote: V3 }): Promise<Constat[]> {
  const { monde: m, trajectoire: t, fiche: f, contraintes: c, zones, pilote } = o, out: Constat[] = [];
  if (!t.points.length) return out;
  const [gnss, radio] = await Promise.all([gnssLeLong(m, t), liaisonLeLong(m, pilote, t)]);
  const dire = (niveau: Constat['niveau'], titre: string, detail: string, plus: { s?: number; source?: string } = {}) => { out.push({ niveau, titre, detail, ...plus }); };
  const ech = echantillons(t.points, 3).map((i) => t.points[i]);

  // ---- l'espace aérien
  if (!zonesLues(zones)) dire('attention', 'Zones aériennes non lues', 'La carte des restrictions de l’IGN n’a pas répondu. Rien ne dit que le vol y est libre : consultez-la avant tout.', { source: SOURCE_ZONES });
  else {
    const vus = new Map<string, { z: ZoneDrone; s: number; permis: number; h: number }>();
    for (const z of zones) for (const p of ech) {
      if (!dansZone(z, p.p[0], p.p[1])) continue;
      const permis = plafondIci(z, p.sol), h = p.p[2] - p.sol, cle = z.sorte === 'agglomeration' || z.sorte === 'notification' ? z.sorte : z.plafond ? 'plafond' : 'interdit', d = vus.get(cle);
      // On garde l'endroit le plus gênant : là où la hauteur dépasse le plus.
      if (!d) vus.set(cle, { z, s: p.s, permis, h }); else if (z.plafond && h - permis > d.h - d.permis) Object.assign(d, { z, s: p.s, permis, h });
      if (z.notification && !vus.has('notification')) vus.set('notification', { z, s: p.s, permis, h });
    }
    const non = vus.get('interdit'), haut = vus.get('plafond'), ville = vus.get('agglomeration');
    if (non) dire('bloquant', 'Zone interdite', `Le vol traverse une zone interdite sans accord de son gestionnaire. ${non.z.texte}.`, { s: non.s, source: SOURCE_ZONES });
    if (haut) {
      const relatif = haut.z.reference !== null ? ` Le plafond part de l’altitude de la piste, ${dec(haut.z.reference, 0)} m.` : haut.z.sorte === 'aerodrome' ? ' Il se compte depuis l’altitude de la piste, que la carte ne donne pas : à vérifier.' : '';
      if (haut.h > haut.permis + 0.5) dire('bloquant', `Plafond local dépassé : ${Math.floor(haut.permis)} m`, `Le vol est à ${Math.round(haut.h)} m du sol là où la carte limite à ${Math.floor(haut.permis)} m.${relatif}`, { s: haut.s, source: SOURCE_ZONES });
      else dire(haut.z.sorte === 'aerodrome' && haut.z.reference === null ? 'attention' : 'ok', 'Plafond local respecté', `La carte limite la hauteur à ${Math.floor(haut.permis)} m, le vol reste dessous.${relatif}`, { s: haut.s, source: SOURCE_ZONES });
    }
    if (ville) dire('attention', 'Vol en agglomération', 'Au-dessus de l’espace public, c’est interdit au loisir. Un professionnel peut y voler sous conditions depuis le 1er janvier 2026 ; en zone peuplée, prévoyez la déclaration au préfet, 10 jours ouvrables avant.', { s: ville.s, source: SOURCES.espace2025 });
    if (vus.has('notification') && f.masse > 0.9) dire('attention', 'Vol à notifier', 'Zone d’entraînement militaire à basse altitude : au-delà de 900 g, le vol se notifie avant.', { s: vus.get('notification')!.s, source: SOURCES.espace });
    if (!non && !haut && !ville) dire('ok', 'Aucune zone sur la carte de l’IGN', 'Carte informative, édition de juillet 2025 : elle ignore les zones temporaires et les NOTAM.', { source: SOURCE_ZONES });
  }

  // ---- la hauteur et les obstacles
  let hMax = ech[0], serre = null as (typeof ech)[number] | null;
  for (const p of t.points) {
    if (p.p[2] - p.sol > hMax.p[2] - hMax.sol) hMax = p;
    if (!auSol(p.phase) && (!serre || p.degagement < serre.degagement)) serre = p;
  }
  const h = hMax.p[2] - hMax.sol;
  if (h > 120.5) dire('bloquant', `Trop haut : ${Math.round(h)} m du sol`, 'La limite est de 120 m au-dessus du sol. Au-delà, il faut un accord de l’aviation civile.', { s: hMax.s, source: SOURCES.ouverte });
  else dire('ok', `Hauteur maximale ${Math.round(h)} m`, 'Sous les 120 m, mesurés depuis le sol du LiDAR.', { s: hMax.s, source: SOURCES.ouverte });
  if (serre) {
    const d = serre.degagement, mini = f.envergure / 2 + f.gnss.horizontale;
    if (d < mini) dire('bloquant', `Obstacle à ${dec(d)} m`, `C’est moins que la demi-envergure et l’erreur GNSS réunies (${dec(mini)} m). Éloignez le vol.`, { s: serre.s });
    else if (d < c.marge - 0.3) dire('attention', `Obstacle à ${dec(d)} m`, `La marge demandée est de ${dec(c.marge)} m. Regardez ce passage de près.`, { s: serre.s });
    else dire('ok', d > 63 ? 'Aucun obstacle à moins de 63 m' : `Obstacle le plus proche à ${dec(d)} m`, 'D’après le LiDAR HD, hors décollage et atterrissage.', { s: serre.s });
  }
  if (!m.lidar) dire('attention', 'Pas de LiDAR HD ici', 'Seuls le terrain et les bâtiments sont connus. Les arbres, les câbles et les pylônes manquent.');

  // ---- l'appareil
  const part = t.energie / f.batterie;
  if (part > 1 - RESERVE) dire('bloquant', `Batterie : ${Math.round(part * 100)} % nécessaires`, part > 1 ? 'Le vol demande plus que la batterie. Raccourcissez-le ou coupez-le en deux.' : `Il resterait moins de ${RESERVE * 100} % de réserve à l’arrivée. Raccourcissez le vol.`, { s: t.longueur });
  else dire(part > 0.65 ? 'attention' : 'ok', `Batterie : ${Math.round(part * 100)} % utilisés`, `Estimation avec le vent saisi, batterie neuve et pleine. Le froid peut coûter beaucoup.`);
  const v = ventA(c.vent.vitesse, h);
  if (v > f.ventMax) dire('bloquant', `Vent de ${dec(v)} m/s en hauteur`, `L’appareil tient ${dec(f.ventMax)} m/s. Estimé à ${Math.round(h)} m d’après le vent saisi au sol.`);
  else dire(v > 0.7 * f.ventMax ? 'attention' : 'ok', `Vent de ${dec(v)} m/s en hauteur`, `L’appareil tient ${dec(f.ventMax)} m/s. Estimé d’après le vent saisi ; les rafales ne sont pas connues.`);

  // ---- la réception et la liaison
  const { pire } = gnss, faible = pire.hdop > 2, perdu = pire.hdop > 10;
  dire(faible ? 'attention' : 'ok', perdu ? 'Position GNSS souvent impossible' : faible ? `GNSS dégradé : HDOP ${dec(pire.hdop)}` : `Bonne réception GNSS : HDOP ${dec(pire.hdop)} au pire`, faible ? `Les façades ou le relief cachent ${perdu ? 'presque tout le' : 'une partie du'} ciel ici : ${perdu ? 'ne comptez pas sur le GNSS' : 'la position peut dériver de plusieurs mètres'}. Estimation pour un moment ordinaire.` : 'Estimé d’après l’horizon LiDAR et des satellites placés en moyenne, sans éphémérides.', { s: pire.s });
  const portee = porteeVue(f), perte = radio.perdue.reduce((a, [x, y]) => a + y - x, 0), hors = radio.perdue.length > 0 && perte > 0;
  if (hors) dire('attention', `Drone caché sur ${metres(perte)}`, `${radio.perdue.length > 1 ? `En ${radio.perdue.length} passages, un` : 'Un'} obstacle le cache au télépilote. La catégorie ouverte et le STS-01 exigent la vue directe.`, { s: radio.perdue.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a))[0], source: SOURCES.ouverte });
  if (radio.distanceMax > portee) {
    const loin = ech.find((p) => Math.hypot(p.p[0] - pilote[0], p.p[1] - pilote[1], p.p[2] - pilote[2]) > portee);
    dire('attention', `Trop loin pour l’œil : ${metres(radio.distanceMax)}`, `Pour un appareil de cette taille, l’AESA compte ${metres(portee)} de vue directe au plus. Au-delà, c’est un vol hors vue.`, { s: loin?.s, source: SOURCES.vue });
  } else if (!hors) dire('ok', 'Drone en vue tout le vol', `Rien ne le cache d’après le LiDAR, et il reste à moins de ${metres(portee)}, la portée de vue comptée par l’AESA pour sa taille.`, { source: SOURCES.vue });
  let k = 0; for (let i = 1; i < radio.margeDb.length; i++) if (radio.margeDb[i] < radio.margeDb[k]) k = i;
  const marge = radio.margeDb[k];
  dire(marge < 10 ? 'attention' : 'ok', marge < 0 ? 'Liaison radio : risque de coupure' : marge < 10 ? 'Liaison radio fragile' : 'Liaison radio confortable', `Marge estimée au pire : ${Math.round(marge)} dB à 2,4 GHz, matériel grand public. Les interférences ne sont pas comptées.${marge < 10 ? ' Réglez le retour automatique.' : ''}`, { s: radio.s[k] });

  // ---- la catégorie d'exploitation
  await respirer();
  await categorie();
  if (f.masse >= 0.8) dire('attention', 'Signalement électronique', 'À partir de 800 g, le drone est enregistré sur AlphaTango et émet son signalement. Vérifiez qu’il est actif.', { source: SOURCES.signalement });
  dire('attention', 'À faire avant de décoller', 'Lire les NOTAM et les zones temporaires, l’AIP, la météo et le lever du soleil. Vérifier sur AlphaTango les titres et déclarations, l’assurance, l’accord du propriétaire. Regarder s’il y a une grue : le LiDAR a quelques années.', { source: SOURCES.sia });

  const rang = { bloquant: 0, attention: 1, ok: 2 };
  return out.sort((a, b) => rang[a.niveau] - rang[b.niveau]);

  async function categorie() {
    const kg = f.masse, classe = f.classe, vMax = Math.max(...t.points.map((p) => p.v));
    if (kg >= 25) return dire('attention', 'Hors catégorie ouverte', 'À partir de 25 kg, il faut une autorisation d’exploitation.', { source: SOURCES.specifique });
    if (classe === 'C5') {
      return dire(vMax >= 5 ? 'attention' : 'ok', vMax >= 5 ? `STS-01 : trop rapide, ${dec(vMax)} m/s` : 'Classe C5 : STS-01 possible', 'Le STS-01 se vole en vue directe, à moins de 5 m/s, au-dessus d’une zone au sol contrôlée, après déclaration.', { source: SOURCES.sts });
    }
    if (classe === 'C6') {
      const l = radio.distanceMax;
      return dire(l > 1000 ? 'attention' : 'ok', l > 1000 ? `STS-02 : ${metres(l)} du télépilote` : 'Classe C6 : STS-02 possible', 'Le STS-02 va à 1 km du télépilote, 2 km avec des observateurs, en zone peu peuplée et contrôlée au sol, après déclaration.', { source: SOURCES.sts });
    }
    if (classe === 'C0' || (!classe && kg < 0.25)) return dire('ok', 'Catégorie ouverte, A1', 'Le survol de personnes est toléré, jamais celui d’un rassemblement.', { source: SOURCES.ouverte });
    if (classe === 'C1') return dire('ok', 'Catégorie ouverte, A1', 'Évitez de survoler des personnes ; jamais de rassemblement. Examen A1/A3 nécessaire.', { source: SOURCES.ouverte });
    const [d, s] = await procheBati(m, ech), pres = d < 150, quoi = d < 1 ? 'Le vol passe au-dessus de bâtiments.' : `Un bâtiment est à ${metres(d)} du vol, vu de dessus.`;
    if (classe === 'C2') return dire('attention', 'Catégorie ouverte, A2', 'Restez à 30 m des personnes, 5 m en mode lent, sans jamais les survoler. Il faut le brevet A2. Sinon : A3, à 150 m des zones habitées.', { source: SOURCES.ouverte });
    const a3 = `${classe ? `La classe ${classe} vole` : 'Sans classe CE et au-delà de 250 g, on vole'} en A3, à 150 m au moins des zones habitées, d’activité ou de loisirs.`;
    if (pres) dire('attention', 'Catégorie ouverte A3 compromise', `${a3} ${quoi} Sinon : autorisation en catégorie spécifique. Les scénarios S1, S2 et S3 ont pris fin le 1er janvier 2026.`, { s, source: SOURCES.specifique });
    else dire('ok', 'Catégorie ouverte, A3', `${a3} ${d === Infinity ? 'Aucun bâtiment dans la zone chargée.' : quoi}`, { s, source: SOURCES.ouverte });
  }
}

const cartes = new WeakMap<Monde, Float32Array>();
/** Distance horizontale (m) du vol au bâtiment le plus proche, et où : [distance, s]. */
async function procheBati(m: Monde, pts: { p: V3; s: number }[]): Promise<[number, number]> {
  const g = m.grille, { nx, ny } = g;
  let d = cartes.get(m);
  if (!d) {
    // Deux balayages (chanfrein) : à quelques pour cent près, ce qui suffit pour un seuil de 150 m.
    d = new Float32Array(nx * ny).fill(1e9);
    for (let o = 0; o < d.length; o++) if (m.nature[o] === NATURE.bati) d[o] = 0;
    const D = g.pas * Math.SQRT2, c = d;
    const voir = (o: number, i: number, j: number, di: number, dj: number, w: number) => { if (i + di >= 0 && i + di < nx && j + dj >= 0 && j + dj < ny) c[o] = Math.min(c[o], c[o + dj * nx + di] + w); };
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const o = j * nx + i; voir(o, i, j, -1, 0, g.pas); voir(o, i, j, 0, -1, g.pas); voir(o, i, j, -1, -1, D); voir(o, i, j, 1, -1, D); }
    await respirer();
    for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { const o = j * nx + i; voir(o, i, j, 1, 0, g.pas); voir(o, i, j, 0, 1, g.pas); voir(o, i, j, 1, 1, D); voir(o, i, j, -1, 1, D); }
    cartes.set(m, d);
  }
  let mieux: [number, number] = [Infinity, 0];
  for (const p of pts) {
    const i = Math.min(nx - 1, Math.max(0, Math.floor((p.p[0] - g.x0) / g.pas))), j = Math.min(ny - 1, Math.max(0, Math.floor((p.p[1] - g.y0) / g.pas))), v = d[j * nx + i];
    if (v < mieux[0]) mieux = [v, p.s];
  }
  return mieux[0] > 1e8 ? [Infinity, 0] : mieux;
}
