// Écrire un GPX 1.1 (que relisent montres, téléphones et sites), et le donner : feuille de partage ou téléchargement.
import { toWgs84 } from '@parcelx/douar';
import type { Mesure, Parcours } from '../types';

/** Échappé, et sans les caractères de contrôle que XML 1.0 interdit même échappés. */
const xml = (t: string) => t.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function gpx(p: Parcours, m?: Mesure, depart?: Date): string {
  const t0 = depart && m && m.temps.length === p.ligne.length / 3 ? depart.getTime() : NaN, date = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
  const pt = (nom: string, x: number, y: number, z: number, dedans: string) => { const [lon, lat] = toWgs84(x, y); return `<${nom} lat="${lat.toFixed(7)}" lon="${lon.toFixed(7)}">${Number.isFinite(z) ? `<ele>${z.toFixed(1)}</ele>` : ''}${dedans}</${nom}>`; };
  const o = ['<?xml version="1.0" encoding="UTF-8"?>', '<gpx version="1.1" creator="Randonnée, un exemple Douar" xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">'];
  o.push(`<metadata><name>${xml(p.nom)}</name><time>${date(Number.isFinite(p.creeLe) ? p.creeLe : Date.now())}</time></metadata>`);
  for (const r of p.reperes) o.push(pt('wpt', ...r.point, `<name>${xml(r.nom)}</name>`));
  o.push(`<trk><name>${xml(p.nom)}</name>${t0 === t0 ? '<desc>Heures estimées au rythme choisi, sans pause.</desc>' : ''}<trkseg>`);
  for (let i = 0, l = p.ligne; i < l.length; i += 3) o.push(pt('trkpt', l[i], l[i + 1], l[i + 2], t0 === t0 ? `<time>${date(t0 + 1000 * m!.temps[i / 3])}</time>` : ''));
  o.push('</trkseg></trk>', '</gpx>', ''); return o.join('\n');
}

export async function exporter(p: Parcours, m?: Mesure): Promise<void> {
  const nom = `${p.nom.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).toLowerCase() || 'parcours'}.gpx`, contenu = gpx(p, m);
  // La feuille de partage sur un téléphone ; sur un ordinateur, un fichier téléchargé est ce qu'on attend.
  if (matchMedia('(pointer: coarse)').matches && typeof navigator.canShare === 'function') {
    const f = new File([contenu], nom, { type: 'application/gpx+xml' });
    if (navigator.canShare({ files: [f] })) try { await navigator.share({ files: [f], title: p.nom }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(new Blob([contenu], { type: 'application/gpx+xml' })), a = document.createElement('a');
  a.href = url; a.download = nom; a.style.display = 'none'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
