// Le jeu : « M'attendre », « Au tempo », « Écouter », la boucle et la position dans le morceau.
import { $, creer, icone, info, memoire, message, presse, toast } from './util.js';
import {
  active,
  attendues,
  ecouteSeule,
  enLecture,
  etapesDeBoucle,
  etat,
  gardeReglages,
  reglages,
} from './etat.js';
import * as partition from './partition.js';
import {
  allume,
  clignoteRouge,
  clignoteVert,
  dessineChute,
  dessineClavier,
  nomNote,
  valide,
} from './clavier.js';
import { ac, clic, fermeJeu, joueNote, ouvreJeu, quandCoupure, reveille } from './son.js';
import { brancher, debrancher, quandJoue, source } from './entrees.js';
import { partNiveau } from './micro.js';
import {
  arme,
  assez,
  avanceEcoutes,
  compte,
  DOUTE,
  douteuse,
  ecrite,
  entend,
  erreurs,
  fermeOreille,
  ignore,
  laPlusProche,
  maintenant,
  nouvellesFausses,
  oublieEcoutes,
  ouvreOreille,
  permise,
  suitLeMicro,
  visee,
} from './notes.js';
import { acquiert, montreBilan, note, progres } from './resultats.js';
import { api } from './api.js';
import { montreBoucle } from './boucle.js';
import { ouvreEcran, pleinEcran } from './ecran.js';
import { ouverte } from './dialogue.js';

const AVANCE = 0.3, // s : ce que l'on programme à l'avance
  AVANCE_CACHE = 1.5, // s : idem page masquée, où les minuteries ne passent qu'une fois par seconde
  RETARD_MAX = 0.15, // s : au-delà, l'appareil a figé ; on décale au lieu de jouer tout d'un coup
  TOLERANCE_AVANT = 0.28, // s : « Au tempo », avance et retard acceptés
  TOLERANCE_APRES = 0.65,
  RETARD_FAUSSE = 0.2, // s : temps que met l'écoute à nommer une fausse note
  EN_AVANCE = 5, // « M'attendre » : étapes suivantes déjà écoutées, pour un jeu plus rapide que la réponse
  AIDE_ERREURS = 2, // « Mode lecture » : la touche s'allume après tant d'erreurs
  AIDE_ATTENTE = 6, // s : ou tant d'attente sur la même étape
  REVEIL_SEUL = 1000, // ms : sans geste, le navigateur peut refuser le son sans le dire
  SOMMEIL = 180, // s sans aucune note : on libère le micro et l'écran
  PANNEAU = 6000; // ms : les longueurs de boucle ne cachent pas le clavier plus longtemps

let session = 0, // change à chaque départ ou arrêt : les attentes en cours savent qu'elles sont périmées
  neuf = true, // le prochain départ efface les résultats
  dejaTrouvees = null, // étape commencée avant une pause : {i, ok, fausses}
  veille = null,
  image = 0,
  minuterie = 0,
  enPause = false, // l'élève a mis en pause : l'écoute ne reprend pas toute seule
  endormi = '', // consigne quand le jeu s'est arrêté sans lui : un toucher le relance
  derniereNote = 0, // instant de la dernière note jouée, juste ou fausse
  minuteriePanneau = 0,
  avantEcoute = null; // « Écouter » : ce qu'il faudra rendre, {mains, position, neuf, dejaTrouvees, pause}

const bornes = () => ({ s: etat.plage?.s ?? 0, e: etat.plage?.e ?? etat.etapes.length });

// ---------- Départ et arrêt ----------
export function dessineBouton() {
  const { marche } = etat;
  $('go').replaceChildren(
    icone(marche ? '<path d="M7 5h3v14H7zM14 5h3v14h-3z"/>' : '<path d="M7 4.500l12 7.5-12 7.500z"/>'),
  );
  $('go').setAttribute('aria-label', marche ? 'Pause' : 'Démarrer');
  $('saut').hidden = marche != 'attente';
  $('jeu').classList.toggle('marche', !!marche);
  $('jeu').classList.toggle('endormi', !marche && !!endormi);
  if (!marche) ditConsigne();
}

/** iOS éteint l'écran pendant qu'on joue sans le toucher, et oublie la demande dès qu'on quitte l'appli. */
async function gardeEcran(s) {
  try {
    const v = await navigator.wakeLock?.request('screen');
    if (s == session) veille = v;
    else v?.release();
  } catch {}
}

/** Touches à allumer à l'arrêt ou en attente. En mode lecture : celles trouvées, sauf si l'aide est venue. */
export function montreTouches() {
  const notes = attendues(etat.position),
    [e] = etat.ecoutes,
    trouvees = e?.i == etat.position ? e.d.ok : new Set();
  allume(enLecture() && !aide ? notes.filter(n => trouvees.has(n.k)) : notes);
}
/** À appeler quand le mode lecture change ou cesse d'avoir un sens. */
export function montreLecture() {
  $('jeu').classList.toggle('lecture', enLecture());
  if (!etat.pret || etat.marche) return;
  montreTouches();
  auRepos();
}

/** Le panneau de boucle se retire dès que l'élève joue, ou au bout d'un moment. */
function montrePanneau(oui) {
  clearTimeout(minuteriePanneau);
  $('jeu').classList.toggle('joue', !oui);
  if (oui && etat.marche) minuteriePanneau = setTimeout(() => etat.marche && montrePanneau(false), PANNEAU);
}

/** `seul` : sans geste de l'élève. On n'insiste pas si le son ou le micro sont refusés. */
async function demarrer(seul = false) {
  if (!etat.pret || etat.marche) return;
  const s = ++session,
    actuelle = () => s == session;
  etat.marche = etat.mode;
  enPause = false;
  endormi = '';
  dessineBouton();
  montrePanneau(etat.marche == 'attente');
  if (etat.marche == 'attente') info('');
  if (neuf && etat.marche != 'ecoute') {
    etat.resultats = {};
    partition.dessinePoints();
    neuf = false;
  }
  try {
    await reveille(seul ? REVEIL_SEUL : undefined);
    if (!actuelle()) return;
    if (etat.marche != 'ecoute') {
      ouvreOreille();
      await brancher(actuelle, !seul);
    }
  } catch (e) {
    if (!actuelle()) return;
    if (seul) endors('Touche l’écran pour commencer');
    else interrompu(e.message || 'Le son ne démarre pas. Réessaie.');
    return;
  }
  if (!actuelle()) return;
  const b = bornes();
  if (etat.position < b.s || etat.position >= b.e) etat.position = b.s;
  gardeEcran(s);
  derniereNote = ac.currentTime;
  if (etat.marche == 'attente') vise(ac.currentTime + 0.25);
  else partAuTempo();
  if (etat.marche) image = requestAnimationFrame(aChaqueImage);
}

/** « M'attendre » écoute sans qu'on touche ▶, sauf pendant une pause ou quand une boîte est ouverte. */
export function relance() {
  if (etat.marche) return;
  const visible = etat.pret && !$('jeu').hidden && !document.hidden && !ouverte();
  if (visible && etat.mode == 'attente' && !enPause) demarrer(true);
  else debrancher();
}
/** Arrêt sans que l'élève l'ait demandé : un toucher n'importe où relance. */
function endors(consigne) {
  endormi = consigne;
  arreter();
}
export function eveille() {
  if (endormi) relance();
}
/** Le son ou le micro s'est coupé : on attend ▶. */
function interrompu(texte) {
  enPause = true;
  interrompt();
  debrancher();
  toast(texte);
}
/** Arrête tout, « Écouter » compris, le temps d'un réglage. `relance` reprendra. */
export function interrompt() {
  if (avantEcoute) finEcoute();
  else arreter();
}
/** Le bouton rond. */
export function basculeJeu() {
  if (avantEcoute) {
    finEcoute();
    relance();
  } else if (etat.marche) {
    enPause = true;
    arreter();
  } else demarrer();
}

/** `gardeMicro` : le jeu reprend aussitôt, inutile de fermer le micro pour le rouvrir. */
function arreter(gardeMicro = false) {
  if (!etat.marche) return;
  const [e] = etat.ecoutes;
  if (etat.marche == 'attente' && e) dejaTrouvees = { i: e.i, ok: [...e.d.ok], fausses: e.fausses };
  else if (etat.marche != 'attente') dejaTrouvees = null;
  session++;
  etat.marche = null;
  clearInterval(minuterie);
  cancelAnimationFrame(image);
  if (tourFini) acquiert(tourFini);
  tourFini = null;
  fermeOreille();
  file = [];
  jouee = null;
  decompte = null;
  if (!gardeMicro) debrancher();
  montrePanneau(true);
  $('niv').hidden = true;
  veille?.release?.();
  veille = null;
  info('');
  dessineBouton();
  fermeJeu();
  memorise();
}

function aChaqueImage() {
  if (!etat.marche) return;
  const t = ac.currentTime;
  if (etat.marche == 'attente') {
    if (!suitLeMicro()) jugeAttente(t); // sinon, à chaque bloc de son : voir recoitSon
    if (etat.marche && t - derniereNote > SOMMEIL) endors('Touche l’écran pour reprendre');
    if (etat.marche) dessineAttente();
  } else avanceTempo(t);
  if (source == 'Micro') montreNiveau();
  if (etat.marche) image = requestAnimationFrame(aChaqueImage);
}

/** Petit vumètre en haut : l'élève voit que le micro l'entend. De −60 à −6 dB. */
function montreNiveau() {
  const e = $('niv');
  e.hidden = !etat.marche;
  e.firstElementChild.style.transform = `scaleX(${partNiveau()})`;
}

/** Va à l'étape `i`. Le jeu continue de là s'il était en marche, ou si Pupitre attend l'élève. */
function allerA(i) {
  const enMarche = etat.marche;
  arreter(true);
  oublieEtape();
  if (i <= bornes().s) neuf = true;
  etat.position = Math.max(0, Math.min(etat.etapes.length - 1, i));
  if (avantEcoute) Object.assign(avantEcoute, { position: etat.position, neuf, dejaTrouvees: null });
  montreTouches();
  partition.placeCurseur(etat.position, true);
  auRepos();
  if (enMarche && enMarche != 'attente') demarrer();
  else {
    enPause = false;
    relance();
  }
}
/** L'étape en cours repart de zéro. */
function oublieEtape() {
  dejaTrouvees = null;
  aide = false;
  pageLibre = false;
  partition.effaceFausses();
}
export const auDebut = () => etat.pret && allerA(bornes().s);

/** Notes immobiles au-dessus du clavier. */
export function auRepos() {
  affiche = etat.etapes[etat.position]?.sec || 0;
  dessineChute(affiche);
}

function termine() {
  if (avantEcoute) {
    finEcoute();
    relance();
    return;
  }
  const mode = etat.marche;
  arreter();
  oublieEtape();
  neuf = true;
  etat.position = bornes().s;
  allume([]);
  partition.placeCurseur(etat.position, true);
  auRepos();
  memorise();
  if (mode == 'ecoute') return;
  const montre = montreBilan(mode, {
    travailler: mesures => {
      if (!definitBoucle(mesures)) return;
      allerA(etat.plage.s);
      demarrer();
    },
    rejouer: () => demarrer(),
  });
  // sinon, « M'attendre » reprend quand le bilan se ferme ; sans rien à jouer, il tournerait sans fin
  if (!montre) enPause = true;
}

/** Enregistre où l'on en est. */
function memorise() {
  const m = etat.morceau;
  if (!m || !etat.pret) return;
  acquiert();
  m.vu = Date.now();
  m.mesure = etat.etapes[etat.position]?.mi || 0;
  m.progres = progres();
  api(
    'infos',
    { source: m.chemin },
    { vu: m.vu, mesure: m.mesure, progres: m.progres, maitrise: m.maitrise },
  ).catch(() => {});
}

// ---------- Notes jouées ----------
function aJoue() {
  derniereNote = ac.currentTime;
  montrePanneau(false);
}
/** Un bloc de son du micro, fini à l'instant `t`. */
function recoitSon(bloc, t) {
  if (!etat.marche) return;
  if (entend(bloc, t)) aJoue();
  if (etat.marche == 'attente') jugeAttente(t);
  else retientDoutes(t);
}

/** Note certaine, venue du clavier MIDI ou de l'écran. */
function noteCertaine(k) {
  if (endormi) relance();
  if (!etat.marche) return;
  const t = ac.currentTime;
  derniereNote = t;
  if (etat.marche == 'attente') {
    const [e] = etat.ecoutes;
    if (!e) return;
    if (!e.d.att.includes(k)) {
      if (!permise(k, e.i)) fausseNote(k, e);
    } else if (!e.d.ok.has(k)) {
      if (compte(k, t, true)) aJoue();
      // la note suivante peut arriver avant la prochaine image : elle ne doit pas être jugée sur cette étape
      if (source != 'Micro' && e.d.fini()) jugeAttente(t);
    }
    return;
  }
  if (etat.marche != 'tempo') return;
  if (etat.ecoutes.some(e => e.d.att.includes(k))) {
    if (compte(k, t, true)) aJoue();
  } else if (jouee && ![jouee, ...etat.ecoutes].some(e => ecrite(k, e.i) || permise(k, e.i)))
    fausseNote(k, laPlusProche(etat.ecoutes, t) ?? { i: jouee.i, fausses: [] });
}
/** « Au tempo » : fausse note au micro, montrée seulement si la bonne n'arrive jamais (voir jugeTempo). */
function retientDoutes(t) {
  // la première écoute qui examine une attaque est seule à la nommer : l'étape visée peut en être une autre
  for (const k of nouvellesFausses(t)) {
    const e = laPlusProche(etat.ecoutes, t - RETARD_FAUSSE);
    if (!douteuse(k, e.i)) e.doute = k;
  }
}

/** Fausse note `k` à l'étape de l'écoute `e` : sur le clavier, sur la partition et dans le bilan. */
function fausseNote(k, e) {
  const pour = visee(k, e),
    nom = partition.nomFausse(e.i, k);
  e.fausses.push({ k, pour });
  derniereNote = ac.currentTime;
  clignoteRouge(k, nom);
  partition.montreFausse(e.i, k, pour);
  if (etat.marche != 'attente') return;
  const sens = pour == null ? 'de trop' : k > pour ? 'trop haut' : 'trop bas';
  info(nom ? `${nom} : ${sens}` : sens[0].toUpperCase() + sens.slice(1), 'ko');
  setTimeout(() => etat.marche == 'attente' && ditAttendues(), 1000);
}

// ---------- « M'attendre » ----------
let nbTrouvees = 0,
  debutEtape = 0,
  aide = false, // mode lecture : l'élève bloque, on lui montre la touche
  derniere = 0, // instant de la dernière bonne note
  derniereErreur = 0,
  doute = null, // fausse note entendue au micro, à confirmer : {k, t}
  affiche = 0, // position dessinée, qui rejoint l'étape en douceur
  pageLibre = false; // l'élève a fait défiler la page : on ne la ramène pas

function ditAttendues() {
  const [e] = etat.ecoutes;
  if (!e) return;
  const noms = (enLecture() && !aide ? [] : [...e.d.att])
    .sort((x, y) => x - y)
    .map(nomNote)
    .filter(Boolean)
    .join(' + ');
  info(noms ? 'À toi : ' + noms : 'À toi');
}

/** Étape à jouer à partir de `i` : {i, tour}. `tour` : la boucle recommence. Rien à la fin du morceau. */
function aJouer(i) {
  const { s, e } = bornes(),
    cherche = i => {
      while (i < e && !attendues(i).length) i++;
      return i < e ? i : -1;
    },
    ici = cherche(i);
  if (ici >= 0) return { i: ici, tour: false };
  const debut = etat.plage ? cherche(s) : -1;
  return debut >= 0 ? { i: debut, tour: true } : null;
}

/** Attend la prochaine étape à jouer. `precedentes` : notes que l'on vient d'entendre. */
function vise(t = maintenant(), precedentes = null) {
  const but = aJouer(etat.position);
  if (!but) {
    if (!etat.plage) termine();
    else interrompu('Aucune note à jouer dans cette boucle avec cette main.');
    return;
  }
  if (but.tour) {
    // boucle : nouveau passage
    acquiert();
    etat.resultats = {};
    partition.dessinePoints();
  }
  const { i } = but;
  etat.position = i;
  if (etat.ecoutes[0]?.i != i) etat.ecoutes = [arme(i, t, precedentes)];
  const [{ d, fausses }] = etat.ecoutes;
  if (dejaTrouvees?.i == i) {
    for (const k of dejaTrouvees.ok) if (d.att.includes(k)) d.ok.add(k);
    fausses.push(...dejaTrouvees.fausses);
  } else aide = false;
  if (source == 'Micro')
    while (etat.ecoutes.length <= EN_AVANCE) {
      const suite = aJouer(etat.ecoutes.at(-1).i + 1);
      if (!suite) break;
      etat.ecoutes.push(arme(suite.i, t, precedentes));
    }
  debutEtape = t;
  nbTrouvees = 0;
  derniere = 0;
  derniereErreur = 0;
  doute = null;
  montreTouches();
  ditAttendues();
}

/** Fait avancer le jeu avec ce qui a été entendu jusqu'à l'instant `t`. */
function jugeAttente(t) {
  const [e] = etat.ecoutes;
  if (!e) return;
  const { d } = e,
    fausse = source == 'Micro' && nouvellesFausses(t, [e]).find(k => !douteuse(k, e.i));
  if (d.ok.size != nbTrouvees) {
    nbTrouvees = d.ok.size;
    derniere = t;
    if (enLecture()) montreTouches();
    d.ok.forEach(valide);
  } else if (!nbTrouvees) {
    // le micro doute parfois à l'attaque : on n'annonce une erreur que si la bonne note n'arrive pas
    if (fausse && t - derniereErreur > 1) doute = { k: fausse, t };
    if (doute && t - doute.t > DOUTE) {
      derniereErreur = t;
      fausseNote(doute.k, e);
      doute = null;
    }
  }
  if (d.fini() || (assez(d) && t - derniere > 0.35)) etapeSuivante(!e.fausses.length, d.att, t);
  else if (enLecture() && !aide && (e.fausses.length >= AIDE_ERREURS || t - debutEtape > AIDE_ATTENTE)) {
    aide = true;
    montreTouches();
    d.ok.forEach(valide);
    if ($('info').className != 'ko') ditAttendues(); // sinon la consigne revient après l'erreur
  }
}
function dessineAttente() {
  affiche += (etat.etapes[etat.position].sec - affiche) * 0.22;
  dessineChute(affiche);
  partition.placeCurseur(etat.position, false, undefined, !etat.tenue && !pageLibre);
}

function etapeSuivante(ok, entendues = null, t = maintenant()) {
  entendues?.forEach(clignoteVert);
  if (ok) partition.coche();
  const passee = etat.ecoutes.shift();
  note(etat.position, ok, etat.resultats, { erreurs: erreurs(passee, !entendues) });
  etat.position++;
  oublieEtape();
  if (entendues && etat.ecoutes.length) avanceEcoutes(passee, etat.ecoutes[0]);
  else {
    oublieEcoutes();
  }
  vise(t, entendues);
}
export const passeEtape = () => etat.marche == 'attente' && etat.ecoutes.length && etapeSuivante(false);

// ---------- « Au tempo » et « Écouter » ----------
let base = 0, // instant audio où sonne `baseSec`
  baseSec = 0,
  prochaine = 0, // prochaine étape à programmer
  file = [], // étapes programmées, pas encore affichées : {at, i, res}
  jouee = null, // étape en cours : {at, i}
  decompte = null, // {debut, n, duree}
  tenues = [], // touches allumées et leur fin
  resProgramme = null, // résultats du passage que l'on programme
  tourFini = null; // passage de boucle terminé dont on attend les dernières notes

const quand = sec => base + (sec - baseSec) / etat.vitesse;

function bat(at, accent) {
  clic(at, accent);
  ignore(at, at + 0.1);
}

function partAuTempo() {
  const { etapes, position, vitesse } = etat;
  ouvreJeu();
  prochaine = position;
  baseSec = etapes[position].sec;
  base = ac.currentTime + 0.15;
  file = [];
  tenues = [];
  jouee = null;
  decompte = null;
  tourFini = null;
  resProgramme = etat.resultats;
  etat.ecoutes = [];
  partition.effaceFausses();
  if (reglages.decompte && !avantEcoute) {
    const mesure = etapes.slice(0, position + 1).findLast(s => s.debutMesure) || etapes[0],
      n = mesure.nbTemps < 3 ? mesure.nbTemps * 2 : mesure.nbTemps,
      duree = mesure.temps / vitesse;
    for (let k = 0; k < n; k++) bat(base + k * duree, !k);
    decompte = { debut: base, n, duree };
    base += n * duree;
  }
  minuterie = setInterval(programme, 30);
  programme();
}

/** Programme les notes des prochains instants. L'horloge audio donne l'heure exacte. */
function programme() {
  const t = ac.currentTime,
    limite = t + (document.hidden ? AVANCE_CACHE : AVANCE),
    { etapes, plage, marche } = etat,
    { s, e } = bornes();
  for (let garde = 0; garde < 500; garde++) {
    if (prochaine >= e) {
      const fin = quand(secApres(e));
      if (fin > limite) return;
      if (!plage) {
        // on laisse le temps de jouer la dernière note
        if (marche == 'tempo' ? maintenant() >= fin + TOLERANCE_APRES + 0.05 : t >= fin) termine();
        return;
      }
      base = Math.max(fin, t);
      baseSec = etapes[s].sec;
      prochaine = s;
      if (marche != 'ecoute') resProgramme = {};
      continue;
    }
    const etape = etapes[prochaine];
    let at = quand(etape.sec);
    if (at > limite) return;
    if (at < t - RETARD_MAX) {
      base += t - at;
      at = t;
    }
    if (marche == 'ecoute')
      for (const n of etape.notes) if (active(n.h)) joueNote(n.k, at, n.d / etat.vitesse);
    if (reglages.metro) etape.clics.forEach((c, k) => bat(at + c / etat.vitesse, !k));
    file.push({ at, i: prochaine, res: resProgramme });
    const notes = marche == 'tempo' ? attendues(prochaine) : [];
    if (notes.length) {
      const debut = Math.max(maintenant() - 0.05, at - TOLERANCE_AVANT);
      etat.ecoutes.push(
        arme(prochaine, debut, null, { at, limite: at + TOLERANCE_APRES, res: resProgramme }),
      );
    }
    prochaine++;
  }
}
/** Instant du morceau où finit ce qui précède l'étape `e`. */
const secApres = e => etat.plage?.fin ?? etat.etapes[e]?.sec ?? etat.total;

function avanceTempo(t) {
  const { etapes } = etat;
  if (decompte && !file.some(q => q.at <= t)) {
    const k = Math.floor((t - decompte.debut) / decompte.duree),
      reste = Math.max(0, decompte.debut + decompte.n * decompte.duree - t);
    if (k >= 0 && k < decompte.n) info(String(k + 1));
    dessineChute(etapes[etat.position].sec - reste * etat.vitesse);
    partition.placeCurseur(etat.position);
    return;
  }
  let change = false;
  while (file.length && file[0].at <= t) {
    // jouée en trop après son verdict, une fausse note resterait affichée
    if (jouee && !etat.ecoutes.some(e => e.i == jouee.i)) partition.effaceFausses(jouee.i);
    jouee = file.shift();
    decompte = null;
    etat.position = jouee.i;
    info('');
    if (jouee.res !== etat.resultats) {
      // la boucle recommence
      if (tourFini) acquiert(tourFini);
      tourFini = etat.resultats;
      etat.resultats = jouee.res;
      partition.dessinePoints();
    }
    const notes =
      etat.marche == 'ecoute' ? etapes[jouee.i].notes.filter(n => active(n.h)) : attendues(jouee.i);
    for (const n of notes) tenues.push({ ...n, fin: jouee.at + (n.d / etat.vitesse) * 0.93 });
    change = true;
  }
  const avant = tenues.length;
  tenues = tenues.filter(n => n.fin > t);
  if (change || avant != tenues.length) allume(enLecture() ? [] : tenues);
  if (etat.marche == 'tempo') jugeTempo(maintenant(), change || avant != tenues.length);
  if (!jouee) return;
  const s = etapes[jouee.i],
    suivante = etapes[jouee.i + 1],
    pos = s.sec + (t - jouee.at) * etat.vitesse;
  let x = s.x;
  if (suivante?.x > s.x && suivante.sec > s.sec)
    x += (suivante.x - s.x) * Math.min(1, (pos - s.sec) / (suivante.sec - s.sec));
  dessineChute(pos);
  partition.placeCurseur(jouee.i, false, x);
}

/** Rend le verdict des étapes jouées ou dépassées. `rallume` : les touches viennent d'être redessinées. */
function jugeTempo(t, rallume) {
  etat.ecoutes = etat.ecoutes.filter(e => {
    e.vues ??= new Set();
    for (const k of e.d.ok) {
      const nouvelle = !e.vues.has(k);
      e.vues.add(k);
      if (nouvelle || (rallume && jouee?.i == e.i)) if (!valide(k) && nouvelle) clignoteVert(k);
    }
    const ok = assez(e.d);
    if (!ok && t < e.limite) return true;
    // rien de juste et une fausse note entendue : le micro peut l'affirmer
    if (!ok && e.doute && !e.d.ok.size && !e.fausses.length)
      e.fausses.push({ k: e.doute, pour: visee(e.doute, e) });
    note(e.i, ok, e.res, { erreurs: erreurs(e, !ok), fausses: ok ? [] : e.fausses });
    partition.effaceFausses(e.i);
    return false;
  });
  if (tourFini && !etat.ecoutes.some(e => e.res === tourFini)) {
    acquiert(tourFini);
    tourFini = null;
  }
}

// ---------- Réglages du jeu ----------
/** Ce que fera ▶, dit avant de le toucher. */
function ditConsigne() {
  if (!etat.pret) return;
  if (endormi && etat.mode == 'attente' && !enPause) {
    info(endormi, 'aide');
    return;
  }
  const { r, l } = etat.mains,
    main = r && l ? 'des deux mains' : r ? 'la main droite' : 'la main gauche';
  info(
    ecouteSeule()
      ? innerWidth < 600
        ? '▶ : Pupitre joue, tu écoutes'
        : 'Touche ▶ : Pupitre joue, tu écoutes'
      : etat.mode == 'tempo'
        ? `Touche ▶ : le métronome bat, tu joues ${main}`
        : `Touche ▶ et joue ${main}`,
    'aide',
  );
}

/** Aucune main : écouter. Sinon l'élève joue, et Pupitre l'attend ou garde le tempo. */
function choisitMode() {
  const mode = ecouteSeule() ? 'ecoute' : reglages.attendre ? 'attente' : 'tempo';
  if (mode != etat.mode) neuf = true;
  etat.mode = mode;
  // pendant « Écouter », les boutons montrent ce que l'élève va retrouver
  const mains = avantEcoute?.mains ?? etat.mains;
  for (const h of ['r', 'l']) presse($('h' + h), mains[h]);
  $('attend').setAttribute('aria-checked', String((mains.r || mains.l) && reglages.attendre));
  dessineEcouter();
  montreLecture();
  if (!etat.marche) ditConsigne();
}
function dessineEcouter() {
  const b = $('ecouter'),
    oui = !!avantEcoute;
  presse(b, oui);
  b.setAttribute('aria-label', oui ? 'Arrêter l’écoute' : 'Écouter le morceau');
  b.replaceChildren(
    icone(
      oui
        ? '<rect x="6" y="6" width="12" height="12" rx="2"/>'
        : '<path d="M4 9.500v5h3.500L12 18V6L7.500 9.500zM15.500 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/>',
    ),
    creer('span', { textContent: oui ? 'Arrêter' : 'Écouter' }),
  );
}
export function basculeAttente() {
  interrompt();
  if (ecouteSeule()) {
    // sans main choisie, il n'y a personne à attendre : on les allume
    etat.mains = { r: true, l: !$('hl').disabled };
    memoire.ecrire('mains2', { r: true, l: true });
    reglages.attendre = true;
    if (etat.pret) montreTouches();
  } else reglages.attendre = !reglages.attendre;
  gardeReglages();
  choisitMode();
  if (etat.pret) auRepos();
  enPause = false;
  relance();
}

/** Pupitre joue tout de suite, d'où l'on est. Un second toucher, ou la fin, rend tout comme avant. */
export function basculeEcoute() {
  if (!etat.pret) return;
  if (avantEcoute) {
    finEcoute();
    relance();
    return;
  }
  const pause = enPause;
  arreter();
  avantEcoute = { mains: etat.mains, position: etat.position, neuf, dejaTrouvees, pause };
  etat.mains = { r: false, l: false };
  choisitMode();
  allume([]);
  demarrer();
}
/** Rend les mains, le mode et la place d'avant « Écouter ». */
function finEcoute() {
  const avant = avantEcoute;
  avantEcoute = null;
  arreter();
  etat.mains = avant.mains;
  choisitMode();
  ({ neuf, dejaTrouvees, position: etat.position } = avant);
  enPause ||= avant.pause;
  montreTouches();
  partition.placeCurseur(etat.position, true);
  auRepos();
  memorise(); // l'arrêt a enregistré l'endroit écouté
}

/** `pourcent` de la vitesse écrite. Pendant le jeu, la note en cours garde sa place. */
export function choisitVitesse(pourcent) {
  const nouvelle = pourcent / 100;
  if (etat.marche && etat.marche != 'attente') {
    const t = ac.currentTime,
      sec = prochaine < bornes().e ? etat.etapes[prochaine].sec : secApres(prochaine),
      at = quand(sec),
      rapport = etat.vitesse / nouvelle;
    // une fois tout programmé, il ne reste que la fin de la dernière note à étirer
    base = prochaine < bornes().e ? at : t + (at - t) * rapport;
    baseSec = sec;
    if (jouee) jouee.at = t - (t - jouee.at) * rapport;
    for (const n of tenues) n.fin = t + (n.fin - t) * rapport;
  }
  etat.vitesse = nouvelle;
  memoire.ecrire('vitesse', pourcent);
  $('vit').textContent = pourcent + ' %';
  $('vit').setAttribute('aria-label', `Vitesse, ${pourcent} %`);
}

/** Allume ou éteint une main de l'élève. */
export function basculeMain(h) {
  if (avantEcoute) finEcoute();
  const jouait = etat.marche;
  etat.mains[h] = !etat.mains[h];
  memoire.ecrire('mains2', etat.mains);
  const [e] = etat.ecoutes;
  // en pleine attente, changer de main ne fait pas perdre les notes déjà trouvées
  if (jouait == 'attente' && !ecouteSeule() && e) {
    choisitMode();
    dejaTrouvees = { i: e.i, ok: [...(dejaTrouvees?.ok || []), ...e.d.ok], fausses: e.fausses };
    oublieEcoutes();
    vise();
    return;
  }
  arreter();
  choisitMode();
  if (!etat.pret) return;
  montreTouches();
  auRepos();
  if (etat.mains[h]) enPause = false;
  relance();
}

// ---------- Boucle ----------
/** Répète ces mesures, ou plus rien avec null. Rend false si aucune n'est jouée. */
function definitBoucle(mesures) {
  const plage = mesures && etapesDeBoucle(mesures),
    impossible = mesures && !plage;
  if (impossible) {
    toast('Cette mesure ne peut pas être répétée.');
    mesures = null;
  }
  etat.boucle = mesures;
  etat.plage = plage || null;
  neuf = true;
  if (avantEcoute) avantEcoute.neuf = true;
  partition.dessineFonds();
  montreBoucle();
  if (!etat.marche) auRepos();
  return !impossible;
}
/** Boucle choisie sur la partition : le jeu, s'il était en marche, repart du début de la zone. */
export function changeBoucle(mesures) {
  const jouait = etat.marche;
  if (mesures) arreter(true); // retirer la boucle n'interrompt rien
  if (definitBoucle(mesures) && mesures) {
    const { s, e } = etat.plage;
    // la zone reste à l'écran : on ne déplace la lecture que si elle en est sortie
    if (etat.position < s || etat.position >= e) allerA(s);
    enPause = false;
  }
  if (jouait && jouait != 'attente') demarrer();
  else relance();
}

export function touchePartition({ clientX, clientY }) {
  if (!etat.pret) return;
  const mi = partition.mesureSous(clientX, clientY);
  if (mi < 0) return;
  const i = partition.etapeSous(mi, clientX);
  if (i >= 0) allerA(i);
}

/** Va à cette part du morceau, de 0 à 1. */
export function allerAPart(part) {
  if (!etat.pret) return;
  const sec = part * etat.total,
    i = etat.etapes.findLastIndex(s => s.sec <= sec + 0.01);
  allerA(Math.max(0, i));
}

/** La partition a été poussée au doigt : on se place sur ce qui est sous le curseur. */
export function suitDefilement() {
  if (!etat.pret || (etat.marche && etat.marche != 'attente')) return;
  if (etat.enPage) {
    pageLibre = true; // la page reste où l'élève l'a mise, jusqu'à la prochaine note
    return;
  }
  const i = partition.etapeSousCurseur();
  if (i == etat.position) return;
  arreter(true); // `relance` reprendra quand la partition sera posée
  oublieEtape();
  neuf = true;
  etat.position = i;
  montreTouches();
  partition.placeCurseur(i, true, undefined, false);
  auRepos();
}

/** Mesure suivante (1) ou précédente (-1). */
export function changeMesure(sens) {
  const { etapes, position } = etat;
  let i = position + sens;
  while (i > 0 && i < etapes.length && !etapes[i].debutMesure) i += sens;
  if (i < etapes.length) allerA(i);
}

// ---------- Ouverture et mise en page ----------
let ouverture = 0,
  chargement = Promise.resolve();

export async function ouvrir(m) {
  ouvreEcran(); // avant toute attente : le navigateur exige le geste de l'utilisateur
  const o = ++ouverture;
  interrompt();
  enPause = false;
  if (reglages.attendre) reveille().catch(() => {}); // le geste vaut aussi pour le son
  // tant que la partition n'est pas chargée, rien ne doit toucher à la précédente
  etat.pret = false;
  $('go').disabled = true;
  etat.morceau = m;
  etat.resultats = {};
  etat.suspectes = [];
  etat.position = 0;
  oublieEtape();
  definitBoucle(null);
  info('');
  partition.dessinePoints();
  partition.cacheCurseur();
  $('bib').hidden = true;
  $('jeu').hidden = false;
  $('ttl').textContent = m.nom;
  message('Chargement…');
  await chargement; // une seule gravure à la fois
  if (o != ouverture) return;
  chargement = affichePartition(m, () => o == ouverture);
  await chargement;
}

async function affichePartition(m, actuelle) {
  try {
    const xml = await partition.lireFichier(await (await api('partition', { source: m.chemin })).blob());
    await new Promise(r => setTimeout(r, 30)); // laisse « Chargement… » s'afficher
    if (!actuelle()) return;
    await partition.charger(xml, m.suspectes || []);
    if (!actuelle()) return;
    dessineClavier();
    partition.graver();
  } catch (e) {
    if (actuelle()) message(e.message || 'Cette partition est illisible.', true);
    return;
  }
  etat.pret = true;
  $('go').disabled = false;
  etat.mains = { ...memoire.lire('mains2', { r: true, l: true }) };
  // une seule portée : tout est à la main droite
  if ($('hl').disabled) etat.mains.l = false;
  choisitMode();
  const douteuses = etat.suspectes,
    ratees = m.pages_ratees || [];
  message(
    [
      douteuses.length &&
        `En jaune : mesures peut-être mal lues (${douteuses.slice(0, 10).join(', ')}${douteuses.length > 10 ? '…' : ''}).`,
      ratees.length && `Pages non lues : ${ratees.join(', ')}.`,
    ]
      .filter(Boolean)
      .join(' '),
  );
  allerA(Math.max(0, m.mesure ? etat.etapes.findIndex(s => s.mi == m.mesure) : 0));
}

export function fermer() {
  ouverture++;
  if (etat.marche || avantEcoute) interrompt();
  else memorise();
  allume([]);
  $('jeu').hidden = true;
  pleinEcran(false);
  $('bib').hidden = false;
  etat.morceau = null;
  endormi = '';
  debrancher();
  message('');
}

/** À refaire quand la place change (rotation de l'iPad, taille choisie). */
export function regrave() {
  if (!etat.pret) return;
  dessineClavier();
  montreTouches();
  partition.graver();
  montreBoucle();
  nbTrouvees = -1; // remet en vert les notes déjà trouvées
  if (!etat.marche) auRepos();
}
const AFFICHAGES = [
  {
    nom: 'tout',
    titre: 'Partition et clavier',
    trace:
      '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 13h16M9.500 13v8M14.500 13v8M7.500 8h9"/>',
  },
  {
    nom: 'partition',
    titre: 'Partition seule',
    trace: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8.500 8h7M8.500 12h7M8.500 16h7"/>',
  },
  {
    nom: 'clavier',
    titre: 'Clavier seul',
    trace:
      '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M9 6v12M15 6v12M7.500 6v6M16.500 6v6"/>',
  },
];
export function montreAffichage() {
  const a = AFFICHAGES.find(a => a.nom == etat.affichage) ?? AFFICHAGES[0];
  $('pg').replaceChildren(icone(a.trace));
  $('pg').setAttribute('aria-label', 'Affichage : ' + a.titre);
  $('jeu').classList.toggle('page', a.nom == 'partition');
  // la consigne et le décompte doivent se voir même quand le clavier est caché
  $(a.nom == 'partition' ? 'cmd' : 'stage').append($('info'));
  $('jeu').classList.toggle('clavier', a.nom == 'clavier');
  $('jeu').classList.toggle('lecture', enLecture());
}
export function changeAffichage() {
  const i = AFFICHAGES.findIndex(a => a.nom == etat.affichage);
  etat.affichage = AFFICHAGES[(i + 1) % AFFICHAGES.length].nom;
  memoire.ecrire('affichage', etat.affichage);
  montreAffichage();
  toast(AFFICHAGES.find(a => a.nom == etat.affichage).titre);
  if (!etat.pret) return;
  const ecoutait = etat.marche == 'ecoute';
  arreter(true);
  $('view').scrollLeft = $('view').scrollTop = 0;
  dessineClavier();
  montreTouches();
  partition.graver();
  montreBoucle();
  auRepos();
  if (ecoutait) demarrer();
  else relance();
}
export { choisitMode };

// ---------- Interruptions ----------
quandJoue({
  note: noteCertaine,
  son: recoitSon,
  perte: () => interrompu("Le micro s'est arrêté. Touche ▶ pour reprendre."),
});
quandCoupure(() => {
  if (etat.marche) interrompu('Son interrompu. Touche ▶ pour reprendre.');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    // iOS coupe le micro en arrière-plan : les notes compteraient comme ratées
    if (etat.marche != 'ecoute') {
      arreter();
      debrancher();
    }
  } else if (etat.marche) gardeEcran(session);
  else relance();
});
// une boîte refermée rend la main ; après l'écran d'essai, qui ferme lui-même son micro
$('dlg').addEventListener('close', () => setTimeout(relance));
