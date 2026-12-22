// Les missions MAVLink : fichier .plan de QGroundControl (JSON v2) et liste « QGC WPL 110 » d'ArduPilot.
// Vérifié dans le code de QGroundControl (MissionItem::load, SimpleMissionItem::load, CameraSection) et
// d'ArduPilot (AP_Mission.cpp, ArduCopter/mode_auto.cpp).

import type { FicheDrone, Trajectoire } from '../types';
import { NOTE_RELATIF, preparer, type Meta, type MissionVol } from './mission';
import { versEgm96 } from './geoide';
import { fr } from './texte';

/** Un ordre MAVLink. `NaN` = « ne pas s'en occuper » (null dans un .plan). */
interface Ordre { cmd: number; frame: number; p: number[] }

const REL = 3, SANS_POSITION = 2; // MAV_FRAME_GLOBAL_RELATIVE_ALT, MAV_FRAME_MISSION

function ordres(m: MissionVol, f: FicheDrone, cible: 'px4' | 'ardupilot'): Ordre[] {
  const vtol = f.famille === 'vtol', ardu = cible === 'ardupilot', r: Ordre[] = [], faire = (cmd: number, ...p: number[]) => r.push({ cmd, frame: SANS_POSITION, p: [...p, 0, 0, 0, 0, 0, 0, 0].slice(0, 7) });
  const libre = ardu ? 0 : NaN;
  r.push({ cmd: vtol ? 84 : 22, frame: REL, p: [0, 0, 0, libre, m.depart.lat, m.depart.lon, m.montee] });
  let v = -1, nacelle = NaN, photo = 0, pas = 0;
  for (const e of m.etapes) {
    // Un ordre placé avant un point vaut pour le trajet qui y mène.
    const cap = ardu && e.capImpose;
    // ArduCopter remet le cap par défaut en abordant chaque point ; le PREMIER ordre de la file part avant cette
    // remise à zéro, les suivants après. On redonne donc la vitesse d'abord, pour que le cap (115) tienne.
    if (Math.abs(e.v - v) > 0.25 || cap) { faire(178, vtol ? 0 : 1, Math.round(e.v * 100) / 100, -1); v = e.v; }
    // -90 = à la verticale ; dernier paramètre 2 = MAV_MOUNT_MODE_MAVLINK_TARGETING.
    if (f.camera && !(Math.abs(e.nacelle - nacelle) < 1)) { faire(205, Math.round(e.nacelle * 10) / 10, 0, 0, 0, 0, 0, 2); nacelle = e.nacelle; }
    if (cap) faire(115, Math.round(e.cap), 0, 0, 0);
    r.push({ cmd: 16, frame: REL, p: [vtol ? 0 : e.attente, 0, 0, e.capImpose && !ardu ? Math.round(e.cap) : libre, e.lat, e.lon, e.h] });
    if (e.photo) { if (ardu) faire(203, 0, 0, 0, 0, 1); else r.push({ cmd: 2000, frame: SANS_POSITION, p: [0, 0, 1, ++photo, NaN, NaN, NaN] }); }
    // 206 : une photo tous les n mètres, la première tout de suite ; 0 arrête.
    if (e.pas !== pas) { if (e.pas > 0) faire(206, Math.round(e.pas * 100) / 100, 0, 1); else faire(206, 0); pas = e.pas; }
  }
  if (pas) faire(206, 0);
  if (m.pose) r.push({ cmd: vtol ? 85 : 21, frame: REL, p: [0, 0, 0, libre, m.pose.lat, m.pose.lon, m.pose.h] });
  else faire(20);
  return r;
}

function notes(m: MissionVol, f: FicheDrone, meta: Meta, ardu: boolean): string[] {
  const n = [NOTE_RELATIF(meta.solDepart), ...m.notes];
  if (m.pose && !m.pose.auDepart) n.push('Le vol se termine ailleurs qu’au décollage : l’appareil se pose sur place.');
  if (!m.pose) n.push(`La mission finit par un retour automatique, en ligne droite : réglez son altitude (${ardu ? 'RTL_ALT' : 'RTL_RETURN_ALT'}) au-dessus de tous les obstacles.`);
  if (f.famille === 'vtol') n.push('Vitesses données en vitesse air : le vent change la vitesse au sol. Les virages d’une aile coupent les angles : gardez de la marge.');
  else if (ardu && m.etapes.some((e) => e.capImpose)) n.push('Le cap est imposé par l’ordre CONDITION_YAW avant les points où l’appareil doit regarder ailleurs que devant lui.');
  if (m.photos.aLaDistance) n.push(`Photos déclenchées à la distance (${m.photos.nombre} prévues) : la caméra doit être branchée à l’autopilote.`);
  if (f.reference.constructeur.toUpperCase().includes('DJI')) n.push('Les appareils DJI ne lisent pas ce format : pour eux, exportez le KMZ DJI.');
  else n.push(`Ce fichier suppose un autopilote ${ardu ? 'ArduPilot' : 'PX4'} : vérifiez que « ${f.reference.nom} » accepte ce type de mission.`);
  n.push('Relisez la mission dans le logiciel au sol, sur son relief, avant de la charger dans l’appareil.');
  return n;
}

export function versPlan(t: Trajectoire, f: FicheDrone, meta: Meta) {
  const m = preparer(t, f, meta), o = ordres(m, f, 'px4'), vtol = f.famille === 'vtol', v = meta.vitesse || f.vitesseCroisiere;
  const nul = (x: number) => (Number.isFinite(x) ? x : null), rond = (x: number, n: number) => Math.round(x * 10 ** n) / 10 ** n;
  const items = o.map((c, i) => {
    const p = c.p.map((x, k) => nul(c.frame === REL ? rond(x, k === 6 ? 3 : 8) : x));
    const base = { autoContinue: true, command: c.cmd, doJumpId: i + 1, frame: c.frame, params: p, type: 'SimpleItem' };
    return c.frame === REL ? { AMSLAltAboveTerrain: null, Altitude: p[6], AltitudeMode: 1, ...base } : base;
  });
  const plan = {
    fileType: 'Plan',
    geoFence: { circles: [], polygons: [], version: 2 },
    groundStation: 'QGroundControl',
    mission: {
      cruiseSpeed: vtol ? v : 15, firmwareType: 12, globalPlanAltitudeMode: 1, hoverSpeed: vtol ? 5 : v, items,
      plannedHomePosition: [rond(m.depart.lat, 8), rond(m.depart.lon, 8), rond(versEgm96(meta.solDepart, m.depart.lon, m.depart.lat), 2)],
      // MAV_TYPE_VTOL_FIXEDROTOR (rotors de levage fixes et hélice de croisière) ou MAV_TYPE_QUADROTOR.
      vehicleType: vtol ? 22 : 2, version: 2,
    },
    rallyPoints: { points: [], version: 2 },
    version: 1,
  };
  return { texte: JSON.stringify(plan, null, 4), notes: [...notes(m, f, meta, false), 'Écrit pour PX4. Pour ArduPilot, préférez le fichier .waypoints.'] };
}

export function versWaypoints(t: Trajectoire, f: FicheDrone, meta: Meta) {
  const m = preparer(t, f, meta), sol = versEgm96(meta.solDepart, m.depart.lon, m.depart.lat);
  // La ligne 0 est le « home », en altitude absolue : ArduPilot la remplace au décollage par sa propre position.
  // Les ordres sans position gardent le repère 3, comme Mission Planner les écrit.
  const lignes = [[0, 1, 0, 16, 0, 0, 0, 0, m.depart.lat, m.depart.lon, sol, 1], ...ordres(m, f, 'ardupilot').map((c, i) => [i + 1, 0, REL, c.cmd, ...c.p, 1])];
  const texte = 'QGC WPL 110\n' + lignes.map((l) => l.map((x, k) => (k < 4 || k === 11 ? String(x) : x.toFixed(k === 8 || k === 9 ? 8 : k === 10 ? 3 : 4))).join('\t')).join('\n') + '\n';
  return { texte, notes: [...notes(m, f, meta, true), `Altitude du « home » écrite au niveau de la mer EGM96 (${fr(sol)} m), celle des GPS.`] };
}
