// L'exercice « Oreille » sans son ni affichage : quelle note demander, que vaut une réponse, quoi retenir.
import { Progres } from './progres.js';

export const DO = 60, // la note repère, et le bas du clavier affiché
  RECENTES = 20, // réponses qui font la justesse affichée
  DOUBLE = 0.6; // s : deux fausses notes plus proches peuvent venir de la même frappe
const NOIRES = [61, 63, 66, 68, 70],
  MODES = {
    // avec do comme repère, sur une octave : le do aigu est une note à part
    repere: { ordre: [60, 62, 64, 65, 67, 69, 71, 72, ...NOIRES] },
    // le même, sur trois octaves : seul le nom de la note compte
    octaves: { ordre: [60, 62, 64, 65, 67, 69, 71, ...NOIRES], libre: true },
    // sans repère : des notes éloignées d'abord
    absolu: { ordre: [60, 64, 67, 69, 62, 65, 71, ...NOIRES], libre: true, seul: true },
  },
  DEPART = 3;

/** La même note, une ou plusieurs octaves plus loin, dans l'octave affichée. */
export const ramene = k => DO + (k % 12);

export class Partie {
  /** `mode` : 'repere', 'octaves' ou 'absolu'. */
  constructor(mode, hasard = Math.random) {
    this.mode = mode;
    this.hasard = hasard;
    const { ordre, libre = false, seul = false } = MODES[mode];
    this.ordre = ordre;
    this.libre = libre; // l'octave ne compte pas
    this.seul = seul; // aucune note repère
    this.progres = new Progres('oreille.' + mode);
    // sur plusieurs octaves, on repart des notes déjà apprises sur une seule
    if (mode == 'octaves' && !this.commencee)
      this.progres.donnees.ouvertes = new Progres('oreille.repere')
        .enJeu(MODES.repere.ordre, DEPART)
        .filter(id => id != DO + 12).length;
    this.serie = 0;
    this.id = null; // note demandée, dans l'octave affichée
    this.k = 0; // hauteur à faire entendre
    this.octave = null; // son écart à `id`
    this.etat = 'fini'; // 'question', 'retrouve' (après une erreur) ou 'fini'
    this.passees = []; // les deux dernières questions
  }
  get commencee() {
    return !!this.recentes.length;
  }
  get recentes() {
    return (this.progres.donnees.recentes ??= []);
  }
  get notes() {
    return this.progres.enJeu(this.ordre, DEPART);
  }
  get record() {
    return this.progres.meilleur('serie');
  }
  /** Part de bonnes réponses parmi les dernières, ou null au tout début. */
  get justesse() {
    const L = this.recentes;
    return L.length < 5 ? null : L.reduce((a, b) => a + b, 0) / L.length;
  }

  /** Tire la question suivante. */
  suivante() {
    const [a, b] = this.passees,
      // une même note peut revenir une fois, sinon la précédente serait éliminée d'avance
      id = this.progres.choisit(this.notes, a === b ? a : null, this.hasard),
      octaves = this.libre ? [-12, 0, 12].filter(d => !this.seul || d != this.octave) : [0];
    this.octave = octaves[Math.floor(this.hasard() * octaves.length)];
    this.k = id + this.octave;
    this.passees = [id, a];
    this.id = id;
    this.etat = 'question';
    this.doute = -9;
  }

  /**
   * L'élève joue `k` à l'instant `t`. `piano` : sur un vrai piano, toute octave convient. `micro` : la note a pu
   * être mal entendue. Rend 'juste', 'faux', 'doute' (à rejouer), 'retrouvee', 'encore' ou null (rien à faire).
   */
  repond(k, { piano = false, micro = false, t = 0, ms = 0 } = {}) {
    if (this.etat == 'fini') return null;
    const libre = this.libre || piano,
      juste = libre ? k % 12 == this.id % 12 : k == this.id;
    if (this.etat == 'retrouve') {
      if (juste) this.etat = 'fini';
      return juste ? 'retrouvee' : 'encore';
    }
    if (!juste && micro) {
      if (this.doute < 0) {
        this.doute = t;
        return 'doute';
      }
      if (t - this.doute < DOUBLE) return null;
    }
    this.etat = juste ? 'fini' : 'retrouve';
    this.serie = juste ? this.serie + 1 : 0;
    this.progres.donnees.recentes = [...this.recentes, +juste].slice(-RECENTES);
    this.progres.repond(this.id, juste, Math.min(ms, 20000), juste ? null : libre ? ramene(k) : k);
    this.progres.record('serie', this.serie);
    return juste ? 'juste' : 'faux';
  }

  /** Une note de plus si toutes celles en jeu sont sues. Rend la nouvelle, ou null. */
  avance() {
    return this.progres.avance(this.ordre, DEPART);
  }

  /** Par note déjà entendue : `{id, justes, vues}` sur ses dernières réponses. */
  parNote() {
    return this.ordre
      .map(id => ({ id, suite: this.progres.donnees.questions[id]?.suite ?? [] }))
      .filter(x => x.suite.length)
      .map(({ id, suite }) => ({ id, justes: suite.reduce((a, b) => a + b, 0), vues: suite.length }));
  }
  /** Les confusions les plus fréquentes, sans les notes que l'élève ne rate plus : `{id, pour, fois}`. */
  confusions(max = 3) {
    return this.parNote()
      .filter(x => x.justes < x.vues)
      .flatMap(({ id }) =>
        Object.entries(this.progres.suivi(id).confusions).map(([pour, fois]) => ({ id, pour: +pour, fois })),
      )
      .sort((a, b) => b.fois - a.fois)
      .slice(0, max);
  }
}
