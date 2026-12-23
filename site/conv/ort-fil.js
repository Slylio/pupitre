// Fil des modèles : reçoit des tenseurs, exécute, répond.
import * as ort from '../vendor/ort/ort.wasm.min.mjs';
ort.env.wasm.wasmPaths = new URL('../vendor/ort/', import.meta.url).href;
// Une mémoire partagée entre fils est réservée d'avance, jusqu'à son plafond. onnxruntime demande 4 Go :
// iPad et téléphones refusent. On propose des plafonds de plus en plus petits ; l'usage réel, lui, grandit à la demande.
const PLAFONDS = [1024, 768, 512, 384]; // en Mo ; une page en demande environ 330
const Memoire = WebAssembly.Memory;
WebAssembly.Memory = function (d) {
  if (!d.shared) return new Memoire(d);
  let refus;
  for (const Mo of PLAFONDS) {
    const maximum = Math.min(d.maximum, Mo * 16); // pages de 64 Ko
    if (maximum < d.initial) break;
    try {
      return new Memoire({ ...d, maximum });
    } catch (e) {
      refus = e;
    }
  }
  throw refus;
};
WebAssembly.Memory.prototype = Memoire.prototype; // « instanceof » doit continuer à marcher
let lire, port;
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
  }
};
// Sans modèle, aucune page ne peut être lue : inutile de continuer.
const absent = quoi => {
  console.error(quoi);
  return Object.assign(Error("Le convertisseur n'est pas complètement téléchargé."), { fatale: true });
};
async function charge(m) {
  if (S[m]) return S[m];
  // un seul gros modèle d'image à la fois, pour ménager la mémoire de l'iPad
  const gros = ['encoder', 'segnet'];
  if (gros.some(g => m.startsWith(g)))
    for (const k in S)
      if (gros.some(g => k.startsWith(g))) {
        await S[k].release();
        delete S[k];
      }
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
  const s = await ort.InferenceSession.create(o, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
    enableCpuMemArena: false,
    enableMemPattern: false,
  });
  return (S[m] = s);
}
async function appel({ meta, ent }) {
  let m = {},
    fatale = false;
  const data = [];
  try {
    const q = JSON.parse(meta),
      s = await charge(q.m),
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
  } catch (e) {
    m = { erreur: String(e?.message || e) };
    fatale = !!e?.fatale;
  }
  port.postMessage(
    { meta: JSON.stringify(m), data, erreur: m.erreur, fatale },
    data.filter(Boolean).map(b => b.buffer),
  );
}
