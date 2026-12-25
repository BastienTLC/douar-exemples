// Lire un module de la page depuis Node, pour que la fabrication et les essais suivent les mêmes règles qu'elle.
import { build } from 'esbuild';
export async function charger(chemin) {
  const r = await build({ entryPoints: [new URL(chemin, import.meta.url).pathname], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error' });
  return import('data:text/javascript;base64,' + Buffer.from(r.outputFiles[0].contents).toString('base64'));
}
