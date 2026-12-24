// État partagé du lecteur. Les modules le lisent librement ; chaque champ a un seul propriétaire,
// indiqué ci-dessous, sauf les réglages que l'écran de réglages modifie.
import { memoire } from './util.js';

export const etat = {
  // partition.js
  etapes: [], // instants du morceau, reprises dépliées : {sec, mi, m, x, notes, clics, …}
  cadres: [], // rectangle de chaque mesure gravée
  total: 0, // durée en secondes à 100 %
  suspectes: [], // numéros des mesures peut-être mal lues
  pret: false,
  affichage: memoire.lire('affichage', 'tout'), // 'tout', 'partition' ou 'clavier'
  get enPage() {
    return this.affichage == 'partition'; // partition entière au lieu de la ligne qui défile
  },
  tenue: false, // l'élève pousse la partition : le jeu ne la fait plus défiler (principal.js, boucle.js)
  // lecteur.js
  morceau: null,
  position: 0, // étape courante
  marche: null, // mode en cours de jeu, ou null à l'arrêt
  mode: 'ecoute', // déduit des mains : voir choisitMode
  vitesse: memoire.lire('vitesse', 100) / 100,
  boucle: null, // [première mesure, dernière mesure]
  plage: null, // étapes de la boucle : {s, e, fin}
  ecoutes: [], // notes attendues en ce moment : {d: Ecoute, i, …}, voir lecteur.js
  resultats: {}, // étape -> {ok, mains, erreurs, fausses}, voir resultats.js
  mains: memoire.lire('mains2', { r: true, l: true }), // mains que joue l'élève
};

export const reglages = {
  noms: 'fr',
  metro: false,
  decompte: true,
  souple: true,
  attendre: true,
  lecture: false, // apprendre à lire : pas d'aide avant deux erreurs ou quelques secondes
  sensibilite: 0.5, // du micro, de 0 à 1
  zoom: 1,
  ...memoire.lire('reglages', {}),
};
export const gardeReglages = () => memoire.ecrire('reglages', reglages);

/** Aucune main choisie : Pupitre joue tout, l'élève écoute. */
export const ecouteSeule = () => !etat.mains.r && !etat.mains.l;
/** « Mode lecture » en vigueur : il faut une partition à lire et quelqu'un qui joue. */
export const enLecture = () => reglages.lecture && !ecouteSeule() && etat.affichage != 'clavier';
/** Une main est-elle en jeu ? Les autres portées (chant, autre instrument) sonnent toujours. */
export const active = main => ecouteSeule() || (etat.mains[main] ?? true);
/** Notes que l'élève doit jouer : jamais celles des portées qui ne sont pas les siennes. */
export const attendues = i => etat.etapes[i].notes.filter(n => n.h != 'o' && active(n.h));

/**
 * Étapes à jouer pour répéter les mesures `a` à `b`. Avec une reprise, ces mesures passent plusieurs
 * fois : on prend la suite ininterrompue qui en contient le plus, sans rejouer celles déjà couvertes.
 */
export function etapesDeBoucle([a, b]) {
  const { etapes, total } = etat,
    suites = [];
  let suite = null;
  etapes.forEach((x, i) => {
    if (x.mi < a || x.mi > b) {
      suite = null;
      return;
    }
    if (!suite) suites.push((suite = []));
    const p = suite.at(-1);
    if (p?.mi == x.mi && !x.debutMesure) p.e = i + 1;
    else suite.push({ mi: x.mi, s: i, e: i + 1 });
  });
  const variete = l => new Set(l.map(p => p.mi)).size;
  let mieux = null;
  for (let l of suites) {
    const n = variete(l);
    while (l.length > 1 && variete(l.slice(0, -1)) == n) l = l.slice(0, -1);
    while (l.length > 1 && variete(l.slice(1)) == n) l = l.slice(1);
    if (!mieux || n > mieux.n) mieux = { n, l };
  }
  if (!mieux) return null;
  const e = mieux.l.at(-1).e;
  return { s: mieux.l[0].s, e, fin: e < etapes.length ? etapes[e].sec : total };
}
