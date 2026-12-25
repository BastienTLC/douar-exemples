// Le hors-ligne de « Randonnée » : en montagne, le réseau manque au moment où l'on en a besoin. Portée : ce dossier.
//   - la page et son code : réseau d'abord, la copie si rien n'arrive en 2,5 s. Les fichiers dont le nom porte leur
//     empreinte (Vite, `assets/`) ne changent pas : la copie suffit ;
//   - les données (refuges, sources, GR…) déjà lues : la copie tout de suite, rafraîchie derrière une fois par jour ;
//   - les tuiles Douar : la copie d'abord, rangée sans la clé d'accès. Deux armoires : VUES (les plus anciennes partent)
//     et GARDEES (les parcours préparés, écrites par terrain/horsligne.ts, jamais vidées d'ici).
// Le relief se demande seul, par 4 ou par 16, selon ce que la carte tient déjà : un même terrain a trois adresses. On
// recoud donc la réponse avec ce qu'on a. Rien n'est jamais téléchargé d'avance ici.
// Tout le reste (compteur de chargements, itinéraires, météo) passe sans être touché.

const CODE = 'randonnee-code-1', DONNEES = 'randonnee-donnees-1', VUES = 'randonnee-vues-1', GARDEES = 'randonnee-gardees-1', PREPARES = 'randonnee-prepares-1';
const MAX = { [CODE]: 160, [DONNEES]: 800, [VUES]: 900, [GARDEES]: Infinity, [PREPARES]: Infinity };
const ATTENTE = 2500, JOUR = 864e5, AGE = 30 * JOUR;
const TUILE = /\/api\/v1\/(terrain|buildings|vegetation|roads|water|names)\//;
/** Les révisions du SDK 0.9.4 : une autre, et l'on ne recoud plus rien (chaque adresse reste gardée telle quelle). */
const RELIEF = /^(.*\/api\/v1\/terrain\/)(\d+)\/(\d+)\/(\d+)(?:\?r=2|\/children\?depth=([12])&r=1)$/;
const racine = new URL(self.registration.scope);

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const n of await caches.keys()) if (n.startsWith('randonnee-') && !(n in MAX)) await caches.delete(n);
  await self.clients.claim();
})()));

/** L'adresse de rangement : sans clé ni ancre ; une page, sans ses paramètres. */
function adresse(url, page = false) {
  const u = new URL(url); u.hash = ''; u.searchParams.delete('key');
  if (page) { u.search = ''; u.pathname = u.pathname.replace(/index\.html$/, ''); }
  return u.href;
}
/** Range une copie datée, puis fait de la place de temps en temps (une fois sur trente : lister coûte). */
async function ranger(nom, cle, corps, type, lu = Date.now()) {
  const c = await caches.open(nom), h = { 'x-lu': String(lu), 'x-vu': String(Date.now()) }; if (type) h['content-type'] = type;
  await c.put(cle, new Response(corps, { headers: h }));
  if (Math.random() < 1 / 30) { const k = await c.keys(); for (let i = 0; i < k.length - MAX[nom]; i++) await c.delete(k[i]); }
}
const copier = (nom, cle, r) => { const k = r.clone(); return k.arrayBuffer().then((b) => ranger(nom, cle, b, k.headers.get('content-type'))).catch(() => {}); };
const trouver = async (nom, cle) => (await caches.open(nom)).match(cle);

/** Réseau d'abord ; la copie s'il tarde ou manque. */
async function reseauDabord(e, cle) {
  // `no-cache` : redemander au serveur s'il a mieux ; GitHub Pages laisse sinon dix minutes à la vieille page.
  const net = fetch(e.request, { cache: 'no-cache' }).then((r) => { if (r.ok && r.type !== 'opaque') e.waitUntil(copier(CODE, cle, r)); return r; });
  e.waitUntil(net.then(() => {}, () => {}));
  const vite = await Promise.race([net.catch(() => null), new Promise((ok) => setTimeout(ok, ATTENTE, null))]);
  return vite ?? (await trouver(CODE, cle)) ?? net;
}
/** La copie d'abord. `frais` : ms au-delà desquelles on la rafraîchit derrière. */
async function copieDabord(e, nom, cle, frais) {
  const sure = nom === CODE ? null : await trouver(GARDEES, cle); if (sure && nom === VUES) return sure;
  const vieux = (await trouver(nom, cle)) ?? sure;
  const charger = () => fetch(e.request).then((r) => { if (r.ok) e.waitUntil(copier(nom, cle, r)); return r; });
  if (!vieux) {
    const m = nom === VUES && RELIEF.exec(cle); if (!m) return charger();
    const r = await recoudre(m, !navigator.onLine); if (r) return r;
    // Sans antenne, répondre tout de suite : la carte redemande toutes les cinq secondes ce qui lui manque.
    if (!navigator.onLine) return new Response(null, { status: 504 });
    return charger().catch(async (x) => { const r = await recoudre(m, true); if (r) return r; throw x; });
  }
  const lu = +vieux.headers.get('x-lu'), vu = +vieux.headers.get('x-vu');
  if (Date.now() - lu > frais) e.waitUntil(charger().then(() => {}, () => {}));
  else if (vieux !== sure && Date.now() - vu > JOUR) { const k = vieux.clone(); e.waitUntil(k.arrayBuffer().then((b) => ranger(nom, cle, b, k.headers.get('content-type'), lu)).catch(() => {})); }
  return vieux;
}

/** Refaire une réponse de relief avec des morceaux gardés sous d'autres adresses. `partiel` : sans réseau, un groupe
 *  incomplet vaut mieux que rien (longueur 0 : la carte garde la tuile du dessus). */
async function recoudre([, base, L, X, Y, D], partiel) {
  const l = +L, x = +X, y = +Y, p = D ? +D : 0, m = 1 << p, lus = new Map();
  const lire = async (suffixe) => {
    if (!lus.has(suffixe)) lus.set(suffixe, (async () => { const r = (await trouver(GARDEES, base + suffixe)) ?? (await trouver(VUES, base + suffixe)); return r ? r.arrayBuffer() : null; })());
    return lus.get(suffixe);
  };
  const tuile = async (tl, tx, ty) => {
    for (const d of [1, 2]) {
      const b = tl - d < 4 ? null : await lire(`${tl - d}/${tx >> d}/${ty >> d}/children?depth=${d}&r=1`); if (!b) continue;
      const v = new DataView(b), n = v.getUint32(4, true); let at = 8 + 16 * n;
      for (let i = 0; i < n; i++) { const o = 8 + 16 * i, long = v.getUint32(o + 12, true); if (v.getUint32(o, true) === tl && v.getUint32(o + 4, true) === tx && v.getUint32(o + 8, true) === ty) return { long, octets: new Uint8Array(b, at, long) }; at += long; }
    }
    // Une par une : seulement sans réseau, pour ne pas retarder la carte.
    const b = partiel ? await lire(`${tl}/${tx}/${ty}?r=2`) : null; return b && { long: b.byteLength, octets: new Uint8Array(b) };
  };
  const T = []; for (let i = 0; i < m * m; i++) { const t = await tuile(l + p, x * m + (i % m), y * m + Math.floor(i / m)); if (!t && !partiel) return null; T.push(t); }
  if (!T.some((t) => t?.long)) return null;
  if (!p) return new Response(T[0].octets, { headers: { 'content-type': 'application/vnd.douar.dtm1' } });
  const n = m * m, o = new Uint8Array(8 + 16 * n + T.reduce((s, t) => s + (t?.long ?? 0), 0)), v = new DataView(o.buffer); let at = 8 + 16 * n;
  v.setUint32(0, 0x31475444, true); v.setUint32(4, n, true);
  T.forEach((t, i) => { [l + p, x * m + (i % m), y * m + Math.floor(i / m), t?.long ?? 0].forEach((c, k) => v.setUint32(8 + 16 * i + 4 * k, c, true)); if (t?.long) { o.set(t.octets, at); at += t.long; } });
  return new Response(o, { headers: { 'content-type': 'application/vnd.douar.dtg1' } });
}

/** Où va cette adresse : [stratégie, cache, clé, fraîcheur], ou null si ce n'est pas notre affaire. */
function trier(url, page) {
  const u = new URL(url);
  // Un téléchargement de fond est un parcours qu'on prépare : la page le range elle-même.
  if (TUILE.test(u.pathname)) return u.searchParams.has('priority') ? null : ['copie', VUES, adresse(url), AGE];
  if (u.origin !== racine.origin) return null;
  if (page) return ['reseau', CODE, adresse(url, true)];
  if (u.pathname.startsWith(racine.pathname + 'donnees/') && !/\.(ts|js|mjs)$/.test(u.pathname)) return ['copie', DONNEES, adresse(url), JOUR];
  return /\/assets\/.+-[\w-]{8}\.\w+$/.test(u.pathname) ? ['copie', CODE, adresse(url), Infinity] : ['reseau', CODE, adresse(url)];
}
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || e.request.headers.has('range')) return;
  const t = trier(e.request.url, e.request.mode === 'navigate'); if (!t) return;
  e.respondWith(t[0] === 'reseau' ? reseauDabord(e, t[2]) : copieDabord(e, t[1], t[2], t[3]));
});

// La première visite se fait sans nous : la page dit ce qu'elle a chargé (son code, ses données), on le range.
self.addEventListener('message', (e) => {
  if (e.data?.quoi !== 'garder') return;
  e.waitUntil(Promise.all(e.data.adresses.map(async ({ url, page }) => {
    const t = trier(url, page); if (!t || t[1] === VUES || (await trouver(t[1], t[2]))) return;
    const r = await fetch(url).catch(() => null); if (r?.ok) await copier(t[1], t[2], r);
  })).then(() => (e.ports[0] ?? e.source)?.postMessage({ quoi: 'garde' })));
});
