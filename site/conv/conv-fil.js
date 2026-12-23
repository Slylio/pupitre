// Fil de conversion : Python (Pyodide) + OpenCV. Reçoit des pages en pixels, renvoie du MusicXML.
import { loadPyodide } from '../vendor/pyodide/pyodide.mjs';
const ici = u => new URL(u, import.meta.url).href;
let py, port;
self.cvEcrit = (m, t) => {
  const o =
    t.constructor === Uint8Array
      ? m.data
      : t.constructor === Float32Array
        ? m.data32F
        : t.constructor === Float64Array
          ? m.data64F
          : m.data32S;
  o.set(t);
};
self.cvLit = m => {
  if (!m.rows || !m.cols) return new Uint8Array(0);
  if (!m.isContinuous()) {
    const c = m.clone(),
      r = c.data.slice();
    c.delete();
    return r;
  }
  return m.data.slice();
};
self.cvContours = (s, mode, meth) => {
  const v = new cv.MatVector(),
    h = new cv.Mat();
  cv.findContours(s, v, h, mode, meth);
  const n = v.size(),
    lens = new Int32Array(n);
  let t = 0;
  const L = [];
  for (let i = 0; i < n; i++) {
    const c = v.get(i);
    L.push(c.data32S.slice());
    lens[i] = c.rows;
    t += c.rows * 2;
    c.delete();
  }
  const pts = new Int32Array(t);
  let o = 0;
  for (const a of L) {
    pts.set(a, o);
    o += a.length;
  }
  const hier = n ? h.data32S.slice() : new Int32Array(0);
  v.delete();
  h.delete();
  return {
    lens: new Uint8Array(lens.buffer),
    pts: new Uint8Array(pts.buffer),
    hier: new Uint8Array(hier.buffer, hier.byteOffset, hier.byteLength),
  };
};
let attend, panne; // panne : dernière erreur venue du fil des modèles
self.ortAppel = (meta, ent) =>
  new Promise(r => {
    attend = r;
    port.postMessage(
      { meta, ent },
      ent.map(e => e.buffer),
    );
  });
async function prepare() {
  const r = await fetch(ici('../vendor/opencv.js'));
  const src = await r.text();
  const mod = new Function('module', 'exports', src + ';return module.exports');
  const M = { exports: {} };
  let c = mod(M, M.exports);
  // « then » du module boucle si on l'attend directement
  for (let i = 0; !c.Mat; i++) {
    if (i > 2000) throw Error('OpenCV ne démarre pas');
    await new Promise(r => setTimeout(r, 30));
  }
  delete c.then;
  self.cv = c;
  py = await loadPyodide({ indexURL: ici('../vendor/pyodide/') });
  await py.loadPackage(ici('../vendor/pyodide/numpy-2.6.0rc1-cp314-cp314-pyemscripten_2026_0_wasm32.whl'), {
    messageCallback() {},
  });
  py.unpackArchive(await (await fetch(ici('homr.zip'))).arrayBuffer(), 'zip', {
    extractDir: '/lib/python3.14/site-packages',
  });
  await py.runPythonAsync('import pont');
}
let pret;
onmessage = async ({ data: d }) => {
  if (d.init) {
    port = d.port;
    port.onmessage = ({ data: r }) => {
      if (r.erreur) panne = r;
      attend(r);
    };
    pret = prepare();
    pret.then(
      () => postMessage({ pret: 1 }),
      e =>
        postMessage({
          erreur: "Le convertisseur n'a pas pu démarrer.",
          trace: String(e?.stack || e),
          technique: true,
          fatale: true,
        }),
    );
    return;
  }
  panne = null;
  try {
    await pret;
    const pont = py.pyimport('pont');
    let r;
    if (d.fin) r = pont.fin(d.pages);
    else r = await pont.page(d.pixels, d.w, d.h, d.i, d.avant ?? '');
    postMessage({ id: d.id, r });
  } catch (e) {
    // « technique » : la page n'y est pour rien (modèle, mémoire, Python arrêté), un moteur neuf peut réussir
    const trace = String(e?.message || e),
      memoire = /MemoryError|out of memory|bad_alloc|allocat|out of bounds|unreachable|fatally failed/i.test(
        trace,
      );
    postMessage({
      id: d.id,
      erreur:
        (memoire &&
          'Il manque de la mémoire pour lire cette page. Ferme les autres applis, puis réessaie.') ||
        panne?.erreur ||
        trace.trim().split('\n').pop(),
      trace,
      technique: !!panne || memoire,
      fatale: !!panne?.fatale,
    });
  }
};
