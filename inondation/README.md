# Inondation

Régler une pluie, la lancer, et regarder où l'eau ruisselle, où elle entre dans le sol et où elle s'arrête.
La crue est calculée dans le navigateur, sur le GPU, avec le relief LiDAR HD de l'IGN et des données ouvertes.

- **La pluie** : quantité, durée et forme, avec un sol sec, mouillé ou plein, et des égouts plus ou moins efficaces.
- **La rivière** : elle reçoit la même pluie sur tout son bassin en amont, ou une crue connue de sa station de
  mesure, ou elle reste calme.
- **Agir** : poser une digue ou creuser un fossé, puis relancer pour comparer avec l'essai d'avant.
- **Lire** : toucher la carte donne la hauteur d'eau, la vitesse et l'heure d'arrivée. La carte officielle des
  zones inondables, quand elle existe, se superpose.

`?exemple=vaison` ouvre un lieu de la liste, `?lieu=4.088,43.782&cumul=150&duree=12` un autre.

**C'est une simulation pédagogique, pas une étude de risque.** Pour un projet ou une maison, voir le plan de
prévention des risques de la commune et [Géorisques](https://www.georisques.gouv.fr/).

## Comment ça marche

1. **La zone** (`donnees/`). Environ 2 km de côté. Relief et bâti viennent de Douar ; la nature du sol (CoSIA), les
   rivières (BD TOPO) et la texture du sol (SoilGrids) sont lues par le navigateur. Le LiDAR ne voit pas sous
   l'eau : le fond des rivières est estimé, et creusé dans le relief.
2. **L'amont** (`bassin/`). Un relief plus grossier, sur des dizaines de kilomètres, donne le bassin versant de
   chaque rivière et le temps que l'eau met à arriver. La pluie y ruisselle selon le sol (méthode SCS), puis entre
   dans la zone fine au bon débit, à la bonne heure. Les stations Hub'Eau donnent les crues de 10 à 100 ans.
3. **L'eau** (`calcul/`). Les équations de Saint-Venant en deux dimensions, en volumes finis, dans des compute
   shaders : frottement selon le sol, infiltration de Green-Ampt, réseau pluvial. Le bilan de l'eau (tombée,
   entrée, absorbée, sortie, stockée) est tenu en continu et affiché.
4. **L'image** (`rendu/`). Un second canevas WebGPU sur le même appareil que la carte (`map.renderer.device`), qui
   lit sa profondeur. Le sol, l'eau, les courants et la pluie y sont dessinés par nos shaders.

## Ce que ça vaut

Comparé à des crues réelles, avec un seul jeu de paramètres pour tous les lieux :

| crue | pointe calculée | pointe publiée |
|---|---|---|
| Sommières, 2002 | 2 140 m³/s | 2 550, ou 3 140 sans les barrages |
| Quimper, 2000 (Odet, Steïr) | 174 et 104 m³/s | 135 à 165, et 95 à 109 |
| Trèbes, 2018 (Aude) | 2 000 m³/s | 1 160 à 1 700 |
| Vaison-la-Romaine, 1992 | 650 m³/s | 1 000 à 1 200 |

À Trèbes et à Quimper, l'humidité du sol a été ajustée pour retrouver le volume mesuré. Vaison ne se retrouve pas par
la pluie seule : la page propose de rejouer la crue avec son débit publié. Même ainsi, l'eau monte d'environ 9 m au pont romain, contre
17 m en 1992 : le pont a fait barrage, et le calcul laisse les ponts ouverts.

L'étendue de l'eau, une fois la crue passée, comparée aux zones inondables de l'État pour une crue moyenne (surface
commune sur surface réunie, hors lit et bâtiments) : 88 % à Sommières, 86 % à Trèbes, 80 % à Quimper. Ce ne sont pas
les mêmes crues : l'ordre de grandeur compte, pas la décimale.

Non simulés : barrages, marée, érosion, embâcles, rupture de digue, cours d'eau couverts, sous-sols de craie ou de
calcaire qui avalent l'eau (le débit y est alors très surestimé). La pluie est la même partout.

Le calcul a ses propres essais, comparés à des solutions exactes (rupture de barrage, bassin oscillant, ressaut, pluie
sur une pente, infiltration) : `npm run dev`, puis `/inondation/essais/calcul.html`.

## Douar et l'IGN

La page n'affiche aucune photo aérienne et garde un horizon court : chaque tuile jamais vue coûte plusieurs appels à
l'IGN au serveur Douar. À Vaison, l'ouverture demande environ 130 adresses à Douar. Le sol est dessiné avec les données que le navigateur a déjà lues.

Les bassins versants des lieux de la liste sont livrés avec l'exemple (`bassins/`, voir `bassin/figer.ts`) : rien à
redemander à l'IGN. Pour un lieu cherché, ils se calculent dans le navigateur.

## Sources

IGN (LiDAR HD, RGE ALTI, BD TOPO, CoSIA), Hub'Eau, SoilGrids (ISRIC, CC BY 4.0), BRGM Géorisques,
CORINE Land Cover. La source de chaque chiffre d'une crue réelle est dans `lieux.ts` et dans la page.
