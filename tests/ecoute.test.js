/* global window, OfflineAudioContext */
// La reconnaissance au micro, sur les échantillons de piano du site : node --test tests/ecoute.test.js
// TABLEAU=1 affiche les taux mesurés, pour régler l'algorithme.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { Ecoute } from '../site/ecoute.js';
import { ecoute, enregistre, hasard, SR } from './ecoute.simulateur.js';
import { demarreServeur, lanceNavigateur } from './moteur.outils.js';

const N = 20; // essais par cas
let sons, alea;

/** Le navigateur décode les MP3 : on récupère les 4 premières secondes de chaque note. */
before(async () => {
  const serveur = await demarreServeur(),
    navigateur = await lanceNavigateur();
  try {
    const page = await navigateur.newPage();
    await page.goto(serveur.adresse + 'licences.html');
    const brut = await page.evaluate(async sr => {
      const ctx = new OfflineAudioContext(1, 1, sr),
        r = {};
      for (let k = 21; k <= 108; k += 3) {
        const son = await ctx.decodeAudioData(await (await fetch(`piano/${k}.mp3`)).arrayBuffer()),
          octets = new Uint8Array(son.getChannelData(0).slice(0, 4 * sr).buffer);
        let s = '';
        for (let i = 0; i < octets.length; i += 32768)
          s += String.fromCharCode(...octets.subarray(i, i + 32768));
        r[k] = window.btoa(s);
      }
      return r;
    }, SR);
    sons = {};
    for (const k in brut) {
      const b = Buffer.from(brut[k], 'base64');
      sons[k] = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
    }
  } finally {
    await navigateur.close();
    serveur.ferme();
  }
});
after(() => (sons = null));

const entre = (a, b) => a + Math.floor(alea() * (b - a + 1)),
  parmi = l => l[entre(0, l.length - 1)],
  force = () => 0.35 * (0.7 + alea() * 0.5);

/** `avant` joué à 0,3 s, `jeu` à 1 s ; on attend `attendu`. Rend {recu, faux}. */
function essai(avant, jeu, attendu, pedale) {
  const signal = enregistre(
    sons,
    [
      ...avant.map(k => [k, 0.3, pedale ? 3 : 0.65, force()]),
      ...jeu.map(k => [k, 1 + alea() * 0.02, 0.8, force()]),
    ],
    1.9,
    alea,
  );
  const e = new Ecoute(SR);
  let faux = false;
  e.attendre(attendu, 0.5);
  const recu = ecoute(signal, 0.5, 1.85, 0.03, (haut, bas, t, bref) => {
    e.trame(haut, bas, t, bref);
    if (e.faux) faux = true;
    return e.fini() || undefined;
  });
  return { recu: !!recu, faux };
}
/** Suite d'étapes à une note, une toutes les `ecart` secondes. Rend le nombre d'étapes reconnues. */
function sequence(notes, ecart, { pedale = false, etapes = notes } = {}) {
  const signal = enregistre(
    sons,
    notes.map((k, i) => [k, 0.6 + i * ecart, pedale ? 3 : ecart * 0.9, force()]),
    0.6 + notes.length * ecart + 1,
    alea,
  );
  let i = 0,
    e = new Ecoute(SR);
  e.attendre([etapes[0]], 0.25);
  ecoute(signal, 0.3, signal.length / SR, 1 / 60, (haut, bas, t, bref) => {
    e.trame(haut, bas, t, bref);
    if (!e.fini()) return;
    if (++i == etapes.length) return true;
    const precedentes = e.att;
    e = new Ecoute(SR);
    e.attendre([etapes[i]], t, precedentes);
  });
  return i;
}

/** Vérifie qu'un taux (0 à 1) mesuré sur `n` essais reste dans les bornes. */
function taux(nom, { min = 0, max = 1, n = N }, f) {
  test(nom, () => {
    alea = hasard(7);
    let total = 0;
    for (let i = 0; i < n; i++) total += Number(f());
    const t = total / n;
    if (process.env.TABLEAU) console.log(nom.padEnd(60), Math.round(t * 100) + ' %');
    assert.ok(
      t >= min && t <= max,
      `${nom} : ${Math.round(t * 100)} %, attendu ${min * 100} à ${max * 100} %`,
    );
  });
}
const REGISTRES = [
  ['grave', 36, 47],
  ['médium grave', 48, 59],
  ['médium', 60, 72],
  ['aigu', 73, 88],
];
for (const pedale of [false, true]) {
  const p = pedale ? ', pédale' : '';
  for (const [nom, a, b] of REGISTRES) {
    taux(`juste, ${nom}${p}`, { min: 0.9 }, () => {
      const k = entre(a, b);
      return essai([k + entre(1, 4) * parmi([-1, 1])], [k], [k], pedale).recu;
    });
    taux(`note répétée, ${nom}${p}`, { min: 0.75 }, () => {
      const k = entre(a, b);
      return essai([k], [k], [k], pedale).recu;
    });
    taux(`demi-ton à côté accepté, ${nom}${p}`, { max: 0.05 }, () => {
      const k = entre(a, b);
      return essai([k + 3], [k + parmi([-1, 1])], [k], pedale).recu;
    });
    taux(`ton ou tierce à côté accepté, ${nom}${p}`, { max: 0.05 }, () => {
      const k = entre(a, b);
      return essai([k + 5], [k + parmi([2, -2, 3, -3, 4, -4])], [k], pedale).recu;
    });
  }
  const accord = () => {
    const r = entre(48, 64);
    return [r, r + parmi([3, 4]), r + 7];
  };
  taux(`accord juste${p}`, { min: 0.8 }, () => {
    const c = accord();
    return essai(
      c.map(k => k + 2),
      c,
      c,
      pedale,
    ).recu;
  });
  taux(`deux mains${p}`, { min: 0.6 }, () => {
    const c = [entre(36, 48), entre(60, 66), entre(68, 76)];
    return essai([50, 64], c, c, pedale).recu;
  });
  taux(`accord avec un demi-ton à côté accepté${p}`, { max: 0.05 }, () => {
    const c = accord(),
      joue = [...c];
    joue[entre(0, 2)] += parmi([-1, 1]);
    return essai(
      c.map(k => k + 2),
      joue,
      c,
      pedale,
    ).recu;
  });
  taux(`accord sans sa tierce accepté${p}`, { max: 0.05 }, () => {
    const c = accord();
    return essai(
      c.map(k => k + 2),
      [c[0], c[2]],
      c,
      pedale,
    ).recu;
  });
  taux(`note tenue comptée deux fois${p}`, { max: 0.05 }, () => {
    const k = entre(38, 86);
    return sequence([k], pedale ? 1.2 : 0.4, { pedale, etapes: [k, k] }) > 1;
  });
  taux(`voisine jouée au lieu d'une répétition acceptée${p}`, { max: 0.05 }, () => {
    const k = entre(38, 86);
    return sequence([k, k + parmi([1, -1, 2, -2])], parmi([0.15, 0.25, 0.4]), { pedale, etapes: [k, k] }) > 1;
  });
}
taux('silence accepté', { max: 0.05 }, () => essai([60], [], [entre(48, 72)], false).recu);
taux('octave ou douzième grave acceptée', { max: 0.2 }, () => {
  const k = entre(62, 79);
  return essai([], [k - parmi([12, 19])], [k], false).recu;
});

const gamme = k => [0, 2, 4, 5, 7, 5, 4, 2].map(d => k + d);
for (const [nom, ecart, repetee] of [
  ['à 200 ms', 0.2, 0.65],
  ['à 150 ms', 0.15, 0.5],
]) {
  taux(`gamme ${nom}`, { min: 0.95, n: 6 }, () => sequence(gamme(entre(60, 72)), ecart) / 8);
  taux(`même note ${nom}`, { min: repetee, n: 6 }, () => sequence(Array(8).fill(entre(60, 79)), ecart) / 8);
}
