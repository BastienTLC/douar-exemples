// Atelier du mode pro. ?calque=pentes&grille=utm&soleil=140,25&vue=lon,lat,distance,cap,tangage,altitude (toute option de la branche passe
// par l'adresse) ; `essais()` dans la console compare les calculs du GPU à d'autres, faits autrement (pro.essais.ts).
import { Scene, VIGNEMALE } from '../scene';
import { PRO, type BranchePro } from '../modes/pro';

const q = new URLSearchParams(location.search), nombres = (c: string) => q.get(c)?.split(',').map(Number);
// ?niveau=0|1 : l'appareil simulé, sinon il varie d'un lancement à l'autre avec `--tel`.
if (q.has('niveau')) { const n = q.get('niveau') === '0' ? 4 : 8; for (const c of ['deviceMemory', 'hardwareConcurrency']) Object.defineProperty(navigator, c, { value: n, configurable: true }); }
const v = nombres('vue'), s = await Scene.ouvrir('carte', PRO, v ? { center: [v[0], v[1]], distance: v[2], bearing: v[3], pitch: v[4], elevation: v[5] } : VIGNEMALE);
const b = s.branche as BranchePro, soleil = nombres('soleil'); if (soleil) s.aspect.soleil = [soleil[0], soleil[1]];
for (const [c, x] of q) b.regler(c, x === 'oui' ? true : x === 'non' ? false : x);
s.moteur.redessiner();
const fini = () => { if (b.planche.fin.part === 1 && b.planche.gros.part === 1 && !s.map.loading) (window as unknown as { pret: boolean }).pret = true; else setTimeout(fini, 100); };
setTimeout(fini, 400);
Object.assign(window, { scene: s, b, planche: b.planche, essais: async () => (await import('./pro.essais')).essais(s, b), mesurer: async (n?: number) => (await import('./pro.essais')).mesurer(s, b, n) });
