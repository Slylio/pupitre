/* global window, document, AudioContext */
// Outils des essais du lecteur : serveur de fichiers, page prête à jouer, petites partitions.
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const SITE = fileURLToPath(new URL('../site/', import.meta.url)),
  TYPES = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.png': 'image/png',
    '.mp3': 'audio/mpeg',
  };

/** Sert site/ sur un port libre. */
export async function demarreServeur() {
  const serveur = createServer((q, r) => {
    const chemin = decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/\/$/, '/index.html'),
      fichier = join(SITE, normalize(chemin));
    if (!fichier.startsWith(SITE) || !existsSync(fichier) || !statSync(fichier).isFile()) {
      r.writeHead(404).end();
      return;
    }
    r.setHeader('content-type', TYPES[extname(fichier)] || 'application/octet-stream');
    createReadStream(fichier).pipe(r);
  });
  await new Promise(ok => serveur.listen(0, '127.0.0.1', ok));
  return { adresse: `http://localhost:${serveur.address().port}/`, ferme: () => serveur.close() };
}

/** `plus` : options de Chrome en plus. */
export const lanceNavigateur = (plus = []) =>
  chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--no-proxy-server', '--autoplay-policy=no-user-gesture-required', ...plus],
  });

/**
 * Ouvre l'appli avec ces partitions : {nom: xml}. `micro` : 'refuse', 'muet' ou 'chrome' (celui
 * du navigateur). `ecoute` : code qui remplace site/ecoute.js.
 * La page reçoit `window.etat`, l'état partagé du lecteur.
 */
export async function ouvreAppli(
  navigateur,
  adresse,
  partitions,
  { micro = 'refuse', ecoute, w = 1180, h = 820 } = {},
) {
  const contexte = await navigateur.newContext({
      viewport: { width: w, height: h },
      serviceWorkers: 'block',
    }),
    page = await contexte.newPage(),
    erreurs = [];
  page.on('pageerror', e => erreurs.push(e.message));
  await page.addInitScript(choix => {
    localStorage.setItem('pupitre-exemples', '1'); // bibliothèque vide au départ
    navigator.requestMIDIAccess = undefined;
    if (choix == 'chrome') return;
    navigator.mediaDevices.getUserMedia = async () => {
      if (choix == 'refuse') throw new DOMException('refusé', 'NotAllowedError');
      window.flux = new AudioContext().createMediaStreamDestination().stream;
      return window.flux;
    };
  }, micro);
  if (ecoute)
    await page.route('**/ecoute.js', q => q.fulfill({ contentType: 'text/javascript', body: ecoute }));
  await page.goto(adresse);
  await page.evaluate(async () => {
    window.etat = (await import('/js/etat.js')).etat;
    window.son = await import('/js/son.js');
  });
  // sans service worker, l'écran d'installation peut ne jamais venir : on ne l'attend pas
  await page
    .locator('#inst button', { hasText: 'Plus tard' })
    .click({ timeout: 1500 })
    .catch(() => {});
  await page.evaluate(() => (document.getElementById('inst').hidden = true));
  await page.setInputFiles(
    '#file',
    Object.entries(partitions).map(([nom, xml]) => ({
      name: nom + '.musicxml',
      mimeType: 'text/xml',
      buffer: Buffer.from(xml),
    })),
  );
  await page.waitForFunction(
    n => document.querySelectorAll('#rows .c').length == n,
    Object.keys(partitions).length,
  );
  const appli = {
    page,
    erreurs,
    evalue: (f, a) => page.evaluate(f, a),
    texte: id => page.textContent('#' + id),
    attend: ms => page.waitForTimeout(ms),
    jusqua: (f, a) => page.waitForFunction(f, a, { timeout: 30000 }),
    async ouvre(nom) {
      await page.click(`.c strong:text-is("${nom}")`);
      await page.waitForFunction(() => window.etat.pret, null, { timeout: 60000 });
    },
    /** Règle les mains et l'attente comme le ferait l'élève, puis reste à l'arrêt. */
    async mode(m) {
      for (const h of ['hl', 'hr']) {
        const b = page.locator('#' + h);
        if (await b.isDisabled()) continue;
        if (((await b.getAttribute('aria-pressed')) == 'true') != (m != 'ecoute')) await b.click();
      }
      if (m == 'ecoute') return;
      const attend = (await page.getAttribute('#attend', 'aria-checked')) == 'true';
      if (attend != (m == 'attente')) await page.click('#attend');
      // « M'attendre » écoute déjà : les essais préparent la suite à l'arrêt
      await appli.pause();
    },
    async pause() {
      if (await page.evaluate(() => window.etat.marche)) await page.click('#go');
    },
    /** Démarre et attend la première consigne, ou que le tempo tourne. */
    async demarre() {
      if (!(await page.evaluate(() => window.etat.marche))) await page.click('#go');
      await page.waitForFunction(
        () => window.etat.marche && (window.etat.marche != 'attente' || window.etat.ecoutes.length),
      );
    },
    async joue(...notes) {
      for (const k of notes) {
        await page.dispatchEvent(`#keys [data-k="${k}"]`, 'pointerdown');
        await page.waitForTimeout(90);
      }
    },
    boucle: (a, b) => page.evaluate(async m => (await import('/js/lecteur.js')).changeBoucle(m), [a, b]),
    async retour() {
      await page.click('#ret');
      await page.waitForTimeout(200);
    },
    ferme: () => contexte.close(),
  };
  return appli;
}

// ---------- Partitions ----------
const DUREES = {
  w: [16, 'whole'],
  h: [8, 'half'],
  q: [4, 'quarter'],
  e: [2, 'eighth'],
  Q: [6, 'quarter', 1],
};

/** « C4q » note, « C3+G3w » accord, « -e » silence. */
function note(x, portee) {
  const [duree, type, pointee] = DUREES[x.at(-1)],
    noms = x.slice(0, -1),
    fin = `<duration>${duree}</duration><voice>${portee == 2 ? 5 : 1}</voice><type>${type}</type>${pointee ? '<dot/>' : ''}${portee ? `<staff>${portee}</staff>` : ''}</note>`;
  if (noms == '-') return `<note><rest/>${fin}`;
  return noms
    .split('+')
    .map(
      (n, i) =>
        `<note>${i ? '<chord/>' : ''}<pitch><step>${n[0]}</step><octave>${n.at(-1)}</octave></pitch>${fin}`,
    )
    .join('');
}
const suite = (mesure, portee) =>
  mesure
    .split(' ')
    .map(x => note(x, portee))
    .join('');
const attributs = portees =>
  `<attributes><divisions>4</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time>${
    portees == 2
      ? '<staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef>'
      : '<clef><sign>G</sign><line>2</line></clef>'
  }</attributes>`;

/**
 * Partition à une ou plusieurs parties. Une partie : {droite, gauche?} (mesures en texte).
 * `plus` : ajouts par numéro de mesure de la première partie, {avant?, apres?}.
 */
export function partition(parties, { tempo = 100, plus = {} } = {}) {
  const liste = parties.map((_, i) => `<score-part id="P${i + 1}"><part-name>P</part-name></score-part>`);
  const corps = parties.map(({ droite, gauche }, p) => {
    const mesures = droite.map((m, i) => {
      const x = (p == 0 && plus[i]) || {};
      return `<measure number="${i + 1}">${i ? '' : attributs(gauche ? 2 : 1)}${i || p ? '' : `<sound tempo="${tempo}"/>`}${x.avant || ''}${suite(m, gauche ? 1 : 0)}${
        gauche ? `<backup><duration>16</duration></backup>${suite(gauche[i], 2)}` : ''
      }${x.apres || ''}</measure>`;
    });
    return `<part id="P${p + 1}">${mesures.join('')}</part>`;
  });
  return `<?xml version="1.0"?><score-partwise version="3.1"><part-list>${liste.join('')}</part-list>${corps.join('')}</score-partwise>`;
}
const barre = (cote, dedans) => `<barline location="${cote}">${dedans}</barline>`;
export const REPRISE = {
  debut: barre('left', '<repeat direction="forward"/>'),
  fin: barre('right', '<repeat direction="backward"/>'),
  volta: n => barre('left', `<ending type="start" number="${n}"/>`),
  finVolta: n => barre('right', `<ending type="stop" number="${n}"/><repeat direction="backward"/>`),
  voltaSansDebut: n => barre('right', `<ending type="discontinue" number="${n}"/>`),
};

export const HYMNE = partition([
  {
    droite: [
      'E4q E4q F4q G4q',
      'G4q F4q E4q D4q',
      'C4q C4q D4q E4q',
      'E4Q D4e D4h',
      'E4q E4q F4q G4q',
      'G4q F4q E4q D4q',
      'C4q C4q D4q E4q',
      'D4Q C4e C4h',
    ],
    gauche: ['C3h G3h', 'G2h G3h', 'C3h G3h', 'G2h G3h', 'C3h G3h', 'G2h G3h', 'C3h G3h', 'G2h C3h'],
  },
]);
export const LUNE = partition([{ droite: ['C4q C4q C4q D4q', 'E4h D4h'], gauche: ['C3+E3w', 'C3h G3h'] }], {
  tempo: 96,
});
/** Huit croches sur la même note, à 120 : une toutes les 250 ms. */
export const REPETEES = partition(
  [{ droite: ['C4e C4e C4e C4e C4e C4e C4e C4e', 'C4e C4e C4e C4e C4e C4e C4e C4e', 'C4w'] }],
  { tempo: 120 },
);
