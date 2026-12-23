/* global window, document, innerWidth, innerHeight, getComputedStyle */
// Le lecteur dans un vrai navigateur : node --test tests/moteur.test.js
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  demarreServeur,
  HYMNE,
  lanceNavigateur,
  LUNE,
  ouvreAppli,
  partition,
  REPETEES,
  REPRISE,
} from './moteur.outils.js';

let serveur, navigateur;
before(async () => {
  serveur = await demarreServeur();
  navigateur = await lanceNavigateur();
});
after(async () => {
  await navigateur?.close();
  serveur?.ferme();
});

/** Un essai avec sa propre appli, qui échoue aussi si la page a levé une erreur. */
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
const resultats = a =>
  a.evalue(() => Object.fromEntries(Object.entries(window.etat.resultats).map(([i, r]) => [i, r.ok])));
const ordre = a => a.evalue(() => window.etat.etapes.filter(s => s.debutMesure).map(s => s.mi));

// ---------- Parcours de base ----------
essai('la pause arrête tout, même après des appuis rapprochés', { Hymne: HYMNE }, async a => {
  await a.ouvre('Hymne');
  await a.mode('ecoute');
  await a.evalue(() => {
    for (let i = 0; i < 3; i++) document.getElementById('go').click();
  });
  await a.jusqua(() => window.etat.position >= 2);
  await a.page.click('#go');
  const lit = () => a.evalue(() => [document.getElementById('cur').style.left, window.etat.position]);
  const avant = await lit();
  await a.attend(1500);
  assert.deepEqual(await lit(), avant);
});

essai('attente : pause, changement de main, bilan, mesure à travailler', { Hymne: HYMNE }, async a => {
  await a.ouvre('Hymne');
  await a.mode('attente');
  await a.demarre();
  await a.joue(66, 48, 64, 64, 55, 65, 67, 43, 67, 65, 55, 64, 62);
  await a.page.click('#go');
  await a.demarre();
  await a.joue(48);
  await a.page.click('#hl');
  await a.page.click('#hl');
  await a.joue(60);
  assert.match(await a.texte('info'), /^À toi : do$/, 'la basse déjà jouée est gardée');
  await a.joue(60, 55, 62, 64, 43, 64, 62, 55, 62, 48, 64, 64, 55, 65, 67, 43, 67, 65, 55, 64, 62);
  await a.joue(48, 60, 60, 55, 62, 64, 43, 62, 60, 48, 60);
  await a.attend(300);
  const bilan = await a.texte('dlg');
  assert.match(bilan, /✕\s1✓\s2.*✓\s8/);
  assert.match(bilan, /97 %/);
  await a.page.click('#dlg .b.p');
  await a.jusqua(() => window.etat.ecoutes.length);
  assert.match(await a.texte('bouclenom'), /Mesure 1/);
  await a.joue(48, 64, 64, 55, 65, 67);
  await a.attend(200);
  await a.retour();
  assert.match(await a.texte('rows'), /100 % acquis/);
});

essai('un accord incomplet attend, une mesure entamée n’est pas acquise', { Lune: LUNE }, async a => {
  await a.ouvre('Lune');
  await a.mode('attente');
  await a.demarre();
  await a.joue(48, 52);
  await a.attend(600);
  assert.match(await a.texte('info'), /do \+ mi \+ do/);
  await a.joue(60);
  await a.retour();
  const lignes = await a.texte('rows');
  assert.match(lignes, /Commencé/);
  assert.doesNotMatch(lignes, /%/);
});

essai('recherche sans accents', { 'Prélude en do': LUNE, Hymne: HYMNE }, async a => {
  await a.page.fill('#q', 'prelude');
  assert.match(await a.texte('rows'), /Prélude/);
  assert.doesNotMatch(await a.texte('rows'), /Hymne/);
});

const boucleDe = a => a.evalue(() => window.etat.boucle);
/** Milieu d'une mesure à l'écran, dans la partie visible. */
const milieu = (a, mi) =>
  a.evalue(m => {
    const o = document.getElementById('over').getBoundingClientRect(),
      r = window.etat.cadres[m];
    return [o.left + r.x + r.w / 2, o.top + r.y + r.h / 2];
  }, mi);

essai('boucle : bouton, poignées, longueurs, retrait', { Hymne: HYMNE }, async a => {
  await a.ouvre('Hymne');
  await a.page.click('#loop');
  assert.deepEqual(await boucleDe(a), [0, 0]);
  const p = await a.page.locator('.poignee.fin').boundingBox(),
    [x, y] = await milieu(a, 2);
  await a.page.mouse.move(p.x + p.width / 2, p.y + p.height / 2);
  await a.page.mouse.down();
  await a.page.mouse.move(x, y, { steps: 6 });
  await a.attend(100);
  await a.page.mouse.up();
  assert.deepEqual(await boucleDe(a), [0, 2]);
  assert.equal(await a.texte('bouclenom'), 'Mesures 1 à 3');
  assert.equal(await a.evalue(() => window.etat.position), 0, 'la position ne bouge pas');
  await a.page.click('#longueurs button:nth-child(3)');
  assert.deepEqual(await boucleDe(a), [0, 3]);
  await a.page.locator('.poignee.debut').focus();
  await a.page.keyboard.press('ArrowRight');
  assert.deepEqual(await boucleDe(a), [1, 3]);
  await a.page.click('#sansboucle');
  assert.equal(await boucleDe(a), null);
  assert.equal(await a.page.locator('.poignee:visible').count(), 0);
});

essai('boucle : tirer au bord fait défiler', { Hymne: HYMNE }, async a => {
  await a.ouvre('Hymne');
  await a.page.click('#loop');
  const p = await a.page.locator('.poignee.fin').boundingBox();
  await a.page.mouse.move(p.x + p.width / 2, p.y + p.height / 2);
  await a.page.mouse.down();
  await a.page.mouse.move(1170, p.y + 20, { steps: 5 });
  await a.jusqua(() => document.getElementById('bouclenom').textContent == 'Mesures 1 à 8');
  await a.page.mouse.up();
  assert.deepEqual(await boucleDe(a), [0, 7]);
});

essai('appui long : boucle ; appui bref : on y va', { Hymne: HYMNE }, async a => {
  await a.ouvre('Hymne');
  const [x, y] = await milieu(a, 1);
  await a.page.mouse.move(x, y);
  await a.page.mouse.down();
  await a.attend(600);
  await a.page.mouse.up();
  assert.deepEqual(await boucleDe(a), [1, 1]);
  await a.page.click('#sansboucle');
  const [u, v] = await milieu(a, 2);
  await a.page.mouse.click(u, v);
  assert.equal(await a.evalue(() => window.etat.etapes[window.etat.position].mi), 2);
  assert.equal(await boucleDe(a), null);
});

essai('faire défiler la partition ou toucher la barre déplace la lecture', { Hymne: HYMNE }, async a => {
  await a.ouvre('Hymne');
  const [x, y] = await milieu(a, 0);
  await a.page.mouse.move(x, y);
  await a.page.mouse.wheel(900, 0);
  await a.attend(300);
  const mesure = () => a.evalue(() => window.etat.etapes[window.etat.position].mi);
  assert.ok((await mesure()) >= 2);
  const b = await a.page.locator('#prog').boundingBox();
  await a.page.mouse.click(b.x + b.width * 0.8, b.y + b.height / 2);
  assert.equal(await mesure(), 6);
});

essai('les mains décident du mode', { Hymne: HYMNE }, async a => {
  await a.ouvre('Hymne');
  const mode = () => a.evalue(() => window.etat.mode);
  assert.equal(await mode(), 'attente', 'les deux mains sont allumées au départ');
  if (await a.page.locator('#hl').isEnabled()) await a.page.click('#hl');
  await a.page.click('#hr');
  assert.equal(await mode(), 'ecoute');
  await a.page.click('#attend');
  assert.equal(await mode(), 'attente', '« M’attendre » rallume les mains');
  if (await a.page.locator('#hl').isEnabled()) await a.page.click('#hl');
  assert.equal(await mode(), 'attente');
  await a.demarre();
  assert.equal(await a.texte('info'), 'À toi : mi', 'seule la main droite est attendue');
  await a.page.click('#attend');
  assert.equal(await mode(), 'tempo');
  assert.equal(await a.evalue(() => window.etat.marche), null);
  await a.page.click('#hr');
  assert.equal(await mode(), 'ecoute');
});

essai('on choisit ce que l’on voit', { Hymne: HYMNE }, async a => {
  await a.ouvre('Hymne');
  const vu = async () => [await a.page.isVisible('#view'), await a.page.isVisible('#keys')];
  assert.deepEqual(await vu(), [true, true]);
  await a.page.click('#pg');
  assert.deepEqual(await vu(), [true, false]);
  await a.page.click('#pg');
  assert.deepEqual(await vu(), [false, true]);
  await a.page.click('#pg');
  assert.deepEqual(await vu(), [true, true]);
});

essai('« Écouter » joue le morceau puis rend les mains', { Hymne: HYMNE }, async a => {
  await a.ouvre('Hymne');
  const mode = () => a.evalue(() => window.etat.mode);
  await a.page.click('#ecouter');
  assert.equal(await mode(), 'ecoute');
  await a.page.click('#ecouter');
  assert.equal(await mode(), 'attente');
});

essai('changer d’affichage garde la note touchée', { Hymne: HYMNE }, async a => {
  await a.ouvre('Hymne');
  await a.page.click('#pg');
  await a.attend(300);
  const { x, y } = await a.evalue(() => {
    const r = document.getElementById('over').getBoundingClientRect(),
      e = window.etat.etapes[5],
      q = window.etat.cadres[e.mi];
    return { x: r.left + e.x, y: r.top + q.y + q.h / 2 };
  });
  await a.page.dispatchEvent('#view', 'pointerdown');
  await a.page.mouse.click(x, y);
  assert.equal(await a.evalue(() => window.etat.position), 5);
  for (let i = 0; i < 3; i++) {
    await a.page.click('#pg');
    await a.attend(500);
    assert.equal(await a.evalue(() => window.etat.position), 5);
  }
});

essai('changer de vitesse ne fait pas sauter la partition', { Hymne: HYMNE }, async a => {
  await a.ouvre('Hymne');
  await a.mode('ecoute');
  await a.demarre();
  await a.jusqua(() => window.etat.position >= 3);
  const x = () => a.evalue(() => document.getElementById('view').scrollLeft);
  const avant = await x();
  await a.page.click('#vit');
  await a.attend(60);
  assert.ok((await x()) >= avant - 2);
});

essai('au tempo : les notes manquées sont marquées', { Hymne: HYMNE }, async a => {
  await a.ouvre('Hymne');
  await a.mode('tempo');
  await a.demarre();
  await a.jusqua(() => document.querySelectorAll('#pts i').length > 2);
  assert.ok(Object.values(await resultats(a)).every(ok => !ok));
});

for (const [nom, w, h] of [
  ['téléphone couché', 780, 390],
  ['téléphone debout', 390, 780],
])
  essai(
    `les commandes tiennent à l'écran : ${nom}`,
    { Hymne: HYMNE },
    async a => {
      await a.ouvre('Hymne');
      const debords = await a.evalue(() =>
        ['go', 'keys', 'view', 'ret'].filter(id => {
          const r = document.getElementById(id).getBoundingClientRect();
          return (
            !r.width ||
            !r.height ||
            r.left < -1 ||
            r.right > innerWidth + 1 ||
            r.top < 0 ||
            r.top > innerHeight
          );
        }),
      );
      assert.deepEqual(debords, []);
    },
    { w, h },
  );

// ---------- Défauts corrigés ----------
const LONGUE = partition([{ droite: Array.from({ length: 300 }, () => 'C4e D4e E4e F4e G4e F4e E4e D4e') }]);
essai('300 mesures restent sur une seule ligne', { Longue: LONGUE }, async a => {
  await a.ouvre('Longue');
  const r = await a.evalue(() => {
    const { etapes, cadres } = window.etat;
    return {
      lignes: new Set(cadres.map(c => Math.round(c.y))).size,
      retours: etapes.filter((s, i) => i && s.x < etapes[i - 1].x).length,
      largeur: cadres.at(-1).x,
    };
  });
  assert.equal(r.lignes, 1);
  assert.equal(r.retours, 0);
  assert.ok(r.largeur > 32767);
});

const CHANT = partition([{ droite: ['G5q G5q G5q G5q'] }, { droite: ['C4q D4q E4q F4q'], gauche: ['C3w'] }]);
essai('la voix d’un chant n’est pas demandée au pianiste', { Chant: CHANT }, async a => {
  await a.ouvre('Chant');
  await a.mode('attente');
  await a.demarre();
  assert.equal(await a.texte('info'), 'À toi : do + do');
  await a.joue(48, 60, 62);
  assert.equal(await a.evalue(() => window.etat.position), 2);
});

essai('son interrompu : le jeu s’arrête et le dit', { Hymne: HYMNE }, async a => {
  await a.ouvre('Hymne');
  await a.mode('ecoute');
  await a.demarre();
  await a.attend(500);
  await a.evalue(() => window.son.ac.suspend());
  await a.jusqua(() => !window.etat.marche);
  assert.match(await a.texte('toast'), /interrompu/);
  await a.evalue(() => (window.son.ac.resume = () => Promise.reject(Error('occupé'))));
  await a.page.click('#go');
  await a.jusqua(() => !window.etat.marche);
  assert.equal(await a.page.getAttribute('#go', 'aria-label'), 'Démarrer');
  await a.evalue(() => delete window.son.ac.resume);
  await a.demarre();
});

essai(
  'micro coupé : le jeu s’arrête et le dit',
  { Hymne: HYMNE },
  async a => {
    await a.ouvre('Hymne');
    await a.mode('attente');
    await a.demarre();
    await a.evalue(() => {
      const piste = window.flux.getTracks()[0];
      piste.stop();
      piste.dispatchEvent(new Event('ended'));
    });
    await a.jusqua(() => !window.etat.marche);
    assert.match(await a.texte('toast'), /micro/);
  },
  { micro: 'muet' },
);

essai('au tempo : une frappe ne compte que pour une note répétée', { Repetees: REPETEES }, async a => {
  await a.ouvre('Repetees');
  await a.mode('tempo');
  await a.demarre();
  await a.jusqua(() => window.etat.position >= 3);
  await a.joue(60);
  await a.jusqua(() => window.etat.position >= 9);
  assert.equal(Object.values(await resultats(a)).filter(Boolean).length, 1);
});

const VOLTAS = partition([{ droite: ['C4w', 'D4w', 'E4w', 'F4w', 'G4w', 'A4w'] }], {
  plus: {
    0: { avant: REPRISE.debut },
    2: { avant: REPRISE.volta(1), apres: REPRISE.finVolta(1) },
    3: { apres: REPRISE.voltaSansDebut(1) },
  },
});
essai('reprises : fin de volta orpheline et boucle qui les traverse', { Voltas: VOLTAS }, async a => {
  await a.ouvre('Voltas');
  assert.deepEqual(await ordre(a), [0, 1, 2, 0, 1, 3, 4, 5]);
  await a.boucle(1, 4);
  const mesures = await a.evalue(() => {
    const { plage, etapes } = window.etat;
    return etapes.slice(plage.s, plage.e).map(s => s.mi);
  });
  assert.deepEqual(mesures, [1, 3, 4]);
});

essai('boucle impossible : refusée sans erreur', { Hymne: HYMNE }, async a => {
  await a.ouvre('Hymne');
  await a.evalue(() => window.etat.etapes.forEach(s => s.mi == 2 && (s.mi = 1)));
  await a.boucle(2, 2);
  assert.equal(await a.evalue(() => window.etat.boucle), null);
  assert.match(await a.texte('toast'), /ne peut pas être répétée/);
});

const TEMPOS = partition([{ droite: ['C4w', 'D4w', 'E4w', 'F4w'] }], {
  tempo: 60,
  plus: { 0: { avant: REPRISE.debut }, 1: { avant: '<sound tempo="120"/>', apres: REPRISE.fin } },
});
essai('une reprise retrouve le tempo de sa mesure', { Tempos: TEMPOS }, async a => {
  await a.ouvre('Tempos');
  assert.deepEqual(await ordre(a), [0, 1, 0, 1, 2, 3]);
  assert.deepEqual(
    await a.evalue(() => window.etat.etapes.map(s => Math.round(s.sec * 100) / 100)),
    [0, 4, 6, 10, 12, 14],
  );
});

essai('les mesures acquises comptent main par main', { Lune: LUNE }, async a => {
  await a.ouvre('Lune');
  await a.mode('attente');
  await a.page.click('#hl');
  await a.demarre();
  await a.joue(60, 60, 60, 62, 64, 62);
  await a.attend(300);
  await a.evalue(() => document.getElementById('dlg').close());
  await a.page.click('#hl');
  await a.retour();
  assert.match(await a.texte('rows'), /50 % acquis/);
});

essai('page masquée : au tempo s’arrête, écouter continue', { Hymne: HYMNE }, async a => {
  const masque = () =>
    a.evalue(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
    });
  await a.ouvre('Hymne');
  await a.mode('tempo');
  await a.demarre();
  await masque();
  assert.equal(await a.evalue(() => window.etat.marche), null);
  await a.mode('ecoute');
  await a.demarre();
  await masque();
  assert.equal(await a.evalue(() => window.etat.marche), 'ecoute');
});

const RONDE = partition([{ droite: ['C4w'] }], { tempo: 120 });
essai('ralentir sur la dernière note n’allonge que ce qu’il en reste', { Ronde: RONDE }, async a => {
  await a.ouvre('Ronde');
  await a.mode('ecoute');
  await a.demarre();
  await a.jusqua(() => document.getElementById('info').textContent == '4');
  await a.jusqua(() => !document.getElementById('info').textContent); // fin du décompte
  await a.attend(1000);
  const debut = Date.now();
  await a.page.click('#vit');
  await a.jusqua(() => !window.etat.marche);
  assert.ok(Date.now() - debut < 2000, `${Date.now() - debut} ms`);
});

const DEUX = partition([{ droite: ['C4q D4q E4q F4q', 'G4w'] }], { tempo: 160 });
essai(
  'boucle au tempo : chaque passage repart de zéro, une touche ne reste pas verte',
  { Deux: DEUX },
  async a => {
    await a.ouvre('Deux');
    await a.mode('tempo');
    await a.boucle(0, 0);
    await a.demarre();
    await a.jusqua(() => window.etat.position == 1);
    await a.joue(60);
    await a.attend(500);
    assert.equal(await a.evalue(() => document.querySelectorAll('#keys .ok').length), 0);
    await a.jusqua(() => window.etat.position == 3);
    await a.jusqua(() => window.etat.position == 0);
    assert.deepEqual(await resultats(a), {});
    await a.jusqua(() => window.etat.position == 2);
    assert.equal((await a.evalue(() => window.etat.morceau.maitrise[0])).r, false);
  },
);

essai('la bibliothèque met les fiches à jour sans perdre le focus', { Hymne: HYMNE, Lune: LUNE }, async a => {
  const garde = await a.evalue(async () => {
    const fiche = document.querySelector('#rows .c'),
      bouton = fiche.querySelector('button');
    bouton.focus();
    await window.PUPITRE.maj();
    return document.activeElement === bouton && document.querySelector('#rows .c') === fiche;
  });
  assert.ok(garde);
  await a.page.click('#rows .c .etoile');
  await a.jusqua(() => document.querySelector('#rows .c .etoile').getAttribute('aria-pressed') == 'true');
  await a.page.click('#tabs button:text-is("Favoris")');
  assert.equal(await a.page.locator('#rows .c').count(), 1);
  assert.equal(await a.evalue(() => getComputedStyle(document.getElementById('hero')).display), 'none');
});

essai('ouvrir un autre morceau pendant un chargement', { Longue: LONGUE, Lune: LUNE }, async a => {
  await a.evalue(() => {
    const touche = nom =>
      [...document.querySelectorAll('#rows .c')]
        .find(c => c.querySelector('strong').textContent == nom)
        .querySelector('button')
        .click();
    touche('Longue');
    document.getElementById('ret').click();
    touche('Lune');
  });
  await a.jusqua(() => window.etat.pret);
  assert.equal(await a.texte('ttl'), 'Lune');
  assert.equal(await a.evalue(() => window.etat.cadres.length), 2);
});
