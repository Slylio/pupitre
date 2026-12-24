// Fil de la puce graphique (WebGPU), créé par ort-fil.js. Il est séparé pour pouvoir être arrêté net :
// s'il se bloque ou perd la puce, ort-fil.js le coupe, ce qui rend sa mémoire, et finit le travail en wasm.
// Variante « jspi » d'onnxruntime (Safari 27, Chrome 137 et suivants). Pas « asyncify » : la compiler demande
// plusieurs Go à Safari 26, qui ferme alors la page (onnxruntime#26827).
import './memoire.js';
import * as ort from '../vendor/ort-gpu/ort.jspi.min.mjs';
const ici = u => new URL('../vendor/ort-gpu/' + u, import.meta.url).href;
let session,
  souci = null; // erreur signalée par la puce en dehors d'un appel
let suivie; // onnxruntime détruit la puce logique avec sa dernière session, puis en ouvre une autre
async function surveille() {
  const g = await ort.env.webgpu.device;
  if (!g || suivie == g) return;
  suivie = g;
  g.addEventListener('uncapturederror', e => (souci ??= e.error?.message || 'erreur WebGPU'));
  g.lost.then(i => {
    if (i.reason == 'destroyed') return; // libérée par nous, en changeant de modèle
    souci = 'puce graphique perdue : ' + i.message;
    postMessage({ perdu: souci });
  });
}
const ACTIONS = {
  async adaptateur({ logiciel }) {
    if (!('Suspending' in WebAssembly)) return null;
    const a = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
    if (!a) return null;
    const i = a.info ?? {};
    // une puce simulée par le processeur est toujours plus lente que le wasm
    if ((i.isFallbackAdapter ?? a.isFallbackAdapter) && !logiciel) return null;
    ort.env.webgpu.adapter = a;
    return [i.vendor, i.architecture].filter(Boolean).join(' ') || 'inconnue';
  },
  async prepare() {
    ort.env.wasm.wasmPaths = ici('');
    ort.env.wasm.numThreads = 1; // le calcul est sur la puce : pas d'autres fils à créer
  },
  async charge({ octets }) {
    await session?.release(); // un seul gros modèle à la fois
    session = null;
    session = await ort.InferenceSession.create(octets, {
      executionProviders: [{ name: 'webgpu', preferredLayout: 'NHWC' }],
      freeDimensionOverrides: { batch_size: 1 }, // formes figées
      graphOptimizationLevel: 'all',
      enableCpuMemArena: false,
    });
    await surveille();
  },
  async calcule({ nom, type, forme, valeurs }) {
    const t = performance.now(),
      r = await session.run({ [nom]: new ort.Tensor(type, valeurs, forme) }),
      s = r[session.outputNames[0]],
      sortie = new Float32Array(await s.getData()); // copie : la mémoire de wasm ne se transfère pas
    s.dispose();
    return { valeurs: sortie, type: s.type, forme: s.dims, ms: performance.now() - t };
  },
};
onmessage = async ({ data: d }) => {
  try {
    const r = await ACTIONS[d.action](d);
    if (souci) throw Error(souci);
    postMessage({ id: d.id, r }, r?.valeurs ? [r.valeurs.buffer] : []);
  } catch (e) {
    postMessage({ id: d.id, erreur: String(e?.message || e) });
  }
};
