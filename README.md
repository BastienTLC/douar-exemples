# Exemples Douar

Des applications complètes bâties sur le SDK [Douar](https://douar.parcelx.fr/), la carte 3D
LiDAR HD de la France. Chaque exemple est un dossier de ce dépôt : une page, son code, ses
fichiers. Ils sont publiés sur GitHub Pages et affichés dans la page
[Exemples](https://douar.parcelx.fr/exemples/) du site Douar.

| exemple | ce qu'il montre | en ligne |
|---|---|---|
| [`jeu-de-piste/`](jeu-de-piste/) | un personnage glTF animé qui marche dans une vraie ville et ramasse des balises : thème « aventure », manette, caméra qui suit | [jouer](https://bastientlc.github.io/douar-exemples/jeu-de-piste/) |

## Lancer en local

Il faut Node 20 ou plus, un navigateur avec WebGPU (Chrome ou Edge 113+, Safari 26+,
Firefox 141+) et une clé Douar pour `http://localhost:5173` (accès anticipé : écrire à
contact@parcelx.fr).

```bash
npm install
cp .env.example .env.local   # puis y mettre votre clé
npm run dev
```

Le SDK n'est pas sur le registre npm. Ce dépôt en embarque la version 0.3.0 dans `vendor/`, le
temps qu'elle soit servie par le site ; elle sera ensuite prise à son adresse,
`https://douar.parcelx.fr/sdk/parcelx-douar.tgz`, comme dans tout projet.

## Ajouter un exemple

1. Créer un dossier à la racine, avec son `index.html`, son `main.ts` et ses fichiers. Il est
   trouvé tout seul par `vite.config.ts`.
2. Lire l'adresse de l'API et la clé dans `import.meta.env.VITE_DOUAR_API` et
   `import.meta.env.VITE_DOUAR_KEY`, comme `jeu-de-piste/main.ts`.
3. N'utiliser que ce que le SDK publie (`import … from '@parcelx/douar'`) : un exemple doit pouvoir
   se copier dans un autre projet.
4. L'ajouter au tableau ci-dessus et à la liste de `index.html`.

## Publication

`.github/workflows/pages.yml` bâtit le site et le publie sur GitHub Pages à chaque envoi sur
`main`. La clé du site publié vient de la variable du dépôt `DOUAR_KEY` : une clé de type
`browser`, publique par nature, liée à l'origine `https://bastientlc.github.io`.

## Données

Les cartes affichent des données de l'IGN (LiDAR HD, RGE ALTI, BD ORTHO, BD TOPO), sous Licence
Ouverte Etalab 2.0. L'usage du SDK et de l'API Douar demande une clé.
