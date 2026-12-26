# Pupitre

Apprendre ses propres partitions au piano, sur iPad, sans serveur. On ajoute un PDF, il est lu sur
l'appareil, puis Pupitre joue, écoute au micro, attend la bonne note et répète les passages difficiles.

## Mettre en ligne

`site/` est un site statique : n'importe quel hébergement en https convient. Avec GitHub Pages, pousser ce
dépôt puis choisir *Settings > Pages > Source : GitHub Actions* (`.github/workflows/pages.yml`).

## Installer sur l'iPad

Ouvrir l'adresse dans Safari, *Partager > Sur l'écran d'accueil*, puis ouvrir Pupitre depuis son icône.
Au premier lancement, il télécharge 225 Mo ; ensuite, il marche sans internet.

## Organisation

- `site/js/` : le lecteur et la bibliothèque (modules, sans outil de construction)
- `site/js/micro.js`, `capteur.js` : son brut du micro, daté, sans trou même si la page se fige
- `site/ecoute.js` : reconnaissance des notes. `Oreille` reçoit le son, date les attaques et compare l'après à l'avant ;
  `Ecoute` dit si les notes attendues d'une étape viennent d'être jouées (`ok`, `quand`), ou une autre (`faux`)
- `site/ecoute-arbres.js` : petits arbres de décision, que lit `ecoute.js`, appris sur des prises simulées à partir de pianos libres ; ne pas modifier à la main
- `site/js/notes.js` : à quelle étape compte chaque note jouée, et lesquelles sont fausses
- `site/js/essai.js` : écran « Tester le micro » (Réglages > Micro > Tester) : niveau, dernière note reconnue, et
  enregistrement de 20 s à envoyer (`micro.wav` et `micro.json` : notes, bruit de fond, réglages du micro)
- `site/js/lire.js` : partition en pleine page, sans repères : le PDF d'origine, sinon une gravure
- `site/js/learn/` : partie Learn. `ecran.js` liste les exercices et dit comment en ajouter un ; `reponse.js` écoute
  l'écran, le micro ou un clavier MIDI ; `progres.js` retient ce que l'élève sait
- `site/stock.js` : données gardées sur l'appareil (IndexedDB), file de conversion, sauvegarde
- `site/installe.js`, `outils/sw.modele.js` : installation et mode hors ligne
- `site/conv/`, `outils/python/` : lecture des PDF (homr dans Pyodide, modèles dans ONNX Runtime Web)
- `outils/python/rythme.py` : corrige l'instant des notes et les liaisons de tenue que homr place mal
- `site/conv/gpu.js`, `gpu-fil.js`, `site/vendor/ort-gpu/` : les deux gros modèles d'image sur la puce graphique
  (WebGPU et JSPI : Safari 27, Chrome 137), si un essai sur l'appareil la montre juste et plus rapide. Ces 18 Mo ne
  sont téléchargés que si on allume « Puce graphique » dans les réglages (éteint au départ). `?gpu=non` s'en passe, `?gpu=force` accepte une puce simulée.
- `site/exemples/`, `outils/exemples.py` : quatre morceaux libres de droits, ajoutés à la première ouverture
- `outils/construire.py` : prépare les modèles, la liste des fichiers et le service worker

## Travailler dessus

    npm install
    npx eslint . && npx prettier --check .
    npm test
    TABLEAU=1 node --test tests/ecoute.test.js   # banc d'essai : taux de reconnaissance par cas
    python outils/construire.py --rapide   # après toute modification de site/

Le banc d'essai mélange les échantillons de piano du site et du bruit (`tests/ecoute.simulateur.js`) : notes justes,
voisines, répétées, accords, pédale, gammes rapides. `tests/micro.test.js` va du micro de Chrome jusqu'au bilan.
Les essais du navigateur sont sensibles à la charge : les lancer un fichier à la fois sur une petite machine.

## Licence

Code : AGPL-3.0, comme homr. Modèles (`site/modeles/`) : CC BY-SA 4.0, d'après homr. Voir `site/licences.html` pour les autres composants.
