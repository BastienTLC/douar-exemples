// Le KMZ de DJI Pilot 2 : `wpmz/template.kml` (ce que l'on modifie dans l'application) et
// `wpmz/waylines.wpml` (ce que l'appareil exécute). Balises et valeurs d'après la documentation « DJI WPML » de
// Cloud API (common-element, template-kml, waylines-wpml), codes d'appareils d'après sa page Product Supported.
// Quelques balises absentes de la documentation (payloadSubEnumValue, waypointHeadingAngleEnable…) viennent de
// missions réelles publiées par DJI et des utilisateurs. Toutes les hauteurs sont relatives au décollage
// (`relativeToStartPoint`), jamais en EGM96.

import type { FicheDrone, Trajectoire } from '../types';
import { NOTE_RELATIF, ecartCap, preparer, route, type Etape, type Meta } from './mission';
import { versEllipsoide } from './geoide';
import { court, fr } from './texte';
import { echapper } from './xml';
import { ecrireZip } from './zip';

/** [modèle, droneEnumValue, droneSubEnumValue, payloadEnumValue ; -1 = selon la nacelle montée]. */
const APPAREILS: [RegExp, number, number, number][] = [
  [/(matrice|m)\s*4\s*td\b/i, 100, 1, 99], [/(matrice|m)\s*4\s*d\b/i, 100, 0, 98],
  [/(matrice|m)\s*4\s*t\b/i, 99, 1, 89], [/(matrice|m)\s*4\s*e\b/i, 99, 0, 88],
  [/(matrice|m)\s*3\s*td\b/i, 91, 1, 81], [/(matrice|m)\s*3\s*d\b/i, 91, 0, 80],
  [/(mavic|m)\s*3\s*ta\b/i, 77, 3, 129], [/(mavic|m)\s*3\s*(t\b|thermal)/i, 77, 1, 67],
  [/(mavic|m)\s*3\s*(m\b|multispectral)/i, 77, 2, 68], [/(mavic|m)\s*3\s*(e\b|enterprise)/i, 77, 0, 66],
  [/(matrice|m)\s*30\s*t\b/i, 67, 1, 53], [/(matrice|m)\s*30\b/i, 67, 0, 52],
  [/(matrice|m)\s*400\b/i, 103, 0, -1], [/(matrice|m)\s*350\b/i, 89, 0, -1], [/(matrice|m)\s*300\b/i, 60, 0, -1],
];
const NACELLES: [RegExp, number][] = [[/h30\s*t\b/i, 83], [/h30\b/i, 82], [/h20\s*t\b/i, 43], [/h20\s*n\b/i, 61], [/h20\b/i, 42]];

export function codesDji(f: FicheDrone): { drone: number; sous: number; charge: number | null } | null {
  if (!/dji/i.test(f.reference.constructeur + ' ' + f.reference.nom)) return null;
  const a = APPAREILS.find(([r]) => r.test(f.reference.nom));
  if (!a) return null;
  const charge = a[3] >= 0 ? a[3] : NACELLES.find(([r]) => r.test(`${f.camera?.nom ?? ''} ${f.reference.nom}`))?.[1] ?? null;
  return { drone: a[1], sous: a[2], charge };
}

const b = (nom: string, v: string | number) => `<wpml:${nom}>${typeof v === 'number' ? court(v) : v}</wpml:${nom}>`;
const cap180 = (c: number) => ((((c + 180) % 360) + 360) % 360) - 180;

export async function versDji(t: Trajectoire, f: FicheDrone, meta: Meta): Promise<{ octets: Uint8Array; notes: string[] }> {
  const m = preparer(t, f, meta), codes = codesDji(f), notes = [NOTE_RELATIF(meta.solDepart), ...m.notes], e = m.etapes.slice();
  // L'application veut au moins deux points.
  if (e.length === 1) e.unshift({ ...e[0], ...m.depart, p: [m.depart.p[0], m.depart.p[1], meta.solDepart + m.montee], h: m.montee, photo: false, attente: 0, pas: 0 });
  const hMax = Math.max(m.montee, ...e.map((q) => q.h)), retour = Math.max(2, hMax, Math.min(120, hMax + 10));
  const vitesse = Math.min(15, Math.max(1, meta.vitesse || f.vitesseCroisiere)), finir = m.pose ? 'autoLand' : 'goHome';

  const config = [
    '<wpml:missionConfig>', b('flyToWaylineMode', 'safely'), b('finishAction', finir),
    b('exitOnRCLost', 'executeLostAction'), b('executeRCLostAction', 'goBack'), b('takeOffSecurityHeight', Math.max(2, m.montee)),
  ];
  const appareil = codes ? [
    `<wpml:droneInfo>${b('droneEnumValue', codes.drone)}${b('droneSubEnumValue', codes.sous)}</wpml:droneInfo>`,
    codes.charge === null ? '' : `<wpml:payloadInfo>${b('payloadEnumValue', codes.charge)}${b('payloadSubEnumValue', 0)}${b('payloadPositionIndex', 0)}</wpml:payloadInfo>`,
  ] : [];
  const vTransit = b('globalTransitionalSpeed', vitesse), rth = b('globalRTHHeight', retour);

  let groupe = 0, nacelle = NaN, coupe = 0;
  const points = e.map((q, i) => {
    const av = e[i - 1], ap = e[i + 1];
    // Tout droit d'un point à l'autre. Sans arrêt, l'appareil arrondit l'angle : on borne ce raccourci à 1 m.
    let virage = 'toPointAndStopWithDiscontinuityCurvature', amorti = 0;
    if (av && ap && !q.photo && !q.attente) {
      const d = (x: Etape, y: Etape) => Math.hypot(x.p[0] - y.p[0], x.p[1] - y.p[1], x.p[2] - y.p[2]), L = Math.min(d(av, q), d(q, ap));
      const a = q.p.map((x, c) => (x - av.p[c]) / d(av, q)), z = q.p.map((x, c) => (ap.p[c] - x) / d(q, ap));
      const tourne = Math.acos(Math.min(1, Math.max(-1, a[0] * z[0] + a[1] * z[1] + a[2] * z[2])));
      amorti = Math.floor(Math.min(0.45 * L, 10, Math.max(0.2, 1 / Math.max(0.01, Math.sin(tourne / 2)))) * 100) / 100;
      if (amorti >= 0.2 && tourne < 2.4) { virage = 'toPointAndPassWithContinuityCurvature'; coupe = Math.max(coupe, amorti * Math.sin(tourne / 2)); } else amorti = 0;
    }
    const versSuite = ap && Math.hypot(ap.p[0] - q.p[0], ap.p[1] - q.p[1]) > 1 ? route(q.p, ap.p) : null;
    const libre = !q.capImpose && (versSuite === null || ecartCap(versSuite, q.cap) < 45);
    const actions: string[] = [], position = b('payloadPositionIndex', 0);
    const action = (nom: string, p: string) => `<wpml:action>${b('actionId', actions.length)}${b('actionActuatorFunc', nom)}<wpml:actionActuatorFuncParam>${p}</wpml:actionActuatorFuncParam></wpml:action>`;
    const photo = position + b('fileSuffix', `p${i + 1}`) + b('payloadLensIndex', 'wide') + b('useGlobalPayloadLensIndex', 0);
    const groupes: string[] = [];
    const grouper = (de: number, a: number, declencheur: string, liste: string) => groupes.push(`<wpml:actionGroup>${b('actionGroupId', groupe++)}${b('actionGroupStartIndex', de)}${b('actionGroupEndIndex', a)}${b('actionGroupMode', 'sequence')}<wpml:actionTrigger>${declencheur}</wpml:actionTrigger>${liste}</wpml:actionGroup>`);
    if (f.camera && !(Math.abs(q.nacelle - nacelle) < 1)) {
      nacelle = q.nacelle;
      actions.push(action('gimbalRotate', position + b('gimbalHeadingYawBase', 'north') + b('gimbalRotateMode', 'absoluteAngle') + b('gimbalPitchRotateEnable', 1) + b('gimbalPitchRotateAngle', q.nacelle) + b('gimbalRollRotateEnable', 0) + b('gimbalRollRotateAngle', 0) + b('gimbalYawRotateEnable', 0) + b('gimbalYawRotateAngle', 0) + b('gimbalRotateTimeEnable', 0) + b('gimbalRotateTime', 0)));
    }
    if (q.attente > 0) actions.push(action('hover', b('hoverTime', q.attente)));
    if (q.photo) actions.push(action('takePhoto', photo));
    if (actions.length) grouper(i, i, b('actionTriggerType', 'reachPoint'), actions.join(''));
    if (q.pas > 0 && ap && av?.pas !== q.pas) { // le groupe court jusqu'à la fin de la suite de photos
      let fin = i + 1;
      while (e[fin].pas === q.pas && e[fin + 1]) fin++;
      actions.length = 0;
      grouper(i, fin, b('actionTriggerType', 'multipleDistance') + b('actionTriggerParam', q.pas), action('takePhoto', photo));
    }

    const ici = `<Point><coordinates>${court(q.lon, 8)},${court(q.lat, 8)}</coordinates></Point>${b('index', i)}`;
    // Chez DJI, la vitesse d'un point vaut pour le trajet qui en PART.
    const v = b('waypointSpeed', Math.min(15, Math.max(1, (ap ?? q).v)));
    const nez = `<wpml:waypointHeadingParam>${b('waypointHeadingMode', libre ? 'followWayline' : 'smoothTransition')}${b('waypointHeadingAngle', libre ? 0 : cap180(q.cap))}${b('waypointPoiPoint', '0.000000,0.000000,0.000000')}${b('waypointHeadingAngleEnable', libre ? 0 : 1)}${b('waypointHeadingPathMode', 'followBadArc')}${b('waypointHeadingPoiIndex', 0)}</wpml:waypointHeadingParam>`;
    const tour = `<wpml:waypointTurnParam>${b('waypointTurnMode', virage)}${b('waypointTurnDampingDist', amorti)}</wpml:waypointTurnParam>${b('useStraightLine', 1)}`;
    // En mode relatif, DJI Pilot 2 écrit la même hauteur dans `ellipsoidHeight` et `height` (vu dans ses fichiers).
    const h = court(q.h, 2), actes = groupes.join('\n');
    return {
      modele: `<Placemark>${ici}${b('ellipsoidHeight', h)}${b('height', h)}${b('useGlobalHeight', 0)}${b('useGlobalSpeed', 0)}${v}${b('useGlobalHeadingParam', 0)}${nez}${b('useGlobalTurnParam', 0)}${tour}${b('gimbalPitchAngle', q.nacelle)}${actes}</Placemark>`,
      route: `<Placemark>${ici}${b('executeHeight', h)}${v}${nez}${tour}${actes}</Placemark>`,
    };
  });

  const entete = '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:wpml="http://www.dji.com/wpmz/1.0.6">\n<Document>\n', pied = '\n</Document>\n</kml>\n';
  const maintenant = Date.now(), hSolDepart = versEllipsoide(meta.solDepart, m.depart.lon, m.depart.lat);
  const modele = entete + [
    b('author', 'Douar'), `<wpml:createTime>${maintenant}</wpml:createTime>`, `<wpml:updateTime>${maintenant}</wpml:updateTime>`,
    ...config, b('takeOffRefPoint', `${court(m.depart.lat, 8)},${court(m.depart.lon, 8)},${court(hSolDepart)}`), b('takeOffRefPointAGLHeight', 0), vTransit, rth, ...appareil, '</wpml:missionConfig>',
    '<Folder>', `<name>${echapper(meta.nom)}</name>`, b('templateType', 'waypoint'), b('templateId', 0),
    `<wpml:waylineCoordinateSysParam>${b('coordinateMode', 'WGS84')}${b('heightMode', 'relativeToStartPoint')}${b('positioningType', 'GPS')}</wpml:waylineCoordinateSysParam>`,
    b('autoFlightSpeed', vitesse), b('globalHeight', Math.max(2, e[0].h)), b('caliFlightEnable', 0), b('gimbalPitchMode', 'usePointSetting'),
    `<wpml:globalWaypointHeadingParam>${b('waypointHeadingMode', 'followWayline')}${b('waypointHeadingAngle', 0)}${b('waypointPoiPoint', '0.000000,0.000000,0.000000')}${b('waypointHeadingPathMode', 'followBadArc')}${b('waypointHeadingPoiIndex', 0)}</wpml:globalWaypointHeadingParam>`,
    b('globalWaypointTurnMode', 'toPointAndStopWithDiscontinuityCurvature'), b('globalUseStraightLine', 1), ...points.map((p) => p.modele),
    `<wpml:payloadParam>${b('payloadPositionIndex', 0)}${b('imageFormat', 'wide')}</wpml:payloadParam>`, '</Folder>',
  ].filter(Boolean).join('\n') + pied;
  const lignes = entete + [
    ...config, vTransit, rth, ...appareil, '</wpml:missionConfig>',
    '<Folder>', b('templateId', 0), b('executeHeightMode', 'relativeToStartPoint'), b('waylineId', 0), b('autoFlightSpeed', vitesse), ...points.map((p) => p.route), '</Folder>',
  ].filter(Boolean).join('\n') + pied;

  if (!codes) {
    notes.unshift(/dji/i.test(f.reference.constructeur)
      ? `DJI ne publie pas de code WPML pour « ${f.reference.nom} » : le fichier ne nomme pas l’appareil et DJI Pilot 2 peut le refuser.`
      : `« ${f.reference.nom} » n’est pas un appareil DJI : ce fichier ne nomme aucun appareil et DJI Pilot 2 peut le refuser. Choisissez plutôt QGroundControl ou ArduPilot.`);
  } else if (codes.charge === null) notes.push('La charge utile montée n’a pas de code public : choisissez-la dans DJI Pilot 2 après l’import.');
  notes.push(m.pose ? 'L’appareil se pose au dernier point, juste au-dessus du lieu d’atterrissage prévu.' : `Le vol finit par un retour automatique à ${fr(retour)} m au-dessus du décollage.`);
  notes.push(`Perte de liaison : retour en ligne droite à ${fr(retour)} m au-dessus du décollage. Vérifiez qu’aucun obstacle ne dépasse cette hauteur.`);
  if (coupe > 0.05) notes.push(`Aux virages sans arrêt, l’appareil coupe l’angle (${fr(Math.min(1, coupe))} m au plus visé) : gardez cette marge.`);
  if (e.some((q) => q.v > 15) || (meta.vitesse || 0) > 15) notes.push('Vitesses ramenées à 15 m/s, le maximum d’une mission DJI.');
  if (m.photos.aLaDistance) notes.push(`Photos déclenchées à la distance (${m.photos.nombre} prévues).`);
  notes.push('Ouvrez la mission dans DJI Pilot 2 et contrôlez chaque hauteur avant de décoller.');
  return { octets: await ecrireZip([{ nom: 'wpmz/template.kml', texte: modele }, { nom: 'wpmz/waylines.wpml', texte: lignes }]), notes };
}
