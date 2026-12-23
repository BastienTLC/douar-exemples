import { lireStation } from '../donnees/station';
import { ouvrir } from '../scene';
const s = await lireStation(new URLSearchParams(location.search).get('station') ?? 'courchevel');
const v = await ouvrir('carte', s, { terrain: 'mesh', buildings: 'mesh', vegetation: 'hidden', roads: 'hidden', water: 'hidden', colorMode: 'shaded', terrainColors: 'custom', terrainColor: '#f2f6fb', viewDistance: 14000, buildingsRadius: 1500, edl: false });
Object.assign(window, { ski: v });
v.map.on('idle', () => { (window as unknown as { pret: boolean }).pret = true; });
