// Les notes jouées : à quelle étape chacune compte, et lesquelles sont fausses.
import { Ecoute, Oreille } from '../ecoute.js';
import { attendues, etat, reglages } from './etat.js';
import { ac, vientDeNous } from './son.js';
import { source } from './entrees.js';
import { effaceFausses } from './partition.js';

const ENTREE_MICRO = 0.015, // s : temps que met le son à arriver du micro
  ECART_MIN = 0.03; // s : deux attaques plus proches n'en sont qu'une
export const DOUTE = 0.3; // s : la bonne note peut encore arriver avant qu'une erreur soit annoncée au micro

let oreille = null, // analyse le son du micro
  entendu = 0, // instant jusqu'où le micro a été écouté
  enAvance = []; // « M'attendre » : notes des étapes suivantes déjà jouées, {k, t}

export function ouvreOreille() {
  oreille = new Oreille(ac.sampleRate, { sensibilite: reglages.sensibilite });
  entendu = 0;
  faussesVues.clear();
}
export function fermeOreille() {
  oreille = null;
  oublieEcoutes();
}
export function oublieEcoutes() {
  etat.ecoutes = [];
  enAvance = [];
}
/** Le micro n'entendra pas de note entre ces deux instants. */
export const ignore = (debut, fin) => oreille?.ignore(debut, fin);

/** Le micro fait avancer le jeu, bloc par bloc. Muet depuis une seconde, il ne le retient plus. */
export const suitLeMicro = () => source == 'Micro' && ac.currentTime - entendu < 1;
/**
 * Heure du jeu. Au micro, c'est celle du dernier son écouté : si la page se fige, le son en attente est
 * ensuite jugé à l'heure où il a été joué.
 */
export const maintenant = () => (suitLeMicro() ? Math.min(ac.currentTime, entendu) : ac.currentTime);

/** Commence à écouter l'étape `i`. */
export function arme(i, t, precedentes = null, plus = {}) {
  const d = new Ecoute(oreille);
  d.attendre(
    attendues(i).map(n => n.k),
    t,
    precedentes,
  );
  // `quand` : attaque de chaque note comptée ; `apres` : les attaques d'avant sont celles de l'étape passée ;
  // `fausses` : fausses notes jouées, {k, pour}
  return { d, i, quand: new Map(), apres: -Infinity, fausses: [], ...plus };
}

// ---------- Notes justes ----------
/**
 * Compte la note `k`, attaquée à l'instant `t`. « Au tempo », pour l'étape la plus proche qui l'attend
 * encore. « M'attendre », pour l'étape en cours ; sinon elle est gardée pour les suivantes. Une seule
 * frappe ne valide jamais plusieurs notes répétées. `sure` : ne vient pas du micro. Rend true si elle compte.
 */
export function compte(k, t, sure = false) {
  const possibles = etat.ecoutes.filter(e => e.d.att.includes(k) && !e.d.ok.has(k));
  if (!possibles.length) return false;
  let e = possibles[0];
  if (etat.marche != 'attente') e = laPlusProche(possibles, t);
  else if (e !== etat.ecoutes[0]) {
    enAvance.push({ k, t });
    return false;
  } else if (!sure && t < e.apres + ECART_MIN) return false;
  credite(e, k, t);
  return true;
}
function credite(e, k, t) {
  e.d.ok.add(k);
  e.quand.set(k, t);
  effaceFausses(e.i, k);
}

/**
 * Un bloc de son du micro, fini à l'instant `t`. Les blocs arrivent dans l'ordre, sans trou. Rend true si
 * une note a compté.
 */
export function entend(bloc, t) {
  if (!oreille) return false; // le micro reste ouvert entre deux départs
  oreille.entend(bloc, t);
  entendu = t;
  const entendues = new Map(); // note -> instant de l'attaque
  for (const { d } of etat.ecoutes) {
    const avant = new Set(d.ok);
    d.trame(t);
    for (const k of [...d.ok])
      if (!avant.has(k)) {
        entendues.set(k, d.quand.get(k) - ENTREE_MICRO);
        d.ok.delete(k);
      }
  }
  let comptee = false;
  for (const [k, quand] of entendues) {
    if (!vientDeNous(k, quand) && compte(k, quand)) comptee = true;
    // les autres étapes qui attendent cette note doivent entendre une nouvelle attaque
    for (const { d } of etat.ecoutes) if (d.att.includes(k) && !d.ok.has(k)) d.reprend(k, t, quand);
  }
  return comptee;
}

/** L'étape `suivante` devient celle en cours : ce qui a été joué depuis `passee` compte. */
export function avanceEcoutes(passee, suivante) {
  const limite = Math.max(passee.apres, ...passee.quand.values()) + ECART_MIN;
  suivante.apres = limite - ECART_MIN;
  enAvance = enAvance.filter(({ k, t }) => {
    if (t < limite) return false; // jouée avant son tour
    if (!suivante.d.att.includes(k) || suivante.d.ok.has(k)) return true;
    credite(suivante, k, t);
    return false;
  });
}

/** Accord assez complet : le micro peut manquer une note d'un accord de trois ou plus. */
export function assez(d) {
  return (
    d.fini() ||
    (reglages.souple && source == 'Micro' && d.att.length > 2 && d.ok.size >= Math.ceil(d.att.length * 0.6))
  );
}

// ---------- Fausses notes ----------
/** Étape écoutée dont l'heure est la plus proche de `t`. */
export const laPlusProche = (ecoutes, t) =>
  ecoutes.reduce((a, b) => (a && Math.abs(a.at - t) <= Math.abs(b.at - t) ? a : b), null);

/** La note `k` est écrite à l'étape `i`, pour n'importe quelle main. */
export const ecrite = (k, i) => !!etat.etapes[i]?.notes.some(n => n.k == k);
/**
 * La note `k` n'est pas une erreur à l'étape `i`, même si on ne l'attend pas : l'autre main ou le chant,
 * que l'élève joue aussi, ou un ornement. On remonte jusqu'à la dernière étape qu'il devait jouer.
 */
export function permise(k, i) {
  for (let j = i; j >= 0; j--) {
    const { libres } = etat.etapes[j],
      demandees = attendues(j);
    if (libres.includes(k) || (ecrite(k, j) && !demandees.some(n => n.k == k))) return true;
    if (j < i && demandees.length) return false;
  }
  return false;
}
/** Au micro, une note des étapes voisines est plutôt une note déjà jouée qui sonne, ou une bonne mal entendue. */
export const douteuse = (k, i) => [-2, -1, 0, 1, 2].some(d => ecrite(k, i + d)) || permise(k, i);

const faussesVues = new Map(); // fausse note au micro -> dernier instant où elle sonnait
/** Fausses notes que les `ecoutes` viennent d'entendre. Tant qu'une note sonne, elle ne compte qu'une fois. */
export function nouvellesFausses(t, ecoutes = etat.ecoutes) {
  const fausses = [...new Set(ecoutes.map(e => e.d.faux).filter(Boolean))],
    neuves = fausses.filter(k => !(t - faussesVues.get(k) < DOUTE));
  for (const k of fausses) faussesVues.set(k, t);
  return neuves.filter(k => !vientDeNous(k, t));
}

/** Note attendue que l'élève visait sans doute en jouant `k`. Rien si tout est déjà trouvé. */
export const visee = (k, e) =>
  (e.d?.att ?? [])
    .filter(x => !e.d.ok.has(x))
    .reduce((x, y) => (x != null && Math.abs(x - k) <= Math.abs(y - k) ? x : y), undefined);

/** Erreurs de l'étape, par note attendue. `manquees` : les notes absentes comptent aussi. */
export function erreurs(e, manquees) {
  const n = {};
  for (const { pour } of e.fausses) if (pour != null) n[pour] = (n[pour] ?? 0) + 1;
  if (manquees) for (const k of e.d.att) if (!e.d.ok.has(k)) n[k] ??= 1;
  return n;
}
