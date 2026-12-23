// La journée de ski : ce qu'on a descendu, à quelle allure, et la trace à garder (GPX).
//
// Tout reste sur le téléphone, écrit au fil de l'eau dans `localStorage` par paquets de 200 points : fermer la page,
// perdre la batterie ou recharger ne coûte que les dernières secondes. Les chiffres se veulent honnêtes : une distance
// ne compte que si l'on a vraiment bougé, un dénivelé qu'au-delà du bruit, une vitesse que si elle a tenu 4 secondes.

import { toWgs84 } from '@parcelx/douar';
import type { Position, Sortie, Station } from '../types';

const CLE = 'ski.sortie', PAQUET = 200, REPRISE = 14 * 3600e3;
/** Mètres de dénivelé sous lesquels une altitude n'est que du bruit ; mètres descendus d'affilée qui font une descente. */
const BRUIT_Z = 4, DESCENTE = 40;
const TENUE = 4000, TROU = 60000, CORDE = 15;
interface Etat { sortie: Sortie; station: string; nom: string; paquets: number; /** x, y, z ×10, secondes depuis le début, à la suite */ points: number[] }

const ecrire = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const lire = <T>(k: string): T | null => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') as T | null; } catch { return null; } };

export class Enregistreur {
  private avant: { x: number; y: number; z: number | null; t: number } | null = null; private dernier: Position | null = null;
  private zRef: number | null = null; private corde: { x: number; y: number; t: number } | null = null; private chute = 0; private comptee = false; private vitesses: { t: number; v: number }[] = []; private sauve = 0;
  private constructor(private e: Etat, private couleurDe: (i: number) => number) {}

  static commencer(station: Station, instant = Date.now()): Enregistreur {
    effacer();
    const r = new Enregistreur({ sortie: { debut: instant, fin: null, distance: 0, denivele: 0, vitesseMax: 0, descentes: 0, tempsSki: 0, tempsRemontee: 0, parCouleur: [0, 0, 0, 0, 0] }, station: station.slug, nom: station.nom, paquets: 0, points: [] }, (i) => station.pistes[i]?.couleur ?? -1);
    r.garder(); return r;
  }
  /** La sortie laissée ouverte (page fermée, téléphone éteint) dans cette station ; null sinon. */
  static reprendre(station: Station, instant = Date.now()): Enregistreur | null {
    const e = lire<Etat>(CLE); if (!e || e.sortie.fin !== null || e.station !== station.slug || instant - (e.sortie.debut + 1000 * (e.points[e.points.length - 1] ?? 0)) > REPRISE) return null;
    return new Enregistreur(e, (i) => station.pistes[i]?.couleur ?? -1);
  }

  get sortie(): Sortie { return { ...this.e.sortie, parCouleur: [...this.e.sortie.parCouleur] }; }

  ajouter(p: Position): Sortie {
    const s = this.e.sortie, a = this.avant, t = p.instant; if (s.fin !== null || (a && t <= a.t)) return this.sortie;
    const dt = a ? (t - a.t) / 1000 : 0, d = a ? Math.hypot(p.point[0] - a.x, p.point[1] - a.y) : 0, trou = !a || dt * 1000 > TROU, monte = p.sur?.sorte === 'remontee';
    if (!trou && monte) s.tempsRemontee += dt;
    // Distance et temps à skis : de 15 m en 15 m. Point à point, le tremblement du GPS ajouterait un quart de la distance à petite vitesse ; et
    // 15 m en plus de 20 s, c'est une position qui dérive à l'arrêt.
    const c = this.corde; if (!c || trou || monte) this.corde = { x: p.point[0], y: p.point[1], t };
    else { const l = Math.hypot(p.point[0] - c.x, p.point[1] - c.y); if (l >= CORDE) { if (p.vitesse > 0.7 && l / (t - c.t) > 0.8e-3) { s.distance += l; s.tempsSki += (t - c.t) / 1000; const k = p.sur ? this.couleurDe(p.sur.i) : -1; if (k >= 0) s.parCouleur[k] += l; } c.x = p.point[0]; c.y = p.point[1]; c.t = t; } }
    // Dénivelé : l'altitude doit bouger de plus que le bruit. Une descente finit quand on remonte.
    if (p.z !== null) {
      // Passer d'une trace à sa voisine change l'altitude d'un coup : ce n'est pas du ski.
      if (this.zRef === null || trou || (a && a.z !== null && Math.abs(p.z - a.z) > 3 + d)) this.zRef = p.z;
      const dz = this.zRef - p.z;
      if (Math.abs(dz) > BRUIT_Z) { this.zRef = p.z; if (dz > 0 && !monte) { s.denivele += dz; this.chute += dz; if (this.chute > DESCENTE && !this.comptee) { s.descentes++; this.comptee = true; } } else if (dz < 0 && (monte || dz < -12)) { this.chute = 0; this.comptee = false; } }
    }
    if (monte) { this.chute = 0; this.comptee = false; this.vitesses.length = 0; }
    // La plus haute vitesse TENUE : la plus basse des 4 dernières secondes.
    else { const V = this.vitesses; if (trou || dt > 3) V.length = 0; V.push({ t, v: p.vitesse }); while (V.length > 1 && t - V[1].t >= TENUE) V.shift(); if (t - V[0].t >= TENUE) s.vitesseMax = Math.max(s.vitesseMax, V.reduce((m, v) => Math.min(m, v.v), Infinity)); }
    this.avant = { x: p.point[0], y: p.point[1], z: p.z, t };
    // La trace : un point tous les 8 m ou 15 s.
    const P = this.e.points, q = this.dernier; if (!q || Math.hypot(p.point[0] - q.point[0], p.point[1] - q.point[1]) > 8 || t - q.instant > 15000) {
      this.dernier = p; P.push(Math.round(p.point[0] * 10), Math.round(p.point[1] * 10), p.z === null ? -9999 : Math.round(p.z * 10), Math.round((t - s.debut) / 1000));
      if (P.length >= PAQUET * 4) { if (ecrire(`${CLE}.${this.e.paquets}`, P)) { this.e.paquets++; this.e.points = []; } this.garder(); }
    }
    if (t - this.sauve > 10000) { this.sauve = t; this.garder(); }
    return this.sortie;
  }
  /** À appeler aussi quand la page se cache (`pagehide`). */
  garder() { ecrire(CLE, this.e); }
  finir(instant = Date.now()): Sortie { this.e.sortie.fin ??= Math.max(this.e.sortie.debut, instant); this.garder(); return this.sortie; }

  /** GPX 1.1 : positions, altitudes, heures ; un trou de plus d'une minute ouvre un nouveau segment. */
  gpx(): string {
    const s = this.e.sortie, texte = (v: string) => v.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`), iso = (t: number) => new Date(t).toISOString().replace(/\.\d+Z$/, 'Z'), o: string[] = [];
    const P: number[] = []; for (let i = 0; i < this.e.paquets; i++) for (const v of lire<number[]>(`${CLE}.${i}`) ?? []) P.push(v); for (const v of this.e.points) P.push(v);
    let t0 = -Infinity;
    for (let i = 0; i < P.length; i += 4) {
      const t = P[i + 3], [lon, lat] = toWgs84(P[i] / 10, P[i + 1] / 10); if (i && t - t0 > TROU / 1000) o.push('</trkseg><trkseg>'); t0 = t;
      o.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}">${P[i + 2] === -9999 ? '' : `<ele>${(P[i + 2] / 10).toFixed(1)}</ele>`}<time>${iso(s.debut + t * 1000)}</time></trkpt>`);
    }
    const nom = texte(`Ski à ${this.e.nom}`);
    return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Ski · Douar" xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">\n<metadata><name>${nom}</name><time>${iso(s.debut)}</time></metadata>\n<trk><name>${nom}</name><trkseg>\n${o.join('\n')}\n</trkseg></trk>\n</gpx>\n`;
  }
  /** Le GPX par la feuille de partage du téléphone, sinon en téléchargement. À appeler depuis un geste. */
  async exporter(): Promise<void> {
    const nom = `ski-${this.e.station}-${new Date(this.e.sortie.debut).toISOString().slice(0, 10)}.gpx`, f = new File([this.gpx()], nom, { type: 'application/gpx+xml' });
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [f] })) try { await navigator.share({ files: [f] }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = nom; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
}
/** Oublier la sortie gardée sur le téléphone. */
export function effacer() { try { const n = lire<Etat>(CLE)?.paquets ?? 0; for (let i = 0; i < n; i++) localStorage.removeItem(`${CLE}.${i}`); localStorage.removeItem(CLE); } catch { /* stockage fermé */ } }
