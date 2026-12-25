// « Sur le terrain » : GPS, guidage, sortie, météo, soleil, hors-ligne, secours. La page n'a affaire qu'à `creerTerrain`.
// `?simuler=4` : GPS simulé le long du parcours guidé, quatre fois plus vite.

import type { Emprise, Terrain, TerrainPlus } from './contrat';
import type { Guidage, Lieu, Mesure, Parcours, Position, V2 } from '../types';
import { batterie, Eveil, Sonnette, surBatterie, surReseau } from './appareil';
import { convergence, coordonnees } from './coordonnees';
import { Gps, simuler, telephone } from './gps';
import { Guide } from './guidage';
import { devis, garderPage, installer, oublier, preparer, prepares, type Couche } from './horsligne';
import { Meteo } from './meteo';
import { effacer, Enregistreur } from './sortie';
import { lever, soleil } from './soleil';

export type { TerrainPlus } from './contrat';
export { CREDIT as CREDIT_METEO, limiteNeige, ressenti } from './meteo';
/** Encore hors de la trace : on le redit deux fois, à cette distance (ms), puis on se tait. */
const REDIRE = 90_000, FAIBLE = 0.2;

export function creerTerrain(o: { hauteur(x: number, y: number): number | null; api: string | undefined; cle: string }): TerrainPlus {
  const vitesse = Number(new URLSearchParams(location.search).get('simuler')) || 0, api = o.api === undefined ? 'https://douar-api.parcelx.fr' : o.api || location.origin;
  const meteo = new Meteo(), eveil = new Eveil(), sonnette = new Sonnette();
  let guide: Guide | null = null, dernier: Guidage | null = null, simule: { parcours: Parcours; mesure?: Mesure } | null = null, veut = false, pile = { niveau: 1, charge: true }, economie: 'auto' | boolean = 'auto';
  let surSortie: Terrain['surSortie'] = null, dits = 0, ditA = 0, horsAvant = false;
  // Une sortie laissée ouverte reprend ; terminée faute de nouvelles, elle reste lisible jusqu'à la suivante.
  let sortie: Enregistreur | null = Enregistreur.reprendre();

  const gps = new Gps((p, e, mesure) => { t.surPosition?.(p, e); if (p && mesure) avancer(p); }, (x, y) => {
    const z = o.hauteur(x, y); if (z !== null && Number.isFinite(z)) return z;
    return guide && dernier && !dernier.horsTrace && dernier.ecart < 25 ? hauteurTrace(dernier.abscisse) : null;
  });
  let hauteurTrace: (s: number) => number | null = () => null;
  function avancer(p: Position) {
    if (guide) {
      const g = guide.avancer(p, p.simulee ? p.instant : Date.now()); dernier = g; gps.presse = g.horsTrace || g.ecart > 25;
      if (g.horsTrace && !horsAvant) { dits = 1; ditA = p.instant; if (t.alerte) sonnette.sonner(true); }
      else if (g.horsTrace && dits < 3 && p.instant - ditA > REDIRE) { dits++; ditA = p.instant; if (t.alerte) sonnette.sonner(true); }
      else if (!g.horsTrace && horsAvant && t.alerte) sonnette.sonner(false);
      horsAvant = g.horsTrace; t.surGuidage?.(g);
    }
    if (sortie && sortie.sortie.fin === null) { sortie.ajouter(p); surSortie?.(sortie.sortie); }
  }
  const sobrer = () => { gps.sobre = economie === 'auto' ? pile.niveau <= FAIBLE && !pile.charge : economie; };
  void surBatterie((b) => { pile = b; sobrer(); });
  addEventListener('pagehide', () => sortie?.garder()); document.addEventListener('visibilitychange', () => { if (document.hidden) sortie?.garder(); });

  function allumer(neuf = false) {
    if (!veut || (vitesse && gps.allume && !neuf)) return; if (!vitesse) { if (!gps.allume) gps.demarrer(telephone); return; }
    if (!simule) { t.surPosition?.(null, 'cherche'); return; }
    gps.demarrer(simuler(simule.parcours.ligne, simule.mesure?.complete ? simule.mesure.temps : null, vitesse));
  }
  const t: TerrainPlus = {
    gps(actif) { veut = actif; sonnette.armer(); if (actif) allumer(); else gps.arreter(); },
    surPosition: null, surGuidage: null, alerte: true,
    guider(p, m, lieux?: { lieu: Lieu; abscisse: number }[]) {
      dernier = null; horsAvant = false; dits = 0; gps.presse = false; sonnette.armer();
      if (!p || p.ligne.length < 6) { guide = null; hauteurTrace = () => null; if (vitesse) { simule = null; if (gps.allume) gps.arreter(); } t.surGuidage?.(null); return; }
      const avant = guide, g = (guide = new Guide(p, m, lieux)); if (avant?.parcours === p) g.reprendre(avant); hauteurTrace = (s) => g.altitude(s);
      if (vitesse && simule?.parcours !== p) { simule = { parcours: p, mesure: m }; if (veut) allumer(true); }
      else if (gps.position) { dernier = g.avancer(gps.position, Date.now()); t.surGuidage?.(dernier); }
    },
    enregistrer(quoi) {
      const la = gps.position?.simulee ? gps.position.instant : Date.now();
      if (quoi === 'demarrer') sortie = Enregistreur.commencer(la); else if (quoi === 'pause') sortie?.pauser(true); else if (quoi === 'reprendre') sortie?.pauser(false); else sortie?.finir(la);
      gps.enregistre = !!sortie && sortie.sortie.fin === null; surSortie?.(sortie?.sortie ?? null);
    },
    get surSortie() { return surSortie; },
    set surSortie(f) { surSortie = f; if (f && sortie) queueMicrotask(() => { if (sortie && surSortie === f) f(sortie.sortie); }); },
    meteo: (lon, lat, altitude) => meteo.lire(lon, lat, altitude),
    meteoEtat: (lon, lat, altitude) => meteo.etat(lon, lat, altitude),
    soleil: (lon, lat, jour) => lever(lon, lat, jour),
    crepuscule: (lon, lat, jour) => { const c = lever(lon, lat, jour, -6); return { aube: c.lever, nuit: c.coucher }; },
    astre(lon, lat, quand): V2 { const [az, h] = soleil(lon, lat, quand.getTime()); return [(az - convergence(lon) + 360) % 360, h]; },
    async preparer(p, avance, signal) {
      const E = emprise(p.ligne), donnees = (await t.donneesDe?.(E, p)) ?? [];
      return preparer(p, { api, cle: o.cle, couches: t.couches, donnees }, avance, signal);
    },
    devis: (p) => devis(p.ligne, t.couches), couches: ['names'] as Couche[], donneesDe: null,
    prepares, oublierPrepare: oublier, installer, garderPage,
    enLigne: navigator.onLine, surReseau: null,
    batterie, eveil: (oui) => eveil.demander(oui), coordonnees,
    get sobre() { return gps.sobre; }, get economie() { return economie; }, set economie(v) { economie = v; sobrer(); },
    get contresens() { return guide?.contresens ?? false; }, get allure() { return guide?.allure ?? 1; },
    get trous() { return sortie?.trous ?? 0; }, get sortieGardee() { return sortie?.gardee ?? true; },
    parcoursDeSortie(nom) {
      if (!sortie || sortie.sortie.ligne.length < 6) return null; const s = sortie.sortie;
      return { parcours: { id: `sortie-${s.debut}`, nom, ligne: Float64Array.from(s.ligne), reperes: [], origine: 'sortie', creeLe: s.debut }, instants: Float64Array.from(sortie.instants) };
    },
    oublierSortie() { sortie = null; gps.enregistre = false; effacer(); surSortie?.(null); },
  };
  gps.enregistre = !!sortie && sortie.sortie.fin === null;
  surReseau((oui) => { t.enLigne = oui; t.surReseau?.(oui); });
  return t;
}
function emprise(L: Float64Array): Emprise { const E: Emprise = [Infinity, Infinity, -Infinity, -Infinity]; for (let i = 0; i + 2 < L.length; i += 3) { E[0] = Math.min(E[0], L[i]); E[1] = Math.min(E[1], L[i + 1]); E[2] = Math.max(E[2], L[i]); E[3] = Math.max(E[3], L[i + 1]); } return E; }
