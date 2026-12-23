// Le hors-ligne de « Ski » : au sommet, le réseau manque au moment où l'on en a besoin. Portée : ce dossier seulement.
//   - la page et son code : réseau d'abord, la copie si rien n'arrive en 2,5 s. Jamais bloqué sur une vieille version.
//     Les fichiers dont le nom porte leur empreinte (Vite, `assets/`) ne changent pas : la copie suffit ;
//   - les stations déjà ouvertes : la copie tout de suite, rafraîchie derrière ;
//   - les tuiles Douar DÉJÀ VUES : la copie d'abord, rangée sans la clé d'accès, au plus TUILES d'entre elles, les plus
//     anciennement vues parties les premières. Rien n'est jamais téléchargé d'avance : chaque tuile neuve coûte à l'IGN.
// Tout le reste (compteur de chargements, écritures) passe sans être touché.

const CODE = 'ski-code-1', STATIONS = 'ski-stations-1', TUILES_VUES = 'ski-tuiles-1';
const MAX = { [CODE]: 120, [STATIONS]: 60, [TUILES_VUES]: 3000 };
const ATTENTE = 2500, JOUR = 864e5, AGE = 30 * JOUR;
const TUILE = /\/api\/v1\/(terrain|buildings|vegetation|roads|names)\//;
const racine = new URL(self.registration.scope);

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const n of await caches.keys()) if (n.startsWith('ski-') && !(n in MAX)) await caches.delete(n);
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
  const vieux = await trouver(nom, cle);
  const charger = () => fetch(e.request).then((r) => { if (r.ok) e.waitUntil(copier(nom, cle, r)); return r; });
  if (!vieux) return charger();
  const lu = +vieux.headers.get('x-lu'), vu = +vieux.headers.get('x-vu');
  if (Date.now() - lu > frais) e.waitUntil(charger().then(() => {}, () => {}));
  else if (Date.now() - vu > JOUR) { const k = vieux.clone(); e.waitUntil(k.arrayBuffer().then((b) => ranger(nom, cle, b, k.headers.get('content-type'), lu)).catch(() => {})); }
  return vieux;
}

/** Où va cette adresse : [stratégie, cache, clé], ou null si ce n'est pas notre affaire. */
function trier(url, page) {
  const u = new URL(url);
  if (TUILE.test(u.pathname)) return ['copie', TUILES_VUES, adresse(url), AGE];
  if (u.origin !== racine.origin) return null;
  if (page) return ['reseau', CODE, adresse(url, true)];
  if (u.pathname.startsWith(racine.pathname + 'stations/')) return ['copie', STATIONS, adresse(url), JOUR];
  return /\/assets\/.+-[\w-]{8}\.\w+$/.test(u.pathname) ? ['copie', CODE, adresse(url), Infinity] : ['reseau', CODE, adresse(url)];
}
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || e.request.headers.has('range')) return;
  const t = trier(e.request.url, e.request.mode === 'navigate'); if (!t) return;
  e.respondWith(t[0] === 'reseau' ? reseauDabord(e, t[2]) : copieDabord(e, t[1], t[2], t[3]));
});

// La première visite se fait sans nous : la page dit ce qu'elle a chargé (son code, sa station), on le range.
self.addEventListener('message', (e) => {
  if (e.data?.quoi !== 'garder') return;
  e.waitUntil(Promise.all(e.data.adresses.map(async ({ url, page }) => {
    const t = trier(url, page); if (!t || t[1] === TUILES_VUES || (await trouver(t[1], t[2]))) return;
    const r = await fetch(url).catch(() => null); if (r?.ok) await copier(t[1], t[2], r);
  })).then(() => e.source?.postMessage({ quoi: 'garde' })));
});
