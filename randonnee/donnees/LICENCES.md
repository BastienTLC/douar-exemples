# Licences des données figées

Tout est dans `donnees/fichiers/`. **Un dossier par source, une licence par dossier.** Les deux licences sont incompatibles entre elles : on ne fusionne pas les fichiers. Le rapprochement (la même cabane dans les deux bases) se fait en mémoire, dans la page (`doublons.ts`), et n'est écrit nulle part.

| Dossier | Source | Licence | Ce qu'il faut écrire |
| --- | --- | --- | --- |
| `fichiers/refuges-info/` | [refuges.info](https://www.refuges.info/), par son API publique | [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/deed.fr) ([annonce du site](https://www.refuges.info/wiki/licence)) | « © les contributeurs de refuges.info, CC BY-SA 2.0 », avec un lien vers la fiche d'origine |
| `fichiers/osm/` | [OpenStreetMap](https://www.openstreetmap.org/copyright), par les extraits quotidiens de [Geofabrik](https://download.geofabrik.de/) et l'API Overpass | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | « © contributeurs OpenStreetMap », avec le lien vers la page du droit d'auteur |

## Ce que ces licences demandent

- **CC BY-SA 2.0** : citer la source, dire ce qui a été modifié, et republier sous la même licence tout ce qu'on en tire. Les fichiers de `refuges-info/` restent donc sous CC BY-SA 2.0.
- **ODbL 1.0** : citer la source, et garder la base dérivée ouverte sous ODbL. Les fichiers de `osm/` (tracés simplifiés, listes, index de recherche) restent donc sous ODbL. Une carte ou une photo d'écran, elle, peut porter une autre licence, à condition de citer OpenStreetMap.
- Le code de l'exemple a sa propre licence ; elle ne couvre pas ces fichiers.

## Ce qui a été modifié

**refuges.info** : lieux gardés en France métropolitaine, à moins de 5 km de sa frontière, et à moins de 2 km des itinéraires frontaliers. Positions passées en Lambert 93, au mètre. Noms de propriétaires, courriels et contacts privés retirés ; les phrases qui nommaient une personne ou donnaient un numéro sont supprimées des textes. Téléphone et site ne restent que pour les refuges gardés et les gîtes. Ni commentaires d'internautes, ni photos. « (à vérifier) » et « (tarie) » sont ajoutés aux noms d'après le type et l'état donnés par le site. Les contours des massifs ne sont pas repris, seulement leur nom, leur centre et leur emprise.

**OpenStreetMap** : une sélection d'objets utiles à la marche, doublons retirés, positions en Lambert 93 au mètre, commerces, toilettes, fontaines et parkings voisins réduits à un seul par endroit ; en plaine, seulement ce qui borde un itinéraire. Itinéraires : chemins remis bout à bout, simplifiés à 10 m (tracé) et 40 m (fond), coupés à 15 km au-delà de la frontière, variantes à part.

## Marques

« GR® » et « GRP® » sont des marques déposées de la [Fédération française de la randonnée pédestre](https://www.ffrandonnee.fr/). Les noms sont cités pour désigner les itinéraires ; les tracés affichés sont ceux d'OpenStreetMap, relevés par ses contributeurs, et n'engagent pas la Fédération. Cet exemple n'a pas de lien avec elle.

## Sert à la fabrication, non publié

Le contour de la métropole (IGN Admin Express, Licence Ouverte 2.0, par [france-geojson](https://github.com/gregoiredavid/france-geojson)) dit seulement ce qui est à moins de 5 km de la France.

## Refaire les fichiers

Rarement (une ou deux fois par an), depuis la racine du dépôt. Les données brutes vont dans un dossier hors du dépôt :

```
mkdir -p /tmp/brut && curl -sL -A douar-exemples https://raw.githubusercontent.com/gregoiredavid/france-geojson/master/metropole.geojson -o /tmp/brut/france.json
node randonnee/outils/telecharger.mjs /tmp/brut refuges
node randonnee/outils/telecharger.mjs /tmp/brut relations
mkdir -p /tmp/brut/osm && curl -L -A douar-exemples https://download.geofabrik.de/europe/france-latest.osm.pbf -o /tmp/brut/france.osm.pbf
node --max-old-space-size=8192 randonnee/outils/extraire-pbf.mjs /tmp/brut /tmp/brut/france.osm.pbf --date=AAAA-MM-JJ
node randonnee/outils/fabriquer-gr.mjs /tmp/brut
node randonnee/outils/fabriquer-lieux.mjs /tmp/brut --retires=/tmp/brut/retires.txt
node randonnee/outils/essais-donnees.mjs
```

Pour les abords, répéter les deux lignes de l'extrait avec `spain/aragon`, `spain/navarra`, `spain/cataluna`, `spain/pais-vasco`, `andorra`, `italy/nord-ovest` et `switzerland`. Overpass sait tout faire (`telecharger.mjs /tmp/brut`, `--serveur=` pour en changer), mais refuse vite un pays entier.

Relire `retires.txt`, et chercher à l'œil dans quelques fiches qu'aucun contact privé n'a survécu.
