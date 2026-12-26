/* global window, document, innerWidth, innerHeight */
// La lecture en pleine page dans un vrai navigateur : node --test tests/lire.test.js
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { demarreServeur, HYMNE, lanceNavigateur, ouvreAppli, partition } from './moteur.outils.js';

const PORTRAIT = { w: 1032, h: 1376 },
  PAYSAGE = { w: 1376, h: 1032 },
  // un PDF venu d'un graveur, s'il est là : PDF_REEL=chemin node --test tests/lire.test.js
  REEL = process.env.PDF_REEL || '/tmp/mem/prelude.pdf';

/** PDF A4 : pour chaque page, ses rectangles noirs [x, y, l, h], en points depuis le bas à gauche. */
function pdf(pages) {
  const n = pages.length,
    contenus = pages.map(p => p.map(r => r.join(' ') + ' re f').join('\n'));
  const objets = [
    '<</Type/Catalog/Pages 2 0 R>>',
    `<</Type/Pages/Count ${n}/Kids[${pages.map((_, i) => `${i + 3} 0 R`).join(' ')}]>>`,
    ...pages.map((_, i) => `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents ${n + i + 3} 0 R>>`),
    ...contenus.map(c => `<</Length ${c.length}>>stream\n${c}\nendstream`),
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
  return Buffer.from(s + `trailer<</Size ${objets.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`);
}
// des portées jusqu'à 60 points des bords, et un numéro de page tout en bas
const PAGE = [...Array.from({ length: 10 }, (_, i) => [60, 100 + 70 * i, 475, 30]), [295, 40, 6, 8]],
  CINQ = pdf(Array(5).fill(PAGE));

let serveur, navigateur;
before(async () => {
  serveur = await demarreServeur();
  navigateur = await lanceNavigateur();
});
after(async () => {
  await navigateur?.close();
  serveur?.ferme();
});

/** `pdfs` : {nom: octets}, ajoutés comme par l'élève. Leur conversion échoue : elle n'est pas le sujet. */
const essai = (nom, { pdfs = {}, partitions = { Hymne: HYMNE }, ...options }, f, passe = false) =>
  test(nom, { timeout: 120000, skip: passe }, async () => {
    const a = await ouvreAppli(navigateur, serveur.adresse, partitions, { ...PORTRAIT, ...options });
    try {
      await a.page.route('**/ort-fil.js', q => q.abort());
      await a.evalue(() => {
        window.PUPITRE_INSTALLE = { complet: async () => true, requis() {}, gpu: async () => false };
        // tous les canvas créés à partir d'ici, pour compter ceux qui tiennent encore de la mémoire
        const vrai = document.createElement.bind(document);
        window.toiles = [];
        document.createElement = (...x) => {
          const e = vrai(...x);
          if (x[0] == 'canvas') window.toiles.push(e);
          return e;
        };
      });
      for (const [n, octets] of Object.entries(pdfs))
        await a.evalue(
          async ([nom, b]) => {
            const u = Uint8Array.from(atob(b), c => c.charCodeAt(0));
            await window.API('POST', 'envoi', { nom: nom + '.pdf' }, new Blob([u]));
          },
          [n, octets.toString('base64')],
        );
      await a.evalue(() => window.PUPITRE.maj());
      await a.jusqua(() => !/attente|Conversion, page/.test(document.getElementById('rows').textContent));
      await a.evalue(() => (window.toiles = []));
      await f({
        ...a,
        async lis(nom) {
          await a.page.click(`#rows [aria-label="Lire la partition : ${nom}"]`);
          await a.jusqua(() => document.querySelector('.feuille > *'));
        },
        touche: part =>
          a.evalue(() => [innerWidth, innerHeight]).then(([w, h]) => a.page.mouse.click(w * part, h / 2)),
        compteur: () => a.evalue(() => document.querySelector('#barre span').textContent),
      });
      assert.deepEqual(a.erreurs, []);
    } finally {
      await a.ferme();
    }
  });
const lue = a => a.evalue(() => document.getElementById('lire').open);
const barre = a => a.page.isVisible('#barre');
const vivantes = a => a.evalue(() => window.toiles.filter(c => c.width).length);
/** Feuilles montrées, et ce qui en dépasse de l'écran. */
const feuilles = a =>
  a.evalue(() =>
    [...document.querySelectorAll('.feuille > *')].map(e => {
      const r = e.getBoundingClientRect();
      return {
        l: r.width,
        h: r.height,
        tient: r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
      };
    }),
  );
/** Part de la largeur, puis de la hauteur, de la première feuille où se trouve l'encre : [de, à]. */
const encre = a =>
  a.evalue(() => {
    const c = document.querySelector('.feuille canvas'),
      { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
    let g = 1,
      d = 0,
      h = 1,
      b = 0;
    for (let i = 0; i < data.length; i += 4)
      if (data[i] < 100) {
        const x = ((i / 4) % c.width) / c.width,
          y = Math.floor(i / 4 / c.width) / c.height;
        g = Math.min(g, x);
        d = Math.max(d, x);
        h = Math.min(h, y);
        b = Math.max(b, y);
      }
    return { g, d, h, b };
  });

essai('PDF : les bords tournent, le centre montre la barre', { pdfs: { Cinq: CINQ } }, async a => {
  await a.lis('Cinq');
  assert.equal(await a.compteur(), 'page 1 / 5');
  assert.ok(await barre(a), 'la barre dit d’abord comment fermer');
  await a.touche(0.5);
  assert.equal(await barre(a), false);
  await a.touche(0.05);
  assert.equal(await a.compteur(), 'page 1 / 5', 'rien avant la première');
  await a.touche(0.95);
  await a.touche(0.95);
  assert.equal(await a.compteur(), 'page 3 / 5');
  await a.touche(0.05);
  assert.equal(await a.compteur(), 'page 2 / 5');
  assert.equal(await barre(a), false, 'tourner ne la fait pas revenir');
  for (let i = 0; i < 6; i++) await a.touche(0.95);
  assert.equal(await a.compteur(), 'page 5 / 5', 'rien après la dernière');
  await a.touche(0.5);
  assert.ok(await barre(a));
  await a.jusqua(() => document.getElementById('barre').hidden);
  await a.touche(0.5);
  await a.page.click('#barre button');
  assert.equal(await lue(a), false);
});

essai('clavier : flèches, pages, Échap', { pdfs: { Cinq: CINQ } }, async a => {
  await a.lis('Cinq');
  for (const [touche, page] of [
    ['ArrowRight', 2],
    ['PageDown', 3],
    ['ArrowLeft', 2],
    ['PageUp', 1],
  ]) {
    await a.page.keyboard.press(touche);
    assert.equal(await a.compteur(), `page ${page} / 5`);
  }
  await a.page.keyboard.press('Escape');
  assert.equal(await lue(a), false);
});

essai(
  'mémoire : la page et ses voisines, la suivante déjà prête, rien après la fermeture',
  { pdfs: { Cinq: CINQ } },
  async a => {
    const pretes = n =>
      a.jusqua(
        n =>
          window.toiles.filter(c => c.width).length == n && !document.querySelector('#attente:not([hidden])'),
        n,
      );
    await a.lis('Cinq');
    await pretes(2);
    await a.attend(300);
    // le toucher suivant n'attend aucun dessin
    const change = await a.evalue(() => {
      const avant = document.querySelector('.feuille canvas');
      document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight' }));
      return document.querySelector('.feuille canvas') != avant;
    });
    assert.ok(change);
    await pretes(3);
    await a.touche(0.95);
    await a.attend(500);
    assert.equal(await vivantes(a), 3);
    await a.page.keyboard.press('Escape');
    await a.attend(300);
    assert.equal(await vivantes(a), 0);
    assert.equal(await a.page.locator('#feuilles > *').count(), 0);
    // fermée avant la fin de l'ouverture
    await a.page.click('#rows [aria-label="Lire la partition : Cinq"]');
    await a.page.keyboard.press('Escape');
    await a.attend(800);
    assert.equal(await vivantes(a), 0);
    assert.equal(await a.page.locator('#feuilles > *').count(), 0);
  },
);

essai('marges recadrées, sans rien rogner ni déformer', { pdfs: { Cinq: CINQ } }, async a => {
  await a.lis('Cinq');
  const [f] = await feuilles(a),
    e = await encre(a);
  assert.ok(f.tient && (f.l > 1030 || f.h > 1374), JSON.stringify(f));
  assert.ok(e.g > 0.005 && e.g < 0.04 && e.d < 0.995 && e.d > 0.96, JSON.stringify(e));
  assert.ok(e.h > 0.005 && e.b < 0.995, JSON.stringify(e));
  // 475 points de large pour 730 + 8 de haut
  const largeur = (e.d - e.g) * f.l,
    hauteur = (e.b - e.h) * f.h;
  assert.ok(Math.abs(largeur / hauteur - 475 / 720) < 0.01, `${largeur} x ${hauteur}`);
});

essai(
  'une page à moitié vide garde sa musique en haut',
  { pdfs: { Fin: pdf([[[60, 700, 475, 80]]]) } },
  async a => {
    await a.lis('Fin');
    const e = await encre(a);
    assert.ok(e.h < 0.03 && e.b < 0.25, JSON.stringify(e));
  },
);

essai('recadrage : traits pâles, bords de scan, page blanche', {}, async a => {
  const r = await a.evalue(async () => {
    const { cadres } = await import('/js/lire.js');
    const essaie = (fond, ...rects) => {
      const c = document.createElement('canvas');
      c.width = 800;
      c.height = 1000;
      const x = c.getContext('2d');
      for (const [couleur, ...r] of [[fond, 0, 0, 800, 1000], ...rects]) {
        x.fillStyle = couleur;
        x.fillRect(...r);
      }
      const { papier, musique: m } = cadres(c);
      return { papier, g: m.x * 800, d: (m.x + m.l) * 800, h: m.y * 1000, b: (m.y + m.h) * 1000 };
    };
    const bloc = ['#000', 100, 200, 600, 500];
    return {
      simple: essaie('#fff', bloc),
      pale: essaie('#fff', bloc, ['#ddd', 40, 900, 5, 5]),
      scan: essaie('#f1ead8', bloc, ['#222', 0, 0, 30, 1000], ['#222', 0, 0, 800, 20]),
      // une barre de mesure collée au bord, coupée entre les systèmes
      barre: essaie('#fff', bloc, ['#000', 0, 0, 2, 380], ['#000', 0, 600, 2, 400]),
      blanche: essaie('#fff'),
      sombre: essaie('#fff', ['#222', 0, 0, 200, 1000], bloc),
    };
  });
  const pres = (x, attendu) => assert.ok(Math.abs(x - attendu) <= 3, `${x} au lieu de ${attendu}`);
  pres(r.simple.g, 88);
  pres(r.simple.d, 712);
  pres(r.simple.h, 188);
  pres(r.simple.b, 712);
  assert.ok(r.pale.g < 40 && r.pale.b > 905, JSON.stringify(r.pale));
  pres(r.scan.papier.x * 800, 32);
  pres(r.scan.papier.y * 1000, 22);
  pres(r.scan.g, 88);
  assert.equal(r.barre.g, 0);
  assert.deepEqual(r.blanche.papier, { x: 0, y: 0, l: 1, h: 1 });
  assert.deepEqual([r.blanche.g, r.blanche.d, r.blanche.h, r.blanche.b], [0, 800, 0, 1000]);
  assert.equal(r.sombre.g, 0, 'trop épais pour un bord de scan');
});

essai(
  'paysage : deux pages, et la rotation garde la place',
  { pdfs: { Cinq: CINQ }, ...PAYSAGE },
  async a => {
    await a.lis('Cinq');
    assert.equal(await a.compteur(), 'pages 1-2 / 5');
    let L = await feuilles(a);
    assert.equal(L.length, 2);
    assert.ok(L.every(f => f.tient));
    await a.touche(0.95);
    assert.equal(await a.compteur(), 'pages 3-4 / 5');
    await a.touche(0.95);
    assert.equal(await a.compteur(), 'page 5 / 5');
    await a.jusqua(() => document.querySelectorAll('.feuille > *').length == 1);
    await a.touche(0.05);
    await a.page.setViewportSize({ width: 1032, height: 1376 });
    await a.jusqua(() => document.querySelector('#barre span').textContent == 'page 3 / 5');
    await a.jusqua(() => document.querySelectorAll('.feuille').length == 1);
    await a.attend(500);
    L = await feuilles(a);
    assert.ok(L[0].tient && L[0].h > 1300, JSON.stringify(L));
    assert.ok((await vivantes(a)) <= 3);
    // trop petit pour deux pages lisibles
    await a.page.setViewportSize({ width: 844, height: 390 });
    await a.attend(600);
    L = await feuilles(a);
    assert.equal(L.length, 1);
    assert.ok(L[0].tient, JSON.stringify(L));
  },
);

const LONG = partition([
  { droite: Array(60).fill('C4e D4e E4e F4e G4e F4e E4e D4e'), gauche: Array(60).fill('C3w') },
]);
essai(
  'MusicXML : gravé en pages, avec un titre, sans toucher au lecteur',
  { partitions: { Long: LONG } },
  async a => {
    await a.ouvre('Long');
    const lecteur = () =>
      a.evalue(() => [
        document.getElementById('osmd').innerHTML.length,
        window.etat.etapes.length,
        window.etat.enPage,
      ]);
    const avant = await lecteur();
    await a.page.click('#versLire');
    await a.jusqua(() => document.querySelector('.feuille svg'));
    assert.match(await a.compteur(), /^page 1 \/ [2-9]$/);
    assert.match(await a.evalue(() => document.querySelector('.feuille svg').textContent), /Long/);
    assert.ok((await feuilles(a))[0].tient);
    await a.touche(0.95);
    assert.match(await a.compteur(), /^page 2/);
    assert.equal(await a.page.locator('#presse').count(), 0);
    await a.page.keyboard.press('Escape');
    assert.deepEqual(await lecteur(), avant);
  },
);

essai(
  'depuis le lecteur : le jeu et le micro s’arrêtent, puis l’écoute reprend',
  { micro: 'muet' },
  async a => {
    await a.ouvre('Hymne');
    await a.jusqua(() => window.etat.marche == 'attente' && window.etat.ecoutes.length);
    await a.joue(48, 64);
    await a.page.click('#versLire');
    await a.jusqua(() => document.querySelector('.feuille > *'));
    const arrete = async () => {
      assert.equal(await a.evalue(() => window.etat.marche), null);
      assert.equal(await a.evalue(() => window.flux.getTracks()[0].readyState), 'ended');
    };
    await arrete();
    await a.evalue(() => document.dispatchEvent(new Event('visibilitychange')));
    await a.touche(0.5);
    await a.page.keyboard.press('ArrowRight');
    await a.page.keyboard.press('Space');
    await a.attend(500);
    await arrete();
    assert.equal(await a.evalue(() => window.etat.position), 1);
    await a.page.keyboard.press('Escape');
    await a.jusqua(() => window.etat.marche == 'attente' && window.etat.ecoutes.length);
    assert.equal(await a.evalue(() => window.etat.position), 1);
    // en pause avant la lecture, en pause après
    await a.page.click('#go');
    await a.page.click('#versLire');
    await a.page.keyboard.press('Escape');
    await a.attend(400);
    assert.equal(await a.evalue(() => window.etat.marche), null);
  },
);

essai('fichier illisible : on revient à la bibliothèque et c’est dit', { pdfs: { Cinq: CINQ } }, async a => {
  await a.evalue(() => {
    window.API.original = async () => {
      throw Error('Ce PDF est illisible.');
    };
  });
  await a.page.click('#rows [aria-label="Lire la partition : Cinq"]');
  await a.jusqua(() => /illisible/.test(document.getElementById('toast').textContent));
  assert.equal(await lue(a), false);
});

essai(
  'un vrai PDF gravé, à deux pages',
  { pdfs: existsSync(REEL) ? { Reel: readFileSync(REEL) } : {} },
  async a => {
    await a.lis('Reel');
    assert.match(await a.compteur(), /^page 1 \/ \d+$/);
    for (const n of [1, 2]) {
      const [f] = await feuilles(a),
        e = await encre(a);
      assert.ok(f.tient, JSON.stringify(f));
      assert.ok(e.g > 0.002 && e.d < 0.998 && e.d - e.g > 0.94, `page ${n} ${JSON.stringify(e)}`);
      await a.touche(0.95);
      await a.attend(500);
    }
  },
  !existsSync(REEL) && 'PDF absent',
);
