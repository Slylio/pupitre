/* global window, document */
// Du micro au jeu, dans un vrai navigateur : node --test tests/micro.test.js
// Chrome lit un fichier WAV à la place du micro ; pour les cas limites, une fausse écoute dit ce qu'elle entend.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chargeSons, enregistre, hasard, wav } from './ecoute.simulateur.js';
import { demarreServeur, lanceNavigateur, ouvreAppli, partition } from './moteur.outils.js';

const NOTES = [60, 62, 64, 65, 67, 65, 64, 62],
  GAMME = partition([{ droite: ['C4e D4e E4e F4e G4e F4e E4e D4e'] }], { tempo: 120 }),
  DEPART = 3, // s de silence avant la gamme
  ECART = 0.2;
let serveur, navigateur, dossier;

before(async () => {
  serveur = await demarreServeur();
  const n = await lanceNavigateur(),
    sons = await chargeSons(n, serveur.adresse);
  await n.close();
  dossier = mkdtempSync(join(tmpdir(), 'pupitre-micro-'));
  const signal = enregistre(
    sons,
    NOTES.map((k, i) => [k, DEPART + i * ECART, ECART * 0.9, 0.3]),
    DEPART + NOTES.length * ECART + 2,
    hasard(3),
  );
  writeFileSync(join(dossier, 'gamme.wav'), wav(signal));
  navigateur = await lanceNavigateur([
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${join(dossier, 'gamme.wav')}`,
  ]);
});
after(async () => {
  await navigateur?.close();
  serveur?.ferme();
  if (dossier) rmSync(dossier, { recursive: true });
});

const essai = (nom, partitions, f, options) =>
  test(nom, { timeout: 120000 }, async () => {
    const a = await ouvreAppli(navigateur, serveur.adresse, partitions, options);
    try {
      await f(a);
      assert.deepEqual(a.erreurs, []);
    } finally {
      await a.ferme();
    }
  });
/** Fige la page `ms` millisecondes, toutes les `ms * 1.5`, comme une gravure ou un appareil lent. */
const fige = (a, ms) =>
  a.evalue(ms => {
    setInterval(() => {
      const fin = performance.now() + ms;
      while (performance.now() < fin);
    }, ms * 1.5);
  }, ms);
const bilan = a => a.jusqua(() => document.querySelector('#pct'));

for (const [nom, prepare] of [
  ['gamme au micro', () => {}],
  ['gamme au micro, page figée 400 ms sur 600', a => fige(a, 400)],
  [
    'gamme au micro, sans AudioWorklet',
    a =>
      a.evalue(() => Object.defineProperty(window.AudioContext.prototype, 'audioWorklet', { value: null })),
  ],
])
  essai(
    nom,
    { Gamme: GAMME },
    async a => {
      await a.ouvre('Gamme');
      await a.mode('attente');
      await prepare(a);
      const debut = Date.now();
      await a.demarre();
      await bilan(a);
      // le fichier reprend du début après la fin : un seul passage doit suffire
      assert.ok(Date.now() - debut < (DEPART + NOTES.length * ECART + 2) * 1000, 'en un seul passage');
      assert.equal(await a.texte('pct'), '100 %');
    },
    { micro: 'chrome' },
  );

essai(
  'essai du micro : note affichée, enregistrement de 20 s sans trou',
  { Gamme: GAMME },
  async a => {
    await a.ouvre('Gamme');
    await a.page.click('#set');
    await a.page.click('#dlg button:text-is("Tester")');
    await a.page.click('#essai button:text-is("Enregistrer 20 s")');
    await fige(a, 200);
    await a.jusqua(() => /^(do|ré|mi|fa|sol)$/.test(document.querySelector('#essai strong').textContent));
    if (process.env.CAPTURE) await a.page.screenshot({ path: process.env.CAPTURE });
    await a.page.waitForSelector('#essai button:text-is("Envoyer l’enregistrement")', { timeout: 90000 });
    await a.evalue(() => (navigator.canShare = undefined));
    const [fichier] = await Promise.all([a.page.waitForEvent('download'), a.page.click('#essai button')]);
    assert.equal(fichier.suggestedFilename(), 'pupitre-micro.zip');
    const morceaux = [];
    for await (const m of await fichier.createReadStream()) morceaux.push(m);
    const { infos, tete, taille } = await a.evalue(async b64 => {
      const z = await window.JSZip.loadAsync(Uint8Array.from(atob(b64), c => c.charCodeAt(0))),
        son = await z.file('micro.wav').async('uint8array');
      return {
        infos: JSON.parse(await z.file('micro.json').async('string')),
        tete: String.fromCharCode(...son.slice(0, 4)),
        taille: son.length,
      };
    }, Buffer.concat(morceaux).toString('base64'));
    if (process.env.CAPTURE) console.log(JSON.stringify({ ...infos, brutes: infos.brutes.length }));
    assert.equal(tete, 'RIFF');
    assert.equal(taille, 58 + 20 * infos.frequence * 4);
    assert.equal(infos.micro.methode, 'AudioWorklet');
    assert.equal(infos.micro.trous, 0);
    assert.equal(infos.micro.effectives.echoCancellation, false);
    assert.equal(infos.micro.effectives.deviceId, undefined);
    assert.ok(infos.bruit_db < -50 && infos.crete_db > -30, `${infos.bruit_db} ${infos.crete_db}`);
    // les notes tombent l'une après l'autre à leur place
    const suite = infos.notes.map(n => n.k).join(' ');
    assert.ok(suite.includes(NOTES.join(' ')), suite);
    // fermer coupe le micro
    await a.page.click('#dlg button:text-is("Fermer")');
    assert.equal(await a.evalue(async () => (await import('/js/micro.js')).decritMicro()), null);
  },
  { micro: 'chrome' },
);

// ---------- Fausse écoute ----------
// Elle entend `window.joue` : [{k, a: attaque, r: réponse}] en secondes après le premier bloc. Une attaque
// n'est rendue que si l'étape était armée avant elle, comme pour une vraie écoute qui guette une montée.
const FAUSSE = `
export class Oreille {
  constructor() { this.t0 = 0; }
  entend(bloc, t) { this.t0 ||= t; this.t = t; }
  ignore() {}
}
export class Ecoute {
  constructor(o) { this.o = o; this.quand = new Map(); this.faux = 0; this.att = []; this.ok = new Set(); }
  attendre(notes, t) { this.att = [...new Set(notes)]; this.depuis = Object.fromEntries(notes.map(k => [k, t])); }
  reprend(k, t, attaque) { this.depuis[k] = attaque ?? t; }
  trame(t) {
    // window.faux : [{k, a, z}], fausse note affirmée de a à z
    this.faux = (window.faux ?? []).find(x => t >= this.o.t0 + x.a && t < this.o.t0 + x.z)?.k ?? 0;
    for (const { k, a, r } of window.joue ?? []) {
      const quand = this.o.t0 + a;
      if (!this.att.includes(k) || this.ok.has(k) || t < this.o.t0 + r || quand <= this.depuis[k] + 0.02) continue;
      this.ok.add(k);
      this.quand.set(k, quand);
    }
  }
  fini() { return this.att.every(k => this.ok.has(k)); }
}`;
const imagine = (nom, droite, joue, f) =>
  essai(
    nom,
    { Essai: partition([{ droite }], { tempo: 120 }) },
    async a => {
      await a.ouvre('Essai');
      await a.mode('attente');
      await a.evalue(j => (window.joue = j), joue);
      await a.demarre();
      await f(a);
    },
    { micro: 'muet', ecoute: FAUSSE },
  );
const position = a => a.evalue(() => window.etat.position);

imagine(
  'notes plus rapides que la réponse : aucune perdue',
  ['C4e D4e E4e F4e G4e G4e G4e D4e'],
  // 70 ms entre deux attaques, 250 ms pour les reconnaître
  [60, 62, 64, 65, 67, 67, 67, 62].map((k, i) => ({ k, a: 1 + i * 0.07, r: 1.25 + i * 0.07 })),
  async a => {
    await bilan(a);
    assert.equal(await a.texte('pct'), '100 %');
  },
);
imagine(
  'la note suivante reconnue avant une basse lente compte',
  ['C4e D4e E4e F4e G4e F4e E4e D4e'],
  [
    { k: 60, a: 1, r: 1.3 },
    { k: 62, a: 1.1, r: 1.15 },
  ],
  async a => {
    await a.jusqua(() => window.etat.position == 2);
    await a.attend(300);
    assert.equal(await position(a), 2);
  },
);
imagine(
  'une note jouée avant son tour ne compte pas, la même attaque non plus',
  ['C4e D4e C5e D4e E4e E4e E4e E4e'],
  [
    { k: 62, a: 1, r: 1.05 }, // trop tôt
    { k: 60, a: 1.5, r: 1.6 },
    { k: 62, a: 2, r: 2.1 },
    { k: 72, a: 2, r: 2.12 }, // la même frappe, dont un harmonique ressemble à la suite
  ],
  async a => {
    await a.jusqua(() => window.etat.position == 1);
    await a.attend(250);
    assert.equal(await position(a), 1);
    await a.jusqua(() => window.etat.position == 2);
    await a.attend(400);
    assert.equal(await position(a), 2);
  },
);
essai(
  "une touche jouée à l'écran, reprise par le micro, ne compte qu'une fois",
  { Essai: partition([{ droite: ['C4q C4q C4q C4q'] }]) },
  async a => {
    await a.ouvre('Essai');
    await a.mode('attente');
    await a.demarre();
    await a.attend(300);
    await a.evalue(() => {
      const { ac } = window.son,
        debut = ac.currentTime;
      document
        .querySelector('#keys [data-k="60"]')
        .dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true }));
      // le haut-parleur rend la note 60 ms plus tard
      window.joue = [{ k: 60, a: debut + 0.06, r: debut + 0.15 }];
    });
    await a.attend(500);
    assert.equal(await position(a), 1);
  },
  { micro: 'muet', ecoute: FAUSSE.replace('this.t0 = 0;', '').replace('this.t0 ||= t;', 'this.t0 = 0;') },
);
const imagineFaux = (nom, faux, joue, f) =>
  imagine(nom, ['C4q D4q E4q F4q'], joue, async a => {
    await a.evalue(x => (window.faux = x), faux);
    await f(a);
  });
const vues = a => a.evalue(() => [...document.querySelectorAll('#fautes .fausse')].map(e => +e.dataset.k));
imagineFaux(
  'fausse note au micro : signalée une seule fois tant qu’elle sonne',
  [{ k: 61, a: 1, z: 3.5 }],
  [{ k: 60, a: 4, r: 4.05 }],
  async a => {
    await a.jusqua(() => document.querySelector('#fautes .fausse'));
    assert.deepEqual(await vues(a), [61]);
    await a.jusqua(() => window.etat.position == 1);
    assert.equal(await a.evalue(() => window.etat.resultats[0].erreurs[60]), 1);
    assert.deepEqual(await vues(a), []);
  },
);
imagineFaux(
  'fausse note au micro : rien si la bonne arrive, si elle vient d’une étape voisine',
  [
    { k: 61, a: 1, z: 1.1 }, // démentie 150 ms plus tard
    { k: 60, a: 2, z: 2.6 }, // la précédente, qui sonne encore
    { k: 64, a: 3, z: 3.6 }, // la suivante
  ],
  [{ k: 60, a: 1.1, r: 1.15 }],
  async a => {
    await a.evalue(() => {
      window.vu = 0;
      new window.MutationObserver(() => (window.vu += document.querySelectorAll('.fausse').length)).observe(
        document.getElementById('fautes'),
        { childList: true },
      );
    });
    await a.jusqua(() => window.etat.position == 1);
    await a.attend(3500);
    assert.equal(await a.evalue(() => window.vu), 0);
    assert.equal(await a.evalue(() => window.etat.resultats[0].ok), true);
  },
);
imagine(
  'au tempo, fausse note au micro : montrée si la bonne n’est jamais venue',
  ['C4q D4q E4q F4q', 'G4w'],
  [],
  async a => {
    await a.page.click('#go');
    await a.mode('tempo');
    await a.demarre();
    await a.jusqua(() => window.etat.ecoutes.length);
    await a.evalue(() => {
      const e = window.etat.ecoutes[0],
        debut = e.at - e.d.o.t0;
      window.faux = [{ k: 70, a: debut + 0.05, z: debut + 0.3 }];
    });
    await a.jusqua(() => 1 in window.etat.resultats);
    const r = await a.evalue(() => [0, 1].map(i => window.etat.resultats[i].fausses.map(f => f.k)));
    assert.deepEqual(r, [[70], []]);
    assert.equal(await a.page.locator('#pts .fausse').count(), 1);
  },
);
imagine(
  'au tempo : les notes sont jugées à leur attaque, même page figée',
  ['C4q D4q E4q F4q'],
  [],
  async a => {
    await a.page.click('#go');
    await a.mode('tempo');
    await a.demarre();
    await a.jusqua(() => window.etat.ecoutes.length);
    await a.evalue(() => {
      const e = window.etat.ecoutes[0];
      // reconnue 600 ms après l'attaque, donc après la limite de l'étape
      window.joue = [{ k: 60, a: e.at - e.d.o.t0, r: e.at - e.d.o.t0 + 0.6 }];
    });
    await a.jusqua(() => window.etat.position == 1);
    await a.evalue(() => {
      const fin = performance.now() + 900;
      while (performance.now() < fin);
    });
    await a.jusqua(() => 0 in window.etat.resultats);
    assert.equal(await a.evalue(() => window.etat.resultats[0].ok), true);
  },
);
imagine(
  'au tempo, une fausse note entendue par l’étape d’avant est comptée à la sienne',
  ['C4q D4q E4q F4q', 'G4w'],
  [],
  async a => {
    await a.page.click('#go');
    await a.mode('tempo');
    await a.demarre();
    await a.jusqua(() => window.etat.ecoutes.length > 1);
    await a.evalue(() => {
      // comme la vraie écoute : l'étape 0, encore ouverte, est seule à nommer l'attaque de l'étape 1
      const [e, suivante] = window.etat.ecoutes;
      let dite = false;
      e.d.trame = function (t) {
        const dis = !dite && t > suivante.at + 0.1;
        this.faux = dis ? 70 : 0;
        dite ||= dis;
      };
    });
    await a.jusqua(() => 1 in window.etat.resultats);
    const r = await a.evalue(() => [0, 1].map(i => window.etat.resultats[i].fausses.map(f => f.k)));
    assert.deepEqual(r, [[], [70]]);
  },
);

// ---------- Partage du micro ----------
const ouvert = a => a.evalue(async () => !!(await import('/js/micro.js')).decritMicro());
const attendMicro = a => a.jusqua(() => window.etat.marche == 'attente' && window.etat.ecoutes.length);
const testeLeMicro = async a => {
  await a.page.click('#set');
  await a.page.click('#dlg button:text-is("Tester")');
  await a.page.waitForSelector('#essai button:text-is("Enregistrer 20 s"):enabled');
};
essai(
  'Safari : arrêter pendant la demande du micro ne change pas la session, et ne le dit pas bloqué',
  { Gamme: GAMME },
  async a => {
    await a.evalue(() => {
      const vrai = navigator.mediaDevices.getUserMedia;
      Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' } });
      window.pistes = [];
      // Safari refuse le micro si la session passe à « playback » pendant la demande
      navigator.mediaDevices.getUserMedia = async (...x) => {
        await new Promise(r => setTimeout(r, 400));
        if (navigator.audioSession.type == 'playback') throw new DOMException('', 'InvalidStateError');
        const flux = await vrai(...x);
        window.pistes.push(...flux.getTracks());
        return flux;
      };
    });
    await a.ouvre('Gamme');
    await a.jusqua(() => window.etat.marche);
    await a.page.click('#go');
    await a.attend(700); // la demande abandonnée se termine
    assert.doesNotMatch(await a.texte('toast'), /bloqué/);
    assert.equal(await a.evalue(() => navigator.audioSession.type), 'playback');
    await a.page.click('#go');
    await attendMicro(a);
    assert.equal(await ouvert(a), true);
    assert.equal(await a.evalue(() => navigator.audioSession.type), 'play-and-record');
    await a.page.click('#go');
    assert.equal(await a.evalue(() => navigator.audioSession.type), 'playback');
    assert.ok(await a.evalue(() => window.pistes.every(p => p.readyState == 'ended')));
  },
  { micro: 'muet' },
);
essai(
  'essai du micro : un jeu endormi ne le lui prend pas, l’arrière-plan le ferme et le dit',
  { Gamme: GAMME },
  async a => {
    await a.ouvre('Gamme');
    await attendMicro(a);
    await a.evalue(() => {
      const { ac } = window.son,
        lit = Object.getOwnPropertyDescriptor(window.BaseAudioContext.prototype, 'currentTime').get;
      Object.defineProperty(ac, 'currentTime', { configurable: true, get: () => lit.call(ac) + 181 });
    });
    await a.jusqua(() => !window.etat.marche);
    await a.evalue(() => delete window.son.ac.currentTime);
    await a.evalue(() => document.getElementById('set').click());
    await a.page.click('#dlg button:text-is("Tester")');
    await a.page.click('#essai button:text-is("Enregistrer 20 s")');
    await a.attend(300);
    assert.equal(await ouvert(a), true);
    assert.match(await a.evalue(() => document.querySelector('#essai button').textContent), /^Joue/);
    const cache = oui =>
      a.evalue(oui => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => oui });
        document.dispatchEvent(new Event('visibilitychange'));
      }, oui);
    await cache(true);
    assert.equal(await ouvert(a), false);
    await cache(false);
    assert.match(await a.evalue(() => document.querySelector('#essai').textContent), /Le micro s’est arrêté/);
    await a.page.click('#dlg button:text-is("Fermer")');
    await attendMicro(a);
    assert.equal(await ouvert(a), true);
    await testeLeMicro(a);
    await a.page.click('#dlg button:text-is("Fermer")');
    await attendMicro(a);
    assert.equal(await ouvert(a), true, 'le jeu reprend le sien');
  },
  { micro: 'muet' },
);
