// Ce que l'élève sait déjà, question par question. Sans affichage : chaque exercice le lit à sa façon.
import { memoire } from '../util.js';

const RECENTES = 20; // réponses gardées pour juger d'une question
export const ACQUIS = 0.9; // part de bonnes réponses récentes qui fait un niveau réussi

export class Progres {
  /** `cle` : une par exercice et par réglage qui change la difficulté (« notes.sol »). */
  constructor(cle) {
    this.cle = 'learn.' + cle;
    this.donnees = { questions: {}, records: {}, ...memoire.lire(this.cle, {}) };
  }
  garde() {
    memoire.ecrire(this.cle, this.donnees);
  }
  /** Suivi d'une question : `suite` (1 juste, 0 faux, la plus récente à la fin), `ms`, `confusions`. */
  suivi(id) {
    return (this.donnees.questions[id] ??= { suite: [], ms: 0, total: 0, confusions: {} });
  }
  /** `ms` : temps de réponse ; `confondue` : ce qui a été répondu à la place. */
  repond(id, juste, ms = 0, confondue = null) {
    const s = this.suivi(id);
    s.suite = [...s.suite, +juste].slice(-RECENTES);
    s.total++;
    if (juste && ms) s.ms = s.ms ? s.ms * 0.8 + ms * 0.2 : ms;
    if (!juste && confondue != null) s.confusions[confondue] = (s.confusions[confondue] ?? 0) + 1;
    this.garde();
  }
  /** Part de bonnes réponses récentes à ces questions, ou null si l'élève n'a pas encore assez répondu. */
  justesse(ids, minimum = 1) {
    const suite = ids.flatMap(id => this.donnees.questions[id]?.suite ?? []);
    return suite.length < minimum ? null : suite.reduce((a, b) => a + b, 0) / suite.length;
  }
  /** Une question neuve, souvent ratée ou lente revient plus souvent. `sauf` : la précédente. */
  poids(id) {
    const { suite = [], ms = 0 } = this.donnees.questions[id] ?? {},
      // une erreur récente pèse plus qu'une ancienne ; deux réponses fictives évitent les extrêmes
      n = suite.reduce((a, _, i) => a + 0.85 ** (suite.length - 1 - i), 1),
      rate = (0.5 + suite.reduce((a, x, i) => a + (1 - x) * 0.85 ** (suite.length - 1 - i), 0)) / n;
    return 0.25 + 2 * rate + Math.min(1, ms / 6000);
  }
  choisit(ids, sauf = null, hasard = Math.random) {
    const L = ids.length > 1 ? ids.filter(id => id !== sauf) : ids;
    let x = hasard() * L.reduce((a, id) => a + this.poids(id), 0);
    return L.find(id => (x -= this.poids(id)) <= 0) ?? L.at(-1);
  }
  /** Garde le meilleur score. Rend true s'il est battu. */
  record(nom, valeur) {
    if (valeur <= (this.donnees.records[nom] ?? 0)) return false;
    this.donnees.records[nom] = valeur;
    this.garde();
    return true;
  }
  meilleur(nom) {
    return this.donnees.records[nom] ?? 0;
  }
}
