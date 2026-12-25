// Un itinéraire balisé : le suivre en entier, ou seulement d'un refuge ou d'un col à l'autre.
import type { Contexte, Vue } from '../contexte';
import { h } from '../dom';
import { distance } from '../nombres';
import { RESEAUX } from '../noms';
import { balise, picto } from '../pictos';
import { bouton, note } from './commun';

export function itineraire(c: Contexte): Vue {
  const i = c.etat.itineraire!, ouvrir = (portion?: [number, number]) => void c.tenter(() => c.actions.ouvrirItineraire(i, portion), 'Cet itinéraire ne s’est pas ouvert.');
  const zone = h('div.portion', { 'aria-live': 'polite' }, note('Recherche des refuges et des cols du parcours…')), long = i.longueur > 45_000;
  void proposer();
  async function proposer() {
    try {
      const t = await c.services.donnees.itineraire(i.id), n = t.morceaux.reduce((s, m) => s + m.length, 0), ligne = new Float64Array(n); let k = 0; for (const m of t.morceaux) { ligne.set(m, k); k += m.length; }
      // Un lieu par kilomètre au plus : la liste reste lisible sur un GR de 900 km.
      const l = (await c.services.donnees.auLongDe(ligne, 600, ['refuge', 'abri', 'col', 'depart'])).filter((x) => x.lieu.nomme).sort((a, b) => a.abscisse - b.abscisse).filter((x, j, a) => !j || x.abscisse - a[j - 1].abscisse > 300 || x.lieu.famille === 'refuge');
      const bouts = [{ nom: 'Début du parcours', a: 0 }, ...l.map((x) => ({ nom: x.lieu.nom, a: x.abscisse })), { nom: 'Fin du parcours', a: i.longueur }];
      const choisir = (nom: string, v: number) => { const s = h('select', { 'aria-label': nom }, ...bouts.map((b, j) => h('option', { value: j, selected: j === v }, `${b.nom} (km ${Math.round(b.a / 1000)})`))); s.addEventListener('change', dire); return h('label.champ', null, h('span', null, nom), s); };
      const premier = bouts.findIndex((b) => b.a > 18_000), de = choisir('De', 0), a = choisir('À', premier > 0 ? premier : bouts.length - 1), dit = h('p.portion__dit'), go = bouton('suite', 'Ouvrir cette portion', () => ouvrir(bornes()), long ? 'poteau' : 'bouton');
      const val = (e: HTMLElement) => bouts[Number(e.querySelector('select')!.value)].a, bornes = (): [number, number] => { const x = val(de), y = val(a); return x < y ? [x, y] : [y, x]; };
      function dire() { const [x, y] = bornes(); dit.textContent = y - x < 1 ? 'Choisissez deux lieux différents.' : `${distance(y - x)} sur ${distance(i.longueur)}`; (go as HTMLButtonElement).disabled = y - x < 1; }
      zone.replaceChildren(h('h2', null, 'Une portion'), de, a, dit, go, ...(t.trous ? [note(`Le tracé a ${t.trous} ${t.trous > 1 ? 'coupures' : 'coupure'} dans OpenStreetMap : vérifiez ces passages sur la carte.`)] : [])); dire();
    } catch { zone.replaceChildren(note(c.etat.enLigne ? 'Le détail de cet itinéraire ne s’est pas chargé.' : 'Sans réseau, le détail de cet itinéraire n’est pas disponible.')); }
  }
  return {
    titre: i.nom || i.ref, sous: `${i.ref && i.nom && !i.nom.includes(i.ref) ? `${i.ref}, ` : ''}${distance(i.longueur)}`, repere: balise(i.reseau),
    corps: [h('p.situe', null, RESEAUX[i.reseau], i.balisage ? `, balisage ${i.balisage}.` : ', balisage non précisé.'), h('button', { class: long ? 'bouton' : 'poteau', onclick: () => ouvrir() }, picto('suite'), h('span', null, 'Suivre en entier')), zone], cran: 1,
  };
}
