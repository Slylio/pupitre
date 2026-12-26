// L'exercice « Oreille » : retrouver une note de piano entendue, ou en rejouer plusieurs. Les règles sont dans
// oreille-partie.js, les mélodies dans melodies.js.
import { creer, icone, memoire, toast } from '../util.js';
import { nomPrecis } from '../clavier.js';
import { boite } from '../dialogue.js';
import { ac, fermeJeu, ouvreJeu, pianoCouvre, pianoPret } from '../son.js';
import { choix, choixFacon, montreNiveaux } from './choix.js';
import { clavier, ecouteReponses, facon } from './reponse.js';
import { PALIERS } from './melodies.js';
import { DO, NIVEAUX, Partie, ramene, REPERES } from './oreille-partie.js';

const DEFI = 'Un défi difficile et lent pour un adulte : une minorité y parvient.',
  HAUT = DO + 12, // dernière touche affichée
  TEMPS = 0.75, // s : d'une note à l'autre dans une dictée, soit 80 à la minute
  TEMPS_CORRIGE = 0.5, // s : la même chose dans la correction
  ATTENTE_PIANO = 8000, // ms : au-delà, on commence avec ce qui est chargé
  SILENCE = 0.45, // s : le temps que la note de l'appli s'éteigne dans la pièce avant d'écouter
  COUPURE = 500, // ms : ouvrir le micro coupe parfois le son un court instant
  EFFACE = '<path d="M9 6h11v12H9l-6-6zM12 9.500l5 5M17 9.500l-5 5" />';

/** Le nom de la note, toujours donné ici, même si l'élève les a masqués sur les partitions. */
const nom = k => nomPrecis(k).replace(/-?\d+$/, '') + (k == HAUT ? ' aigu' : ''),
  liste = ids => ids.map(nom).join(', '),
  majuscule = x => x[0].toUpperCase() + x.slice(1),
  pourcent = x => Math.round(x * 100) + ' %';

/** Les réglages choisis. */
function reglage() {
  const r = { niveau: 2, repere: 'do', trois: false, ...memoire.lire('learn.oreille', {}) };
  if (!NIVEAUX[r.niveau - 1]) r.niveau = 2;
  if (!(r.repere in REPERES)) r.repere = 'do';
  return r;
}

function montreBilan(p) {
  const notes = p.parNote(),
    phrases = p.confusions().map(({ id, pour, fois }) => {
      const quoi = `${nom(id)} pour ${nom(pour)}`;
      return fois > 2
        ? `Tu prends souvent ${quoi}.`
        : `Tu as pris ${quoi} ${fois > 1 ? 'deux' : 'une'} fois.`;
    }),
    ou = p.donnee ? 'Dictées sans repère' : p.seul ? 'Sans repère' : `Avec ${nom(p.repere)} comme repère`;
  boite(
    'Bilan',
    'Fermer',
    creer('p', {
      textContent:
        `Niveau ${p.niveau}, ${NIVEAUX[p.niveau - 1].titre}. ` +
        (p.justesse == null
          ? ''
          : `${pourcent(p.justesse)} de réponses justes récemment, ${p.record} à la suite au mieux.`),
    }),
    creer('p', {
      className: 'or-fin',
      textContent: notes.length
        ? `${ou}, tous niveaux confondus, tes dernières réponses note par note :`
        : 'Réponds à quelques questions, ton bilan s’affichera ici.',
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
    ...(p.seul && !p.donnee ? [creer('p', { className: 'or-detail or-fin', textContent: DEFI })] : []),
  );
}

function ouvre(zone, outils) {
  const r = reglage();
  let partie = new Partie(r),
    tour = 0, // change à chaque départ et à chaque arrêt : une attente dépassée ne reprend pas
    pause = true,
    depuis = 0, // instant où la note a été entendue pour la première fois
    aToi = false, // les réponses comptent en ce moment
    parDoigt = false, // la réponse en cours vient de l'écran, pas du micro
    minuterie = 0;

  // ---------- Affichage ----------
  const consigne = creer('p', { className: 'or-consigne', role: 'status' }),
    detail = creer('p', { className: 'or-detail' }),
    bouton = (textContent, className, onclick) => creer('button', { textContent, className, onclick }),
    bReecoute = bouton('Réécouter', 'b p', () => reecoute(partie.sons)),
    bReprend = bouton('Reprendre', 'b p', () => lance()),
    bRepere = bouton('', 'b', () => reecoute([partie.repere])),
    bNotes = bouton('Entendre les notes', 'b', () => presente()),
    bPause = bouton('Pause', 'b', () => arrete('En pause.')),
    bNiveau = bouton('', 'b', () => {
      if (!pause) arrete('En pause.');
      montreNiveaux(
        NIVEAUX,
        r.niveau,
        niveau => change({ niveau }),
        n => partie.acquis(n),
      );
    }),
    bEfface = creer('button', {
      className: 'i',
      'aria-label': 'Effacer la dernière note',
      onclick() {
        partie.efface();
        dessineCases();
        if (aToi) laisseRepondre();
      },
    }),
    cases = creer('div', { className: 'or-cases' }),
    reussite = creer('p', { className: 'or-reussite', hidden: true }),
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
    /** Un choix avec son nom devant. */
    option = (titre, ...x) =>
      creer('div', { className: 'or-option' }, creer('span', { textContent: titre }), choix(titre, ...x));
  /** Téléphone : les réglages tiennent sur une ligne, et s'ouvrent au toucher. */
  const bReglages = creer('button', {
      className: 'b or-resume',
      'aria-expanded': 'false',
      onclick: () => ouvreReglages(!reglages.classList.contains('ouvert')),
    }),
    reglages = creer('div', { className: 'or-reglages' });
  function ouvreReglages(oui) {
    reglages.classList.toggle('ouvert', oui);
    bReglages.setAttribute('aria-expanded', String(oui));
  }
  bEfface.append(icone(EFFACE));

  function dit(texte, classe = '') {
    consigne.textContent = texte;
    consigne.className = 'or-consigne ' + classe;
  }
  const marque = (k, classe) =>
    // « do » suffit pour do aigu : on voit la touche
    touches.marque(k < DO || k > HAUT ? ramene(k) : k, classe, 0, nom(k % 12));
  /** Avant la réponse, seules les notes déjà données sont montrées. */
  function clavierNeutre() {
    touches.eteintTout();
    if (!partie.seul) marque(partie.repere, 'r');
    if (partie.donnee && partie.etat == 'question') marque(partie.suite[0], 'r');
  }
  /** Les notes de la dictée. `verdict` : juste ou faux pour chacune, à la fin. `sonne` : celle que l'on entend. */
  function dessineCases(verdict = null, sonne = -1) {
    const { dictee, suite, joues, longueur } = partie;
    cases.hidden = !dictee;
    if (!dictee) return;
    const court = partie.libre || auPiano() ? k => nom(k % 12) : nom;
    bEfface.disabled = pause || !!verdict || !joues.length || partie.etat != 'question';
    cases.replaceChildren(
      ...Array.from({ length: longueur }, (_, i) => {
        const donnee = !i && partie.donnee && !joues.length && suite.length,
          classe = [
            verdict && (verdict[i] ? 'ok' : 'ko'),
            donnee && 'donnee',
            !verdict && !pause && i == joues.length && 'ici',
            i == sonne && 'sonne',
          ];
        return creer(
          'span',
          { className: classe.filter(Boolean).join(' ') },
          creer('b', { textContent: i < joues.length ? court(joues[i]) : donnee ? court(suite[0]) : '' }),
          creer('small', { textContent: verdict && !verdict[i] ? court(suite[i]) : '' }),
        );
      }),
      bEfface,
    );
  }
  function dessine() {
    serie.textContent = partie.serie;
    record.textContent = partie.record;
    justesse.textContent = partie.justesse == null ? '–' : pourcent(partie.justesse);
    detail.textContent = partie.dictee
      ? (partie.donnee ? 'Sans repère, la première note est donnée. ' : '') +
        (partie.bloc.palier == PALIERS.length - 1
          ? 'Tous les intervalles sont en jeu.'
          : `Intervalles : ${partie.intervalles.join(', ')}.`) +
        (auMicro() ? ' Si une case reste vide, rejoue la note.' : '')
      : partie.seul
        ? DEFI
        : 'Notes en jeu : ' + liste(partie.notes);
    detail.className = 'or-detail' + (partie.seul ? ' or-defi' : '');
    bNiveau.replaceChildren(
      `Niveau ${r.niveau}`,
      creer('span', { className: 'or-titre', textContent: '· ' + NIVEAUX[r.niveau - 1].titre }),
    );
    bReglages.textContent =
      (partie.seul ? 'Sans repère' : `Repère ${nom(partie.repere)}`) +
      (r.trois ? ' · 3 octaves' : ' · 1 octave') +
      (facon.actuelle == 'piano' ? ' · mon piano' : ' · à l’écran');
    if (!partie.seul) bRepere.textContent = 'Réentendre ' + nom(partie.repere);
  }
  function montrePause() {
    bReprend.hidden = !pause;
    bReecoute.hidden = bPause.hidden = bNotes.hidden = pause;
    bRepere.hidden = pause || partie.seul;
    dessineCases();
  }
  /** Le niveau vient d'être réussi : le suivant est proposé, sans rien interrompre. */
  function felicite() {
    const suivant = r.niveau + 1;
    reussite.replaceChildren(
      ...(NIVEAUX[suivant - 1]
        ? ['Niveau réussi !', bouton(`Passer au niveau ${suivant}`, 'b', () => change({ niveau: suivant }))]
        : ['Niveau réussi ! Essaie-le avec un autre repère.']),
    );
    reussite.hidden = false;
    detail.hidden = true;
  }
  /** Réécouter n'a de sens que pendant une question. */
  const permetReecoute = oui => (bReecoute.disabled = bRepere.disabled = bNotes.disabled = !oui);

  // ---------- Son ----------
  const auMicro = () => reponses.source == 'Micro',
    auPiano = () => auMicro() || reponses.source == 'Clavier MIDI',
    /** Attend `s` secondes. Un arrêt entre-temps annule la suite. */
    dort = s => new Promise(ok => (minuterie = setTimeout(ok, s * 1000))),
    calme = () => dort(SILENCE + (ac.outputLatency || 0));
  function nEcoutePlus() {
    clearTimeout(minuterie);
    aToi = false;
    reponses.attend([]);
  }
  /** Coupe la note en cours et tout ce qui devait suivre. */
  function coupe() {
    nEcoutePlus();
    fermeJeu();
  }
  function reprend() {
    coupe();
    if (ac?.state == 'running') ouvreJeu();
  }
  async function joue(k, duree, silence = 0) {
    reponses.joue(k, duree);
    await dort(duree + silence);
  }
  function laisseRepondre() {
    aToi = true;
    reponses.attend([partie.id], { octaves: partie.libre || auPiano() });
  }

  /** Fait entendre `sons`, puis laisse répondre. Le micro n'écoute qu'une fois le son éteint. */
  async function pose(sons) {
    const dernier = (sons.length - 1) * TEMPS,
      duree = sons.length > 1 ? TEMPS : 1.3,
      debut = ac.currentTime + 0.03;
    permetReecoute(true);
    if (auMicro()) dit('Écoute sans jouer…');
    else if (dernier) dit('Écoute la suite…');
    // toutes prévues d'avance : le tempo ne dépend pas des minuteries de la page
    sons.forEach((k, i) => reponses.joue(k, duree, debut + i * TEMPS));
    if (!auMicro()) {
      if (dernier) await dort(dernier + 0.25);
      depuis ||= ac.currentTime;
      laisseRepondre();
      dit(invite());
      return;
    }
    await dort(dernier + duree);
    await calme();
    depuis = ac.currentTime;
    laisseRepondre();
    dit(invite(), 'or-atoi');
  }
  function invite() {
    if (partie.etat == 'retrouve') return `${auPiano() ? 'À toi : joue' : 'Retrouve'} ${nom(partie.id)}.`;
    if (!partie.dictee) return auPiano() ? 'À toi : joue cette note.' : 'Quelle est cette note ?';
    const debut = partie.donnee ? `, à partir de ${nom(partie.suite[0])}` : '';
    return `${auPiano() ? 'À toi : rejoue' : 'Rejoue'} la suite${debut}.`;
  }
  function reecoute(sons) {
    reprend();
    pose(sons);
  }

  // ---------- Déroulé ----------
  /** À la demande : les notes du niveau, nommées et montrées, puis la question en cours. */
  async function presente() {
    reprend();
    permetReecoute(false);
    for (const id of partie.notes) {
      touches.eteintTout();
      marque(id, 'ok');
      dit(majuscule(nom(id)));
      await joue(id, 0.6, 0.05);
    }
    await dort(0.3);
    if (partie.etat == 'retrouve') return retrouve();
    await demande();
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
    await dort(0.8);
  }
  /** Fait entendre la question en cours : le repère d'abord, s'il y en a un. */
  async function demande() {
    clavierNeutre();
    dessineCases();
    permetReecoute(false);
    if (!partie.seul) {
      dit(`Écoute ${nom(partie.repere)}, puis la ${partie.dictee ? 'suite' : 'note à trouver'}.`);
      await joue(partie.repere, 0.65, partie.dictee ? 0.35 : 0.1);
    } else if (!partie.dictee) await brouille();
    await pose(partie.sons);
  }
  async function suivante() {
    partie.suivante();
    depuis = 0;
    dessine();
    await demande();
  }
  /** Compare la note choisie à la bonne, puis demande de retrouver la bonne. */
  async function corrige(choisie) {
    const affichee = partie.libre || auPiano() ? ramene(choisie) : choisie;
    reprend();
    permetReecoute(false);
    touches.eteintTout();
    marque(affichee, 'ko');
    dit(`Tu as choisi ${nom(affichee)}…`, 'or-faux');
    await joue(affichee + partie.octave, 0.75, 0.05); // dans la même octave que la bonne, pour les comparer
    marque(partie.id, 'ok');
    dit(`… et c’était ${nom(partie.id)}.`, 'or-juste');
    await joue(partie.sons[0], 1, 0.05);
    await retrouve();
  }
  async function retrouve() {
    marque(partie.id, 'ok');
    permetReecoute(true);
    if (auMicro()) await calme();
    laisseRepondre();
    dit(invite(), auMicro() ? 'or-atoi' : '');
  }
  async function bravo(k) {
    reprend();
    permetReecoute(false);
    touches.eteintTout();
    marque(partie.id, 'ok');
    dit(`Oui, ${nom(partie.id)} !`, 'or-juste');
    fete();
    // sur un vrai piano, la note vient déjà de sonner
    if (parDoigt) reponses.joue(k, 0.6);
    await dort(auPiano() ? 1.1 : 0.8);
    await suivante();
  }
  function fete() {
    dessine();
    if (partie.nouveau == 'niveau') felicite();
    partie.nouveau = '';
  }
  /** La dictée est complète : verdict, et s'il le faut la réponse puis la bonne suite. */
  async function rendDictee(juste) {
    const { verdict, nouveau } = partie;
    nEcoutePlus();
    permetReecoute(false);
    dessineCases();
    await dort(auPiano() ? 0.8 : 0.5); // la dernière note de l'élève sonne
    dessineCases(verdict);
    fete();
    if (juste) {
      const plus = nouveau == 'plus';
      dit(plus ? `Juste ! En plus : ${partie.intervalles.at(-1)}.` : 'Juste !', 'or-juste');
      await dort(plus ? 1.8 : 0.8);
    } else {
      reprend();
      dit('Ta réponse…', 'or-faux');
      await rejoue(partie.joues, verdict);
      await dort(0.25);
      dit('… et la bonne suite.', 'or-juste');
      await rejoue(partie.suite, verdict, true);
      await dort(0.4);
    }
    await suivante();
  }
  async function rejoue(notes, verdict, bonne = false) {
    for (const [i, k] of notes.entries()) {
      touches.eteintTout();
      marque(k, bonne || verdict[i] ? 'ok' : 'ko');
      dessineCases(verdict, i);
      await joue(k + partie.octave, TEMPS_CORRIGE);
    }
  }
  const reponses = ecouteReponses({
    note(k, { t }) {
      if (pause) return;
      const micro = !parDoigt && auMicro(),
        etat = partie.repond(k, { piano: !parDoigt && auPiano(), micro, t, ms: 1000 * (t - depuis) });
      if (partie.dictee) {
        if (parDoigt && etat) reponses.joue(k, 0.5);
        if (etat == 'juste' || etat == 'faux') return void rendDictee(etat == 'juste');
        if (!etat) return;
        if (etat == 'doute') {
          dit(
            `J’ai entendu ${partie.joues.map(k => nom(k % 12)).join(', ')}. Rejoue toute la suite.`,
            'or-atoi',
          );
          partie.joues = [];
        }
        dessineCases();
        laisseRepondre();
      } else if (etat == 'juste' || etat == 'retrouvee') bravo(k);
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
    ouvreReglages(false);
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
    dessine(); // la source des réponses est maintenant connue
    if (partie.etat == 'question') return demande();
    if (partie.etat == 'retrouve') return retrouve();
    await suivante();
  }
  function change(quoi) {
    Object.assign(r, quoi);
    memoire.ecrire('learn.oreille', r);
    partie = new Partie(r);
    reussite.hidden = true;
    detail.hidden = false;
    lance();
  }
  const surveille = () =>
    setTimeout(() => !pause && ac.state != 'running' && arrete('Le son s’est interrompu.'), COUPURE);
  const cache = () => document.hidden && !pause && arrete('En pause.');
  document.addEventListener('visibilitychange', cache);

  outils.append(
    bNiveau,
    bPause,
    bouton('Bilan', 'b', () => {
      if (!pause) arrete('En pause.');
      montreBilan(partie);
    }),
  );
  reglages.append(
    option(
      'Repère',
      [
        ['do', majuscule(nom(REPERES.do))],
        ['la', majuscule(nom(REPERES.la))],
        ['aucun', 'Aucun'],
      ],
      r.repere,
      repere => change({ repere }),
    ),
    option(
      'Octaves',
      [
        [false, 'Une'],
        [true, 'Trois'],
      ],
      r.trois,
      trois => change({ trois }),
    ),
    choixFacon(lance),
  );
  zone.append(
    bReglages,
    reglages,
    creer(
      'div',
      { className: 'or-milieu' },
      creer('div', { className: 'or-chiffres' }, eSerie, eRecord, eJustesse),
      consigne,
      cases,
      detail,
      reussite,
      creer('div', { className: 'or-boutons' }, bReecoute, bRepere, bNotes, bReprend),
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
  resume: 'Écoute une note de piano et retrouve-la, puis rejoue de courtes mélodies.',
  trace:
    '<path d="M7 10a5.500 5.500 0 0 1 11 0c0 4-4 4.500-4 8a3 3 0 0 1-5.500 1.700" /><path d="M10 10.500a2.500 2.500 0 0 1 5 0c0 1.800-2 2-2 3.500" />',
  bilan() {
    const p = new Partie(reglage());
    return p.justesse == null
      ? ''
      : `Niveau ${p.niveau} : ${pourcent(p.justesse)} de réponses justes récemment`;
  },
  ouvre,
};
