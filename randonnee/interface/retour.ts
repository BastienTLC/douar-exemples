// Le bouton Retour du téléphone (et le geste) referme l'écran ouvert au lieu de quitter l'application : une page
// d'avance attend dans l'historique tant qu'il y a quelque chose à refermer.
type EtatPage = { randonnee?: boolean } | null;

/** `ouvert` : y a-t-il quelque chose à refermer ? `reculer` : le refermer. Appeler `suivre` quand la réponse a pu changer. */
export function creerRetour(ouvert: () => boolean, reculer: () => void): { suivre(): void } {
  // `history.state` survit au rechargement : la page d'avance d'avant sert encore.
  let avance = !!(history.state as EtatPage)?.randonnee, seul = false, prevu = false, adresse = '';
  const suivre = () => {
    if (prevu) return; prevu = true;
    // Un écran remplacé par un autre passe par « rien d'ouvert » : on ne juge qu'une fois la page posée.
    setTimeout(() => {
      prevu = false; if (seul || ouvert() === avance) return;
      if (!avance) { avance = true; history.pushState({ randonnee: true }, '', location.href); } else { avance = false; seul = true; adresse = location.href; history.back(); }
    });
  };
  addEventListener('popstate', () => {
    if (seul) { seul = false; if (location.href !== adresse) history.replaceState(history.state, '', adresse); suivre(); return; }
    if ((history.state as EtatPage)?.randonnee) { avance = true; suivre(); return; }
    if (!avance) return;
    avance = false; if (ouvert()) reculer(); suivre();
  });
  return { suivre };
}
