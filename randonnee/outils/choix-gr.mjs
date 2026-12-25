// Quelles relations OpenStreetMap font un itinéraire à montrer, lesquelles n'en sont que des étapes, des variantes ou des recueils.
const RECUEIL = new Set(['network', 'site', 'collection', 'guidepost', 'guidepost_sign', 'guidepost_direction', 'route_master']);
const COTE = new Set(['alternative', 'alternate', 'excursion', 'approach', 'connection', 'variant', 'alternativ', 'detour', 'link', 'access']);
export const aCote = (role) => COTE.has((role ?? '').trim().toLowerCase());

/** « GR10 », « gr 10 » → « GR 10 » ; le balisage porte souvent le numéro quand `ref` manque. */
export function reference(t) {
  const brut = (t.ref ?? '').split(';')[0].trim(), m = /^(GR\s?T|GR\s?P|GR)[\s®]*(.*)$/i.exec(brut);
  if (m) { const reste = m[2].replace(/^[-\s]+/, '').trim(); return `${m[1].toUpperCase().replace(/\s/g, '')}${reste ? ' ' + reste : ''}`; }
  if (brut && !/^\d+$/.test(brut) && brut.length < 12) return brut;
  const s = (t['osmc:symbol'] ?? '').split(':'), n = /^\s*(\d{1,3}\s?[A-Z]?)\s*$/.exec(s[4] ?? s[3] ?? '');
  if (n && rougeBlanc(t)) return `GR ${n[1]}`;
  const p = /\b(GR|GRP)[\s®]+(\d{1,3}[A-Z]?)\b/.exec(t.name ?? ''); return p ? `${p[1]} ${p[2]}` : '';
}
const rougeBlanc = (t) => /^red:(white)?:(white_upper:)?red_lower/.test(t['osmc:symbol'] ?? '') || /^(red::white_upper|white::white_upper:red_lower)/.test(t['osmc:symbol'] ?? '');
const jauneRouge = (t) => /^(orange|yellow|red):(yellow)?:(yellow_upper:red_lower|red_lower)/.test(t['osmc:symbol'] ?? '');
const COULEURS = { red: 'rouge', white: 'blanc', yellow: 'jaune', blue: 'bleu', green: 'vert', orange: 'orange', black: 'noir', brown: 'marron', purple: 'violet' };
/** Le balisage en mots, seulement quand il se lit sans interpréter : bandes, barre, coquille. */
export function balisage(t) {
  if (rougeBlanc(t)) return 'blanc et rouge'; if (jauneRouge(t)) return 'jaune et rouge';
  const s = (t['osmc:symbol'] ?? '').split(':'), d = s[2] ?? '';
  if (/^shell/.test(d)) return 'coquille Saint-Jacques';
  const m = /^(red|white|yellow|blue|green|orange|black|brown|purple)_(bar|stripe|diamond|circle|rectangle|triangle|cross|dot)$/.exec(d); if (!m) return '';
  const forme = { bar: 'trait', stripe: 'trait', diamond: 'losange', circle: 'cercle', rectangle: 'rectangle', triangle: 'triangle', cross: 'croix', dot: 'point' }[m[2]];
  return `${forme} ${COULEURS[m[1]]}`;
}
const pied = (t) => !t.route || /hiking|foot|walking/.test(t.route);
const transparent = (x) => RECUEIL.has(x.tags.type) || !pied(x.tags) || /^E\d+$/.test(x.tags.ref ?? '') || /^(proposed|disused|abandoned)/.test(x.tags.state ?? '') || /^\d+-\d+$/.test(x.tags.ref ?? '');
const RESEAU = { iwn: 'international', nwn: 'national', rwn: 'regional', lwn: 'local' };

/** R : Map id → relation ; `ici` : celles qui passent en France. Rend les itinéraires, avec la suite ordonnée de leurs chemins ({ id, sens }). */
export function choisir(R, ici) {
  const parents = new Map();
  for (const x of R.values()) { x.tags ??= {}; x.members ??= []; for (const m of x.members) if (m.type === 'relation') { const p = parents.get(m.ref); if (p) p.push([x.id, m.role]); else parents.set(m.ref, [[x.id, m.role]]); } }
  const bon = (x) => { const t = x.tags; if (transparent(x)) return false; const r = reference(t); return /^GR/.test(r) || rougeBlanc(t) || jauneRouge(t) || (!!t.name && ['iwn', 'nwn', 'rwn'].includes(t.network)); };
  // L'ancêtre qui porte déjà ce morceau, s'il y en a un ; les recueils ne comptent pas.
  const porteur = (id, vus = new Set()) => {
    for (const [p] of parents.get(id) ?? []) { if (vus.has(p)) continue; vus.add(p); const x = R.get(p); if (transparent(x)) { const h = porteur(p, vus); if (h) return h; continue; } if (bon(x)) return x; const h = porteur(p, vus); if (h) return h; }
    return null;
  };
  // Un itinéraire surtout étranger (Sentiero Italia, GR 11) ne garde que ses étapes qui passent en France.
  const feuilles = (x, vus = new Set()) => { if (vus.has(x.id)) return []; vus.add(x.id); const e = x.members.filter((m) => m.type === 'relation' && R.has(m.ref)); return [...(x.members.some((m) => m.type === 'way') ? [x.id] : []), ...e.flatMap((m) => feuilles(R.get(m.ref), vus))]; };
  let partiel = false;
  const suite = (x, vus = new Set()) => {
    if (vus.has(x.id)) return []; vus.add(x.id); const o = [];
    if (partiel && x.members.some((m) => m.type === 'way') && !ici.has(x.id)) return o;
    for (const m of x.members) { if (aCote(m.role)) continue; if (m.type === 'way') o.push({ id: m.ref, sens: m.role === 'forward' ? 1 : m.role === 'backward' ? -1 : 0 }); else if (m.type === 'relation' && R.has(m.ref) && !transparent(R.get(m.ref))) o.push(...suite(R.get(m.ref), vus)); }
    return o;
  };
  const cotes = (x) => x.members.filter((m) => m.type === 'way' && aCote(m.role)).map((m) => ({ id: m.ref, sens: 0 }));
  const enFrance = (id, vus = new Set()) => ici.has(id) || (!vus.has(id) && (vus.add(id), (R.get(id)?.members ?? []).some((m) => m.type === 'relation' && enFrance(m.ref, vus))));
  const sortie = [], orphelins = new Map();
  for (const x of R.values()) {
    if (!pied(x.tags) || transparent(x) || !enFrance(x.id)) continue;
    const t = x.tags, ref = reference(t), p = porteur(x.id), refP = p ? reference(p.tags) : '';
    // Une variante n'est variante que d'un porteur : `alternative` dans un recueil ne dit rien.
    const variante = !!p && (parents.get(x.id) ?? []).some(([q, role]) => aCote(role) && !transparent(R.get(q)));
    const propre = /^GR/.test(ref) && ref !== refP;
    if (p && !variante && !propre) continue;
    if (!p && !bon(x)) continue;
    const f = feuilles(x); partiel = f.filter((i) => ici.has(i)).length < 0.4 * f.length;
    const chemins = suite(x); if (!chemins.length) continue;
    const nomme = !!t.name, nom = t.name ?? (variante && p ? `${p.tags.name ?? refP}, variante` : '');
    if (!nom && !ref) continue;
    const it = { ids: [x.id], ref: ref || (variante ? refP : ''), nom, nomme, variante: variante && !propre, reseau: RESEAU[t.network] ?? (/^GR \d/.test(ref) ? 'national' : 'regional'), balisage: balisage(t) || (p ? balisage(p.tags) : ''), chemins, aCote: cotes(x), partiel, distance: parseFloat((t.distance ?? '').replace(',', '.')) || 0 };
    // Des morceaux du même GR que personne n'a réunis : on les réunit sous leur numéro.
    if (!p && /^GRP? \d/.test(ref) && t.type !== 'superroute') { const l = orphelins.get(ref); if (l) l.push(it); else orphelins.set(ref, [it]); } else sortie.push(it);
  }
  for (const [ref, l] of orphelins) {
    const tete = sortie.find((i) => i.ref === ref && !i.variante);
    if (tete) { for (const i of l) sortie.push({ ...i, morceauDe: tete.ids[0] }); continue; }
    if (l.length === 1) { sortie.push(l[0]); continue; }
    l.sort((a, b) => b.chemins.length - a.chemins.length);
    sortie.push({ ...l[0], ids: l.flatMap((i) => i.ids), nom: l.every((i) => i.nom === l[0].nom) ? l[0].nom : '', nomme: false, chemins: l.flatMap((i) => i.chemins), aCote: l.flatMap((i) => i.aCote), reunis: l.length, distance: 0 });
  }
  return sortie;
}
