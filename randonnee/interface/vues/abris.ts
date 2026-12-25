// « Où m'abriter ? » : les toits les plus proches, par temps de marche. Rien n'est promis : ouvert, plein ou fermé, la
// carte ne le sait pas.
import type { Contexte, Vue } from '../contexte';
import { h } from '../dom';
import { distance, duree, metres } from '../nombres';
import type { AbriProche } from '../../types';
import { bloc, bouton, ligneLieu, note, pourDormir } from './commun';

export function abris(c: Contexte): Vue {
  const zone = h('div.attend', null, note('Recherche des abris autour de vous…')), ici = c.ici();
  const lignes = (l: AbriProche[]) => h('ol.lignes.lignes--grandes', null, ...l.map((x) => ligneLieu(c, x.lieu, [pourDormir(x.lieu), Number.isFinite(x.lieu.z) && metres(x.lieu.z)].filter(Boolean).join(', '), [duree(x.duree), distance(x.distance)])));
  // Deux listes : un abri à vol d'oiseau peut être derrière une falaise, il ne doit pas passer pour le plus proche.
  const montrer = (tous: AbriProche[], fini: boolean) => {
    const l = tous.filter((x) => x.lieu.etat !== 'detruit'), oui = l.filter((x) => x.parChemin), non = l.filter((x) => !x.parChemin); if (!l.length) { zone.replaceChildren(note('Aucun abri connu à proximité.')); return; }
    zone.replaceChildren(...(oui.length ? [bloc('Par les chemins', lignes(oui))] : []), ...(!fini ? [note('Recherche des chemins…')] : []),
      ...(non.length ? [bloc('À vol d’oiseau', note(fini ? 'Aucun chemin trouvé : le terrain peut barrer la route.' : 'Le terrain peut barrer la route.'), lignes(non))] : []), note('Temps estimés, sans pause. Un abri peut être plein ou fermé : appelez le refuge si vous le pouvez.'));
  };
  async function chercher() {
    try { montrer(await c.actions.abrisProches((l) => montrer(l, false)), true); } catch (e) { console.error(e); zone.replaceChildren(note('La recherche n’a pas abouti.'), bouton(null, 'Réessayer', () => c.refaire('abris'))); }
  }
  void chercher();
  return { titre: 'Où m’abriter ?', sous: ici?.sur ? 'Depuis votre position' : 'Depuis le centre de la carte', corps: [...(ici?.sur ? [] : [bouton('ici', 'Partir de ma position', () => { c.actions.gps(true); c.actions.suivre(true); })]), zone], cran: 1 };
}
