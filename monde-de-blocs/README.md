# Monde de blocs

Un jeu de blocs dont le monde est un vrai lieu de France. Le jeu existe déjà :
[BLOCKWORLD](https://github.com/L1vsun/BLOCKWORLD), un bac à sable en three.js (licence MIT). Son
monde était tiré au hasard ; ici il est lu dans l'API Douar : le relief, les bâtiments, les arbres,
les routes et l'eau d'un carré de 384 m, **un bloc pour un mètre**.

- ZQSD / WASD marcher, Espace sauter, Maj courir ; mode créatif : deux appuis sur Espace (ou F) pour
  voler, Espace monter, C descendre, deux appuis de nouveau pour se poser.
- Clic casser, clic droit poser, 1 à 9 ou la molette choisir un bloc, T avancer l'heure, G la qualité,
  V la distance de vue (64 m à tout le carré, aussi dans le menu et par `?vue=128`).
- `?ville=quimper` (ou `mont-saint-michel`, `paris`, `saint-malo`, `carcassonne`, `etretat`,
  `chamonix`) choisit le lieu ; le menu prend aussi une adresse, proposée dès les premières lettres (`?lieu=longitude,latitude`).
- Un ordinateur avec une souris ou un pavé tactile : le jeu capture le pointeur.

La première visite d'un lieu peut prendre jusqu'à une minute (Douar bâtit ses tuiles à partir des
données de l'IGN), les suivantes quelques secondes.

## L'échelle

Un bloc = un mètre, sans autre réglage : le joueur fait 1,8 bloc, une maison une dizaine de blocs
de côté, un étage trois blocs. Le bloc `y` couvre les altitudes `[base + y, base + y + 1[`, `base`
étant dix mètres sous le point le plus bas du carré (de quoi creuser). L'affichage donne
l'altitude IGN69 et les coordonnées réelles du joueur.

## Ce que l'exemple utilise de Douar

Le jeu a son propre moteur : il lui faut les données, pas la carte. Tout passe par
l'[API HTTP](https://douar.parcelx.fr/documentation/reference/api-http), une vingtaine de requêtes
par monde.

| route | ce que le jeu en fait |
|---|---|
| `GET /api/v1/terrain/13/{x}/{y}/children?depth=2` | le relief : 16 tuiles de 62,5 m par réponse, une altitude par mètre → la hauteur de chaque colonne |
| `GET /api/v1/ortho/carte/{ix}/{iy}` | la nature du sol à 20 cm (route, eau, pelouse, culture, sol nu…) → le bloc du dessus : enrobé, eau, herbe, sable, gravier… |
| `GET /api/v1/buildings/12/{x}/{y}` | les bâtiments : emprise, sol, toit, matériaux BD TOPO → des murs (pierre, brique, béton, bois, enduit), des fenêtres, un plancher par étage, une porte, un toit d'ardoise ou de tuile |
| `GET /api/v1/vegetation/12/{x}/{y}` | les arbres vus par le LiDAR HD : pied, hauteur, houppier, feuillu ou conifère → un arbre de blocs à sa place et à sa taille |

Et du SDK : `apiClient` (les adresses, avec la clé), `toL93` / `toWgs84` (les projections),
`geocode` (la recherche d'adresse) et `reverseGeocode` (le nom de la rue où l'on se trouve).

Les choix de traduction en blocs :

- une étendue d'eau est mise à plat, à son niveau le plus fréquent ; la mer est à l'altitude 0 ;
- un bâtiment est creux : on y entre par sa porte, on peut l'aménager ou le démolir ;
- le toit est plat (les bâtiments de Douar sont en LOD1), à la hauteur médiane mesurée ;
- sans matériau renseigné, les murs sont enduits et le toit est d'ardoise au nord de la Loire, de
  tuile au sud.

## Fichiers

- `main.ts` : la page (chargement, menu, boucle, affichage).
- `douar.ts` : la lecture des quatre couches. Les formats binaires (DTG1 / DTM1, DBM2, DVG1) y
  sont décodés en une centaine de lignes : à copier pour un autre moteur.
- `monde.ts` : des données aux blocs.
- `jeu/` : BLOCKWORLD (`game.js`, three.js) et leurs licences. Ce que l'exemple y change est marqué
  `DOUAR` dans `game.js` : le monde est donné par la page (`opts.world`), cinq blocs de ville
  (enrobé, ardoise, tuile, enduit, béton), un maillage qui commence autour du joueur.
