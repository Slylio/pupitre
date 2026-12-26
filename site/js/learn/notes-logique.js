// Lecture de notes, sans affichage : notes et niveaux, tirage, allure, étendue du clavier.
// Les notes s'écrivent ici à l'anglaise : C4 est le do central, F#4 et Bb4 sont altérées.

const LETTRES = 'CDEFGAB',
  DEMI_TONS = [0, 2, 4, 5, 7, 9, 11],
  NOMS = ['do', 'ré', 'mi', 'fa', 'sol', 'la', 'si'],
  LIGNE_BASSE = { sol: 30, fa: 18 }; // degré de la première ligne : mi4 (E4) et sol2 (G2)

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
// Les notes dans l'ordre où elles entrent en jeu.
export const NIVEAUX = [
  {
    titre: 'Do central',
    detail: 'Le do central et ses voisines.',
    sol: 'C4 D4 E4 F4 G4 B3',
    fa: 'C4 B3 A3 G3 F3 D4',
  },
  {
    titre: 'Notes repères',
    detail: 'Sol sur la 2e ligne, fa sur la 4e, et les do.',
    sol: 'G4 C4 C5 C6',
    fa: 'F3 C4 C3 C2',
  },
  {
    titre: 'Toute la portée',
    detail: 'Les cinq lignes et leurs interlignes.',
    sol: 'G4 A4 F4 E4 B4 C5 D5 E5 F5',
    fa: 'F3 E3 G3 A3 D3 C3 B2 A2 G2',
  },
  {
    titre: 'Petits motifs',
    detail: 'Trois à cinq notes qui se suivent, ou de tierce en tierce.',
    motifs: true,
    sol: 'C4 D4 E4 F4 G4 A4 B4 C5 D5 E5 F5',
    fa: 'C3 D3 E3 F3 G3 A3 B3 C4 B2 A2 G2',
  },
  {
    titre: 'Au-delà de la portée',
    detail: 'Lignes supplémentaires, dièses et bémols.',
    sol: 'A5 B3 F#4 F4 Bb4 B4 G5 A3 C#5 C5 Eb5 G#4 Ab4 B5 C6',
    fa: 'D4 E2 F#3 F3 Bb3 B3 F2 D2 C#3 C3 Eb3 G#3 Ab3 E4 C2',
  },
];
const ETROIT = { sol: [59, 81], fa: [40, 62] }; // sur téléphone, un clavier plus large serait minuscule

/** `{ordre, depart, motifs}` pour une clé ('sol', 'fa' ou 'deux') et un niveau de 1 à 5. */
export function programme(cle, niveau, etroit = false) {
  const N = NIVEAUX[niveau - 1],
    lis = c =>
      N[c]
        .split(' ')
        .map(t => lisNote(c, t))
        .filter(({ k }) => !etroit || (k >= ETROIT[c][0] && k <= ETROIT[c][1])),
    motifs = !!N.motifs;
  if (cle != 'deux') return { ordre: lis(cle), depart: motifs ? 4 : 3, motifs };
  const fa = lis('fa'),
    ordre = lis('sol').flatMap((n, i) => (fa[i] ? [n, fa[i]] : [n]));
  return { ordre, depart: motifs ? 6 : 4, motifs }; // un motif demande trois notes par portée
}

// ---------- Tirage ----------
/** Un motif autour de `n` : notes de `jeu` sur la même portée, en montant ou en descendant. */
export function motif(n, jeu, hasard = Math.random) {
  const L = jeu.filter(x => x.cle == n.cle).sort((a, b) => a.degre - b.degre),
    longueur = 3 + Math.floor(hasard() * 3),
    r = [n];
  let pas = hasard() < 0.65 ? 1 : 2,
    sens = hasard() < 0.5 ? 1 : -1,
    i = L.findIndex(x => x.id == n.id);
  if (!L[i + pas] && !L[i - pas]) pas = 1;
  while (r.length < longueur && L.length > 1) {
    if (!L[i + sens * pas]) sens = -sens;
    r.push(L[(i += sens * pas)]);
  }
  return r;
}

/** La suite sans fin des notes. */
export class Tirage {
  constructor(progres, { ordre, depart, motifs }, hasard = Math.random) {
    Object.assign(this, { progres, ordre, depart, motifs, hasard });
    this.ids = ordre.map(n => n.id);
    this.prevues = [];
    this.dernieres = [];
  }
  get enJeu() {
    return this.progres.enJeu(this.ids, this.depart).map(id => this.ordre.find(n => n.id == id));
  }
  /** Ouvre la note suivante si les autres sont sues ; elle sera la prochaine tirée. */
  avance() {
    const id = this.progres.avance(this.ids, this.depart);
    if (id) this.prevues = [{ ...this.ordre.find(n => n.id == id), groupe: true }];
    return id;
  }
  suivante() {
    if (!this.prevues.length) {
      const jeu = this.enJeu,
        id = this.progres.choisit(
          jeu.map(n => n.id),
          this.dernieres.at(-1)?.id,
          this.hasard,
        ),
        n = jeu.find(x => x.id == id);
      this.prevues = (this.motifs ? motif(n, jeu, this.hasard) : [n]).map((x, i) => ({ ...x, groupe: !i }));
    }
    const n = this.prevues.shift(),
      voisine = this.dernieres.findLast(x => x.cle == n.cle && x.degre == n.degre);
    this.dernieres = [...this.dernieres, n].slice(-6);
    // sans barre de mesure, une altération récente vaudrait encore : le bécarre lève le doute
    return { ...n, becarre: !n.alt && !!voisine?.alt };
  }
}

// ---------- Allure ----------
export const LENTE = 10, // notes par minute
  RAPIDE = 120;
const SUITE = 8, // réponses jugées avant de défiler
  REFLEXION = 5000; // ms : au-delà, la note attend encore

/** `v` : notes par minute du défilement, ou 0 quand la note attend. */
export class Allure {
  constructor() {
    this.v = 0;
    this.suite = [];
  }
  get mediane() {
    const t = this.suite.filter(x => x.juste && x.ms).map(x => x.ms);
    return t.sort((a, b) => a - b)[t.length >> 1] ?? 0;
  }
  /** Vitesse montrée : celle du défilement, sinon celle des réponses. */
  get montree() {
    return Math.round(this.v || (this.mediane && Math.min(RAPIDE, 60000 / this.mediane)));
  }
  /** `avance`, de 0 à 1 : l'élève répond bien avant que la note arrive. Rend 'defile', 'attend' ou ''. */
  repond(juste, ms = 0, avance = 0) {
    this.suite = [...this.suite, { juste, ms }].slice(-SUITE);
    const rates = L => L.filter(x => !x.juste).length;
    if (!this.v) {
      const pret =
        this.suite.length == SUITE && rates(this.suite) <= 1 && !rates(this.suite.slice(-4)) && this.mediane;
      if (!pret || this.mediane > REFLEXION) return '';
      this.v = Math.max(LENTE, Math.min(40, (0.8 * 60000) / this.mediane));
      return 'defile';
    }
    if (juste) this.v = Math.min(RAPIDE, this.v * (1.015 + 0.03 * avance));
    else {
      this.v *= 0.88;
      if (this.v < LENTE || rates(this.suite.slice(-5)) >= 3) {
        this.v = 0;
        this.suite = [];
        return 'attend';
      }
    }
    return '';
  }
}

// ---------- Clavier ----------
export const TOUCHE = 26; // px : largeur d'une touche blanche en dessous de laquelle on vise mal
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
/** Un clavier, ou un par portée s'il serait trop serré : liste de [bas, haut], la clé de sol d'abord. */
export function claviers(ordre, largeur) {
  const un = etendue(
      ordre.map(n => n.k),
      largeur,
    ),
    cles = ['sol', 'fa'].filter(c => ordre.some(n => n.cle == c));
  if (cles.length < 2 || largeur / blanches(...un) >= TOUCHE) return [un];
  return cles.map(c =>
    etendue(
      ordre.filter(n => n.cle == c).map(n => n.k),
      largeur,
    ),
  );
}
