// Installer le hors-ligne (sw.js) et dire à la page si elle a du réseau.
//
// À appeler tôt, avant d'ouvrir la carte : les tuiles ne sont gardées qu'une fois sw.js aux commandes. Pendant le
// développement il reste éteint (`?horsligne` l'allume) : une copie de module périmée ferait chercher un bug qui n'existe pas.

let sw: ServiceWorker | null = null;

/** Prêt quand sw.js tient la page ; au plus `patience` ms, et jamais en échec : sans lui, tout marche avec le réseau. */
export async function installer(patience = 1500): Promise<boolean> {
  if (!('serviceWorker' in navigator) || !isSecureContext || (import.meta.env.DEV && !new URLSearchParams(location.search).has('horsligne'))) return false;
  const S = navigator.serviceWorker; S.addEventListener('controllerchange', () => { sw = S.controller; });
  // `./` : le dossier de la page, sous un sous-chemin comme à la racine. Déjà tenue (visites suivantes) : on n'attend rien.
  const inscrit = S.register(new URL('./sw.js', document.baseURI), { updateViaCache: 'none' }); inscrit.catch(() => {}); if ((sw = S.controller)) return true;
  const tenu = new Promise<boolean>((ok) => S.addEventListener('controllerchange', () => ok(true), { once: true })), pret = inscrit.then(() => tenu).catch(() => false);
  const ok = await Promise.race([pret, new Promise<boolean>((r) => setTimeout(r, patience, false))]); sw = S.controller; return ok;
}
/** Garder de quoi rouvrir sans réseau : à appeler quand une station est affichée. */
export function garder() {
  if (!sw) return;
  const ici = new URL(document.baseURI).origin, vus = performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(ici));
  sw.postMessage({ quoi: 'garder', adresses: [{ url: location.href, page: true }, ...[...new Set(vus)].map((url) => ({ url, page: false }))] });
  // Sans cela, un téléphone plein efface les cartes en premier. Firefox, lui, poserait une question : tant pis.
  if (!navigator.userAgent.includes('Firefox')) void navigator.storage?.persist?.().catch(() => false);
}
/** Vrai avec du réseau, tout de suite puis à chaque changement. Rend de quoi arrêter. */
export function surReseau(dire: (enLigne: boolean) => void): () => void {
  const f = () => dire(navigator.onLine); f(); addEventListener('online', f); addEventListener('offline', f);
  return () => { removeEventListener('online', f); removeEventListener('offline', f); };
}
