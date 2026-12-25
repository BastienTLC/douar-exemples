// Les essais de « Sur le terrain », hors navigateur et sans un appel réseau : node randonnee/ateliers/terrain.mjs
// esbuild (déjà là avec Vite) assemble terrain.essais.ts.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const ici = new URL('.', import.meta.url), memoire = new Map();
globalThis.document = { baseURI: new URL('../', ici).href, hidden: false, addEventListener() {}, removeEventListener() {} };
globalThis.createImageBitmap = async () => null;
globalThis.fetch = async (u) => { throw new Error('pas de réseau pendant les essais : ' + u); };
globalThis.localStorage = { getItem: (k) => memoire.get(k) ?? null, setItem: (k, v) => void memoire.set(k, String(v)), removeItem: (k) => void memoire.delete(k) };

const r = await build({ entryPoints: [fileURLToPath(new URL('terrain.essais.ts', ici))], bundle: true, format: 'esm', platform: 'browser', write: false, target: 'es2022', logLevel: 'error', define: { 'import.meta.env': '{}' } });
const dossier = await mkdtemp(join(tmpdir(), 'rando-')), f = join(dossier, 'essais.mjs'); await writeFile(f, r.outputFiles[0].contents);
const { essayer } = await import(pathToFileURL(f).href).finally(() => rm(dossier, { recursive: true }));
const lire = (u) => readFile(new URL(u, ici), 'utf8');
process.exitCode = (await essayer(await lire('../traces/pyrenees.gpx'), await lire('../../node_modules/@parcelx/douar/douar.js'), await lire('../sw.js'))) ? 0 : 1;
