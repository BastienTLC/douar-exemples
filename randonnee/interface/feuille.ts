// La feuille du bas, à trois crans : en-tête, moitié, pleine. Tant que le doigt est posé elle EST le doigt (transform
// écrit directement, aucune transition) ; au lâcher, un ressort part de sa vitesse vers le cran où l'élan la mène, et
// on peut la rattraper en vol. Ce qui flotte au-dessus d'elle (boutons, compteur) suit la même valeur.
//
// Le contenu et la feuille se partagent le même geste vertical : on n'intercepte `touchmove` que si le geste est
// vertical ET que la feuille doit bouger. Sinon le navigateur fait défiler, avec son propre élan.
// En paysage et sur ordinateur, la même boîte devient un panneau à gauche : ouvert ou replié, sans geste.
// Ce qui porte `data-glisse` (profil, glissières) garde ses gestes horizontaux.
import { h } from './dom';
import { picto } from './pictos';

export type Cran = 0 | 1 | 2;
const calme = matchMedia('(prefers-reduced-motion: reduce)');
/** Panneau à gauche au lieu de la feuille. */
export const large = matchMedia('(min-width: 700px), (orientation: landscape) and (max-height: 500px)');
/** Assez de place pour un profil en bas de la carte. */
export const bureau = matchMedia('(min-width: 1000px) and (min-height: 560px)');
/** Où finirait un défilement lancé à cette vitesse (px/s). */
const elan = (v: number) => (v / 1000) * (0.996 / (1 - 0.996));

export class Feuille {
  readonly entete = h('header.feuille__entete');
  readonly corps = h('div.feuille__corps', { id: 'feuille-corps' });
  private dedans = h('div.feuille__dedans');
  private poignee = h('button.feuille__poignee', { 'aria-controls': 'feuille-corps', onclick: () => this.basculer() }, h('i'), picto('bas'));
  readonly racine = h('section.feuille', { 'aria-label': 'Panneau' }, this.poignee, this.entete, this.corps);
  cran: Cran = 1;
  /** La hauteur couverte en bas de l'écran a changé et la feuille est posée. */
  surPose?: () => void;
  private y = 0; private v = 0; private cible = 0; private hauteur = 0; private crans: [number, number, number] = [0, 0, 0];
  private image = 0; private avant = 0; private amorti = 1; private bruit = 0;

  constructor(private flottants: HTMLElement[]) {
    this.corps.append(this.dedans);
    new ResizeObserver(() => this.mesurer()).observe(this.dedans);
    new ResizeObserver(() => this.mesurer()).observe(this.entete);
    addEventListener('resize', () => this.mesurer()); large.addEventListener('change', () => this.mesurer(true));
    this.toucher(); this.souris();
    // Au clavier ou au lecteur d'écran, un bouton sous le bord fait monter la feuille au lieu de rester caché.
    this.corps.addEventListener('focusin', (e) => { if (!large.matches && this.cran === 1 && (e.target as Element).matches(':focus-visible') && (e.target as Element).getBoundingClientRect().bottom > innerHeight - 8) this.aller(2); });
    this.corps.addEventListener('wheel', (e) => { if (!large.matches && this.cran < 2 && e.deltaY > 0) this.aller(2); }, { passive: true });
  }
  remplir(...n: Node[]) { this.dedans.replaceChildren(...n); this.corps.scrollTop = 0; }
  /** Pixels couverts en bas de l'écran, une fois posée. */
  get couvert() { return large.matches ? 0 : this.hauteur - this.crans[this.cran]; }
  aller(c: Cran, vitesse = 0) {
    this.cran = c; const ouvert = c > 0;
    this.racine.dataset.cran = String(c); this.corps.inert = !ouvert;
    this.poignee.setAttribute('aria-expanded', String(ouvert)); this.poignee.setAttribute('aria-label', !ouvert ? 'Ouvrir le panneau' : large.matches || c === 2 ? 'Réduire le panneau' : 'Agrandir le panneau');
    if (large.matches) { this.racine.style.transform = ''; for (const f of this.flottants) { f.style.transform = ''; f.style.opacity = ''; f.inert = false; } this.surPose?.(); return; }
    this.cible = this.crans[c]; this.amorti = vitesse ? 0.84 : 1; if (vitesse) this.v = vitesse;
    if (calme.matches || !this.hauteur) { this.v = 0; this.poser(this.cible); this.surPose?.(); } else this.animer();
  }
  private basculer() { this.aller(this.cran === 0 ? 1 : large.matches ? 0 : this.cran === 1 ? 2 : 1); }
  private mesurer(net = false) {
    if (large.matches) { this.aller(this.cran === 0 ? 0 : 1); return; }
    const H = this.racine.offsetHeight, tete = this.corps.offsetTop, bord = parseFloat(getComputedStyle(this.racine).paddingBottom) || 0; if (!H) return;
    const plein = Math.min(H, tete + this.dedans.offsetHeight + bord), moitie = Math.min(plein, Math.max(tete + 60, Math.min(Math.round(innerHeight * 0.52), H - Math.max(...this.flottants.map((f) => f.offsetHeight)) - 14)));
    const neuf = !this.hauteur; this.hauteur = H; this.crans = [H - tete - bord, H - moitie, plein - moitie < 48 ? H - moitie : H - plein];
    if (neuf || net) { this.y = this.crans[this.cran]; this.v = 0; this.aller(this.cran); this.poser(this.y); } else if (!this.pris && this.cible !== this.crans[this.cran]) this.aller(this.cran);
  }
  private poser(y: number) {
    this.y = y; this.racine.style.transform = `translate3d(0,${y.toFixed(1)}px,0)`;
    // Les boutons montent avec la feuille jusqu'à mi-hauteur, puis s'effacent sous elle.
    const [bas, mi] = this.crans, monte = this.hauteur - Math.max(y, Math.min(mi, bas)), o = Math.max(0, Math.min(1, 1 - (mi - y) / 90));
    for (const f of this.flottants) { f.style.transform = `translate3d(0,${(-monte).toFixed(1)}px,0)`; f.style.opacity = o === 1 ? '' : o.toFixed(2); f.inert = o < 0.5; }
  }
  private animer() { if (!this.image) { this.avant = performance.now(); this.image = requestAnimationFrame(this.pas); } }
  private pas = (t: number) => {
    let dt = Math.min(0.05, Math.max(0.001, (t - this.avant) / 1000)); this.avant = t; const w = (2 * Math.PI) / 0.34, k = w * w, c = 2 * this.amorti * w;
    let y = this.y; for (; dt > 0; dt -= 0.004) { const d = Math.min(dt, 0.004); this.v += (-k * (y - this.cible) - c * this.v) * d; y += this.v * d; }
    if (Math.abs(this.v) < 8 && Math.abs(y - this.cible) < 0.4) { this.v = 0; this.image = 0; this.poser(this.cible); this.surPose?.(); return; }
    this.poser(y); this.image = requestAnimationFrame(this.pas);
  };
  private figer() { if (this.image) cancelAnimationFrame(this.image); this.image = 0; }

  // ---- le geste, commun au doigt et à la souris
  private pris = false; private prise = 0; private traces: [number, number][] = []; private lance = 0;
  private saisir(Y: number) { this.figer(); this.pris = true; this.v = 0; this.prise = Y - this.y; this.traces = [[performance.now(), Y]]; }
  private tirer(Y: number) {
    const t = performance.now(); this.traces.push([t, Y]); while (this.traces.length > 2 && t - this.traces[0][0] > 90) this.traces.shift();
    let y = Y - this.prise; const haut = this.crans[2], bas = this.crans[0];
    // Au-delà du cran plein, le surplus fait défiler le contenu : un seul geste ouvre puis lit.
    if (y < haut) { const reste = this.dedans.offsetHeight - this.corps.clientHeight; if (reste > 0) { this.corps.scrollTop = Math.min(reste, haut - y); y = haut; } else y = haut - mou(haut - y); }
    else { if (this.corps.scrollTop > 0 && this.y <= haut) this.corps.scrollTop = 0; if (y > bas) y = bas + mou(y - bas); }
    this.poser(y);
  }
  private lacher() {
    if (!this.pris) return; this.pris = false;
    const a = this.traces[0], b = this.traces[this.traces.length - 1], v = b[0] - a[0] > 8 && performance.now() - b[0] < 80 ? ((b[1] - a[1]) / (b[0] - a[0])) * 1000 : 0;
    if (this.y <= this.crans[2] + 0.5 && this.corps.scrollTop > 0) { this.cran = 2; this.aller(2); this.filer(-v); return; }
    const fin = this.y + elan(v); let c: Cran = 0; for (const i of [1, 2] as const) if (Math.abs(this.crans[i] - fin) < Math.abs(this.crans[c] - fin)) c = i;
    this.aller(c, v || 0.001);
  }
  /** L'élan rendu au contenu quand c'est nous qui l'avons fait défiler. */
  private filer(v: number) {
    if (calme.matches || Math.abs(v) < 60) return; let t0 = performance.now(), s = this.corps.scrollTop; const n = ++this.lance;
    const suite = (t: number) => { if (n !== this.lance) return; const dt = Math.min(0.05, (t - t0) / 1000); t0 = t; s += v * dt; v *= Math.exp(-dt * 3.2); this.corps.scrollTop = s; if (Math.abs(v) > 20) requestAnimationFrame(suite); };
    requestAnimationFrame(suite);
  }
  private toucher() {
    let x0 = 0, y0 = 0, etat: 'rien' | 'doute' | 'feuille' = 'rien', envol = false; const r = this.racine;
    r.addEventListener('touchstart', (e) => {
      this.lance++; if (large.matches || e.touches.length > 1) { if (etat === 'feuille') this.lacher(); etat = 'rien'; return; }
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; etat = 'doute'; envol = !!this.image; if (envol) this.figer();
    }, { passive: true });
    r.addEventListener('touchmove', (e) => {
      if (etat === 'rien') return; const { clientX: X, clientY: Y } = e.touches[0];
      if (etat === 'doute') {
        const dx = X - x0, dy = Y - y0; if (Math.hypot(dx, dy) < 4) return;
        const contenu = this.corps.contains(e.target as Node), defile = contenu && this.cran === 2 && (dy < 0 || this.corps.scrollTop > 0) && this.dedans.offsetHeight > this.corps.clientHeight;
        if (!envol && (Math.abs(dx) > Math.abs(dy) || defile || (e.target as Element).closest('input[type=range]'))) { etat = 'rien'; return; }
        etat = 'feuille'; this.saisir(Y);
      }
      if (e.cancelable) e.preventDefault(); this.tirer(Y);
    }, { passive: false });
    const fin = () => { if (etat === 'feuille') this.lacher(); else if (etat === 'doute' && envol) this.aller(this.cran); etat = 'rien'; };
    r.addEventListener('touchend', fin); r.addEventListener('touchcancel', fin);
  }
  private souris() {
    for (const z of [this.entete, this.poignee]) z.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || large.matches || e.button || (e.target as Element).closest('input,select,a,[data-glisse]')) return;
      const Y0 = e.clientY; this.bruit = 0; let actif = false;
      const bouge = (m: PointerEvent) => { if (!actif) { if (Math.abs(m.clientY - Y0) < 5) return; actif = true; this.bruit = 1; this.saisir(m.clientY); } this.tirer(m.clientY); };
      const fin = () => { removeEventListener('pointermove', bouge); if (actif) this.lacher(); setTimeout(() => { this.bruit = 0; }); };
      addEventListener('pointermove', bouge); addEventListener('pointerup', fin, { once: true });
    });
    // Un glissé qui se termine sur un bouton n'est pas un clic.
    this.racine.addEventListener('click', (e) => { if (this.bruit) { e.stopPropagation(); e.preventDefault(); } }, true);
  }
}
/** Résistance progressive au bord : de moins en moins suivi, jamais un mur. */
const mou = (d: number) => (d * 300 * 0.5) / (300 + 0.5 * d);
