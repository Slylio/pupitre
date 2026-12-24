// Le micro : son brut, en blocs d'environ 16 ms datés sur l'horloge audio.
//
// La reconnaissance tourne sur le fil principal, bloc par bloc, et non dans un Worker. Le fil audio ne
// s'arrête jamais et date chaque bloc : si la page se fige, les blocs attendent puis sont lus dans l'ordre,
// à leur heure, et le jeu avance comme s'il n'y avait pas eu d'arrêt. Un Worker ne montrerait rien plus tôt
// (la réponse s'affiche de toute façon ici) et ajouterait un aller-retour à chaque étape, pendant lequel
// une note rapide pourrait se perdre. La gravure, seul long travail, n'a jamais lieu pendant le jeu.
import { ac, session } from './son.js';

const TAILLE = 768, // échantillons par bloc : 16 ms à 48 kHz
  // iOS filtre la voix par défaut, ce qui efface les notes tenues, les graves et les aigus
  CONTRAINTES = {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    voiceIsolation: false,
    channelCount: 1,
  };

let ouvert = null, // {flux, source, noeud, piste, methode, trous}
  demandes = 0, // ouvertures en cours
  charge = null, // {ac, pret} : le module du fil audio se charge une fois par contexte
  niveau = 0; // crête récente, de 0 à 1

export const enDb = x => 20 * Math.log10(Math.max(x, 1e-6));
/** Remplissage du vumètre, de 0 à 1 pour −60 à −6 dB. */
export const partNiveau = () => Math.max(0, Math.min(1, (enDb(niveau) + 60) / 54));

function chargeCapteur() {
  if (charge?.ac != ac)
    charge = {
      ac,
      pret: ac.audioWorklet
        ? ac.audioWorklet.addModule(new URL('capteur.js', import.meta.url).href).then(
            () => true,
            () => false,
          )
        : Promise.resolve(false),
    };
  return charge.pret;
}

/** Safari refuse un micro demandé si la session change entre-temps : on attend qu'aucune demande ne soit en cours. */
function libereSession() {
  if (!ouvert && !demandes) session('playback');
}

/**
 * Ouvre le micro. `recoit(bloc, tFin)` : son mono et instant de son dernier échantillon ; `bloc` est
 * réutilisé ensuite. `perte()` : le micro s'est arrêté tout seul. `utile()` : l'élève n'a pas arrêté.
 * Rend de quoi le fermer, ou null si ce n'est plus utile. Lève une erreur si le micro est refusé.
 */
export async function ouvreMicro({ recoit, perte, utile = () => true }) {
  session('play-and-record');
  demandes++;
  let flux;
  try {
    flux = await navigator.mediaDevices.getUserMedia({ audio: CONTRAINTES });
    const fil = await chargeCapteur();
    if (!utile()) return null;
    ferme(ouvert);
    const m = (ouvert = branche(flux, fil, recoit, perte));
    return () => ferme(m);
  } finally {
    demandes--;
    if (flux && ouvert?.flux != flux) flux.getTracks().forEach(t => t.stop());
    libereSession();
  }
}

/** Relie le micro à `recoit`, par le fil audio si `fil`, sinon par l'ancienne méthode. */
function branche(flux, fil, recoit, perte) {
  const [piste] = flux.getAudioTracks(),
    m = { flux, piste, trous: 0, methode: fil ? 'AudioWorklet' : 'ScriptProcessor' };
  // l'appareil peut reprendre le micro (appel, casque débranché) ; stop() ne déclenche pas « ended »
  piste.onended = () => ouvert === m && perte();
  let attendu = 0; // instant où doit finir le prochain bloc
  const livre = (bloc, tFin) => {
    if (ouvert !== m) return;
    if (attendu && Math.abs(tFin - attendu) > 0.002) m.trous++;
    attendu = tFin + bloc.length / ac.sampleRate;
    let crete = 0;
    for (let i = 0; i < bloc.length; i++) crete = Math.max(crete, Math.abs(bloc[i]));
    niveau = Math.max(crete, niveau * 0.93);
    recoit(bloc, tFin);
  };
  m.source = ac.createMediaStreamSource(flux);
  if (fil) {
    m.noeud = new AudioWorkletNode(ac, 'capteur', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      // une seule voie : mélanger deux micros écartés efface certaines fréquences
      channelCount: 1,
      channelCountMode: 'explicit',
      channelInterpretation: 'discrete',
      processorOptions: { taille: TAILLE },
    });
    m.noeud.port.onmessage = ({ data: { bloc, tFin } }) => {
      try {
        livre(bloc, tFin);
      } finally {
        m.noeud.port.postMessage(bloc, [bloc.buffer]);
      }
    };
  } else {
    m.noeud = ac.createScriptProcessor(1024, 1, 1);
    let fin = 0;
    m.noeud.onaudioprocess = ({ inputBuffer }) => {
      const bloc = inputBuffer.getChannelData(0),
        duree = bloc.length / ac.sampleRate;
      fin += duree;
      // l'horloge avance par à-coups : on ne se recale que si des blocs ont vraiment manqué
      if (Math.abs(ac.currentTime - fin) > 3 * duree) fin = ac.currentTime;
      livre(bloc, fin);
    };
  }
  m.source.connect(m.noeud);
  m.noeud.connect(ac.destination); // muet, mais Safari n'anime que ce qui mène à la sortie
  return m;
}

/** Ferme ce micro-là : s'il a déjà été remplacé par un autre, rien ne change. */
function ferme(m) {
  if (!m || ouvert !== m) return;
  ouvert = null;
  niveau = 0;
  m.flux.getTracks().forEach(t => t.stop());
  m.source.disconnect();
  m.noeud.disconnect();
  m.noeud.port?.postMessage(null);
  libereSession();
}

/** Ce que l'appareil a vraiment accordé, pour l'enregistrement d'essai. Sans identifiant d'appareil. */
export function decritMicro() {
  if (!ouvert) return null;
  const { piste, methode, trous } = ouvert,
    effectives = { ...piste.getSettings?.() };
  delete effectives.deviceId;
  delete effectives.groupId;
  return { nom: piste.label, methode, trous, demandees: CONTRAINTES, effectives };
}
