// Lecture de notes : elles défilent sans fin sur la portée, on les trouve sur le clavier.
import { creer, icone, memoire, toast } from '../util.js';
import { reglages } from '../etat.js';
import { nomPrecis } from '../clavier.js';
import { ac } from '../son.js';
import { boite, ferme as fermeBoite } from '../dialogue.js';
import { choix, choixFacon } from './choix.js';
import { Progres } from './progres.js';
import { clavier, ecouteReponses } from './reponse.js';
import { Allure, blanches, claviers, NIVEAUX, nomLu, programme, Tirage } from './notes-logique.js';
import { cadre, dessineNote, dessinePortee, LARGEUR_CLE, LARGEUR_NOTE, noteSeule } from './portee.js';

// en interlignes
const PAS = 5, // d'une note à la suivante
  SOUFFLE = 2, // en plus entre deux motifs
  BORD = LARGEUR_CLE + 1.6, // une note arrivée là est à la clé
  INTERLIGNE = 36, // px au plus
  RETARD = 0.3, // s : le micro reconnaît une note un peu après son attaque
  TELEPHONE = 600, // px : largeur en dessous de laquelle les notes extrêmes sont laissées de côté
  COUCHE = 500, // px : de même pour la hauteur
  CLES = { sol: 'Clé de sol', fa: 'Clé de fa', deux: 'Les deux clés' },
  PAUSE = '<path d="M8 5v14M16 5v14" />',
  BILAN = '<path d="M5 20v-7M12 20V4M19 20v-11" />',
  A_REVOIR = 0.8;

const reglage = () => ({ cle: 'sol', niveau: 1, ...memoire.lire('learn.notes', {}) });
const progresDe = ({ cle, niveau }) => new Progres(`notes.${cle}.${niveau}`);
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
      record = progresDe(r).meilleur('serie');
    return record ? `${CLES[r.cle]}, niveau ${r.niveau} · meilleure série : ${record}` : '';
  },
  ouvre,
};

function ouvre(zone, outils) {
  let r = reglage(),
    progres,
    tirage,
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
    petit = false,
    ouverture = null, // demande du micro en cours
    trame = 0,
    avant = 0;
  const estPetit = () => zone.clientWidth < TELEPHONE || innerHeight < COUCHE;
  const presentees = new Set(); // notes montrées avant d'être demandées

  // ---------- Écran ----------
  const reglettes = creer('div', { className: 'reglettes' }),
    chiffres = {},
    chiffre = (cle, texte) =>
      creer(
        'span',
        {},
        (chiffres[cle] = creer('b', { textContent: '–' })),
        creer('small', { textContent: texte }),
      ),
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
    bNiveau = creer('button', { className: 'b niveau', onclick: choisitNiveau });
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
  );
  zone.append(
    reglettes,
    creer(
      'div',
      { className: 'chiffres' },
      chiffre('vitesse', 'notes par minute'),
      chiffre('serie', 'à la suite'),
      chiffre('record', 'record'),
    ),
    consigne,
    portee,
    zoneTouches,
  );

  const dis = (texte, ton = '') => {
    consigne.textContent = texte;
    consigne.className = 'consigne ' + ton;
  };
  /** La consigne ordinaire ; elle n'efface pas la présentation d'une nouvelle note. */
  const invite = () =>
    cible.montree ||
    dis(
      ecoute.source && ecoute.source != 'Touches à l’écran'
        ? 'Joue la note surlignée sur ton piano.'
        : 'Trouve la note surlignée sur le clavier\u00a0; le point marque le do central.',
    );
  function montreChiffres() {
    chiffres.vitesse.textContent = allure.montree || '–';
    chiffres.serie.textContent = serie;
    chiffres.record.textContent = progres.meilleur('serie');
  }

  // ---------- Partie ----------
  function change(x) {
    r = { ...r, ...x };
    memoire.ecrire('learn.notes', r);
    commence();
    if (pause) reprend();
  }
  function commence() {
    const p = programme(r.cle, r.niveau, (petit = estPetit()));
    progres = progresDe(r);
    tirage = new Tirage(progres, p);
    allure = new Allure();
    serie = 0;
    bNiveau.textContent = `Niveau ${r.niveau}` + (petit ? '' : ` · ${NIVEAUX[r.niveau - 1].titre}`);
    dessine();
    for (const f of file) f.e.remove();
    file = [];
    cible = null;
    pos = suivantX = arriere = 0;
    remplit();
    suit();
    invite();
    montreChiffres();
  }
  /** Portée et clavier à la taille de l'écran. */
  function dessine() {
    const { ordre } = tirage,
      deux = r.cle == 'deux',
      L = claviers(ordre, zone.clientWidth);
    zoneTouches.classList.toggle('double', L.length > 1);
    touches = L.map(([bas, haut]) => clavier(bas, haut, touche));
    zoneTouches.replaceChildren(...touches.map(t => t.element));
    touches.forEach(({ element }, i) => {
      element.style.setProperty('--blanche', 100 / blanches(...L[i]) + '%');
      if (L.length > 1) element.dataset.cle = [CLES.sol, CLES.fa][i];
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
    while (suivantX - pos < mesures.w + PAS) {
      const n = tirage.suivante();
      if (n.groupe && tirage.motifs && file.length) suivantX += SOUFFLE;
      if (!file.length) suivantX = pos + accueil();
      const f = { n, x: suivantX, etat: '' };
      pose(f, 'lue');
      file.push(f);
      suivantX += PAS;
    }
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
    const { n } = cible,
      neuve = !progres.donnees.questions[n.id]?.total && !presentees.has(n.id);
    presentees.add(n.id);
    cible.montree = neuve;
    cible.e.classList.add('visee');
    if (neuve) {
      cible.e.classList.add('neuve');
      marque(n.k, 'r', 0, nom(n));
      dis(`Nouvelle note : ${nom(n)}. Joue la touche bleue.`, 'neuf');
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
  /** Première réponse à une note : elle seule est comptée. */
  function compte(juste, ms = 0, confondue = null) {
    const { n, x } = cible,
      enAvance = Math.max(0, Math.min(1, (x - pos - accueil()) / (mesures.w * 0.5)));
    progres.repond(n.id, juste, ms, confondue);
    serie = juste ? serie + 1 : 0;
    progres.record('serie', serie);
    const passage = allure.repond(juste, ms, enAvance);
    if (allure.v) progres.record('vitesse', Math.round(allure.v));
    if (juste) tirage.avance();
    montreChiffres();
    return passage;
  }
  function repond(k, { juste, t }) {
    if (pause || !cible) return;
    const { n } = cible,
      auMicro = !auDoigt && ecoute.source == 'Micro';
    if (juste) {
      const retard = ac ? Math.max(0, (ac.currentTime - t) * 1000) : 0,
        ms = depuis && Math.min(10000, Math.max(1, performance.now() - depuis - retard)),
        passage = cible.etat || cible.montree ? '' : compte(true, ms);
      cible.montree = false;
      invite();
      if (passage) dis('Bien lu. Les notes défilent maintenant, de plus en plus vite.', 'neuf');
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
    if (!cible.montree) {
      if (cible.etat != 'faux') {
        cible.etat = 'faux';
        cible.e.classList.add('faux');
        if (compte(false, 0, k) == 'attend') arriere = 0;
      }
      marque(n.k, 'ok', 0, nom(n));
      dis(
        octave
          ? `C’est bien un ${nom(n)}, mais plus ${k < n.k ? 'haut' : 'bas'}. Joue la touche verte.`
          : `C’est ${nom(n)}. Joue la touche verte.`,
      );
    }
    marque(k, 'ko', 1200, joue);
  }
  function termine(etat) {
    cible.etat = etat;
    cible.e.classList.remove('visee', 'neuve');
    cible.e.classList.add(etat);
    remplit();
    suit();
  }
  /** La note est arrivée à la clé. */
  function manque() {
    const { n, etat, montree } = cible;
    if (!etat && !montree) compte(false);
    for (const x of touches) x.eteintTout();
    marque(n.k, 'ok', 1500, nom(n));
    termine('manquee');
    if (!cible.montree)
      dis(allure.v ? `C’était ${nom(n)}.` : `C’était ${nom(n)}. La prochaine note t’attend.`);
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
    boite(
      'Niveau',
      'Annuler',
      ...NIVEAUX.map(({ titre, detail }, i) =>
        creer(
          'button',
          {
            className: 'choix-niveau',
            'aria-pressed': String(i + 1 == r.niveau),
            onclick() {
              fermeBoite();
              change({ niveau: i + 1 });
            },
          },
          creer('b', { textContent: `${i + 1}. ${titre}` }),
          creer('span', { textContent: detail }),
        ),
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
    if (petit != estPetit()) commence();
    else {
      dessine();
      remplit();
      place();
      if (cible.montree || cible.etat) marque(cible.n.k, cible.montree ? 'r' : 'ok', 0, nom(cible.n));
    }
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
const PAR_LIGNE = 6;
/** Les notes en jeu sur leur portée, avec la justesse et le temps de chacune. */
function bilanDessine(r, progres, tirage) {
  const vues = tirage.enJeu
      .map(n => ({ n, justesse: progres.justesse([n.id]), ms: progres.donnees.questions[n.id]?.ms }))
      .filter(x => x.justesse != null)
      .sort((a, b) => a.n.degre - b.n.degre || a.n.alt - b.n.alt),
    sous = `${CLES[r.cle]}, niveau ${r.niveau}. `;
  if (!vues.length) return [creer('p', { textContent: sous + 'Joue quelques notes pour voir ton bilan.' })];
  const total = progres.justesse(vues.map(x => x.n.id)),
    revoir = vues.filter(x => x.justesse < A_REVOIR),
    vitesse = progres.meilleur('vitesse'),
    lignes = [];
  for (const cle of ['sol', 'fa']) {
    const L = vues.filter(x => x.n.cle == cle);
    for (let i = 0; i < L.length; i += PAR_LIGNE) lignes.push([cle, L.slice(i, i + PAR_LIGNE)]);
  }
  return [
    creer('p', {
      textContent:
        sous +
        `${Math.round(total * 100)} % de notes justes, ${progres.meilleur('serie')} à la suite au mieux` +
        (vitesse ? `, jusqu’à ${vitesse} notes par minute.` : '.'),
    }),
    creer('p', {
      className: 'revoir',
      textContent: revoir.length
        ? 'À revoir : ' + revoir.map(x => nom(x.n)).join(', ') + '.'
        : 'Rien à revoir.',
    }),
    ...lignes.map(([cle, L]) => ligneDeBilan(cle, L)),
  ];
}
function ligneDeBilan(cle, L) {
  const [haut, bas] = cadre(L.map(x => x.n)),
    pas = 4.4,
    largeur = LARGEUR_CLE + PAR_LIGNE * pas,
    s = dessinePortee([cle], [haut, bas], largeur),
    grille = creer('div', { className: 'mesures' });
  L.forEach(({ n, justesse, ms }, i) => {
    const g = dessineNote(n, '', LARGEUR_CLE + (i + 0.6) * pas);
    if (justesse < A_REVOIR) g.classList.add('faux');
    s.append(g);
    grille.append(
      creer(
        'span',
        { className: justesse < A_REVOIR ? 'faux' : '' },
        creer('b', { textContent: nom(n) }),
        creer('span', { textContent: Math.round(justesse * 100) + ' %' }),
        creer('small', { textContent: ms ? (ms / 1000).toFixed(1).replace('.', ',') + ' s' : '–' }),
      ),
    );
  });
  return creer('div', { className: 'ligne-bilan' }, s, grille);
}
