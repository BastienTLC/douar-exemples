// Les lieux d'exemple et les pluies types. Chaque fait vient d'un document public ouvert et lu ; « estimé » quand la
// source le dit. Une pluie de scénario est une moyenne sur le bassin versant, pas le record d'un pluviomètre.
//
// « Calculé » veut dire : tiré des relevés quotidiens ouverts de Météo-France (data.gouv.fr, « Données climatologiques
// de base quotidiennes ») et du contour des zones hydrographiques du Sandre, par pluviomètre le plus proche (Thiessen)
// puis par distance inverse. L'humidité du sol et le réseau pluvial sont des choix, sauf mention contraire.
//
// Le relief est celui d'aujourd'hui, pas celui du jour de la crue : à Saint-Martin-Vésubie le LiDAR a été levé après
// Alex, et Quimper a fait de grands travaux depuis.
//
// Essayés puis écartés : Nîmes (ses cadereaux passent sous la ville, le calcul les ignore) et Villers-Écalles (la craie
// du pays de Caux avale l'eau, le calcul donnait près de dix fois trop de débit).

import type { Exemple, Pluie } from './types';

export const LIEUX: Exemple[] = [
  {
    id: 'vaison', nom: 'Vaison-la-Romaine', commune: 'Vaucluse, l’Ouvèze',
    centre: [5.06858, 44.23854],
    phrase: 'Le 22 septembre 1992, l’Ouvèze passe par-dessus le pont romain en quelques heures.',
    // Bassin de 585 km². Calculé pour le 22 septembre : 114 à 121 mm. L'essentiel tombe entre 10 h 30 et 14 h 45.
    scenario: { pluie: { cumul: 120, duree: 4, forme: 'orage' }, humidite: 0.3, reseau: 10, amont: { mode: 'pluie' } },
    camera: { distance: 850, pitch: -36, bearing: 288 },
    crue: { nom: '1992', pointe: 1100 },
    reserves: [
      'Avec la pluie de 1992, le calcul retrouve le volume de la crue mais pas sa pointe : environ 650 m³/s, contre 1 100 estimés. Pour la rejouer, choisissez « Crue » puis « 1992 ».',
      'En 1992, le pont romain a freiné la rivière et l’eau est passée par-dessus. Ici les ponts ne freinent rien : l’eau reste plusieurs mètres plus bas.',
    ],
    faits: [
      { texte: 'Débit de pointe estimé à 1 100 m³/s, pour une rivière qui en roule 6 en moyenne.', source: 'DREAL, évaluation du risque inondation, Durance', url: 'https://www.rhone-mediterranee.eaufrance.fr/sites/sierm/files/content/2018-09/9_EPRI_UPDurance.pdf' },
      { texte: 'L’eau est montée de 17 m, soit 2 m au-dessus du tablier du pont romain. En aval, un lotissement s’est retrouvé sous 2 m d’eau.', source: 'DREAL, évaluation du risque inondation, Durance', url: 'https://www.rhone-mediterranee.eaufrance.fr/sites/sierm/files/content/2018-09/9_EPRI_UPDurance.pdf' },
      { texte: 'Près de 300 mm de pluie en amont, dont la plus grande part en moins de deux heures. Bilan de la crue sur toute la région : 38 morts.', source: 'DREAL PACA, mission arc méditerranéen', url: 'https://www.dre.paca.developpement-durable.gouv.fr/IMG/pdf/fr_4pages_zoom_sarrians_web.pdf' },
    ],
  },
  {
    id: 'trebes', nom: 'Trèbes', commune: 'Aude, l’Aude et l’Orbiel',
    centre: [2.44415, 43.21008],
    phrase: 'Dans la nuit du 14 au 15 octobre 2018, l’Orbiel et l’Aude débordent ensemble dans la ville.',
    // Bassin d'environ 3 050 km². Calculé pour le 14 octobre : 132 à 137 mm sur tout le bassin, mais 215 à 237 mm sur
    // l'Orbiel. Une pluie uniforme donne donc trop peu d'eau à l'Orbiel et trop à la haute Aude.
    // L'humidité est ajustée : à 0,1 la lame ruisselée (44 mm) retrouve les 33 à 45 mm mesurés ; à 0,6 elle double. Les
    // sols étaient pourtant un peu mouillés par les pluies du 6 au 10 octobre (mission arc méditerranéen).
    scenario: { pluie: { cumul: 140, duree: 10, forme: 'cevenol' }, humidite: 0.1, reseau: 10, amont: { mode: 'pluie' } },
    camera: { distance: 1200, pitch: -40, bearing: 5 },
    crue: { nom: '2018', pointe: 1700 },
    reserves: [
      'La pluie de 2018 est tombée surtout sur l’Orbiel et le Trapel. Ici elle est la même partout : trop d’eau dans l’Aude, et une pointe trop tardive.',
      'L’humidité du sol a été ajustée pour retrouver le volume d’eau mesuré.',
    ],
    faits: [
      { texte: 'L’Aude atteint 7,67 m le 15 octobre à 7 h 30, tout près des 7,95 m de 1891.', source: 'Retour d’expérience de l’État, 2019', url: 'https://www.vie-publique.fr/files/rapport/pdf/194000786.pdf' },
      { texte: 'Débit de pointe estimé à environ 1 700 m³/s par l’État. La station de mesure retient 1 160 m³/s, une valeur jugée douteuse.', source: 'HydroPortail ; retour d’expérience de l’État, 2019', url: 'https://www.hydro.eaufrance.fr/stationhydro/Y142203001/synthese' },
      { texte: 'Il est tombé 255 mm en moyenne sur le bassin du Trapel, juste en amont. Six personnes sont mortes à Trèbes.', source: 'DREAL PACA, mission arc méditerranéen', url: 'https://www.dre.paca.developpement-durable.gouv.fr/IMG/pdf/fr_4pages_zoom_aude_bdpages.pdf' },
    ],
  },
  {
    id: 'sommieres', nom: 'Sommières', commune: 'Gard, le Vidourle',
    centre: [4.08807, 43.78279],
    phrase: 'Les 8 et 9 septembre 2002, il pleut 26 heures. Le Vidourle dépasse 7 m à l’échelle de la ville.',
    // Bassin d'environ 650 km². Calculé pour les 8 et 9 septembre : 341 à 373 mm. Pluie de 26 h (EPTB Vidourle).
    // Trois barrages en amont ont écrêté la crue de 590 m³/s environ : le modèle ne les connaît pas.
    scenario: { pluie: { cumul: 350, duree: 24, forme: 'cevenol' }, humidite: 0.4, reseau: 10, amont: { mode: 'pluie' } },
    camera: { distance: 850, pitch: -38, bearing: 35 },
    crue: { nom: '2002', pointe: 2550 },
    reserves: ['Les trois barrages en amont ne sont pas simulés. Ils ont retenu environ 590 m³/s en 2002.'],
    faits: [
      { texte: 'Le Vidourle monte à 7,08 m à l’échelle de la ville, avec un débit de pointe d’environ 2 550 m³/s.', source: 'Stratégie locale du risque inondation, Vidourle', url: 'https://www.rhone-mediterranee.eaufrance.fr/sites/sierm/files/content/2020-10/SLGRI_Vidourle_Presentation.pdf' },
      { texte: 'Sans les trois barrages d’amont, la pointe aurait été de 3 140 m³/s selon les calculs.', source: 'Fouchier et coll., revue Ingénieries', url: 'https://revue-set.fr/article/view/6039' },
      { texte: 'La pluie dure 26 heures, du 8 au 9 septembre 2002.', source: 'EPTB Vidourle', url: 'https://cros-cevennes.fr/wp-content/uploads/sites/263/2022/12/Vidourle_EdSpe%CC%81ciale.pdf' },
    ],
  },
  {
    id: 'quimper', nom: 'Quimper', commune: 'Finistère, l’Odet et le Steïr',
    centre: [-4.10215, 47.99613],
    phrase: 'En décembre 2000, il pleut sans orage, mais le sol est plein. Presque toute l’eau part à la rivière.',
    // Calculé pour les 11 et 12 décembre : 82 à 89 mm sur l'Odet, le Jet et le Steïr. Relevés horaires : environ 30 h.
    // L'humidité est ajustée : à 0,75 l'Odet et le Steïr retrouvent leurs pointes à 15 % près, à 0,95 elles sont trop fortes.
    // Sol très mouillé : à la station de Quimper, 259 mm en novembre et 102 mm du 1er au 10 décembre (Météo-France).
    // L'Odet est soumis à la marée ici, mais elle était basse à la pointe (1,28 m IGN69) : elle joue sur l'aval du centre.
    scenario: { pluie: { cumul: 90, duree: 36, forme: 'continue' }, humidite: 0.75, reseau: 10, amont: { mode: 'pluie' } },
    camera: { distance: 1000, pitch: -42, bearing: 340 },
    reserves: ['L’humidité du sol a été ajustée sur les débits mesurés.'],
    faits: [
      { texte: 'Pointes de crue : environ 108 m³/s sur l’Odet, 95 m³/s sur le Steïr (à 20 % près) et 46 m³/s sur le Jet.', source: 'DDTM du Finistère, plan de prévention, 2021', url: 'https://www.finistere.gouv.fr/contenu/telechargement/62340/474915/file/Rapport%20de%20phase%20II%20(caract%C3%A9risation%20des%20al%C3%A9as).pdf' },
      { texte: 'L’Odet subit la marée jusqu’en ville. À la pointe de la crue, la mer était à 1,28 m : ce soir-là, la pluie a compté plus qu’elle.', source: 'DDTM du Finistère, plan de prévention, 2021', url: 'https://www.finistere.gouv.fr/contenu/telechargement/62340/474915/file/Rapport%20de%20phase%20II%20(caract%C3%A9risation%20des%20al%C3%A9as).pdf' },
    ],
  },
  {
    id: 'vesubie', nom: 'Saint-Martin-Vésubie', commune: 'Alpes-Maritimes, le Boréon et la Vésubie',
    centre: [7.25772, 44.07177],
    phrase: 'Le 2 octobre 2020, la tempête Alex élargit les torrents. Le relief montré ici date d’après la crue.',
    // Calculé pour le 2 octobre : 385 à 513 mm sur la haute Vésubie, dont un seul pluviomètre dans la vallée.
    // 430 mm en 12 h à Saint-Martin (Cerema, Météo-France). Sols secs avant la pluie (mission de l'IGEDD).
    scenario: { pluie: { cumul: 400, duree: 12, forme: 'cevenol' }, humidite: 0.2, reseau: 10, amont: { mode: 'pluie' } },
    camera: { distance: 1250, pitch: -34, bearing: 0 },
    reserves: ['En 2020, le torrent a creusé ses berges et emporté des maisons. Ici le sol ne bouge pas : seule l’eau est calculée.'],
    faits: [
      { texte: 'Il tombe 513 mm en 24 heures à Saint-Martin-Vésubie, sur des sols secs.', source: 'Mission d’expertise de l’État (IGEDD)', url: 'https://www.igedd.developpement-durable.gouv.fr/IMG/pdf/013618-01_rapport-publie_cle57ddc8.pdf' },
      { texte: 'Par endroits, le lit de la Vésubie devient 5 à 10 fois plus large. À Saint-Martin, 126 bâtiments sont détruits et huit personnes sont mortes.', source: 'Revue Physio-Géo', url: 'https://journals.openedition.org/physio-geo/14922' },
      { texte: 'À la sortie de la vallée, la pointe est estimée entre 700 et 1 100 m³/s. Personne ne s’accorde sur le débit à Saint-Martin.', source: 'SMIAGE, d’après le Cerema', url: 'https://www.smiage.fr/wp-content/uploads/2025/03/3-a-Action-n1.9a_Observatoire-evolution-morpho-Vesubie.pdf' },
    ],
  },
];

export const PLUIES: { nom: string; pluie: Pluie; repere: string }[] = [
  // Cerema, fiche n° 3 (décembre 2014), station de climat océanique : 21 mm en 30 min, 56 mm en 24 h pour dix ans.
  // https://www.assainissement.developpement-durable.gouv.fr/pages/documents/Fiche_SPE_EP_conditions_pluviometriques_integral_decembre_2014.pdf
  { nom: 'Averse d’orage', pluie: { cumul: 20, duree: 0.5, forme: 'orage' }, repere: 'Environ une fois tous les dix ans, en climat océanique' },
  { nom: 'Pluie décennale', pluie: { cumul: 60, duree: 24, forme: 'continue' }, repere: 'Une journée comme il en revient environ tous les dix ans, en climat océanique' },
  // Géomorphologie, https://journals.openedition.org/geomorphologie/7829
  { nom: 'Gros orage d’été', pluie: { cumul: 80, duree: 6, forme: 'orage' }, repere: 'Le pays de Caux, le 16 juin 1997' },
  // Relevés quotidiens Météo-France, 11 et 12 décembre 2000, moyenne de 11 pluviomètres autour de Quimper : 80 mm.
  { nom: 'Longue pluie d’hiver', pluie: { cumul: 80, duree: 48, forme: 'continue' }, repere: 'Quimper, les 11 et 12 décembre 2000' },
  // Météo-France : un épisode méditerranéen peut dépasser 200 mm en un jour.
  // https://vigilance.meteofrance.fr/fr/dangers-meteorologiques-pluie-inondation
  { nom: 'Épisode cévenol', pluie: { cumul: 200, duree: 24, forme: 'cevenol' }, repere: 'Un fort épisode méditerranéen, en une journée' },
];
