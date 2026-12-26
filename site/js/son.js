// Le son : contexte audio, piano échantillonné, métronome.

// du plus utile au plus rare : on peut jouer avant que tout soit chargé
const ECHANTILLONS = [
  60, 48, 72, 54, 66, 57, 63, 69, 51, 45, 42, 75, 78, 81, 39, 36, 84, 87, 33, 30, 27, 24, 21, 90, 93, 96, 99,
  102, 105, 108,
];
const DELAI_REPRISE = 3000, // ms : iOS peut ne jamais répondre à resume() pendant un appel
  ECHO = 0.4, // s : durée pendant laquelle le micro peut prendre une note de l'appli pour celle de l'élève
  DELAI_COUPURE = 500; // ms : changer de session audio coupe parfois le son un court instant

export let ac = null;
let sortie = null,
  jeu = null, // sortie des notes de l'accompagnement, coupée d'un coup à l'arrêt
  surCoupure = () => {};
const sons = {},
  jouees = []; // dernières notes sorties du haut-parleur : {k, at}

export let pianoPret = Promise.resolve(); // résolue quand tous les échantillons sont là
/** Vrai si les notes de `bas` à `haut` ont un échantillon proche : aucune ne sonnera avec le son de secours. */
export function pianoCouvre(bas, haut) {
  for (let k = bas; k <= haut; k++) if (!Object.keys(sons).some(r => Math.abs(r - k) < 7)) return false;
  return true;
}
export const quandCoupure = f => (surCoupure = f);

/** iOS : « play-and-record » pendant l'écoute au micro, « playback » pour jouer même en silencieux. */
export function session(type) {
  try {
    if (navigator.audioSession) navigator.audioSession.type = type;
  } catch {}
}

/** Crée ou réveille le son. À appeler depuis un geste. Lève une erreur si l'appareil refuse avant `delai` ms. */
export async function reveille(delai = DELAI_REPRISE) {
  if (!ac) {
    session('playback');
    ac = new (window.AudioContext || window.webkitAudioContext)();
    sortie = ac.createDynamicsCompressor();
    sortie.connect(ac.destination);
    ac.onstatechange = surveille;
    pianoPret = chargePiano();
  }
  if (ac.state == 'running') return;
  await Promise.race([ac.resume(), new Promise(r => setTimeout(r, delai))]);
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

/** Vrai si la note `k`, entendue au micro à l'instant `t`, vient de l'appli : la note jouée ou un de ses harmoniques. */
export const vientDeNous = (k, t) =>
  jouees.some(n => [0, 12, 19, 24].includes(Math.abs(n.k - k)) && t > n.at - 0.05 && t < n.at + ECHO);

/** Joue la note `k` à l'instant `at` pendant `duree` secondes. */
export function joueNote(k, at, duree) {
  jouees.push({ k, at });
  if (jouees.length > 40) jouees.shift();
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

let tictac = null; // [temps, premier temps]
/**
 * Un souffle très bref au-dessus de 5 kHz, plus haut que toutes les notes du piano : le micro n'y
 * entend jamais une note, et le métronome s'entend malgré le piano.
 */
function prepareClics() {
  tictac = [
    [7500, 0.016],
    [5600, 0.03],
  ].map(([frequence, duree]) => {
    const n = Math.floor(ac.sampleRate * duree * 3),
      son = ac.createBuffer(1, n, ac.sampleRate),
      x = son.getChannelData(0),
      w = (2 * Math.PI * frequence) / ac.sampleRate,
      r = 0.93; // résonance étroite autour de `frequence`
    for (let i = 0; i < n; i++) x[i] = (Math.random() * 2 - 1) * Math.exp((-10 * i) / n);
    for (let passe = 0; passe < 2; passe++) {
      let a = 0,
        b = 0,
        avant = 0;
      for (let i = 0; i < n; i++) {
        const y = x[i] - avant + 2 * r * Math.cos(w) * a - r * r * b;
        avant = x[i];
        b = a;
        x[i] = a = y;
      }
    }
    const crete = x.reduce((m, y) => Math.max(m, Math.abs(y)), 0);
    for (let i = 0; i < n; i++) x[i] *= (0.5 / crete) * Math.min(1, (n - i) / 60);
    return son;
  });
}
export function clic(at, accent) {
  if (!tictac) prepareClics();
  const s = ac.createBufferSource();
  s.buffer = tictac[+!!accent];
  s.connect(jeu ?? sortie);
  s.start(at);
}
