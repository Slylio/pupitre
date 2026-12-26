// Service worker : mode hors ligne, et en-têtes d'isolation qui permettent le calcul sur plusieurs cœurs.
// Ce fichier est un modèle : outils/construire.py en tire site/sw.js.
const V = 'pupitre-efd3e80496b0';
const LOURD = 'pupitre-lourd';
const LEGERS = ["LICENCE-AGPL.txt", "ecoute-arbres.js", "ecoute.js", "exemples/au-clair-de-la-lune.xml", "exemples/bach-prelude.xml", "exemples/lettre-a-elise.xml", "exemples/maple-leaf-rag.xml", "icone-180.png", "icone.png", "index.html", "installe.js", "js/api.js", "js/bibliotheque.js", "js/boucle.js", "js/capteur.js", "js/clavier.js", "js/dialogue.js", "js/ecran.js", "js/entrees.js", "js/essai.js", "js/etat.js", "js/learn/choix.js", "js/learn/ecran.js", "js/learn/melodies.js", "js/learn/notes-logique.js", "js/learn/notes.js", "js/learn/octaves.js", "js/learn/oreille-partie.js", "js/learn/oreille.js", "js/learn/portee.js", "js/learn/progres.js", "js/learn/reponse.js", "js/lecteur.js", "js/lire.js", "js/micro.js", "js/notes.js", "js/partition.js", "js/principal.js", "js/reglages.js", "js/resultats.js", "js/son.js", "js/util.js", "learn-notes.css", "learn-oreille.css", "learn.css", "licences.html", "lire.css", "manifest.json", "nouveautes.json", "stock.js", "style.css", "vendor/jszip.min.js", "vendor/opensheetmusicdisplay.min.js", "fichiers.json"];

self.addEventListener('install', e =>
  e.waitUntil(
    caches
      .open(V)
      .then(c =>
        Promise.all(
          LEGERS.map(async u => {
            // l'adresse change avec la version : un hébergeur ne peut pas resservir l'ancien fichier
            const r = await fetch(u + '?v=' + V, { cache: 'reload' });
            if (!r.ok) throw Error(u + ' : ' + r.status);
            await c.put(u, r);
          }),
        ),
      )
      .then(() => self.skipWaiting()),
  ),
);

self.addEventListener('activate', e =>
  e.waitUntil(
    caches
      .keys()
      .then(noms => Promise.all(noms.filter(n => n.startsWith('pupitre-') && n !== V && n !== LOURD).map(n => caches.delete(n))))
      .then(() => self.clients.claim()),
  ),
);

function isole(r) {
  if (!r || r.status === 0 || r.type === 'opaque') return r;
  const h = new Headers(r.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Embedder-Policy', 'require-corp');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
}

async function repond(req, url) {
  const accueil = req.mode === 'navigate' && /\/(index\.html)?$/.test(url.pathname);
  const cle = accueil ? new URL('./index.html', self.registration.scope).href : url.origin + url.pathname;
  const leger = await (await caches.open(V)).match(cle);
  if (leger) return isole(leger);
  // « no-store » : installe.js télécharge lui-même les fichiers lourds pour montrer la progression
  if (req.cache !== 'no-store') {
    // « actif.json », écrit par installe.js, donne l'empreinte de chaque fichier du lot complet
    const c = await caches.open(LOURD),
      actif = await (await c.match(new URL('actif.json', self.registration.scope).href))?.json(),
      lourd = await c.match(actif?.[cle] ? cle + '?h=' + actif[cle] : cle);
    if (lourd) return isole(lourd);
  }
  return isole(await fetch(req));
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method === 'GET' && url.origin === location.origin) e.respondWith(repond(e.request, url));
});
