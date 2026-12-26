// Plein écran au doigt, dans un vrai navigateur : node --test tests/ecran.test.js
/* global document */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demarreServeur, lanceNavigateur } from './moteur.outils.js';

test('au doigt, tout écran passe en plein écran et y revient', { timeout: 60000 }, async t => {
  const serveur = await demarreServeur(),
    navigateur = await lanceNavigateur();
  t.after(async () => {
    await navigateur.close();
    serveur.ferme?.();
  });
  const contexte = await navigateur.newContext({ hasTouch: true, isMobile: true, serviceWorkers: 'block' }),
    page = await contexte.newPage();
  await page.goto(serveur.adresse);
  await page.waitForSelector('#versLearn');
  const attend = plein =>
    page.waitForFunction(x => !!document.fullscreenElement == x, plein, { timeout: 5000 });

  await page.tap('#versLearn');
  await attend(true);
  await page.tap('.exercice');
  await page.evaluate(() => document.exitFullscreen());
  await attend(false);
  await page.tap('.touches b');
  await attend(true);
  await page.tap('#learn > header .i');
  await page.tap('#learn .rubriques button');
  await page.waitForTimeout(300);
  await attend(true); // changer d'écran n'en sort pas

  await page.evaluate(() => document.exitFullscreen());
  await attend(false);
  await page.tap('input[type=search]'); // écrire n'y fait pas entrer
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => !!document.fullscreenElement), false);
});
