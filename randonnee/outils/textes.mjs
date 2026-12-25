// Nettoyer les textes libres de refuges.info avant de les publier : ni numéro, ni courriel, ni nom de personne.
// Le doute profite à la personne : la phrase qui la nomme part en entier.
const TEL = /(?:\b0\d{2}[\s.\/]\d{3}[\s.]\d{2}[\s.]\d{2}\b|\b\d{2}(?:\s\d{4}){3,}|(?:\+|00)\s?\d{2,3}[\s.\-]?(?:\(0\)[\s.\-]?)?\d(?:[\s.\-/]?\d){6,11}|\b0[\s.]?[1-9](?:[\s.\-/]{0,3}\d{2}){4}\b|\b0\d{2,4}[\s./-]\d{5,8}\b|\b\d{2,4}(?:[\s.]\d{2,3}){3,5}\b(?=\s*(?:\(|$|,|;)))/g;
const COURRIEL = /[\w.+-]+\s?(?:@|\(at\)|\[at\]|\(arobase\)|_at_)\s?[\w-]+(?:\.[\w-]+)*(?:\s?\.\s?[a-z]{2,6})?/gi;
const LIEN = /(?:https?:\/\/|www\.)\S+/gi;
const PRENOMS = 'Alain|Albert|Alexandre|Alexis|Alice|Amandine|Andréa?|Anne|Annie|Anthony|Antoine|Arnaud|Audrey|Aurélie|Aurélien|Baptiste|Bastien|Béatrice|Benjamin|Benoît|Benoit|Bernadette|Bernard|Brigitte|Bruno|Camille|Carine|Caroline|Catherine|Cathy|Cécile|Céline|Chantal|Charles|Charlotte|Christelle|Christian|Christiane|Christine|Christophe|Claire|Claude|Claudine|Clément|Corinne|Cyril|Damien|Daniel|Danielle|David|Delphine|Denis|Didier|Dominique|Édouard|Elisabeth|Élisabeth|Élodie|Emilie|Émilie|Emmanuel|Eric|Éric|Estelle|Etienne|Étienne|Eugène|Evelyne|Fabien|Fabienne|Fabrice|Florence|Florent|Florian|Francis|François|Francois|Françoise|Franck|Frédéric|Frederic|Gabriel|Gaël|Geneviève|Georges|Gérald|Gérard|Gilbert|Gilles|Grégory|Guillaume|Guy|Hélène|Henri|Hervé|Hubert|Isabelle|Jacqueline|Jacques|Jean|Jeanne|Jérémy|Jérôme|Joël|Jonathan|Joseph|Julie|Julien|Karine|Kevin|Laura|Laurence|Laurent|Lionel|Loïc|Louis|Luc|Lucas|Lucien|Magali|Manon|Marc|Marcel|Marie|Marine|Marion|Martin|Martine|Mathieu|Matthieu|Maurice|Maxime|Michel|Michèle|Mickaël|Monique|Muriel|Nadine|Nathalie|Nicolas|Nicole|Noël|Olivier|Pascal|Pascale|Patrice|Patricia|Patrick|Paul|Philippe|Pierre|Raphaël|Raymond|Régis|Rémi|Rémy|René|Richard|Robert|Roger|Roland|Romain|Sabine|Sandra|Sandrine|Sébastien|Serge|Simon|Sophie|Stéphane|Stéphanie|Sylvain|Sylvie|Thibaut|Thierry|Thomas|Valérie|Véronique|Victor|Vincent|Virginie|Xavier|Yann|Yannick|Yves|Yvette|Yvon';
// « Prénom Nom », sauf un lieu : précédé de saint, refuge, col, rue…
const PERSONNE = new RegExp(`(?<![\\p{L}\\-'’]|(?:St|Ste|Saint|Sainte|San|[Rr]efuge|[Cc]abane|[Cc]ol|[Pp]ic|[Pp]ointe|[Aa]iguille|[Bb]rèche|[Cc]roix|[Ff]ontaine|[Ss]ource|[Rr]ue|[Pp]ont|[Bb]ivouac|[Cc]halet|[Tt]our|[Gg]rotte|[Pp]lace|[Ss]entier|[Ll]ac|[Pp]as|[Bb]ois|[Tt]rou|[Gg]îte|[Bb]aume|[Cc]hemin|[Cc]ouloir|[Pp]ré|[Ff]orêt)(?:\\s(?:de|du|des|la|le|à))*[\\s-])(?:${PRENOMS})(?:-(?:${PRENOMS}))?\\s+(?!(?:Le|La|Les|De|Du|Des|En|Et|Au|Aux|À|Grosse|Gross|Noire|Blanche|Rouge|Percée|Plate|Levée|Larron|Sage|Pignon|Fendue|Longue|Fiche|Taillée|Haute|Brune|Avon|Lys|Benoît|Joseph)\\b)(?:de\\s)?\\p{Lu}[\\p{L}'’-]{2,}`, 'u');
const CIVIL = /(?:^|[\s(,;:])(?:M\.|Mr\.?|Mme\.?|Mlle|MM\.|Monsieur|Madame|Mademoiselle|[Ff]amille|[Ee]nfants?|[Vv]euve|[Dd]octeur|[Aa]bbé)\s+(?!Carle\b)(?:et\s+(?:M\.|Mme|Mr)\s+)?\p{Lu}[\p{L}'’-]+/u;
// Un rôle suivi d'un nom propre : « gardien : Jean », « propriétaire Durand », « appartient à Durand ».
const ROLE = /(?:[Gg]ardien(?:ne)?s?|GARDIEN(?:NE)?S?|[Pp]ropriétaires?|[Rr]esponsables?|[Gg]érant(?:e|s)?|[Bb]ergers?|[Bb]ergère|[Ee]xploitants?|[Éé]leveurs?|[Tt]enu(?:e)? par|[Gg]éré(?:e)? par|[Aa]ppartient à|[Pp]résident(?:e)?|[Cc]ontacte[rz]|[Cc]ontact|[Aa]ppele[rz]|[Dd]emande[rz] à|[Ss]'adresser à|chez|[Mm]erci(?: beaucoup)?(?: à)?|[Ss]ignaler à|[Vv]oir avec|[Ff]ournie?s? par|[Rr]emerci\w* (?:\w+ )?|[Rr]éalisée? par|[Cc]onstruite? par|[Rr]estaurée? par|[Aa]ménagée? par|[Pp]révenir)(?:\s+(?:est|sont|actuels?|actuelles?|depuis \d{4}|été|hiver))*\s*[:,-]?\s*(?:à\s)?(?!(?:Le|La|Les|L['’]|De|Un|Une|Il|Elle|En|Du|Au|Pas|ONF|CAF|Mairie|Refuge|Office|Commune|Parc|Pour|Et|Tél|Free|Orange|SFR|Bouygues|Ce|Cette|Non|Oui|Ouvert|Fermé|Juin|Juillet|Attention|Gîte|Club|Association|Possibilité|Syndicat|Communauté|Groupement|Privé|Conseil|Département|État|Région|Ville|Réservation|PNR|CAI|SAC|FFCAM)\b)\p{Lu}[\p{L}'’-]{2,}/u;
const CONTACT = /(?<![\p{L}])(?:tél|tel|téléphone|telephone|portable|mail|courriel|e-mail|fax|iban)\s*[.]?\s*(?:de réservation\s*)?:|(?<![\p{L}])iban(?![\p{L}])/iu;

export const nommeQuelquun = (s) => PERSONNE.test(s) || CIVIL.test(s) || ROLE.test(s);
/** Le texte sans contact ni nom ; `retires` reçoit ce qui est parti, pour relecture. */
export function nettoyer(texte, retires) {
  const o = [];
  for (const brute of (texte ?? '').replace(/\r/g, '').replace(/\[\/?(?:b|i|u|url|email|img|size|color|quote|list|\*)[^\]]*\]/gi, '').replace(/<[^>]*>/g, ' ').split('\n')) {
    let l = brute.replace(/\*([^*\n]+)\*/g, '$1').replace(/[ \t\u00a0]+/g, ' ').trim();
    // Une parenthèse qui ne contient qu'un contact ou un remerciement part seule ; le reste de la phrase est utile.
    l = l.replace(/\s?\(([^()]*)\)/g, (m, d) => { TEL.lastIndex = COURRIEL.lastIndex = 0; const non = TEL.test(d) || COURRIEL.test(d) || /\bmerci\b(?! d(?:e\b|['’]))/i.test(d); if (non) retires?.push(m.trim()); return non ? '' : m; });
    if (!l) { if (o.length && o.at(-1) !== '') o.push(''); continue; }
    const dehors = [];
    l = l.split(/(?<=[.!?;])\s+(?=[\p{Lu}(«"-])/u).filter((s) => {
      TEL.lastIndex = COURRIEL.lastIndex = 0;
      const non = TEL.test(s) || COURRIEL.test(s) || nommeQuelquun(s) || CONTACT.test(s); TEL.lastIndex = COURRIEL.lastIndex = 0;
      if (non) dehors.push(s); return !non;
    }).join(' ');
    if (dehors.length) retires?.push(...dehors);
    l = l.replace(LIEN, '').replace(/\b(?:site officiel|site internet|site web|site|wikipedia|plus d['’]infos?|voir|infos?)\s*:?\s*$/i, '').replace(/\(\s*\)/g, '').replace(/\s+([.,])/g, '$1').replace(/ {2,}/g, ' ').trim();
    if (l && /[\p{L}\d]/u.test(l)) o.push(l);
  }
  while (o.length && !o.at(-1)) o.pop();
  return o.join('\n').replace(/\n{3,}/g, '\n\n');
}

/** Le téléphone d'un refuge gardé ou d'un gîte. Une ligne qui dit « hors saison » ou « domicile » n'est pas celle du refuge. */
export function telephone(texte) {
  const refus = /hors[ -]?saison|domicile|perso|hiver|président|propriétaire|mairie|office|secours|vallée/i, trouves = [];
  for (const l of (texte ?? '').split(/\r?\n/)) {
    TEL.lastIndex = 0; let m;
    while ((m = TEL.exec(l))) {
      const autour = l.slice(Math.max(0, m.index - 25), m.index + m[0].length + 22), n = m[0].trim(), c = n.replace(/\(0\)/, '').replace(/[^\d+]/g, '');
      if (refus.test(autour) || c.replace('+', '').length < 9) continue;
      const mobile = /^(?:\+33|0033|0)[67]/.test(c); if (mobile && !/refuge|gîte|gite|réserv|reserv|été|gardien/i.test(autour)) continue;
      trouves.push({ n, mobile });
    }
  }
  const t = trouves.find((x) => !x.mobile) ?? trouves[0]; return t ? t.n.replace(/\(0\)\s?/, '').replace(/[.\-/]/g, ' ').replace(/\s+/g, ' ') : '';
}
/** Le site : celui dit officiel, sinon la première adresse ; ni réseau social, ni photo, ni courriel. */
export function site(texte) {
  const l = [...(texte ?? '').matchAll(/(site officiel\s*:?\s*)?((?:https?:\/\/|www\.)[^\s\])<,;]+)/gi)].filter((m) => !/facebook|instagram|photos?\.|flickr|wikipedia|refuges\.info|youtube|goo\.gl/i.test(m[2]));
  const m = l.find((x) => x[1]) ?? l[0]; if (!m) return '';
  const u = m[2].replace(/[.)]+$/, ''); return /^http/i.test(u) ? u : `https://${u}`;
}
const MOIS = 'janvier|février|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|toute l[’\']année|vacances scolaires|week-?ends?';
/** La phrase qui dit quand c'est ouvert, telle quelle. */
export function ouverture(propre) {
  const p = propre.split(/\n|(?<=[.!?])\s+/), t = new RegExp(MOIS, 'i');
  const i = p.findIndex((s) => /(ouvert|ouverture|gardé|gardée|gardiennage|fermé)/i.test(s) && (t.test(s) || t.test(p[p.indexOf(s) + 1] ?? '')));
  if (i < 0) return ''; let s = p[i].trim(); if (!t.test(s)) s += ' ' + p[i + 1].trim(); return s.length > 260 ? '' : s;
}
