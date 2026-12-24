// Contrôle de justesse et replis de la puce graphique, sans navigateur : node --test tests/gpu.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Gpu, deLaMusique, memesClasses, memesValeurs } from '../site/conv/gpu.js';

const C = 6,
  N = 320 * 320,
  FORME = [1, C, 320, 320],
  SEGNET = 'segnet_308.onnx',
  ENTREE = { nom: 'input', type: 'float32', forme: [1, 3, 320, 320], valeurs: new Float32Array(3) };
// Une zone dont un pixel sur dix est de la classe 1
function zone(faux = 0) {
  const v = new Float32Array(C * N);
  for (let i = 0; i < N; i++) v[(i % 10 == 0 ? 1 : 0) * N + i] = 1;
  for (let i = 0; i < faux; i++) v[5 * N + i] = 9;
  return v;
}
// `puce(k)` : résultat du k-ième calcul de la puce ; il peut lever une erreur
function monte(puce, { ms = 1, choix = {}, valeurs = zone() } = {}) {
  const dits = [],
    g = new Gpu(
      { choix, pannes: 0, pages: 3 },
      {
        octets: async () => new Uint8Array(1),
        lache: async () => {},
        wasm: async () => ({ valeurs, type: 'float32', forme: FORME, ms: 100 }),
      },
      m => dits.push(m),
    );
  let k = 0;
  g.fil = { terminate: () => (g.coupee = true) };
  g.demande = async action =>
    action == 'calcule' ? { valeurs: puce(++k), type: 'float32', forme: FORME, ms } : undefined;
  return { g, dits };
}

test('les juges voient les écarts', () => {
  assert.equal(memesClasses(zone(), zone(), FORME).juste, true);
  assert.equal(memesClasses(zone(100), zone(), FORME).juste, true);
  assert.equal(memesClasses(zone(200), zone(), FORME).juste, false);
  assert.equal(memesValeurs([1, 2, NaN], [1, 2, 3]).juste, false);
  assert.equal(memesValeurs([1, 2, 3.0001], [1, 2, 3]).juste, true);
  assert.equal(memesValeurs([1, 2, 3.1], [1, 2, 3]).juste, false);
  assert.equal(deLaMusique(zone(), FORME), true);
  assert.equal(deLaMusique(new Float32Array(C * N), FORME), false);
});

test('une puce juste et rapide est gardée, et rend ensuite les résultats', async () => {
  const { g, dits } = monte(() => zone());
  assert.equal((await g.appel(SEGNET, ENTREE)).mode, 'cpu'); // l'essai rend la référence
  assert.equal((await g.appel(SEGNET, ENTREE)).mode, 'gpu');
  assert.equal(dits.at(-1).gpu.choix.segnet, 'gpu');
});

test('fausse au second passage, ou lente, elle est écartée', async () => {
  for (const { g } of [monte(k => zone(k == 2 ? 200 : 0)), monte(() => zone(), { ms: 150 })]) {
    await g.appel(SEGNET, ENTREE);
    assert.equal(g.prend(SEGNET), false);
    assert.equal(g.prend('encoder_x.onnx'), true);
  }
});

test("une zone vide ne conclut rien et n'appelle pas la puce", async () => {
  const { g } = monte(() => assert.fail('puce appelée'), { valeurs: new Float32Array(C * N) });
  assert.equal((await g.appel(SEGNET, ENTREE)).mode, 'cpu');
  assert.deepEqual([g.choix, g.pannes], [{}, 0]);
});

test('une erreur ou un résultat invalide rend la main au wasm', async () => {
  const erreur = () => {
    throw Error('perdue');
  };
  for (const puce of [erreur, () => new Float32Array([NaN])]) {
    const { g } = monte(puce, { choix: { segnet: 'gpu' } });
    assert.equal(await g.appel(SEGNET, ENTREE), null);
    assert.deepEqual([g.prend(SEGNET), g.coupee, g.pannes], [false, true, 1]);
  }
});

test("un modèle illisible pour la puce n'arrête pas la conversion et n'accuse pas la puce", async () => {
  for (const choix of [{}, { segnet: 'gpu' }]) {
    const { g } = monte(() => zone(), { choix });
    g.octets = async () => {
      throw Object.assign(Error('absent'), { fatale: true });
    };
    const r = await g.appel(SEGNET, ENTREE);
    assert.equal(choix.segnet ? r : r.mode, choix.segnet ? null : 'cpu');
    assert.deepEqual([g.prend(SEGNET), g.pannes], [false, 0]);
  }
});

test('le décodeur et les petits modèles restent en wasm', () => {
  const { g } = monte(() => zone());
  for (const m of ['decoder_x.onnx', 'numbers_v1.onnx', 'staff_pieces_h1.onnx'])
    assert.equal(g.prend(m), false);
});
