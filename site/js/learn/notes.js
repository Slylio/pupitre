// Lecture de notes : elles défilent sans fin sur la portée, on les trouve sur le clavier.
import { creer, icone, memoire, toast } from '../util.js';
import { reglages } from '../etat.js';
import { nomPrecis } from '../clavier.js';
import { ac } from '../son.js';
import { boite, ferme } from '../dialogue.js';
import { choix, choixFacon, montreNiveaux } from './choix.js';
import { Progres } from './progres.js';
import { clavier, ecouteReponses } from './reponse.js';
import {
  Allure,
  blanches,
  claviers,
  Decouverte,
  NIVEAUX,
  nomLu,
  programme,
  REUSSITE,
  Tirage,
  TOUCHE,
  VITESSE,
  VITESSES,
} from './notes-logique.js';
import { cadre, dessineNote, dessinePortee, LARGEUR_CLE, LARGEUR_NOTE, noteSeule } from './portee.js';

// en interlignes
const PAS = 5, // d'une note à la suivante
  SOUFFLE = 2, // en plus entre deux motifs
  BORD = LARGEUR_CLE + 1.6, // une note arrivée là est à la clé
  INTERLIGNE = 36, // px au plus
  TOUCHE_COUCHE = 18, // px : sur un téléphone couché, une deuxième rangée écraserait la portée
  RETARD = 0.3, // s : le micro reconnaît une note un peu après son attaque
  RANGEES = [[], ['Aigu', 'Grave'], ['Aigu', 'Médium', 'Grave']],
  CLES = { sol: 'Clé de sol', fa: 'Clé de fa', deux: 'Les deux clés' },
  PAUSE = '<path d="M8 5v14M16 5v14" />',
  BILAN = '<path d="M5 20v-7M12 20V4M19 20v-11" />',
  A_REVOIR = 0.8;

const reglage = () => ({ cle: 'sol', niveau: 1, vitesse: VITESSE, ...memoire.lire('learn.notes', {}) });
/** Ce qu'on sait d'une note sert à tous les niveaux ; les records sont par clé et par niveau. */
const lisProgres = () => new Progres('lecture');
const record = ({ cle, niveau }, quoi) => `${cle}.${niveau}.${quoi}`;
const duree = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const nom = n => nomLu(n, reglages.noms == 'en');
const calme = matchMedia('(prefers-reduced-motion: reduce)');

export const lectureDeNotes = {
  id: 'notes',
  titre: 'Lecture de notes',
  resume: 'Des notes défilent sur la portée : trouve-les sur le clavier.',
  trace:
    '<path d="M2 7h20M2 12h20M2 17h20" stroke-width="1.3" /><ellipse cx="9" cy="14.5" rx="2.7" ry="2" fill="currentColor" stroke="none" /><path d="M11.7 14V4" />',
  bilan() {
    const r = reglage(),
      serie = lisProgres().meilleur(record(r, 'serie'));
    return serie ? `${CLES[r.cle]}, niveau ${r.niveau} · meilleure série : ${serie}` : '';
  },
  ouvre,
};

function ouvre(zone, outils) {
  const progres = lisProgres();
  let r = reglage(),
    tirage,
    decouverte, // null quand toutes les notes du niveau ont été montrées
    allure,
    serie,
    file = [], // notes à l'écran : {n, x, e, etat} ; etat : '', 'faux', 'juste' ou 'manquee'
    cible = null,
    depuis = 0, // ms : instant où la note est devenue la cible, 0 si on ne la chronomètre pas
    doute = false, // le micro a entendu une fausse note, peut-être à tort
    auDoigt = false,
    pause = false,
    pos = 0, // défilement, en interlignes
    arriere = 0, // mouvement réduit : défilement pas encore montré
    suivantX = 0,
    mesures = {}, // {u: px par interligne, w: largeur en interlignes, cadre}
    touches = [],
    annonce = 0, // ms : instant jusqu'où garder le message affiché
    ouverture = null, // demande du micro en cours
    trame = 0,
    avant = 0;

  // ---------- Écran ----------
  const reglettes = creer('div', { className: 'reglettes' }),
    chiffres = {},
    chiffre = cle => {
      const valeur = creer('b'),
        legende = creer('small');
      chiffres[cle] = (texte, ...sous) => {
        valeur.textContent = texte;
        legende.replaceChildren(...sous.map(textContent => creer('span', { textContent })));
      };
      return creer('span', {}, valeur, legende);
    },
    consigne = creer('p', { className: 'consigne', role: 'status' }),
    fond = creer('div'),
    couloir = creer('div', { className: 'couloir' }),
    motReprise = creer('span', { className: 'b p' }),
    reprise = creer('button', { className: 'reprise', hidden: true, onclick: reprend }, motReprise),
    portee = creer('div', { className: 'zone-portee' }, fond, couloir, reprise),
    zoneTouches = creer('div', { className: 'claviers' }),
    bPause = creer('button', {
      className: 'i',
      'aria-label': 'Pause',
      onclick: () => (pause ? reprend() : arrete()),
    }),
    bBilan = creer('button', { className: 'i', 'aria-label': 'Bilan', onclick: montreBilan }),
    bNiveau = creer('button', { className: 'b niveau', onclick: choisitNiveau }),
    bVitesse = creer('button', { className: 'b vitesse', onclick: choisitVitesse });
  bPause.append(icone(PAUSE));
  bBilan.append(icone(BILAN));
  outils.append(bBilan, bPause);
  reglettes.append(
    choix(
      'Clé',
      [
        ['sol', 'Sol'],
        ['fa', 'Fa'],
        ['deux', 'Les deux'],
      ],
      r.cle,
      cle => change({ cle }),
    ),
    bNiveau,
    choixFacon(() => {
      if (pause) reprend();
      else {
        branche();
        vise();
      }
      invite();
    }),
    bVitesse,
  );
  const bToutes = creer('button', {
      className: 'b toutes',
      textContent: 'Toutes les notes',
      onclick() {
        finitDecouverte();
        change({});
      },
    }),
    zoneChiffres = creer(
      'div',
      { className: 'chiffres' },
      chiffre('vitesse'),
      chiffre('serie'),
      chiffre('endurance'),
      bToutes,
    );
  zone.append(reglettes, zoneChiffres, consigne, portee, zoneTouches);

  /** `ms` : durée pendant laquelle la consigne ordinaire n'efface pas ce message. */
  function dis(texte, ton = '', ms = 0) {
    consigne.textContent = texte;
    consigne.className = 'consigne ' + ton;
    annonce = performance.now() + ms;
  }
  /** La consigne ordinaire ; elle n'efface pas la présentation d'une note neuve. */
  const invite = () =>
    cible.n.neuve ||
    performance.now() < annonce ||
    dis(
      ecoute.source && ecoute.source != 'Touches à l’écran'
        ? 'Joue la note surlignée sur ton piano.'
        : 'Trouve la note surlignée sur le clavier\u00a0; le point marque le do central.',
    );
  const meilleur = quoi => progres.meilleur(record(r, quoi));
  function montreChiffres() {
    const { v, max, rythme, tenue } = allure;
    zoneChiffres.classList.toggle('decouvre', !!decouverte);
    if (decouverte)
      chiffres.vitesse(`${tirage.jeu.length} sur ${tirage.ordre.length}`, 'notes en jeu', 'la note attend');
    else if (v) chiffres.vitesse(v, 'par minute', `max ${max}`);
    else chiffres.vitesse(Math.round(rythme) || '–', 'par minute', 'la note attend');
    chiffres.serie(serie, 'à la suite', `record ${meilleur('serie')}`);
    chiffres.endurance(duree(tenue), 'd’endurance', `record ${duree(meilleur('endurance'))}`);
  }

  // ---------- Partie ----------
  function change(x) {
    r = { ...r, ...x };
    memoire.ecrire('learn.notes', r);
    commence();
    if (pause) reprend();
  }
  function commence() {
    const niveau = programme(r.cle, r.niveau);
    tirage = new Tirage(progres, niveau);
    decouverte = meilleur('decouverte') ? null : new Decouverte(tirage, niveau.entree);
    if (decouverte?.finie) finitDecouverte();
    allure = new Allure(r.vitesse);
    serie = annonce = 0;
    bNiveau.replaceChildren(
      `Niveau ${r.niveau}`,
      creer('span', { className: 'long', textContent: `· ${NIVEAUX[r.niveau - 1].titre}` }),
    );
    montreVitesse();
    for (const f of file) f.e.remove();
    file = [];
    cible = null;
    pos = suivantX = arriere = 0;
    dessine();
    remplit();
    suit();
    invite();
    montreChiffres();
  }
  /** Tout le niveau est en jeu, pour de bon ; le défilement peut venir. */
  function finitDecouverte() {
    progres.record(record(r, 'decouverte'), 1);
    decouverte = null;
    tirage.jeu = tirage.ordre;
    tirage.simple = false;
  }
  function montreVitesse() {
    const texte = r.vitesse ? `Vitesse max\u00a0: ${r.vitesse}` : 'Sans défilement';
    bVitesse.setAttribute('aria-label', texte);
    bVitesse.replaceChildren(
      creer('span', { className: 'long', textContent: texte }),
      creer('span', { className: 'court', textContent: r.vitesse ? `Max ${r.vitesse}` : 'Attente' }),
    );
  }
  /** Portée et clavier à la taille de l'écran. */
  function dessine() {
    const { ordre } = tirage,
      deux = r.cle == 'deux',
      L = claviers(ordre, zone.clientWidth, innerHeight < 500 ? TOUCHE_COUCHE : TOUCHE);
    zoneTouches.dataset.rangees = L.length;
    touches = L.map(([bas, haut]) => clavier(bas, haut, touche));
    zoneTouches.replaceChildren(...touches.map(t => t.element));
    touches.forEach(({ element }, i) => {
      element.style.setProperty('--blanche', 100 / blanches(...L[i]) + '%');
      if (L.length > 1) element.dataset.rangee = RANGEES[L.length - 1][i];
    });
    const [haut, bas] = cadre(ordre, deux),
      u = Math.min(portee.clientHeight / (bas - haut), portee.clientWidth / 22, INTERLIGNE);
    mesures = { u, w: portee.clientWidth / u, cadre: [haut, bas], deux };
    portee.style.setProperty('--u', u + 'px');
    fond.replaceChildren(dessinePortee(deux ? ['sol', 'fa'] : [r.cle], mesures.cadre, mesures.w));
    couloir.style.left = LARGEUR_CLE * u + 'px';
    for (const f of file) {
      const { className } = f.e;
      f.e.remove();
      pose(f, className);
    }
    place();
  }
  /** Là où la note attend. */
  const accueil = () => Math.max(BORD + 3, mesures.w * 0.3);
  function pose(f, classe = '') {
    f.e = creer('div', { className: classe }, noteSeule(f.n, mesures.cadre, nom(f.n), mesures.deux));
    f.e.style.width = LARGEUR_NOTE * mesures.u + 'px';
    f.e.style.height = (mesures.cadre[1] - mesures.cadre[0]) * mesures.u + 'px';
    couloir.append(f.e);
  }
  function remplit() {
    // un élève très rapide peut avoir répondu à toute la file avant qu'elle n'avance
    while (suivantX - pos < mesures.w + PAS || file.every(f => f.etat)) {
      const n = tirage.suivante();
      if (n.groupe && file.length) suivantX += SOUFFLE;
      if (!file.length) suivantX = pos + accueil();
      const f = { n, x: suivantX, etat: '' };
      pose(f, 'lue');
      file.push(f);
      suivantX += PAS;
    }
    place(); // sinon une note neuve reste empilée à gauche tant que rien ne défile
  }
  function place() {
    const { u } = mesures;
    for (const f of file)
      f.e.style.transform = `translate3d(${((f.x - pos - LARGEUR_NOTE / 2 - LARGEUR_CLE) * u).toFixed(2)}px,0,0)`;
  }
  const marque = (k, ...x) => touches.forEach(t => t.marque(k, ...x));

  /** Passe à la première note sans réponse. */
  function suit() {
    cible = file.find(f => !f.etat);
    doute = false;
    cible.e.classList.add('visee');
    if (cible.n.neuve) {
      cible.e.classList.add('neuve');
      montreCible();
      dis(`Nouvelle note\u00a0: ${nom(cible.n)}. Joue la touche bleue.`, 'neuf');
    }
    vise();
  }
  /** Écoute la note cible ; le temps de réponse part de maintenant. */
  function vise() {
    ecoute.attend(pause ? [] : [cible.n.k]);
    depuis = pause ? 0 : performance.now();
  }
  function touche(k) {
    if (pause) return;
    auDoigt = true;
    ecoute.touche(k);
    auDoigt = false;
  }
  /** Première réponse à une note : elle seule est comptée. La découverte n'est pas chronométrée. */
  function compte(juste, ms = 0, confondue = null) {
    progres.repond(cible.n.id, juste, decouverte ? 0 : ms, confondue);
    serie = juste ? serie + 1 : 0;
    const passage = decouverte ? '' : allure.repond(juste, ms);
    if (passage == 'attend') arriere = 0;
    progres.record(record(r, 'serie'), serie);
    progres.record(record(r, 'endurance'), Math.floor(allure.tenue));
    montreChiffres();
    return passage;
  }
  /** Annonce le début du défilement ou la réussite du niveau, sans arrêter la partie. */
  function annoncePassage(passage) {
    if (passage == 'defile') dis('Bien lu. Les notes défilent maintenant, lentement.', 'neuf', 4000);
    if (passage != 'reussi' || !progres.record(record(r, 'reussi'), 1)) return;
    const suivant = NIVEAUX[r.niveau];
    dis(
      `Niveau ${r.niveau} réussi. ` +
        (suivant
          ? `Le suivant, quand tu veux\u00a0: ${suivant.titre}.`
          : 'Pour aller plus loin, monte la vitesse max.'),
      'neuf',
      8000,
    );
  }
  function repond(k, { juste, t }) {
    if (pause || !cible) return;
    const { n } = cible,
      auMicro = !auDoigt && ecoute.source == 'Micro';
    if (juste) {
      const retard = ac ? Math.max(0, (ac.currentTime - t) * 1000) : 0,
        ms = depuis && Math.min(10000, Math.max(1, performance.now() - depuis - retard)),
        passage = cible.etat || n.neuve ? '' : compte(true, ms);
      invite();
      annoncePassage(passage);
      for (const x of touches) x.eteintTout();
      marque(n.k, 'ok', 600, nom(n));
      termine('juste');
      return;
    }
    const joue = nomPrecis(k).replace(/\d/, ''),
      octave = (n.k - k) % 12 == 0;
    // au micro, une première fausse note peut être mal entendue
    if (auMicro && !doute && cible.etat != 'faux') {
      doute = true;
      dis(
        octave
          ? `J’ai entendu un ${joue} d’une autre octave. Rejoue la note.`
          : `J’ai entendu ${joue}. Rejoue la note.`,
      );
      return;
    }
    if (!n.neuve) {
      if (cible.etat != 'faux') {
        cible.etat = 'faux';
        cible.e.classList.add('faux');
        compte(false, 0, k);
      }
      montreCible();
      dis(
        octave
          ? `C’est bien un ${nom(n)}, mais plus ${k < n.k ? 'haut' : 'bas'}. Joue la touche verte.`
          : `C’est ${nom(n)}. Joue la touche verte.`,
      );
    }
    marque(k, 'ko', 1200, joue);
  }
  const montreCible = () => marque(cible.n.k, cible.n.neuve ? 'r' : 'ok', 0, nom(cible.n));
  function termine(etat) {
    const juste = !cible.etat;
    cible.etat = etat;
    cible.e.classList.remove('visee', 'neuve');
    cible.e.classList.add(etat);
    remplit();
    if (decouverte) {
      for (const f of decouverte.apres(cible.n, juste, file)) {
        f.e.remove();
        pose(f, 'lue');
      }
      place();
      if (decouverte.finie) {
        finitDecouverte();
        dis(
          'Tu as découvert toutes les notes.' +
            (r.vitesse ? ' Quand tu les liras bien, elles défileront doucement.' : ''),
          'neuf',
          6000,
        );
      }
      montreChiffres();
    }
    suit();
  }
  /** La note est arrivée à la clé. */
  function manque() {
    const { n } = cible;
    if (!cible.etat) compte(false);
    for (const x of touches) x.eteintTout();
    marque(n.k, 'ok', 1500, nom(n));
    termine('manquee');
    dis(`C’était ${nom(n)}.` + (allure.v ? '' : ' La prochaine note t’attend.'));
  }

  // ---------- Défilement ----------
  function avanceTrame(t) {
    trame = requestAnimationFrame(avanceTrame);
    // une page figée ne fait pas sauter les notes
    const dt = Math.min(0.1, (t - avant) / 1000),
      v = (allure.v / 60) * PAS, // interlignes par seconde
      ancienne = pos;
    avant = t;
    if (allure.v) {
      const s = Math.floor(allure.tenue);
      allure.passe(dt);
      if (Math.floor(allure.tenue) != s) montreChiffres();
      if (calme.matches) {
        arriere += v * dt;
        if (arriere >= PAS) {
          arriere -= PAS;
          pos += PAS;
        }
      } else pos += v * dt;
    }
    // la cible attend à sa place, et ne sort jamais à droite
    const but = cible.x - (allure.v ? Math.max(accueil(), mesures.w * 0.7) : accueil());
    if (but > pos)
      pos = calme.matches || but - pos < 0.02 ? but : pos + (but - pos) * (1 - Math.exp(-dt / 0.12));
    if (pos == ancienne) return;
    remplit();
    while (file[0] != cible && file[0].x - pos < LARGEUR_CLE - 2) file.shift().e.remove();
    place();
    if (allure.v && cible.x - pos < BORD - (ecoute.source == 'Micro' ? Math.min(1.5, v * RETARD) : 0))
      manque();
  }
  /** Ouvre ou ferme le micro, dans le geste en cours ; jamais deux demandes à la fois. */
  function branche() {
    ouverture ??= ecoute
      .branche()
      .catch(e => toast(e.message))
      .finally(() => (ouverture = null));
  }
  function arrete(texte = 'Reprendre') {
    if (!pause) {
      pause = true;
      cancelAnimationFrame(trame);
      vise();
    }
    motReprise.textContent = texte;
    reprise.hidden = false;
    bPause.setAttribute('aria-label', 'Reprendre');
    bPause.setAttribute('aria-pressed', 'true');
  }
  function reprend() {
    if (!pause) return;
    pause = false;
    reprise.hidden = true;
    bPause.setAttribute('aria-label', 'Pause');
    bPause.setAttribute('aria-pressed', 'false');
    // l'appareil a pu couper le son ou le micro : ce geste les rouvre
    branche();
    vise();
    depuis = 0; // la note a pu être lue pendant la pause
    roule();
  }
  function roule() {
    cancelAnimationFrame(trame);
    avant = performance.now();
    trame = requestAnimationFrame(avanceTrame);
  }
  const cache = () => {
    if (document.hidden && !pause) arrete();
  };

  // ---------- Boîtes ----------
  function choisitNiveau() {
    arrete();
    montreNiveaux(
      NIVEAUX,
      r.niveau,
      niveau => change({ niveau }),
      niveau => !!progres.meilleur(record({ ...r, niveau }, 'reussi')),
    );
  }
  function choisitVitesse() {
    arrete();
    boite(
      'Vitesse max',
      'Annuler',
      creer('p', {
        textContent:
          'En notes par minute. Une fois toutes les notes découvertes, le défilement part lentement et gagne une note par minute toutes les douze notes bien lues. Arrivé au max, il y reste.',
      }),
      choix(
        'Vitesse max',
        [...VITESSES.map(v => [v, String(v)]), [0, 'Sans défilement']],
        r.vitesse,
        vitesse => {
          ferme();
          r = { ...r, vitesse };
          memoire.ecrire('learn.notes', r);
          allure.regle(vitesse);
          montreVitesse();
          montreChiffres();
          reprend();
        },
      ),
    );
  }
  function montreBilan() {
    arrete();
    boite('Bilan', 'Fermer', ...bilanDessine(r, progres, tirage));
  }

  const ecoute = ecouteReponses({
    note: repond,
    change() {
      if (ecoute.perdu) arrete('Le micro s’est arrêté. Reprendre');
      else invite();
    },
  });
  // la première mesure vient aussitôt ; ensuite, seulement si la taille change
  let taille = '';
  const veilleur = new ResizeObserver(() => {
    const t = `${zone.clientWidth}x${zone.clientHeight}`;
    if (!zone.clientWidth || t == taille) return;
    taille = t;
    dessine();
    remplit();
    if (cible.etat || cible.n.neuve) montreCible();
  });
  commence();
  veilleur.observe(zone);
  document.addEventListener('visibilitychange', cache);
  branche();
  roule();

  return () => {
    cancelAnimationFrame(trame);
    veilleur.disconnect();
    document.removeEventListener('visibilitychange', cache);
    for (const t of touches) t.eteintTout();
    ecoute.ferme();
  };
}

// ---------- Bilan ----------
/** Les notes du niveau sur leur portée, avec la justesse et le temps de chacune ; les plus fragiles d'abord. */
function bilanDessine(r, progres, { ordre }) {
  const parLigne = innerWidth < 600 ? 6 : 10,
    vues = ordre
      .map(n => ({ n, justesse: progres.justesse([n.id]), ms: progres.donnees.questions[n.id]?.ms }))
      .filter(x => x.justesse != null),
    meilleur = quoi => progres.meilleur(record(r, quoi)),
    p = (textContent, className = '') => creer('p', { textContent, className }),
    lignes = L =>
      ['sol', 'fa'].flatMap(cle => {
        const M = L.filter(x => x.n.cle == cle).sort((a, b) => a.n.degre - b.n.degre || a.n.alt - b.n.alt);
        return Array.from({ length: Math.ceil(M.length / parLigne) }, (_, i) =>
          ligneDeBilan(cle, M.slice(i * parLigne, (i + 1) * parLigne), parLigne),
        );
      }),
    sous = `${CLES[r.cle]}, niveau ${r.niveau}. `,
    but = meilleur('reussi')
      ? 'Niveau réussi.'
      : `Pour réussir ce niveau\u00a0: ${REUSSITE.justes} notes justes sur ${REUSSITE.notes} de suite, en défilement à ${REUSSITE.vitesse} par minute ou plus.`;
  if (!vues.length) return [p(sous + 'Joue quelques notes pour voir ton bilan.'), p(but)];
  const revoir = vues.filter(x => x.justesse < A_REVOIR).sort((a, b) => a.justesse - b.justesse),
    total = Math.round(progres.justesse(vues.map(x => x.n.id)) * 100);
  return [
    p(
      sous +
        `${total} % de notes justes. Records\u00a0: ${meilleur('serie')} à la suite, ${duree(meilleur('endurance'))} d’endurance.`,
    ),
    p(but),
    p(revoir.length ? 'À revoir en premier' : 'Rien à revoir', 'revoir'),
    ...lignes(revoir.slice(0, parLigne)),
    p(`${vues.length} notes lues sur ${ordre.length}, tous niveaux confondus`, 'revoir'),
    ...lignes(vues),
  ];
}
function ligneDeBilan(cle, L, parLigne) {
  const [haut, bas] = cadre(L.map(x => x.n)),
    pas = 4.4,
    largeur = LARGEUR_CLE + parLigne * pas,
    s = dessinePortee([cle], [haut, bas], largeur),
    grille = creer('div', { className: 'mesures' });
  grille.style.setProperty('--n', parLigne);
  L.forEach(({ n, justesse, ms }, i) => {
    const g = dessineNote(n, '', LARGEUR_CLE + (i + 0.6) * pas),
      className = justesse < A_REVOIR ? 'faux' : '';
    if (className) g.classList.add(className);
    s.append(g);
    grille.append(
      creer(
        'span',
        { className },
        creer('b', { textContent: nom(n) }),
        creer('span', { textContent: Math.round(justesse * 100) + ' %' }),
        creer('small', { textContent: ms ? (ms / 1000).toFixed(1).replace('.', ',') + ' s' : '–' }),
      ),
    );
  });
  return creer('div', { className: 'ligne-bilan' }, s, grille);
}
