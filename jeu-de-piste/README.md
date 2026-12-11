# Jeu de piste

Un personnage marche dans Quimper, Paris, Chamonix ou Saint-Malo et ramasse des balises. La carte
est le thème « aventure » du SDK Douar ; le personnage et les balises sont des fichiers glTF
animés, posés sur le relief.

- Manette à l'écran, ou touches ZQSD / WASD et flèches ; A et E tournent la vue.
- Glisser tourne et incline la vue ; la molette ou un pincement l'approche.
- `?ville=paris` (ou `quimper`, `chamonix`, `saint-malo`) choisit la ville de départ.

## Ce que l'exemple utilise du SDK

| appel | rôle |
|---|---|
| `DouarMap.create({ style: 'aventure', interactive: false })` | la carte, sans sa propre navigation : le jeu tient la caméra |
| `map.addModel(id, { url, position, scale, animation, shadow })` | le personnage et les balises ([guide](https://douar.parcelx.fr/documentation/guides/modeles)) |
| `modele.setPosition()`, `setBearing()`, `play()` | le déplacement et les animations, à chaque image |
| `map.groundHeight(x, y)` | la hauteur du sol sous les pieds, lue dans le terrain chargé |
| `map.jumpTo({ target, distance, bearing, pitch })` | la caméra qui suit |
| `map.reverseGeocode()` | le nom de la rue où l'on se trouve |

Demande le SDK 0.3 ou plus (`addModel`, `groundHeight`).

## Fichiers

- `main.ts` : tout le jeu, commenté, sans dépendance autre que le SDK.
- `style.css`, `index.html` : l'affichage posé sur la carte.
- `modeles/` : `explorateur.glb` (squelette, texture, animations Repos, Marche, Course, Joie) et
  `balise.glb`. Ils sont fabriqués par `scripts/modeles.mjs` (`npm run modeles`), sans outil de
  modélisation : remplacez-les par vos propres `.glb` exportés de Blender.

Ce n'est pas un moteur de jeu : pas de collisions, le personnage traverse les bâtiments.
