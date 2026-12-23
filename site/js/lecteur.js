// Le jeu : « M'attendre », « Au tempo », « Écouter », la boucle et la position dans le morceau.
import { Ecoute } from '../ecoute.js';
import { $, icone, info, memoire, message, presse, toast } from './util.js';
import { active, attendues, ecouteSeule, etapesDeBoucle, etat, gardeReglages, reglages } from './etat.js';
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
import { brancher, debrancher, quandJoue, source, spectres } from './entrees.js';
import { acquiert, montreBilan, note, progres } from './resultats.js';
import { api } from './api.js';
import { montreBoucle } from './boucle.js';
import { ouvreEcran, pleinEcran } from './ecran.js';

const AVANCE = 0.3, // s : ce que l'on programme à l'avance
  AVANCE_CACHE = 1.5, // s : idem page masquée, où les minuteries ne passent qu'une fois par seconde
  RETARD_MAX = 0.15, // s : au-delà, l'appareil a figé ; on décale au lieu de jouer tout d'un coup
  TOLERANCE_AVANT = 0.28, // s : « Au tempo », avance et retard acceptés
  TOLERANCE_APRES = 0.65,
  LATENCE_MICRO = 0.08; // s : temps pour reconnaître une note

let session = 0, // change à chaque départ ou arrêt : les attentes en cours savent qu'elles sont périmées
  neuf = true, // le prochain départ efface les résultats
  dejaTrouvees = null, // notes d'un accord déjà jouées avant une pause : {i, ok}
  veille = null,
  image = 0,
  minuterie = 0;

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

export async function demarrer() {
  if (!etat.pret || etat.marche) return;
  const s = ++session,
    actuelle = () => s == session;
  etat.marche = etat.mode;
  dessineBouton();
  if (neuf) {
    etat.resultats = {};
    partition.dessinePoints();
    neuf = false;
  }
  try {
    await reveille();
    if (actuelle() && etat.marche != 'ecoute') await brancher(actuelle);
  } catch (e) {
    if (!actuelle()) return;
    arreter();
    toast(e.message || 'Le son ne démarre pas. Réessaie.');
    return;
  }
  if (!actuelle()) return;
  const b = bornes();
  if (etat.position < b.s || etat.position >= b.e) etat.position = b.s;
  gardeEcran(s);
  if (etat.marche == 'attente') vise(ac.currentTime + 0.25);
  else partAuTempo();
  if (etat.marche) image = requestAnimationFrame(aChaqueImage);
}

export function arreter() {
  if (!etat.marche) return;
  const [e] = etat.ecoutes;
  dejaTrouvees = etat.marche == 'attente' && e ? { i: e.i, ok: [...e.d.ok] } : null;
  session++;
  etat.marche = null;
  clearInterval(minuterie);
  cancelAnimationFrame(image);
  if (tourFini) acquiert(tourFini);
  tourFini = null;
  etat.ecoutes = [];
  file = [];
  jouee = null;
  decompte = null;
  debrancher();
  veille?.release?.();
  veille = null;
  info('');
  dessineBouton();
  fermeJeu();
  memorise();
}

function aChaqueImage() {
  if (!etat.marche) return;
  const t = ac.currentTime,
    s = spectres();
  if (s) ecouteMicro(s, t);
  if (etat.marche == 'attente') avanceAttente(t);
  else avanceTempo(t);
  if (etat.marche) image = requestAnimationFrame(aChaqueImage);
}

/** Va à l'étape `i`. Le jeu continue de là s'il était en marche. */
export function allerA(i) {
  const enMarche = etat.marche;
  arreter();
  dejaTrouvees = null;
  if (i <= bornes().s) neuf = true;
  etat.position = Math.max(0, Math.min(etat.etapes.length - 1, i));
  allume(attendues(etat.position));
  partition.placeCurseur(etat.position, true);
  auRepos();
  if (enMarche) demarrer();
}
export const auDebut = () => etat.pret && allerA(bornes().s);

/** Notes immobiles au-dessus du clavier. */
export function auRepos() {
  affiche = etat.etapes[etat.position]?.sec || 0;
  dessineChute(affiche);
}

function termine() {
  const mode = etat.marche;
  arreter();
  neuf = true;
  etat.position = bornes().s;
  allume([]);
  partition.placeCurseur(etat.position, true);
  auRepos();
  memorise();
  if (mode != 'ecoute')
    montreBilan(mode, {
      travailler: mesures => {
        if (!definitBoucle(mesures)) return;
        allerA(etat.plage.s);
        demarrer();
      },
      rejouer: demarrer,
    });
}

/** Enregistre où l'on en est. */
export function memorise() {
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
/**
 * Compte la note `k`, jouée à l'instant `t`, pour l'étape la plus proche qui l'attend encore :
 * une seule frappe ne valide pas plusieurs notes répétées.
 */
function compte(k, t) {
  const possibles = etat.ecoutes.filter(e => e.d.att.includes(k) && !e.d.ok.has(k));
  if (!possibles.length) return;
  const ecart = e => Math.abs((e.at ?? t) - t);
  possibles.reduce((a, b) => (ecart(b) < ecart(a) ? b : a)).d.ok.add(k);
}

function ecouteMicro({ haut, bas, bref }, t) {
  const entendues = new Set();
  for (const { d } of etat.ecoutes) {
    const avant = new Set(d.ok);
    for (const k of d.trame(haut, bas, t, bref))
      if (!avant.has(k)) {
        entendues.add(k);
        d.ok.delete(k);
      }
  }
  for (const k of entendues) {
    compte(k, t - LATENCE_MICRO);
    // les autres étapes qui attendent cette note doivent entendre une nouvelle attaque
    for (const { d } of etat.ecoutes) if (d.att.includes(k) && !d.ok.has(k)) d.reprend(k, t);
  }
}

/** Note certaine, venue du clavier MIDI ou de l'écran. */
function noteCertaine(k) {
  if (!etat.marche || !etat.ecoutes.length) return;
  if (etat.ecoutes.some(e => e.d.att.includes(k))) compte(k, ac.currentTime);
  else fausseNote(k);
}

function fausseNote(k) {
  clignoteRouge(k);
  if (etat.marche != 'attente') return;
  rate = true;
  const proche = etat.ecoutes[0].d.att.reduce((x, y) => (Math.abs(y - k) < Math.abs(x - k) ? y : x));
  info(k > proche ? 'Trop haut' : 'Trop bas', 'ko');
  setTimeout(() => etat.marche == 'attente' && ditAttendues(), 900);
}

/** Accord assez complet : le micro peut manquer une note d'un accord de trois ou plus. */
function assez(d) {
  return (
    d.fini() ||
    (reglages.souple && source == 'Micro' && d.att.length > 2 && d.ok.size >= Math.ceil(d.att.length * 0.6))
  );
}

// ---------- « M'attendre » ----------
let rate = false, // une fausse note a été jouée sur cette étape
  nbTrouvees = 0,
  derniere = 0, // instant de la dernière bonne note
  derniereErreur = 0,
  doute = null, // fausse note entendue au micro, à confirmer : {k, t}
  affiche = 0; // position dessinée, qui rejoint l'étape en douceur

function ditAttendues() {
  const [e] = etat.ecoutes;
  if (!e) return;
  const noms = [...e.d.att]
    .sort((x, y) => x - y)
    .map(nomNote)
    .filter(Boolean)
    .join(' + ');
  info(noms ? 'À toi : ' + noms : 'À toi');
}

/** Attend la prochaine étape à jouer. `precedentes` : notes que l'on vient d'entendre. */
function vise(t = ac.currentTime, precedentes = null) {
  const { s, e } = bornes();
  let i = etat.position;
  while (i < e && !attendues(i).length) i++;
  if (i >= e) {
    if (!etat.plage) {
      termine();
      return;
    }
    // boucle : nouveau passage
    acquiert();
    etat.resultats = {};
    partition.dessinePoints();
    for (i = s; i < e && !attendues(i).length;) i++;
    if (i >= e) {
      arreter();
      toast('Aucune note à jouer dans cette boucle avec cette main.');
      return;
    }
  }
  etat.position = i;
  const notes = attendues(i),
    d = new Ecoute(ac.sampleRate, reglages.seuil);
  d.attendre(
    notes.map(n => n.k),
    t,
    precedentes,
  );
  if (dejaTrouvees?.i == i) for (const k of dejaTrouvees.ok) if (d.att.includes(k)) d.ok.add(k);
  etat.ecoutes = [{ d, i }];
  rate = false;
  nbTrouvees = 0;
  derniere = 0;
  derniereErreur = 0;
  doute = null;
  allume(notes);
  ditAttendues();
}

function avanceAttente(t) {
  const [e] = etat.ecoutes;
  if (!e) return;
  const { d } = e;
  if (d.ok.size != nbTrouvees) {
    nbTrouvees = d.ok.size;
    derniere = t;
    d.ok.forEach(valide);
  } else if (!nbTrouvees) {
    // le micro doute parfois à l'attaque : on n'annonce une erreur que si la bonne note n'arrive pas
    if (d.faux && !doute && t - derniereErreur > 1) doute = { k: d.faux, t };
    if (doute && t - doute.t > 0.3) {
      derniereErreur = t;
      fausseNote(doute.k);
      doute = null;
    }
  }
  if (d.fini() || (assez(d) && t - derniere > 0.35)) {
    etapeSuivante(!rate, d.att);
    if (!etat.marche) return;
  }
  affiche += (etat.etapes[etat.position].sec - affiche) * 0.22;
  dessineChute(affiche);
  partition.placeCurseur(etat.position);
}

function etapeSuivante(ok, entendues = null) {
  entendues?.forEach(clignoteVert);
  if (ok) partition.coche();
  note(etat.position, ok);
  etat.position++;
  dejaTrouvees = null;
  vise(ac.currentTime, entendues);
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
  if (reglages.decompte) {
    const mesure = etapes.slice(0, position + 1).findLast(s => s.debutMesure) || etapes[0],
      n = mesure.nbTemps < 3 ? mesure.nbTemps * 2 : mesure.nbTemps,
      duree = mesure.temps / vitesse;
    for (let k = 0; k < n; k++) clic(base + k * duree, !k);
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
        if (t >= fin + (marche == 'tempo' ? TOLERANCE_APRES + 0.05 : 0)) termine();
        return;
      }
      base = Math.max(fin, t);
      baseSec = etapes[s].sec;
      prochaine = s;
      resProgramme = {};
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
    if (reglages.metro) etape.clics.forEach((c, k) => clic(at + c / etat.vitesse, !k));
    file.push({ at, i: prochaine, res: resProgramme });
    const notes = marche == 'tempo' ? attendues(prochaine) : [];
    if (notes.length) {
      const d = new Ecoute(ac.sampleRate, reglages.seuil);
      d.attendre(
        notes.map(n => n.k),
        Math.max(t - 0.05, at - TOLERANCE_AVANT),
      );
      etat.ecoutes.push({ d, i: prochaine, at, limite: at + TOLERANCE_APRES, res: resProgramme });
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
  if (change || avant != tenues.length) allume(tenues);
  if (etat.marche == 'tempo') jugeTempo(t, change || avant != tenues.length);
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
    note(e.i, ok, e.res);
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
  for (const h of ['r', 'l']) presse($('h' + h), etat.mains[h]);
  presse($('ecouter'), mode == 'ecoute');
  $('attend').setAttribute('aria-checked', String(mode == 'attente'));
  if (!etat.marche) ditConsigne();
}
export function basculeAttente() {
  arreter();
  if (ecouteSeule()) {
    // sans main choisie, il n'y a personne à attendre : on les allume
    etat.mains = { r: true, l: !$('hl').disabled };
    memoire.ecrire('mains2', { r: true, l: true });
    reglages.attendre = true;
    if (etat.pret) allume(attendues(etat.position));
  } else reglages.attendre = !reglages.attendre;
  gardeReglages();
  choisitMode();
  if (etat.pret) auRepos();
}

let mainsAvant = null; // mains à rallumer en quittant l'écoute
/** Pupitre joue tout, l'élève écoute. Un second toucher rend la main. */
export function basculeEcoute() {
  arreter();
  if (ecouteSeule()) etat.mains = mainsAvant ?? { r: true, l: !$('hl').disabled };
  else {
    mainsAvant = etat.mains;
    etat.mains = { r: false, l: false };
  }
  choisitMode();
  if (!etat.pret) return;
  allume(attendues(etat.position));
  auRepos();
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
  const jouait = etat.marche;
  etat.mains[h] = !etat.mains[h];
  memoire.ecrire('mains2', etat.mains);
  const [e] = etat.ecoutes;
  // en pleine attente, changer de main ne fait pas perdre les notes déjà trouvées
  if (jouait == 'attente' && !ecouteSeule() && e) {
    choisitMode();
    dejaTrouvees = { i: e.i, ok: [...(dejaTrouvees?.ok || []), ...e.d.ok] };
    vise();
    return;
  }
  arreter();
  choisitMode();
  if (!etat.pret) return;
  allume(attendues(etat.position));
  auRepos();
}

// ---------- Boucle ----------
/** Répète ces mesures, ou plus rien avec null. Rend false si aucune n'est jouée. */
export function definitBoucle(mesures) {
  const plage = mesures && etapesDeBoucle(mesures),
    impossible = mesures && !plage;
  if (impossible) {
    toast('Cette mesure ne peut pas être répétée.');
    mesures = null;
  }
  etat.boucle = mesures;
  etat.plage = plage || null;
  neuf = true;
  partition.dessineFonds();
  montreBoucle();
  if (!etat.marche) auRepos();
  return !impossible;
}
/** Boucle choisie sur la partition : le jeu, s'il était en marche, repart du début de la zone. */
export function changeBoucle(mesures) {
  const jouait = etat.marche;
  if (mesures) arreter(); // retirer la boucle n'interrompt rien
  if (!definitBoucle(mesures) || !mesures) return;
  const { s, e } = etat.plage,
    dedans = etat.position >= s && etat.position < e;
  // la zone reste à l'écran : on ne déplace la lecture que si elle en est sortie
  if (!dedans) allerA(s);
  if (jouait) demarrer();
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
  if (etat.marche || !etat.pret || etat.enPage) return;
  const i = partition.etapeSousCurseur();
  if (i == etat.position) return;
  dejaTrouvees = null;
  neuf = true;
  etat.position = i;
  allume(attendues(i));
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
  arreter();
  // tant que la partition n'est pas chargée, rien ne doit toucher à la précédente
  etat.pret = false;
  $('go').disabled = true;
  etat.morceau = m;
  etat.resultats = {};
  etat.suspectes = [];
  etat.position = 0;
  dejaTrouvees = null;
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
  if (etat.marche) arreter();
  else memorise();
  allume([]);
  $('jeu').hidden = true;
  pleinEcran(false);
  $('bib').hidden = false;
  etat.morceau = null;
  message('');
}

/** À refaire quand la place change (rotation de l'iPad, taille choisie). */
export function regrave() {
  if (!etat.pret) return;
  dessineClavier();
  allume(attendues(etat.position));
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
}
export function changeAffichage() {
  const i = AFFICHAGES.findIndex(a => a.nom == etat.affichage);
  etat.affichage = AFFICHAGES[(i + 1) % AFFICHAGES.length].nom;
  memoire.ecrire('affichage', etat.affichage);
  montreAffichage();
  toast(AFFICHAGES.find(a => a.nom == etat.affichage).titre);
  if (!etat.pret) return;
  arreter();
  $('view').scrollLeft = $('view').scrollTop = 0;
  dessineClavier();
  allume(attendues(etat.position));
  partition.graver();
  montreBoucle();
  auRepos();
}
export { choisitMode };

// ---------- Interruptions ----------
quandJoue({
  note: noteCertaine,
  perte() {
    arreter();
    toast("Le micro s'est arrêté. Touche ▶ pour reprendre.");
  },
});
quandCoupure(() => {
  if (!etat.marche) return;
  arreter();
  toast('Son interrompu. Touche ▶ pour reprendre.');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    // iOS coupe le micro en arrière-plan : les notes compteraient comme ratées
    if (etat.marche && etat.marche != 'ecoute') arreter();
  } else if (etat.marche) gardeEcran(session);
});
