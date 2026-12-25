// Un lecteur XML minuscule, en flux : assez pour GPX et KML, trop simple pour être piégé. Aucune entité n'est définie ni
// développée (les « milliards de rires » restent du texte), aucun fichier extérieur n'est ouvert, tout est linéaire.

export interface Lecteur {
  /** Nom sans préfixe, en minuscules. `attribut` lit une valeur à la demande. */
  ouvre(nom: string, attribut: (n: string) => string | null): void;
  /** Texte accumulé depuis l'ouverture (celui des enfants compris n'y est pas). */
  ferme(nom: string, texte: string): void;
}
const ENTITES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function decoder(t: string): string {
  return !t.includes('&') ? t : t.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,6}));/gi, (tout, h, d, n) => { if (n) return ENTITES[n] ?? tout; const c = h ? parseInt(h, 16) : +d; return c > 0 && c <= 0x10ffff && !(c >= 0xd800 && c < 0xe000) ? String.fromCodePoint(c) : ''; });
}

/** Parcourt le document ; tolère les balises mal fermées et s'arrête sans bruit sur un fichier coupé. */
export function parcourir(t: string, l: Lecteur): void {
  const pile: { nom: string; texte: string }[] = []; let i = 0, g = -1, a = -1;
  // Le prochain guillemet est retenu : le rechercher à chaque balise relirait tout le fichier à chaque fois.
  const suivant = (q: string, d: number) => { const k = t.indexOf(q, d + 1); return k < 0 ? Infinity : k; };
  while (i < t.length) {
    const d = t.indexOf('<', i), haut = pile[pile.length - 1];
    if (haut && d !== i) haut.texte += decoder(d < 0 ? t.slice(i) : t.slice(i, d));
    if (d < 0) break;
    const c = t.charCodeAt(d + 1);
    if (c === 33) { // <!
      if (t.startsWith('<!--', d)) { const f = t.indexOf('-->', d + 4); if (f < 0) break; i = f + 3; }
      else if (t.startsWith('<![CDATA[', d)) { const f = t.indexOf(']]>', d + 9); if (haut) haut.texte += f < 0 ? t.slice(d + 9) : t.slice(d + 9, f); if (f < 0) break; i = f + 3; }
      else { // DOCTYPE, avec son sous-ensemble interne : sauté
        let p = 0, k = d + 2; for (; k < t.length; k++) { const q = t.charCodeAt(k); if (q === 91) p++; else if (q === 93) p--; else if (q === 62 && p <= 0) break; } i = k + 1;
      }
      continue;
    }
    if (c === 63) { const f = t.indexOf('?>', d + 2); if (f < 0) break; i = f + 2; continue; }
    // Fin de balise : un « > » entre guillemets n'en est pas une.
    let f = t.indexOf('>', d + 1); if (f < 0) break;
    if (g <= d) g = suivant('"', d); if (a <= d) a = suivant("'", d);
    if (g < f || a < f) { let q = 0; for (f = d + 1; f < t.length; f++) { const x = t.charCodeAt(f); if (q) { if (x === q) q = 0; } else if (x === 34 || x === 39) q = x; else if (x === 62) break; } if (f >= t.length) break; }
    i = f + 1;
    if (c === 47) { // </
      const nom = local(t.slice(d + 2, f)); let k = pile.length - 1; while (k >= 0 && pile[k].nom !== nom) k--;
      if (k >= 0) while (pile.length > k) { const e = pile.pop()!; l.ferme(e.nom, e.texte); }
      continue;
    }
    const seule = t.charCodeAt(f - 1) === 47, corps = t.slice(d + 1, seule ? f - 1 : f); let e = 0; while (e < corps.length && corps.charCodeAt(e) > 32) e++;
    const nom = local(corps.slice(0, e)); l.ouvre(nom, (n) => attribut(corps, e, n));
    if (seule) l.ferme(nom, ''); else { if (pile.length > 500) throw new Error('Ce fichier est mal formé : ses balises s’emboîtent sans fin.'); pile.push({ nom, texte: '' }); }
  }
  while (pile.length) { const e = pile.pop()!; l.ferme(e.nom, e.texte); }
}
function local(n: string): string { const k = n.indexOf(':'); return (k < 0 ? n : n.slice(k + 1)).trim().toLowerCase(); }
function attribut(c: string, i: number, nom: string): string | null {
  for (let k = i; k < c.length;) {
    const e = c.indexOf('=', k); if (e < 0) return null;
    let q = e + 1; while (q < c.length && c.charCodeAt(q) <= 32) q++;
    const g = c[q]; if (g !== '"' && g !== "'") { k = q; continue; }
    const f = c.indexOf(g, q + 1); if (f < 0) return null;
    if (local(c.slice(k, e)) === nom) return decoder(c.slice(q + 1, f)); k = f + 1;
  }
  return null;
}
