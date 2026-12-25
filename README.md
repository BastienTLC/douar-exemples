# Exemples Douar

Des applications complètes bâties sur le SDK [Douar](https://douar.parcelx.fr/), la carte 3D
LiDAR HD de la France. Chaque exemple est un dossier de ce dépôt : une page, son code, ses
fichiers. Ils sont publiés sur GitHub Pages et affichés dans la page
[Exemples](https://douar.parcelx.fr/exemples/) du site Douar.

| exemple | ce qu'il montre | en ligne |
|---|---|---|
| [`navigation/`](navigation/) | un GPS en 3D : itinéraire de l'IGN, guidage pas à pas, flèche qui roule et caméra qui la suit ; un style jour et nuit écrit en shaders (fenêtres, chaussées cernées, lampadaires) | [ouvrir](https://bastientlc.github.io/douar-exemples/navigation/) |
| [`jeu-de-piste/`](jeu-de-piste/) | un personnage glTF animé qui marche dans une vraie ville et ramasse des balises : thème « aventure », manette, caméra qui suit | [jouer](https://bastientlc.github.io/douar-exemples/jeu-de-piste/) |
| [`monde-de-blocs/`](monde-de-blocs/) | un jeu de blocs existant (three.js) dont le monde devient un vrai lieu, un bloc pour un mètre : relief, bâti, arbres et nature du sol lus par l'API HTTP, sans la carte du SDK | [jouer](https://bastientlc.github.io/douar-exemples/monde-de-blocs/) |
| [`randonnee/`](randonnee/) | l'application du randonneur : trois cartes à shaders maison (simple, économie d'énergie, pro avec pentes et ensoleillement), refuges et abris des massifs, GR, traceur aimanté sur les sentiers, GPX, météo, guidage GPS et hors-ligne | [ouvrir](https://bastientlc.github.io/douar-exemples/randonnee/) |
| [`archeologie/`](archeologie/) | chercher des mottes, des camps et des enclos sous la forêt : les arbres se dissolvent, le sol nu LiDAR apparaît, et la page y cherche des formes fermées, puis les compare aux sites recensés et aux cartes anciennes (tout le calcul dans le navigateur) | [ouvrir](https://bastientlc.github.io/douar-exemples/archeologie/) |
| [`drones/`](drones/) | préparer et simuler le vol d'un drone autonome : le LiDAR HD devient un volume d'obstacles sur le GPU, une trajectoire sûre y est cherchée, un LiDAR embarqué simulé en compute shader découvre les imprévus et la route se recalcule en vol ; import et export GPX, KML, QGroundControl, ArduPilot et DJI | [ouvrir](https://bastientlc.github.io/douar-exemples/drones/) |
| [`inondation/`](inondation/) | un simulateur de crue : on règle la pluie, l'eau ruisselle, s'infiltre et déborde sur le relief LiDAR HD ; équations de Saint-Venant en compute shaders, bassin versant en amont, stations de mesure, eau et sol dessinés en shaders | [ouvrir](https://bastientlc.github.io/douar-exemples/inondation/) |
| [`ski/`](ski/) | une carte des pistes pour téléphone : 292 stations françaises, neige, ombres et forêts dessinées en shaders, remontées animées, itinéraire selon la couleur des pistes, GPS et guidage, hors ligne | [ouvrir](https://bastientlc.github.io/douar-exemples/ski/) |

## Lancer en local

Il faut Node 20 ou plus, un navigateur avec WebGPU (Chrome ou Edge 113+, Safari 26+,
Firefox 141+) et une clé Douar pour `http://localhost:5173` (gratuite, sans carte
bancaire : https://douar.parcelx.fr/commencer/).

```bash
npm install
cp .env.example .env.local   # puis y mettre votre clé
npm run dev
```

Le SDK vient du registre npm : [`@parcelx/douar`](https://www.npmjs.com/package/@parcelx/douar).

## Ajouter un exemple

1. Créer un dossier à la racine, avec son `index.html`, son `main.ts` et ses fichiers. Il est
   trouvé tout seul par `vite.config.ts`.
2. Lire l'adresse de l'API dans `import.meta.env.VITE_DOUAR_API` et la clé dans
   `import.meta.env.VITE_DOUAR_KEY_<DOSSIER>` (à défaut `VITE_DOUAR_KEY`), comme `jeu-de-piste/main.ts`.
   Chaque exemple a sa clé : la déclarer dans `env.d.ts` et dans `.github/workflows/pages.yml`.
3. N'utiliser que ce que le SDK publie (`import … from '@parcelx/douar'`) : ou l'API HTTP documentée, comme
   `monde-de-blocs/douar.ts` : un exemple doit pouvoir se copier dans un autre projet.
4. L'ajouter au tableau ci-dessus et à la liste de `index.html`.

## Publication

`.github/workflows/pages.yml` bâtit le site et le publie sur GitHub Pages à chaque envoi sur
`main`. Chaque exemple a sa clé, dans une variable du dépôt (`DOUAR_KEY_JEU_DE_PISTE` pour `jeu-de-piste/`) :
une clé de type `browser`, publique par nature, liée à l'origine `https://bastientlc.github.io`. Un exemple
sans clé arrête la publication (`npm run cles`).

## Données

Les cartes affichent des données de l'IGN (LiDAR HD, RGE ALTI, BD ORTHO, BD TOPO), sous Licence
Ouverte Etalab 2.0. L'usage du SDK et de l'API Douar demande une clé.

`ski/stations/` vient d'OpenStreetMap par OpenSkiMap, sous licence ODbL.

`monde-de-blocs/jeu/` contient [BLOCKWORLD](https://github.com/L1vsun/BLOCKWORLD) et three.js, sous
licence MIT (textes dans le dossier).
