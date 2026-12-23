// Les essais de la navigation : le réseau de chaque station, puis une journée de ski au GPS bruité dont on connaît la
// vérité. Lancés par navigation.mjs. Chaque `verifier` qui échoue fait échouer le tout ; les autres lignes sont des mesures.
import { toL93, toWgs84 } from '@parcelx/douar';
import { lireStation } from '../donnees/station';
import { durete, Reseau } from '../navigation/graphe';
import { mesurer, Pisteur, vitesseSur, type Mesure } from '../navigation/gps';
import { Guide } from '../navigation/guidage';
import { cumuler } from '../navigation/ligne';
import { Enregistreur } from '../navigation/sortie';
import type { Objet, Position, ReglagesTrajet, Station, Trajet, Troncon } from '../types';

const TOUT: ReglagesTrajet = { couleurMax: 3, sansTeleski: false };
let bon = true;
function verifier(quoi: string, ok: boolean, detail = '') { if (!ok) bon = false; if (!ok || detail) console.log(`  ${ok ? 'ok   ' : 'ÉCHEC'} ${quoi}${detail ? ' : ' + detail : ''}`); }
const pc = (a: number, b: number) => `${((100 * a) / Math.max(1, b)).toFixed(1)} %`;
const quantile = (v: number[], q: number) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * q))] ?? 0;
/** Un hasard qui se répète. */
const hasard = (g: number) => () => { g = (g + 0x6d2b79f5) | 0; let u = Math.imul(g ^ (g >>> 15), 1 | g); u = (u + Math.imul(u ^ (u >>> 7), 61 | u)) ^ u; return ((u ^ (u >>> 14)) >>> 0) / 4294967296; };

// ---------------------------------------------------------------- le réseau
function essayerReseau(s: Station): Reseau {
  const t0 = performance.now(), r = new Reseau(s), t1 = performance.now(), P = s.pistes.filter((p) => p.usage === 0 && p.couleur !== 4 && p.longueur > 5), O: Objet[] = [...P, ...s.remontees];
  console.log(`\n${s.nom} : ${P.length} pistes, ${s.remontees.length} remontées ; ${r.taille.noeuds} nœuds, ${r.taille.pas} pas, construit en ${(t1 - t0).toFixed(0)} ms`);
  let n = 0, ok = 0, somme = 0, pire = 0, sansRaison = 0; const temps: number[] = []; const mal: string[] = [], hz = hasard(7);
  /** Un trajet raconté doit être celui qu'on a calculé, pas à pas, et chaque pas doit être skiable. */
  const absurde = (t: Trajet, a: Objet, b: Objet, g: ReglagesTrajet) => {
    const L = t.ligne, C = r['chercher'](a, b, g), V = r['voies'], z = r['nz'], somme = (f: (x: Troncon) => number) => t.troncons.reduce((v, x) => v + f(x), 0), cum = cumuler(L); if ('raison' in C) return 'pas de chemin';
    let max = -1, temps = 0, metres = 0;
    for (const p of C) {
      temps += p.temps; const v = p.voie < 0 ? null : V[p.voie].o, l = Math.abs(p.s1 - p.s0), dz = p.de < 0 ? 0 : z[p.vers] - z[p.de]; metres += v ? l : p.de < 0 ? 0 : Math.hypot(r['nx'][p.vers] - r['nx'][p.de], r['ny'][p.vers] - r['ny'][p.de]);
      if (!v) { if (dz > 10.5 + 0.07 * l || dz < -10.5 - 0.2 * l) return `liaison de ${l.toFixed(0)} m, ${dz.toFixed(0)} m`; }
      else if (v.sorte === 'piste') { max = Math.max(max, durete(v)); if (p.s0 > p.s1 && dz > 4 + 0.05 * l) return `${v.nom} remontée à skis (+${dz.toFixed(0)} m)`; }
      else if (g.sansTeleski && [5, 6].includes(v.type)) return 'un téléski';
    }
    if (max > g.couleurMax || t.couleurMax !== max) return `couleur ${t.couleurMax} annoncée, ${max} parcourue`;
    if (Math.abs(t.duree - temps) > 0.01 || Math.abs(somme((x) => x.duree) - temps) > 0.01) return 'durée changée en route';
    if (Math.abs(t.longueur - metres) > 1 || Math.abs(somme((x) => x.longueur) - metres) > 1 || Math.abs(cum[cum.length - 1] - metres) > 1) return `longueur changée : ${t.longueur.toFixed(1)}, ${cum[cum.length - 1].toFixed(1)} pour ${metres.toFixed(1)}`;
    if (L.length && Math.abs(t.descente - t.montee - (L[2] - L[L.length - 1])) > 0.5 + 0.5 * t.troncons.length) return 'dénivelés faux';
    if (t.troncons.length > 1) for (const [k, x] of t.troncons.entries()) {
      const y = t.troncons[k + 1]; if (x.sorte === 'piste' && x.longueur < (s.pistes[x.i].nomme ? 59 : 149)) return `micro-tronçon ${x.nom}, ${x.longueur.toFixed(0)} m`;
      if (y && x.sorte === 'piste' && y.sorte === 'piste' && x.nom === y.nom && x.couleur === y.couleur) return `${x.nom} deux fois de suite`;
    }
    return null;
  };
  const depart = performance.now();
  while (n < 4000 && performance.now() - depart < 5000) {
    const a = P[Math.floor(hz() * P.length)], b = P[Math.floor(hz() * P.length)]; if (a === b) continue; n++;
    const t = performance.now(), T = r.trajet(a, b, TOUT); const d = performance.now() - t; somme += d; pire = Math.max(pire, d); temps.push(d); if (!T) continue; ok++; const e = absurde(T, a, b, TOUT); if (e) mal.push(`${a.nom} → ${b.nom} : ${e}`);
  }
  verifier('paires de pistes reliées', ok / n > 0.9, pc(ok, n)); verifier('calcul ≤ 50 ms', quantile(temps, 0.999) < 50, `${(somme / n).toFixed(2)} ms en moyenne, ${quantile(temps, 0.999).toFixed(1)} pour 999 sur 1000, ${pire.toFixed(1)} au pire`);
  let bleus = 0, essais = 0; for (let k = 0; k < 1500; k++) {
    const a = O[Math.floor(hz() * O.length)], b = O[Math.floor(hz() * O.length)], g: ReglagesTrajet = { couleurMax: (k % 3) as 0 | 1 | 2, sansTeleski: k % 2 === 0 }; if (a === b) continue; essais++;
    const T = r.trajet(a, b, g); if (T) { bleus++; const e = absurde(T, a, b, g); if (e) mal.push(`${a.nom} → ${b.nom} (max ${g.couleurMax}) : ${e}`); } else if (k < 150 && !/^.{12,}\.$/.test(r.raison(a, b, g))) sansRaison++;
  }
  verifier('aucun trajet absurde, sommes exactes, pas de micro-tronçon', mal.length === 0, `${mal.length} sur ${ok + bleus}${mal.length ? ' ; ' + mal.slice(0, 4).join(' ; ') : ''}`); verifier('chaque refus a sa phrase', sansRaison === 0);
  verifier('avec un niveau ou sans téléski', true, `${pc(bleus, essais)} des paires, couleur toujours respectée`);
  verifier('pistes dans le sens de la descente', P.every((p) => p.ligne[2] >= p.ligne[p.ligne.length - 1])); verifier('remontées vers le haut', s.remontees.every((p) => p.ligne[2] <= p.ligne[p.ligne.length - 1]));
  verifier('départ à Paris refusé', r.trajet([652000, 6862000], P[0], TOUT) === null && r.raison([652000, 6862000], P[0], TOUT).startsWith('Vous êtes trop loin'), r.raison([652000, 6862000], P[0], TOUT));
  return r;
}

/** Départs au GPS : à côté d'une piste, assis dans une remontée ; et un skieur qui quitte son trajet. */
function essayerDeparts(s: Station, r: Reseau) {
  const hz = hasard(11), P = s.pistes.filter((p) => p.usage === 0 && p.couleur >= 0 && p.couleur < 4 && p.longueur > 300), tire = <T>(v: T[]) => v[Math.floor(hz() * v.length)]; let faits = 0, ok = 0, mal = 0, assis = 0, assisOk = 0;
  for (let k = 0; k < 400; k++) {
    const a = tire(P), b = tire(P), q = Math.floor(hz() * a.cum.length), g: ReglagesTrajet = { couleurMax: Math.max(a.couleur, k % 4) as 0 | 1 | 2 | 3, sansTeleski: false }, d: [number, number] = [a.ligne[3 * q] + (hz() - 0.5) * 50, a.ligne[3 * q + 1] + (hz() - 0.5) * 50];
    const T = r.trajet(d, b, g); faits++; if (T) { ok++; if (T.couleurMax > g.couleurMax || Math.hypot(T.ligne[0] - d[0], T.ligne[1] - d[1]) > 60) mal++; } else if (!r.raison(d, b, g)) mal++;
    const l = tire(s.remontees), z = l.longueur / 2, m = l.ligne.length - 3, p: Position = { brute: d, point: d, z: null, precision: 5, cap: null, vitesse: 3, sur: { sorte: 'remontee', i: l.i, distance: 2, abscisse: z }, instant: 1, simulee: true }, U = z > 20 ? r.trajet(p, b, TOUT) : null; if (U && U.troncons.length > 1) { assis++; const t = U.troncons[0]; if (t.sorte === 'remontee' && t.i === l.i && Math.min(Math.hypot(t.ligne[t.ligne.length - 3] - l.ligne[m], t.ligne[t.ligne.length - 2] - l.ligne[m + 1]), Math.hypot(t.ligne[t.ligne.length - 3] - l.ligne[0], t.ligne[t.ligne.length - 2] - l.ligne[1])) < 5) assisOk++; }
  }
  verifier('départ au GPS', mal === 0 && ok > faits * 0.5, `${pc(ok, faits)} ont un trajet, ${mal} faux`); verifier('assis, on va au bout de la remontée', assisOk === assis, `${assisOk}/${assis}`);
  // Il suit son trajet 40 s, puis file tout droit à 60 degrés : au bout de combien de mètres le lui dit-on ?
  const ecarts: number[] = []; let jamais = 0; for (let k = 0; k < 40; k++) {
    const T = r.trajet(tire(P), tire(P), TOUT); if (!T || T.longueur < 2500) continue; const G = new Guide(T), it = mesurer(T.ligne, 6, { debut: 1e12, bruit: 5, graine: k }), pi = new Pisteur(s); let x = 0, y = 0, vu = -1, t = 0;
    for (let i = 0; i < 40; i++) { const m = it.next().value as Mesure, p = pi.ajouter(m); t = m.instant; if (p) G.avancer(p); [x, y] = toL93(m.lon, m.lat); }
    const c = ((G.trajet.ligne.length > 6 ? 60 : 0) * Math.PI) / 180 + Math.atan2(x - T.ligne[0], y - T.ligne[1]), x0 = x, y0 = y; for (let i = 1; i < 90 && vu < 0; i++) { x += 6 * Math.sin(c); y += 6 * Math.cos(c); t += 1000; const [lon, lat] = toWgs84(x, y), p = pi.ajouter({ lon, lat, precision: 7, altitude: null, cap: null, vitesse: null, instant: t }); if (p && G.avancer(p).horsTrajet) vu = Math.hypot(x - x0, y - y0); } if (vu < 0) jamais++; else ecarts.push(vu);
  }
  verifier('sortie de trajet signalée', jamais <= ecarts.length * 0.2, `après ${quantile(ecarts, 0.5).toFixed(0)} m en médiane, ${quantile(ecarts, 0.9).toFixed(0)} pour 90 % ; ${jamais} jamais sur ${jamais + ecarts.length} (elles recoupent le trajet)`);
}

// ---------------------------------------------------------------- une journée
/** Bruit blanc de 6 m par axe, ou bruit traînant : le même écart, mais qui dure 25 s, comme sous un pylône ou en forêt. */
type Bruit = 'blanc' | 'traînant';
function essayerJournee(s: Station, r: Reseau, bruit: Bruit, graine: number) {
  const hz = hasard(graine), P = s.pistes.filter((p) => p.usage === 0 && p.couleur < 3 && p.nomme && p.longueur > 700), gauss = () => Math.sqrt(-2 * Math.log(1 - hz())) * Math.cos(2 * Math.PI * hz());
  const trajets: Trajet[] = []; let ici: Objet = P[Math.floor(hz() * P.length)];
  for (let essai = 0; trajets.length < 8 && essai < 60; essai++) { const b = P[Math.floor(hz() * P.length)], t = b === ici ? null : r.trajet(ici, b, { couleurMax: 2, sansTeleski: false }); if (t && t.longueur > 1500) { trajets.push(t); ici = b; } }
  let enr = Enregistreur.commencer(s, 1.77e12), t = 1.77e12, ax = 0, ay = 0, avant: Position | null = null, vrai0: [number, number, number] | null = null;
  const pisteur = new Pisteur(s), brut: number[] = [], net: number[] = [], pas: number[] = [], vrai = { distance: 0, denivele: 0, vitesse: 0, ski: 0, lift: 0, remontees: 0 };
  let retenues = 0, jetees = 0, bonnes = 0, sautVus = 0, loin = 0, juste = 0, autre = 0, confus = 0, perdu = 0, troncon = 0, mesurees = 0, dehors = 0, arrivees = 0;
  trajets.forEach((T, rang) => {
    // À mi-journée, la page est fermée puis rouverte.
    if (rang === 4) { enr.garder(); const q = Enregistreur.reprendre(s, t); verifier('sortie reprise après fermeture', !!q); if (q) enr = q; }
    const guide = new Guide(T), vit = vitesseSur(T), cum = cumuler(T.ligne), fin = cum[cum.length - 1], fins: number[] = []; let c = 0; for (const x of T.troncons) { fins.push((c += x.longueur)); if (x.sorte === 'remontee') vrai.remontees++; }
    let i = 0, sv = 0, arrive = false; const trou = 60 + Math.floor(hz() * 60), saut = 30 + Math.floor(hz() * 20); vrai0 = null;
    for (const m of mesurer(T.ligne, vit, { debut: t })) {
      // La vérité : la ligne, et de vrais virages à skis (7 m d'amplitude).
      const j = fins.findIndex((f) => sv < f), k = j < 0 ? fins.length - 1 : j, x = T.troncons[k], bord = Math.min(sv - (k ? fins[k - 1] : 0), fins[k] - sv), assis = x.sorte === 'remontee', g = toL93(m.lon, m.lat), a = assis ? 0 : 7 * Math.sin(sv / 12) * Math.min(1, bord / 20);
      const V: [number, number, number] = [g[0] + a, g[1] - a * 0.6, m.altitude!];
      if (vrai0) { const d = Math.hypot(V[0] - vrai0[0], V[1] - vrai0[1]); if (assis) vrai.lift++; else { vrai.ski++; vrai.distance += d; vrai.denivele += Math.max(0, vrai0[2] - V[2]); vrai.vitesse = Math.max(vrai.vitesse, d); } } vrai0 = V;
      sv = Math.min(fin, sv + Math.max(0.3, vit(sv))); t = m.instant + 1000; i++;
      if (i % 400 >= trou && i % 400 < trou + 20 && fin - sv > 200) continue; // vingt secondes de silence, pas à l'arrivée : on y reste
      let X = V[0], Y = V[1]; if (bruit === 'blanc') { X += gauss() * 6; Y += gauss() * 6; } else { const e = Math.exp(-1 / 25), q = 6 * Math.sqrt(1 - e * e); ax = ax * e + gauss() * q; ay = ay * e + gauss() * q; X += ax + gauss() * 1.5; Y += ay + gauss() * 1.5; }
      if (i === saut) X += 300;
      const [lon, lat] = toWgs84(X, Y), p = pisteur.ajouter({ ...m, lon, lat, precision: 9, altitude: m.altitude! + 48 + gauss() * 4 } satisfies Mesure); // 48 m : l'écart d'un Android
      if (!p) { jetees++; if (i === saut) sautVus++; else bonnes++; continue; }
      retenues++; enr.ajouter(p); const u = guide.avancer(p); if (u.horsTrajet) dehors++; if (u.arrive) arrive = true;
      const e = Math.hypot(p.point[0] - V[0], p.point[1] - V[1]); net.push(e); brut.push(Math.hypot(p.brute[0] - V[0], p.brute[1] - V[1])); if (e > 40) loin++;
      if (avant && p.instant - avant.instant < 1500) pas.push(Math.hypot(p.point[0] - avant.point[0], p.point[1] - avant.point[1])); avant = p;
      // Aux jonctions, les deux réponses se valent : on ne note qu'à plus de 40 m d'un changement.
      if (bord < 40 || x.sorte === 'liaison') continue; mesurees++; if (u.troncon === x) troncon++;
      const o = p.sur && (p.sur.sorte === 'piste' ? s.pistes : s.remontees)[p.sur.i]; if (!o) perdu++; else if (o.sorte !== x.sorte) confus++; else if (o.nom === x.nom) juste++; else autre++;
    }
    if (arrive) arrivees++;
  });
  // Une heure à table, au même endroit : rien ne doit s'ajouter.
  const table = vrai0!, km = enr.sortie.distance; for (let k = 0; k < 3600; k++, t += 1000) { const e = Math.exp(-1 / 25), q = 6 * Math.sqrt(1 - e * e); ax = ax * e + gauss() * q; ay = ay * e + gauss() * q; const c = toWgs84(table[0] + ax, table[1] + ay), p = pisteur.ajouter({ lon: c[0], lat: c[1], precision: 9, altitude: table[2] + 48, cap: null, vitesse: null, instant: t }); if (p) enr.ajouter(p); }
  verifier('une heure à table', enr.sortie.distance - km < 400, `${(enr.sortie.distance - km).toFixed(0)} m ajoutés`);
  const f = enr.finir(t), h = (v: number) => (v / 60).toFixed(0);
  console.log(`  journée au GPS, bruit ${bruit} : ${trajets.length} trajets, ${(vrai.distance / 1000).toFixed(0)} km, ${retenues} mesures retenues, ${jetees} jetées`);
  verifier('sauts de 300 m écartés', sautVus === trajets.length, `${sautVus}/${trajets.length}, et ${bonnes} bonnes mesures jetées`);
  verifier('piste ou remontée reconnue', (juste + autre) / mesurees > 0.95, `${pc(juste, mesurees)} la bonne, ${pc(autre, mesurees)} une voisine du même genre, ${pc(confus, mesurees)} piste et remontée confondues, ${pc(perdu, mesurees)} rien`);
  verifier('écart à la vérité', quantile(net, 0.5) < 9, `affiché ${quantile(net, 0.5).toFixed(1)} m (95 % : ${quantile(net, 0.95).toFixed(1)}), brut ${quantile(brut, 0.5).toFixed(1)} (${quantile(brut, 0.95).toFixed(1)}) ; plus de 40 m : ${pc(loin, net.length)} ; avance en 1 s : 99 % sous ${quantile(pas, 0.99).toFixed(0)} m`);
  verifier('guidage : bon tronçon', troncon / mesurees > 0.97, pc(troncon, mesurees)); verifier('fausses sorties de trajet', dehors / retenues < 0.005, pc(dehors, retenues)); verifier('arrivées', arrivees === trajets.length, `${arrivees}/${trajets.length}`);
  verifier('distance à skis', Math.abs(f.distance / vrai.distance - 1) < 0.1, `${(f.distance / 1000).toFixed(1)} km pour ${(vrai.distance / 1000).toFixed(1)}`); verifier('dénivelé descendu', Math.abs(f.denivele / vrai.denivele - 1) < 0.1, `${f.denivele.toFixed(0)} m pour ${vrai.denivele.toFixed(0)}`);
  verifier('vitesse maximale', f.vitesseMax < vrai.vitesse * 1.2, `${(f.vitesseMax * 3.6).toFixed(0)} km/h pour ${(vrai.vitesse * 3.6).toFixed(0)}`); verifier('temps', Math.abs(f.tempsRemontee / vrai.lift - 1) < 0.12, `${h(f.tempsRemontee)} min en remontée pour ${h(vrai.lift)}, ${h(f.tempsSki)} à skis pour ${h(vrai.ski)} ; ${f.descentes} descentes, ${vrai.remontees} remontées`);
  const gpx = enr.gpx(), pts = gpx.match(/<trkpt /g)?.length ?? 0, H = [...gpx.matchAll(/<trkpt[^>]*>.*?<time>([^<]+)/g)].map((m) => Date.parse(m[1])); verifier('GPX', pts > 100 && pts === (gpx.match(/<ele>/g)?.length ?? 0) && H.every((v, i) => !i || v > H[i - 1]), `${pts} points, ${(gpx.length / 1024).toFixed(0)} Ko, heures croissantes`);
  return gpx;
}

export async function essayer(noms: string[]) {
  let gpx = '';
  for (const slug of noms.length ? noms : ['courchevel', 'les-3-vallees', 'avoriaz', 'chamonix-brevent-flegere', 'le-lioran']) {
    const s = await lireStation(slug), r = essayerReseau(s); essayerDeparts(s, r); gpx = essayerJournee(s, r, 'blanc', 3) || gpx; gpx = essayerJournee(s, r, 'traînant', 4);
  }
  console.log(`\n${bon ? 'Tout passe.' : 'Des essais échouent.'}`); return { bon, gpx };
}
