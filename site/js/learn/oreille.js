// L'exercice « Oreille » : on entend une note de piano, il faut la retrouver. Les règles sont dans oreille-partie.js.
import { creer, memoire, toast } from '../util.js';
import { nomPrecis } from '../clavier.js';
import { boite } from '../dialogue.js';
import { ac, fermeJeu, ouvreJeu, pianoCouvre, pianoPret } from '../son.js';
import { choix, choixFacon } from './choix.js';
import { clavier, ecouteReponses, facon } from './reponse.js';
import { DO, Partie, ramene } from './oreille-partie.js';

const DEFI = 'Un défi difficile et lent pour un adulte : une minorité y parvient.',
  HAUT = DO + 12, // dernière touche affichée
  ATTENTE_PIANO = 8000, // ms : au-delà, on commence avec ce qui est chargé
  SILENCE = 0.45, // s : le temps que la note de l'appli s'éteigne dans la pièce avant d'écouter
  COUPURE = 500; // ms : ouvrir le micro coupe parfois le son un court instant

/** Le nom de la note, toujours donné ici, même si l'élève les a masqués sur les partitions. */
const nom = k => nomPrecis(k).replace(/-?\d+$/, '') + (k == HAUT ? ' aigu' : ''),
  liste = ids => ids.map(nom).join(', '),
  pourcent = x => Math.round(x * 100) + ' %';

const reglage = {
  get seul() {
    return memoire.lire('oreille.seul', false);
  },
  get octaves() {
    return memoire.lire('oreille.octaves', false);
  },
  get mode() {
    return this.seul ? 'absolu' : this.octaves ? 'octaves' : 'repere';
  },
};

function montreBilan(p) {
  const notes = p.parNote(),
    phrases = p.confusions().map(({ id, pour, fois }) => {
      const quoi = `${nom(id)} pour ${nom(pour)}`;
      return fois > 2
        ? `Tu prends souvent ${quoi}.`
        : `Tu as pris ${quoi} ${fois > 1 ? 'deux' : 'une'} fois.`;
    });
  boite(
    p.seul ? 'Bilan sans repère' : p.libre ? 'Bilan, toutes les octaves' : 'Bilan avec repère',
    'Fermer',
    creer('p', {
      textContent: notes.length
        ? 'Tes dernières réponses, note par note.'
        : 'Réponds à quelques notes, ton bilan s’affichera ici.',
    }),
    creer(
      'ul',
      { className: 'or-notes' },
      ...notes.map(({ id, justes, vues }) => {
        const jauge = creer('i');
        jauge.style.width = (100 * justes) / vues + '%';
        return creer(
          'li',
          {},
          creer('b', { textContent: nom(id) }),
          creer('span', { className: 'bar' }, jauge),
          creer('span', { textContent: `${justes} sur ${vues}` }),
        );
      }),
    ),
    ...phrases.map(textContent => creer('p', { className: 'or-confusion', textContent })),
    ...(p.seul ? [creer('p', { className: 'or-detail or-fin', textContent: DEFI })] : []),
  );
}

function ouvre(zone, outils) {
  let partie = new Partie(reglage.mode),
    tour = 0, // change à chaque départ et à chaque arrêt : une attente dépassée ne reprend pas
    pause = true,
    depuis = 0, // instant où la note a été entendue pour la première fois
    neuve = null, // note ouverte mais pas encore présentée
    parDoigt = false, // la réponse en cours vient de l'écran, pas du micro
    minuterie = 0;

  // ---------- Affichage ----------
  const consigne = creer('p', { className: 'or-consigne', role: 'status' }),
    detail = creer('p', { className: 'or-detail' }),
    bouton = (textContent, className, onclick) => creer('button', { textContent, className, onclick }),
    bReecoute = bouton('Réécouter', 'b p', () => reecoute(partie.k)),
    bReprend = bouton('Reprendre', 'b p', () => lance()),
    bDo = bouton('Réentendre do', 'b', () => reecoute(DO)),
    bPause = bouton('Pause', 'b', () => arrete('En pause.')),
    chiffre = titre => {
      const b = creer('b');
      return [b, creer('span', {}, b, titre)];
    },
    [serie, eSerie] = chiffre('Série'),
    [record, eRecord] = chiffre('Record'),
    [justesse, eJustesse] = chiffre('Justesse récente'),
    touches = clavier(DO, HAUT, k => {
      parDoigt = true;
      reponses.touche(k, false); // le son dépend de la réponse
      parDoigt = false;
    }),
    octaves = choix(
      'Octaves',
      [
        [false, 'Une octave'],
        [true, 'Toutes les octaves'],
      ],
      reglage.octaves,
      v => change('oreille.octaves', v),
    ),
    modes = choix(
      'Exercice',
      [
        [false, 'Avec repère'],
        [true, 'Sans repère'],
      ],
      reglage.seul,
      v => change('oreille.seul', v),
    );

  function dit(texte, classe = '') {
    consigne.textContent = texte;
    consigne.className = 'or-consigne ' + classe;
  }
  const marque = (k, classe) => touches.marque(k, classe, 0, nom(k % 12)); // « do » suffit pour do aigu : on voit la touche
  /** Avant la réponse, seul do est montré, et seulement s'il sert de repère. */
  function clavierNeutre() {
    touches.eteintTout();
    if (!partie.seul) marque(DO, 'r');
  }
  function dessine() {
    serie.textContent = partie.serie;
    record.textContent = partie.record;
    justesse.textContent = partie.justesse == null ? '–' : pourcent(partie.justesse);
    detail.textContent = partie.seul
      ? `${DEFI} Notes en jeu : ${liste(partie.notes)}`
      : 'Notes en jeu : ' + liste(partie.notes);
    detail.className = 'or-detail' + (partie.seul ? ' or-defi' : '');
    octaves.hidden = partie.seul;
  }
  function montrePause() {
    bReprend.hidden = !pause;
    bReecoute.hidden = bPause.hidden = pause;
    bDo.hidden = pause || partie.seul;
  }
  /** Réécouter n'a de sens que pendant une question. */
  const permetReecoute = oui => (bReecoute.disabled = bDo.disabled = !oui);

  // ---------- Son ----------
  const auMicro = () => reponses.source == 'Micro',
    auPiano = () => auMicro() || reponses.source == 'Clavier MIDI',
    /** Attend `s` secondes. Un arrêt entre-temps annule la suite. */
    dort = s => new Promise(ok => (minuterie = setTimeout(ok, s * 1000)));
  /** Coupe la note en cours et tout ce qui devait suivre. */
  function coupe() {
    clearTimeout(minuterie);
    fermeJeu();
    reponses.attend([]);
  }
  function reprend() {
    coupe();
    if (ac?.state == 'running') ouvreJeu();
  }
  async function joue(k, duree, silence = 0) {
    reponses.joue(k, duree);
    await dort(duree + silence);
  }

  /** Fait entendre `k`, puis laisse répondre. Le micro n'écoute qu'une fois la note éteinte. */
  async function poseNote(k) {
    permetReecoute(true);
    if (!auMicro()) laisseRepondre();
    dit(auMicro() ? 'Écoute sans jouer…' : invite());
    if (k == partie.k) depuis ||= ac.currentTime;
    await joue(k, 1.3, SILENCE + (ac.outputLatency || 0));
    if (!auMicro()) return;
    depuis = ac.currentTime;
    laisseRepondre();
    dit(invite(), 'or-atoi');
  }
  const laisseRepondre = () => reponses.attend([partie.id], { octaves: partie.libre || auPiano() });
  const invite = () =>
    partie.etat == 'retrouve'
      ? `${auPiano() ? 'À toi : joue' : 'Retrouve'} ${nom(partie.id)}.`
      : auPiano()
        ? 'À toi : joue cette note.'
        : 'Quelle est cette note ?';
  function reecoute(k) {
    reprend();
    poseNote(k);
  }

  // ---------- Déroulé ----------
  async function presente(ids, texte) {
    permetReecoute(false);
    dit(texte);
    for (const id of ids) {
      clavierNeutre();
      marque(id, 'ok');
      await joue(id, 1, 0.25);
    }
    clavierNeutre();
    await dort(0.5);
  }
  /** Les douze notes une fois chacune, vite et dans le désordre : aucune ne reste en tête. */
  async function brouille() {
    permetReecoute(false);
    dit('Quelques notes au hasard, pour oublier la précédente…');
    const L = Array.from({ length: 12 }, (_, i) => DO - 12 + i + 12 * Math.floor(Math.random() * 3));
    for (let i = 11; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [L[i], L[j]] = [L[j], L[i]];
    }
    for (const k of L) await joue(k, 0.09);
    await dort(1);
  }
  /** Fait entendre la question en cours : do d'abord s'il sert de repère. */
  async function demande() {
    clavierNeutre();
    if (partie.seul) await brouille();
    else {
      permetReecoute(false);
      dit('Écoute do, puis la note à trouver.');
      await joue(DO, 0.9, 0.2);
    }
    await poseNote(partie.k);
  }
  async function suivante() {
    partie.suivante();
    depuis = 0;
    await demande();
  }
  /** Compare la note choisie à la bonne, puis demande de retrouver la bonne. */
  async function corrige(choisie) {
    const affichee = partie.libre || auPiano() ? ramene(choisie) : choisie,
      ecart = partie.k - partie.id; // les deux dans la même octave, pour les comparer
    reprend();
    permetReecoute(false);
    touches.eteintTout();
    marque(affichee, 'ko');
    dit(`Tu as choisi ${nom(affichee)}…`, 'or-faux');
    await joue(affichee + ecart, 1, 0.15);
    marque(partie.id, 'ok');
    dit(`… et c’était ${nom(partie.id)}.`, 'or-juste');
    await joue(partie.k, 1.3, 0.2);
    await retrouve();
  }
  async function retrouve() {
    marque(partie.id, 'ok');
    permetReecoute(true);
    if (auMicro()) await dort(SILENCE + (ac.outputLatency || 0));
    laisseRepondre();
    dit(invite(), auMicro() ? 'or-atoi' : '');
  }
  async function bravo(k) {
    reprend();
    permetReecoute(false);
    touches.eteintTout();
    marque(partie.id, 'ok');
    dit(`Oui, ${nom(partie.id)} !`, 'or-juste');
    dessine();
    // sur un vrai piano, la note vient déjà de sonner
    if (parDoigt) reponses.joue(k, 0.8);
    await dort(auPiano() ? 1.6 : 1.2);
    neuve ??= partie.avance();
    await poursuit();
  }
  /** Présente ce qui est nouveau, puis pose la question suivante. */
  async function poursuit() {
    dessine();
    if (neuve) await presente(partie.seul ? [neuve] : [DO, neuve], `Nouvelle note : ${nom(neuve)}.`);
    else if (!partie.commencee) await presente(partie.notes, `Voici ${liste(partie.notes)}.`);
    neuve = null;
    await suivante();
  }
  const reponses = ecouteReponses({
    note(k, { t }) {
      if (pause) return;
      const micro = !parDoigt && auMicro(),
        etat = partie.repond(k, { piano: !parDoigt && auPiano(), micro, t, ms: 1000 * (t - depuis) });
      if (etat == 'juste' || etat == 'retrouvee') bravo(k);
      else if (etat == 'faux') {
        dessine();
        corrige(k);
      } else if (etat == 'doute') dit('Pas sûr d’avoir bien entendu : rejoue ta note.', 'or-atoi');
      else if (etat == 'encore' && parDoigt) {
        reponses.joue(k, 0.6);
        touches.marque(k, 'ko', 500, nom(k));
      }
    },
    change() {
      if (reponses.perdu && !pause) arrete('Le micro s’est arrêté.');
    },
  });

  // ---------- Départ, pause, reprise ----------
  function arrete(texte) {
    tour++;
    pause = true;
    coupe();
    permetReecoute(false);
    touches.eteintTout();
    dit(texte);
    montrePause();
  }
  /** Commence ou reprend la question en cours. Toujours depuis un geste : iOS l'exige pour le son et le micro. */
  async function lance() {
    const moi = ++tour;
    pause = false;
    coupe();
    clavierNeutre();
    dessine();
    permetReecoute(false);
    montrePause();
    dit(facon.actuelle == 'piano' ? 'Autorise le micro si on te le demande…' : 'Un instant…');
    try {
      await reponses.branche();
    } catch (e) {
      if (moi == tour) arrete(e.message);
      return;
    }
    if (moi != tour) return;
    if (!pianoCouvre(DO - 12, HAUT + 11)) {
      dit('Le piano se charge…');
      await Promise.race([pianoPret, new Promise(ok => setTimeout(ok, ATTENTE_PIANO))]);
      if (moi != tour) return;
      if (!pianoCouvre(DO - 12, HAUT + 11))
        toast('Le son du piano n’a pas pu être chargé : un son plus simple le remplace.');
    }
    ac.removeEventListener('statechange', surveille);
    ac.addEventListener('statechange', surveille);
    if (ac.state != 'running') await dort(COUPURE / 1000);
    if (ac.state != 'running') return arrete('Le son s’est interrompu.');
    reprend();
    depuis = 0;
    if (partie.etat == 'question') return demande();
    if (partie.etat == 'retrouve') return retrouve();
    await poursuit();
  }
  function change(cle, valeur) {
    memoire.ecrire(cle, valeur);
    partie = new Partie(reglage.mode);
    neuve = null;
    lance();
  }
  const surveille = () =>
    setTimeout(() => !pause && ac.state != 'running' && arrete('Le son s’est interrompu.'), COUPURE);
  const cache = () => document.hidden && !pause && arrete('En pause.');
  document.addEventListener('visibilitychange', cache);

  outils.append(
    bPause,
    bouton('Bilan', 'b', () => {
      if (!pause) arrete('En pause.');
      montreBilan(partie);
    }),
  );
  zone.append(
    creer('div', { className: 'or-reglages' }, modes, octaves, choixFacon(lance)),
    creer(
      'div',
      { className: 'or-milieu' },
      creer('div', { className: 'or-chiffres' }, eSerie, eRecord, eJustesse),
      consigne,
      detail,
      creer('div', { className: 'or-boutons' }, bReecoute, bDo, bReprend),
    ),
    touches.element,
  );
  lance();

  return () => {
    tour++;
    pause = true;
    coupe();
    ac?.removeEventListener('statechange', surveille);
    document.removeEventListener('visibilitychange', cache);
    reponses.ferme();
  };
}

export const oreille = {
  id: 'oreille',
  titre: 'Oreille',
  resume: 'Écoute une note de piano et retrouve-la.',
  trace:
    '<path d="M7 10a5.500 5.500 0 0 1 11 0c0 4-4 4.500-4 8a3 3 0 0 1-5.500 1.700" /><path d="M10 10.500a2.500 2.500 0 0 1 5 0c0 1.800-2 2-2 3.500" />',
  bilan() {
    const p = new Partie(reglage.mode);
    if (!p.commencee) return '';
    const n = `${p.notes.length} notes en jeu`;
    return p.justesse == null ? n : `${n}, ${pourcent(p.justesse)} de réponses justes récemment`;
  },
  ouvre,
};
