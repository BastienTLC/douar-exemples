# Archéologie

Chercher des mottes, des camps, des enclos et des tumulus sous la forêt, depuis le navigateur. La page
lit le sol nu du LiDAR HD, retire les arbres, cherche les formes fermées que la nature fait rarement
seule, puis les compare aux sites déjà recensés et aux cartes anciennes. Le calcul se fait dans la
page : aucun serveur ne reçoit de terrain, aucun modèle n'a été entraîné.

- **Chercher ici** : analyse 1 km² (ou 4 km²) autour du centre de la carte. `?lieu=2` ouvre un des
  lieux connus de la liste.
- **Une forme de la liste** : la caméra y va, forêt debout, puis les arbres se dissolvent. La fiche
  donne la photo aérienne, la carte d'état-major et la carte de Cassini au même endroit.
- **Forêt / Sol nu** : la même vue, avec ou sans la végétation.

Un relief n'est pas une preuve. L'exemple montre des formes à regarder, pas des découvertes : une
charbonnière, un étang asséché, un trou de bombe ou un vieux chemin peuvent y ressembler. En France,
utiliser un détecteur de métaux pour chercher des vestiges ou fouiller demande une autorisation (code
du patrimoine), et une découverte se signale au service régional de l'archéologie.

## Retirer la végétation

- **À l'écran** : la forêt est le nuage de points LiDAR ; `vegetation: 'hidden'` retire toutes ses
  classes (végétation basse, moyenne et haute, points non classés). Il reste le relief, en maillage.
- **Dans le calcul** : les altitudes viennent du MNT LiDAR HD de l'IGN, fait des seuls points classés
  « sol ». Sous un couvert dense, peu d'impulsions touchent la terre : le MNT y garde un grain de
  petites bosses (souches, ronces, trous comblés). La détection les rabote avant de chercher : une bosse
  isolée part, un talus ou un fossé reste, parce qu'il continue sur au moins 9 m dans une direction.
  « Sol net », dans la fiche, dit combien il en restait.

## Ce que l'exemple utilise de Douar

| appel | rôle |
|---|---|
| `DouarMap.create({ settings })` | la carte : forêt en points LiDAR, sol en maillage |
| `map.set({ vegetation, colorMode, quality })` | passer de la forêt au sol nu |
| `map.setShader('terrain', wgsl)` | lumière rasante et courbure : or pour une crête, bleu pour un creux |
| `map.toCanvas()` | la forêt photographiée, dissoute grain par grain au-dessus du sol nu |
| `map.addSource()`, `addLayer({ type: 'line' })` | le tour des formes, drapé sur le relief |
| `map.flyTo()`, `map.project()`, `map.pick()` | aller voir une forme, poser son numéro, lire le centre de la carte |
| `addSearchControl(map)` | la recherche d'un lieu |
| `fetchTerrain(api, { bounds, step })` | le sol nu : une altitude par mètre pour chercher, une tous les 0,5 m pour un site ([Le relief d'une zone](https://douar.parcelx.fr/documentation/guides/lecture#le-relief-d-une-zone)) |

## La finesse

- **La carte** est en qualité `ultra` pour le sol nu, et pour la forêt à moins de 500 m ; vue de plus haut,
  la forêt passe en `high`. Le SDK choisit le niveau du relief selon la distance : de près, la maille
  descend à 0,5 m, le plus fin que Douar serve.
- **Rien que du LiDAR**, pour ménager les serveurs de l'IGN : ni eau, ni routes, ni volumes de bâtiments
  (ceux de la forêt sont dans le nuage de points). L'horizon est court (`distanceFog`, `viewDistance: 600`,
  `viewHeight: 1.5`) : une tuile tout entière dans la brume n'est pas demandée.
- **La fiche** d'une forme relit son terrain à 0,5 m et le redessine en grand.
- **La recherche** se fait à 1 m : elle lisse le sol sur 3 m pour ignorer les souches, et lire tout le
  carré à 0,5 m demanderait quatre fois plus de requêtes.
- `orthoHd` reste éteint : cette photo affinée par IA invente du détail, à ne pas mélanger à une recherche.

La page ne parle qu'au SDK et à l'API Douar, et à des services publics ouverts pour le croisement et les
cartes anciennes (Géoplateforme de l'IGN, Wikidata). Elle n'a pas de serveur à elle ; si un de ces
services manque, la recherche marche quand même.

## Les fichiers

| fichier | rôle |
|---|---|
| `terrain.ts` | lit le sol nu du carré, au pas de la recherche |
| `detecteur.ts` | la détection, sans dépendance ; tourne aussi dans Node |
| `ouvrier.ts`, `moteur.ts` | la répartition du calcul hors du fil de la page |
| `sources.ts` | les sites recensés, les noms de lieux, le bâti et les routes modernes, les cartes anciennes |
| `main.ts` | la carte et l'interface |

## La détection

1. **Quatre vues du même sol** : relief local (l'altitude moins le versant), courbure, ouverture
   (combien de ciel et de sol on voit d'un point), pente.
2. **Le bruit alentour** : un talus de 30 cm compte dans une forêt plate, pas dans un pierrier.
3. **Les tours libres** : autour de chaque centre possible, le chemin fermé qui suit le mieux la forme
   (programmation dynamique en coordonnées polaires).
4. **Les quadrangles** : des segments droits parallèles, fermés par deux autres, qui s'arrêtent aux coins.
5. **La note** : la part du tour qui est nette, la hauteur, l'accord des vues, moins ce qui n'est
   relevé que d'un côté (un confluent, un creux de versant). Sous 0,6, rien n'est montré.

Le carré est découpé en dalles, réparties entre huit fils au plus. Sur un Mac récent : 1 km² en une
seconde, 4 km² en un peu plus de deux. Du WebAssembly n'aurait rien changé de visible.

## Ce que ça vaut

Mesuré sur des ouvrages que la BD TOPO recense, dans des carrés de 750 m de côté, au seuil de 0,6 :

| jeu | trouvés | autres formes par km² |
|---|---|---|
| 24 mottes jamais vues pendant le réglage | 20 (83 %) ; 15 sont la forme la mieux notée du carré | 15,5 |
| 35 ouvrages de réglage, surtout des mottes | 80 % | 11,4 |
| 13 camps et enceintes de réglage, en forêt | 62 % | 5,1 |

- « Trouvé » : une forme à moins de 60 m du point de l'IGN (ou d'un demi-diamètre pour les grandes). Au
  même seuil, un point pris au hasard à 200 m d'une de ces 24 mottes tombe sur une forme 15 fois sur 100.
- Les camps et enceintes ont servi au réglage : leur 62 % n'est pas une mesure à l'aveugle.
- « Autres formes » : absentes de la BD TOPO. La plupart sont sans doute naturelles ou modernes. Ces
  chiffres sont ceux du détecteur seul, avant que `sources.ts` ne baisse la note des formes modernes.
- Ce qu'il rate : les éperons barrés, les enceintes ouvertes sur une falaise, les talus presque effacés.
- Par endroits le MNT est en marches d'escalier : le relief y paraît strié.

## Le croisement

Une forme est dite « recensée » quand la BD TOPO (vestiges archéologiques) ou Wikidata connaît un site
à cet endroit. « Non recensé dans ces bases » ne veut pas dire inconnu : la carte archéologique
nationale n'est pas publique, et le service régional en sait souvent plus. Un nom de lieu ancien tout
près (la Motte, le Châtelet, les Fossés…) est signalé ; une route, un bâtiment ou un plan d'eau
moderne sur la forme fait baisser sa note. Une source qui ne répond pas est nommée, sans bloquer le reste.

## Données

IGN : LiDAR HD, BD ORTHO, BD TOPO, cartes de Cassini et d'état-major (Licence Ouverte Etalab 2.0).
Wikidata (CC0).
