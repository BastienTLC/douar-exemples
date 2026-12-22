# Drones

Préparer, simuler et exporter le vol d'un drone autonome, depuis le navigateur. Le LiDAR HD de l'IGN
devient un volume d'obstacles ; la page y cherche une route sûre, la fait voler par un drone simulé avec
sa physique et sa batterie, puis l'écrit au format d'un autopilote.

- **Trajet, relevé, inspection, suivi** : on dit où aller ou quoi regarder, la hauteur et les détours sont
  calculés. Les repères se glissent sur la carte, la route se refait aussitôt.
- **Imprévus** : une grue, une nacelle, un câble ou un ballon que la carte ne connaît pas. Le LiDAR embarqué
  les découvre en vol, et la route est recalculée devant le drone.
- **Fichier** : importer ou exporter GPX, KML, GeoJSON, CSV, QGroundControl (`.plan`), ArduPilot
  (`.waypoints`) et DJI (`.kmz` WPML). Une trace importée est vérifiée contre le LiDAR, et réparée si on veut.
- **Clavier** : espace décolle ou met en pause, `C` change de caméra. « Piloter » donne les commandes (Z Q S D
  et flèches).

`?exemple=1` ouvre un des lieux de la liste, `?lieu=2.33,48.87&drone=anafi&mission=inspection` un autre.

**C'est une simulation, pas une autorisation de vol.** Les zones viennent de la carte de l'IGN, dont l'édition
peut dater ; le bilan avant vol rappelle ce qui reste à vérifier. Un relevé LiDAR a une date : un arbre pousse,
une grue arrive. Aucun fichier exporté n'a été essayé sur un appareil réel.

## Comment ça marche

1. **Le volume** (`monde/`). Un carré d'environ 1 km : points LiDAR, terrain et bâti sont mis en voxels de 2 m
   dans un fil à part. Un compute shader calcule ensuite, pour les quelque 35 millions de voxels, la distance
   exacte à l'obstacle le plus proche. Les câbles que le laser n'a pas vus au-dessus de l'eau sont prolongés, et
   dessinés en tirets.
2. **La route** (`trajectoire/`). Une recherche de chemin en 3D dans ce champ de distances, puis un lissage qui
   garde la marge, puis une vitesse en chaque point selon les virages, le vent et l'appareil.
3. **Le vol** (`vol/`). Un corps rigide simplifié, le vent et ses rafales, la batterie, et un pilote automatique
   qui ne connaît que la carte et ce que son LiDAR lui montre.
4. **Le LiDAR embarqué** (`rendu/lidar.ts`). Un compute shader tire les rayons du capteur, avec le nombre de
   mesures par seconde de sa fiche. Ce qui manque à la carte s'allume en orange. À l'écran, la lumière est
   ralentie pour qu'on la voie partir ; le pilote, lui, reçoit ses mesures sans attendre.
   La **bulle d'arrêt** autour du drone est ce qu'il toucherait en freinant à fond maintenant.
5. **Le bilan** (`analyses/`). Zones aériennes, ciel visible des satellites, liaison radio, poste où se tenir
   pour voir le drone le plus longtemps.

## Dessiner par-dessus la carte

`rendu/moteur.ts` pose un second canevas WebGPU sur celui de la carte, servi par le **même appareil** :
`map.renderer.device`. Il lit aussi la profondeur de la carte, donc un drone ou une route passent derrière un
immeuble comme s'ils étaient dans la carte. Pour ajouter un dessin : écrire une `Passe` (voir l'en-tête du
fichier) et l'inscrire avec `moteur.ajouter()`.

## La flotte

| appareil | genre | LiDAR |
|---|---|---|
| DJI Matrice 350 RTK | quadricoptère de relevé | Zenmuse L2 |
| Parrot ANAFI USA | quadricoptère de poche | aucun : il ne voit pas les imprévus |
| Acecore Noa | hexacoptère lourd | YellowScan Surveyor Ultra |
| Flyability Elios 3 | drone en cage | Ouster OS0-32 |
| DeltaQuad Evo | aile à décollage vertical | Livox Mid-360, ajouté pour l'exemple |
| DJI FlyCart 30 | cargo à huit hélices | Livox Mid-360, ajouté pour l'exemple |

Les modèles 3D sont écrits en code (`flotte/`), sans fichier et sans lien avec les constructeurs. Les chiffres
viennent de leurs fiches, citées dans chaque fichier ; ceux que nous avons estimés sont marqués ≈ dans la page
et listés dans `estimes`. Pour ajouter un drone : une `FicheDrone`, une fonction `construire()` faite avec
`forge.ts`, une ligne dans `flotte/index.ts`. `atelier.html?drone=m350` le montre seul (en local seulement).

## Ce que l'exemple utilise de Douar

| appel | rôle |
|---|---|
| `DouarMap.create()`, `setStyle()` | la carte, avec deux styles maison en shaders (`theme.ts`) |
| `map.renderer`, `map.camera`, l'événement `render` | dessiner sur le même GPU, avec la même caméra et la même profondeur |
| `map.jumpTo()`, `flyTo()`, `setInteractive()` | suivre le drone, passer à bord |
| `map.pick()`, `map.project()`, `setFeatureState()` | poser les repères, choisir un bâtiment |
| `addSource()`, `addLayer()` | les zones dessinées et l'emprise des photos, drapées sur le relief |
| `addSearchControl()`, `toL93()`, `toWgs84()` | la recherche d'un lieu, les coordonnées |
| `GET /api/v1/tiles`, `terrain`, `buildings` | points LiDAR, sol et bâti pour le volume ([API HTTP](https://douar.parcelx.fr/documentation/reference/api-http)) |

Les zones aériennes viennent directement de la Géoplateforme de l'IGN. Tout le calcul se fait dans la page.

## Limites

- France métropolitaine, et un carré d'environ 1 km à la fois.
- Voxels de 2 m : la marge est tenue à un voxel près. Un fil très fin et isolé peut manquer au relevé.
- Le motif de balayage des capteurs à champ étroit est plausible, pas celui, non publié, du constructeur.
- La liaison radio, la réception GNSS et le vent sont des ordres de grandeur : ni réflexion, ni turbulence de
  sillage, ni éphémérides du jour.
- Les imprévus posés à la main ne comptent ni dans la liaison radio ni dans la réception GNSS.
