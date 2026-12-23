// Vérifie au micro que les notes attendues viennent d'être jouées.
// On ne transcrit pas tout : chaque note attendue est comparée à ses voisines (demi-ton, ton),
// harmonique par harmonique, en ignorant les harmoniques brouillés par les autres notes attendues.

const DELAI_ATTAQUE = 0.11, // s : durée pendant laquelle l'attaque précédente fait encore monter le spectre
  FENETRE_GRAVE = 0.34, // s : durée de la fenêtre d'analyse des notes sous do4
  FENETRE_AIGUE = 0.17,
  CHUTE_MAX = 12, // dB : une note rejouée n'est pas beaucoup plus faible que la précédente
  REJEU_MIN = 60, // notes assez espacées en fréquence, et sans battements, pour le spectre bref
  REJEU_MAX = 79,
  NIVEAU_MIN = -80, // dB : en dessous, c'est du bruit
  SOUS_OCTAVES = [12, 19, 24]; // notes plus graves dont un harmonique tombe sur la note attendue

export class Ecoute {
  constructor(frequence, seuil = 5) {
    this.sr = frequence;
    this.seuil = seuil; // dB : montée qui compte comme une attaque
    this.att = []; // notes attendues
    this.ok = new Set(); // notes entendues
    this.faux = 0; // fausse note entendue à cet instant, ou 0
    this.attendre([], 0);
  }
  /** Fréquence de l'harmonique `h`, avec la légère inharmonicité des cordes de piano. */
  static freq(k, h) {
    return 440 * 2 ** ((k - 69) / 12) * h * Math.sqrt(1 + 0.0003 * h * h);
  }
  /** Harmoniques à écouter : les plus graves sont peu audibles dans le bas du clavier. */
  static rangs(k) {
    const premier = k < 43 ? 3 : k < 52 ? 2 : 1,
      dernier = k < 48 ? 9 : k < 60 ? 6 : k < 76 ? 4 : 2,
      rangs = [];
    for (let h = premier; h <= dernier; h++) rangs.push(h);
    return rangs;
  }
  /** Vrai si la fréquence `f` n'est pas couverte par un harmonique des notes `autres`. */
  static propre(f, autres, largeur) {
    return !autres.some(a => {
      for (let h = 1; h <= 12; h++) {
        const g = Ecoute.freq(a, h);
        if (Math.abs(f - g) < Math.max(largeur, f * 0.018)) return true;
        if (g > f * 1.1) break;
      }
      return false;
    });
  }
  /**
   * Commence à attendre `notes` à l'instant `t`.
   * `precedentes` : notes que l'on vient d'entendre et dont l'attaque dure peut-être encore.
   */
  attendre(notes, t, precedentes = null) {
    this.att = [...new Set(notes)];
    this.ok = new Set();
    this.min = {}; // niveau le plus bas depuis le début, par note et harmonique
    this.vu = {}; // images consécutives où la note est reconnue
    this.vf = {}; // images consécutives où une voisine sonne à la place
    this.t0 = t;
    this.faux = 0;
    this.plan = {};
    for (const k of this.att) {
      const autres = this.att.filter(x => x !== k),
        largeur = k >= 60 ? 14 : 9, // Hz : largeur d'un pic selon la fenêtre
        propre = f => Ecoute.propre(f, autres, largeur),
        rangs = Ecoute.rangs(k),
        seuls = rangs.filter(h => propre(Ecoute.freq(k, h))),
        voisines = [-1, 1, -2, 2]
          .filter(d => !this.att.includes(k + d))
          .map(d => ({ k: k + d, h: seuls.filter(h => propre(Ecoute.freq(k + d, h))) }))
          .filter(v => v.h.length);
      // Après une note sans rapport, on écoute tout de suite : un jeu rapide n'attend pas.
      // Après la même note (ou une note qui partage ses harmoniques), l'attaque déjà comptée
      // continue de monter : il faut la voir redescendre avant d'en chercher une autre.
      const liee = !!precedentes && rangs.some(h => !Ecoute.propre(Ecoute.freq(k, h), precedentes, largeur));
      this.plan[k] = {
        rangs: seuls.length ? seuls : rangs,
        voisines,
        liee,
        crete: -Infinity,
        debut: t + (!precedentes ? DELAI_ATTAQUE : liee ? (k >= 60 ? FENETRE_AIGUE : FENETRE_GRAVE) : 0),
      };
    }
  }
  /** La note `k` vient de compter ailleurs : n'accepter ici qu'une nouvelle attaque. */
  reprend(k, t) {
    for (const id in this.min) if (Math.floor(id / 100) == k) delete this.min[id];
    this.vu[k] = 0;
    const { rangs, voisines } = this.plan[k];
    this.plan[k] = {
      rangs,
      voisines,
      liee: true,
      crete: -Infinity,
      debut: t + (k >= 60 ? FENETRE_AIGUE : FENETRE_GRAVE),
    };
  }
  /** Niveau (dB) du pic de l'harmonique `h` de la note `k`. */
  pic(k, h, spectre) {
    const bin = this.sr / (spectre.length * 2),
      x = Ecoute.freq(k, h) / bin,
      d = Math.max(0.6, x * 0.009);
    let m = -100;
    for (let i = Math.round(x - d); i <= Math.round(x + d) && i < spectre.length; i++)
      if (spectre[i] > m) m = spectre[i];
    return m;
  }
  /**
   * Analyse une image à l'instant `t`. `haut`, `bas` : spectres sur 170 et 340 ms, qui séparent les
   * demi-tons. `bref` : spectre sur 40 ms, qui sépare deux attaques rapprochées de la même note.
   */
  trame(haut, bas, t, bref = null) {
    this.faux = 0;
    const lus = {},
      lire = (k, h, s) => {
        const id = k * 100 + h;
        if (!(id in lus)) {
          lus[id] = this.pic(k, h, s);
          this.min[id] = Math.min(this.min[id] ?? lus[id], lus[id]);
        }
        return lus[id];
      };
    for (const k of this.att) {
      const spectre = k >= 60 ? haut : bas,
        plan = this.plan[k];
      if (plan.liee) this.suitAttaque(k, plan, spectre, bref, t);
      if (t < plan.debut) {
        if (!plan.liee || !(plan.redescend || plan.reprise)) continue;
        plan.debut = t; // le son redescend : l'attaque précédente est finie
      }
      // niveau moyen et montée moyenne depuis le creux
      const moyenne = (j, rangs) => {
        let niveau = 0,
          creux = 0;
        for (const h of rangs) {
          niveau += lire(j, h, spectre);
          creux += this.min[j * 100 + h];
        }
        return { niveau: niveau / rangs.length, monte: (niveau - creux) / rangs.length };
      };
      const note = moyenne(k, plan.rangs),
        paires = plan.voisines.map(v => ({ k: v.k, ici: moyenne(k, v.h), la: moyenne(v.k, v.h) })),
        graves = this.att.length > 1 ? [] : SOUS_OCTAVES.map(d => this.fondamentale(k - d, haut, bas, lire));
      if (this.ok.has(k)) continue;
      // la note résonnait déjà : une nouvelle attaque monte moins
      const sonnait =
        paires.length > 0 && paires.every(p => p.ici.niveau - p.ici.monte > p.la.niveau - p.la.monte + 6);
      const montee = sonnait ? this.seuil * 0.7 : this.seuil,
        // remontée brève, puis le temps que les voisines apparaissent dans le spectre long
        rejouee =
          plan.reprise > 0 &&
          t - plan.reprise >= 0.05 &&
          paires.length > 0 &&
          paires.every(p => p.ici.niveau >= p.la.niveau + 8 && p.la.monte < 4);
      const bon =
        note.niveau > NIVEAU_MIN &&
        (!plan.liee || note.niveau >= plan.crete - CHUTE_MAX) && // sinon : simple battement des cordes
        (rejouee ||
          (note.monte >= montee &&
            paires.every(
              p => p.ici.niveau >= p.la.niveau + 3 && (sonnait || p.ici.monte >= p.la.monte - 1),
            ))) &&
        // une note plus grave vient d'être jouée : ce qu'on entend est son harmonique
        !graves.some(g => g.monte >= this.seuil && g.niveau > note.niveau - 6);
      // une voisine vient d'être attaquée, nettement plus fort que la note attendue : fausse note
      for (const { k: v, ici, la } of paires) {
        const fausse =
          la.monte >= this.seuil + 3 &&
          la.niveau > ici.niveau + 8 &&
          la.monte > ici.monte + 5 &&
          paires.every(p => la.niveau >= p.la.niveau);
        this.vf[v] = fausse ? (this.vf[v] || 0) + 1 : 0;
        if (this.vf[v] >= 3) this.faux = v;
      }
      this.vu[k] = bon ? (this.vu[k] || 0) + 1 : 0;
      if (this.vu[k] >= 2) this.ok.add(k);
    }
    return this.ok;
  }
  /**
   * Suit une note qui sonne déjà. Le spectre long redescend-il ? Le spectre bref remonte-t-il
   * d'un coup ? Le second cas repère la même note rejouée vite, là où le spectre long ne bouge plus.
   */
  suitAttaque(k, plan, spectre, bref, t) {
    const niveau = s => plan.rangs.reduce((a, h) => a + this.pic(k, h, s), 0) / plan.rangs.length,
      long = niveau(spectre);
    if (!this.ok.has(k)) plan.crete = Math.max(plan.crete, long);
    plan.redescend = long < plan.crete - 0.5;
    if (!bref || k < REJEU_MIN || k > REJEU_MAX) return;
    const n = niveau(bref),
      passe = (plan.passe ??= []); // niveaux des dernières images
    plan.creteBref = Math.max(plan.creteBref ?? n, n);
    plan.creux ||= n < plan.creteBref - 1;
    while (passe.length && passe[0].t < t - 0.08) passe.shift();
    if (plan.creux && !plan.reprise && passe.some(x => n - x.n >= this.seuil * 0.6)) plan.reprise = t;
    if (plan.reprise && t - plan.reprise > 0.4) plan.reprise = 0;
    passe.push({ t, n });
  }
  /** Niveau et montée de la fondamentale d'une note plus grave que celle attendue. */
  fondamentale(k, haut, bas, lire) {
    const niveau = lire(k, 1, k >= 60 ? haut : bas);
    return { niveau, monte: niveau - this.min[k * 100 + 1] };
  }
  fini() {
    return this.att.every(k => this.ok.has(k));
  }
}
