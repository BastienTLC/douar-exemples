# Randonnée

Un lecteur de traces GPX pour randonneurs, sur la carte 3D Douar : la trace drapée sur le relief
LiDAR HD, son profil en long, son dénivelé, son temps de marche, un survol du parcours. Et un
traceur d'itinéraire dont les points s'aimantent sur les chemins de l'IGN (BD TOPO).

La trace de démonstration va de Cauterets à la brèche de Roland par le Vignemale et Gavarnie
(quatre étapes, dans les Pyrénées). Le fichier n'a pas d'altitudes : elles sont lues dans le relief.

- **Lire** : « Ouvrir un fichier », ou déposer un fichier sur la page (GPX, KML, GeoJSON).
  `?gpx=<adresse>` ouvre un fichier en ligne, `?etape=2` choisit la deuxième trace du fichier.
- **Explorer** : le pointeur sur le profil montre le point sur la carte, et l'inverse ; un clic sur
  le profil y emmène la caméra. « Survoler » suit le parcours du départ à l'arrivée.
- **Tracer** : chaque clic pose un point, relié au précédent par les chemins. Glisser un point le
  déplace, un double-clic le retire. Alt (ou la case « Aimant ») pose un point hors chemin ;
  Ctrl + Z annule, Échap termine. « Exporter en GPX » écrit le tracé avec ses altitudes.
- Le tracé peut se colorer selon la pente ; le fond passe de la photo aérienne au relief ombré
  avec courbes de niveau.

## Ce que l'exemple utilise de Douar

| appel | rôle |
|---|---|
| `DouarMap.create({ settings })` | la carte : relief en maillage, photo aérienne, sentiers (`roadNatures`), noms des sommets (`labelKinds`) |
| `parseGeoFile(texte)` | lit le fichier GPX, KML ou GeoJSON ([guide](https://douar.parcelx.fr/documentation/guides/fichiers)) |
| `map.addSource()`, `addLayer({ type: 'line', drape })`, `source.setData()` | le tracé, drapé sur le relief ; sa couleur vient d'une expression (`match` sur la classe de pente) |
| `map.on('hover')`, `map.on('click')`, `map.pick()` | le point du terrain sous le pointeur, en Lambert 93 avec son altitude |
| `map.project([x, y, z])`, événement `render` | les pastilles HTML (départ, arrivée, points du tracé) posées sur la carte |
| `map.groundHeight(x, y)` | l'altitude du sol déjà chargé |
| `map.flyTo()`, `map.jumpTo()` | le cadrage d'une trace, le survol du parcours |
| `map.set({ colorMode, contours })` | le fond : photo ou relief |
| `addSearchControl(map)` | la recherche d'un lieu |
| `GET /api/v1/roads/12/{x}/{y}` | les tronçons de la BD TOPO, par tuiles de 500 m ([format DRD1](https://douar.parcelx.fr/documentation/reference/api-http)) |

Demande le SDK 0.5 ou plus (`parseGeoFile`).

## L'aimant

`chemins.ts` lit les tuiles de routes de l'API : chaque tronçon de la BD TOPO, du sentier à la
route, avec sa nature et l'altitude LiDAR HD de chaque sommet. Il en fait un graphe dans la page :

- les tuiles se chargent à la demande, autour du pointeur et entre deux points à relier ;
- les bouts de tronçons qui se rejoignent sont soudés (les axes sont calés sur le LiDAR, deux
  tronçons voisins n'ont pas exactement le même dernier sommet), ceux d'un carrefour routier reliés ;
- un point s'accroche au tronçon le plus proche, à 24 pixels du pointeur au plus ;
- le plus court chemin entre deux points accrochés se cherche par A*, le sentier un peu préféré à
  la route ; les autoroutes, les routes à deux chaussées et les tunnels sont écartés.

L'altitude d'un tracé sur chemin vient donc des tuiles, sans autre requête. Hors chemin, et pour
un fichier sans altitudes, elle se lit dans le relief chargé (`groundHeight`), puis au service
d'altimétrie de l'IGN (`data.geopf.fr`, RGE ALTI) par lots de 120 points.

## Mesures

- Dénivelé : une montée ou une descente ne compte qu'au-delà de 3 m, pour que le bruit de
  l'altitude ne fasse pas de dénivelé.
- Temps de marche : norme DIN 33466 (4 km/h à plat, 300 m/h en montée, 500 m/h en descente ; la
  plus longue des deux durées, plus la moitié de l'autre), sans les pauses.
- Pente : lue sur 60 m autour de chaque point.

## Fichiers

- `main.ts` : la page (carte, fiche, traceur, survol).
- `chemins.ts` : lecture des tuiles DRD1, graphe, accrochage, plus court chemin. Sans dépendance
  à la carte : il se copie tel quel dans un autre projet.
- `trace.ts` : lecture d'un fichier, mesures, altitudes, écriture du GPX.
- `profil.ts` : le profil en long, dessiné sur un canvas.
- `traces/pyrenees.gpx` : la trace de démonstration.

## Limites

- La France seulement : hors des frontières, pas de relief LiDAR, pas de chemins, pas d'altitudes.
- La première lecture des chemins d'un lieu jamais visité prend jusqu'à une minute par tuile (Douar
  les prépare à partir des données de l'IGN) ; les suivantes sont immédiates.
- Le plus court chemin ne tient compte ni de la pente ni de la difficulté du sentier.
- Chaque tuile de chemins lue compte dans la consommation de la clé, comme les tuiles de la carte.
- Dans la page Exemples du site Douar, l'exemple est dans un cadre cloisonné : si l'export GPX n'y
  est pas permis, ouvrir l'exemple à part.
