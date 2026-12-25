// Dessine les icônes de l'application : node randonnee/ateliers/terrain-icones.mjs
// Une crête, son ombre, et la trace qui monte au col. Pas de barres superposées : elles ressembleraient à un balisage.
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
const puppeteer = createRequire(new URL('../../../lidar/package.json', import.meta.url))('puppeteer-core'), ou = new URL('../icones/', import.meta.url);

/** `r` : arrondi du fond ; `k` : taille du dessin (l'icône « maskable » tient dans le rond des 80 %). */
const dessin = (r, k) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><clipPath id="c${r}"><rect width="512" height="512" rx="${r}"/></clipPath></defs><g clip-path="url(#c${r})"><rect width="512" height="512" fill="#123a30"/><g transform="translate(256 256) scale(${k}) translate(-256 -256)">
<path d="M-200 520L-40 372L78 300L150 214L196 246L306 92L352 160L388 142L470 262L560 330L712 520V900H-200z" fill="#f4f0e4"/>
<path d="M306 92L352 160L388 142L470 262L560 330L712 520V900H330L372 470L318 392L352 318L300 250L322 176z" fill="#9db5a3"/>
<path d="M150 214L196 246L172 300L204 352L150 420L176 520V900H60V520L104 404L92 340L138 280z" fill="#c9d5c6"/>
<path d="M176 700V560C160 500 316 484 306 432C296 386 178 400 184 346C190 298 276 312 262 262C256 240 236 236 230 214" fill="none" stroke="#123a30" stroke-width="50" stroke-linecap="round"/>
<path d="M176 700V560C160 500 316 484 306 432C296 386 178 400 184 346C190 298 276 312 262 262C256 240 236 236 230 214" fill="none" stroke="#ff7a2f" stroke-width="28" stroke-linecap="round"/>
</g></g></svg>`;
const b = await puppeteer.launch({ executablePath: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', headless: true });
try {
  const p = await b.newPage(); await writeFile(new URL('icone.svg', ou), dessin(112, 1));
  for (const [nom, taille, r, k] of [['icone-192', 192, 112, 1], ['icone-512', 512, 112, 1], ['icone-pleine-512', 512, 0, 0.8], ['icone-apple-180', 180, 0, 0.94]]) {
    await p.setViewport({ width: taille, height: taille }); await p.setContent(`<style>body{margin:0}svg{display:block;width:${taille}px;height:${taille}px}</style>${dessin(r, k)}`);
    await p.screenshot({ path: new URL(`${nom}.png`, ou).pathname, omitBackground: true });
  }
  await p.setViewport({ width: 900, height: 330 }); await p.setContent(`<body style="margin:20px;background:#ddd;display:flex;gap:24px;align-items:end">${[[256, 112, 1], [180, 0, 0.94], [96, 112, 1], [48, 112, 1], [32, 112, 1]].map(([t, r, k]) => `<div style="width:${t}px">${dessin(r, k)}</div>`).join('')}<div style="width:160px;height:160px;border-radius:50%;overflow:hidden">${dessin(0, 0.8)}</div>`);
  if (process.argv[2]) await p.screenshot({ path: process.argv[2] });
} finally { await b.close(); }
