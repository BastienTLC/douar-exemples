// Étape 1, suite : les relations de randonnée (et leurs parents, et leurs étapes), puis la géométrie des chemins retenus.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { choisir } from './choix-gr.mjs';

const FR = 'area["ISO3166-1"="FR"][admin_level=2]->.f;', TOUT = `(rel[route=hiking][network~"^(iwn|nwn|rwn)$"](area.f);rel[route=hiking][ref~"^ ?GR"](area.f);rel[route=hiking][name~"\\\\bGRP?\\\\b|^Tour d|Tour du|Grande Traversée|Haute Route",i](area.f);)`;
export function relations(brut) {
  const lire = (f) => JSON.parse(readFileSync(`${brut}/gr/${f}.json`, 'utf8')).elements, R = new Map(), ici = lire('relations');
  for (const x of [...ici, ...lire('parents'), ...lire('enfants')]) if (!R.has(x.id)) R.set(x.id, x);
  return { R, ici: new Set(ici.map((x) => x.id)) };
}
export default async function (overpass, brut, sansChemins = false) {
  await overpass('gr/relations.json', `[out:json][timeout:300];${FR}${TOUT};out body;`);
  await overpass('gr/parents.json', `[out:json][timeout:300];${FR}${TOUT}->.s;rel(br.s)->.p1;rel(br.p1)->.p2;rel(br.p2)->.p3;(.p1;.p2;.p3;);out body;`);
  if (!existsSync(`${brut}/gr/enfants.json`)) {
    const connus = new Map([...JSON.parse(readFileSync(`${brut}/gr/relations.json`)).elements, ...JSON.parse(readFileSync(`${brut}/gr/parents.json`)).elements].map((x) => [x.id, x])), neufs = [], absents = new Set();
    for (let tour = 0; tour < 6; tour++) {
      const m = new Set(); for (const x of connus.values()) for (const k of x.members ?? []) if (k.type === 'relation' && !connus.has(k.ref) && !absents.has(k.ref)) m.add(k.ref);
      if (!m.size) break;
      const j = await overpass(`gr/enfants-${tour}.json`, `[out:json][timeout:300];rel(id:${[...m].join()});out body;`);
      for (const x of j.elements) { connus.set(x.id, x); neufs.push(x); } for (const i of m) if (!connus.has(i)) absents.add(i);
    }
    writeFileSync(`${brut}/gr/enfants.json`, JSON.stringify({ elements: neufs }));
  }
  if (sansChemins) return;
  // On ne redemande que les chemins jamais vus : le choix peut changer sans tout reprendre.
  const vus = new Set(readdirSync(`${brut}/gr`).filter((f) => /^ids_/.test(f)).flatMap((f) => JSON.parse(readFileSync(`${brut}/gr/${f}`, 'utf8'))));
  const { R, ici } = relations(brut), ids = [...new Set(choisir(R, ici).flatMap((i) => [...i.chemins, ...i.aCote].map((c) => c.id)))].filter((i) => !vus.has(i)).sort((a, b) => a - b), n = 9000;
  console.log(ids.length, 'chemins à demander,', vus.size, 'déjà là');
  for (let i = 0; i < ids.length; i += n) {
    const l = ids.slice(i, i + n), nom = `${l[0]}_${l.at(-1)}`;
    await overpass(`gr/chemins_${nom}.json`, `[out:json][timeout:300][maxsize:1500000000];way(id:${l.join()});out skel geom qt;`);
    writeFileSync(`${brut}/gr/ids_${nom}.json`, JSON.stringify(l));
  }
}
