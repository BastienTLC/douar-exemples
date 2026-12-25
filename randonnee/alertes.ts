// Ce qu'il vaut mieux savoir avant de partir, déduit du parcours, de l'heure, du ciel et des lieux. Rien d'inventé : une
// alerte dit d'où elle vient, et son absence ne dit pas que tout va bien.
import type { Alerte, Lieu, Mesure, Meteo } from './types';

export interface Autour { lieux: { lieu: Lieu; abscisse: number; ecart: number }[]; meteo: Meteo[] }
const heure = (t: number) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const km = (m: number) => `${(m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: m < 10_000 ? 1 : 0 })} km`;
const KMH = 3.6;

/** Rang du point le plus proche d'une abscisse. */
export function rang(cum: Float64Array, a: number): number { let b = 0, h = cum.length - 1; while (b < h) { const m = (b + h) >> 1; if (cum[m] < a) b = m + 1; else h = m; } return b; }

export function alertes(m: Mesure, depart: number, soleil: { lever: Date | null; coucher: Date | null }, a: Autour, maintenant = Date.now()): Alerte[] {
  const o: Alerte[] = [], fin = depart + m.duree * 1000, passage = (abscisse: number) => depart + m.temps[rang(m.cum, abscisse)] * 1000;
  // --- la nuit : une sortie d'un jour seulement ; au-delà de 12 h de marche, c'est l'affaire des étapes
  if (m.duree > 12 * 3600) o.push({ gravite: 'info', titre: 'Trop long pour une journée', texte: `${Math.round(m.duree / 3600)} h de marche sans les pauses. Découpez-le en étapes.` });
  else if (soleil.coucher && fin > +soleil.coucher) {
    let i = 0; while (i < m.temps.length - 1 && depart + m.temps[i] * 1000 < +soleil.coucher) i++;
    o.push({ gravite: 'danger', titre: 'La nuit avant l’arrivée', texte: `Coucher du soleil à ${heure(+soleil.coucher)}, arrivée vers ${heure(fin)} sans les pauses.`, abscisse: m.cum[i] });
  } else if (soleil.coucher && fin > +soleil.coucher - 3600e3) o.push({ gravite: 'attention', titre: 'Arrivée juste avant la nuit', texte: `Arrivée vers ${heure(fin)} sans les pauses, coucher du soleil à ${heure(+soleil.coucher)}.` });
  // --- le ciel, à l'heure où l'on passe
  for (const p of a.meteo) {
    const h = p.heures.reduce<Meteo['heures'][number] | null>((v, x) => (!v || Math.abs(x.instant - p.passage) < Math.abs(v.instant - p.passage) ? x : v), null);
    if (!h || Math.abs(h.instant - p.passage) > 4 * 3600e3) continue; const quand = `${p.titre}, vers ${heure(p.passage)}`;
    if (h.orage) o.push({ gravite: 'danger', titre: 'Orage possible', texte: `${quand}.` });
    if (h.vent * KMH >= 50) o.push({ gravite: h.vent * KMH >= 70 ? 'danger' : 'attention', titre: `Vent à ${Math.round(h.vent * KMH)} km/h`, texte: `${quand}. Les rafales sont plus fortes.` });
    if (h.neige) o.push({ gravite: 'attention', titre: 'Neige possible', texte: `${quand}, ${Math.round(h.temperature)} °C.` });
    // Refroidissement éolien (formule de l'OMM, valable sous 10 °C et au-dessus de 4,8 km/h).
    const v = h.vent * KMH, r = h.temperature <= 10 && v > 4.8 ? 13.12 + 0.6215 * h.temperature + (0.3965 * h.temperature - 11.37) * v ** 0.16 : h.temperature;
    if (r <= -10) o.push({ gravite: r <= -20 ? 'danger' : 'attention', titre: `Froid ressenti : ${Math.round(r)} °C`, texte: `${quand}.` });
    if (h.temperature >= 30) o.push({ gravite: 'attention', titre: `Chaleur : ${Math.round(h.temperature)} °C`, texte: `${quand}.` });
  }
  // --- l'eau : le plus long tronçon sans point d'eau connu à moins de 150 m
  const eaux = a.lieux.filter((l) => l.lieu.famille === 'eau' && l.ecart <= 150).map((l) => l.abscisse).sort((x, y) => x - y), bornes = [0, ...eaux, m.longueur];
  let trou = 0, ou = 0; for (let i = 1; i < bornes.length; i++) if (bornes[i] - bornes[i - 1] > trou) { trou = bornes[i] - bornes[i - 1]; ou = bornes[i - 1]; }
  if (m.longueur > 8000 && trou > 8000) o.push({ gravite: 'attention', titre: eaux.length ? `${km(trou)} sans point d’eau connu` : 'Aucun point d’eau connu', texte: eaux.length ? 'Remplissez avant. Une source notée peut être à sec.' : 'Partez avec toute votre eau.', abscisse: ou });
  // --- les passages que d'autres ont signalés
  for (const l of a.lieux) if (l.lieu.famille === 'danger' && l.ecart <= 120) o.push({ gravite: 'attention', titre: l.lieu.nom, texte: `Passage délicat signalé, au kilomètre ${(l.abscisse / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}, vers ${heure(passage(l.abscisse))}.`, abscisse: l.abscisse });
  // --- la pente le long de la trace, soutenue
  let raide = 0, debut = 0; for (let i = 1, d = -1; i < m.pente.length; i++) { if (Math.abs(m.pente[i]) >= 45) { if (d < 0) d = i; if (m.cum[i] - m.cum[d] > raide) { raide = m.cum[i] - m.cum[d]; debut = d; } } else d = -1; }
  if (raide >= 100) o.push({ gravite: 'info', titre: 'Très raide', texte: `Plus de 45 % sur ${Math.round(raide / 10) * 10} m d’affilée.`, abscisse: m.cum[debut] });
  // --- la neige, de saison
  const mois = new Date(depart).getMonth(); if (m.haut > 1500 && (mois >= 10 || mois <= 4)) o.push({ gravite: 'attention', titre: 'Neige et avalanches', texte: `Le parcours monte à ${Math.round(m.haut)} m. Lisez le bulletin d’avalanche du jour avant de partir.` });
  if (!m.complete) o.push({ gravite: 'info', titre: 'Altitudes incomplètes', texte: 'Le dénivelé et l’horaire sont sous-estimés.' });
  if (depart < maintenant - 3600e3) o.push({ gravite: 'info', titre: 'Départ dans le passé', texte: 'Choisissez l’heure de départ pour voir la météo et les horaires.' });
  const g = { danger: 0, attention: 1, info: 2 }; return o.sort((x, y) => g[x.gravite] - g[y.gravite] || (x.abscisse ?? 0) - (y.abscisse ?? 0));
}
