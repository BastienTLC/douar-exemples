// Le mode pro : un instrument de lecture du terrain. Une planche d'estompe grise, sombre et mate, où chaque couleur est une
// mesure, une seule à la fois. Tout ce qui est coloré a sa légende dans LEGENDES, d'où viennent aussi les couleurs du shader.

import type { Branche, Habillage, MoteurCommun, Option } from '../../types';
import { type Calque, LEGENDES, type Legende, ROSE } from './legendes';
import { type Etat, Planche } from './passe';
import { PALETTE, STYLE, reglages } from './theme';

export { LEGENDES, type Calque, type Classe, type Legende } from './legendes';
/** La légende à montrer pour une valeur de l'option `calque` ; null pour « aucun ». */
export const legende = (calque: string): Legende | null => (LEGENDES as Record<string, Legende>)[calque] ?? null;

const NOMS: [Calque, string][] = [['aucun', 'Relief seul'], ['pentes', 'Pentes'], ['exposition', 'Exposition'], ['altitude', 'Tranche d’altitude'], ['visible', 'Visible d’ici'], ['ensoleillement', 'Heures au soleil']];
const secteurs = ROSE.map((nom, k) => ({ id: String(k), nom }));

function options(e: Etat): Option[] {
  return [
    { sorte: 'choix', cle: 'calque', nom: 'Couleurs', aide: 'Une seule mesure à la fois.', valeur: e.calque, choix: NOMS.map(([id, nom]) => ({ id, nom })) },
    { sorte: 'glissiere', cle: 'opacite', nom: 'Force des couleurs', valeur: Math.round(e.opacite * 100), min: 20, max: 100, pas: 5, unite: '%' },
    { sorte: 'choix', cle: 'secteurDe', nom: 'Versants, de', aide: 'Dans le sens horaire : de N à E garde N, NE et E. S’applique au calque affiché.', valeur: e.secteur ? String(e.secteur.de) : 'tous', choix: [{ id: 'tous', nom: 'Tous' }, ...secteurs] },
    { sorte: 'choix', cle: 'secteurA', nom: 'à', valeur: String(e.secteur?.a ?? 2), choix: secteurs },
    { sorte: 'coche', cle: 'filtrer', nom: 'Seulement dans la tranche d’altitude', valeur: e.filtrer },
    { sorte: 'glissiere', cle: 'bas', nom: 'Altitude basse', valeur: e.bas, min: 0, max: 4800, pas: 50, unite: 'm' },
    { sorte: 'glissiere', cle: 'haut', nom: 'Altitude haute', valeur: e.haut, min: 0, max: 4800, pas: 50, unite: 'm' },
    { sorte: 'coche', cle: 'fixe', nom: 'Garder le point de vue', aide: 'Pour « Visible d’ici » : sinon il suit le centre de l’écran.', valeur: e.fixe },
    { sorte: 'coche', cle: 'ombres', nom: 'Ombres du soleil', aide: 'À l’heure affichée, relief seul.', valeur: e.ombres },
    { sorte: 'coche', cle: 'courbes', nom: 'Courbes de niveau', aide: '10 m, maîtresses 50 m.', valeur: e.courbes },
    { sorte: 'choix', cle: 'grille', nom: 'Quadrillage 1 km', valeur: e.grille, choix: [{ id: 'aucun', nom: 'Aucun' }, { id: 'utm', nom: 'UTM' }, { id: 'lambert', nom: 'Lambert 93' }] },
  ];
}

export interface BranchePro extends Branche { /** Pour les essais. */ planche: Planche }
async function brancher(m: MoteurCommun): Promise<BranchePro> {
  const planche = await Planche.creer(m), e = planche.etat; let a = 2;
  m.ajouter('pro', planche, 0);
  const b: BranchePro = {
    planche, options: options(e),
    regler(cle, v) {
      switch (cle) {
        case 'calque': e.calque = v as Calque; break;
        case 'opacite': e.opacite = Number(v) / 100; break;
        case 'secteurDe': e.secteur = v === 'tous' ? null : { de: Number(v), a }; break;
        case 'secteurA': a = Number(v); if (e.secteur) e.secteur.a = a; break;
        case 'bas': case 'haut': e[cle] = Number(v); break;
        case 'filtrer': case 'ombres': case 'courbes': e[cle] = Boolean(v); break;
        case 'fixe': e.fixe = Boolean(v); break;
        case 'grille': e.grille = v as Etat['grille']; break;
        default: return;
      }
      b.options = options(e); m.redessiner();
    },
    lire: (x, y) => planche.lire(x, y),
    retirer: () => m.retirer('pro'),
  };
  return b;
}

export const PRO: Habillage = { id: 'pro', style: STYLE, reglages, palette: PALETTE, theme: 'sombre', brancher, cadence: 0, finesse: 1 };
