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
- `site/ecoute.js` : reconnaissance des notes au micro
- `site/stock.js` : données gardées sur l'appareil (IndexedDB), file de conversion, sauvegarde
- `site/installe.js`, `outils/sw.modele.js` : installation et mode hors ligne
- `site/conv/`, `outils/python/` : lecture des PDF (homr dans Pyodide, modèles dans ONNX Runtime Web)
- `site/conv/gpu.js`, `gpu-fil.js`, `site/vendor/ort-gpu/` : les deux gros modèles d'image sur la puce graphique
  (WebGPU et JSPI : Safari 27, Chrome 137), si un essai sur l'appareil la montre juste et plus rapide. Ces 18 Mo ne
  sont téléchargés que si on allume « Puce graphique » dans les réglages (éteint au départ). `?gpu=non` s'en passe, `?gpu=force` accepte une puce simulée.
- `site/exemples/`, `outils/exemples.py` : quatre morceaux libres de droits, ajoutés à la première ouverture
- `outils/construire.py` : prépare les modèles, la liste des fichiers et le service worker

## Travailler dessus

    npm install
    npx eslint . && npx prettier --check .
    npm test
    python outils/construire.py --rapide   # après toute modification de site/

## Licence

Code : AGPL-3.0, comme homr. Modèles (`site/modeles/`) : CC BY-SA 4.0, d'après homr. Voir `site/licences.html` pour les autres composants.
