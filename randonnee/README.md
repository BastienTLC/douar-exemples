# Randonnée

La carte de montagne qu'on ouvre la veille pour préparer, et qu'on ressort au col quand il n'y a plus de réseau. Pensée
pour le téléphone, complète sur ordinateur.

- **Trois cartes**, chacune avec ses shaders :
  - **Simple** : claire, peinte, avec les courbes et les noms. Pour tous les jours.
  - **Éco** : du noir, les courbes, l'eau et le parcours. Rien ne se redessine au repos. Teintes nuit, rouge, contraste, papier.
  - **Pro** : pentes, exposition, tranches d'altitude, ce qui est visible d'un point, heures au soleil ; ombres portées,
    altitudes écrites sur les courbes, quadrillage UTM ou Lambert.
- **S'abriter** : refuges, cabanes, abris et bivouacs des massifs français, avec les places, le poêle, l'eau, le téléphone.
  « M'abriter » donne les plus proches par les chemins, avec le temps de marche.
- **Boire, repérer** : sources, sommets, cols, passages délicats, parkings.
- **Suivre un GR** : les grands itinéraires, à ouvrir en entier ou par portion.
- **Ouvrir un GPX** (KML et GeoJSON aussi) : profil en couleurs de pente, dénivelé, temps de marche, étapes par nuit.
- **Tracer** : deux points, et la ligne suit les sentiers. Boucle, aller-retour, points à glisser, export GPX, lien à partager.
- **Préparer** : météo du départ, du point haut et de l'arrivée aux heures où l'on y passe, heure du coucher, et ce qui
  mérite attention (nuit, orage, neige, étape sans eau, passage raide).
- **Partir** : position, écart à la trace, reste à monter, heure d'arrivée, alerte quand on s'éloigne, enregistrement.
- **Sans réseau** : un bouton garde la page, le relief, les refuges et l'eau autour du parcours.
- **SOS** : le 112, le 114, et la position à dicter en plusieurs notations.

`?gpx=<adresse>` ouvre un fichier en ligne, `&etape=2` sa deuxième trace ; `?lieu=lon,lat` un endroit ;
`?mode=simple|eco|pro` une carte. `?simuler=4` remplace le GPS par une marche simulée, quatre fois plus vite que nature.

**Ce n'est pas un outil de sécurité.** Un refuge peut être fermé, une source à sec, un sentier emporté. Les pentes viennent
du relief d'été : elles ne disent rien du risque d'avalanche, voir le
[bulletin de Météo-France](https://meteofrance.com/meteo-montagne). Gardez une carte papier. Et un navigateur ne reçoit plus
le GPS une fois l'écran éteint : l'enregistrement ne vit que page ouverte.

## Comment ça marche

1. **Le moteur** (`rendu/`). Un second canevas WebGPU sur le même appareil que la carte (`map.renderer.device`) relit sa
   profondeur ; chaque morceau y ajoute sa passe. Il dort tant que rien ne change.
2. **Les trois cartes** (`modes/`). Un style Douar (`setStyle`, shaders WGSL du terrain, de l'eau et de l'image finale) et,
   pour Pro, une grille d'altitudes sur laquelle le GPU calcule pentes, ombres, vue et ensoleillement.
3. **Ce qui est posé dessus** (`objets/`). Lignes, repères et noms ; ils s'écartent les uns des autres et du parcours.
4. **Les données** (`donnees/`). Des fichiers figés, lus à la demande. Une licence par dossier : [LICENCES.md](donnees/LICENCES.md).
5. **Les parcours** (`parcours/`). Lecture, mesure (norme DIN 33466, réglable), plus court chemin sur les sentiers de l'IGN.
6. **Le terrain** (`terrain/`). GPS lissé et collé à la trace, soleil, météo, hors-ligne (`sw.js`).
7. **L'interface** (`interface/`). Du DOM sans bibliothèque.

`main.ts` branche ces morceaux, qui ne se connaissent pas ; `types.ts` dit ce qu'ils se doivent. Chacun a sa page d'essai
dans `ateliers/`, avec `npm run dev`.

## Sources

Relief, sentiers et noms : IGN, par [Douar](https://douar.parcelx.fr). Refuges : [refuges.info](https://www.refuges.info)
(CC BY-SA 2.0) et [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL). Itinéraires : OpenStreetMap ; GR® et GRP®
sont des marques de la FFRandonnée, sans lien avec cet exemple. Météo : [MET Norway](https://api.met.no) (CC BY 4.0), dont les
conditions limitent l'accès direct aux sites à faible trafic : pour une application très fréquentée, passer par son propre relais.
