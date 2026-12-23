// La sortie du jour (chiffres, GPX) et les états du GPS, dits avec ce qu'on peut faire ensuite.
import { COULEURS } from '../../types';
import { TEINTES } from '../balise';
import type { Contexte, Vue } from '../contexte';
import { distance, duree, entier, h, kmh, metres, picto } from '../dom';

export function sortie(c: Contexte): Vue {
  const { sortie: s, gps } = c.etat, marche = !!s && !s.fin, chiffre = (v: string, nom: string) => h('div', null, h('dt', null, nom), h('dd', null, v));
  const total = s ? s.parCouleur.reduce((a, b) => a + b, 0) : 0, barre = h('span.repartition', { role: 'img', 'aria-label': s ? s.parCouleur.map((m, i) => `${COULEURS[i]} ${distance(m)}`).join(', ') : '' });
  s?.parCouleur.forEach((m, i) => { if (m > 0) { const e = h('i', { 'data-couleur': TEINTES[i] }); e.style.flexGrow = String(m); barre.append(e); } });
  const heure = (t: number) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  return { titre: 'Ma sortie', sous: s ? (marche ? `depuis ${heure(s.debut)}` : `de ${heure(s.debut)} à ${heure(s.fin!)}`) : 'Mesurée par le GPS, gardée sur ce téléphone', cran: 1, corps: [
    h('div.deux', null, h(marche ? 'button.bouton' : 'button.bouton.fort', { onclick: () => { if (!marche && gps !== 'actif') c.allumerGps(); c.actions.sortie(!marche); } }, picto(marche ? 'arret' : 'lecture'), marche ? 'Terminer' : s ? 'Nouvelle sortie' : 'Démarrer'), s && h('button.bouton', { onclick: () => c.actions.exporterSortie() }, picto('export'), 'Export GPX')),
    ...(s ? [h('dl.chiffres.chiffres--trois', null, chiffre(distance(s.distance), 'à skis'), chiffre(`−${metres(s.denivele)}`, 'descendus'), chiffre(entier(s.descentes), s.descentes > 1 ? 'descentes' : 'descente'), chiffre(kmh(s.vitesseMax * 3.6), 'au plus vite'), chiffre(duree(s.tempsSki), 'de ski'), chiffre(duree(s.tempsRemontee), 'en remontée')), ...(total > 0 ? [barre] : [])] : [h('p.aide', null, 'Distance, dénivelé, vitesse et couleurs descendues. L’écran doit rester allumé : un site ne lit pas le GPS en veille.')]),
    h('label.bascule', null, h('span', null, 'GPS', h('small', null, { eteint: 'éteint', cherche: 'recherche en cours', actif: 'position trouvée', refuse: 'refusé', absent: 'introuvable', loin: 'loin de la station' }[gps])), h('input', { type: 'checkbox', role: 'switch', checked: gps === 'actif' || gps === 'cherche' || gps === 'loin', onchange: (e: Event) => { if ((e.target as HTMLInputElement).checked) c.allumerGps(); else { c.actions.suivre(false); c.actions.gps(false); } } })),
  ] };
}

export function gps(c: Contexte): Vue {
  const { gps: g, station: s, position: p } = c.etat, nom = s?.nom ?? 'la station';
  const reessayer = h('button.bouton.fort', { onclick: () => c.allumerGps() }, 'Réessayer'), visiter = h(g === 'loin' ? 'button.bouton.fort' : 'button.bouton', { onclick: () => c.base(1) }, 'Visiter d’ici'), cadre = window !== window.parent;
  if (g === 'loin') { const km = s && p ? Math.hypot(Math.max(s.x0 - p.brute[0], 0, p.brute[0] - s.x0 - s.largeur), Math.max(s.y0 - p.brute[1], 0, p.brute[1] - s.y0 - s.hauteur)) : 0;
    return { titre: 'Vous êtes loin des pistes', sous: km > 500 ? `à ${distance(km)} de ${nom}` : '', cran: 1, corps: [h('p.phrase', null, `Le suivi se fera tout seul une fois à ${nom}. D’ici, choisissez une piste et descendez-la à l’écran.`), h('div.deux', null, visiter)] }; }
  if (g === 'refuse') return { titre: 'Position refusée', sous: 'Le navigateur ne la donne pas', cran: 1, corps: [h('p.phrase', null, cadre ? 'Dans cette page, la position peut être bloquée. Ouvrez l’application seule, puis acceptez la localisation.' : 'Autorisez la localisation de ce site dans les réglages du navigateur, puis réessayez. Votre position reste sur ce téléphone.'), h('div.deux', null, cadre ? h('a.bouton.fort', { href: location.href, target: '_blank', rel: 'noopener' }, picto('dehors'), 'Ouvrir seule') : reessayer, visiter)] };
  if (g === 'absent') return { titre: 'Pas de signal GPS', sous: 'Position introuvable', cran: 1, corps: [h('p.phrase', null, 'Sortez du bâtiment ou de la cabine, dégagez le téléphone, puis réessayez. Un ordinateur n’a souvent pas de GPS.'), h('div.deux', null, reessayer, visiter)] };
  return { titre: g === 'actif' ? 'Position trouvée' : g === 'cherche' ? 'Recherche de votre position…' : 'GPS éteint', sous: g === 'cherche' ? 'Quelques secondes à ciel ouvert' : '', cran: 0, corps: [h('div.deux', null, g === 'eteint' ? reessayer : visiter)] };
}
