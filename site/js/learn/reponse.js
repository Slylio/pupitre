// Les réponses de l'élève : touches à l'écran, et vrai piano (câble MIDI s'il y en a un, sinon micro).
import { Ecoute, Oreille } from '../../ecoute.js';
import { creer, memoire } from '../util.js';
import { estPartiel, octavesDe } from './octaves.js';
import { reglages } from '../etat.js';
import { nomNote, poseTouches } from '../clavier.js';
import { ac, joueNote, reveille } from '../son.js';
import { brancher, debrancher, quandJoue, source } from '../entrees.js';

const RESONANCE = 0.35, // s : fin d'une note de l'appli, encore audible dans la pièce
  REPETITION = 0.45, // s : deux fausses notes identiques plus proches n'en sont qu'une
  meme = (a, b, octaveLibre) => a == b || (octaveLibre && (a - b) % 12 == 0);

/** Un clavier à l'écran. `touche(k)` : l'élève l'a touché. */
export function clavier(bas, haut, touche) {
  const element = creer('div', { className: 'touches', 'aria-label': 'Clavier' }),
    { touches } = poseTouches(element, bas, haut),
    minuteries = {};
  element.addEventListener('pointerdown', e => {
    const k = +e.target.dataset?.k;
    if (!k) return;
    e.preventDefault();
    touche(k);
  });
  return {
    element,
    /** `classe` : 'ok' (vert), 'ko' (rouge), 'r' (bleu). Sans `ms`, la touche reste allumée. */
    marque(k, classe, ms = 0, nom = nomNote(k)) {
      const e = touches[k];
      if (!e) return;
      clearTimeout(minuteries[k]);
      e.classList.remove('ok', 'ko', 'r');
      e.classList.add(classe);
      e.dataset.nom = nom;
      if (ms) minuteries[k] = setTimeout(() => this.eteint(k), ms);
    },
    eteint(k) {
      const e = touches[k];
      clearTimeout(minuteries[k]);
      e?.classList.remove('ok', 'ko', 'r');
      e?.removeAttribute('data-nom');
    },
    eteintTout() {
      for (const k in touches) this.eteint(k);
    },
  };
}

/** 'ecran' ou 'piano' : comment l'élève veut répondre. L'écran répond toujours. */
export const facon = {
  get actuelle() {
    return memoire.lire('learn.facon', 'ecran');
  },
  set actuelle(x) {
    memoire.ecrire('learn.facon', x);
  },
};

/**
 * Écoute les réponses. `note(k, {juste, t})` : une réponse. `change()` : l'entrée a changé (micro ouvert,
 * refusé ou perdu), voir `source`. Une seule écoute à la fois ; `ferme()` rend l'entrée au lecteur.
 */
export function ecouteReponses({ note, change = () => {} }) {
  let vivant = true,
    perdu = false, // le micro s'est arrêté : il faut un geste pour le rouvrir
    oreille = null,
    ecoutes = [],
    attendues = [],
    octaveLibre = false,
    fausse = { k: 0, t: -9 };

  const accepte = k => attendues.some(a => meme(k, a, octaveLibre));
  function repond(k, t) {
    if (!vivant || !attendues.length) return;
    note(k, { juste: accepte(k), t });
  }
  function arme(t) {
    ecoutes = [];
    if (!oreille || !attendues.length) return;
    // une écoute par octave possible : la bonne note suffit, où qu'elle soit jouée
    const voulues = octaveLibre ? attendues.flatMap(octavesDe) : attendues;
    ecoutes = voulues.map(k => {
      const d = new Ecoute(oreille);
      d.attendre([k], t);
      return d;
    });
  }
  function entend(bloc, t) {
    if (!oreille) {
      oreille = new Oreille(ac.sampleRate, { sensibilite: reglages.sensibilite });
      arme(t);
    }
    oreille.entend(bloc, t);
    const actuelles = ecoutes;
    let ratee = 0;
    for (const d of actuelles) {
      d.trame(t);
      if (d.faux && !accepte(d.faux)) ratee ||= d.faux;
      const [k] = d.att;
      if (octaveLibre && d.fini() && estPartiel(oreille, k, d.quand.get(k))) {
        d.ok.clear();
        d.reprend(k, t, d.quand.get(k));
      }
    }
    const juste = actuelles.find(d => d.fini());
    if (juste) {
      const [k] = juste.att;
      // la même note peut être redemandée : elle devra être rejouée
      for (const d of actuelles) {
        d.ok.clear();
        d.reprend(d.att[0], t, juste.quand.get(k));
      }
      repond(k, juste.quand.get(k));
    } else if (ratee && !(ratee == fausse.k && t - fausse.t < REPETITION)) {
      fausse = { k: ratee, t };
      repond(ratee, t);
    } else if (ratee) fausse.t = t;
  }
  const rends = quandJoue({
    note: k => repond(k, ac?.currentTime ?? 0),
    son: entend,
    perte: perd,
  });
  function perd() {
    debrancher();
    oreille = null;
    ecoutes = [];
    perdu = facon.actuelle == 'piano';
    change();
  }
  /** iOS coupe le micro en arrière-plan sans le dire. */
  function quitte() {
    if (document.hidden && source == 'Micro' && facon.actuelle == 'piano') perd();
  }
  document.addEventListener('visibilitychange', quitte);

  return {
    /** Comment on peut répondre en ce moment : 'Micro', 'Clavier MIDI' ou les touches à l'écran. */
    get source() {
      return facon.actuelle == 'piano' ? source : '';
    },
    /** Le micro s'est arrêté : appeler `branche()` au prochain geste. */
    get perdu() {
      return perdu;
    },
    /** Notes acceptées à partir de maintenant ; `[]` : ne rien écouter. `octaves` : à n'importe quelle octave. */
    attend(notes, { octaves = false } = {}) {
      attendues = notes;
      octaveLibre = octaves;
      arme(ac?.currentTime ?? 0);
    },
    /** Ouvre ou ferme le micro selon `facon.actuelle`. À appeler depuis un geste. */
    async branche() {
      perdu = false;
      await reveille();
      if (facon.actuelle == 'piano') await brancher(() => vivant && facon.actuelle == 'piano', true);
      else debrancher();
      if (facon.actuelle != 'piano') oreille = null;
      if (vivant) change();
      else debrancher();
    },
    /** L'élève a touché le clavier de l'écran. `sonne` : faire entendre la note. */
    touche(k, sonne = true) {
      if (sonne) this.joue(k, 0.7);
      repond(k, ac?.currentTime ?? 0);
    },
    /** Joue une note sans que le micro la prenne pour une réponse. Rend l'instant où elle finit. */
    joue(k, duree = 1, at = ac?.currentTime ?? 0) {
      if (ac?.state != 'running') {
        reveille()
          .then(() => vivant && this.joue(k, duree))
          .catch(() => {});
        return at + duree;
      }
      joueNote(k, at, duree);
      oreille?.ignore(at - 0.02, at + duree + RESONANCE);
      return at + duree;
    },
    ferme() {
      if (!vivant) return;
      vivant = false;
      document.removeEventListener('visibilitychange', quitte);
      debrancher();
      rends();
    },
  };
}
