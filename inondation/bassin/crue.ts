// De la pluie au débit de la rivière à l'entrée de la zone fine, assez vite pour suivre un curseur.
//   1. la pluie du scénario, la même partout : c'est la moyenne sur le bassin, pas le record d'un pluviomètre. Un orage
//      court ne couvre pas 500 km² à pleine force : on ne la réduit pas en cachette, on le dit (`reserves`) ;
//   2. ce qui ruisselle : la méthode du SCS (USDA, National Engineering Handbook 630, chap. 9 et 10), par type de sol
//      et d'occupation, avec les fonctions de pédotransfert de la zone fine. À l'échelle d'un bassin elle vaut mieux
//      que Green et Ampt : elle a été ajustée sur des bassins, et dit que les sols minces se remplissent les premiers ;
//   3. le voyage : chaque case met son temps de trajet (diagramme temps-surface), puis un réservoir linéaire étale la
//      crue comme le font le lit et les champs inondés. C'est l'hydrogramme unitaire de Clark (1945, Trans. ASCE 110) ;
//   4. le débit des jours ordinaires, en dessous.

import { saxton } from '../donnees/sol';
import type { Bassin, Courbe, Forcage, Lieu, Scenario, Station } from '../types';
import { PAS_PLUIE, hyetogramme } from './pluie';
import type { BassinDetaille } from './releve';
import { debitReference } from './versant';

export interface ForcageDetaille extends Forcage {
  /** Par entrée : pointe (m³/s), heure de la pointe (h), pluie sur le bassin et part qui ruisselle (mm). */
  parEntree: { pointe: number; heure: number; pluie: number; nette: number }[];
  /** L'entrée qui porte la crue. */
  principale: number;
  /** Ce qui n'est pas simulé, en phrases montrables. */
  reserves: string[];
}

// ---------------------------------------------------------------- calages : tout ce qui est réglé l'est ici

/**
 * Réservoir de Clark, en part du temps de concentration. Le seul nombre calé, une fois pour tous les lieux : à volume
 * ruisselé égal au volume mesuré, 0,7 rend sans biais (+2 %) les pointes de six bassins de 200 à 2 900 km² (Ouvèze 1992,
 * Odet et Steïr 2000, Vidourle 2002, Orbiel et Aude 2018), rejouées avec la pluie des pluviomètres. Un lieu pris seul reste
 * à 35 % près, de ×0,6 à ×1,4. K/(tc + K) = 0,41, dans les 0,2 à 0,65 du HEC-HMS Technical Reference Manual.
 */
export const STOCKAGE = 0.7;
/** La vitesse monte avec le débit : V ∝ Q^0,34 en un point donné (Leopold et Maddock, 1953, USGS Prof. Paper 252). */
export const EXPOSANT_VITESSE = 0.34;
/** Pertes initiales, en part de la rétention S : la valeur d'origine, celle qui va avec les tables de CN. */
const PERTES_INITIALES = 0.2;

/**
 * Curve numbers par occupation (ordre de `SOLS`) pour les groupes de sol A, B, C, D, humidité moyenne : NEH 630,
 * tables 9-1 et 9-5. Cultures : céréales en lignes droites, bon état. Vignes : cultures en rang, mauvais état (sol
 * souvent nu). Mosaïque : cultures et prairies, à parts égales. Garrigue : broussaille en état moyen. Roche : jachère nue.
 */
const CN: readonly (readonly [number, number, number, number])[] = [
  [39, 61, 74, 80], [63, 75, 83, 87], [72, 81, 88, 91], [39, 61, 74, 80], [51, 68, 79, 84], [30, 55, 70, 77], [35, 56, 70, 77], [77, 86, 91, 94], [100, 100, 100, 100],
];
/** En dessous, une même pluie sur tout le bassin n'est plus vraisemblable, et on le dit. Seuil choisi, sans effet sur le calcul. */
const PLUIE_LARGE = 0.75;
/** Part imperméable du tissu urbain de CORINE (« discontinu » : 30 à 80 % de sols bâtis ou revêtus). */
const VILLE_DURE = 0.5;
/** Ks (mm/h) au milieu des groupes A à D, d'après les bornes du NEH 630, chap. 7 (36, 14,4 et 1,44 mm/h). */
const KS_GROUPES = [60, 23, 4.6, 0.9];

// ---------------------------------------------------------------- la pluie et le sol

/**
 * Abattement de la pluie avec la surface (km²) et la durée (h) : ajustement de Koutsoyiannis et Xanthopoulos (1999)
 * aux tables du Flood Studies Report (NERC, 1975), valable de 1 à 30 000 km² et de 5 min à 25 jours.
 */
export function abattement(surface: number, duree: number): number {
  const s = Math.min(30_000, Math.max(1, surface)), d = Math.min(600, Math.max(PAS_PLUIE, duree));
  return Math.min(1, Math.max(0.25, 1 - (0.048 * s ** (0.36 - 0.01 * Math.log(s))) / d ** 0.35));
}

/** Rétention S (mm), sol moyen (humidité 0,5), pour un curve number. */
export const retention = (cn: number) => 25_400 / cn - 254;
/**
 * S selon l'eau déjà dans le sol. Sol sec, moyen, mouillé (états I, II et III du NEH 630) : S vaut 2,281, 1 et 0,427 fois
 * le moyen (Hawkins et al., 1985, J. Irrig. Drain. Eng. 111). La courbe passe par ces points, à 0, 0,5 et 1. Elle ne va
 * pas à zéro : un bassin gorgé d'eau en retient encore. Odet, décembre 2000 : la moitié des 85 mm tombés, après un mois de pluie.
 */
export const selonHumidite = (h: number) => 2.281 ** (1 - 2 * Math.min(1, Math.max(0, h)));

/** Le CN entre deux groupes de sol, selon la conductivité (interpolée en logarithme). */
function cnDe(classe: number, ks: number): number {
  const l = Math.log(Math.min(KS_GROUPES[0], Math.max(KS_GROUPES[3], ks))), t = CN[classe];
  for (let g = 0; g < 3; g++) { const a = Math.log(KS_GROUPES[g]), b = Math.log(KS_GROUPES[g + 1]); if (l >= b) return t[g] + ((t[g + 1] - t[g]) * (a - l)) / (a - b); }
  return t[3];
}

type Sol = { part: number; s: number }[];   // S moyen (mm) ; 0 : imperméable ou en eau
/** Les sols d'un bassin, des données larges si elles sont là, sinon semblables à la zone fine. */
export function solsDe(lieu: Pick<Lieu, 'texture' | 'parts'>, d: BassinDetaille['details'][number] | undefined): Sol {
  const t = lieu.texture, somme = t.sable + t.limon + t.argile || 1, sable = d?.texture ? d.texture.sable / 100 : t.sable / somme, argile = d?.texture ? d.texture.argile / 100 : t.argile / somme;
  const ks = saxton(sable, argile, 2.5).ks, sol: Sol = [], mettre = (part: number, classe: number) => { if (part > 0) sol.push({ part, s: retention(cnDe(classe, ks)) }); };
  if (d?.sols) {
    d.sols.forEach((p, k) => { if (k) mettre(p, k); else { mettre(p * (1 - VILLE_DURE), 0); if (p) sol.push({ part: p * VILLE_DURE, s: 0 }); } });
  } else {
    const { impermeable, bati, vegetation, culture, eau } = lieu.parts, dur = Math.min(1, impermeable + bati + eau), reste = Math.max(0, 1 - dur - vegetation - culture);
    if (dur) sol.push({ part: dur, s: 0 });
    mettre(vegetation / 2, 5); mettre(vegetation / 2, 3); mettre(culture, 1); mettre(reste, 4);
  }
  const total = sol.reduce((s, p) => s + p.part, 0);
  return total ? sol.map((p) => ({ ...p, part: p.part / total })) : [{ part: 1, s: retention(75) }];
}

/** Lame ruisselée cumulée (mm) pour une pluie cumulée : Q = (P - Ia)² / (P - Ia + S). */
export function lame(sol: Sol, p: number, k: number): number {
  let q = 0;
  for (const { part, s } of sol) { const S = s * k, e = p - PERTES_INITIALES * S; if (e > 0) q += (part * e * e) / (e + S || 1); }
  return q;
}

// ---------------------------------------------------------------- le voyage

/** Le diagramme temps-surface d'une entrée, tiré de `temps` s'il n'est pas déjà rangé (bassin d'une autre source). */
const ranges = new WeakMap<Bassin, BassinDetaille['details'][number]['trajets'][]>();
function trajetsDe(b: Bassin, k: number) {
  const d = (b as Partial<BassinDetaille>).details?.[k]?.trajets;
  if (d) return d;
  let tous = ranges.get(b);
  if (!tous) {
    tous = b.parEntree.map((_, e) => {
      let fin = 0, n = 0;
      for (let c = 0; c < b.versant.length; c++) if (b.versant[c] === e + 1) { fin = Math.max(fin, b.temps[c]); n++; }
      const pas = Math.max(fin / 256, 1 / 240), parts = new Float32Array(Math.floor(fin / pas) + 1);
      for (let c = 0; c < b.versant.length; c++) if (b.versant[c] === e + 1) parts[Math.floor(b.temps[c] / pas)] += 1 / n;
      return { pas, parts };
    });
    ranges.set(b, tous);
  }
  return tous[k];
}

interface Onde { pas: number; valeurs: Float64Array; pointe: number; heure: number }

/** Pluie nette (mm par pas de 5 min) → débit (m³/s). `etire` : les temps de trajet multipliés d'autant. */
export function router(nette: Float64Array, surface: number, tc: number, t: { pas: number; parts: Float32Array }, etire: number): Onde {
  const K = Math.max(0.02, STOCKAGE * tc * etire), long = t.parts.length * t.pas * etire, fin = nette.length * PAS_PLUIE + long + 9 * K;
  // 5 minutes, ou un multiple pour les grands bassins : mille points suffisent à toute crue.
  const m = Math.max(1, Math.ceil(fin / PAS_PLUIE / 1000)), dt = m * PAS_PLUIE, n = Math.ceil(fin / dt) + 1, pluie = new Float64Array(Math.ceil(nette.length / m)), noyau = new Float64Array(Math.ceil(long / dt) + 1);
  nette.forEach((v, i) => { pluie[Math.floor(i / m)] += v; });
  // Une classe de temps recouvre un ou plusieurs pas : on la partage au prorata.
  t.parts.forEach((p, i) => {
    const a = (i * t.pas * etire) / dt, b = ((i + 1) * t.pas * etire) / dt;
    for (let j = Math.floor(a); j < b; j++) noyau[j] += (p * (Math.min(b, j + 1) - Math.max(a, j))) / (b - a);
  });
  const v = new Float64Array(n), q = (surface * 1e6 * 1e-3) / (dt * 3600), garde = Math.exp(-dt / K);
  for (let i = 0; i < pluie.length; i++) if (pluie[i] > 0) for (let j = 0; j < noyau.length && i + j < n; j++) v[i + j] += pluie[i] * noyau[j] * q;
  let pointe = 0, heure = 0, sort = 0, stock = 0;
  for (let i = 0; i < n; i++) {
    // Réservoir linéaire, solution exacte sur le pas ; la sortie moyenne est ce qui manque au stock : rien ne se perd.
    const entre = v[i], suivant = stock * garde + entre * K * (1 - garde) * 3600;
    sort = entre - (suivant - stock) / (dt * 3600);
    stock = suivant; v[i] = sort;
    if (sort > pointe) { pointe = sort; heure = (i + 0.5) * dt; }
  }
  return { pas: dt, valeurs: v, pointe, heure };
}

/**
 * Une petite crue court moins vite : on corrige les temps par la pointe obtenue. Jamais plus vite que la crue de
 * référence : la loi vaut dans le lit, et au-delà l'eau déborde et traîne dans les champs (Wong et Laurenson, 1983,
 * Water Resour. Res. 19).
 */
export const etirement = (pointe: number, surface: number) => Math.min(2.5, Math.max(1, (Math.max(pointe, 1e-6) / debitReference(surface)) ** -EXPOSANT_VITESSE));

// ---------------------------------------------------------------- les débits imposés

/**
 * Crue d'une pointe donnée : hydrogramme adimensionnel du SCS sous sa forme gamma, Q/Qp = (t/tp · e^(1 - t/tp))^m, avec
 * m = 3,7 (facteur de pointe 484, NEH 630 chap. 16). La montée dure 0,6 tc plus la moitié d'une pluie aussi longue que
 * tc. Bornée à 12 h : la zone fine se remplit en moins d'une heure, une montée plus lente n'y change plus rien.
 */
function crueDe(pointe: number, base: number, tc: number, surface: number): Onde {
  const tp = Math.min(12, Math.max(0.5, 1.1 * tc * (surface > 0 ? etirement(pointe, surface) : 1))), pas = PAS_PLUIE * Math.max(1, Math.round(tp / 6)), n = Math.ceil((5 * tp) / pas) + 1;
  const dessus = Math.max(0, pointe - base), valeurs = Float64Array.from({ length: n }, (_, i) => { const u = ((i + 0.5) * pas) / tp; return dessus * (u * Math.exp(1 - u)) ** 3.7; });
  return { pas, valeurs, pointe: dessus, heure: tp };
}

const plat = (base: number): Courbe => ({ pas: 1, valeurs: Float32Array.of(base, base) });

export function forcage(lieu: Pick<Lieu, 'entrees' | 'texture' | 'parts'>, bassin: Bassin | null, stations: Station[], s: Scenario): ForcageDetaille {
  const pluie = hyetogramme(s.pluie), { entrees } = lieu, reserves: string[] = [], humide = selonHumidite(s.humidite), details = (bassin as Partial<BassinDetaille> | null)?.details;
  // Un fleuve coupé par le cadre passe devant tout : sa vraie surface est inconnue, mais plus grande que les autres.
  const surfaces = entrees.map((_, k) => bassin?.parEntree[k]?.surface ?? 0), poids = entrees.map((e, k) => (!bassin ? e.debitBase : bassin.parEntree[k]?.tronque ? 1e6 * (1 + e.debitBase) : surfaces[k])), principale = poids.length ? poids.indexOf(Math.max(...poids)) : -1;
  let eauTombee = 0, eauPartie = 0;

  const parEntree: ForcageDetaille['parEntree'] = [], debits = entrees.map((e, k): Courbe => {
    const p = bassin?.parEntree[k], fait = { pointe: e.debitBase, heure: 0, pluie: 0, nette: 0 };
    parEntree.push(fait);
    let base = e.debitBase, onde: Onde | null = null;
    if (s.amont.mode === 'debit' && k === principale) onde = crueDe(s.amont.pointe, base, p?.tc || 3, surfaces[k]);
    else if (s.amont.mode === 'calme') return plat(base);
    else if (!p || p.tronque) {
      // La crue d'un fleuve ne dépend pas de l'averse d'ici : son débit moyen mesuré, sinon celui des jours ordinaires.
      const st = stations.filter((q) => q.entree === k && q.module !== null).sort((a, b) => Math.abs(Math.log(a.facteur)) - Math.abs(Math.log(b.facteur)))[0];
      if (st) base = st.module! * st.facteur;
      fait.pointe = base;
      if (s.amont.mode === 'pluie') reserves.push(p ? `${e.nom} : l’amont est trop vaste pour être simulé, la rivière reste à son débit ${st ? 'moyen mesuré' : 'ordinaire'}.` : `${e.nom} : bassin versant inconnu, la rivière reste à son débit ordinaire.`);
      return plat(base);
    } else if (p.surface > 0) {
      const sol = solsDe(lieu, details?.[k]), n = pluie.valeurs.length, nette = new Float64Array(n);
      let tombe = 0, q = 0;
      for (let i = 0; i < n; i++) { tombe += pluie.valeurs[i] * PAS_PLUIE; const l = lame(sol, tombe, humide); nette[i] = l - q; q = l; }
      fait.pluie = tombe; fait.nette = q; eauTombee += tombe * p.surface; eauPartie += q * p.surface;
      if (k === principale && q > 0 && abattement(p.surface, s.pluie.duree) < PLUIE_LARGE) reserves.push(`Une pluie de ${s.pluie.duree < 1 ? `${Math.round(s.pluie.duree * 60)} minutes` : `${Math.round(s.pluie.duree)} h`} couvre rarement ${Math.round(p.surface)} km² d’un coup : la vraie crue de ${e.nom} serait sans doute plus faible.`);
      const t = trajetsDe(bassin!, k);
      onde = router(nette, p.surface, p.tc, t, 1);
      for (let tour = 0; tour < 3 && onde.pointe > 0; tour++) onde = router(nette, p.surface, p.tc, t, etirement(onde.pointe, p.surface));
    }
    if (!onde) return plat(base);
    fait.pointe = base + onde.pointe; fait.heure = onde.heure;
    return { pas: onde.pas, valeurs: Float32Array.from(onde.valeurs, (v) => base + v) };
  });

  // Utile : la pluie et une heure de plus, et chaque crue qui compte jusqu'à ce qu'elle ait perdu la moitié de sa hausse.
  let duree = s.pluie.duree + 1;
  const hausse = parEntree.map((f, k) => f.pointe - entrees[k].debitBase), grande = Math.max(0, ...hausse);
  debits.forEach((c, k) => {
    if (hausse[k] < 0.1 * grande || hausse[k] < 0.3 * entrees[k].debitBase + 0.1 || c.valeurs.length < 3) return;
    const seuil = entrees[k].debitBase + hausse[k] / 2;
    let i = Math.floor(parEntree[k].heure / c.pas);
    while (i < c.valeurs.length && c.valeurs[i] > seuil) i++;
    duree = Math.max(duree, i * c.pas);
  });
  const solIci = eauTombee ? null : solsDe(lieu, undefined), P = s.pluie.cumul;
  return { pluie, debits, duree: Math.min(96, duree), ruissellement: solIci ? (P > 0 ? lame(solIci, P, humide) / P : 0) : eauPartie / eauTombee, parEntree, principale, reserves };
}
