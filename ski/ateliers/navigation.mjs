// Les essais de la navigation, hors navigateur et sans un appel réseau : node ski/ateliers/navigation.mjs [stations…] [--gpx=fichier]
// esbuild (déjà là avec Vite) assemble navigation.essais.ts ; les fichiers de station sont lus sur le disque.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const ici = new URL('.', import.meta.url);
globalThis.document = { baseURI: new URL('../', ici).href, hidden: false, addEventListener() {}, removeEventListener() {} };
globalThis.createImageBitmap = async () => null;
globalThis.fetch = async (u) => { if (!String(u).startsWith('file:')) throw new Error('pas de réseau pendant les essais : ' + u); return new Response(await readFile(fileURLToPath(u))); };
const memoire = new Map();
globalThis.localStorage = { getItem: (k) => memoire.get(k) ?? null, setItem: (k, v) => void memoire.set(k, String(v)), removeItem: (k) => void memoire.delete(k) };

const r = await build({ entryPoints: [fileURLToPath(new URL('navigation.essais.ts', ici))], bundle: true, format: 'esm', platform: 'browser', write: false, target: 'es2022', logLevel: 'error', define: { 'import.meta.env': '{}' } });
const dossier = await mkdtemp(join(tmpdir(), 'ski-')), f = join(dossier, 'essais.mjs'); await writeFile(f, r.outputFiles[0].contents);
const { essayer } = await import(pathToFileURL(f).href).finally(() => rm(dossier, { recursive: true }));
const { bon, gpx } = await essayer(process.argv.slice(2).filter((a) => !a.startsWith('--')));
const sortie = process.argv.find((a) => a.startsWith('--gpx='))?.slice(6); if (sortie) await writeFile(sortie, gpx);
process.exitCode = bon ? 0 : 1;
