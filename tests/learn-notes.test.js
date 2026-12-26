/* global window, document, innerWidth, innerHeight, requestAnimationFrame */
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
  Decouverte,
  hampe,
  lignesEnPlus,
  lisNote,
  MOTIFS,
  NIVEAUX,
  nomLu,
  place,
  programme,
  REUSSITE,
  Tirage,
  TOUCHE,
  VITESSES,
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
const tirage = (cle, niveau) => new Tirage(new Progres('essai'), programme(cle, niveau), alea);
const suite = (t, n) => Array.from({ length: n }, () => t.suivante());
const CLES = ['sol', 'fa', 'deux'];

test('niveaux : étendue, nombre de notes, lignes supplémentaires, note par note', () => {
  // [bas, haut, nombre de notes, lignes en bas, lignes en haut]
  const VOULU = {
    sol: [
      ['C4', 'G4', 5, 1, 0],
      ['C4', 'C5', 8, 1, 0],
      ['D4', 'G5', 11, 0, 0],
      ['C4', 'A5', 13, 1, 1],
      ['A3', 'C6', 17, 2, 2],
      ['A3', 'C6', 17, 2, 2],
      ['C4', 'A5', 24, 1, 1],
      ['A3', 'C6', 17, 2, 2],
      ['F3', 'G6', 23, 3, 4],
      ['F3', 'G6', 43, 3, 4],
    ],
    fa: [
      ['C3', 'G3', 5, 0, 0],
      ['C3', 'C4', 8, 0, 1],
      ['F2', 'B3', 11, 0, 0],
      ['E2', 'C4', 13, 1, 1],
      ['C2', 'E4', 17, 2, 2],
      ['C2', 'E4', 17, 2, 2],
      ['E2', 'C4', 25, 1, 1],
      ['C2', 'E4', 17, 2, 2],
      ['A1', 'G4', 21, 3, 3],
      ['A1', 'G4', 39, 3, 3],
    ],
  };
  assert.equal(NIVEAUX.length, 10);
  for (const cle of ['sol', 'fa'])
    VOULU[cle].forEach(([bas, haut, nombre, enBas, enHaut], i) => {
      const ou = `${cle} ${i + 1}`,
        { ordre } = programme(cle, i + 1),
        naturelles = ordre.filter(n => !n.alt),
        d = naturelles.map(n => n.degre),
        lignes = L => Math.max(...L.map(n => lignesEnPlus(place(n)).length), 0);
      assert.equal(ordre.length, nombre, ou);
      assert.equal(new Set(ordre.map(n => n.id)).size, nombre, ou);
      assert.deepEqual(
        naturelles.map(n => n.id),
        Array.from({ length: lisNote(cle, haut).degre - lisNote(cle, bas).degre + 1 }, (_, j) => {
          const x = lisNote(cle, bas).degre + j;
          return `${cle}.${'CDEFGAB'[x % 7]}${Math.floor(x / 7)}`;
        }),
        ou,
      );
      assert.equal(lignes(ordre.filter(n => place(n) < 0)), enBas, ou);
      assert.equal(lignes(ordre.filter(n => place(n) > 8)), enHaut, ou);
      const alterees = ordre.filter(n => n.alt);
      assert.equal(alterees.length > 0, i == 6 || i == 9, ou);
      for (const n of alterees) {
        assert.ok(['fa♯', 'do♯', 'sol♯', 'si♭', 'mi♭', 'la♭'].includes(nomLu(n)), n.id);
        assert.ok(d.includes(n.degre), n.id);
      }
      assert.deepEqual(
        programme('deux', i + 1).ordre.filter(n => n.cle == cle),
        ordre,
        ou,
      );
    });
});

test('tirage : équilibré sur toute l’étendue, peu de répétitions', () => {
  for (const cle of CLES)
    for (let niveau = 1; niveau <= 10; niveau++) {
      const t = tirage(cle, niveau),
        total = 300 * t.ordre.length,
        S = suite(t, total),
        ou = `${cle} ${niveau}`,
        compte = {};
      for (const n of S) compte[n.id] = (compte[n.id] ?? 0) + 1;
      for (const { id } of t.ordre)
        assert.ok(compte[id] > 100 && compte[id] < 900, `${ou} ${id} ${compte[id]}`);
      if (!t.tirages.includes('motif'))
        assert.ok(S.filter((n, i) => i && n.id == S[i - 1].id).length < 0.1 * S.length, ou);
      assert.ok(
        S.every((n, i) => !n.becarre || (!n.alt && S.slice(Math.max(0, i - 12), i).some(x => x.alt))),
      );
    }
  // un niveau à notes isolées fait vite le tour
  for (const niveau of [1, 3, 5])
    assert.ok(new Set(suite(tirage('sol', niveau), 40).map(n => n.id)).size >= [0, 5, 0, 10, 0, 15][niveau]);
});

test('tirage : la suite ne se devine pas et change à chaque partie', () => {
  // une note récente garde de vraies chances de revenir : au moins la moitié de celles d'un tirage uniforme
  for (const niveau of [2, 3, 5]) {
    const t = tirage('sol', niveau),
      n = t.ordre.length,
      S = suite(t, 8000).map(x => x.id),
      part = S.filter((id, i) => S.slice(i + 1, i + 5).includes(id)).length / S.length;
    assert.ok(part > 0.5 * (1 - (1 - 1 / n) ** 4), `${niveau} ${part}`);
  }
  // la découverte non plus : ni le début, ni l'ordre des notes neuves
  for (const niveau of [1, 3, 5]) {
    const parties = Array.from({ length: 20 }, () => decouvre('sol', niveau).vues.map(x => x.n.id));
    assert.ok(new Set(parties.map(L => `${L.slice(0, 8)}`)).size >= 18, `début, niveau ${niveau}`);
    assert.ok(new Set(parties.map(L => L[0])).size >= 3, `première note, niveau ${niveau}`);
  }
});

test('tirage : une note mal sue revient plus souvent, même apprise à un autre niveau', () => {
  const p = new Progres('essai');
  for (const { id } of programme('sol', 9).ordre)
    for (let i = 0; i < 10; i++) p.repond(id, id != 'sol.B4', 1000);
  for (const niveau of [3, 5, 9]) {
    const t = new Tirage(p, programme('sol', niveau), alea),
      part = suite(t, 12000).filter(n => n.id == 'sol.B4').length / 12000;
    // un peu, pas plus : sinon les notes ratées chassent les autres
    const fois = part * t.ordre.length;
    assert.ok(fois > 1.15 && fois < 1.8, `${niveau} ${fois}`);
  }
});

/** Découvre un niveau, `avance` notes à l'écran après celle à trouver. `juste(n)` : première réponse. */
function decouvre(cle, niveau, { progres = new Progres('essai'), juste = () => true, avance = 5 } = {}) {
  const N = programme(cle, niveau),
    t = new Tirage(progres, N, alea),
    d = new Decouverte(t, N.entree),
    file = [],
    vues = []; // {n, juste, enJeu}
  while (!d.finie) {
    while (file.filter(f => !f.etat).length <= avance) file.push({ n: t.suivante(), etat: '' });
    const f = file.find(f => !f.etat),
      { n } = f,
      ok = n.neuve || juste(n);
    vues.push({ n, juste: ok, enJeu: t.jeu.length });
    if (!n.neuve) progres.repond(n.id, ok);
    f.etat = ok ? 'juste' : 'faux';
    d.apres(n, ok, file);
    if (vues.length > 5000) throw new Error('sans fin');
  }
  return { vues, total: N.ordre.length, progres };
}
const mediane = L => [...L].sort((a, b) => a - b)[L.length >> 1];

test('découverte : cinq notes au départ, chacune montrée une fois puis redemandée peu après', () => {
  for (const cle of CLES)
    for (let niveau = 1; niveau <= 10; niveau++)
      for (const avance of [3, 5, 8]) {
        const { vues, total } = decouvre(cle, niveau, { avance }),
          ou = `${cle} ${niveau} ${avance}`,
          neuves = vues.flatMap(({ n }, i) => (n.neuve ? [i] : []));
        assert.equal(vues[0].enJeu, 5, ou);
        assert.equal(neuves.length, total, ou);
        assert.equal(new Set(neuves.map(i => vues[i].n.id)).size, total, ou);
        for (const i of neuves) {
          const suite = vues.slice(i + 1).findIndex(x => x.n.id == vues[i].n.id);
          assert.ok(suite >= 1 && suite <= 5, `${ou} : ${vues[i].n.id} redemandée après ${suite}`);
          assert.ok(!vues.slice(0, i).some(x => x.n.id == vues[i].n.id), 'montrée avant d’être demandée');
        }
        // au-delà des cinq premières, deux ou trois bonnes réponses entre deux notes neuves
        neuves.slice(6).forEach((i, j) => {
          const entre = i - neuves[j + 5] - 1;
          assert.ok(entre >= 2 && entre <= 3, `${ou} : ${entre}`);
        });
        vues.forEach(({ n }, i) => {
          const alt = vues
            .slice(Math.max(0, i - 12), i)
            .findLast(x => x.n.cle == n.cle && x.n.degre == n.degre);
          assert.equal(n.becarre, !n.alt && !!alt?.n.alt, `${ou} : bécarre`);
        });
      }
});

test('découverte : pas de note neuve juste après une erreur, la note ratée revient', () => {
  for (const cle of CLES)
    for (const niveau of [3, 5, 9, 10]) {
      const { vues } = decouvre(cle, niveau, { juste: () => alea() < 0.75 });
      vues.forEach(({ n, juste }, i) => {
        if (juste || i + 9 > vues.length) return;
        assert.ok(!vues[i + 1]?.n.neuve, `${cle} ${niveau}`);
        assert.ok(vues.slice(i + 1, i + 9).some(x => x.n.id == n.id));
      });
    }
});

test('découverte : les notes sues ailleurs sont en jeu d’emblée', () => {
  const progres = decouvre('sol', 4).progres,
    { vues } = decouvre('sol', 5, { progres });
  assert.equal(vues[0].enJeu, 13);
  assert.deepEqual(
    vues
      .filter(x => x.n.neuve)
      .map(x => x.n.id.slice(4))
      .sort(),
    ['A3', 'B3', 'B5', 'C6'],
  );
  assert.ok(!vues[0].n.neuve);
  assert.equal(decouvre('sol', 6, { progres }).vues.length, 0, 'mêmes notes qu’au niveau 5');
  assert.equal(decouvre('deux', 5, { progres }).vues.filter(x => x.n.neuve && x.n.cle == 'sol').length, 0);
});

test('durée de la découverte pour un élève qui répond juste', t => {
  for (const cle of CLES) {
    const seul = [],
      ordre = [],
      progres = new Progres('essai');
    for (let niveau = 1; niveau <= 10; niveau++) {
      seul.push(mediane(Array.from({ length: 21 }, () => decouvre(cle, niveau).vues.length)));
      ordre.push(decouvre(cle, niveau, { progres }).vues.length);
    }
    t.diagnostic(`${cle}, niveau ouvert sans rien savoir : ${seul.join(' ')}`);
    t.diagnostic(`${cle}, niveaux faits dans l'ordre : ${ordre.join(' ')}`);
    assert.ok(seul.every((x, i) => x <= 4.2 * programme(cle, i + 1).ordre.length));
  }
});

test('grands sauts : une quinte au moins sur la même portée', () => {
  for (const cle of CLES) {
    const vue = {};
    for (const n of suite(tirage(cle, 6), 3000)) {
      if (vue[n.cle]) assert.ok(Math.abs(n.degre - vue[n.cle].degre) >= 4);
      vue[n.cle] = n;
    }
  }
});

test('motifs : 3 à 6 notes, une forme connue, une seule portée, une tonalité', () => {
  const formes = Object.entries(MOTIFS).flatMap(([nom, L]) =>
      L.flatMap(f => [1, -1].map(s => [f.map(d => d * s || 0).join(), nom])),
    ),
    parForme = new Map(formes);
  for (const [cle, niveau] of [...CLES.map(c => [c, 8]), ...CLES.map(c => [c, 10])]) {
    const t = tirage(cle, niveau),
      vues = new Set();
    for (let i = 0; i < 800; i++) {
      const m = t.tire();
      if (m.length == 1) continue;
      const forme = parForme.get(m.map(n => n.degre - m[0].degre).join());
      assert.ok(m.length >= 3 && m.length <= 6 && forme, m.map(n => n.id).join());
      vues.add(forme);
      assert.ok(m.every(n => n.cle == m[0].cle));
      const alt = m.map(n => n.alt);
      assert.ok(!(alt.includes(1) && alt.includes(-1)));
      // ni fa et fa dièse, ni do dièse sans fa dièse
      for (const a of m) for (const b of m) if ((a.degre - b.degre) % 7 == 0) assert.equal(a.alt, b.alt);
      if (m.some(n => nomLu(n) == 'do♯')) assert.ok(!m.some(n => nomLu(n) == 'fa'));
    }
    assert.equal(vues.size, 4);
  }
});

test('un bécarre lève le doute après une altération récente', () => {
  const t = tirage('sol', 7);
  t.prevues = ['F#4', 'A5', 'F4', 'B4'].map(n => lisNote('sol', n));
  assert.deepEqual(
    [1, 2, 3, 4].map(() => t.suivante().becarre),
    [false, false, true, false],
  );
});

test('allure : attend, défile lentement, monte par paliers, redescend, attend de nouveau', () => {
  const a = new Allure(30);
  for (let i = 0; i < 7; i++) assert.equal(a.repond(true, 2400), '');
  assert.equal(a.v, 0);
  assert.equal(a.repond(true, 2400), 'defile');
  assert.equal(a.v, 15, '60 % de 25 notes par minute');
  for (let i = 0; i < 11; i++) a.repond(true, 100);
  assert.equal(a.v, 15, 'répondre vite ne presse pas le défilement');
  a.repond(true);
  assert.equal(a.v, 16);
  // une erreur isolée ne ralentit pas ; deux rapprochées, un peu ; trois, la note attend
  a.repond(false);
  for (let i = 0; i < 5; i++) a.repond(true);
  assert.equal(a.v, 16);
  a.repond(false);
  a.repond(true);
  assert.equal(a.repond(false), '');
  assert.equal(a.v, 14);
  a.passe(5);
  assert.equal(a.tenue, 5);
  assert.equal(a.repond(false), 'attend');
  assert.equal(a.v, 0);
  a.passe(5);
  assert.equal(a.tenue, 5, 'l’endurance s’arrête avec le défilement');
  const lent = new Allure(30);
  for (let i = 0; i < 40; i++) lent.repond(true, 8000);
  assert.equal(lent.v, 0, 'des réponses lentes gardent l’attente');
});

test('allure : départ à 60 % du rythme au plus, plafond jamais dépassé, sans défilement', () => {
  for (const max of VITESSES)
    for (const ms of [200, 700, 1500, 3000, 4900]) {
      const a = new Allure(max);
      let haut = 0;
      for (let i = 0; i < 1000; i++) {
        if (a.repond(true, ms) == 'defile') assert.ok(a.v <= (0.6 * 60000) / ms && a.v > 0);
        haut = Math.max(haut, a.v);
      }
      assert.ok(haut <= max, `${haut} ${max}`);
      if (ms <= 1500) assert.equal(a.v, max, 'reste au max');
    }
  const a = new Allure(0);
  for (let i = 0; i < 1000; i++) assert.equal(a.repond(true, 500), '');
  assert.equal(a.v, 0);
  // réglage changé en cours de partie
  a.regle(60);
  a.repond(true, 500);
  assert.equal(a.v, 60);
  a.regle(20);
  assert.equal(a.v, 20);
  a.regle(0);
  assert.equal(a.v, 0);
});

/** Un élève répond à chaque note au bout de `ms(v)` ; rend [secondes pour aller à 30, secondes pour réussir]. */
function simule(ms, justesse, de = 15) {
  const a = new Allure(30);
  let t = 0,
    depart = 0,
    trente = 0;
  for (let i = 0; i < 20000; i++) {
    const d = ms(a.v);
    t += d / 1000;
    const p = a.repond(alea() < justesse, d);
    if (a.v == de && !depart) depart = t;
    if (a.v == 30 && !trente) trente = t;
    if (p == 'reussi') return [trente - depart, t];
  }
  return [Infinity, Infinity];
}
test('allure simulée : de 15 à 30 en minutes, jamais en secondes', t => {
  const medianes = f => {
    const L = Array.from({ length: 201 }, f);
    return [0, 1].map(i => +(mediane(L.map(x => x[i])) / 60).toFixed(1));
  };
  // en attente : 25 notes par minute ; ensuite au rythme du défilement, ou à son propre rythme
  const suit = v => (v ? 60000 / v : 2400),
    devance = v => 60000 / (v ? Math.max(v, 30) : 25);
  for (const [nom, ms, justesse, min, max] of [
    ['suit le défilement, sans faute', suit, 1, 8, 9],
    ['suit le défilement, 95 % juste', suit, 0.95, 9, 14],
    ['suit le défilement, 90 % juste', suit, 0.9, 12, 60],
    ['devance le défilement, sans faute', devance, 1, 5.5, 6.5],
  ]) {
    const [montee, reussite] = medianes(() => simule(ms, justesse));
    t.diagnostic(`${nom} : 15 à 30 en ${montee} min, niveau réussi à ${reussite} min`);
    assert.ok(montee >= min && montee <= max, `${nom} ${montee}`);
  }
});

test('niveau réussi : 38 justes sur 40 de suite, à 30 par minute ou plus', () => {
  const pret = max => {
    const a = new Allure(max);
    for (let i = 0; i < 8; i++) a.repond(true, 500);
    return a;
  };
  let a = pret(30);
  assert.equal(a.v, 30);
  for (let i = 1; i < 40; i++) assert.equal(a.repond(i != 10 && i != 25), '');
  assert.equal(a.repond(true), 'reussi');
  a = pret(30);
  for (let i = 1; i <= 40; i++) assert.equal(a.repond(![2, 15, 28].includes(i)), '');
  assert.equal(a.repond(true), '');
  assert.equal(a.repond(true), 'reussi', 'la première erreur est sortie des 40');
  a = pret(20);
  for (let i = 0; i < 300; i++) assert.equal(a.repond(true), '', 'pas à 20 par minute');
  assert.ok(REUSSITE.justes / REUSSITE.notes >= 0.95);
});

test('clavier : toutes les notes du niveau, aucune touche perdue, bords blancs, touches assez larges', () => {
  for (const largeur of [375, 390, 820, 844, 1032, 1376])
    for (const cle of CLES)
      for (let niveau = 1; niveau <= 10; niveau++) {
        const { ordre } = programme(cle, niveau),
          L = claviers(ordre, largeur),
          ou = `${largeur} ${cle} ${niveau}`;
        assert.ok(L.length <= (largeur < 600 ? 3 : largeur < 1000 ? 2 : 1), `${ou} : ${L.length} rangées`);
        for (const [bas, haut] of L) {
          assert.ok(largeur / blanches(bas, haut) >= TOUCHE, ou);
          assert.equal(blanches(bas, haut), blanches(...L[0]), ou);
          assert.ok(![bas, haut].some(k => [1, 3, 6, 8, 10].includes(k % 12)), ou);
        }
        for (const n of ordre)
          assert.ok(
            L.some(([bas, haut]) => n.k >= bas && n.k <= haut),
            `${ou} ${n.id}`,
          );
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
const records = a =>
  a.evalue(() =>
    [...document.querySelectorAll('.chiffres small span:last-child')].slice(1).map(e => e.textContent),
  );
const lecture = a => a.evalue(() => JSON.parse(localStorage.getItem('pupitre2learn.lecture')) ?? {});
const suivi = async a => (await lecture(a)).questions ?? {};
const total = async a => Object.values(await suivi(a)).reduce((s, x) => s + x.total, 0);
const defilement = a =>
  a.evalue(() => new window.DOMMatrix(document.querySelector('.visee').style.transform).m41);
/** Joue `n` notes justes. */
async function joueJuste(a, n, pause = 60) {
  for (let i = 0; i < n; i++) {
    await appuie(a, await lis(a));
    await a.attend(pause);
  }
}
/** `connues` : l'élève a déjà lu juste toutes les notes. */
const essai = (nom, reglage, f, { connues = true, facon = 'ecran', avant = () => {}, ...options } = {}) =>
  test(nom, { timeout: 120000 }, async () => {
    const a = await ouvreAppli(navigateur, serveur.adresse, { Lune: LUNE }, options);
    try {
      await a.evalue(
        ([r, questions, facon]) => {
          localStorage.setItem('pupitre2learn.notes', JSON.stringify(r));
          localStorage.setItem('pupitre2learn.facon', JSON.stringify(facon));
          localStorage.setItem('pupitre2learn.lecture', JSON.stringify({ questions }));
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
      const q = await suivi(a);
      assert.ok(Object.values(q).every(x => x.suite.every(Boolean)));
      assert.equal((await chiffres(a))[1], '25');
      assert.equal((await records(a))[0], 'record 25');
      assert.ok(Object.values(q).some(x => x.ms > 0 && x.ms != 1000));
    },
    { w, h },
  );

essai(
  'découverte : note neuve en bleu, pas comptée ; aucun défilement ni chrono tant qu’une note manque',
  { cle: 'sol', niveau: 3 },
  async a => {
    assert.match(await consigne(a), /^Nouvelle note\u00a0: (do|ré|mi|fa|sol|la|si)\. Joue la touche bleue/);
    assert.equal((await chiffres(a))[0], '5 sur 11');
    await espacees(a, 'découverte');
    const k = await lis(a);
    assert.ok(await a.evalue(k => document.querySelector(`.touches [data-k="${k}"].r`), k));
    assert.equal(await a.page.locator('.couloir .visee.neuve').count(), 1);
    await appuie(a, 60);
    await appuie(a, k);
    assert.equal(await total(a), 0);
    for (let i = 0; i < 100; i++) {
      const [n] = await chiffres(a);
      if (!/sur/.test(n)) break;
      assert.equal(await a.evalue(() => document.querySelector('.toutes').offsetWidth > 0), true);
      const x = await defilement(a);
      await a.attend(20);
      if (i > 12 && i % 5 == 0) {
        await a.attend(700);
        const y = await defilement(a);
        await a.attend(200);
        assert.equal(await defilement(a), y, `la note attend ${x}`);
        await espacees(a, 'découverte ' + n);
      }
      await joueJuste(a, 1);
    }
    assert.match(await consigne(a), /^Tu as découvert toutes les notes\. .*défileront doucement/);
    const q = Object.values(await suivi(a));
    assert.equal(q.length, 11);
    assert.ok(q.every(x => x.total && !x.ms));
    assert.equal(await a.page.locator('.toutes').isVisible(), false);
    // ensuite seulement, l'allure compte ses huit premières réponses
    await joueJuste(a, 7, 150);
    const x = await defilement(a);
    await a.attend(700);
    const y = await defilement(a);
    await a.attend(200);
    assert.equal(await defilement(a), y, String(x));
    await joueJuste(a, 1);
    assert.match(await consigne(a), /défilent/);
    // mémorisée
    await a.page.click('[aria-label="Retour aux exercices"]');
    await a.page.click('.exercice >> nth=0');
    assert.match(await consigne(a), /^Trouve/);
    assert.equal(await a.page.locator('.toutes').isVisible(), false);
  },
  { connues: false },
);

essai(
  '« Toutes les notes » passe la découverte, pour ce niveau et pour de bon',
  { cle: 'fa', niveau: 5 },
  async a => {
    assert.equal((await chiffres(a))[0], '5 sur 17');
    await a.page.click('.toutes');
    assert.match(await consigne(a), /^Trouve/);
    await espacees(a, 'toutes');
    assert.equal(await a.page.locator('.couloir .neuve').count(), 0);
    await joueJuste(a, 8, 150);
    assert.match(await consigne(a), /défilent/);
    await a.page.click('.niveau');
    await a.page.click('.choix-niveau >> nth=8');
    assert.match((await chiffres(a))[0], / sur 21$/);
    await a.page.click('.niveau');
    await a.page.click('.choix-niveau >> nth=4');
    assert.equal(await a.page.locator('.toutes').isVisible(), false);
  },
  { connues: false },
);

essai(
  'erreur : rouge, vert et nom ; comptée une fois ; la file continue',
  { cle: 'sol', niveau: 1 },
  async a => {
    const k = await lis(a),
      fausse = k == 65 ? 67 : 65,
      avant = await total(a);
    await appuie(a, fausse);
    await appuie(a, 69);
    const vu = await a.evalue(
      ([k, f]) =>
        [k, f].map(x => {
          const e = document.querySelector(`.touches [data-k="${x}"]`);
          return [e.className, e.dataset.nom];
        }),
      [k, fausse],
    );
    assert.deepEqual(vu, [
      ['ok', { 60: 'do', 62: 'ré', 64: 'mi', 65: 'fa', 67: 'sol' }[k]],
      ['ko', { 65: 'fa', 67: 'sol' }[fausse]],
    ]);
    assert.equal(await a.page.locator('.couloir .visee.faux').count(), 1);
    await appuie(a, k);
    assert.equal(await total(a), avant + 1);
    const questions = await suivi(a);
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

essai('défilement : démarre, reste au max, ralentit, note manquée', { cle: 'sol', niveau: 3 }, async a => {
  const v = async () => +(await chiffres(a))[0];
  const x0 = await defilement(a);
  await a.attend(400);
  assert.equal(await defilement(a), x0, 'au début la note attend');
  await joueJuste(a, 8, 250);
  assert.match(await consigne(a), /défilent/);
  const depart = await v();
  assert.equal(depart, 30);
  await joueJuste(a, 14, 100);
  const vite = await v();
  assert.equal(vite, 30, 'jamais plus que le max');
  const x = await defilement(a);
  await a.attend(300);
  assert.ok((await defilement(a)) < x);
  const avant = await total(a);
  // sans réponse, la note arrive à la clé
  await a.jusqua(() => document.querySelector('.couloir .manquee'));
  assert.match(await consigne(a), /^C’était /);
  assert.ok(await a.evalue(() => document.querySelector('.touches .ok')));
  assert.equal(await total(a), avant + 1);
  assert.equal((await chiffres(a))[1], '0');
  await a.jusqua(() => +document.querySelector('.chiffres b').textContent < 30);
  // sans aucune réponse, la note finit par attendre
  await a.jusqua(() => /t’attend/.test(document.querySelector('.consigne').textContent));
  await a.attend(600);
  const y = await defilement(a);
  await a.attend(300);
  assert.equal(await defilement(a), y);
  assert.match((await records(a))[1], /^record 0:[0-5]\d$/);
  assert.notEqual((await records(a))[1], 'record 0:00');
});

/** Toutes les notes à l'écran sont espacées de 5 interlignes, ou de 7 entre deux motifs. */
const espacees = async (a, ou) => {
  const { x, u, visee, w } = await a.evalue(() => ({
    x: [...document.querySelectorAll('.couloir > div')]
      .map(e => new window.DOMMatrix(e.style.transform).m41)
      .sort((a, b) => a - b),
    u: parseFloat(document.querySelector('.zone-portee').style.getPropertyValue('--u')),
    visee: document.querySelector('.visee .fond').getBoundingClientRect().left,
    w: innerWidth,
  }));
  assert.ok(x.length >= 4, ou);
  for (let i = 1; i < x.length; i++) {
    const pas = (x[i] - x[i - 1]) / u;
    assert.ok(Math.abs(pas - 5) < 0.02 || Math.abs(pas - 7) < 0.02, `${ou} : ${pas}`);
  }
  assert.ok(x.at(-1) + 7.4 * u >= w, `${ou} : la file remplit l'écran`);
  assert.ok(visee > 0 && visee < w * 0.8, `${ou} : note à trouver visible`);
};
essai(
  'notes bien espacées après chaque changement de clé, niveau, vitesse, et rotation',
  { cle: 'sol', niveau: 1 },
  async a => {
    await espacees(a, 'début');
    const change = {
      cle: async () => {
        for (const c of ['Les deux', 'Fa', 'Sol']) {
          await a.page.click(`.reglettes button:text-is("${c}")`);
          await espacees(a, c);
        }
      },
      niveau: async () => {
        for (let n = 9; n >= 0; n--) {
          await a.page.click('.niveau');
          await a.page.click(`.choix-niveau >> nth=${n}`);
          await espacees(a, `niveau ${n + 1}`);
        }
      },
      vitesse: async () => {
        for (const v of ['Sans défilement', ...VITESSES.map(String)]) {
          await a.page.click('.vitesse');
          await a.page.click(`#dlg .seg button:text-is("${v}")`);
          await espacees(a, 'vitesse ' + v);
        }
      },
      rotation: async () => {
        for (const [width, height] of [
          [1376, 1032],
          [390, 844],
          [844, 390],
          [1032, 1376],
        ]) {
          await a.page.setViewportSize({ width, height });
          await a.attend(400);
          await espacees(a, `${width} x ${height}`);
        }
      },
    };
    for (const f of Object.values(change)) await f();
    // de même quand les notes défilent
    await joueJuste(a, 12);
    assert.ok(+(await chiffres(a))[0] > 0);
    for (const f of [change.rotation, change.vitesse, change.cle, change.niveau]) {
      await joueJuste(a, 9);
      await f();
    }
  },
  { w: 1032, h: 1376 },
);

essai('notes extrêmes entières à l’écran, clavier compris', { cle: 'sol', niveau: 1 }, async a => {
  for (const [w, h] of [
    [1032, 1376],
    [1376, 1032],
    [390, 844],
    [844, 390],
  ]) {
    await a.page.setViewportSize({ width: w, height: h });
    for (const cle of CLES)
      for (const niveau of [1, 5, 7, 9, 10]) {
        await a.page.click(`.reglettes button:text-is("${{ sol: 'Sol', fa: 'Fa', deux: 'Les deux' }[cle]}")`);
        await a.page.click('.niveau');
        await a.page.click(`.choix-niveau >> nth=${niveau - 1}`);
        await a.attend(60);
        const hors = await a.evalue(
          async ([cle, niveau]) => {
            const { programme, nomLu } = await import('/js/learn/notes-logique.js'),
              { dessineNote } = await import('/js/learn/portee.js'),
              { top, bottom } = document.querySelector('.zone-portee').getBoundingClientRect(),
              visee = document.querySelector('.visee'),
              hors = [];
            visee.classList.add('neuve'); // les noms se voient
            for (const n of programme(cle, niveau).ordre) {
              const g = dessineNote(n, nomLu(n), 0, cle == 'deux');
              visee.querySelector('svg').append(g);
              const b = g.getBoundingClientRect(),
                t = document.querySelector(`.touches [data-k="${n.k}"]`)?.getBoundingClientRect();
              if (b.top < top - 1 || b.bottom > bottom + 1) hors.push(n.id);
              if (
                !t ||
                t.left < -1 ||
                t.right > innerWidth + 1 ||
                t.bottom > innerHeight + 1 ||
                t.height < 30
              )
                hors.push('touche ' + n.id);
              g.remove();
            }
            return hors;
          },
          [cle, niveau],
        );
        assert.deepEqual(hors, [], `${w} x ${h} ${cle} ${niveau}`);
      }
  }
});

essai('niveau réussi : une phrase, une coche, la partie continue', { cle: 'sol', niveau: 1 }, async a => {
  await joueJuste(a, 47, 20);
  assert.doesNotMatch(await consigne(a), /réussi/);
  await joueJuste(a, 1);
  assert.match(await consigne(a), /^Niveau 1 réussi\. Le suivant, quand tu veux\u00a0: Une octave\.$/);
  await joueJuste(a, 1);
  assert.match(await consigne(a), /réussi/, 'le temps de la lire');
  assert.equal((await chiffres(a))[1], '49');
  assert.equal(await a.page.locator('.reprise').isVisible(), false);
  await a.page.click('.niveau');
  assert.equal(await a.page.locator('.choix-niveau.acquis').count(), 1);
  assert.match(await a.page.locator('.choix-niveau.acquis').textContent(), /^1\. Cinq notes/);
});

essai(
  'anciennes données ignorées ; une note est suivie d’un niveau à l’autre, les records non',
  { cle: 'sol', niveau: 1 },
  async a => {
    assert.deepEqual(await records(a), ['record 0', 'record 0:00']);
    await joueJuste(a, 10);
    assert.equal((await records(a))[0], 'record 5');
    const avant = await suivi(a);
    await a.page.click('.niveau');
    await a.page.click('.choix-niveau >> nth=1');
    assert.equal((await records(a))[0], 'record 0');
    await joueJuste(a, 20);
    const apres = await suivi(a);
    assert.ok(Object.keys(avant).some(id => apres[id].total > avant[id].total));
  },
  {
    connues: false,
    avant: a =>
      a.evalue(() => {
        const vieux = {
          questions: { 'sol.C4': { suite: [0], total: 9 } },
          records: { serie: 99 },
          ouvertes: 4,
        };
        localStorage.setItem('pupitre2learn.notes.sol.1', JSON.stringify(vieux));
        localStorage.setItem('pupitre2learn.notes.sol.2', '"n’importe quoi"');
      }),
  },
);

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
      avant = await total(a);
    await appuie(a, await lis(a));
    await cache(a, false);
    await a.attend(500);
    assert.equal(await defilement(a), x);
    assert.equal(await total(a), avant);
    await a.page.click('.reprise');
    await a.attend(300);
    assert.ok((await defilement(a)) < x);
  }
});

essai('réglages mémorisés, bilan, carte', { cle: 'sol', niveau: 3 }, async a => {
  await joueJuste(a, 4);
  await a.page.click('.outils [aria-label=Bilan]');
  assert.match(
    await a.texte('dlg'),
    /Clé de sol, niveau 3\. 100 % de notes justes\. Records\u00a0: 4 à la suite/,
  );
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
    const debut = await total(a);
    await sonne(a, await lis(a));
    assert.equal(await total(a), debut + 1);
    // mal entendue une fois : rien n'est compté, la bonne note suffit
    await sonne(a, 81);
    assert.match(await consigne(a), /^J’ai entendu la\. Rejoue/);
    assert.equal(await a.page.locator('.couloir .faux').count(), 0);
    await sonne(a, await lis(a));
    assert.equal((await chiffres(a))[1], '2');
    // deux fois : c'est une erreur, et une seule
    const k = await lis(a);
    for (let i = 0; i < 4; i++) await sonne(a, 81);
    assert.equal(await total(a), debut + 3);
    assert.equal(await a.page.locator('.couloir .visee.faux').count(), 1);
    await sonne(a, k);
    assert.equal(await a.page.locator('.couloir .visee.faux').count(), 0);
    // une touche de l'écran est certaine
    await appuie(a, (await lis(a)) == 67 ? 65 : 67);
    assert.equal(await total(a), debut + 4);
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
    const avant = await total(a);
    await sonne(a, await lis(a));
    assert.equal(await total(a), avant + 1);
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
          'pupitre2learn.lecture',
          JSON.stringify({
            questions: { 'sol.C4': vue, 'sol.D4': vue, 'sol.E4': vue, 'sol.F4': vue, 'sol.G4': vue },
          }),
        );
        Math.random = () => 0; // tire do, ré, do, ré…
      });
      await a.page.click('#versLearn');
      await a.page.click('.exercice >> nth=0');
      await a.jusqua(() => +document.querySelectorAll('.chiffres b')[1].textContent >= 10);
      const q = await suivi(a);
      assert.ok(Object.values(q).every(x => x.suite.every(Boolean)));
      assert.deepEqual(a.erreurs, []);
    } finally {
      await n.close();
      rmSync(dossier, { recursive: true });
    }
  },
);
