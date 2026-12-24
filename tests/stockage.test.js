/* global window, caches */
// Bibliothèque, sauvegarde et conversion, avec un faux moteur : node --test tests/stockage.test.js
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { chromium } from 'playwright';

const SITE = new URL('../site/', import.meta.url).pathname;
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
};
const PARTITION = `<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note></measure></part></score-partwise>`;

// PDF de n pages blanches
function pdf(n) {
  const objets = [
    '<</Type/Catalog/Pages 2 0 R>>',
    `<</Type/Pages/Count ${n}/Kids[${Array.from({ length: n }, (_, i) => `${i + 3} 0 R`).join(' ')}]>>`,
    ...Array(n).fill('<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 280]>>'),
  ];
  let s = '%PDF-1.4\n';
  const pos = objets.map((o, i) => {
    const p = s.length;
    s += `${i + 1} 0 obj${o}endobj\n`;
    return p;
  });
  const x = s.length;
  s += `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n`;
  s += pos.map(p => String(p).padStart(10, '0') + ' 00000 n \n').join('');
  return [...Buffer.from(s + `trailer<</Size ${objets.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`)];
}

// Le faux moteur demande au serveur quoi répondre pour chaque page.
const FAUX_MOTEUR = `onmessage = async ({ data: d }) => {
  if (d.init) return postMessage({ pret: 1 });
  if (d.fin) return postMessage({ id: d.id, r: JSON.stringify({ xml: JSON.parse(d.pages)[0], suspectes: [] }) });
  const r = await (await fetch('../moteur?page=' + d.i, { cache: 'no-store' })).json();
  postMessage({ id: d.id, ...r });
};`;

const PUCE = 'vendor/ort-gpu/ort.jspi.min.mjs'; // un des fichiers réservés à la puce graphique

let serveur, base, contexte, page, profil, moteur, lues, remplace, modeles;
const contenu = u => remplace[u] ?? readFileSync(SITE + u);
const empreinte = u =>
  createHash('sha256')
    .update(u + '\0')
    .update(contenu(u))
    .digest('hex')
    .slice(0, 12);

before(async () => {
  serveur = createServer(async (q, r) => {
    const url = new URL(q.url, 'http://x'),
      u = decodeURIComponent(url.pathname).slice(1) || 'index.html';
    if (u == 'moteur') {
      const i = +url.searchParams.get('page');
      lues.push(i);
      return r.end(JSON.stringify(await moteur(i)));
    }
    if (u != 'fichiers.json' && remplace[u] === undefined && !existsSync(SITE + u)) {
      r.statusCode = 404;
      return r.end();
    }
    r.setHeader('content-type', TYPES[extname(u)] || 'application/octet-stream');
    if (u != 'fichiers.json') return r.end(remplace.corrompu == u ? 'abîmé' : contenu(u));
    const L = ['conv/conv-fil.js', 'conv/ort-fil.js', 'modeles/liste.json'];
    L.push('vendor/pdfjs/pdf.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs', ...Object.values(modeles));
    const F = L.map(u => ({ u, t: contenu(u).length, h: empreinte(u) }));
    r.end(
      JSON.stringify({ fichiers: [...F, { u: PUCE, t: contenu(PUCE).length, h: empreinte(PUCE), gpu: 1 }] }),
    );
  });
  await new Promise(ok => serveur.listen(0, '127.0.0.1', ok));
  base = `http://localhost:${serveur.address().port}/`;
});
after(() => serveur.close());

beforeEach(async t => {
  remplace = { 'conv/conv-fil.js': FAUX_MOTEUR, 'conv/ort-fil.js': 'onmessage = () => {};' };
  lues = [];
  modeles = {};
  moteur = () => ({ r: PARTITION });
  profil = mkdtempSync(join(tmpdir(), 'pupitre-'));
  contexte = await chromium.launchPersistentContext(profil, {
    executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--no-proxy-server'],
  });
  // bibliothèque vide au départ, sauf pour les essais des exemples
  if (!/exemples/.test(t.name))
    await contexte.addInitScript(() => window.localStorage.setItem('pupitre-exemples', '1'));
  page = await contexte.newPage();
});
afterEach(async () => {
  await contexte.close();
  rmSync(profil, { recursive: true, force: true });
});

const ouvre = async () => {
  await page.goto(base);
  await page.click('#inst button:text-is("Télécharger")', { timeout: 20000 });
};
const installe = async () => {
  await ouvre();
  await page.waitForSelector('#inst', { state: 'hidden' });
};
const fiches = (p = page) =>
  p.evaluate(async () => (await (await window.API('GET', 'liste')).json()).morceaux);
const envoie = (nom, octets, p = page) =>
  p.evaluate(
    async ([nom, o]) => {
      const f = new File([new Uint8Array(o)], nom);
      try {
        return await (await window.API('POST', 'envoi', { nom }, f)).json();
      } catch (e) {
        return { erreur: e.message };
      }
    },
    [nom, octets],
  );
const action = (p, q, corps) =>
  page.evaluate(async ([p, q, c]) => void (await window.API('POST', p, q, c)), [p, q, corps]);
const zip = (json, fichiers = {}) =>
  page.evaluate(
    async ([j, f]) => {
      const z = new window.JSZip();
      z.file('pupitre.json', JSON.stringify(j));
      for (const k in f) z.file(k, f[k]);
      return [...(await z.generateAsync({ type: 'uint8array' }))];
    },
    [json, fichiers],
  );
async function attends(f, quoi) {
  for (let i = 0; i < 150; i++) {
    if (await f()) return;
    await new Promise(r => setTimeout(r, 100));
  }
  assert.fail('délai dépassé : ' + quoi);
}
const finie = () =>
  attends(async () => (await fiches()).every(m => /pret|erreur/.test(m.etat)), 'conversion');
const XML = [...Buffer.from(PARTITION)];

test('une sauvegarde malformée ne casse pas la bibliothèque', async () => {
  await installe();
  await envoie('Ode.musicxml', XML);
  const mauvaise = await zip(
    { v: 1, meta: [{ id: 'zz', etat: 'pret' }, { id: 'yy' }, null, { id: 7 }], dossiers: [3, 'A/B'] },
    { 'data/zz.xml': PARTITION },
  );
  const r = await envoie('s.zip', mauvaise);
  assert.equal(r.message, 'Bibliothèque restaurée : 1 partition ajoutée, 3 illisibles.');
  assert.equal((await envoie('t.zip', await zip({ v: 1 }))).erreur, 'cette sauvegarde est abîmée.');
  await page.reload();
  assert.deepEqual((await fiches()).map(m => m.nom).sort(), ['Ode', 'Sans titre']);
});

test('restaurer garde le présent et rend ce qui manque', async () => {
  await installe();
  await envoie('Ode.musicxml', XML);
  await envoie('Air.musicxml', XML);
  const [air, ode] = await fiches();
  const sauvegarde = await page.evaluate(async () => [
    ...new Uint8Array(await (await window.API.sauve()).arrayBuffer()),
  ]);
  await action('infos', { source: ode.id }, JSON.stringify({ progres: 80 }));
  await action('supprimer', { source: air.id });
  const r = await envoie('s.zip', sauvegarde);
  assert.equal(r.message, 'Bibliothèque restaurée : 1 partition ajoutée, 1 déjà présente.');
  const L = await fiches();
  assert.deepEqual(
    L.map(m => [m.nom, m.progres]),
    [
      ['Air', undefined],
      ['Ode', 80],
    ],
  );
  const xml = await page.evaluate(
    async s => (await window.API('GET', 'partition', { source: s })).text(),
    air.id,
  );
  assert.equal(xml, PARTITION);
});

test('une conversion coupée reprend à la page suivante', async () => {
  await installe();
  let bloque = true;
  moteur = i => (i == 2 && bloque ? new Promise(() => {}) : { r: PARTITION });
  await envoie('Suite.pdf', pdf(4));
  await attends(() => lues.includes(2), 'page 3');
  bloque = false;
  await page.reload();
  await finie();
  const [m] = await fiches();
  assert.equal(m.etat, 'pret');
  assert.deepEqual(m.pages_ratees, []);
  assert.deepEqual(lues, [0, 1, 2, 2, 3]);
});

test("une page qui arrête l'appli deux fois est sautée", async () => {
  await installe();
  moteur = i => (i == 1 ? new Promise(() => {}) : { r: PARTITION });
  await envoie('Suite.pdf', pdf(3));
  for (let k = 1; k <= 2; k++) {
    await attends(() => lues.filter(i => i == 1).length == k, 'page 2, passage ' + k);
    await page.reload();
  }
  await finie();
  const [m] = await fiches();
  assert.equal(m.etat, 'pret');
  assert.deepEqual(m.pages_ratees, [2]);
  assert.deepEqual(lues, [0, 1, 1, 2]);
});

test("une conversion refaite qui échoue garde l'ancienne partition", async () => {
  await installe();
  await envoie('Air.pdf', pdf(1));
  await finie();
  moteur = () => ({ erreur: 'raté' });
  await action('reconvertir', { source: (await fiches())[0].id });
  await finie();
  const [m] = await fiches();
  assert.equal(m.etat, 'pret');
  assert.match(m.message, /Aucune portée/);
});

test("un fichier lourd abîmé n'est pas gardé", async () => {
  remplace.corrompu = 'modeles/liste.json';
  await ouvre();
  await page.waitForSelector('text=Téléchargement interrompu');
  assert.match(await page.textContent('#inst'), /n'est pas le bon/);
  remplace.corrompu = null;
  await page.click('text=Reprendre');
  await page.waitForSelector('#inst', { state: 'hidden' });
});

test('une panne technique est dite comme telle', async () => {
  await installe();
  moteur = () => ({ erreur: 'Modèle absent.', technique: true, fatale: true });
  await envoie('Air.pdf', pdf(2));
  await finie();
  assert.equal((await fiches())[0].message, 'Modèle absent.');
  assert.deepEqual(lues, [0]);
});

test('la base se rouvre après une coupure', async () => {
  await installe();
  await envoie('Ode.musicxml', XML);
  const c = await contexte.newCDPSession(page);
  const origin = base.slice(0, -1);
  await c.send('Storage.clearDataForOrigin', { origin, storageTypes: 'indexeddb' });
  assert.deepEqual(await envoie('Air.musicxml', XML), {});
  assert.equal((await fiches()).length, 1);
});

test('deux onglets ne convertissent pas le même morceau', async () => {
  await installe();
  const autre = await contexte.newPage();
  await autre.goto(base);
  await autre.waitForFunction(() => window.API && window.PUPITRE_INSTALLE);
  let libere;
  const attente = new Promise(r => (libere = r));
  moteur = async () => (await attente, { r: PARTITION });
  await envoie('Air.pdf', pdf(1));
  await attends(() => lues.length == 1, 'première lecture');
  await autre.evaluate(() => void window.API.file());
  await new Promise(r => setTimeout(r, 800));
  libere();
  await finie();
  assert.deepEqual(lues, [0]);
  assert.equal((await fiches(autre))[0].etat, 'pret');
});

test("sans convertisseur, le PDF est gardé et l'écran de téléchargement revient", async () => {
  await page.goto(base);
  await page.click('#inst button:text-is("Plus tard")', { timeout: 20000 });
  await envoie('Air.pdf', pdf(1));
  await page.waitForSelector('#inst button:text-is("Télécharger")');
  assert.equal((await fiches())[0].etat, 'attente');
  await page.click('#inst button:text-is("Télécharger")');
  await finie();
  const [m] = await fiches();
  assert.equal(m.etat, 'pret');
  assert.match(m.vignette, /^data:image\/jpeg/);
});

test("une mise à jour s'applique toute seule en une seule ouverture", async () => {
  await installe();
  remplace['conv/conv-fil.js'] = FAUX_MOTEUR + '// neuf';
  const servi = () =>
    page.evaluate(async () => (await (await fetch('conv/conv-fil.js')).text()).slice(-4)).catch(() => ''); // page en train de se recharger
  assert.notEqual(await servi(), 'neuf');
  remplace['nouveautes.json'] = JSON.stringify({ id: 'neuf', points: ['Un correctif.'] });
  // nouvelle version légère : le service worker change aussi
  remplace['sw.js'] = readFileSync(SITE + 'sw.js', 'utf8').replace(
    /const V = '[^']+'/,
    "const V = 'pupitre-neuf'",
  );
  await page.reload();
  await attends(async () => (await servi()) == 'neuf', 'mise à jour');
  await attends(async () => (await page.textContent('#version')) == 'Version neuf', 'numéro de version');
  await page.waitForSelector('dialog[open] #nouv li');
  await page.click('dialog[open] button:text-is("Compris")');
  await page.reload();
  await page.waitForTimeout(1500);
  assert.equal(await page.isVisible('dialog[open]'), false);
});

const pucePrete = () => page.evaluate(() => window.PUPITRE_INSTALLE.gpu());
const puceGardee = () =>
  page.evaluate(
    async u => (await (await caches.open('pupitre-lourd')).keys()).some(r => r.url.includes(u)),
    PUCE,
  );
const feintPuce = (allumee = '1') =>
  contexte.addInitScript(allumee => {
    if (allumee) localStorage.setItem('pupitre-puce', allumee);
    const gpu = { requestAdapter: async () => ({ info: { isFallbackAdapter: false } }) };
    Object.defineProperty(navigator, 'gpu', { value: gpu, configurable: true });
  }, allumee);

test('sans puce graphique, ses fichiers ne sont pas téléchargés', async () => {
  await contexte.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }));
  await installe();
  await page.reload();
  await page.waitForTimeout(1500);
  assert.equal(await puceGardee(), false);
  assert.equal(await pucePrete(), false);
  await envoie('Air.pdf', pdf(1));
  await finie();
  const [m] = await fiches();
  assert.equal(m.etat, 'pret');
  assert.equal(m.temps.gpu, false);
});

test('avec une puce graphique, ses fichiers viennent avec le reste', async () => {
  await feintPuce();
  await installe();
  assert.equal(await puceGardee(), true);
  assert.equal(await pucePrete(), true);
});

test('la puce graphique est éteinte au départ ; le réglage la prépare sans rien demander', async () => {
  await feintPuce(null);
  await installe();
  assert.equal(await puceGardee(), false);
  await page.evaluate(() => window.API.puce.regle(true));
  await attends(() => pucePrete().catch(() => false), 'fichiers de la puce');
  assert.equal(await page.isVisible('#inst'), false);
});

test('aucune portée trouvée avec la puce : la page est relue sans elle, qui est écartée', async () => {
  remplace['conv/ort-fil.js'] = `onmessage = ({ data: d }) => {
    if (!d.gpu) return;
    postMessage({ gpu: { choix: { segnet: 'gpu', encoder: 'gpu' }, pannes: 0 } });
    postMessage({ temps: ['segnet', 'gpu', 5] });
  };`;
  moteur = () => ({ r: lues.length == 1 ? 'vide{"encre":5}' : PARTITION });
  await feintPuce();
  await installe();
  await envoie('Air.pdf', pdf(1));
  await finie();
  assert.deepEqual(lues, [0, 0]);
  assert.equal((await fiches())[0].etat, 'pret');
  const garde = k => page.evaluate(k => localStorage.getItem(k), k);
  assert.deepEqual(JSON.parse(await garde('pupitre-gpu')).choix, { segnet: 'cpu', encoder: 'cpu' });
  assert.equal(await garde('pupitre-fils'), null); // les fils ne sont pas accusés à sa place
});

test("un modèle remplacé : l'ancien lot sert jusqu'au bout, puis disparaît", async () => {
  const liste = n => JSON.stringify({ 'decoder.onnx': { taille: 6e6, parts: [n] } });
  const gardes = () =>
    page.evaluate(async () =>
      (await (await caches.open('pupitre-lourd')).keys()).map(r => new URL(r.url).pathname),
    );
  const sert = () => page.evaluate(async () => (await fetch('modeles/liste.json')).text());
  modeles = { ancien: 'modeles/ancien.0.bin' };
  remplace['modeles/ancien.0.bin'] = 'a'.repeat(6e6);
  remplace['modeles/liste.json'] = liste('ancien.0.bin');
  await installe();
  modeles = { neuf: 'modeles/neuf.0.bin' };
  delete remplace['modeles/ancien.0.bin']; // il n'est plus en ligne non plus
  remplace['modeles/neuf.0.bin'] = 'n'.repeat(6e6);
  remplace['modeles/liste.json'] = liste('neuf.0.bin');
  remplace['sw.js'] = readFileSync(SITE + 'sw.js', 'utf8').replace(
    /const V = '[^']+'/,
    "const V = 'pupitre-neuf'",
  );
  await page.reload();
  const bouton = '#inst button:text-is("Télécharger")';
  await page.waitForSelector(bouton);
  assert.equal(await sert(), liste('ancien.0.bin'));
  assert.equal(
    await page.evaluate(async () => (await (await fetch('modeles/ancien.0.bin')).text()).length),
    6e6,
  );
  await envoie('Air.pdf', pdf(1)); // la conversion marche avec l'ancien lot, sans attendre
  await finie();
  assert.equal((await fiches())[0].etat, 'pret');
  await page.click(bouton);
  await page.waitForSelector('#inst', { state: 'hidden' });
  assert.equal(await sert(), liste('neuf.0.bin'));
  const G = await gardes();
  assert.equal(G.includes('/modeles/ancien.0.bin'), false);
  assert.equal(G.includes('/modeles/neuf.0.bin'), true);
  assert.equal((await fiches()).length, 1);
});

const titres = () => page.$$eval('#rows .c strong', L => L.map(e => e.textContent));
const EXEMPLES = [
  ['Au clair de la lune', 1],
  ['Lettre à Élise (Beethoven)', 3],
  ['Maple Leaf Rag (Joplin)', 4],
  ['Prélude en do majeur (Bach)', 2],
];

test('les exemples arrivent à la première ouverture et se jouent hors ligne sans rien télécharger', async () => {
  await page.goto(base);
  await page.click('#inst button:text-is("Plus tard")', { timeout: 20000 });
  assert.deepEqual(
    (await fiches()).map(m => [m.nom, m.niveau]),
    EXEMPLES,
  );
  assert.equal(await page.isVisible('#exemples'), false);
  await contexte.setOffline(true);
  await page.reload();
  await page.click('#inst button:text-is("Plus tard")', { timeout: 20000 }).catch(() => {});
  // le fil qui capte le micro se charge à part : lui aussi doit être là
  await page.evaluate(() => new window.AudioContext().audioWorklet.addModule('js/capteur.js'));
  for (const [nom] of EXEMPLES) {
    await page.click(`.c strong:text-is("${nom}")`);
    await page.waitForSelector('#go:enabled', { timeout: 60000 });
    assert.equal(await page.isEnabled('#hl'), true, nom);
    await page.click('#ret');
  }
});

test('les exemples supprimés ne reviennent pas seuls, la commande les rend sans doublon', async () => {
  await page.goto(base);
  await page.click('#inst button:text-is("Plus tard")', { timeout: 20000 });
  for (const m of await fiches())
    if (!/Bach/.test(m.nom)) await action('supprimer', { source: m.id });
    else await action('deplacer', { source: m.id, nom: 'Mon prélude' });
  await page.reload();
  await page.waitForSelector('#rows .c');
  assert.deepEqual(await titres(), ['Mon prélude']);
  await page.click('#inst button:text-is("Plus tard")', { timeout: 20000 });
  await page.click('#exemples');
  await page.waitForSelector('#exemples', { state: 'hidden' });
  assert.deepEqual(await titres(), [
    'Au clair de la lune',
    'Lettre à Élise (Beethoven)',
    'Maple Leaf Rag (Joplin)',
    'Mon prélude',
  ]);
  for (const m of await fiches()) await action('supprimer', { source: m.id });
  await page.reload();
  await page.waitForSelector('#vide');
  assert.deepEqual(await fiches(), []);
});

test("les exemples ne s'ajoutent pas d'office à une bibliothèque déjà remplie", async () => {
  // une bibliothèque d'avant les exemples : un morceau, et aucune trace de leur ajout
  await page.goto(base);
  await page.click('#inst button:text-is("Plus tard")', { timeout: 20000 });
  for (const m of await fiches()) await action('supprimer', { source: m.id });
  await envoie('Ode.musicxml', XML);
  await page.evaluate(() => window.localStorage.removeItem('pupitre-exemples'));
  await page.reload();
  await page.waitForSelector('#rows .c');
  assert.deepEqual(await titres(), ['Ode']);
  assert.equal(await page.isVisible('#exemples'), true);
  // et vider cette bibliothèque ensuite ne les fait pas venir non plus
  await action('supprimer', { source: (await fiches())[0].id });
  await page.reload();
  await page.waitForSelector('#vide');
});
