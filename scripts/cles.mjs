// Avant publication : chaque exemple doit avoir sa clé Douar (VITE_DOUAR_KEY_<DOSSIER>), et aucune ne sert deux fois.
import { existsSync, readdirSync } from 'node:fs';

const exemples = readdirSync('.', { withFileTypes: true })
  .filter((d) => d.isDirectory() && !['node_modules', 'dist'].includes(d.name) && existsSync(`${d.name}/index.html`))
  .map((d) => d.name);
const vues = new Map();
let erreurs = 0;
for (const e of exemples) {
  const nom = `VITE_DOUAR_KEY_${e.toUpperCase().replaceAll('-', '_')}`, cle = process.env[nom];
  if (!cle) { console.error(`${e} : pas de clé (${nom}, à déclarer aussi dans .github/workflows/pages.yml)`); erreurs++; }
  else if (vues.has(cle)) { console.error(`${e} : même clé que ${vues.get(cle)}`); erreurs++; }
  else vues.set(cle, e);
}
if (erreurs) process.exit(1);
console.log(`${exemples.length} exemples, une clé chacun`);
