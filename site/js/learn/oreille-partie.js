// L'exercice « Oreille » sans son ni affichage : que demander, que vaut une réponse, quoi retenir.
import { PALIERS, suites } from './melodies.js';
import { ACQUIS, Progres } from './progres.js';

export const DO = 60, // le bas du clavier affiché
  REPERES = { do: DO, la: 69, aucun: null }; // la3 : le la du diapason, 440 Hz
const GAMME = [60, 62, 64, 65, 67, 69, 71, 72],
  DOUZE = [60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72],
  DOUBLE = 0.6, // s : deux fausses notes plus proches peuvent venir de la même frappe
  FRAPPE = 0.35, // s : la même chose dans une dictée, où les notes s'enchaînent
  MEMOIRE = 6, // dictées passées qui ne reviennent pas tout de suite
  SERIE_PALIER = 3; // dictées justes (ou fausses) de suite qui changent les intervalles

/** `notes` : les réponses possibles. `longueur` : nombre de notes à rejouer. `noires` : touches noires aussi. */
export const NIVEAUX = [
  { titre: 'Do à sol', detail: 'Cinq notes voisines.', notes: [60, 62, 64, 65, 67] },
  { titre: 'La gamme de do', detail: 'Toutes les touches blanches.', notes: GAMME },
  {
    titre: 'Premières touches noires',
    detail: 'La gamme, avec fa♯ et si♭.',
    notes: [60, 62, 64, 65, 66, 67, 69, 70, 71, 72],
  },
  { titre: 'Les douze notes', detail: 'Toutes les touches, blanches et noires.', notes: DOUZE },
  {
    titre: 'Dictée de deux notes',
    detail: 'À rejouer dans l’ordre, dans la gamme.',
    notes: GAMME,
    longueur: 2,
  },
  { titre: 'Dictée de trois notes', detail: 'Une courte mélodie dans la gamme.', notes: GAMME, longueur: 3 },
  { titre: 'Dictée de quatre notes', detail: 'Une mélodie dans la gamme.', notes: GAMME, longueur: 4 },
  {
    titre: 'Dictée de cinq notes',
    detail: 'Une mélodie avec au moins une touche noire.',
    notes: DOUZE,
    longueur: 5,
    noires: true,
  },
];

/** La même note, une ou plusieurs octaves plus loin, dans l'octave affichée. */
export const ramene = k => DO + (k % 12);
/** `k` à l'octave la plus proche de `cible`. */
const pres = (k, cible) => k + 12 * Math.round((cible - k) / 12);

export class Partie {
  /** `repere` : 'do', 'la' ou 'aucun'. `trois` : sur trois octaves, où seul le nom de la note compte. */
  constructor({ niveau = 2, repere = 'do', trois = false } = {}, hasard = Math.random) {
    const { notes, longueur = 1, noires = false } = NIVEAUX[niveau - 1];
    this.niveau = niveau;
    this.hasard = hasard;
    this.libre = trois;
    this.longueur = longueur;
    this.noires = noires;
    this.dictee = longueur > 1;
    this.repere = REPERES[repere];
    this.seul = this.repere == null; // aucune note repère
    // sans repère, une dictée ne peut pas se nommer : sa première note est dite, les intervalles font le reste
    this.donnee = this.dictee && this.seul;
    this.notes = trois && !this.dictee ? notes.filter(k => k != DO + 12) : notes;
    // trouver une note par son intervalle ne dit rien de l'oreille sans repère : suivi à part
    this.progres = new Progres('oreille.' + (this.donnee ? 'intervalles' : repere));
    /** Ce qui est propre au niveau : dernières réponses, palier d'intervalles, réussite. */
    this.bloc = (this.progres.donnees.niveaux ??= {})[niveau] ??= {
      recentes: [],
      palier: 0,
      elan: 0, // réponses justes de suite à ce palier, ou fausses si négatif
      larges: 0, // dictées faites avec tous les intervalles
      acquis: false,
    };
    this.serie = 0;
    this.suite = []; // notes demandées, dans l'octave affichée
    this.joues = []; // ce que l'élève a répondu, note par note
    this.octave = null; // écart entre `suite` et ce qu'il faut faire entendre
    this.etat = 'fini'; // 'question', 'retrouve' (une note, après une erreur) ou 'fini'
    this.rang = 0; // questions posées
    this.vues = {}; // rang de la dernière question sur chaque note
    this.passees = []; // les dernières questions, la plus récente d'abord
  }
  /** Note attendue maintenant. */
  get id() {
    return this.suite[this.dictee ? this.joues.length : 0];
  }
  /** Hauteurs à faire entendre. */
  get sons() {
    return this.suite.map(k => k + this.octave);
  }
  get record() {
    return this.progres.meilleur('serie.' + this.niveau);
  }
  /** Réponses qui font la justesse affichée et la réussite du niveau. */
  get fenetre() {
    return this.dictee ? 10 : 20;
  }
  /** Part de bonnes réponses parmi les dernières, ou null au tout début. */
  get justesse() {
    const L = this.bloc.recentes;
    return L.length < 5 ? null : L.reduce((a, b) => a + b, 0) / L.length;
  }
  acquis(niveau) {
    return !!this.progres.donnees.niveaux[niveau]?.acquis;
  }
  /** Intervalles en jeu dans une dictée. */
  get intervalles() {
    return PALIERS.slice(0, this.bloc.palier + 1).map(p => p.nom);
  }

  /** Une note souvent ratée, ou souvent répondue à la place d'une autre, revient plus souvent. */
  poids(id) {
    const prise = this.notes.map(n => {
      const s = this.progres.donnees.questions[n];
      return s?.suite.includes(0) ? (s.confusions[id] ?? 0) / s.total : 0;
    });
    return this.progres.poids(this.cle(id)) + 0.3 * Math.max(...prise);
  }
  pioche(L, poids) {
    const p = L.map(poids);
    let x = this.hasard() * p.reduce((a, b) => a + b, 0);
    return L.find((_, i) => (x -= p[i]) <= 0) ?? L.at(-1);
  }
  /** Une note absente depuis longtemps prend de l'avance : toutes passent, sans ordre à deviner. */
  retard(k) {
    const depuis = this.rang - (this.vues[k] ?? -Infinity);
    return Math.min(2.5, 0.6 + (0.6 * depuis) / this.notes.length);
  }
  tireNote() {
    const [a, b] = this.passees;
    // une même note peut revenir une fois, sinon la précédente serait éliminée d'avance
    return [
      this.pioche(
        a && `${a}` == `${b}` ? this.notes.filter(k => k != a[0]) : this.notes,
        k => this.poids(k) * this.retard(k),
      ),
    ];
  }
  tireSuite() {
    const rangs = suites(this.longueur, this.noires),
      { palier } = this.bloc,
      // les intervalles les plus récents reviennent deux fois plus que chacun des autres
      rang = this.pioche([...Array(palier + 1).keys()], i => (i == palier ? 2 : 1)),
      poids = Object.fromEntries(this.notes.map(k => [k, this.poids(k)]));
    return this.pioche(
      rangs[rang].filter(L => !this.passees.some(p => `${p}` == `${L}`)),
      L =>
        (L.reduce((s, k) => s + poids[k], 0) / L.length) *
        // les notes répétées sont l'exception
        (L.some((k, i) => k == L[i - 1]) ? 0.4 : 1),
    );
  }
  /** Tire la question suivante. */
  suivante() {
    const octaves = this.libre
      ? [-12, 0, 12].filter(d => !this.seul || this.dictee || d != this.octave)
      : [0];
    this.suite = this.dictee ? this.tireSuite() : this.tireNote();
    this.octave = octaves[Math.floor(this.hasard() * octaves.length)];
    this.rang++;
    for (const k of this.suite) this.vues[k] = this.rang;
    this.passees = [this.suite, ...this.passees].slice(0, MEMOIRE);
    this.etat = 'question';
    this.doute = null; // instant où une première erreur a été mise en doute
    this.derniere = -9;
    this.joues = [];
  }
  /** Retire la dernière note répondue d'une dictée. */
  efface() {
    if (this.etat == 'question') this.joues.pop();
  }
  juste(k, id, libre = this.libre) {
    return libre ? k % 12 == id % 12 : k == id;
  }
  /** Sur plusieurs octaves, do et do aigu sont la même note. */
  cle(id) {
    return this.libre ? ramene(id) : id;
  }

  /**
   * L'élève joue `k` à l'instant `t`. `piano` : sur un vrai piano, toute octave convient. `micro` : la note a pu
   * être mal entendue. Rend 'juste', 'faux', 'doute' (à rejouer), 'retrouvee', 'encore', 'note' (dictée à
   * continuer) ou null (rien à faire).
   */
  repond(k, { piano = false, micro = false, t = 0, ms = 0 } = {}) {
    if (this.etat == 'fini') return null;
    const libre = this.libre || piano,
      juste = this.juste(k, this.id, libre);
    if (this.dictee) return this.note(juste ? this.id : libre ? pres(k, this.id) : k, juste, micro, t);
    if (this.etat == 'retrouve') {
      if (juste) this.etat = 'fini';
      return juste ? 'retrouvee' : 'encore';
    }
    if (!juste && micro) {
      if (this.doute == null) {
        this.doute = t;
        return 'doute';
      }
      if (t - this.doute < DOUBLE) return null;
    }
    this.etat = juste ? 'fini' : 'retrouve';
    this.retient(this.id, juste, libre ? ramene(k) : k, Math.min(ms, 20000));
    this.compte(juste);
    return juste ? 'juste' : 'faux';
  }
  /** Une note de dictée. Juste ou faux ne se dit qu'à la fin ; après 'doute', vider `joues`. */
  note(k, juste, micro, t) {
    if (micro && !juste && t - this.derniere < FRAPPE) return null;
    this.derniere = t;
    this.joues = [...this.joues, k];
    if (this.joues.length < this.longueur) return 'note';
    const bilan = this.verdict,
      tout = bilan.every(Boolean);
    if (!tout && micro && this.doute == null) {
      this.doute = t;
      return 'doute';
    }
    this.etat = 'fini';
    this.suite.forEach((id, i) => (!i && this.donnee) || this.retient(id, bilan[i], this.cle(this.joues[i])));
    this.compte(tout);
    return tout ? 'juste' : 'faux';
  }
  /** Note par note : la réponse à la dictée est-elle juste ? */
  get verdict() {
    return this.suite.map((id, i) => this.juste(this.joues[i], id));
  }
  retient(id, juste, choisie, ms = 0) {
    this.progres.repond(this.cle(id), juste, ms, juste ? null : choisie);
  }

  /** Une question de plus. `nouveau` : ce qu'elle change, 'niveau' (réussi), 'plus' (d'intervalles) ou ''. */
  compte(juste) {
    const b = this.bloc,
      dernier = PALIERS.length - 1;
    this.nouveau = '';
    this.serie = juste ? this.serie + 1 : 0;
    b.recentes = [...b.recentes, +juste].slice(-this.fenetre);
    if (this.dictee) {
      if (b.palier == dernier) b.larges++;
      b.elan = juste ? Math.max(0, b.elan) + 1 : Math.min(0, b.elan) - 1;
      const pas = b.elan >= SERIE_PALIER ? 1 : b.elan <= -SERIE_PALIER ? -1 : 0,
        palier = Math.max(0, Math.min(dernier, b.palier + pas));
      if (pas) b.elan = 0;
      if (palier > b.palier) this.nouveau = 'plus';
      if (palier != b.palier) b.larges = 0;
      b.palier = palier;
    }
    const assez = (this.dictee ? b.larges : b.recentes.length) >= this.fenetre;
    if (!b.acquis && assez && this.justesse >= ACQUIS) {
      b.acquis = true;
      this.nouveau = 'niveau';
    }
    this.progres.record('serie.' + this.niveau, this.serie);
    this.progres.garde();
  }

  /** Par note déjà entendue, de la plus grave à la plus aiguë : `{id, justes, vues}` sur ses dernières réponses. */
  parNote() {
    return Object.entries(this.progres.donnees.questions)
      .filter(([, { suite }]) => suite.length)
      .map(([id, { suite }]) => ({ id: +id, justes: suite.reduce((a, b) => a + b, 0), vues: suite.length }));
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
