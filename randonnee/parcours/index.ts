// Les parcours : lire, tracer, mesurer, compléter, garder, partager, exporter, découper en étapes.
import type { OutilsParcours, Parcours, Traceur as Contrat, V2 } from '../types';
import { completer, raison } from './altitudes';
import { Chemins } from './chemins';
import { etapes } from './etapes';
import { garder, gardes, oublier, ouvrir } from './garder';
import { exporter, gpx } from './gpx';
import { depuisLien, lien } from './lien';
import { identifiant, inverser } from './ligne';
import { lire } from './lire';
import { mesurer } from './mesurer';
import { Traceur } from './traceur';
import { Tuiles } from './tuiles';

type Hauteur = (x: number, y: number) => number | null;

export function creerOutils(o: { hauteur: Hauteur }): OutilsParcours {
  return { lire, altitudes: (p, signal) => completer(p, o.hauteur, signal), mesurer, gpx, exporter, inverser, garder, gardes, ouvrir, oublier, lien, depuisLien, etapes };
}

// Un seul jeu de tuiles par API : le traceur et `chemin` se les partagent.
let commun: { api: string | undefined; cle: string; chemins: Chemins; altitudes: ((p: Parcours) => Promise<Parcours>) } | null = null;
function reseau(api: string | undefined, cle: string, altitudes: (p: Parcours) => Promise<Parcours>): Chemins {
  if (commun?.api !== api || commun?.cle !== cle) commun = { api, cle, chemins: new Chemins(new Tuiles(api, cle), api, cle), altitudes }; commun!.altitudes = altitudes; return commun!.chemins;
}
export function creerTraceur(o: { hauteur: Hauteur; api: string | undefined; cle: string; altitudes(p: Parcours): Promise<Parcours> }): Contrat {
  return new Traceur({ hauteur: o.hauteur, altitudes: o.altitudes, chemins: reseau(o.api, o.cle, o.altitudes) });
}

/**
 * Le plus court chemin à pied (en temps, pente comprise). null : aucun chemin, ou pas de réseau. Rejette seulement si
 * `signal` est coupé. `creerTraceur` doit avoir été appelé : il apporte l'API et la clé.
 */
export async function chemin(depart: V2, arrivee: V2, signal?: AbortSignal): Promise<Parcours | null> {
  if (!commun) throw new Error('chemin() : appeler creerTraceur() d’abord'); if (signal?.aborted) throw raison(signal);
  const t = await commun.chemins.relier(depart, arrivee, { signal }); if (t.etat !== 'ok') return null;
  const p: Parcours = { id: identifiant(), nom: 'Itinéraire', ligne: t.ligne, libre: t.libre, reperes: [], origine: 'trace', creeLe: Date.now() };
  return t.ligne.some(Number.isNaN) ? commun.altitudes(p).catch(() => p) : p;
}
