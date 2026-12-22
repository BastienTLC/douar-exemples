// La puissance électrique d'un drone selon sa vitesse air et sa montée. Modèle simple, dit tel quel dans la
// page : quantité de mouvement (Glauert) pour les rotors, traînée en v³, énergie potentielle ; sur l'aile,
// la finesse. Il est calé sur la puissance en stationnaire de la fiche, donc sur l'autonomie publiée.

import type { FicheDrone } from '../types';

export const G = 9.81, RHO = 1.225;

/** Watts pour voler à `vAir` (m/s) en montant de `montee` (m/s, négatif = descente). */
export function puissance(f: FicheDrone, vAir: number, montee = 0): number {
  const poids = f.masse * G, monter = (poids * montee) / 0.65, plancher = 0.25 * f.puissanceStationnaire;
  if (f.famille === 'vtol' && f.finesse && vAir >= f.vitesseMin && f.vitesseMin > 0) {
    return Math.max(0.1 * f.puissanceStationnaire, (poids * vAir) / f.finesse / 0.6 + monter);
  }
  // 70 % de la puissance en stationnaire est induite, 30 % de profil ; rendement moteur et hélice 0,8.
  const induite = 0.7 * f.puissanceStationnaire, vi0 = (0.8 * induite) / poids;
  const rapport = Math.sqrt(Math.sqrt(vAir ** 4 / 4 + vi0 ** 4) - vAir ** 2 / 2) / vi0;
  const profil = 0.3 * f.puissanceStationnaire * (1 + vAir ** 2 / 1600);
  const trainee = (0.5 * RHO * f.trainee * vAir ** 3) / 0.8;
  return Math.max(plancher, induite * rapport + profil + trainee + (montee > 0 ? monter : 0.3 * monter));
}

/** Vent moyen (m/s) à une hauteur au-dessus du sol, d'après celui à 10 m : loi puissance, 0,2 en terrain mêlé. */
export const ventA = (v10: number, hauteur: number) => v10 * (Math.max(2, hauteur) / 10) ** 0.2;
/** Part de la batterie que l'on garde toujours. */
export const RESERVE = 0.2;
