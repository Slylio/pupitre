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
const { NIVEAUX, Partie, ramene } = await import('../site/js/learn/oreille-partie.js');
const { PALIERS, suites } = await import('../site/js/learn/melodies.js');
const vide = () => Object.keys(garde).forEach(k => delete garde[k]);
const GAMME = [60, 62, 64, 65, 67, 69, 71, 72];

// ---------- Règles ----------
test('notes : toutes en jeu dès le début, à chaque niveau, repère et octave', () => {
  const attendues = [[60, 62, 64, 65, 67], GAMME, [60, 62, 64, 65, 66, 67, 69, 70, 71, 72]];
  attendues.push(Array.from({ length: 13 }, (_, i) => 60 + i));
  for (const repere of ['do', 'la', 'aucun'])
    for (const trois of [false, true])
      attendues.forEach((L, i) => {
        vide();
        const p = new Partie({ niveau: i + 1, repere, trois }, hasard(i + 1)),
          vues = new Set(),
          octaves = new Set();
        for (let n = 0; n < 60; n++) {
          p.suivante();
          vues.add(p.id);
          octaves.add(p.octave);
          assert.equal(p.repond(p.id), 'juste');
        }
        assert.deepEqual([...vues].sort(), trois ? L.filter(k => k != 72) : L, `${repere} ${trois} ${i + 1}`);
        assert.equal(octaves.size, trois ? 3 : 1);
      });
  assert.equal(new Partie().niveau, 2, 'la gamme au départ');
});

test('réponse : juste, fausse comptée une fois, confusion notée, à retrouver avant de continuer', () => {
  vide();
  const p = new Partie({}, hasard(1));
  p.suivante();
  assert.equal(p.repond(p.id), 'juste');
  assert.equal(p.repond(p.id), null, 'question close');
  assert.deepEqual([p.serie, p.record], [1, 1]);
  while (p.id != 64) p.suivante();
  assert.equal(p.repond(65), 'faux');
  assert.equal(p.repond(67), 'encore');
  assert.equal(p.repond(64), 'retrouvee');
  assert.deepEqual([p.serie, p.record], [0, 1]);
  assert.deepEqual(p.confusions(), [{ id: 64, pour: 65, fois: 1 }]);
  assert.equal(p.progres.suivi(64).total, 1, 'une seule réponse comptée');
  assert.deepEqual(p.bloc.recentes, [1, 0]);
});

test('tirage : la note ratée et celle qu’on prend pour elle reviennent un peu plus, sans chasser les autres', () => {
  vide();
  const p = new Partie({}, hasard(2));
  for (const id of GAMME) for (let i = 0; i < 8; i++) p.progres.repond(id, id != 64, 0, 65);
  const fois = {};
  for (let i = 0; i < 12000; i++) {
    p.suivante();
    fois[p.id] = (fois[p.id] ?? 0) + 1;
  }
  const autres = GAMME.filter(k => k != 64 && k != 65).reduce((s, k) => s + fois[k], 0) / (GAMME.length - 2);
  for (const k of [64, 65])
    assert.ok(fois[k] > 1.08 * autres && fois[k] < 1.8 * autres, JSON.stringify(fois));
});

test('mémoire : par repère, partagée entre niveaux ; records par niveau ; anciennes données ignorées', () => {
  vide();
  const ancienne = JSON.stringify({ recentes: [1, 1], ouvertes: 3, records: { serie: 9 }, questions: {} });
  for (const k of ['repere', 'octaves', 'absolu']) garde['pupitre2learn.oreille.' + k] = ancienne;
  const p = new Partie({ niveau: 1 }, hasard(3));
  assert.deepEqual([p.record, p.justesse, p.parNote()], [0, null, []]);
  p.suivante();
  p.repond(p.id);
  const q = new Partie({ niveau: 6 });
  assert.equal(q.parNote().length, 1);
  assert.equal(q.record, 0);
  assert.equal(new Partie({ niveau: 1 }).record, 1);
  assert.equal(new Partie({ niveau: 1, repere: 'la' }).parNote().length, 0);
  assert.notEqual(
    new Partie({ niveau: 6, repere: 'aucun' }).progres.cle,
    new Partie({ niveau: 2, repere: 'aucun' }).progres.cle,
    'trouver par l’intervalle n’est pas reconnaître sans repère',
  );
});

test('niveau réussi : 18 justes sur les 20 dernières, annoncé une fois, et gardé', () => {
  vide();
  const p = new Partie({ niveau: 1 }, hasard(4));
  let annonces = 0;
  const joue = juste => {
    p.suivante();
    p.repond(juste ? p.id : 71);
    annonces += p.nouveau == 'niveau';
  };
  for (let i = 0; i < 3; i++) joue(false);
  for (let i = 0; i < 17; i++) joue(true);
  assert.equal(p.acquis(1), false, '17 sur 20');
  joue(true);
  assert.equal(p.acquis(1), true, '18 sur 20');
  for (let i = 0; i < 30; i++) joue(i % 2);
  assert.equal(annonces, 1);
  const q = new Partie({ niveau: 2 });
  assert.deepEqual([q.acquis(1), q.acquis(2)], [true, false]);
  assert.equal(new Partie({ niveau: 1, repere: 'la' }).acquis(1), false);
});

test('octaves : sur une seule, do et do aigu diffèrent, sauf au piano ; sur trois, le nom suffit', () => {
  vide();
  const p = new Partie({}, hasard(4));
  while (p.id != 72) p.suivante();
  assert.equal(p.repond(60), 'faux');
  while (p.id != 72 || p.etat != 'question') p.suivante();
  assert.equal(p.repond(48, { piano: true }), 'juste');
  const q = new Partie({ niveau: 4, repere: 'aucun', trois: true }, hasard(5));
  let avant = null;
  for (let i = 0; i < 60; i++) {
    q.suivante();
    assert.notEqual(q.octave, avant, 'sans repère, l’octave change à chaque fois');
    avant = q.octave;
    assert.equal(q.repond(ramene(q.sons[0])), 'juste');
  }
});

test('micro : la première fausse note est à rejouer, la seconde compte', () => {
  vide();
  const p = new Partie({}, hasard(6)),
    micro = { piano: true, micro: true };
  while (p.id != 62) p.suivante();
  assert.equal(p.repond(65, { ...micro, t: 10 }), 'doute');
  assert.equal(p.repond(53, { ...micro, t: 10.3 }), null, 'encore la même frappe');
  assert.equal(p.bloc.recentes.length, 0);
  assert.equal(p.repond(53, { ...micro, t: 12 }), 'faux');
  assert.deepEqual(p.confusions(), [{ id: 62, pour: 65, fois: 1 }]);
  p.repond(62, micro);
  while (p.id != 62 || p.etat != 'question') p.suivante();
  p.repond(65, { ...micro, t: 20 });
  assert.equal(p.repond(38, { ...micro, t: 21 }), 'juste', 'mal entendue puis juste : aucune erreur');
});

test('mélodies : chantables, et toutes les notes y passent à chaque longueur', () => {
  for (const [longueur, noires] of [[2], [3], [4], [5, true]]) {
    const rangs = suites(longueur, noires),
      vues = new Set(rangs.flat(2));
    assert.equal(vues.size, noires ? 13 : 8);
    rangs.forEach((L, rang) => {
      assert.ok(L.length >= 8, `${longueur} notes, palier ${rang} : ${L.length}`);
      const permis = PALIERS.slice(0, rang + 1).flatMap(p => p.ecarts);
      for (const s of L) {
        const e = s.slice(1).map((k, i) => k - s[i]),
          sauts = e.filter(x => Math.abs(x) >= 5);
        assert.ok(
          e.every(x => permis.includes(Math.abs(x))),
          s.join(),
        );
        assert.ok(sauts.length < 2 && e.filter(x => !x).length < (longueur > 2 ? 2 : 1), s.join());
        e.forEach((x, i) => Math.abs(x) >= 5 && i + 1 < e.length && assert.ok(x * e[i + 1] <= 0, s.join()));
        s.forEach(
          (k, i) => GAMME.includes(k) || assert.ok(Math.abs(s[i + 1] - k) == 1, 'touche noire : ' + s.join()),
        );
        if (longueur > 2) assert.ok([60, 64, 67, 72].includes(s[0]), s.join());
        if (noires) assert.ok(s.some(k => !GAMME.includes(k)));
      }
    });
  }
});

test('dictées : les intervalles s’élargissent avec la réussite, et se resserrent sinon', () => {
  vide();
  const p = new Partie({ niveau: 7 }, hasard(8)),
    plus = () => Math.max(...p.suite.slice(1).map((k, i) => Math.abs(k - p.suite[i]))),
    joue = juste => {
      p.suivante();
      let etat;
      for (const k of [...p.suite]) etat = p.repond(juste ? k : k == 60 ? 62 : 60);
      assert.equal(etat, juste ? 'juste' : 'faux');
    };
  const paliers = [];
  for (let i = 0; i < 9; i++) {
    joue(true);
    if (i < 3) assert.ok(plus() <= 4);
    paliers.push(p.bloc.palier);
  }
  assert.deepEqual(paliers, [0, 0, 1, 1, 1, 2, 2, 2, 3]);
  assert.equal(p.acquis(7), false, 'pas avant dix dictées avec tous les intervalles');
  const vues = new Set();
  for (let i = 0; i < 10; i++) joue(i != 4);
  assert.equal(p.acquis(7), true);
  for (let i = 0; i < 200; i++) {
    p.suivante();
    p.suite.forEach(k => vues.add(k));
  }
  assert.equal(vues.size, 8);
  for (let i = 0; i < 3; i++) joue(false);
  assert.equal(p.bloc.palier, 2);
});

/** Une partie dont la prochaine dictée est imposée. */
const dictee = (suite, x = {}) => {
  const p = new Partie({ niveau: 3 + suite.length, ...x }, hasard(9));
  p.tireSuite = () => suite;
  p.suivante();
  return p;
};
test('dictée : verdict à la fin, note répétée, effacer, erreurs note par note', () => {
  vide();
  let p = dictee([64, 64, 67]);
  assert.deepEqual([p.repond(64), p.repond(64), p.repond(67)], ['note', 'note', 'juste']);
  p.suivante();
  assert.equal(p.repond(65), 'note', 'rien ne dit que c’est faux');
  p.efface();
  p.repond(64);
  p.repond(65);
  assert.equal(p.repond(67), 'faux');
  assert.deepEqual(p.verdict, [true, false, true]);
  assert.equal(p.repond(67), null);
  assert.deepEqual([p.serie, p.record, p.bloc.recentes], [0, 1, [1, 0]]);
  assert.deepEqual(p.progres.suivi(64), { suite: [1, 1, 1, 0], ms: 0, total: 4, confusions: { 65: 1 } });
  // au piano ou sur trois octaves, l'octave ne compte pas
  p = dictee([72, 71, 72]);
  for (const k of [48, 59, 60]) p.repond(k, { piano: true });
  assert.deepEqual([p.joues, p.serie], [[72, 71, 72], 1]);
  p = dictee([72, 71, 72], { trois: true });
  for (const k of [60, 71, 60]) p.repond(k);
  assert.equal(p.serie, 1);
  assert.equal(p.progres.donnees.questions[72].total, 2, 'do aigu compté avec do sur trois octaves');
  // sans repère, la première note est donnée : elle ne compte pas
  p = dictee([64, 67, 65], { repere: 'aucun' });
  for (const k of [64, 67, 65]) p.repond(k);
  assert.deepEqual(
    p.parNote().map(x => x.id),
    [65, 67],
  );
});
test('dictée au micro : une suite fausse est d’abord à rejouer', () => {
  vide();
  const p = dictee([60, 64, 67]),
    joue = (k, t) => p.repond(k, { piano: true, micro: true, t });
  assert.equal(joue(48, 1), 'note');
  assert.equal(joue(65, 1.2), null, 'encore la frappe précédente');
  joue(65, 2);
  assert.equal(joue(67, 3), 'doute');
  assert.equal(p.bloc.recentes.length, 0);
  p.joues = [];
  joue(60, 5);
  joue(64, 6);
  assert.equal(joue(67, 7), 'juste');
  p.suivante();
  for (let i = 0; i < 6; i++) {
    if (i == 3) p.joues = [];
    joue([60, 65, 67][i % 3], 10 + i);
  }
  assert.deepEqual(p.bloc.recentes, [1, 0]);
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
      }, memoire);
      // une dictée imposée : `window.dictee`
      await a.evalue(async () => {
        const { Partie } = await import('/js/learn/oreille-partie.js'),
          tire = Partie.prototype.tireSuite;
        Partie.prototype.tireSuite = function () {
          return window.dictee ?? tire.call(this);
        };
      });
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
        cases: () =>
          a.evalue(() =>
            [...document.querySelectorAll('.or-cases > span')].map(e =>
              [e.className.replace('sonne', '').trim(), ...[...e.children].map(x => x.textContent)].join('|'),
            ),
          ),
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
const suite = n => Array(n).fill(1);
const NOUVEAU = { recentes: [], palier: 0, elan: 0, larges: 0, acquis: false };
/** Progression : cinq bonnes réponses au niveau 2. */
const CONNU = { niveaux: { 2: { ...NOUVEAU, recentes: [1, 1, 1, 1, 1] } }, questions: {} };
const QUESTION = 'Quelle est cette note ?';

essai('au départ : la gamme avec do, la question aussitôt, enchaînement vif', async a => {
  await a.dit(QUESTION);
  assert.equal(await a.evalue(() => window.sinus), 0, 'aucun son de secours');
  let n = await a.notes();
  assert.equal(n.length, 2, 'do puis la note, sans présentation');
  assert.equal(n[0], 60);
  assert.deepEqual(await a.allumees(), [[60, 'r']], 'seul do est montré');
  assert.match(await a.page.textContent('.or-detail'), /do, ré, mi, fa, sol, la, si, do aigu$/);
  assert.match(await a.page.textContent('.outils'), /Niveau 2· La gamme de do/);
  const t = Date.now();
  await a.touche(n[1]);
  await a.dit('Oui, ');
  assert.equal((await a.notes()).at(-1), n[1], 'la touche sonne');
  await a.dit('Écoute do');
  await a.dit(QUESTION);
  assert.ok(Date.now() - t < 2200, `question suivante en ${Date.now() - t} ms`);
  n = await a.notes();
  assert.equal(n.at(-2), 60);
  assert.match(await a.page.textContent('.or-chiffres'), /1Série1Record–/);
  await a.bouton('Réentendre do');
  await a.bouton('Réécouter');
  assert.deepEqual((await a.notes()).slice(-2), [60, n.at(-1)]);
  await a.bouton('Entendre les notes');
  await a.dit('Do aigu');
  await a.dit(QUESTION);
  assert.deepEqual((await a.notes()).slice(-10), [60, 62, 64, 65, 67, 69, 71, 72, 60, n.at(-1)]);
});

essai(
  'mauvaise réponse : la note choisie, puis la bonne, puis à retrouver ; une seule erreur',
  async a => {
    await a.dit(QUESTION);
    const avant = await a.notes(),
      bonne = avant.at(-1),
      [autre, nom] = bonne == 71 ? [69, 'la'] : [71, 'si'];
    await a.touche(autre);
    await a.dit('Tu as choisi ' + nom);
    assert.deepEqual(await a.allumees(), [[autre, 'ko']]);
    await a.touche(bonne); // trop tôt : sans effet
    await a.dit('c’était');
    assert.deepEqual(
      (await a.allumees()).sort((x, y) => x[0] - y[0]),
      [
        [bonne, 'ok'],
        [autre, 'ko'],
      ].sort((x, y) => x[0] - y[0]),
    );
    await a.dit('Retrouve ');
    assert.deepEqual((await a.notes()).slice(avant.length), [autre, bonne]);
    await a.touche(bonne == 65 ? 67 : 65);
    await a.touche(bonne);
    await a.dit('Oui, ');
    const p = await a.progres('do');
    assert.deepEqual(p.niveaux[2].recentes, [1, 1, 1, 1, 1, 0]);
    assert.deepEqual(p.questions[bonne], { suite: [0], ms: 0, total: 1, confusions: { [autre]: 1 } });
    await a.dit('Écoute do');
    await a.bouton('Bilan');
    assert.match(await a.texte('dlg'), /Tu as pris .* pour (si|la) une fois\./);
    assert.match(await a.texte('dlg'), /0 sur 1/);
    assert.equal(await a.consigne(), 'En pause.');
  },
  { memoire: { 'oreille.do': CONNU } },
);

essai(
  'une touche avant la question ne compte pas et ne sonne pas',
  async a => {
    await a.dit('Écoute do');
    const n = (await a.notes()).length;
    await a.touche(64);
    await a.touche(65);
    assert.equal((await a.notes()).length, n);
    assert.equal((await a.progres('do')).questions[64], undefined);
  },
  { memoire: { 'oreille.do': CONNU } },
);

essai(
  'niveau réussi : annoncé, le suivant proposé, coché dans la liste',
  async a => {
    for (let i = 0; i < 2; i++) {
      await a.dit(QUESTION);
      await a.touche((await a.notes()).at(-1));
      await a.dit('Oui, ');
      await a.dit('Écoute do');
      assert.match(await a.page.textContent('.or-reussite'), /Niveau réussi/);
    }
    await a.page.click('.outils button:has-text("Niveau 1")');
    assert.deepEqual(await a.page.locator('.choix-niveau.acquis').allTextContents(), [
      '1. Do à solCinq notes voisines.',
    ]);
    assert.equal(await a.page.locator('.choix-niveau').count(), NIVEAUX.length);
    assert.equal(await a.consigne(), 'En pause.');
    await a.page.click('#dlg .b');
    await a.bouton('Passer au niveau 2');
    await a.dit(QUESTION);
    assert.equal(await a.page.locator('.or-reussite').isVisible(), false);
    assert.match(await a.page.textContent('.outils'), /Niveau 2/);
    assert.equal((await a.progres('do')).records['serie.1'], 2);
  },
  {
    memoire: {
      oreille: { niveau: 1 },
      'oreille.do': { niveaux: { 1: { ...NOUVEAU, recentes: suite(19) } } },
    },
  },
);

essai(
  'trois octaves, repère la : le nom de la note suffit, la sonne d’abord',
  async a => {
    const vues = new Set();
    for (let i = 0; i < 6; i++) {
      await a.dit(QUESTION);
      const [la, k] = (await a.notes()).slice(-2);
      assert.equal(la, 69);
      assert.deepEqual(await a.allumees(), [[69, 'r']]);
      vues.add(Math.floor(k / 12));
      await a.touche(60 + (k % 12));
      await a.dit('Oui, ');
    }
    assert.ok(vues.size > 1, [...vues].join());
    assert.equal((await a.progres('la')).records['serie.4'], 6);
    assert.equal(await a.progres('do'), null);
  },
  { memoire: { oreille: { niveau: 4, repere: 'la', trois: true } } },
);

essai(
  'sans repère : ni note repère ni touche allumée, brouillage et octave différente entre deux questions',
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
    assert.equal(await a.page.locator('button:has-text("Réentendre")').isVisible(), false);
    assert.equal(await a.progres('do'), null, 'statistiques séparées');
  },
  { memoire: { oreille: { repere: 'aucun', trois: true } } },
);

// ---------- Dictées ----------
essai(
  'dictée : tempo régulier, cases, note répétée, effacer, réécouter sans rien perdre',
  async a => {
    await a.dit('Rejoue la suite.');
    let n = await a.evalue(() => window.notes);
    assert.deepEqual(
      n.map(x => x.k),
      [60, 64, 64, 67],
    );
    assert.ok(Math.abs(n[2].at - n[1].at - 0.75) < 1e-6 && Math.abs(n[3].at - n[2].at - 0.75) < 1e-6);
    assert.deepEqual(await a.allumees(), [[60, 'r']]);
    assert.deepEqual(await a.cases(), ['ici||', '||', '||']);
    await a.touche(64);
    assert.deepEqual(await a.cases(), ['|mi|', 'ici||', '||']);
    await a.touche(65);
    assert.deepEqual(await a.cases(), ['|mi|', '|fa|', 'ici||'], 'rien ne dit que c’est faux');
    await a.page.click('[aria-label="Effacer la dernière note"]');
    assert.deepEqual(await a.cases(), ['|mi|', 'ici||', '||']);
    await a.bouton('Réécouter');
    await a.dit('Écoute la suite');
    await a.dit('Rejoue la suite.');
    assert.deepEqual(await a.cases(), ['|mi|', 'ici||', '||']);
    await a.touche(64);
    await a.touche(67);
    await a.dit('Juste !');
    assert.deepEqual(await a.cases(), ['ok|mi|', 'ok|mi|', 'ok|sol|']);
    await a.dit('Écoute do');
    assert.deepEqual((await a.progres('do')).questions[64].suite, [1, 1]);
  },
  { memoire: { oreille: { niveau: 6 } }, avant: () => (window.dictee = [64, 64, 67]) },
);
essai(
  'dictée fausse : la réponse, puis la bonne suite, nommées et montrées, puis la question suivante',
  async a => {
    await a.dit('Rejoue la suite.');
    const n = (await a.notes()).length;
    for (const k of [65, 64, 69]) await a.touche(k);
    await a.dit('Ta réponse');
    const t = Date.now();
    assert.deepEqual(await a.cases(), ['ko|fa|mi', 'ok|mi|', 'ko|la|sol']);
    await a.dit('la bonne suite');
    await a.dit('Écoute do');
    assert.ok(Date.now() - t < 4500, `corrigé en ${Date.now() - t} ms`);
    assert.deepEqual((await a.notes()).slice(n), [65, 64, 69, 65, 64, 69, 64, 64, 67, 60]);
    assert.deepEqual((await a.progres('do')).niveaux[6].recentes, [0]);
  },
  { memoire: { oreille: { niveau: 6 } }, avant: () => (window.dictee = [64, 64, 67]) },
);
essai(
  'dictée sans repère : la première note est donnée, aucun brouillage',
  async a => {
    await a.dit('Rejoue la suite, à partir de mi.');
    assert.deepEqual(await a.notes(), [64, 67]);
    assert.deepEqual(await a.allumees(), [[64, 'r']]);
    assert.deepEqual(await a.cases(), ['donnee ici|mi|', '||']);
    await a.touche(64);
    await a.touche(67);
    await a.dit('Juste !');
    assert.deepEqual(Object.keys((await a.progres('intervalles')).questions), ['67']);
  },
  { memoire: { oreille: { niveau: 5, repere: 'aucun' } }, avant: () => (window.dictee = [64, 67]) },
);
essai(
  'dictée au micro : note répétée, l’appli ne s’entend pas, suite fausse à rejouer avant de compter',
  async a => {
    const joue = async (...L) => {
      for (const k of L) {
        await a.evalue(k => window.piano(k), k);
        await a.attend(800);
      }
    };
    await a.dit('Écoute sans jouer');
    await a.dit('À toi : rejoue la suite.');
    await a.attend(1200);
    assert.deepEqual(await a.cases(), ['ici||', '||', '||'], 'rien entendu de l’appli');
    await joue(52, 52);
    assert.deepEqual(await a.cases(), ['|mi|', '|mi|', 'ici||']);
    await a.evalue(k => window.piano(k), 55);
    await a.dit('Juste !', 3000);
    await a.dit('À toi : rejoue la suite.');
    await joue(64, 65, 67);
    await a.dit('J’ai entendu mi, fa, sol. Rejoue toute la suite.', 3000);
    assert.deepEqual((await a.progres('do')).niveaux[6].recentes, [1]);
    await joue(64, 65);
    await a.evalue(k => window.piano(k), 67);
    await a.dit('Ta réponse', 3000);
    assert.deepEqual((await a.progres('do')).niveaux[6].recentes, [1, 0]);
    await a.dit('À toi : rejoue la suite.');
    await a.attend(900);
    assert.deepEqual(await a.cases(), ['ici||', '||', '||'], 'la correction de l’appli ne répond pas');
  },
  { memoire: { facon: 'piano', oreille: { niveau: 6 } }, avant: () => (window.dictee = [64, 64, 67]) },
);
essai(
  'dictée : pause et reprise gardent les cases, la sortie coupe tout',
  async a => {
    await a.dit('Rejoue la suite.');
    await a.touche(64);
    await a.bouton('Pause');
    await a.touche(67);
    await a.bouton('Reprendre');
    await a.dit('Écoute la suite');
    assert.deepEqual(await a.cases(), ['|mi|', 'ici||', '||']);
    await a.page.click('[aria-label="Retour aux exercices"]');
    await a.attend(400);
    assert.ok((await a.evalue(() => window.niveau())) < 0.01, 'les notes déjà prévues se taisent');
  },
  { memoire: { oreille: { niveau: 6 } }, avant: () => (window.dictee = [64, 64, 67]) },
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
  { memoire: { 'oreille.do': CONNU } },
);

essai('sortie : tout se coupe', async a => {
  await a.dit('Écoute do');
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
  { memoire: { 'oreille.do': CONNU }, avant: () => (window.lent = 200) },
);
essai(
  'échantillons absents : son de secours annoncé, l’exercice marche',
  async a => {
    await a.dit(QUESTION);
    assert.match(await a.texte('toast'), /n’a pas pu être chargé/);
    assert.ok((await a.evalue(() => window.sinus)) > 0);
  },
  { memoire: { 'oreille.do': CONNU }, avant: () => (window.sansPiano = true) },
);

const AU_PIANO = { facon: 'piano', 'oreille.do': CONNU };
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
    assert.deepEqual((await a.progres('do')).questions, {});
    const n = await a.notes(),
      k = n.at(-1);
    await a.evalue(k => window.piano(k), k - 12);
    await a.dit('Oui, ', 3000);
    await a.attend(300);
    assert.equal((await a.notes()).length, n.length, 'le vrai piano a déjà sonné');
    await a.dit('À toi');
    assert.equal((await a.progres('do')).niveaux[2].recentes.length, 6);
  },
  { memoire: AU_PIANO },
);

essai(
  'micro : première fausse note à rejouer, seconde comptée, puis à retrouver sans s’entendre',
  async a => {
    await a.dit('À toi');
    const k = (await a.notes()).at(-1);
    const faux = k == 69 ? 65 : 69;
    await a.evalue(k => window.piano(k), faux);
    await a.dit('rejoue ta note', 3000);
    assert.deepEqual((await a.progres('do')).questions, {});
    await a.attend(1500);
    await a.evalue(k => window.piano(k), faux);
    await a.dit('Tu as choisi ' + (k == 69 ? 'fa' : 'la'), 3000);
    await a.dit('À toi : joue');
    await a.attend(1000);
    assert.match(await a.consigne(), /^À toi : joue/, 'la correction jouée par l’appli ne répond pas');
    await a.evalue(k => window.piano(k), k);
    await a.dit('Oui, ', 3000);
    assert.deepEqual((await a.progres('do')).questions[k].confusions, { [faux]: 1 });
    assert.deepEqual((await a.progres('do')).questions[k].suite, [0]);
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
    const faux = k == 69 ? 65 : 69;
    await midi(faux + 12);
    await a.dit('Tu as choisi ' + (k == 69 ? 'fa' : 'la'));
    await a.dit('À toi : joue ');
    await a.jusqua(() => !document.querySelector('.or-boutons button').disabled);
    await midi(k - 24);
    await a.dit('Oui, ');
    assert.deepEqual((await a.progres('do')).questions[k].confusions, { [faux]: 1 });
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
        const photo = nom => a.page.screenshot({ path: `${process.env.CAPTURES}/${w}x${h}-${nom}.png` }),
          petit = w < 600 || h < 520,
          regle = async t => {
            if (petit) await a.page.click('.or-resume');
            if (petit && t == 'Aucun') await photo('reglages');
            await a.bouton(t);
          },
          choisit = async n => {
            await a.page.click('.outils button:has-text("Niveau")');
            await a.page.click(`.choix-niveau:nth-of-type(${n})`);
          };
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
        await a.dit(QUESTION);
        await a.touche((await a.notes()).at(-1));
        await a.dit('Oui, ');
        await photo('reussi');
        await a.dit('Écoute do');
        await a.bouton('Bilan');
        await photo('bilan');
        await a.page.click('#dlg button');
        await photo('pause');
        await a.page.click('.outils button:has-text("Niveau")');
        await photo('niveaux');
        await a.evalue(() => (window.dictee = [64, 67, 66, 67, 72]));
        await a.page.click('.choix-niveau:nth-of-type(8)');
        await a.dit('Rejoue la suite');
        await a.touche(64);
        await a.touche(67);
        await a.touche(65);
        await photo('dictee');
        await a.touche(67);
        await a.touche(71);
        await a.dit('la bonne suite');
        await a.attend(600);
        await photo('correction');
        await regle('Aucun');
        await a.dit('Rejoue la suite');
        await photo('dictee-sans-repere');
        await regle('Sur mon piano');
        await a.dit('À toi');
        await photo('dictee-piano');
        await regle('À l’écran');
        await choisit(2);
        await a.dit(QUESTION);
        await photo('sans-repere');
        await a.page.click('[aria-label="Retour aux exercices"]');
        await photo('liste');
      },
      {
        taille: { w, h },
        memoire: {
          'oreille.do': {
            niveaux: {
              1: { ...NOUVEAU, acquis: true },
              2: { ...NOUVEAU, recentes: [...suite(18), 0, 1] },
              8: { ...NOUVEAU, palier: 3 },
            },
            records: { 'serie.2': 14 },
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

test('dictées : aucune des six dernières ne revient', () => {
  for (const niveau of [5, 6, 7, 8]) {
    const p = new Partie({ niveau }),
      vues = [];
    for (let i = 0; i < 400; i++) {
      p.suivante();
      assert.ok(!vues.slice(-6).includes(`${p.suite}`), `${niveau} : ${p.suite}`);
      vues.push(`${p.suite}`);
    }
  }
});
