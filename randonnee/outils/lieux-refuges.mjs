// refuges.info (CC BY-SA 2.0) → des lieux et leurs fiches, nettoyées de tout contact privé.
import { readFileSync, readdirSync } from 'node:fs';
import { toL93 } from './geo.mjs';
import { nettoyer, ouverture, site, telephone } from './textes.mjs';

const TYPES = { 7: 'cabane', 9: 'gite', 10: 'refuge', 23: 'source', 28: 'abri', 29: 'grotte', 3: 'passage' };
const oui = (v) => (v?.valeur === 'Oui' ? true : v?.valeur === 'Non' ? false : null);

export function refuges(brut, retires) {
  const P = new Map(), date = [];
  for (const f of readdirSync(`${brut}/refuges`)) if (f !== 'massifs.json') for (const x of JSON.parse(readFileSync(`${brut}/refuges/${f}`, 'utf8')).features) P.set(x.id, x);
  const o = [];
  for (const [id, { geometry, properties: p }] of P) {
    const t = p.type.id, genre0 = TYPES[t]; if (!genre0) continue;
    const nom = p.nom.replace(/\s+/g, ' ').trim(), c = p.info_comp ?? {}, garde = t === 9 || t === 10, [x, y] = toL93(...geometry.coordinates), v = p.etat?.valeur ?? '', e = p.etat?.id;
    const etat = e === 'cle_a_recuperer' ? 'cle' : /^Détruit/.test(v) ? 'detruit' : e === 'fermeture' ? 'ferme' : '';
    const places = Number.isFinite(p.places?.valeur) && t !== 23 && t !== 3 && t !== 28 ? p.places.valeur : -1;
    let genre = genre0;
    if (t === 7) genre = /bivou?ac|bivacco/i.test(nom) ? 'bivouac' : oui(c.manque_un_mur) === true && !(places > 0) ? 'abri' : 'cabane';
    // Le site range en « gîte d'étape » bien des refuges de montagne (Goûter, Lac Blanc) : leur nom le dit.
    if (t === 9 && /^(?:nouveau |grand )?(refuge|rifugio|refugi|refugio|cabane|bivacco)\b/i.test(nom)) genre = 'refuge';
    if (t === 23 && /fontaine|robinet|lavoir|abreuvoir|toilettes|\bwc\b|cimeti[eè]re|point d['’]eau|borne/i.test(nom)) genre = 'fontaine';
    const acces = nettoyer(p.acces?.valeur, retires); let remarque = nettoyer(p.remarque?.valeur, retires);
    const avant = [];
    if (t === 28) avant.push(etat ? 'Bâtiment repéré par refuges.info, inutilisable comme abri.' : 'Bâtiment à investiguer : personne n’a encore confirmé qu’on peut s’y abriter.');
    if (v === 'Débit intermittent') avant.push('Débit intermittent.'); if (v === 'Tari définitivement') avant.push('Tarie, d’après refuges.info.');
    if (v === 'Ouverture sur contact préalable') avant.push('Ouverture sur contact préalable.'); if (oui(c.manque_un_mur) && t === 7) avant.push('Il manque un mur.');
    if (oui(c.cheminee)) avant.push('Cheminée.'); if (c.bois && oui(c.bois)) avant.push('Forêt à moins de 100 m.');
    if (/approximatives/.test(p.coord.precision?.nom ?? '')) avant.push('Position approximative.');
    remarque = [avant.join(' '), remarque].filter(Boolean).join('\n');
    o.push({
      lieu: {
        id: `r${id}`, genre, nom: t === 28 && !etat ? `${nom} (à vérifier)` : v === 'Tari définitivement' ? `${nom} (tarie)` : nom, x, y, z: p.coord.alt > 0 ? p.coord.alt : null, places,
        poele: oui(c.poele), eau: oui(c.eau), matelas: c.places_matelas && Number.isFinite(c.places_matelas.valeur) ? c.places_matelas.valeur > 0 : null, couvertures: oui(c.couvertures), latrines: oui(c.latrines), etat,
      },
      fiche: { acces, remarque, telephone: garde && etat !== 'ferme' && etat !== 'detruit' ? telephone(p.proprio?.valeur) : '', site: garde ? site(p.proprio?.valeur) : '', majLe: (p.date?.derniere_modif ?? '').slice(0, 10), ouverture: garde ? ouverture(remarque) : '' },
    });
    if (p.date?.derniere_modif) date.push(p.date.derniere_modif.slice(0, 10));
  }
  return { lieux: o, date: date.sort().at(-1) };
}
/** Les massifs de refuges.info, avec leurs contours (qui ne servent qu'à la fabrication). */
export const massifs = (brut) => JSON.parse(readFileSync(`${brut}/refuges/massifs.json`, 'utf8')).features.map((f) => ({ id: String(f.properties.id), nom: f.properties.nom, geometrie: f.geometry }));
