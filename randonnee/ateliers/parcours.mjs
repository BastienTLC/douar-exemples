// Les essais des parcours, hors navigateur et sans un appel réseau : node randonnee/ateliers/parcours.mjs
// Les tuiles de routes viennent de parcours/essais/gaube.json.gz : la vallée de Gaube, du Pont d'Espagne à Bayssellance
// (IGN BD TOPO, Licence Ouverte), telles que Douar les a rendues. esbuild (déjà là avec Vite) assemble les essais.
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { build } from 'esbuild';

const ici = (f) => fileURLToPath(new URL(f, import.meta.url));
globalThis.document = { baseURI: 'http://localhost/randonnee/', hidden: false, addEventListener() {}, removeEventListener() {} };
globalThis.location = new URL('http://localhost/randonnee/?x=1#autre');
globalThis.fetch = async (u) => { throw new Error('pas de réseau pendant les essais : ' + u); };
const tuiles = new Map(Object.entries(JSON.parse(gunzipSync(await readFile(ici('../parcours/essais/gaube.json.gz'))))).map(([k, v]) => [k, Uint8Array.from(Buffer.from(v, 'base64')).buffer]));

const r = await build({ entryPoints: [ici('parcours.essais.ts')], bundle: true, format: 'esm', platform: 'browser', write: false, target: 'es2022', logLevel: 'error', define: { 'import.meta.env': '{}' } });
const dossier = await mkdtemp(join(tmpdir(), 'rando-'));
try {
  const f = join(dossier, 'essais.mjs'); await writeFile(f, r.outputFiles[0].contents);
  const { essayer } = await import(pathToFileURL(f).href);
  /** Bien formé pour un lecteur XML qui n'est pas le nôtre ; null si xmllint n'est pas installé. */
  const xmllint = async (t) => { const g = join(dossier, 'x.gpx'); await writeFile(g, t); try { execFileSync('xmllint', ['--noout', '--nonet', g], { stdio: 'pipe' }); return true; } catch (e) { return e.code === 'ENOENT' ? null : false; } };
  process.exitCode = (await essayer({ pyrenees: await readFile(ici('../traces/pyrenees.gpx'), 'utf8'), tuiles, xmllint })) ? 0 : 1;
} finally { await rm(dossier, { recursive: true }); }
