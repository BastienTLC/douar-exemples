// Installer l'application sur l'écran d'accueil du téléphone, sans passer par un store.
//   - Android et ordinateur (Chrome, Edge, Samsung Internet) : le navigateur prévient quand c'est possible, un appui suffit ;
//   - iPhone et iPad : aucune page n'a le droit de le lancer, le bouton mène aux gestes à faire (`vues/installer.ts`) ;
//   - application déjà ouverte depuis son icône, page affichée dans un cadre, autre navigateur : pas de bouton.
import { h, picto } from './dom';

/** Chrome et ses cousins ; absent des types du DOM, car hors norme. */
interface Invitation extends Event { prompt(): Promise<unknown> }

const installee = () => matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || (navigator as { standalone?: boolean }).standalone === true;
// Un iPad se présente comme un Mac, mais il a un écran tactile. Les navigateurs internes des réseaux sociaux n'ont ni
// « Safari » dans leur nom ni « Sur l'écran d'accueil » dans leur menu.
const apple = () => (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1)) && navigator.userAgent.includes('Safari/');

/** Le bouton, caché tant que l'installation n'est pas possible. `gestes` : montrer comment faire sur un appareil Apple. */
export function creerInstallation(gestes: () => void): HTMLButtonElement {
  let invitation: Invitation | null = null;
  const bouton = h('button.bouton.bouton--installer', { 'aria-label': 'Installer l’application', onclick: () => {
    if (!invitation) { gestes(); return; }
    // Une invitation ne sert qu'une fois ; après un refus, le navigateur en redonne une quand il le veut bien.
    const i = invitation; invitation = null; juger(); i.prompt().catch(() => {});
  } }, picto('export'), 'Installer');
  const juger = () => { bouton.hidden = window.parent !== window || installee() || !(invitation || apple()); };
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); invitation = e as Invitation; juger(); });
  addEventListener('appinstalled', () => { invitation = null; juger(); });
  juger(); return bouton;
}
