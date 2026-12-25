// Écrire du DOM sans framework : une fabrique, et des écritures qui ne touchent la page que si la valeur change
// (le GPS et la caméra appellent l'interface à chaque image).

type Enfant = Node | string | number | false | null | undefined;
type Attributs = Record<string, unknown>;

/** `h('button.bouton', { onclick }, 'Y aller')` : balise et classes, attributs (ou écouteurs), enfants. */
export function h<K extends keyof HTMLElementTagNameMap>(quoi: K | `${K}.${string}`, a?: Attributs | null, ...enfants: (Enfant | Enfant[])[]): HTMLElementTagNameMap[K] {
  const [balise, ...classes] = quoi.split('.'), e = document.createElement(balise) as HTMLElementTagNameMap[K];
  if (classes.length) e.className = classes.join(' ');
  if (balise === 'button') e.setAttribute('type', 'button');
  for (const k in a) {
    const v = a[k]; if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener); else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of enfants.flat()) if (c !== false && c !== null && c !== undefined) e.append(c instanceof Node ? c : String(c));
  return e;
}
export function texte(n: Node, s: string) { if (n.textContent !== s) n.textContent = s; }
export function attribut(e: Element, nom: string, v: string) { if (e.getAttribute(nom) !== v) e.setAttribute(nom, v); }

/** Un lien sûr : rien d'autre que http(s), toujours dans un nouvel onglet. null si l'adresse n'en est pas une. */
export function lienVers(adresse: string, nom: string, classe = 'lien'): HTMLAnchorElement | null {
  try { const u = new URL(adresse); if (!/^https?:$/.test(u.protocol)) return null; const a = h('a', { href: u.href, target: '_blank', rel: 'noopener noreferrer' }, nom); a.className = classe; return a; } catch { return null; }
}

/** Le stockage peut être interdit (cadre cloisonné, navigation privée) : l'application s'en passe. */
export const memoire = {
  lire<T>(cle: string, defaut: T): T { try { const v = localStorage.getItem('randonnee-' + cle); return v ? (JSON.parse(v) as T) : defaut; } catch { return defaut; } },
  ecrire(cle: string, v: unknown) { try { localStorage.setItem('randonnee-' + cle, JSON.stringify(v)); } catch { /* rien à garder */ } },
};

/** Copier, même là où le presse-papiers moderne est refusé (cadre cloisonné). */
export async function copier(s: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(s); return true; } catch { /* à l'ancienne */ }
  const t = h('textarea', { readonly: true, style: 'position:fixed;opacity:0;top:0' }); t.value = s; document.body.append(t); t.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { /* refusé */ } t.remove(); return ok;
}
