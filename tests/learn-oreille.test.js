/* global window, document, BaseAudioContext, AudioNode, AudioDestinationNode, AudioBufferSourceNode, OscillatorNode */
// L'exercice « Oreille » : ses règles seules, puis dans un vrai navigateur.
//   node --test tests/learn-oreille.test.js
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { Ecoute, Oreille } from '../site/ecoute.js';
import { chargeSons, ecoute, enregistre, hasard, SR } from './ecoute.simulateur.js';
import { estPartiel, octavesDe } from '../site/js/learn/octaves.js';
import { demarreServeur, lanceNavigateur, LUNE, ouvreAppli } from './moteur.outils.js';

const garde = {}; // mémoire locale, absente de Node
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: k => garde[k] ?? null, setItem: (k, v) => (garde[k] = v) },
});
const { Partie, ramene } = await import('../site/js/learn/oreille-partie.js');
const vide = () => Object.keys(garde).forEach(k => delete garde[k]);

// ---------- Règles ----------
test('réponse : juste, fausse comptée une fois, confusion notée, à retrouver avant de continuer', () => {
  vide();
  const p = new Partie('repere', hasard(1));
  assert.deepEqual(p.notes, [60, 62, 64]);
  p.suivante();
  assert.equal(p.repond(p.k), 'juste');
  assert.equal(p.repond(p.k), null, 'question close');
  assert.deepEqual([p.serie, p.record], [1, 1]);
  while (p.id != 64) p.suivante();
  assert.equal(p.repond(65), 'faux');
  assert.equal(p.repond(67), 'encore');
  assert.equal(p.repond(64), 'retrouvee');
  assert.deepEqual([p.serie, p.record], [0, 1]);
  assert.deepEqual(p.confusions(), [{ id: 64, pour: 65, fois: 1 }]);
  assert.equal(p.progres.suivi(64).total, 1, 'une seule réponse comptée');
  assert.deepEqual(p.recentes, [1, 0]);
});

test('progression : une note à la fois, après assez de bonnes réponses, et gardée', () => {
  vide();
  const p = new Partie('repere', hasard(2)),
    neuves = [];
  for (let i = 0; i < 600 && p.notes.length < 13; i++) {
    p.suivante();
    p.repond(p.k);
    const n = p.avance();
    if (n) neuves.push(n);
  }
  assert.deepEqual(neuves, [65, 67, 69, 71, 72, 61, 63, 66, 68, 70]);
  assert.equal(new Partie('repere').notes.length, 13);
  assert.equal(
    new Partie('octaves').notes.length,
    12,
    'plusieurs octaves : les notes apprises, sans do aigu',
  );
  assert.deepEqual(new Partie('absolu').notes, [60, 64, 67], 'sans repère : progression à part');
});

test('trop d’erreurs : aucune note de plus', () => {
  vide();
  const p = new Partie('repere', hasard(3));
  for (let i = 0; i < 60; i++) {
    p.suivante();
    if (i % 3) p.repond(p.k);
    else {
      p.repond(71);
      p.repond(p.k);
    }
    assert.equal(p.avance(), null);
  }
});

test('octaves : sur une seule, do et do aigu diffèrent, sauf au piano ; sur plusieurs, le nom suffit', () => {
  vide();
  const p = new Partie('repere', hasard(4));
  p.progres.ouvre(8);
  while (p.id != 72) p.suivante();
  assert.equal(p.repond(60), 'faux');
  while (p.id != 72 || p.etat != 'question') p.suivante();
  assert.equal(p.repond(48, { piano: true }), 'juste');
  const vues = new Set(),
    q = new Partie('absolu', hasard(5));
  let avant = 0;
  for (let i = 0; i < 60; i++) {
    q.suivante();
    const octave = Math.floor(q.k / 12);
    assert.notEqual(octave, avant, 'sans repère, l’octave change à chaque fois');
    vues.add((avant = octave));
    assert.equal(q.repond(ramene(q.k)), 'juste');
  }
  assert.equal(vues.size, 3);
});

test('micro : la première fausse note est à rejouer, la seconde compte', () => {
  vide();
  const p = new Partie('repere', hasard(6)),
    micro = { piano: true, micro: true };
  while (p.id != 62) p.suivante();
  assert.equal(p.repond(65, { ...micro, t: 10 }), 'doute');
  assert.equal(p.repond(53, { ...micro, t: 10.3 }), null, 'encore la même frappe');
  assert.equal(p.recentes.length, 0);
  assert.equal(p.repond(53, { ...micro, t: 12 }), 'faux');
  assert.deepEqual(p.confusions(), [{ id: 62, pour: 65, fois: 1 }]);
  p.repond(62, micro);
  while (p.id != 62 || p.etat != 'question') p.suivante();
  p.repond(65, { ...micro, t: 20 });
  assert.equal(p.repond(38, { ...micro, t: 21 }), 'juste', 'mal entendue puis juste : aucune erreur');
});

// ---------- Dans le navigateur ----------
let serveur, navigateur, sons;
before(async () => {
  serveur = await demarreServeur();
  navigateur = await lanceNavigateur();
  sons = await chargeSons(navigateur, serveur.adresse);
});
after(async () => {
  await navigateur?.close();
  serveur?.ferme();
});

test('reconnaissance : la bonne note à toute octave, jamais une autre à sa place', () => {
  const alea = hasard(7),
    rates = [],
    pieges = [];
  let entendues = 0;
  /** On attend `id`, l'élève joue `k` : ce que l'exercice en ferait. */
  const essaie = (id, k) => {
    const signal = enregistre(sons, [[k, 0.6, 0.8, 0.3]], 1.4, alea),
      o = new Oreille(SR),
      L = octavesDe(id).map(a => {
        const e = new Ecoute(o);
        e.attendre([a], 0.4);
        return e;
      });
    // comme dans reponse.js
    return ecoute(signal, o, 0.4, 1.4, t => {
      for (const e of L) {
        e.trame(t);
        const [a] = e.att;
        if (!e.fini()) continue;
        if (!estPartiel(o, a, e.quand.get(a))) return true;
        e.ok.clear();
        e.reprend(a, t, e.quand.get(a));
      }
    });
  };
  for (let id = 60; id < 72; id++)
    for (let k = 40; k <= 88; k++) {
      const juste = (k - id) % 12 == 0;
      if (juste) entendues++;
      if (!!essaie(id, k) != juste) (juste ? rates : pieges).push([id, k]);
    }
  if (process.env.TABLEAU) console.log({ entendues, rates, pieges });
  assert.ok(rates.length <= 1, `ratées : ${JSON.stringify(rates)}`);
  assert.ok(pieges.length <= 1, `prises pour justes : ${JSON.stringify(pieges)}`);
});

/**
 * Note ce que l'appli joue : `window.notes` [{k, at}], `window.sinus` pour les sons de secours. Le faux micro
 * entend le haut-parleur de l'appli, et `window.piano(k)` : le vrai piano de l'élève.
 */
function espionne() {
  window.notes = [];
  window.sinus = 0;
  const lis = window.fetch,
    decode = BaseAudioContext.prototype.decodeAudioData,
    relie = AudioNode.prototype.connect,
    part = AudioBufferSourceNode.prototype.start,
    sinus = OscillatorNode.prototype.start,
    pistes = {};
  window.fetch = async (u, o) => {
    const k = /piano\/(\d+)\.mp3/.exec(u)?.[1];
    if (k && window.sansPiano) throw Error('hors ligne');
    if (k && window.lent) await new Promise(ok => setTimeout(ok, window.lent));
    const r = await lis(u, o);
    if (k) {
      const b = await r.arrayBuffer();
      b.k = +k;
      r.arrayBuffer = async () => b;
    }
    return r;
  };
  BaseAudioContext.prototype.decodeAudioData = function (d, ok, ko) {
    return decode.call(this, d, b => ((b.k = d.k), (pistes[d.k] = b), ok(b)), ko);
  };
  AudioNode.prototype.connect = function (vers, ...x) {
    if (vers instanceof AudioDestinationNode && this instanceof window.DynamicsCompressorNode) {
      window.ac = this.context;
      window.micro = this.context.createMediaStreamDestination();
      window.sortie = this.context.createAnalyser();
      relie.call(this, window.sortie);
      const g = this.context.createGain();
      g.gain.value = 0.6;
      relie.call(relie.call(this, g), window.micro);
    }
    return relie.call(this, vers, ...x);
  };
  AudioBufferSourceNode.prototype.start = function (at, ...x) {
    if (this.buffer.k && !this.eleve)
      window.notes.push({
        k: Math.round(this.buffer.k + 12 * Math.log2(this.playbackRate.value)),
        at: at ?? this.context.currentTime,
      });
    return part.call(this, at, ...x);
  };
  OscillatorNode.prototype.start = function (...x) {
    window.sinus++;
    return sinus.call(this, ...x);
  };
  window.piano = k => {
    const s = window.ac.createBufferSource(),
      g = window.ac.createGain(),
      r = Object.keys(pistes).sort((a, b) => Math.abs(a - k) - Math.abs(b - k))[0];
    s.eleve = true;
    s.buffer = pistes[r];
    s.playbackRate.value = 2 ** ((k - r) / 12);
    g.gain.value = 0.35;
    g.gain.setTargetAtTime(0, window.ac.currentTime + 0.7, 0.12);
    relie.call(relie.call(s, g), window.micro);
    s.start();
  };
  /** Niveau de sortie de l'appli. */
  window.niveau = () => {
    const x = new Float32Array(2048);
    window.sortie.getFloatTimeDomainData(x);
    return x.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
  };
  navigator.mediaDevices.getUserMedia = async () => {
    if (window.refuse) throw new window.DOMException('refusé', 'NotAllowedError');
    window.ouvertures = (window.ouvertures ?? 0) + 1;
    return window.micro.stream.clone();
  };
}

/** `memoire` : réglages et progression au départ. `avant` : code exécuté avant l'ouverture. */
const essai = (nom, f, { memoire = {}, avant = () => {}, taille = {} } = {}) =>
  test(nom, { timeout: 120000 }, async () => {
    const a = await ouvreAppli(navigateur, serveur.adresse, { Lune: LUNE }, { micro: 'muet', ...taille });
    try {
      await a.evalue(espionne);
      await a.evalue(m => {
        for (const k in m) localStorage.setItem('pupitre2learn.' + k, JSON.stringify(m[k]));
        for (const k of ['oreille.seul', 'oreille.octaves'])
          if (k in m) localStorage.setItem('pupitre2' + k, JSON.stringify(m[k]));
      }, memoire);
      await a.evalue(avant);
      await a.page.click('#versLearn');
      await a.page.click('.exercice:has-text("Oreille")');
      Object.assign(a, {
        consigne: () => a.page.textContent('.or-consigne'),
        dit: (texte, delai = 30000) =>
          a.page.waitForFunction(
            t => document.querySelector('.or-consigne')?.textContent.includes(t),
            texte,
            { timeout: delai, polling: 20 },
          ),
        touche: k => a.page.dispatchEvent(`.touches [data-k="${k}"]`, 'pointerdown'),
        notes: () => a.evalue(() => window.notes.map(n => n.k)),
        bouton: t => a.page.click(`#learn button:text-is("${t}")`),
        allumees: () =>
          a.evalue(() =>
            [...document.querySelectorAll('.touches b[data-nom]')].map(e => [+e.dataset.k, e.className]),
          ),
        progres: cle =>
          a.evalue(k => JSON.parse(localStorage.getItem('pupitre2learn.oreille.' + k) ?? 'null'), cle),
      });
      await f(a);
      assert.deepEqual(a.erreurs, []);
    } finally {
      await a.ferme();
    }
  });
/** Déjà commencé : pas de présentation des notes au départ. */
const suite = n => Array(n).fill(1);
const CONNU = { recentes: [1, 1, 1, 1, 1], ouvertes: 3, questions: {} };
const QUESTION = 'Quelle est cette note ?';

essai('avec repère : présentation, do puis la note, bonne réponse, enchaînement', async a => {
  await a.dit('Voici do, ré, mi.');
  await a.dit(QUESTION);
  assert.equal(await a.evalue(() => window.sinus), 0, 'aucun son de secours');
  let n = await a.notes();
  assert.deepEqual(n.slice(0, 4), [60, 62, 64, 60]);
  assert.equal(n.length, 5);
  assert.deepEqual(await a.allumees(), [[60, 'r']], 'seul do est montré');
  await a.touche(n[4]);
  await a.dit('Oui, ');
  assert.equal((await a.notes()).at(-1), n[4], 'la touche sonne');
  await a.dit('Écoute do');
  await a.dit(QUESTION);
  n = await a.notes();
  assert.equal(n.at(-2), 60);
  assert.match(await a.page.textContent('.or-chiffres'), /1Série1Record–/);
  await a.bouton('Réentendre do');
  await a.bouton('Réécouter');
  assert.deepEqual((await a.notes()).slice(-2), [60, n.at(-1)]);
});

essai(
  'mauvaise réponse : la note choisie, puis la bonne, puis à retrouver ; une seule erreur',
  async a => {
    await a.dit(QUESTION);
    const avant = await a.notes(),
      bonne = avant.at(-1);
    await a.touche(71);
    await a.dit('Tu as choisi si');
    assert.deepEqual(await a.allumees(), [[71, 'ko']]);
    await a.touche(bonne); // trop tôt : sans effet
    await a.dit('c’était');
    assert.deepEqual(
      (await a.allumees()).sort((x, y) => x[0] - y[0]),
      [
        [bonne, 'ok'],
        [71, 'ko'],
      ],
    );
    await a.dit('Retrouve ');
    assert.deepEqual((await a.notes()).slice(avant.length), [71, bonne]);
    await a.touche(69);
    await a.touche(bonne);
    await a.dit('Oui, ');
    const p = await a.progres('repere');
    assert.deepEqual(p.recentes, [1, 1, 1, 1, 1, 0]);
    assert.deepEqual(p.questions[bonne], { suite: [0], ms: 0, total: 1, confusions: { 71: 1 } });
    await a.dit('Écoute do');
    await a.bouton('Bilan');
    assert.match(await a.texte('dlg'), /Tu as pris .* pour si une fois\./);
    assert.match(await a.texte('dlg'), /0 sur 1/);
    assert.equal(await a.consigne(), 'En pause.');
  },
  { memoire: { 'oreille.repere': CONNU } },
);

essai(
  'une touche avant la question ne compte pas et ne sonne pas',
  async a => {
    await a.dit('Écoute do');
    const n = (await a.notes()).length;
    await a.touche(64);
    await a.touche(65);
    assert.equal((await a.notes()).length, n);
    assert.equal((await a.progres('repere')).questions[64], undefined);
  },
  { memoire: { 'oreille.repere': CONNU } },
);

const presque = { suite: suite(8), ms: 900, total: 8, confusions: {} };
essai(
  'une note de plus : annoncée, jouée et montrée',
  async a => {
    await a.dit(QUESTION);
    await a.touche((await a.notes()).at(-1));
    await a.dit('Nouvelle note : fa.');
    const n = (await a.notes()).length;
    await a.jusqua(() => document.querySelector('.touches [data-k="65"].ok[data-nom="fa"]'));
    await a.dit('Écoute do');
    assert.deepEqual((await a.notes()).slice(n - 1, n + 1), [60, 65]);
    assert.match(await a.page.textContent('.or-detail'), /do, ré, mi, fa$/);
  },
  { memoire: { 'oreille.repere': { ...CONNU, questions: { 60: presque, 62: presque, 64: presque } } } },
);

essai(
  'toutes les octaves : le nom de la note suffit',
  async a => {
    const vues = new Set();
    for (let i = 0; i < 6; i++) {
      await a.dit(QUESTION);
      const k = (await a.notes()).at(-1);
      vues.add(Math.floor(k / 12));
      await a.touche(60 + (k % 12));
      await a.dit('Oui, ');
    }
    assert.ok(vues.size > 1, [...vues].join());
    assert.equal((await a.progres('octaves')).records.serie, 6);
    assert.equal(await a.progres('repere'), null);
  },
  { memoire: { 'oreille.octaves': true } },
);

essai(
  'sans repère : ni do ni touche allumée, brouillage et octave différente entre deux questions',
  async a => {
    let avant = 0;
    for (let i = 0; i < 3; i++) {
      await a.dit('au hasard');
      const n = (await a.notes()).length;
      await a.dit(QUESTION);
      const L = await a.notes(),
        k = L.at(-1),
        bruit = L.slice(-13, -1);
      assert.ok(L.length - n >= 11);
      assert.equal(new Set(bruit.map(x => x % 12)).size, 12, 'chaque note une fois');
      assert.deepEqual(await a.allumees(), []);
      assert.notEqual(Math.floor(k / 12), avant);
      avant = Math.floor(k / 12);
      await a.touche(60 + (k % 12));
      await a.dit('Oui, ');
    }
    assert.match(await a.page.textContent('.or-detail'), /difficile et lent.*minorité/);
    assert.equal(await a.page.locator('button:text-is("Réentendre do")').isVisible(), false);
    assert.equal(await a.progres('repere'), null, 'statistiques séparées');
  },
  { memoire: { 'oreille.seul': true, 'oreille.absolu': CONNU } },
);

essai(
  'pause : plus rien ne sonne ni ne compte, puis la même question revient',
  async a => {
    await a.dit(QUESTION);
    const k = (await a.notes()).at(-1);
    await a.bouton('Pause');
    await a.attend(400);
    assert.ok((await a.evalue(() => window.niveau())) < 0.01, 'son coupé');
    const n = (await a.notes()).length;
    await a.touche(k);
    await a.attend(2500);
    assert.equal((await a.notes()).length, n);
    await a.bouton('Reprendre');
    await a.dit(QUESTION);
    assert.deepEqual((await a.notes()).slice(n), [60, k]);
    // en arrière-plan : pause aussi, et rien ne repart sans un geste
    await a.evalue(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.cache });
      window.cache = true;
      document.dispatchEvent(new Event('visibilitychange'));
      window.cache = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await a.consigne(), 'En pause.');
    await a.bouton('Reprendre');
    await a.dit(QUESTION);
    await a.evalue(() => window.ac.suspend());
    await a.dit('Le son s’est interrompu.');
    await a.bouton('Reprendre');
    await a.dit(QUESTION);
    assert.equal((await a.notes()).at(-1), k);
  },
  { memoire: { 'oreille.repere': CONNU } },
);

essai('sortie : tout se coupe', async a => {
  await a.dit('Voici');
  await a.page.click('[aria-label="Retour aux exercices"]');
  await a.attend(400);
  const n = (await a.notes()).length;
  assert.ok((await a.evalue(() => window.niveau())) < 0.01);
  await a.attend(3000);
  assert.equal((await a.notes()).length, n);
});

essai(
  'échantillons lents : la première question les attend',
  async a => {
    await a.dit('Le piano se charge');
    await a.dit(QUESTION);
    assert.equal(await a.evalue(() => window.sinus), 0);
  },
  { memoire: { 'oreille.repere': CONNU }, avant: () => (window.lent = 200) },
);
essai(
  'échantillons absents : son de secours annoncé, l’exercice marche',
  async a => {
    await a.dit(QUESTION);
    assert.match(await a.texte('toast'), /n’a pas pu être chargé/);
    assert.ok((await a.evalue(() => window.sinus)) > 0);
  },
  { memoire: { 'oreille.repere': CONNU }, avant: () => (window.sansPiano = true) },
);

const AU_PIANO = { facon: 'piano', 'oreille.repere': CONNU };
essai(
  'micro : l’appli ne s’entend pas, attend son tour, accepte une autre octave',
  async a => {
    await a.dit('Écoute sans jouer');
    assert.equal(await a.evalue(() => window.ouvertures), 1);
    await a.dit('À toi');
    // le micro reçoit bien le haut-parleur : sans réponse de l'élève, rien ne doit se passer
    for (const b of ['Réécouter', 'Réentendre do', 'Réécouter']) {
      await a.bouton(b);
      assert.equal(await a.consigne(), 'Écoute sans jouer…');
      await a.dit('À toi');
      await a.attend(900);
      assert.match(await a.consigne(), /^À toi/, b);
    }
    assert.deepEqual((await a.progres('repere')).questions, {});
    const n = await a.notes(),
      k = n.at(-1);
    await a.evalue(k => window.piano(k), k - 12);
    await a.dit('Oui, ', 3000);
    await a.attend(300);
    assert.equal((await a.notes()).length, n.length, 'le vrai piano a déjà sonné');
    await a.dit('À toi');
    assert.equal((await a.progres('repere')).recentes.length, 6);
  },
  { memoire: AU_PIANO },
);

essai(
  'micro : première fausse note à rejouer, seconde comptée, puis à retrouver sans s’entendre',
  async a => {
    await a.dit('À toi');
    const k = (await a.notes()).at(-1);
    await a.evalue(() => window.piano(69));
    await a.dit('rejoue ta note', 3000);
    assert.deepEqual((await a.progres('repere')).questions, {});
    await a.attend(1500);
    await a.evalue(() => window.piano(69));
    await a.dit('Tu as choisi la', 3000);
    await a.dit('À toi : joue');
    await a.attend(1000);
    assert.match(await a.consigne(), /^À toi : joue/, 'la correction jouée par l’appli ne répond pas');
    await a.evalue(k => window.piano(k), k);
    await a.dit('Oui, ', 3000);
    assert.deepEqual((await a.progres('repere')).questions[k].confusions, { 69: 1 });
    assert.deepEqual((await a.progres('repere')).questions[k].suite, [0]);
  },
  { memoire: AU_PIANO },
);

essai(
  'micro perdu : pause, un geste le rouvre',
  async a => {
    await a.dit('À toi');
    await a.evalue(() => {
      window.cache = true;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.cache });
      document.dispatchEvent(new Event('visibilitychange'));
      window.cache = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await a.dit('Le micro s’est arrêté.');
    await a.bouton('Reprendre');
    await a.dit('À toi');
    assert.equal(await a.evalue(() => window.ouvertures), 2);
    await a.evalue(k => window.piano(k), (await a.notes()).at(-1));
    await a.dit('Oui, ', 3000);
  },
  { memoire: AU_PIANO },
);
essai(
  'micro refusé : on répond à l’écran',
  async a => {
    await a.dit(QUESTION);
    await a.touche((await a.notes()).at(-1));
    await a.dit('Oui, ');
  },
  { memoire: AU_PIANO, avant: () => (window.refuse = true) },
);

essai(
  'câble MIDI : toute octave convient, une fausse note compte tout de suite',
  async a => {
    await a.dit('À toi : joue cette note.');
    const k = (await a.notes()).at(-1),
      midi = n => a.evalue(n => window.midi.onmidimessage({ data: [144, n, 80] }), n);
    await midi(81);
    await a.dit('Tu as choisi la');
    await a.dit('À toi : joue ');
    await a.jusqua(() => !document.querySelector('.or-boutons button').disabled);
    await midi(k - 24);
    await a.dit('Oui, ');
    assert.deepEqual((await a.progres('repere')).questions[k].confusions, { 69: 1 });
    assert.equal(await a.evalue(() => window.ouvertures), undefined, 'micro jamais ouvert');
  },
  {
    memoire: AU_PIANO,
    avant: () => {
      window.midi = { name: 'Piano' };
      navigator.requestMIDIAccess = async () => ({ inputs: new Map([[1, window.midi]]) });
    },
  },
);

// CAPTURES=dossier : images de l'exercice aux tailles visées
if (process.env.CAPTURES)
  for (const [w, h] of [
    [1032, 1376],
    [1376, 1032],
    [390, 844],
    [844, 390],
    [375, 667],
  ])
    essai(
      `captures ${w}x${h}`,
      async a => {
        const photo = nom => a.page.screenshot({ path: `${process.env.CAPTURES}/${w}x${h}-${nom}.png` });
        await a.dit(QUESTION);
        await a.evalue(() => (document.getElementById('toast').style.display = 'none'));
        await photo('question');
        const k = (await a.notes()).at(-1);
        await a.touche(k == 65 ? 64 : 65);
        await a.dit('c’était');
        await photo('erreur');
        await a.dit('Retrouve');
        await a.touche(k);
        await a.dit('Oui, ');
        await photo('juste');
        await a.dit('Écoute do');
        await a.bouton('Bilan');
        await photo('bilan');
        await a.page.click('#dlg button');
        await photo('pause');
        await a.bouton('Sans repère');
        await a.dit(QUESTION);
        await photo('sans-repere');
        await a.bouton('Avec repère');
        await a.bouton('Sur mon piano');
        await a.dit('À toi');
        await photo('piano');
        await a.page.click('[aria-label="Retour aux exercices"]');
        await photo('liste');
      },
      {
        taille: { w, h },
        memoire: {
          'oreille.repere': {
            recentes: [1, 1, 0, 1, 1, 1, 1, 0, 1, 1],
            ouvertes: 13,
            records: { serie: 14 },
            questions: Object.fromEntries(
              [60, 62, 64, 65, 67, 69, 71, 72, 61, 63, 66, 68, 70].map((k, i) => [
                k,
                {
                  suite: [1, i % 2, 1, 1, i % 3 ? 1 : 0],
                  ms: 900,
                  total: 5,
                  confusions: k == 64 ? { 65: 4 } : k == 69 ? { 71: 2 } : {},
                },
              ]),
            ),
          },
        },
      },
    );
