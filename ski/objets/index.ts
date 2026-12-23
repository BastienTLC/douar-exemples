// Tout ce qui est posé sur la montagne, dans l'ordre où cela se dessine : le ruban au sol, les remontées, le skieur,
// les flocons, puis les noms.
import type { Moteur } from '../rendu/moteur';
import type { Station } from '../types';
import { Etiquettes } from './etiquettes';
import { Flocons } from './flocons';
import { Remontees } from './remontees';
import { Skieur } from './skieur';
import { Sol } from './sol';
import { PasseTrajet } from './trajet';

export { cibler } from './cibler';
export interface Objets { sol: Sol; trajet: PasseTrajet; remontees: Remontees; skieur: Skieur; flocons: Flocons; etiquettes: Etiquettes; /** À appeler après `moteur.station = s`. */ station(s: Station | null): void }

/** Compile les passes et les ajoute au moteur, par-dessus celles qui y sont déjà (neige, pistes, forêt). */
export async function poserObjets(m: Moteur): Promise<Objets> {
  const sol = new Sol(m.map), [trajet, remontees, skieur, flocons, etiquettes] = await Promise.all([PasseTrajet.creer(m, sol), Remontees.creer(m, sol), Skieur.creer(m, sol), Flocons.creer(m), Etiquettes.creer(m, sol)]);
  etiquettes.eviter = () => skieur.etat();
  const passes = { sol, trajet, remontees, skieur, flocons, etiquettes }; for (const [nom, p] of Object.entries(passes)) m.ajouter(nom, p);
  const station = (s: Station | null) => { trajet.montrer(null); skieur.mettre(null); remontees.station(s); etiquettes.station(s); };
  if (m.station) station(m.station);
  return { ...passes, station };
}
