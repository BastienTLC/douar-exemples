// La flotte de l'exemple. Chaque appareil est modélisé en code (forge.ts) d'après les dimensions publiées
// d'une machine réelle ; sa fiche cite la page d'où viennent les chiffres.

import type { Drone } from '../types';
import { anafi } from './anafi';
import { cargo } from './cargo';
import { elios } from './elios';
import { m350 } from './m350';
import { noa } from './noa';
import { vtol } from './vtol';

export const FLOTTE: Drone[] = [m350, anafi, noa, elios, vtol, cargo];
