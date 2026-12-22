// XML sans DOM : un découpeur d'événements tolérant (espaces de noms, CDATA, entités, fichier tronqué), qui
// marche aussi dans Node et dans un Worker, et de quoi écrire du XML bien échappé.

import { souffler } from './texte';

/** Texte sûr dans un élément ou un attribut ; les caractères de contrôle interdits en XML 1.0 disparaissent. */
export const echapper = (s: string | number) => String(s)
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const ENTITES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const decoder = (s: string) => (s.includes('&') ? s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (tout, e: string) => {
  if (e[0] !== '#') return ENTITES[e] ?? tout;
  const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
}) : s);

const sansPrefixe = (n: string) => n.slice(n.indexOf(':') + 1);

export interface Noeud { nom: string; attrs: Record<string, string>; enfants: Noeud[]; texte: string }

export interface Ecoute {
  ouvrir?(nom: string, attrs: Record<string, string>): void;
  texte?(t: string): void;
  fermer?(nom: string): void;
}

/** Parcourt le texte. Les noms arrivent sans préfixe. Rend faux si le document s'arrête en plein milieu. */
export async function parcourir(x: string, e: Ecoute): Promise<boolean> {
  const pile: string[] = [];
  let i = 0, n = 0;
  const attributs = /([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (;;) {
    if ((++n & 255) === 0) await souffler();
    const o = x.indexOf('<', i);
    if (o < 0) break;
    if (o > i && pile.length && e.texte) { const t = x.slice(i, o); if (t.trim()) e.texte(decoder(t)); }
    if (x.startsWith('<!--', o)) { const f = x.indexOf('-->', o + 4); if (f < 0) return false; i = f + 3; continue; }
    if (x.startsWith('<![CDATA[', o)) { const f = x.indexOf(']]>', o + 9); if (f < 0) return false; e.texte?.(x.slice(o + 9, f)); i = f + 3; continue; }
    if (x[o + 1] === '?') { const f = x.indexOf('?>', o + 2); if (f < 0) return false; i = f + 2; continue; }
    if (x[o + 1] === '!') { // DOCTYPE, avec un sous-ensemble interne éventuel ; ses entités sont ignorées exprès
      let f = o + 2, crochets = 0;
      for (; f < x.length && (x[f] !== '>' || crochets > 0); f++) { if (x[f] === '[') crochets++; else if (x[f] === ']') crochets--; }
      i = f + 1; continue;
    }
    // Un « > » est permis dans une valeur d'attribut : on ne s'arrête que hors guillemets.
    let f = o + 1, guillemet = '';
    for (; f < x.length; f++) { const c = x[f]; if (guillemet) { if (c === guillemet) guillemet = ''; } else if (c === '"' || c === "'") guillemet = c; else if (c === '>') break; }
    if (f >= x.length) return false;
    i = f + 1;
    if (x[o + 1] === '/') {
      const nom = sansPrefixe(x.slice(o + 2, f).trim()), p = pile.lastIndexOf(nom);
      // Une balise mal fermée ne perd pas la suite : on remonte jusqu'à celle qui correspond.
      if (p >= 0) while (pile.length > p) e.fermer?.(pile.pop()!);
      continue;
    }
    const seule = x[f - 1] === '/', dedans = x.slice(o + 1, seule ? f - 1 : f), esp = dedans.search(/\s/);
    const nom = sansPrefixe(esp < 0 ? dedans : dedans.slice(0, esp)), attrs: Record<string, string> = {};
    if (esp >= 0) for (const m of dedans.slice(esp).matchAll(attributs)) attrs[sansPrefixe(m[1])] = decoder(m[2] ?? m[3]);
    e.ouvrir?.(nom, attrs);
    if (seule) e.fermer?.(nom); else pile.push(nom);
  }
  return pile.length === 0;
}

/** Le document en arbre, pour les formats à structure (KML, WPML). `complet` est faux s'il était tronqué. */
export async function arbre(x: string): Promise<{ racine: Noeud; complet: boolean }> {
  const tete: Noeud = { nom: '', attrs: {}, enfants: [], texte: '' }, pile = [tete];
  const complet = await parcourir(x, {
    ouvrir(nom, attrs) { const n: Noeud = { nom, attrs, enfants: [], texte: '' }; pile[pile.length - 1].enfants.push(n); pile.push(n); },
    texte(t) { pile[pile.length - 1].texte += t; },
    fermer() { pile.pop(); },
  });
  return { racine: tete.enfants[0] ?? tete, complet };
}

export const enfant = (n: Noeud | undefined, nom: string) => n?.enfants.find((e) => e.nom === nom);
export const valeur = (n: Noeud | undefined, nom: string) => enfant(n, nom)?.texte.trim() ?? '';

/** Tous les descendants de ces noms, dans l'ordre du document, sans récursion (documents très profonds). */
export function tous(n: Noeud, ...noms: string[]): Noeud[] {
  const r: Noeud[] = [], pile = [n];
  while (pile.length) {
    const c = pile.pop()!;
    if (noms.includes(c.nom)) r.push(c);
    for (let i = c.enfants.length - 1; i >= 0; i--) pile.push(c.enfants[i]);
  }
  return r;
}
