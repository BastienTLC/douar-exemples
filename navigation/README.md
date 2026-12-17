# Navigation

Un GPS de voiture sur la carte 3D Douar : un itinéraire calculé sur les routes de l'IGN, une flèche
qui le suit en simulant la conduite, la caméra derrière elle, la prochaine manœuvre en haut,
l'heure d'arrivée en bas. Le style de la carte est fait de réglages et de quatre shaders WGSL,
de jour comme de nuit.

- **Rouler** : la flèche part toute seule et enchaîne les lieux de la ville (Paris, Quimper, Lyon,
  Marseille ; `?ville=quimper`). Elle ralentit avant les virages et s'arrête à l'arrivée.
- **Aller ailleurs** : « Où allez-vous ? » (une adresse), ou un clic sur la carte : l'itinéraire
  est recalculé depuis la flèche.
- **Regarder** : glisser la carte reprend la caméra, « Recentrer » la rend à la conduite ; 2D / 3D,
  vue d'ensemble de l'itinéraire, vitesse de la simulation (×1, ×2, ×4), jour et nuit (`?nuit=1`).

## Le style, en shaders

`theme.ts` contient deux `MapStyle` (jour et nuit) : des réglages du SDK et un code WGSL par
couche, passés à `DouarMap.create({ style })` puis à `map.setStyle()`.

| couche | ce que fait le shader |
|---|---|
| `buildings` | une teinte par immeuble ; une fenêtre par étage tous les 2,6 à 3,4 m, lue sur le mur (`s.world`, `s.normal`, `s.height`), des vitrines au rez-de-chaussée, le verre qui reflète le ciel. La nuit, une fenêtre sur deux allumée, chacune de sa couleur |
| `roads` | chaussées blanches, chemins couleur sable, pistes cyclables vert d'eau ; la nuit, gris ardoise et lampadaires |
| `terrain` | un ombrage doux en montagne seulement |
| `post` | le liseré des routes, des chemins et des berges, et la silhouette des bâtiments : là où la classe change d'un pixel à l'autre (`sceneKind`, `sceneDepth`) ; le ciel (étoilé la nuit) et la brume de l'horizon |

Les fenêtres se fondent dans leur teinte moyenne quand elles font moins de trois pixels (`fwidth`) :
pas de moiré de loin. Les mêmes styles entrent dans le SDK sous les noms `navigation` et `nuit`
(`style: 'navigation'`). L'exemple demande le SDK 0.7 ou plus.

## Ce que l'exemple utilise de Douar

| appel | rôle |
|---|---|
| `DouarMap.create({ style })`, `map.setStyle()` | la carte et son style, jour ou nuit ([shaders](https://douar.parcelx.fr/documentation/guides/shaders)) |
| `map.route({ points, crs: 'EPSG:2154' })` | l'itinéraire de l'IGN : sa ligne, ses consignes en français, sa durée ([guide](https://douar.parcelx.fr/documentation/guides/itineraire)) |
| `map.setRoute(route, style)`, `map.fitRoute()` | le tracé sur le relief, redessiné depuis la flèche ; la vue d'ensemble |
| `map.addModel({ data })` | la flèche, un `.glb` écrit dans la page (`fleche.ts`) |
| `map.jumpTo()` | la caméra qui suit, à chaque image |
| `map.on('click')`, `map.reverseGeocode()` | un clic : une destination, et son adresse |
| `addSearchControl(map)` | « Où allez-vous ? » |
| `map.groundHeight()` | l'altitude d'un sommet sans altitude |

## Ce qui est simulé

La vitesse : 50 km/h en ligne droite, moins dans les virages (le changement de cap sur les 32 m
devant), l'arrêt à l'arrivée. L'heure d'arrivée est la durée donnée par l'IGN, au prorata de ce
qui reste : pas de trafic. Aucune position réelle n'est lue.
