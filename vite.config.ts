import { cpSync, existsSync, readdirSync } from 'node:fs';
import { defineConfig } from 'vite';

// Un exemple = un dossier à la racine avec son index.html. Ils sont trouvés tout seuls : pour en
// ajouter un, créer le dossier, rien à déclarer ici.
const exemples = readdirSync('.', { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !['node_modules', 'dist', 'scripts', 'public'].includes(d.name))
  .filter((d) => existsSync(`${d.name}/index.html`))
  .map((d) => d.name);

const COPIES = {
  ski: ['stations', 'icones', 'sw.js', 'manifest.webmanifest'],
  randonnee: ['donnees/fichiers', 'donnees/LICENCES.md', 'traces', 'icones', 'sw.js', 'manifest.webmanifest'],
};

export default defineConfig({
  // Adresses relatives : le site marche à la racine d'un domaine comme sous /douar-exemples/ (GitHub Pages).
  base: './',
  server: {
    port: 5173,
    // Pour développer contre une API Douar locale : DOUAR_BACKEND=http://localhost:8790 et VITE_DOUAR_API vide.
    proxy: process.env.DOUAR_BACKEND ? { '/api': process.env.DOUAR_BACKEND } : undefined,
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: { index: 'index.html', ...Object.fromEntries(exemples.map((e) => [e, `${e}/index.html`])) },
    },
  },
  worker: { format: 'es' },
  // Les données se lisent à la demande ; sw.js, le manifeste et ses icônes doivent garder leur nom et leur place. Des
  // fichiers copiés tels quels, pas du code.
  plugins: [{
    name: 'copies', apply: 'build',
    closeBundle() { for (const [e, liste] of Object.entries(COPIES)) for (const f of liste) if (existsSync(`${e}/${f}`)) cpSync(`${e}/${f}`, `dist/${e}/${f}`, { recursive: true }); },
  }],
});
