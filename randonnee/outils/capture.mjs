// Photographier une page servie par Vite (localhost:5173), sans fenêtre, avec le GPU de la machine.
//   node randonnee/outils/capture.mjs <chemin?params> <sortie.png> [--tel] [--attente=ms] [--js="code"] [--taille=1280x800]
// `--tel` : 390 × 844 tactile. `--js` : évalué dans la page avant la photo (peut être asynchrone), son résultat est écrit.
// Attend `window.pret === true` (20 s au plus), puis `--attente`. Écrit les erreurs de console et le temps d'image.
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../../lidar/package.json', import.meta.url));
const puppeteer = require('puppeteer-core');
const [page, sortie, ...reste] = process.argv.slice(2), opt = (n) => reste.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const tel = reste.includes('--tel'), [w, h] = tel ? [390, 844] : (opt('taille') ?? '1280x800').split('x').map(Number);
const b = await puppeteer.launch({ executablePath: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', headless: true, args: ['--enable-unsafe-webgpu', '--use-angle=metal', '--hide-scrollbars'] });
try {
  const p = await b.newPage(); await p.setViewport({ width: w, height: h, deviceScaleFactor: tel ? 2 : 1, isMobile: tel, hasTouch: tel });
  p.on('console', (m) => { if (['error', 'warn'].includes(m.type())) console.log(`[${m.type()}]`, m.text().slice(0, 600)); });
  p.on('pageerror', (e) => console.log('[page]', String(e).slice(0, 600)));
  await p.goto(`http://localhost:5173/${page.replace(/^\//, '')}`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction('window.pret === true', { timeout: 20_000 }).catch(() => console.log('(pas de window.pret en 20 s)'));
  await new Promise((r) => setTimeout(r, Number(opt('attente') ?? 1500)));
  const js = opt('js'); if (js) { console.log(JSON.stringify(await p.evaluate(`(async () => { ${js.includes('return') ? js : `return (${js})`} })()`))); await new Promise((r) => setTimeout(r, 800)); }
  await p.screenshot({ path: sortie }); console.log('écrit', sortie);
} finally { await b.close(); }
