// Ce que joue l'élève : micro, clavier MIDI ou touches à l'écran.
import { $, toast } from './util.js';
import { ac, joueNote, reveille, session } from './son.js';

const ECRAN = 'Touches à l’écran';
let flux = null,
  micro = null,
  court = null, // les trois analyses du micro : 170 ms, 340 ms et 40 ms
  long = null,
  bref = null,
  midi = null,
  surNote = () => {},
  surPerte = () => {};

export let source = '';

/** `note(k)` : note certaine (MIDI ou écran). `perte()` : le micro s'est arrêté tout seul. */
export function quandJoue({ note, perte }) {
  surNote = note;
  surPerte = perte;
}

function analyseur(taille) {
  const noeud = ac.createAnalyser();
  noeud.fftSize = taille;
  noeud.smoothingTimeConstant = 0;
  micro.connect(noeud);
  return { noeud, db: new Float32Array(taille / 2) };
}
const lit = a => {
  a.noeud.getFloatFrequencyData(a.db);
  return a.db;
};
/** Spectres du micro à cet instant, ou null sans micro. */
export const spectres = () => (micro ? { haut: lit(court), bas: lit(long), bref: lit(bref) } : null);

/** Choisit l'entrée : clavier MIDI s'il y en a un, sinon micro. `encoreUtile` : l'élève n'a pas arrêté. */
export async function brancher(encoreUtile) {
  if (!midi && navigator.requestMIDIAccess)
    try {
      midi = await navigator.requestMIDIAccess();
    } catch {}
  const claviers = midi ? [...midi.inputs.values()].filter(i => !/through/i.test(i.name)) : [];
  if (claviers.length) {
    for (const c of claviers)
      c.onmidimessage = ({ data: [statut, note, force] }) => {
        if ((statut & 240) == 144 && force) surNote(note);
      };
    source = 'Clavier MIDI';
    return;
  }
  if (window.API.sansMicro || !navigator.mediaDevices?.getUserMedia) {
    source = ECRAN;
    if (!window.API.sansMicro) toast("Le micro n'est pas disponible ici. Joue sur les touches à l'écran.");
    return;
  }
  session('play-and-record');
  let f;
  try {
    f = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch {
    source = ECRAN;
    session('playback');
    toast(
      "Micro bloqué. Autorise-le dans Réglages, puis relance. En attendant, joue sur les touches à l'écran.",
    );
    return;
  }
  if (!encoreUtile()) {
    f.getTracks().forEach(t => t.stop());
    return;
  }
  debrancher();
  session('play-and-record');
  flux = f;
  // l'appareil peut reprendre le micro (appel, casque débranché) ; stop() ne déclenche pas « ended »
  for (const t of f.getAudioTracks()) t.onended = () => flux === f && surPerte();
  micro = ac.createMediaStreamSource(flux);
  court = analyseur(8192);
  long = analyseur(16384);
  bref = analyseur(2048);
  source = 'Micro';
}
export function debrancher() {
  flux?.getTracks().forEach(t => t.stop());
  micro?.disconnect();
  flux = micro = court = long = bref = null;
  session('playback');
}

$('keys').addEventListener('pointerdown', async e => {
  const k = +e.target.dataset?.k;
  if (!k) return;
  e.preventDefault();
  try {
    await reveille();
    joueNote(k, ac.currentTime, 0.7);
  } catch {} // sans le son, la touche compte quand même
  surNote(k);
});
