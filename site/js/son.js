// Le son : contexte audio, piano échantillonné, métronome.

// du plus utile au plus rare : on peut jouer avant que tout soit chargé
const ECHANTILLONS = [
  60, 48, 72, 54, 66, 57, 63, 69, 51, 45, 42, 75, 78, 81, 39, 36, 84, 87, 33, 30, 27, 24, 21, 90, 93, 96, 99,
  102, 105, 108,
];
const DELAI_REPRISE = 3000, // ms : iOS peut ne jamais répondre à resume() pendant un appel
  DELAI_COUPURE = 500; // ms : changer de session audio coupe parfois le son un court instant

export let ac = null;
let sortie = null,
  jeu = null, // sortie des notes de l'accompagnement, coupée d'un coup à l'arrêt
  surCoupure = () => {};
const sons = {};

export const quandCoupure = f => (surCoupure = f);

/** iOS : « play-and-record » pendant l'écoute au micro, « playback » pour jouer même en silencieux. */
export function session(type) {
  try {
    if (navigator.audioSession) navigator.audioSession.type = type;
  } catch {}
}

/** Crée ou réveille le son. À appeler depuis un geste. Lève une erreur si l'appareil refuse. */
export async function reveille() {
  if (!ac) {
    session('playback');
    ac = new (window.AudioContext || window.webkitAudioContext)();
    sortie = ac.createDynamicsCompressor();
    sortie.connect(ac.destination);
    ac.onstatechange = surveille;
    chargePiano();
  }
  if (ac.state == 'running') return;
  await Promise.race([ac.resume(), new Promise(r => setTimeout(r, DELAI_REPRISE))]);
  if (ac.state != 'running') throw Error('Le son est occupé par une autre app.');
}
function surveille() {
  if (ac.state == 'running') return;
  setTimeout(() => ac.state != 'running' && surCoupure(), DELAI_COUPURE);
}

async function chargePiano() {
  for (const k of ECHANTILLONS)
    try {
      const donnees = await (await fetch(`piano/${k}.mp3`)).arrayBuffer();
      sons[k] = await new Promise((ok, ko) => ac.decodeAudioData(donnees, ok, ko));
    } catch {}
}

export function ouvreJeu() {
  jeu = ac.createGain();
  jeu.gain.value = 0.8;
  jeu.connect(sortie);
}
export function fermeJeu() {
  if (!jeu) return;
  const j = jeu;
  jeu = null;
  j.gain.setTargetAtTime(0, ac.currentTime, 0.02);
  setTimeout(() => j.disconnect(), 200);
}

/** Joue la note `k` à l'instant `at` pendant `duree` secondes. */
export function joueNote(k, at, duree) {
  const cible = jeu ?? sortie,
    gain = ac.createGain(),
    fin = at + Math.max(0.1, duree);
  let proche = 0;
  for (const r in sons) if (!proche || Math.abs(r - k) < Math.abs(proche - k)) proche = +r;
  if (proche && Math.abs(proche - k) < 7) {
    const s = ac.createBufferSource();
    s.buffer = sons[proche];
    s.playbackRate.value = 2 ** ((k - proche) / 12);
    gain.gain.setValueAtTime(1.3, at);
    gain.gain.setTargetAtTime(0, fin, 0.1);
    s.connect(gain).connect(cible);
    s.start(at);
    s.stop(fin + 0.8);
    return;
  }
  // échantillons pas encore chargés : trois sinus
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(0.2, at + 0.005);
  gain.gain.setTargetAtTime(0, at + 0.01, 0.6);
  gain.gain.setTargetAtTime(0, fin, 0.07);
  gain.connect(cible);
  for (const [harmonique, force] of [
    [1, 1],
    [2, 0.4],
    [3, 0.15],
  ]) {
    const o = ac.createOscillator(),
      g = ac.createGain();
    o.frequency.value = 440 * 2 ** ((k - 69) / 12) * harmonique;
    g.gain.value = force;
    o.connect(g).connect(gain);
    o.start(at);
    o.stop(fin + 0.5);
  }
}

export function clic(at, accent) {
  const o = ac.createOscillator(),
    g = ac.createGain();
  o.frequency.value = accent ? 1600 : 1050;
  g.gain.setValueAtTime(0.18, at);
  g.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
  o.connect(g).connect(jeu ?? sortie);
  o.start(at);
  o.stop(at + 0.06);
}
