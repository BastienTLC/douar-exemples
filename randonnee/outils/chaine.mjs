// Remettre bout à bout les chemins d'une relation : ordre et sens de la relation d'abord, puis recollage des morceaux qui se touchent.
import { longueur } from './geo.mjs';

const loin = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** Un rond-point ou une boucle parcourue en partie : de `a` à `b` par le côté court. */
function arc(L, a, b) {
  const n = L.length - 1, proche = (p) => { let m = Infinity, k = 0; for (let i = 0; i < n; i++) { const d = loin(L[i], p); if (d < m) { m = d; k = i; } } return [k, m]; };
  const [i, da] = proche(a), [j, db] = proche(b); if (da > 1 || db > 1 || i === j) return null;
  const tour = (de, vers, pas) => { const o = [L[de]]; for (let k = de; k !== vers; ) { k = (k + pas + n) % n; o.push(L[k]); } return o; };
  const u = tour(i, j, 1), v = tour(i, j, -1); return longueur(u) <= longueur(v) ? u : v;
}
/** membres : [{ L: [[x, y]…], sens }] dans l'ordre de la relation → morceaux [[x, y]…]. */
export function chainer(membres) {
  const colle = 0.6, vus = new Set(), M = [];
  // Un même chemin cité deux fois de suite, ou les deux voies d'un dédoublement : une seule suffit.
  for (const m of membres) { if (m.sens === -1 && membres.some((x) => x.sens === 1)) continue; if (vus.has(m.id)) continue; vus.add(m.id); if (m.L.length > 1) M.push(m.L); }
  const P = []; let c = null;
  for (let i = 0; i < M.length; i++) {
    let L = M[i]; const ferme = L.length > 3 && loin(L[0], L.at(-1)) < colle;
    if (ferme && c && i + 1 < M.length) {
      const s = M[i + 1], a = arc(L, c.at(-1), s[0]) ?? arc(L, c.at(-1), s.at(-1)); if (a) { c.push(...a.slice(1)); continue; }
    }
    if (!c) { const s = M[i + 1]; if (s && !ferme && (loin(L[0], s[0]) < colle || loin(L[0], s.at(-1)) < colle)) L = [...L].reverse(); c = [...L]; P.push(c); continue; }
    const f = c.at(-1);
    if (loin(f, L[0]) < colle) c.push(...L.slice(1));
    else if (loin(f, L.at(-1)) < colle) c.push(...[...L].reverse().slice(1));
    // Le tout premier chemin du morceau avait été pris à l'envers.
    else if (c.length && loin(c[0], L[0]) < colle) { c.reverse(); c.push(...L.slice(1)); }
    else if (loin(c[0], L.at(-1)) < colle) { c.reverse(); c.push(...[...L].reverse().slice(1)); }
    else { const s = M[i + 1]; if (s && !ferme && (loin(L[0], s[0]) < colle || loin(L[0], s.at(-1)) < colle)) L = [...L].reverse(); c = [...L]; P.push(c); }
  }
  return ranger(recoller(P, colle));
}
/** Deux bouts au même point, et eux seuls : un seul morceau. */
function recoller(P, colle) {
  const cle = (p) => `${Math.round(p[0] / colle)},${Math.round(p[1] / colle)}`;
  for (let encore = true; encore; ) {
    encore = false; const bouts = new Map();
    P.forEach((L, i) => { if (loin(L[0], L.at(-1)) < colle) return; for (const [k, fin] of [[cle(L[0]), 0], [cle(L.at(-1)), 1]]) { const b = bouts.get(k); if (b) b.push([i, fin]); else bouts.set(k, [[i, fin]]); } });
    const pris = new Set(), morts = new Set();
    for (const b of bouts.values()) {
      if (b.length !== 2 || b[0][0] === b[1][0] || pris.has(b[0][0]) || pris.has(b[1][0])) continue;
      let [[i, fi], [j, fj]] = b; if (i > j) [i, fi, j, fj] = [j, fj, i, fi]; pris.add(i); pris.add(j);
      const A = P[i], B = P[j]; P[i] = fi ? [...A, ...(fj ? [...B].reverse() : B).slice(1)] : [...(fj ? B : [...B].reverse()), ...A.slice(1)]; morts.add(j); encore = true;
    }
    if (morts.size) P = P.filter((_, i) => !morts.has(i));
  }
  return P;
}
const sauts = (P) => { let s = 0; for (let i = 1; i < P.length; i++) s += loin(P[i - 1].at(-1), P[i][0]); return s; };
/** L'ordre de la relation, ou le plus proche voisin s'il fait nettement moins de sauts. */
function ranger(P) {
  if (P.length < 2) return P;
  const tourner = (Q) => { const o = [Q[0]]; if (Q[1]) { const d = (p) => Math.min(loin(p, Q[1][0]), loin(p, Q[1].at(-1))); if (d(Q[0][0]) < d(Q[0].at(-1))) o[0] = [...Q[0]].reverse(); } for (const L of Q.slice(1)) o.push(loin(o.at(-1).at(-1), L.at(-1)) < loin(o.at(-1).at(-1), L[0]) ? [...L].reverse() : L); return o; };
  const voisin = (depart, sens) => {
    const reste = new Set(P.keys()); reste.delete(depart); const o = [sens ? P[depart] : [...P[depart]].reverse()];
    while (reste.size) { const f = o.at(-1).at(-1); let m = Infinity, k = -1, inv = false; for (const i of reste) { const a = loin(f, P[i][0]), b = loin(f, P[i].at(-1)); if (a < m) { m = a; k = i; inv = false; } if (b < m) { m = b; k = i; inv = true; } } reste.delete(k); o.push(inv ? [...P[k]].reverse() : P[k]); }
    return o;
  };
  let mieux = tourner(P), cout = sauts(mieux); const essais = P.length > 160 ? [0] : P.length > 40 ? [0, P.length - 1] : [...P.keys()];
  for (const i of essais) for (const s of [true, false]) { const Q = voisin(i, s), c = sauts(Q); if (c < cout * 0.8 - 50) { mieux = Q; cout = c; } }
  return mieux;
}
/** Un même tracé dit deux fois (les deux sens du TMB) : part de A à moins de 60 m de B. */
export function couvert(A, B) {
  const c = 60, g = new Set(); for (const L of B) for (let i = 1; i < L.length; i++) { const d = loin(L[i - 1], L[i]), n = Math.ceil(d / 30) || 1; for (let k = 0; k <= n; k++) g.add(`${Math.round((L[i - 1][0] + ((L[i][0] - L[i - 1][0]) * k) / n) / c)},${Math.round((L[i - 1][1] + ((L[i][1] - L[i - 1][1]) * k) / n) / c)}`); }
  let t = 0, o = 0; for (const L of A) for (const p of L) { t++; const x = Math.round(p[0] / c), y = Math.round(p[1] / c); let v = false; for (let i = -1; i < 2 && !v; i++) for (let j = -1; j < 2 && !v; j++) v = g.has(`${x + i},${y + j}`); if (v) o++; }
  return t ? o / t : 0;
}
