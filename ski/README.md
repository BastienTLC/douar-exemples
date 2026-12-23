# Ski

Les stations de ski françaises en relief, pour le téléphone qu'on sort sur un télésiège : trouver une piste, savoir où
l'on est, aller quelque part sans prendre une noire.

- **Chercher** : une station, un village ou un domaine parmi 292, puis une piste ou une remontée.
- **Voir** : pistes, remontées qui tournent, forêts et relief sous la neige ; le profil et la pente de chaque piste ;
  les pentes de plus de 30° ; l'heure du jour, et donc le soleil.
- **Aller** : un itinéraire à skis qui enchaîne pistes et remontées sans dépasser la couleur choisie, avec ou sans
  téléski, puis un guidage qui se recalcule quand on s'en écarte.
- **Se situer** : le GPS du téléphone, collé à la piste, la boussole à l'arrêt, l'écran qui reste allumé.
- **Garder** : la sortie du jour (distance, dénivelé, descentes) reste sur le téléphone et s'exporte en GPX. Les
  stations et le relief déjà vus se rouvrent sans réseau.
- Ski de fond, ski de randonnée, raquettes et luge sont sur la même carte.

`?station=courchevel` ouvre une station. `?station=courchevel&simuler=4` remplace le GPS par une descente simulée, quatre
fois plus vite que nature.

**Ce n'est pas un outil de sécurité.** Les données ne disent ni ce qui est ouvert, ni ce qui est damé aujourd'hui, ni le
risque d'avalanche. Voir la station, et le [bulletin de Météo-France](https://meteofrance.com/meteo-montagne).

## Comment ça marche

1. **Les pistes** (`stations/`). Un fichier par station, fabriqué par `outils/stations.mjs` à partir d'OpenSkiMap : tracés,
   couleurs, remontées, aires, avec l'altitude du RGE ALTI à chaque point et la forêt en image d'un bit par
   pixel. La page n'interroge personne pour les afficher.
2. **La neige** (`rendu/`). Pas de photo aérienne, pas d'arbres téléchargés. Le relief vient de Douar ; la neige, le
   rocher, les ombres portées et les pistes sont calculés en une seule passe plein écran, sur un second canevas WebGPU du
   même appareil que la carte (`map.renderer.device`), qui relit sa profondeur. Les sapins sont semés dans la forêt.
3. **Ce qui est posé dessus** (`objets/`). Pylônes, câbles, cabines, skieur, flocons et noms, en instances.
4. **L'itinéraire** (`navigation/`). Pistes et remontées deviennent un graphe orienté ; le plus court chemin en temps se
   calcule dans la page. La position est lissée puis collée au tracé le plus vraisemblable.
5. **L'interface** (`interface/`). Du DOM sans bibliothèque : une feuille que le pouce tire, de gros boutons.

`main.ts` branche ces morceaux, qui ne se connaissent pas ; `types.ts` dit ce qu'ils se doivent. Chacun a sa page d'essai
dans `ateliers/`, avec `npm run dev`.

## Pensé pour le téléphone

Au repos, rien n'est redessiné. L'option « Économiser la batterie » arrête tout ce qui bouge tout seul, et suit le réglage
« réduire les animations » du téléphone. La finesse, l'horizon et le nombre de sapins dépendent de l'appareil.

### Installer sur l'écran d'accueil

Le bouton « Installer » de l'accueil (`interface/installation.ts`) pose l'application sur le téléphone, sans store. Sur
Android et ordinateur, Chrome et ses cousins l'installent en un appui. Sur iPhone et iPad, aucune page n'en a le droit :
le bouton montre les trois gestes à faire. Il se cache dans l'application installée, dans un cadre (`<iframe>`) et là où
le navigateur ne sait pas faire.

### Dans une web view Android

La page marche telle quelle, WebGPU compris (web view à jour, Android 12 et plus). L'application qui l'accueille doit :

- activer `javaScriptEnabled` et `domStorageEnabled` (la sortie du jour y est gardée) ;
- pour le GPS, demander `ACCESS_FINE_LOCATION`, puis répondre à `WebChromeClient.onGeolocationPermissionsShowPrompt` ;
- brancher le bouton Retour sur `webView.goBack()` tant que `canGoBack()` : il referme l'écran ouvert, puis quitte ;
- pour l'export GPX, traiter elle-même le téléchargement (`blob:`), car une web view n'a pas la feuille de partage ;
- ouvrir les liens extérieurs (`target="_blank"`) dans le navigateur.

La clé Douar est liée à l'adresse du site : charger la page depuis son adresse https, pas depuis les fichiers de l'application.

## Refaire les stations

```bash
node ski/outils/stations.mjs <dossier> --forets
```

`<dossier>` contient `ski_areas.geojson`, `lifts.geojson` et `runs.geojson`, à prendre sur
[OpenSkiMap](https://openskimap.org/?about) (environ 1 Go). `--seulement=courchevel,tignes` n'en refait que quelques-unes.

## Sources

Pistes et remontées © les contributeurs d'[OpenStreetMap](https://www.openstreetmap.org/copyright), par
[OpenSkiMap](https://openskimap.org/), sous licence ODbL : les fichiers de `stations/` le sont aussi. Relief, altitudes et
masque forêt : IGN, Licence Ouverte. Police Geologica, sous licence OFL.
