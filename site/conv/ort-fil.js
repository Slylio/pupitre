// Fil des modèles : reçoit des tenseurs, exécute, répond. Les deux gros modèles d'image passent sur la puce
// graphique quand elle rend le même résultat plus vite (voir gpu.js) ; tout le reste est calculé en wasm.
import './memoire.js';
import * as ort from '../vendor/ort/ort.wasm.min.mjs';
import { Gpu } from './gpu.js';
ort.env.wasm.wasmPaths = new URL('../vendor/ort/', import.meta.url).href;
let lire, port, gpu;
const S = {},
  G = {};
const T = {
  float32: Float32Array,
  int64: BigInt64Array,
  int32: Int32Array,
  uint8: Uint8Array,
  bool: Uint8Array,
  float16: Uint16Array,
};
onmessage = async ({ data: d }) => {
  if (d.init) {
    lire = d.modeles;
    ort.env.wasm.numThreads = d.fils;
    port = d.port;
    port.onmessage = e => appel(e.data);
    if (d.gpu) gpu = new Gpu(d.gpu, { octets, wasm, lache }, m => postMessage(m));
  }
};
// Sans modèle, aucune page ne peut être lue : inutile de continuer.
const absent = quoi => {
  console.error(quoi);
  return Object.assign(Error("Le convertisseur n'est pas complètement téléchargé."), { fatale: true });
};
async function octets(m) {
  const p = lire[m];
  if (!p) throw absent('modèle inconnu : ' + m);
  const o = new Uint8Array(p.taille);
  let i = 0;
  for (const u of p.parts) {
    const r = await fetch(u).catch(() => null);
    if (!r?.ok) throw absent(u);
    const b = new Uint8Array(await r.arrayBuffer());
    o.set(b, i);
    i += b.length;
  }
  return o;
}
async function lache(m) {
  const s = S[m];
  delete S[m];
  await s?.release();
}
async function charge(m) {
  if (S[m]) return S[m];
  // un seul gros modèle d'image à la fois, pour ménager la mémoire de l'iPad
  const gros = ['encoder', 'segnet'];
  if (gros.some(g => m.startsWith(g))) for (const k in S) if (gros.some(g => k.startsWith(g))) await lache(k);
  const o = await octets(m);
  const s = await ort.InferenceSession.create(o, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
    enableCpuMemArena: false,
    enableMemPattern: false,
  });
  return (S[m] = s);
}
// Temps passé dans chaque modèle, et sur quoi il a tourné : la page fait les sommes.
const note = (m, mode, ms) => postMessage({ temps: [m.split('_')[0], mode, ms] });
// Un appel simple en wasm, pour comparer avec la puce graphique.
async function wasm(m, { nom, type, forme, valeurs }) {
  const s = await charge(m),
    t = performance.now(),
    r = await s.run({ [nom]: new ort.Tensor(type, valeurs, forme) }),
    x = r[s.outputNames[0]],
    v = x.data.slice();
  x.dispose();
  return { valeurs: v, type: x.type, forme: x.dims, ms: performance.now() - t };
}
async function appel({ meta, ent }) {
  let m = {},
    fatale = false;
  const data = [];
  try {
    const q = JSON.parse(meta),
      debut = performance.now();
    if (gpu?.prend(q.m)) {
      const u = ent[0],
        valeurs = new Float32Array(u.buffer, u.byteOffset, u.byteLength / 4),
        r = await gpu.appel(q.m, { nom: q.n[0], type: q.e[0].t, forme: q.e[0].s, valeurs });
      if (r) {
        note(q.m, r.mode, performance.now() - debut);
        data[0] = new Uint8Array(r.valeurs.buffer);
        m.s = [{ t: r.type, s: r.forme }];
        return void port.postMessage({ meta: JSON.stringify(m), data }, [r.valeurs.buffer]);
      }
    }
    const s = await charge(q.m),
      f = {};
    q.n.forEach((nom, i) => {
      const e = q.e[i];
      f[nom] = new ort.Tensor(
        e.t,
        new T[e.t](ent[i].buffer, ent[i].byteOffset, ent[i].byteLength / T[e.t].BYTES_PER_ELEMENT),
        e.s,
      );
    });
    for (const k in q.r) f[k] = G[q.r[k]];
    const r = await s.run(f),
      noms = q.o || s.outputNames;
    for (const k in q.r) G[q.r[k]]?.dispose();
    m.s = noms.map((k, i) => {
      const t = r[k];
      if (q.g.includes(k)) {
        G[k] = t;
        data[i] = null;
        return null;
      }
      data[i] = new Uint8Array(t.data.buffer, t.data.byteOffset, t.data.byteLength).slice();
      t.dispose?.();
      return { t: t.type, s: t.dims };
    });
    note(q.m, 'cpu', performance.now() - debut);
  } catch (e) {
    m = { erreur: String(e?.message || e) };
    fatale = !!e?.fatale;
  }
  port.postMessage(
    { meta: JSON.stringify(m), data, erreur: m.erreur, fatale },
    data.filter(Boolean).map(b => b.buffer),
  );
}
