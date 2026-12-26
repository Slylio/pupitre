// Ce que joue l'élève : micro, clavier MIDI ou touches à l'écran.
import { $, toast } from './util.js';
import { ac, joueNote, reveille } from './son.js';
import { ouvreMicro } from './micro.js';

const ECRAN = 'Touches à l’écran';
let midi = null,
  midiDemande = false,
  microRefuse = false,
  rendMicro = null, // ferme le micro du jeu ; null s'il ne l'a pas
  surNote = () => {},
  surSon = () => {},
  surPerte = () => {};

export let source = '';

/**
 * `note(k)` : note certaine (MIDI ou écran). `son(bloc, tFin)` : son brut du micro.
 * `perte()` : le micro s'est arrêté tout seul. Rend de quoi remettre ce qui écoutait avant.
 */
export function quandJoue({ note, son, perte }) {
  const avant = { note: surNote, son: surSon, perte: surPerte };
  surNote = note;
  surSon = son;
  surPerte = perte;
  return () => quandJoue(avant);
}

/**
 * Choisit l'entrée : clavier MIDI s'il y en a un, sinon micro. `encoreUtile` : l'élève n'a pas arrêté.
 * `insiste` : redemande ce qui a déjà été refusé. Un micro resté ouvert sert tel quel.
 */
export async function brancher(encoreUtile, insiste) {
  if (!midi && navigator.requestMIDIAccess && (insiste || !midiDemande))
    try {
      midiDemande = true;
      midi = await navigator.requestMIDIAccess();
    } catch {}
  const claviers = midi ? [...midi.inputs.values()].filter(i => !/through/i.test(i.name)) : [];
  if (claviers.length) {
    for (const c of claviers)
      c.onmidimessage = ({ data: [statut, note, force] }) => {
        if ((statut & 240) == 144 && force) surNote(note);
      };
    source = 'Clavier MIDI';
    debrancher();
    return;
  }
  if (window.API.sansMicro || !navigator.mediaDevices?.getUserMedia) {
    source = ECRAN;
    if (!window.API.sansMicro) toast("Le micro n'est pas disponible ici. Joue sur les touches à l'écran.");
    return;
  }
  if (rendMicro || !encoreUtile()) return;
  if (microRefuse && !insiste) {
    source = ECRAN;
    return;
  }
  try {
    const rend = await ouvreMicro({
      recoit: (bloc, t) => surSon(bloc, t),
      perte: () => surPerte(),
      utile: encoreUtile,
    });
    if (!rend) return;
    rendMicro = rend;
    source = 'Micro';
    microRefuse = false;
  } catch {
    if (!encoreUtile()) return; // une demande abandonnée ne dit rien de la suivante
    microRefuse = true;
    source = ECRAN;
    toast(
      "Micro bloqué. Autorise-le dans Réglages, puis mets en pause et relance. En attendant, joue sur les touches à l'écran.",
    );
  }
}
export function debrancher() {
  rendMicro?.();
  rendMicro = null;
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
