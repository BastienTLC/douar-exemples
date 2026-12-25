// Les essais du mode pro : chaque calcul est comparé à un autre, fait autrement. Rien ici ne regarde l'image.
//   altitudes  la grille contre l'altimétrie de l'IGN (`map.queryElevation`)
//   pentes     le GPU (Horn) contre un plan ajusté par moindres carrés sur le relief que la CARTE a chargé
//   ombres     le balayage GPU contre un rayon par point au CPU ; et la course du soleil contre un calcul d'almanach
//   vue        l'étoile de rayons GPU contre un rayon par point au CPU, courbure comprise
//   heures     le cumul GPU contre le compte des instants au soleil au CPU
//   grille     le polynôme UTM contre la série complète ; la convergence contre un pas vers le nord
import { toL93, toWgs84 } from '@parcelx/douar';
import type { BranchePro } from '../modes/pro';
import { COURBURE, course, declinaison, fuseauDe, utm } from '../modes/pro/geo';
import type { Scene } from '../scene';

const RAD = Math.PI / 180, arrondi = (v: number | null, n = 1) => (v === null ? null : Number(v.toFixed(n)));
let graine = 11; const alea = () => (graine = (graine * 16807) % 2147483647) / 2147483647;
const demi = (h: number) => { const s = h >> 15 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023; return e === 0 ? s * m * 2 ** -24 : e === 31 ? NaN : s * (1 + m / 1024) * 2 ** (e - 15); };
const angle = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
const stat = (e: number[]) => { const t = e.slice().sort((a, b) => a - b); return { n: t.length, mediane: arrondi(t[t.length >> 1], 2), p90: arrondi(t[Math.floor(t.length * 0.9)], 2), max: arrondi(t[t.length - 1], 2) }; };

/** Relit une texture entière ; une valeur par canal. */
async function relire(d: GPUDevice, t: GPUTexture, canaux: number, flottant32 = false): Promise<(x: number, y: number, c: number) => number> {
  const o = canaux * (flottant32 ? 4 : 2), rang = Math.ceil((t.width * o) / 256) * 256, b = d.createBuffer({ size: rang * t.height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), enc = d.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: rang }, [t.width, t.height]); d.queue.submit([enc.finish()]); await b.mapAsync(GPUMapMode.READ);
  const v = flottant32 ? new Float32Array(b.getMappedRange()) : new Uint16Array(b.getMappedRange()), w = rang / (flottant32 ? 4 : 2);
  return (x, y, c) => { const q = v[y * w + x * canaux + c]; return flottant32 ? q : demi(q); };
}
const attendre = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

export async function essais(s: Scene, b: BranchePro) {
  const p = b.planche, d = s.moteur.device, map = s.map, g = p.fin.g, r: Record<string, unknown> = {}, c = p.viser()!;
  /** Un point au hasard à moins de `rayon` du point visé. */
  const point = (rayon: number): [number, number] => { const a = alea() * 2 * Math.PI, q = Math.sqrt(alea()) * rayon; return [c[0] + Math.cos(a) * q, c[1] + Math.sin(a) * q]; };

  // ---- altitudes : le sommet du Vignemale (Pique Longue), la face nord, le refuge des Oulettes, le lac de Gaube, le point visé
  const lieux: [string, number, number][] = [['Pique Longue', -0.1472, 42.7739], ['pied de la face nord', -0.1455, 42.7795], ['Oulettes de Gaube', -0.1419, 42.7853], ['lac de Gaube', -0.1396, 42.8318], ['vallon', -0.1335, 42.8010]];
  r.altitudes = await Promise.all(lieux.map(async ([nom, lon, lat]) => { const [x, y] = toL93(lon, lat), ign = await map.queryElevation(lon, lat), ici = p.altitude(x, y), l = p.lire(x, y); return { nom, ign: arrondi(ign), grille: arrondi(ici), carte: arrondi(map.groundHeight(x, y)), pente: arrondi(l?.pente ?? null), exposition: arrondi(l?.exposition ?? null, 0) }; }));

  // La grille contre le relief que la carte affiche (lu par le SDK) : aucun décalage en plan ne passerait ici.
  const eZ: number[] = []; for (let k = 0; k < 300; k++) { const [x, y] = point(2500), z = map.groundHeight(x, y); if (z !== null) eZ.push(Math.abs(z - p.altitude(x, y)!)); } r['grille − carte (m)'] = stat(eZ);

  // ---- pentes : 300 points, plan des moindres carrés sur 7 × 7 altitudes de la carte, ± un nœud de la grille
  const pente = await relire(d, p.fin.pente, 4), eP: number[] = [], eA: number[] = [], eC: number[] = [], conv = 0.725607765 * (3 - toWgs84(c[0], c[1])[0]);
  for (let k = 0; k < 300; k++) {
    const i = Math.round((point(2500)[0] - g.x0) / g.pas), j = Math.round((point(2500)[1] - g.y0) / g.pas), x = g.x0 + i * g.pas, y = g.y0 + j * g.pas; if (!g.mesure(x, y)) continue;
    let sx = 0, sy = 0, xx = 0, bon = true; for (let v = -3; v <= 3; v++) for (let u = -3; u <= 3; u++) { const z = map.groundHeight(x + (u * g.pas) / 3, y + (v * g.pas) / 3); if (z === null) bon = false; else { sx += u * z; sy += v * z; xx += u * u; } } if (!bon) continue;
    const mx = sx / ((xx * g.pas) / 3), my = sy / ((xx * g.pas) / 3), gx = pente(i, j, 0), gy = pente(i, j, 1), a = Math.atan(Math.hypot(gx, gy)) / RAD, l = p.lire(x, y)!;
    eP.push(Math.abs(a - Math.atan(Math.hypot(mx, my)) / RAD)); eC.push(Math.abs(a - l.pente!)); if (a > 10) eA.push(angle(Math.atan2(-gx, -gy) / RAD - conv, Math.atan2(-mx, -my) / RAD - conv));
  }
  r.pentes = { 'GPU − moindres carrés (°)': stat(eP), 'exposition (°)': stat(eA), 'GPU − lire() (°)': stat(eC) };

  // ---- ombres : 400 points, balayage contre rayon ; les désaccords à moins de 2 m du bord de l'ombre ne comptent pas
  const garde = s.aspect.soleil, ombres = []; for (const soleil of [[120, 22], [205, 42], [285, 11]] as [number, number][]) {
    s.aspect.soleil = soleil; s.moteur.redessiner(); await attendre(120); const m = await relire(d, p.soleil.marges[0], 2); let pareil = 0, bord = 0, faux = 0, nuit = 0;
    for (let k = 0; k < 400; k++) { const [x, y] = point(2500), i = Math.round((x - g.x0) / g.pas), j = Math.round((y - g.y0) / g.pas), z = m(i, j, 0), cpu = p.auSoleil(g.x0 + i * g.pas, g.y0 + j * g.pas, ...soleil); if (!cpu) nuit++; if (z > 0 === cpu) pareil++; else if (Math.abs(z) < 2) bord++; else faux++; }
    // Le sens : au pied d'une ombre, l'arête la plus proche est du côté du soleil, jamais à l'opposé.
    let vers = 0, dos = 0, noirs = 0; for (let k = 0; k < 400; k++) { const [x, y] = point(2500), i = Math.round((x - g.x0) / g.pas), j = Math.round((y - g.y0) / g.pas); if (m(i, j, 0) > -5) continue; noirs++; const q = m(i, j, 1), a = (soleil[0] + conv) * RAD, z0 = p.altitude(x, y)!, ou = (f: number) => (p.altitude(x + Math.sin(a) * q * f, y + Math.cos(a) * q * f) ?? 0) - z0; if (ou(1) > q * Math.tan(soleil[1] * RAD) - 4) vers++; if (ou(-1) > q * Math.tan(soleil[1] * RAD) - 4) dos++; }
    ombres.push({ soleil, 'à l’ombre': nuit, pareil, bord, faux, 'ombre franche': noirs, 'arête côté soleil': vers, 'arête à l’opposé': dos });
  }
  s.aspect.soleil = garde; s.moteur.redessiner(); r.ombres = ombres;

  // ---- la course du soleil : l'almanach (formules de Meeus abrégées) au 21 juin et au 21 décembre 2026, contre la course retrouvée
  const [lon, lat] = toWgs84(c[0], c[1]), astre = (t: number): [number, number] => {
    const n = (t - Date.UTC(2000, 0, 1, 12)) / 864e5, L = (280.46 + 0.9856474 * n) * RAD, M = (357.528 + 0.9856003 * n) * RAD, l = L + (1.915 * Math.sin(M) + 0.02 * Math.sin(2 * M)) * RAD, e = (23.439 - 4e-7 * n) * RAD, dec = Math.asin(Math.sin(e) * Math.sin(l)), asc = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l));
    const H = ((((18.697374558 + 24.06570982441908 * n) % 24) * 15 + lon) * RAD) - asc, f = lat * RAD; return [(Math.atan2(-Math.cos(dec) * Math.sin(H), Math.sin(dec) * Math.cos(f) - Math.cos(dec) * Math.sin(f) * Math.cos(H)) / RAD + 360) % 360, Math.asin(Math.sin(f) * Math.sin(dec) + Math.cos(f) * Math.cos(dec) * Math.cos(H)) / RAD];
  };
  r.course = [Date.UTC(2026, 5, 21, 15), Date.UTC(2026, 11, 21, 10, 30)].map((t) => { const [a, h] = astre(t), dec = declinaison(a, h, lat), jour = course(dec, lat, 10), e = jour.map((i) => { let m = 1e9; for (let q = -12 * 60; q < 12 * 60; q += 1) { const [az, ha] = astre(t + q * 6e4); m = Math.min(m, Math.hypot(angle(az, i.az) * Math.cos(ha * RAD), ha - i.haut)); } return m; }); return { quand: new Date(t).toISOString(), declinaison: arrondi(dec / RAD, 2), jour: arrondi(jour.reduce((q, i) => q + i.heures, 0), 2), 'écart à l’almanach (°)': stat(e) }; });

  // ---- la vue : 60 points de 100 m à 12 km, dans les deux étages, depuis le point visé puis depuis le plus haut point à 2 km
  const calque = p.etat.calque, { fixe } = p.etat; b.regler('calque', 'visible'); await attendre(200); b.regler('fixe', true); const vues = [];
  let cime: [number, number] = [c[0], c[1]]; for (let v = -2000; v <= 2000; v += 16) for (let u = -2000; u <= 2000; u += 16) if (p.altitude(c[0] + u, c[1] + v)! > p.altitude(...cime)!) cime = [c[0] + u, c[1] + v];
  for (const d0 of [[c[0], c[1]], cime]) {
    p.regard = [d0[0], d0[1], 0]; s.moteur.redessiner(); await attendre(150); const oeil = p.regard, v = await relire(d, p.vue.marge, 1, true), L = p.vue.marge.width, N = p.vue.marge.height; let pareil = 0, bord = 0, vus = 0; const faux: unknown[] = [];
    const gpu = (x: number, y: number) => { const q = Math.hypot(x - oeil[0], y - oeil[1]), j = Math.log(q / 750 + 1) / 0.0026, a = ((Math.atan2(x - oeil[0], y - oeil[1]) / (2 * Math.PI) + 1) % 1) * N, j0 = Math.floor(j), a0 = Math.floor(a), f = j - j0, h = a - a0, l = (o: number, w: number) => v(Math.min(L - 1, j0 + o), (a0 + w) % N, 0); return (l(0, 0) * (1 - f) + l(1, 0) * f) * (1 - h) + (l(0, 1) * (1 - f) + l(1, 1) * f) * h; };
    for (let k = 0; k < 60; k++) {
      const q = 100 * 120 ** alea(), a = alea() * 2 * Math.PI, x = oeil[0] + Math.sin(a) * q, y = oeil[1] + Math.cos(a) * q, z = p.altitude(x, y); if (z === null) continue;
      // La droite de l'œil au point, dans un repère où le sol s'abaisse comme le carré de la distance.
      const but = z - COURBURE * q * q; let cache = -1e9; for (let t = 2; t < q - 4; t += 2) { const h = p.altitude(oeil[0] + Math.sin(a) * t, oeil[1] + Math.cos(a) * t)! - COURBURE * t * t; cache = Math.max(cache, h - (oeil[2] + ((but - oeil[2]) * t) / q)); }
      const m = gpu(x, y), vu = cache < 0; if (vu) vus++; if (vu === m > 0) pareil++; else if (Math.abs(m) < 3 || Math.abs(cache) < 1) bord++; else faux.push({ distance: Math.round(q), gpu: arrondi(m), cpu: arrondi(-cache) });
    }
    vues.push({ oeil: oeil.map((q) => arrondi(q)), points: 60, vus, pareil, bord, faux });
  }
  p.regard = null; b.regler('fixe', fixe); r.vue = vues;

  // ---- les heures : 25 points, contre le compte des instants
  b.regler('calque', 'ensoleillement'); await attendre(2500); const h = await relire(d, p.soleil.heures[0], 1), jour = course(Math.round((declinaison(...s.aspect.soleil, lat) / RAD) * 2) / 2 * RAD, lat, s.niveau === 2 ? 10 : 15), eH: number[] = [];
  for (let k = 0; k < 25; k++) { const [x, y] = point(2200), i = Math.round((x - g.x0) / g.pas), j = Math.round((y - g.y0) / g.pas); eH.push(Math.abs(h(i, j, 0) - jour.reduce((q, t) => q + (p.auSoleil(g.x0 + i * g.pas, g.y0 + j * g.pas, t.az, t.haut) ? t.heures : 0), 0))); }
  r.heures = { instants: jour.length, 'écart (h)': stat(eH) }; b.regler('calque', calque);

  // ---- le quadrillage et le nord
  const eU: number[] = []; for (let k = 0; k < 200; k++) { const [x, y] = point(15000), [lo, la] = toWgs84(x, y), e = utm(lo, la, p.fuseau), q = p.utmApproche(x, y); eU.push(Math.hypot(e[0] - q[0], e[1] - q[1])); }
  const n = toL93(lon, lat + 0.001); r.grille = { fuseau: p.fuseau, attendu: fuseauDe(lon), 'polynôme UTM (m, à 15 km)': stat(eU), 'convergence (°)': arrondi(conv, 3), 'nord mesuré (°)': arrondi(Math.atan2(n[0] - c[0], n[1] - c[1]) / RAD, 3), utm: utm(-0.1472, 42.7739, 30).map((q) => arrondi(q, 2)) };
  return r;
}

/** Coût GPU (ms) d'une chose, par répétition jusqu'à ce que la file soit vide. */
export async function mesurer(s: Scene, b: BranchePro, fois = 40) {
  const d = s.moteur.device, p = b.planche, o: Record<string, number> = {}, w = s.moteur.canvas.width, h = s.moteur.canvas.height;
  const chrono = async (nom: string, f: (e: GPUCommandEncoder, k: number) => void) => { for (const tour of [0, 1]) { await d.queue.onSubmittedWorkDone(); const t = performance.now(); for (let k = 0; k < fois; k++) { const e = d.createCommandEncoder(); p.soleil.debut(); f(e, k); d.queue.submit([e.finish()]); } await d.queue.onSubmittedWorkDone(); if (tour) o[nom] = arrondi((performance.now() - t) / fois, 2)!; } };
  await chrono('ombres d’un instant', (e, k) => p.soleil.eclairer(e, 200 + k, 30));
  const r = p.viser()!; await chrono('vue', (e, k) => p.vue.viser(e, r[0] + k, r[1], r[2] + 2));
  await chrono('pente et creux, étage entier', (e) => { p.fin.salir(); p.fin.preparer(e); });
  const image = (s.moteur as unknown as { image: () => void }).image;
  for (const c of ['aucun', 'pentes', 'exposition', 'altitude', 'visible', 'ensoleillement']) { b.regler('calque', c); await attendre(c === 'ensoleillement' ? 2500 : 150); for (const tour of [0, 1]) { await d.queue.onSubmittedWorkDone(); const t = performance.now(); for (let k = 0; k < fois; k++) image(); await d.queue.onSubmittedWorkDone(); if (tour) o[`image, ${c}`] = arrondi((performance.now() - t) / fois, 2)!; } }
  b.regler('calque', 'aucun'); return { pixels: `${w} × ${h}`, ...o };
}
