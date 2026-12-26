/* global window, document, requestAnimationFrame */
// Lecture de notes : la logique seule, puis l'exercice dans un vrai navigateur.
// node --test tests/learn-notes.test.js
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chargeSons, enregistre, hasard, wav } from './ecoute.simulateur.js';
import { demarreServeur, lanceNavigateur, LUNE, ouvreAppli } from './moteur.outils.js';
import {
  Allure,
  blanches,
  claviers,
  hampe,
  LENTE,
  lignesEnPlus,
  lisNote,
  nomLu,
  place,
  programme,
  RAPIDE,
  Tirage,
  TOUCHE,
} from '../site/js/learn/notes-logique.js';
import { Progres } from '../site/js/learn/progres.js';

// ---------- Logique ----------
test('place des notes connues dans les deux clés', () => {
  // [clé, note, place (0 : 1re ligne, 8 : 5e ligne), hauteur MIDI, nom]
  for (const [cle, n, p, k, nom] of [
    ['sol', 'E4', 0, 64, 'mi'],
    ['sol', 'G4', 2, 67, 'sol'],
    ['sol', 'B4', 4, 71, 'si'],
    ['sol', 'F5', 8, 77, 'fa'],
    ['sol', 'C4', -2, 60, 'do'],
    ['sol', 'D4', -1, 62, 'ré'],
    ['sol', 'A3', -4, 57, 'la'],
    ['sol', 'A5', 10, 81, 'la'],
    ['sol', 'C6', 12, 84, 'do'],
    ['sol', 'F#4', 1, 66, 'fa♯'],
    ['sol', 'Bb4', 4, 70, 'si♭'],
    ['fa', 'G2', 0, 43, 'sol'],
    ['fa', 'F3', 6, 53, 'fa'],
    ['fa', 'A3', 8, 57, 'la'],
    ['fa', 'C4', 10, 60, 'do'],
    ['fa', 'B3', 9, 59, 'si'],
    ['fa', 'E2', -2, 40, 'mi'],
    ['fa', 'C2', -4, 36, 'do'],
    ['fa', 'E4', 12, 64, 'mi'],
    ['fa', 'Eb3', 5, 51, 'mi♭'],
  ]) {
    const x = lisNote(cle, n);
    assert.deepEqual([place(x), x.k, nomLu(x)], [p, k, nom], `${cle} ${n}`);
  }
  assert.equal(nomLu(lisNote('sol', 'Bb4'), true), 'B♭');
});

test('lignes supplémentaires et hampes', () => {
  assert.deepEqual([-1, -2, -3, -4, 0, 8, 9, 10, 11, 12].map(lignesEnPlus), [
    [],
    [-2],
    [-2],
    [-2, -4],
    [],
    [],
    [],
    [10],
    [10],
    [10, 12],
  ]);
  assert.deepEqual(
    [3, 4].map(p => hampe(p).monte),
    [true, false],
  );
  assert.deepEqual(
    [4, -2, -4, 12].map(p => hampe(p).longueur),
    [3.5, 3.5, 4, 4],
  );
});

const alea = (
  s => () =>
    (s = (s * 16807) % 2147483647) / 2147483647
)(7);
const tirage = (cle, niveau, ouvertes = 99) => {
  const p = new Progres('essai');
  p.donnees.ouvertes = ouvertes;
  return new Tirage(p, programme(cle, niveau), alea);
};

test('un niveau commence par quelques notes et en ajoute une quand elles sont sues', () => {
  const t = tirage('sol', 3, 0);
  assert.deepEqual(
    t.enJeu.map(n => n.id),
    ['sol.G4', 'sol.A4', 'sol.F4'],
  );
  for (let i = 0; i < 4; i++) for (const n of t.enJeu) t.progres.repond(n.id, true, 1000);
  assert.equal(t.avance(), 'sol.E4');
  assert.equal(t.suivante().id, 'sol.E4', 'la nouvelle vient tout de suite');
  assert.equal(t.enJeu.length, 4);
  assert.equal(t.avance(), null);
});

test('motifs : 3 à 5 notes, conjointes ou de tierce en tierce, sur une seule portée', () => {
  for (const [cle, ouvertes] of [
    ['sol', 0],
    ['fa', 99],
    ['deux', 0],
    ['deux', 99],
  ]) {
    const t = tirage(cle, 4, ouvertes),
      motifs = [];
    for (let i = 0; i < 400; i++) {
      const n = t.suivante();
      if (n.groupe) motifs.push([]);
      motifs.at(-1).push(n);
    }
    motifs.pop();
    for (const m of motifs) {
      assert.ok(m.length >= 3 && m.length <= 5);
      const pas = m.slice(1).map((n, i) => Math.abs(n.degre - m[i].degre));
      assert.ok(
        pas.every(x => x == pas[0] && (x == 1 || x == 2)),
        String(pas),
      );
      assert.ok(m.every(n => n.cle == m[0].cle));
    }
  }
});

test('un bécarre lève le doute après une altération récente', () => {
  const t = tirage('sol', 5);
  t.prevues = ['F#4', 'A5', 'F4', 'B4'].map(n => lisNote('sol', n));
  assert.deepEqual(
    [1, 2, 3, 4].map(() => t.suivante().becarre),
    [false, false, true, false],
  );
});

test('allure : attend, défile, accélère, ralentit, attend de nouveau', () => {
  const a = new Allure();
  for (let i = 0; i < 7; i++) assert.equal(a.repond(true, 2000), '');
  assert.equal(a.v, 0);
  assert.equal(a.repond(true, 2000), 'defile');
  assert.equal(a.v, 24);
  a.repond(true, 1500);
  const v = a.v;
  assert.ok(v > 24);
  a.repond(true, 1500, 1);
  assert.ok(a.v / v > v / 24, 'plus vite quand l’élève est en avance');
  const haut = a.v;
  a.repond(false);
  assert.ok(a.v < haut && a.v > 0);
  a.repond(false);
  assert.equal(a.repond(false), 'attend');
  assert.equal(a.v, 0);
  for (let i = 0; i < 400; i++) a.repond(true, 500, 1);
  assert.equal(a.v, RAPIDE);
  const lent = new Allure();
  for (let i = 0; i < 20; i++) lent.repond(true, 8000);
  assert.equal(lent.v, 0, 'des réponses lentes gardent l’attente');
  assert.ok(LENTE < 24);
});

test('clavier : toutes les notes du niveau, bords blancs, touches assez larges', () => {
  for (const largeur of [390, 844, 1032, 1376])
    for (const cle of ['sol', 'fa', 'deux'])
      for (let niveau = 1; niveau <= 5; niveau++) {
        const { ordre } = programme(cle, niveau, largeur < 600),
          L = claviers(ordre, largeur),
          ou = `${largeur} ${cle} ${niveau}`;
        for (const [bas, haut] of L) {
          assert.ok(largeur / blanches(bas, haut) >= TOUCHE, ou);
          assert.ok(![bas, haut].some(k => [1, 3, 6, 8, 10].includes(k % 12)), ou);
        }
        for (const n of ordre) {
          const [bas, haut] = L.length > 1 && n.cle == 'fa' ? L[1] : L[0];
          assert.ok(n.k >= bas && n.k <= haut, `${ou} ${n.id}`);
        }
      }
});

// ---------- Navigateur ----------
let serveur, navigateur;
before(async () => {
  serveur = await demarreServeur();
  navigateur = await lanceNavigateur();
});
after(async () => {
  await navigateur?.close();
  serveur?.ferme();
});

const BLANCHES = [0, 2, 4, 5, 7, 9, 11];
/** Hauteur de la note surlignée, lue au pixel sur la portée comme le ferait l'élève. */
const lis = a =>
  a
    .evalue(() => {
      const milieu = e => {
          const r = e.getBoundingClientRect();
          return r.top + r.height / 2;
        },
        lignes = [...document.querySelectorAll('.zone-portee .portee rect')]
          .filter(e => e.getBoundingClientRect().width > 100)
          .map(milieu),
        tete = milieu(document.querySelector('.visee ellipse')),
        demi = (lignes[1] - lignes[0]) / 2,
        deux = lignes.length > 5,
        enBas = deux && tete > (lignes[4] + lignes[5]) / 2,
        cle = deux
          ? enBas
            ? 'fa'
            : 'sol'
          : document.querySelector('.reglettes [aria-pressed=true]').textContent;
      return { cle: cle.toLowerCase(), p: (lignes[enBas ? 9 : 4] - tete) / demi };
    })
    .then(({ cle, p }) => {
      assert.ok(Math.abs(p - Math.round(p)) < 0.06, `tête mal posée : ${p}`);
      // première ligne : mi4 en clé de sol, sol2 en clé de fa
      const d = Math.round(p) + (cle == 'sol' ? 4 * 7 + 2 : 2 * 7 + 4);
      return 12 * (Math.floor(d / 7) + 1) + BLANCHES[d % 7];
    });
const appuie = (a, k) =>
  a.evalue(
    k =>
      document
        .querySelector(`.touches [data-k="${k}"]`)
        .dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true })),
    k,
  );
const consigne = a => a.evalue(() => document.querySelector('.consigne').textContent);
const chiffres = a => a.evalue(() => [...document.querySelectorAll('.chiffres b')].map(e => e.textContent));
const suivi = (a, cle) =>
  a.evalue(c => JSON.parse(localStorage.getItem('pupitre2learn.notes.' + c))?.questions ?? {}, cle);
const total = async (a, cle) => Object.values(await suivi(a, cle)).reduce((s, x) => s + x.total, 0);
const defilement = a =>
  a.evalue(() => new window.DOMMatrix(document.querySelector('.visee').style.transform).m41);
/** Joue `n` notes justes ; celles qu'on présente comprises. */
async function joueJuste(a, n, pause = 60) {
  for (let i = 0; i < n; i++) {
    await appuie(a, await lis(a));
    await a.attend(pause);
  }
}
/** `connues` : l'élève a déjà vu toutes les notes, aucune n'est présentée. */
const essai = (nom, reglage, f, { connues = true, facon = 'ecran', avant = () => {}, ...options } = {}) =>
  test(nom, { timeout: 120000 }, async () => {
    const a = await ouvreAppli(navigateur, serveur.adresse, { Lune: LUNE }, options);
    try {
      await a.evalue(
        ([r, questions, facon]) => {
          localStorage.setItem('pupitre2learn.notes', JSON.stringify(r));
          localStorage.setItem('pupitre2learn.facon', JSON.stringify(facon));
          localStorage.setItem(`pupitre2learn.notes.${r.cle}.${r.niveau}`, JSON.stringify({ questions }));
        },
        [
          reglage,
          connues
            ? Object.fromEntries(
                programme(reglage.cle, reglage.niveau).ordre.map(n => [
                  n.id,
                  { suite: [1], ms: 1000, total: 1, confusions: {} },
                ]),
              )
            : {},
          facon,
        ],
      );
      await avant(a);
      await a.page.click('#versLearn');
      await a.page.click('.exercice >> nth=0');
      await a.page.waitForSelector('.visee');
      await f(a);
      assert.deepEqual(a.erreurs, []);
    } finally {
      await a.ferme();
    }
  });

for (const [cle, w, h] of [
  ['sol', 1032, 1376],
  ['fa', 1376, 1032],
  ['deux', 390, 844],
])
  essai(
    `partie à l'écran, ${cle}, ${w} x ${h} : la note lue est la note attendue`,
    { cle, niveau: 3 },
    async a => {
      await joueJuste(a, 25);
      const q = await suivi(a, cle + '.3');
      assert.ok(Object.values(q).every(x => x.suite.every(Boolean)));
      assert.equal((await chiffres(a))[1], '25');
      assert.equal((await chiffres(a))[2], '25');
      assert.ok(Object.values(q).some(x => x.ms > 0 && x.ms != 1000));
    },
    { w, h },
  );

essai(
  'une note jamais vue est montrée, pas comptée',
  { cle: 'sol', niveau: 1 },
  async a => {
    assert.match(await consigne(a), /^Nouvelle note/);
    const k = await lis(a);
    assert.ok(await a.evalue(k => document.querySelector(`.touches [data-k="${k}"].r`), k));
    await appuie(a, k == 60 ? 62 : 60);
    await appuie(a, k);
    assert.equal(await total(a, 'sol.1'), 0);
  },
  { connues: false },
);

essai(
  'erreur : rouge, vert et nom ; comptée une fois ; la file continue',
  { cle: 'sol', niveau: 1 },
  async a => {
    const k = await lis(a),
      fausse = k == 65 ? 67 : 65,
      avant = await total(a, 'sol.1');
    await appuie(a, fausse);
    await appuie(a, fausse + 2);
    const vu = await a.evalue(
      ([k, f]) =>
        [k, f].map(x => {
          const e = document.querySelector(`.touches [data-k="${x}"]`);
          return [e.className, e.dataset.nom];
        }),
      [k, fausse],
    );
    assert.deepEqual(vu, [
      ['ok', { 60: 'do', 62: 'ré', 64: 'mi' }[k]],
      ['ko', { 65: 'fa', 67: 'sol' }[fausse]],
    ]);
    assert.equal(await a.page.locator('.couloir .visee.faux').count(), 1);
    await appuie(a, k);
    assert.equal(await total(a, 'sol.1'), avant + 1);
    const { questions } = await a.evalue(() => JSON.parse(localStorage.getItem('pupitre2learn.notes.sol.1')));
    assert.equal(Object.values(questions).find(x => x.total == 2).confusions[fausse], 1);
    assert.equal(await a.page.locator('.couloir .visee.faux').count(), 0);
    await joueJuste(a, 2);
    assert.equal((await chiffres(a))[1], '2');
  },
);

essai('l’octave compte', { cle: 'sol', niveau: 2 }, async a => {
  while ((await lis(a)) != 72) await joueJuste(a, 1);
  await appuie(a, 60);
  assert.match(await consigne(a), /C’est bien un do, mais plus haut/);
});

essai('défilement : démarre, accélère, ralentit, note manquée', { cle: 'sol', niveau: 3 }, async a => {
  const v = async () => +(await chiffres(a))[0];
  const x0 = await defilement(a);
  await a.attend(400);
  assert.equal(await defilement(a), x0, 'au début la note attend');
  await joueJuste(a, 8, 250);
  assert.match(await consigne(a), /défilent/);
  const depart = await v();
  await joueJuste(a, 6, 250);
  const vite = await v();
  assert.ok(vite > depart, `${depart} ${vite}`);
  const x = await defilement(a);
  await a.attend(300);
  assert.ok((await defilement(a)) < x);
  const avant = await total(a, 'sol.3');
  // sans réponse, la note arrive à la clé
  await a.jusqua(() => document.querySelector('.couloir .manquee'));
  assert.match(await consigne(a), /^C’était /);
  assert.ok(await a.evalue(() => document.querySelector('.touches .ok')));
  assert.equal(await total(a, 'sol.3'), avant + 1);
  assert.ok((await v()) < vite);
  assert.equal((await chiffres(a))[1], '0');
  // sans aucune réponse, la note finit par attendre
  await a.jusqua(() => /t’attend/.test(document.querySelector('.consigne').textContent));
  await a.attend(600);
  const y = await defilement(a);
  await a.attend(300);
  assert.equal(await defilement(a), y);
});

essai(
  'mouvement réduit : la file avance par à-coups',
  { cle: 'sol', niveau: 3 },
  async a => {
    await joueJuste(a, 9, 150);
    const vues = await a.evalue(
      () =>
        new Promise(fin => {
          const vues = new Set(),
            debut = performance.now(),
            note = [...document.querySelectorAll('.couloir > div')].at(-1);
          (function regarde() {
            vues.add(note.style.transform);
            if (performance.now() - debut > 2500) fin(vues.size);
            else requestAnimationFrame(regarde);
          })();
        }),
    );
    assert.ok(vues >= 2 && vues <= 5, String(vues));
  },
  { avant: a => a.page.emulateMedia({ reducedMotion: 'reduce' }) },
);

const cache = (a, oui) =>
  a.evalue(oui => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => oui });
    document.dispatchEvent(new Event('visibilitychange'));
  }, oui);
essai('pause : bouton et arrière-plan, reprise par un geste', { cle: 'sol', niveau: 3 }, async a => {
  await joueJuste(a, 9, 100);
  for (const met of [() => a.page.click('.outils [aria-label=Pause]'), () => cache(a, true)]) {
    await met();
    const x = await defilement(a),
      avant = await total(a, 'sol.3');
    await appuie(a, await lis(a));
    await cache(a, false);
    await a.attend(500);
    assert.equal(await defilement(a), x);
    assert.equal(await total(a, 'sol.3'), avant);
    await a.page.click('.reprise');
    await a.attend(300);
    assert.ok((await defilement(a)) < x);
  }
});

essai('réglages mémorisés, bilan, carte', { cle: 'sol', niveau: 3 }, async a => {
  await joueJuste(a, 4);
  await a.page.click('.outils [aria-label=Bilan]');
  assert.match(await a.texte('dlg'), /Clé de sol, niveau 3\. 100 % de notes justes, 4 à la suite/);
  assert.ok((await a.page.locator('#dlg .ligne-bilan ellipse').count()) >= 3);
  await a.page.click('#dlg > .b');
  await a.page.click('.reglettes button:text-is("Fa")');
  await a.page.click('.niveau');
  await a.page.click('.choix-niveau >> nth=1');
  assert.equal(await a.page.locator('.reprise').isVisible(), false);
  await joueJuste(a, 8);
  await a.page.click('[aria-label="Retour aux exercices"]');
  assert.match(await a.evalue(() => document.querySelector('.exercice').textContent), /Clé de fa, niveau 2/);
});

essai('changer la taille garde la partie', { cle: 'deux', niveau: 3 }, async a => {
  await joueJuste(a, 3);
  await a.page.setViewportSize({ width: 820, height: 1180 });
  await a.attend(200);
  await joueJuste(a, 3);
  assert.equal((await chiffres(a))[1], '6');
});

// ---------- Micro ----------
// Fausse écoute : `window.sonne(k)` joue une note, reconnue juste si elle est attendue, fausse sinon.
const FAUSSE = `
export class Oreille { entend(bloc, t) { this.t = t; } ignore() {} }
export class Ecoute {
  constructor() { this.att = []; this.ok = new Set(); this.quand = new Map(); this.faux = 0; }
  attendre(notes, t) { this.att = notes; this.depuis = t; }
  reprend() {}
  trame(t) {
    const s = window.sonnerie;
    this.faux = 0;
    if (!s || s.t <= this.depuis || t > s.t + 0.1) return;
    if (this.att.includes(s.k)) { this.ok.add(s.k); this.quand.set(s.k, s.t); }
    else this.faux = s.k;
  }
  fini() { return this.att.every(k => this.ok.has(k)); }
}`;
const micro = { facon: 'piano', micro: 'muet', ecoute: FAUSSE };
const sonne = async (a, k) => {
  await a.evalue(k => (window.sonnerie = { k, t: window.son.ac.currentTime }), k);
  await a.attend(550);
};
const ouvert = a => a.evalue(async () => !!(await import('/js/micro.js')).decritMicro());

essai(
  'micro : juste, fausse note douteuse pardonnée, puis comptée une seule fois',
  { cle: 'sol', niveau: 1 },
  async a => {
    await a.jusqua(() => /sur ton piano/.test(document.querySelector('.consigne').textContent));
    await a.attend(200);
    const debut = await total(a, 'sol.1');
    await sonne(a, await lis(a));
    assert.equal(await total(a, 'sol.1'), debut + 1);
    // mal entendue une fois : rien n'est compté, la bonne note suffit
    await sonne(a, 77);
    assert.match(await consigne(a), /^J’ai entendu fa\. Rejoue/);
    assert.equal(await a.page.locator('.couloir .faux').count(), 0);
    await sonne(a, await lis(a));
    assert.equal((await chiffres(a))[1], '2');
    // deux fois : c'est une erreur, et une seule
    const k = await lis(a);
    for (let i = 0; i < 4; i++) await sonne(a, 77);
    assert.equal(await total(a, 'sol.1'), debut + 3);
    assert.equal(await a.page.locator('.couloir .visee.faux').count(), 1);
    await sonne(a, k);
    assert.equal(await a.page.locator('.couloir .visee.faux').count(), 0);
    // une touche de l'écran est certaine
    await appuie(a, (await lis(a)) == 67 ? 65 : 67);
    assert.equal(await total(a, 'sol.1'), debut + 4);
  },
  micro,
);
essai(
  'micro perdu : pause, un geste le rouvre ; sortir libère tout',
  { cle: 'sol', niveau: 1 },
  async a => {
    await a.jusqua(() => /sur ton piano/.test(document.querySelector('.consigne').textContent));
    assert.equal(await ouvert(a), true);
    await cache(a, true);
    await cache(a, false);
    assert.equal(await ouvert(a), false);
    assert.match(await a.evalue(() => document.querySelector('.reprise').textContent), /micro/);
    await a.page.click('.reprise');
    await a.attend(400);
    assert.equal(await ouvert(a), true);
    const avant = await total(a, 'sol.1');
    await sonne(a, await lis(a));
    assert.equal(await total(a, 'sol.1'), avant + 1);
    await a.page.click('[aria-label="Retour aux exercices"]');
    assert.equal(await ouvert(a), false);
    const trames = await a.evalue(async () => {
      let n = 0;
      const vraie = window.requestAnimationFrame;
      window.requestAnimationFrame = f => (n++, vraie(f));
      await new Promise(r => setTimeout(r, 300));
      window.requestAnimationFrame = vraie;
      return n;
    });
    assert.equal(trames, 0);
    await cache(a, true);
    await cache(a, false);
  },
  micro,
);
essai(
  'micro refusé : l’exercice se joue à l’écran',
  { cle: 'sol', niveau: 1 },
  async a => {
    await a.attend(400);
    assert.match(await consigne(a), /sur le clavier/);
    await joueJuste(a, 3);
    assert.equal((await chiffres(a))[1], '3');
  },
  { facon: 'piano' },
);

test(
  'vrai détecteur : do et ré joués au piano, relus par le micro de Chrome',
  { timeout: 120000 },
  async () => {
    const dossier = mkdtempSync(join(tmpdir(), 'pupitre-notes-')),
      fichier = join(dossier, 'notes.wav'),
      sons = await chargeSons(navigateur, serveur.adresse),
      // une note par seconde après trois secondes de silence
      notes = Array.from({ length: 12 }, (_, i) => [i % 2 ? 62 : 60, 3 + i, 0.8, 0.3]);
    writeFileSync(fichier, wav(enregistre(sons, notes, 20, hasard(3))));
    const n = await lanceNavigateur([
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        `--use-file-for-fake-audio-capture=${fichier}`,
      ]),
      a = await ouvreAppli(n, serveur.adresse, { Lune: LUNE }, { micro: 'chrome' });
    try {
      await a.evalue(() => {
        const vue = { suite: [1], ms: 1000, total: 1, confusions: {} };
        localStorage.setItem('pupitre2learn.facon', '"piano"');
        localStorage.setItem(
          'pupitre2learn.notes.sol.1',
          JSON.stringify({ questions: { 'sol.C4': vue, 'sol.D4': vue, 'sol.E4': vue } }),
        );
        Math.random = () => 0; // tire do, ré, do, ré…
      });
      await a.page.click('#versLearn');
      await a.page.click('.exercice >> nth=0');
      await a.jusqua(() => +document.querySelectorAll('.chiffres b')[1].textContent >= 10);
      const q = await suivi(a, 'sol.1');
      assert.ok(Object.values(q).every(x => x.suite.every(Boolean)));
      assert.deepEqual(a.erreurs, []);
    } finally {
      await n.close();
      rmSync(dossier, { recursive: true });
    }
  },
);
