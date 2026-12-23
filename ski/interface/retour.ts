// Le bouton Retour du téléphone (et le geste) remonte d'un écran au lieu de quitter l'application : une page suivante
// attend dans l'historique tant qu'il y a quelque chose à refermer. Une web view en profite par `webView.goBack()`.

/** `ouvert` : y a-t-il quelque chose à refermer ? `reculer` : le refermer. À rappeler (`suivre`) quand la réponse a pu changer. */
export function creerRetour(ouvert: () => boolean, reculer: () => void): { suivre(): void } {
  // `history.state` survit au rechargement : la garde d'avant sert encore.
  let garde = !!(history.state as { ski?: boolean } | null)?.ski, seul = false, prevu = false;
  const suivre = () => {
    if (prevu) return; prevu = true;
    // Un écran remplacé par un autre passe par « rien d'ouvert » : on ne juge qu'une fois la page posée.
    setTimeout(() => {
      prevu = false; if (seul || ouvert() === garde) return;
      if (!garde) { garde = true; history.pushState({ ski: true }, '', location.href); } else { garde = false; seul = true; adresse = location.href; history.back(); }
    });
  };
  let adresse = '';
  addEventListener('popstate', () => {
    // Reculé par nous, l'écran étant déjà refermé : l'adresse (la station) reste celle d'aujourd'hui.
    if (seul) { seul = false; if (location.href !== adresse) history.replaceState(history.state, '', adresse); suivre(); return; }
    if ((history.state as { ski?: boolean } | null)?.ski) { garde = true; suivre(); return; }
    if (!garde) return;
    garde = false; if (ouvert()) reculer(); suivre();
  });
  return { suivre };
}
