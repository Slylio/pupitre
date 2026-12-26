// Lecture de notes, sans affichage : notes et niveaux, tirage, allure, étendue du clavier.
// Les notes s'écrivent ici à l'anglaise : C4 est le do central, F#4 et Bb4 sont altérées.

const LETTRES = 'CDEFGAB',
  DEMI_TONS = [0, 2, 4, 5, 7, 9, 11],
  NOMS = ['do', 'ré', 'mi', 'fa', 'sol', 'la', 'si'],
  LIGNE_BASSE = { sol: 30, fa: 18 }, // degré de la première ligne : mi4 (E4) et sol2 (G2)
  REPERE = { sol: 32, fa: 24 }; // degré de la ligne que la clé désigne : sol4 (G4) et fa3 (F3)

/** `degre` : rang de la note sans son altération, une unité par ligne ou interligne ; do central = 28. */
export function lisNote(cle, texte) {
  const rang = LETTRES.indexOf(texte[0]),
    octave = +texte.at(-1),
    alt = { '#': 1, b: -1 }[texte.length > 2 && texte[1]] ?? 0;
  return {
    id: `${cle}.${texte}`,
    cle,
    degre: octave * 7 + rang,
    alt,
    k: 12 * (octave + 1) + DEMI_TONS[rang] + alt,
  };
}
/** Place sur la portée : 0 sur la première ligne, 1 dans le premier interligne, 8 sur la cinquième ligne. */
export const place = n => n.degre - LIGNE_BASSE[n.cle];
/** Places des lignes supplémentaires à tracer pour une note à la place `p`. */
export function lignesEnPlus(p) {
  const L = [];
  for (let i = -2; i >= p; i -= 2) L.push(i);
  for (let i = 10; i <= p; i += 2) L.push(i);
  return L;
}
/** Hampe : vers le bas à partir de la ligne du milieu ; elle atteint toujours cette ligne. En interlignes. */
export const hampe = p => ({ monte: p < 4, longueur: Math.max(3.5, Math.abs(p - 4) / 2) });
export const nomLu = (n, anglais = false) =>
  (anglais ? LETTRES : NOMS)[n.degre % 7] + (['♭', '', '♯'][n.alt + 1] ?? '');

// ---------- Niveaux ----------
// `sol` et `fa` : la note la plus basse et la plus haute.
// `tirages` : ce qui est tiré à chaque fois, au hasard dans la liste ('note', 'saut' ou 'motif').
export const NIVEAUX = [
  {
    titre: 'Cinq notes',
    detail: 'Do, ré, mi, fa, sol\u00a0: une position de la main.',
    sol: 'C4 G4',
    fa: 'C3 G3',
  },
  { titre: 'Une octave', detail: 'D’un do au do suivant.', sol: 'C4 C5', fa: 'C3 C4' },
  {
    titre: 'Toute la portée',
    detail: 'Les cinq lignes, leurs interlignes et les deux notes qui les touchent.',
    sol: 'D4 G5',
    fa: 'F2 B3',
  },
  {
    titre: 'Une ligne supplémentaire',
    detail: 'La portée, et une ligne ajoutée en haut et en bas.',
    sol: 'C4 A5',
    fa: 'E2 C4',
  },
  {
    titre: 'Deux lignes supplémentaires',
    detail: 'Deux lignes ajoutées en haut et en bas.',
    sol: 'A3 C6',
    fa: 'C2 E4',
  },
  {
    titre: 'Grands sauts',
    detail: 'Les mêmes notes, toujours à une quinte au moins de la précédente\u00a0: aucune ne se devine.',
    sol: 'A3 C6',
    fa: 'C2 E4',
    tirages: ['saut'],
  },
  {
    titre: 'Dièses et bémols',
    detail: 'Fa♯, do♯, sol♯, si♭, mi♭ et la♭, avec une ligne supplémentaire.',
    sol: 'C4 A5',
    fa: 'E2 C4',
    alterations: true,
  },
  {
    titre: 'Motifs',
    detail:
      'Groupes de 3 à 6 notes, comme dans une partition\u00a0: gammes, tierces, arpèges, notes répétées.',
    sol: 'A3 C6',
    fa: 'C2 E4',
    tirages: ['motif'],
  },
  {
    titre: 'Jusqu’à quatre lignes',
    detail: 'Jusqu’à quatre lignes supplémentaires en clé de sol, trois en clé de fa.',
    sol: 'F3 G6',
    fa: 'A1 G4',
  },
  {
    titre: 'Tout mélangé',
    detail: 'Toute l’étendue, avec les altérations, les sauts et les motifs.',
    sol: 'F3 G6',
    fa: 'A1 G4',
    alterations: true,
    tirages: ['note', 'note', 'saut', 'saut', 'motif'],
  },
];
// Les altérations des tonalités qui en ont trois au plus.
const DIESES = 'FCG',
  BEMOLS = 'BEA',
  ARMURES = [0, 1, 2, 3].flatMap(i => [DIESES.slice(0, i), BEMOLS.slice(0, i).toLowerCase()]).slice(1);

/**
 * Un niveau, de 1 à 10. `ordre` : ses notes, de la plus grave à la plus aiguë de chaque clé. `entree` : l'ordre
 * de leur découverte, en s'éloignant de la ligne que la clé désigne, les altérations en dernier.
 */
export function programme(cle, niveau) {
  const { tirages = ['note'], alterations, ...N } = NIVEAUX[niveau - 1];
  const notes = c => {
    const [bas, haut] = N[c].split(' ').map(t => lisNote(c, t).degre),
      L = [];
    for (let d = bas; d <= haut; d++) {
      const lettre = LETTRES[d % 7],
        octave = Math.floor(d / 7);
      if (alterations && BEMOLS.includes(lettre)) L.push(`${lettre}b${octave}`);
      L.push(lettre + octave);
      if (alterations && DIESES.includes(lettre)) L.push(`${lettre}#${octave}`);
    }
    return L.map(t => lisNote(c, t));
  };
  const parCle = (cle == 'deux' ? ['sol', 'fa'] : [cle]).map(notes),
    loin = n => Math.abs(n.degre - REPERE[n.cle]) + (n.alt ? 100 : 0),
    entrees = parCle.map(L => [...L].sort((a, b) => loin(a) - loin(b))),
    plusLongue = Math.max(...entrees.map(L => L.length));
  return {
    ordre: parCle.flat(),
    entree: Array.from({ length: plusLongue }, (_, i) => entrees.map(L => L[i]))
      .flat()
      .filter(Boolean),
    tirages,
  };
}

// ---------- Tirage ----------
/** Formes des motifs, en degrés depuis la première note ; chacune existe aussi renversée. */
export const MOTIFS = {
  gamme: [
    [0, 1, 2],
    [0, 1, 2, 3],
    [0, 1, 2, 3, 4],
    [0, 1, 2, 3, 4, 5],
  ],
  tierces: [
    [0, 2, 1, 3],
    [0, 2, 1, 3, 2, 4],
  ],
  arpege: [
    [0, 2, 4],
    [0, 2, 4, 7],
    [0, 4, 2, 4],
    [0, 2, 4, 7, 4, 2],
  ],
  repetees: [
    [0, 0, 0],
    [0, 0, 1, 1],
    [0, 0, 0, 2],
    [0, 0, 4, 4, 5, 5],
  ],
};
/** Un motif qui passe par `n`, dans une tonalité où `n` existe, avec les notes de `ordre`. */
export function motif(n, ordre, hasard = Math.random) {
  const parmi = L => L[Math.floor(hasard() * L.length)],
    portee = ordre.filter(x => x.cle == n.cle),
    forme = parmi(parmi(Object.values(MOTIFS))),
    altere = (armure, degre) => {
      const lettre = LETTRES[degre % 7];
      return armure.includes(lettre) ? 1 : armure.includes(lettre.toLowerCase()) ? -1 : 0;
    },
    armure = portee.some(x => x.alt) ? parmi(ARMURES.filter(a => altere(a, n.degre) == n.alt)) : '',
    // toutes les façons de faire passer cette forme par `n` sans sortir du niveau
    places = [1, -1].flatMap(sens =>
      forme.map(ancre =>
        forme.map(d => {
          const degre = n.degre + sens * (d - ancre);
          return portee.find(x => x.degre == degre && x.alt == altere(armure, degre));
        }),
      ),
    );
  return parmi(places.filter(L => L.every(Boolean)));
}

/** Sans barre de mesure, une altération récente vaudrait encore : le bécarre lève le doute. */
const MEMOIRE = 12, // notes
  veutBecarre = (n, avant) => !n.alt && !!avant.findLast(x => x.cle == n.cle && x.degre == n.degre)?.alt;

const QUINTE = 4; // degrés
/** La suite sans fin des notes. `jeu` : celles qu'on tire ; `simple` : une par une, sans saut ni motif. */
export class Tirage {
  constructor(progres, { ordre, tirages }, hasard = Math.random) {
    Object.assign(this, { progres, ordre, tirages, hasard });
    this.jeu = ordre;
    this.simple = false;
    this.prevues = [];
    this.dernieres = [];
    this.rang = 0;
    this.parCle = {}; // la dernière note de chaque clé
    this.vues = {}; // rang du dernier passage de chaque note
  }
  /**
   * Une note mal sue pèse plus. Celle qui vient de passer se répète rarement, les autres retrouvent vite leurs
   * chances : les écarter plus longtemps ferait tourner les notes en rond, et l'élève devinerait la suite.
   */
  poids({ id }) {
    const depuis = this.rang - (this.vues[id] ?? -Infinity); // 0 : la note qui vient de passer
    return (
      this.progres.poids(id) *
      (depuis ? Math.min(1, 0.4 + (1.8 * depuis) / this.jeu.length) : this.simple ? 0 : 0.12)
    );
  }
  note(L = this.jeu) {
    let x = this.hasard() * L.reduce((a, n) => a + this.poids(n), 0);
    return L.find(n => (x -= this.poids(n)) < 0) ?? L.at(-1);
  }
  tire() {
    if (this.simple) return [this.note()];
    const quoi = this.tirages[Math.floor(this.hasard() * this.tirages.length)];
    if (quoi == 'motif') return motif(this.note(), this.ordre, this.hasard);
    if (quoi == 'note') return [this.note()];
    return [
      this.note(
        this.jeu.filter(n => {
          const avant = this.dernieres.findLast(x => x.cle == n.cle) ?? this.parCle[n.cle];
          return !avant || Math.abs(avant.degre - n.degre) >= QUINTE;
        }),
      ),
    ];
  }
  /** `groupe` : première note d'un motif, ou note qui en suit un. */
  suivante() {
    if (!this.prevues.length) {
      const L = this.tire();
      this.prevues = L.map((n, i) => ({ ...n, groupe: !i && (L.length > 1 || !!this.apresMotif) }));
      this.apresMotif = L.length > 1;
    }
    const n = this.prevues.shift(),
      becarre = veutBecarre(n, this.dernieres);
    this.vues[n.id] = ++this.rang;
    this.parCle[n.cle] = n;
    this.dernieres = [...this.dernieres, n].slice(-MEMOIRE);
    return { ...n, becarre };
  }
}

// ---------- Découverte ----------
const DEPART = 5, // notes en jeu au début
  DESORDRE = 7; // places dont une note peut reculer dans l'ordre d'entrée
/**
 * Premier temps d'un niveau : ses notes entrent une à une. Une note `neuve` est montrée, puis redemandée peu
 * après ; `fixe` : une place qu'on ne reprend pas. Les notes déjà lues juste, à n'importe quel niveau, sont en
 * jeu d'emblée.
 */
export class Decouverte {
  constructor(tirage, entree) {
    this.tirage = tirage;
    const { hasard } = tirage,
      sues = entree.filter(n => this.sue(n));
    // à peu près dans l'ordre d'entrée, mais jamais deux fois le même ; les altérations restent en dernier
    this.attente = entree
      .map((n, i) => ({ n, rang: i + DESORDRE * hasard() + (n.alt ? entree.length + DESORDRE : 0) }))
      .sort((a, b) => a.rang - b.rang)
      .map(x => x.n)
      .filter(n => !this.sue(n));
    const debut = this.attente.splice(0, Math.max(0, DEPART - sues.length));
    tirage.simple = true;
    tirage.jeu = [...sues, ...debut];
    tirage.prevues = this.ouverture(debut, sues).map(n => ({ ...n, fixe: true }));
    this.justes = 0; // depuis la dernière note neuve
  }
  /** Les premières notes : chacune est montrée, puis redemandée une fois, à un moment qui change. */
  ouverture(neuves, sues) {
    const { hasard } = this.tirage,
      suite = [],
      aRevoir = [];
    const revoit = () => {
      // jamais la note qui vient de passer
      const L = aRevoir.filter(n => n.id != suite.at(-1)?.id);
      if (!L.length) return false;
      // au hasard parmi les deux plus anciennes, sauf si l'une attend depuis trop longtemps
      const attend = suite.length - suite.findLastIndex(x => x.id == L[0].id),
        n = L[attend > 4 ? 0 : Math.floor(hasard() * Math.min(2, L.length))];
      aRevoir.splice(aRevoir.indexOf(n), 1);
      suite.push(n);
      return true;
    };
    for (const n of neuves) {
      suite.push({ ...n, neuve: true });
      if (aRevoir.length > 1 || hasard() < 0.6) revoit();
      aRevoir.push(n);
      if (sues.length && suite.length == 1) suite.push(this.tirage.note(sues));
    }
    while (revoit());
    // il ne reste que la dernière montrée : une autre note s'intercale
    const autres = [...sues, ...neuves].filter(n => n.id != suite.at(-1)?.id);
    if (aRevoir.length && autres.length) suite.push(autres[Math.floor(hasard() * autres.length)], aRevoir[0]);
    return suite;
  }
  sue({ id }) {
    return !!this.tirage.progres.donnees.questions[id]?.suite.includes(1);
  }
  /** Cette note a-t-elle déjà été montrée, ou n'est-elle plus à montrer ? */
  vue(n, file, debut) {
    return !file.some((f, i) => i >= debut && f.n.neuve && f.n.id == n.id);
  }
  /** Toutes les notes ont été montrées, puis lues juste au moins une fois. */
  get finie() {
    return !this.attente.length && this.tirage.jeu.every(n => this.sue(n));
  }
  /**
   * L'élève vient de finir la note `n`, juste ou non du premier coup. `file` : notes déjà à l'écran,
   * `[{n, etat}, …]`. Y place la prochaine note neuve ou celle à redemander ; rend celles qui ont changé.
   */
  apres(n, juste, file) {
    const { tirage } = this,
      debut = file.findIndex(f => !f.etat),
      changees = new Set(),
      met = (i, x) => {
        file[i].n = x;
        changees.add(file[i]);
      },
      /** Met `x` à la première place libre à partir de `i`, à côté d'aucune note pareille. */
      place = (x, i) => {
        while (file[i] && (file[i].n.fixe || [i - 1, i + 1].some(j => file[j]?.n.id == x.id))) i++;
        if (file[i]) met(i, { ...x, fixe: true });
        else {
          const avant = tirage.prevues.at(-1) ?? file.at(-1).n;
          if (avant.id == x.id) tirage.prevues.push({ ...tirage.note(), fixe: true });
          tirage.prevues.push({ ...x, fixe: true });
        }
        tirage.vues[x.id] = tirage.rang;
        return i;
      };
    if (!juste) {
      this.justes = 0; // la prochaine note neuve attend une réponse juste, sans plus
      // jamais de note neuve juste après une erreur : elle échange sa place avec la première qui s'y prête
      if (file[debut]?.n.neuve) {
        const { n: neuve } = file[debut],
          autre = file.findIndex((f, i) => i > debut && !f.n.neuve && f.n.id != neuve.id);
        if (autre > 0) {
          met(debut, file[autre].n);
          met(autre, neuve);
          // elle ne doit pas être redemandée aussitôt, ni avant d'avoir été montrée
          for (let i = debut + 1; i <= autre + 1; i++)
            if (i != autre && file[i]?.n.id == neuve.id && !file[i].n.neuve) {
              met(i, tirage.note(tirage.jeu.filter(x => x.id != neuve.id && this.vue(x, file, debut))));
              place({ ...neuve, neuve: false }, autre + 2);
            }
        }
      }
      place(n, debut + 1);
    } else if (n.neuve) this.justes = 0;
    else if (++this.justes > 0 && this.attente.length && !file.some(f => !f.etat && f.n.neuve)) {
      const neuve = this.attente.shift();
      tirage.jeu.push(neuve);
      place(neuve, place({ ...neuve, neuve: true }, debut + 1) + 2);
    }
    const notes = file.map(f => f.n);
    notes.forEach((x, i) => {
      const becarre = veutBecarre(x, notes.slice(Math.max(0, i - MEMOIRE), i));
      if (i >= debut && becarre != x.becarre) met(i, { ...x, becarre });
    });
    if (changees.size) tirage.dernieres = file.map(f => f.n).slice(-MEMOIRE);
    return [...changees];
  }
}

// ---------- Allure ----------
export const VITESSES = [20, 30, 40, 50, 60, 80], // notes par minute
  VITESSE = 30,
  REUSSITE = { notes: 40, justes: 38, vitesse: 30 }; // un niveau est réussi : 95 % de 40 notes de suite
const DEBUT = 8, // réponses jugées avant de défiler
  PART = 0.6, // le défilement part à cette part du rythme de l'élève
  PALIER = 12, // réponses, dont une fausse au plus, pour une note par minute de plus
  LENTE = 5, // notes par minute : plus lentement, autant attendre
  REFLEXION = 5000; // ms : au-delà, la note attend encore
const fautes = L => L.filter(x => !x.juste).length;

/** L'allure du défilement : elle part lentement, monte doucement, et reste à `max` (0 : ne défile jamais). */
export class Allure {
  constructor(max = VITESSE) {
    this.max = max;
    this.v = 0; // notes par minute, ou 0 quand la note attend
    this.tenue = 0; // s de défilement sans être débordé
    this.oublie();
  }
  oublie() {
    this.suite = []; // dernières réponses
    this.palier = []; // réponses depuis le dernier changement de vitesse
    this.epreuve = []; // réponses à une vitesse qui compte pour réussir le niveau
  }
  regle(max) {
    this.max = max;
    if (this.v <= max) return;
    this.v = max;
    if (!max) this.oublie();
  }
  /** Rythme de l'élève quand la note attend, en notes par minute. */
  get rythme() {
    const t = this.suite.filter(x => x.juste && x.ms).map(x => x.ms);
    return t.length ? 60000 / t.sort((a, b) => a - b)[t.length >> 1] : 0;
  }
  /** `dt` secondes ont passé. */
  passe(dt) {
    if (this.v) this.tenue += dt;
  }
  /** Rend 'defile' ou 'attend' au changement, 'reussi' quand le niveau l'est, sinon ''. */
  repond(juste, ms = 0) {
    const x = { juste, ms };
    this.suite = [...this.suite, x].slice(-DEBUT);
    if (!this.v) {
      const { rythme, suite } = this,
        pret = suite.length == DEBUT && fautes(suite) <= 1 && !fautes(suite.slice(-4));
      if (!this.max || !pret || rythme < 60000 / REFLEXION) return '';
      this.v = Math.min(this.max, Math.floor(PART * rythme));
      this.tenue = 0;
      return 'defile';
    }
    this.epreuve = this.v < REUSSITE.vitesse ? [] : [...this.epreuve, x].slice(-REUSSITE.notes);
    this.palier = [...this.palier, x].slice(-PALIER);
    if (juste) {
      if (this.palier.length == PALIER && fautes(this.palier) <= 1) {
        this.v = Math.min(this.max, this.v + 1);
        this.palier = [];
      }
      if (this.epreuve.length < REUSSITE.notes || fautes(this.epreuve) > REUSSITE.notes - REUSSITE.justes)
        return '';
      this.epreuve = [];
      return 'reussi';
    }
    if (fautes(this.palier.slice(-5)) >= 2) {
      this.v -= Math.max(1, Math.round(this.v / 10));
      this.palier = [];
    }
    if (this.v >= LENTE && fautes(this.suite.slice(-5)) < 3) return '';
    this.v = 0;
    this.oublie();
    return 'attend';
  }
}

// ---------- Clavier ----------
export const TOUCHE = 24; // px : largeur d'une touche blanche en dessous de laquelle on vise mal
const noire = k => [1, 3, 6, 8, 10].includes(k % 12);
export function blanches(bas, haut) {
  let n = 0;
  for (let k = bas; k <= haut; k++) n += !noire(k);
  return n;
}
/** Touches à montrer pour ces hauteurs : bords blancs, élargis tant que les touches restent grandes. */
export function etendue(hauteurs, largeur) {
  let bas = Math.min(...hauteurs),
    haut = Math.max(...hauteurs);
  if (noire(bas)) bas--;
  if (noire(haut)) haut++;
  const voulues = Math.min(largeur < 600 ? 10 : 15, Math.floor(largeur / TOUCHE));
  for (let enBas = true; blanches(bas, haut) < voulues; enBas = !enBas)
    if (enBas) bas -= noire(bas - 1) ? 2 : 1;
    else haut += noire(haut + 1) ? 2 : 1;
  return [bas, haut];
}
/**
 * Le clavier du niveau, en une rangée, ou coupé en plusieurs si ses touches étaient trop étroites : liste de
 * [bas, haut], la plus aiguë d'abord. Toutes ont autant de touches blanches, larges d'au moins `mini` px.
 */
export function claviers(ordre, largeur, mini = TOUCHE) {
  const [bas, haut] = etendue(
      ordre.map(n => n.k),
      largeur,
    ),
    total = blanches(bas, haut),
    place = Math.floor(largeur / mini);
  let L = [[bas, haut]];
  for (let n = 2; L.some(([a, b]) => blanches(a, b) > place); n++) {
    // on coupe avant un do ou un fa : aucune touche noire n'est à cheval
    const debuts = [bas];
    for (let i = 1; i < n; i++) {
      let mieux = 0;
      for (let k = debuts.at(-1) + 1; k < haut; k++)
        if (k % 12 == 0 || k % 12 == 5) {
          const ecart = x => Math.abs(blanches(bas, x - 1) - (total * i) / n);
          if (!mieux || ecart(k) < ecart(mieux)) mieux = k;
        }
      debuts.push(mieux);
    }
    L = debuts.map((k, i) => [k, i < n - 1 ? debuts[i + 1] - 1 : haut]).reverse();
  }
  const nombre = Math.max(...L.map(x => blanches(...x)));
  return L.map(([a, b], i) => {
    while (blanches(a, b) < nombre)
      if (i) a -= noire(a - 1) ? 2 : 1;
      else b += noire(b + 1) ? 2 : 1;
    return [a, b];
  });
}
