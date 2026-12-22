// Le hangar : choisir un appareil, le tourner dans la lumière, lancer ses moteurs, lire sa fiche.

import type { Drone, FicheDrone } from '../types';
import type { Vitrine } from '../rendu/drone';
import { nombre } from './toile';

const $ = (id: string) => document.getElementById(id)!;

/** Les lignes de la fiche : libellé, valeur, champ d'origine (pour marquer les estimations). */
function lignes(f: FicheDrone): [string, string, keyof FicheDrone][] {
  const l: [string, string, keyof FicheDrone][] = [
    ['Envergure', `${nombre(f.envergure * 100)} cm`, 'envergure'],
    ['Masse au décollage', `${nombre(f.masse, f.masse < 10 ? 2 : 1)} kg`, 'masse'],
    ['Charge utile', f.chargeUtile ? `${nombre(f.chargeUtile, f.chargeUtile < 10 ? 1 : 0)} kg` : 'aucune', 'chargeUtile'],
    ['Autonomie', `${nombre(f.autonomie)} min`, 'autonomie'],
    ['Batterie', `${nombre(f.batterie)} Wh`, 'batterie'],
    ['Croisière', `${nombre(f.vitesseCroisiere * 3.6)} km/h`, 'vitesseCroisiere'],
    ['Vitesse maxi', `${nombre(f.vitesseMax * 3.6)} km/h`, 'vitesseMax'],
    ['Vent maxi', `${nombre(f.ventMax * 3.6)} km/h`, 'ventMax'],
  ];
  if (f.rayonVirage) l.push(['Virage mini', `${nombre(f.rayonVirage)} m`, 'rayonVirage']);
  if (f.lidar) l.push(['LiDAR', f.lidar.nom, 'lidar'], ['Portée', `${nombre(f.lidar.portee)} m`, 'lidar'], ['Mesures', `${nombre(f.lidar.pointsParSeconde / 1000)} 000 /s`, 'lidar']);
  if (f.camera) l.push(['Caméra', f.camera.nom, 'camera']);
  l.push(['Position', f.gnss.rtk ? `RTK, ${nombre(f.gnss.horizontale * 100)} cm` : `± ${nombre(f.gnss.horizontale, 1)} m`, 'gnss']);
  l.push(['Classe CE', f.classe ?? 'sans', 'classe']);
  if (f.bruit) l.push(['Bruit', `${nombre(f.bruit.db)} dB(A) à ${nombre(f.bruit.distance)} m`, 'bruit']);
  return l;
}

export function hangar(flotte: Drone[], vitrine: () => Vitrine, choisir: (d: Drone) => void) {
  const boite = $('hangar') as HTMLDialogElement, liste = $('hangar-liste'), fiche = $('hangar-fiche'), regime = $('hangar-regime') as HTMLInputElement;
  let vu = flotte[0];
  const montrer = (d: Drone) => {
    vu = d;
    liste.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === d.fiche.id)));
    vitrine().montrer(d);
    const f = d.fiche;
    fiche.innerHTML = `<h2></h2><p></p><dl>${lignes(f).map(([a, b, k]) => `<div><dt>${a}</dt><dd>${f.estimes.includes(k) ? '≈ ' : ''}${b}</dd></div>`).join('')}</dl><small>Modèle dessiné pour cet exemple, sans lien avec le constructeur. Chiffres de <a target="_blank" rel="noopener"></a>${f.estimes.length ? ' ; ≈ et le modèle de vol : estimations' : ''}.</small><button type="button" class="fort">Prendre cet appareil</button>`;
    fiche.querySelector('h2')!.textContent = f.nom;
    fiche.querySelector('p')!.textContent = f.usage;
    const a = fiche.querySelector('a')!;
    a.href = f.reference.source; a.textContent = f.reference.constructeur;
    fiche.querySelector('button')!.addEventListener('click', () => { boite.close(); choisir(vu); });
  };
  for (const d of flotte) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.id = d.fiche.id; b.innerHTML = '<b></b><span></span>';
    b.querySelector('b')!.textContent = d.fiche.nom; b.querySelector('span')!.textContent = d.fiche.usage;
    b.addEventListener('click', () => montrer(d));
    liste.append(b);
  }
  regime.addEventListener('input', () => (vitrine().regime = +regime.value));
  $('hangar-fermer').addEventListener('click', () => boite.close());
  boite.addEventListener('click', (e) => { if (e.target === boite) boite.close(); });
  return { ouvrir(d: Drone) { boite.showModal(); montrer(d); } };
}
