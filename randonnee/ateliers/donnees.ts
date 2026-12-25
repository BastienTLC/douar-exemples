// Atelier : les données seules, sans carte. Chercher, choisir un massif, lire une fiche, compter, peser.
import { creerDonnees } from '../donnees';
import type { Itineraire, Lieu, Massif } from '../types';

const D = creerDonnees(), $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const km = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toLocaleString('fr', { maximumFractionDigits: m < 1e5 ? 1 : 0 })} km`);
const drapeau = (n: string, v: boolean | null) => (v === null ? '' : v ? n : `sans ${n}`);
function ligne(titre: string, droite: string, detail: string, quoi: () => void) {
  const li = document.createElement('li'), b = document.createElement('button'), n = document.createElement('b'), s = document.createElement('small');
  b.textContent = titre; b.onclick = quoi; n.className = 'n'; n.textContent = droite; s.textContent = detail; li.append(b, n, s); return li;
}
const lieu = (l: Lieu) => ligne(l.nom, Number.isFinite(l.z) ? `${Math.round(l.z)} m` : 'altitude inconnue', [l.genre, l.etat, l.places >= 0 && (l.famille === 'refuge' || l.famille === 'abri') ? `${l.places} places` : '', drapeau('poêle', l.poele), drapeau('eau', l.eau), drapeau('matelas', l.matelas), l.source].filter(Boolean).join(' · '), () => void fiche(l));
async function fiche(l: Lieu) { const f = await D.fiche(l); $('fiche').textContent = `${l.nom} (${l.id})\n` + (f ? Object.entries(f).filter(([, v]) => v).map(([k, v]) => `${k} : ${v}`).join('\n\n') : 'rien'); }
async function itineraire(i: Itineraire) { const t = await D.itineraire(i.id); $('fiche').textContent = `${i.ref} ${i.nom} (${i.id})\n${km(i.longueur)}, ${t.morceaux.length} morceaux, ${t.trous} trous de plus de 200 m\nbalisage : ${i.balisage || 'inconnu'}`; await plan(i.emprise, t.morceaux); }
async function plan(e: Itineraire['emprise'], devant: Float64Array[] = []) {
  const c = $<HTMLCanvasElement>('plan'), g = c.getContext('2d')!, k = Math.min(c.width / (e[2] - e[0]), c.height / (e[3] - e[1])) * 0.96, ox = (c.width - k * (e[2] - e[0])) / 2, oy = (c.height - k * (e[3] - e[1])) / 2;
  const trait = (L: Float64Array, coul: string, w: number) => { g.strokeStyle = coul; g.lineWidth = w; g.beginPath(); for (let i = 0; i < L.length; i += 3) g.lineTo(ox + (L[i] - e[0]) * k, c.height - oy - (L[i + 1] - e[1]) * k); g.stroke(); };
  g.clearRect(0, 0, c.width, c.height); g.lineJoin = 'round';
  for (const { itineraire: i, ligne: L } of await D.reseau(e)) trait(L, i.reseau === 'national' ? '#d98880' : i.reseau === 'regional' ? '#dcb65c' : '#a9b7c9', 2);
  devant.forEach((L, i) => trait(L, i % 2 ? '#1d5bd6' : '#a3123f', 4));
}
async function ouvrir(m: Massif) {
  const t = performance.now(), avant = poids(), l = await D.dans(m.emprise), ms = performance.now() - t, abris = l.filter((a) => a.famille === 'refuge' || a.famille === 'abri');
  $('titre').textContent = `${m.nom} : ${abris.length} toits dans l’emprise, ${m.abris} dans le massif`; $('etat').textContent = `${l.length} lieux en ${ms.toFixed(0)} ms, ${Math.round((poids() - avant) / 1000)} ko reçus`;
  $('liste').replaceChildren(...abris.sort((a, b) => (b.z || 0) - (a.z || 0)).slice(0, 80).map(lieu));
  const c = new Map<string, number>(); for (const a of l) { const k = `${a.genre} · ${a.source}`; c.set(k, (c.get(k) ?? 0) + 1); }
  $('comptes').innerHTML = [...c].sort((a, b) => b[1] - a[1]).map(([k, n]) => `<tr><td>${k}</td><td>${n}</td></tr>`).join(''); await plan(m.emprise);
}
const poids = () => performance.getEntriesByType('resource').reduce((s, r) => s + ((r as PerformanceResourceTiming).name.includes('/fichiers/') ? (r as PerformanceResourceTiming).encodedBodySize : 0), 0);
let tour = 0;
$<HTMLInputElement>('q').oninput = async (e) => {
  const q = (e.target as HTMLInputElement).value, n = ++tour, t = performance.now(), r = await D.chercher(q); if (n !== tour) return;
  $('titre').textContent = `${r.length} réponses`; $('etat').textContent = `${(performance.now() - t).toFixed(0)} ms`;
  $('liste').replaceChildren(...r.map((x) => x.sorte === 'lieu' ? lieu(x.lieu) : x.sorte === 'massif' ? ligne(x.massif.nom, `${x.massif.abris} toits`, 'massif', () => void ouvrir(x.massif)) : ligne(`${x.itineraire.ref} ${x.itineraire.nom === x.itineraire.ref ? '' : x.itineraire.nom}`, km(x.itineraire.longueur), `${x.itineraire.reseau} · ${x.itineraire.balisage || 'balisage inconnu'}`, () => void itineraire(x.itineraire))));
};
const ms = await D.massifs(), s = $<HTMLSelectElement>('massif'); s.append(...ms.map((m) => new Option(`${m.nom} (${m.abris})`, m.id))); s.onchange = () => void ouvrir(ms.find((m) => m.id === s.value)!);
$('sources').textContent = D.credits.map((c) => `${c.nom}\n${c.licence}, relevé le ${c.date}\n${c.url}`).join('\n\n');
const premier = ms.find((m) => m.nom === 'Bigorre') ?? ms[0]; s.value = premier.id; await ouvrir(premier); Object.assign(window, { D, pret: true });
