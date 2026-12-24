// Dit si les notes attendues viennent d'être attaquées, à partir du son brut du micro.
// 1. Une voie rapide (images de 21 ms toutes les 5 ms) date les attaques.
// 2. Pour chaque attaque, on compare le son d'après à celui d'avant : ce qui sonnait déjà est retiré,
//    il reste les pics apparus avec l'attaque.
// 3. Ces pics sont attribués aux 88 notes ; la note attendue est jugée face à ses rivales
//    (demi-ton, ton, octave, douzième…) par de petits arbres de décision (ecoute-arbres.js).
// Tout est relatif : multiplier le son par une constante ne change rien.
import { ARBRES, REPETITION } from './ecoute-arbres.js';

const BAS = 21, // la0
  NB = 88,
  PAS = 128, // échantillons entre deux images rapides (après réduction à ~24 kHz)
  COURT = 512,
  TAMPON = 1 << 16,
  HMAX = 14,
  ETAPES = [0.045, 0.065, 0.09, 0.13, 0.18, 0.25], // s : durées d'analyse après l'attaque
  MEMOIRE = 0.6, // s : attaques gardées avant attendre()
  SOUS_HARMONIQUES = [12, 19, 24],
  SURSAUT = 2.5, // dB : montée moyenne des 5 bandes qui montent le plus
  REFRAPPE = 0, // vraisemblance d'une nouvelle frappe quand la note sonne encore
  MEME = 0.06, // s : deux attaques plus proches de la même note n'en font qu'une
  ACCORD = 0.06; // s : étalement toléré entre les notes d'un accord

// ---------- Transformée de Fourier ----------
const tables = {};
function table(n) {
  if (tables[n]) return tables[n];
  const cos = new Float32Array(n / 2),
    sin = new Float32Array(n / 2),
    rev = new Uint32Array(n);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = -Math.sin((2 * Math.PI * i) / n);
  }
  const bits = Math.log2(n);
  for (let i = 0; i < n; i++) rev[i] = (rev[i >> 1] >> 1) | ((i & 1) << (bits - 1));
  return (tables[n] = { cos, sin, rev });
}
/** Transformée sur place de re + i·im (taille puissance de 2). */
export function fourier(re, im, n) {
  const { cos, sin, rev } = table(n);
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      const a = re[i],
        b = im[i];
      re[i] = re[j];
      im[i] = im[j];
      re[j] = a;
      im[j] = b;
    }
  }
  for (let i = 0; i < n; i += 2) {
    const a = re[i + 1],
      b = im[i + 1];
    re[i + 1] = re[i] - a;
    im[i + 1] = im[i] - b;
    re[i] += a;
    im[i] += b;
  }
  for (let l = 4; l <= n; l <<= 1) {
    const h = l >> 1,
      q = n / l;
    for (let k = 0, w = 0; k < h; k++, w += q) {
      const c = cos[w],
        s = sin[w];
      for (let i = k; i < n; i += l) {
        const j = i + h,
          x = re[j] * c - im[j] * s,
          y = re[j] * s + im[j] * c;
        re[j] = re[i] - x;
        im[j] = im[i] - y;
        re[i] += x;
        im[i] += y;
      }
    }
  }
}

// ---------- Modèle des cordes ----------
/** Inharmonicité usuelle : minimale vers mi3, plus forte aux deux bouts du clavier. */
const inharmonicite = k => Math.exp(-9.1 + 0.093 * Math.max(0, k - 45) + 0.075 * Math.max(0, 45 - k)),
  VARIANTES = [0.04, 0.5, 1.2, 2.6];
/** Nombre de partiels écoutés. */
const nbPartiels = k =>
  k < 40 ? 14 : k < 48 ? 12 : k < 55 ? 10 : k < 64 ? 8 : k < 72 ? 6 : k < 84 ? 5 : k < 94 ? 3 : 2;
const RAPPORTS = VARIANTES.map(v => {
  const t = new Float32Array(NB * HMAX);
  for (let j = 0; j < NB; j++) {
    const B = inharmonicite(j + BAS) * v;
    for (let h = 1; h <= HMAX; h++)
      t[j * HMAX + h - 1] = 440 * 2 ** ((j + BAS - 69) / 12) * h * Math.sqrt((1 + B * h * h) / (1 + B));
  }
  return t;
});
const NP = Uint8Array.from({ length: NB }, (_, j) => nbPartiels(j + BAS));

// ---------- Oreille ----------
export class Oreille {
  constructor(sr, { sensibilite = 0.5 } = {}) {
    this.sensibilite = sensibilite;
    this.pasReduc = sr >= 88000 ? 4 : sr >= 32000 ? 2 : 1;
    this.srBrut = sr;
    this.sr = sr / this.pasReduc;
    // filtre passe-bas avant réduction
    const m = this.pasReduc * 16 + 1;
    this.fir = new Float32Array(m);
    let s = 0;
    for (let i = 0; i < m; i++) {
      const x = i - (m - 1) / 2,
        c = 0.92 / this.pasReduc;
      this.fir[i] =
        (x ? Math.sin(Math.PI * c * x) / (Math.PI * x) : c) * (0.54 + 0.46 * Math.cos((2 * Math.PI * x) / m));
      s += this.fir[i];
    }
    for (let i = 0; i < m; i++) this.fir[i] /= s;
    if (this.pasReduc == 1) this.fir = Float32Array.of(1);
    this.queue = new Float32Array(this.fir.length - 1);
    this.phase = 0;
    this.x = new Float32Array(TAMPON); // son réduit, tampon circulaire
    this.n = 0; // échantillons réduits reçus
    this.decal = null; // instant de l'échantillon 0
    this.prochaine = COURT;
    // voie rapide
    this.re = new Float32Array(8192);
    this.im = new Float32Array(8192);
    this.hann = Float32Array.from(
      { length: COURT },
      (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / COURT),
    );
    this.nbins = COURT / 2;
    this.bandes = [2];
    const hz = this.sr / COURT;
    for (let b = 2; b < this.nbins && b * hz < 9500;)
      this.bandes.push((b += Math.max(1, Math.round(b * 0.09))));
    this.nb = this.bandes.length - 1;
    this.HIST = 128;
    this.ener = Array.from({ length: this.HIST }, () => new Float32Array(this.nb));
    this.court = Array.from({ length: this.HIST }, () => new Float32Array(this.nbins));
    this.bruit = new Float32Array(this.nb).fill(-1);
    this.montees = new Float32Array(this.nb);
    this.nouveaute = new Float32Array(this.HIST);
    this.im1 = 0; // nombre d'images rapides
    this.arme = true;
    this.enCours = null;
    this.evenements = [];
    this.muets = [];
    this.prises = new Map(); // note -> instant de la dernière attaque comptée
    this.guettees = new Set(); // notes qu'une écoute a déjà attendues
    this.accord = 0; // cents : accord global du piano
    this.accordPoids = 0;
  }

  /** Reçoit un bloc de son ; `tFin` : instant de son dernier échantillon. */
  entend(bloc, tFin) {
    const m = this.fir.length,
      q = m - 1,
      p = this.pasReduc,
      long = new Float32Array(q + bloc.length);
    long.set(this.queue);
    long.set(bloc, q);
    let i = this.phase;
    for (; i < bloc.length; i += p) {
      let s = 0;
      for (let j = 0; j < m; j++) s += long[i + j] * this.fir[j];
      this.x[this.n++ & (TAMPON - 1)] = s;
    }
    this.phase = i - bloc.length;
    this.queue = long.slice(bloc.length);
    const d = tFin - this.n / this.sr - q / 2 / this.srBrut;
    if (this.decal == null || Math.abs(d - this.decal) > 0.04) this.decal = d;
    else this.decal += (d - this.decal) * 0.05;
    while (this.prochaine <= this.n) {
      this.image(this.prochaine);
      this.prochaine += PAS;
    }
    // le gros du calcul se fait ici, une fois pour toutes les écoutes
    for (const ev of this.evenements)
      while (ev.faites < ETAPES.length && this.vue(ev, ev.faites) !== null) ev.faites++;
  }

  /** Ne pas tenir compte des attaques entre ces deux instants (clic du métronome). */
  ignore(debut, fin) {
    this.muets = this.muets.filter(m => m[1] > debut - 2);
    this.muets.push([debut, fin]);
  }

  /** Image rapide finissant à l'échantillon `fin` : énergie par bande, bruit de fond, attaques. */
  image(fin) {
    const { re, im, nb, HIST } = this,
      f = this.im1++,
      E = this.ener[f % HIST],
      M = this.court[f % HIST];
    for (let i = 0; i < COURT; i++) {
      re[i] = this.x[(fin - COURT + i) & (TAMPON - 1)] * this.hann[i];
      im[i] = 0;
    }
    fourier(re, im, COURT);
    for (let i = 0; i < this.nbins; i++) M[i] = re[i] * re[i] + im[i] * im[i];
    let total = 0;
    for (let b = 0; b < nb; b++) {
      let s = 0;
      for (let i = this.bandes[b]; i < this.bandes[b + 1]; i++) s += M[i];
      E[b] = s / (this.bandes[b + 1] - this.bandes[b]);
      total += E[b];
    }
    for (let b = 0; b < nb; b++) {
      const v = this.bruit[b];
      this.bruit[b] = v < 0 ? E[b] : E[b] < v ? v + (E[b] - v) * 0.15 : v * 1.0013 + 1e-14;
    }
    this.nouveaute[f % HIST] = 0;
    if (f < 9) return;
    // montée de chaque bande par rapport à son maximum récent
    const n = this.montees;
    let N = 0;
    const plancher = (total / nb) * 1e-6 + 1e-13;
    for (let b = 0; b < nb; b++) {
      let r = 0;
      for (let j = 3; j <= 7; j++) r = Math.max(r, this.ener[(f - j) % HIST][b]);
      const eps = 5 * this.bruit[b] + plancher;
      n[b] = Math.min(25, Math.max(0, 10 * Math.log10((E[b] + eps) / (r + eps))));
    }
    // moyenne des plus fortes : une note aiguë ne touche que peu de bandes
    const t = Float32Array.from(n).sort();
    for (let j = 1; j <= 5; j++) N += t[nb - j] / 5;
    this.nouveaute[f % HIST] = N;
    this.dateAttaque(f, N, fin);
  }

  dateAttaque(f, N, fin) {
    const c = this.enCours;
    if (c) {
      if (N > c.N) {
        c.N = N;
        c.large = this.largeur();
      }
      if (f - c.f >= 4 || N < c.N * 0.7) {
        // l'attaque se place là où la montée passe la moitié de son maximum
        let g = c.f - 2;
        while (g < f && this.nouveaute[(g + this.HIST) % this.HIST] < c.N / 2) g++;
        const n0 = fin - (f - g) * PAS - 180 - Math.max(0, 14 - c.N) * 12,
          dernier = this.evenements.at(-1);
        this.enCours = null;
        this.arme = false;
        this.pic = c.N;
        if (dernier && n0 - dernier.n < 0.035 * this.sr) {
          if (c.N < 2 * dernier.N) {
            dernier.N = Math.max(dernier.N, c.N);
            return;
          }
          this.evenements.pop(); // simple frémissement juste avant la vraie attaque
        }
        // les frémissements ne bornent pas les fenêtres d'analyse
        let av = null;
        for (const v of this.evenements) {
          if (c.N >= 5 && v.apres > 1e14) v.apres = Math.round(n0);
          if (v.N >= 5) av = v;
        }
        const te = this.decal + n0 / this.sr;
        this.evenements.push({
          n: Math.round(n0),
          t: te,
          N: c.N,
          large: c.large,
          f: g,
          avant: av ? av.n : -1e9,
          apres: 1e15,
          vues: [],
          faites: 0,
          muet: this.muets.some(([a, b]) => te > a && te < b),
        });
        while (this.evenements.length > 1 && this.evenements[0].n < this.n - 1.6 * this.sr)
          this.evenements.shift();
      }
      return;
    }
    if (!this.arme) {
      const p = this.nouveaute[(f - 1) % this.HIST];
      if (N < this.pic * 0.5 || N < 1.2) this.arme = true;
      else if (N < this.pic) this.pic = Math.max(N, this.pic * 0.9);
      else if (N > p + 2 && N > this.pic * 1.3) this.arme = true;
    }
    if (this.arme && N > SURSAUT) this.enCours = { f, N, large: this.largeur() };
  }
  /** Part des bandes qui montent : grande pour un choc. */
  largeur() {
    let s = 0;
    for (const v of this.montees) if (v > 3) s++;
    return s / this.nb;
  }

  /** Analyse de l'attaque `ev` sur la durée de l'étape `e`, ou null si le son n'est pas encore là. */
  vue(ev, e) {
    if (ev.vues[e] !== undefined) return ev.vues[e];
    const L = Math.round(ETAPES[e] * this.sr);
    // un frémissement précède parfois la vraie attaque : lui laisser le temps d'être datée
    const faible = ev.N < 6;
    if (ev.n + L + (faible ? 0.027 * this.sr : 0) > this.n) return null;
    if (ev.n - 3 * L < 0 && ev.n < 2000) return (ev.vues[e] = false);
    // une autre attaque arrive avant la fin : on garde la durée précédente, sauf accord étalé
    if (ev.apres < ev.n + L * 0.95 && (faible || (e && ev.apres > ev.n + ACCORD * this.sr)))
      return (ev.vues[e] = false);
    ev.vues[e] = this.analyse(ev, L, ETAPES[e]);
    ev.vues[e].e = e;
    return ev.vues[e];
  }

  /** Part du niveau maximal des 60 ms suivantes déjà atteinte 15 ms après le début : faible pour une voix. */
  raideur(ev) {
    let vite = 0,
      haut = 0;
    const somme = f => {
        let s = 0;
        for (const e of this.ener[f % this.HIST]) s += Math.sqrt(e);
        return s;
      },
      avant = somme(Math.max(0, ev.f - 2));
    for (let f = ev.f; f <= ev.f + 8 && f < this.im1; f++) {
      const s = somme(f) - avant;
      if (f <= ev.f + 2) vite = Math.max(vite, s);
      haut = Math.max(haut, s);
    }
    return haut > 0 ? vite / haut : 0;
  }

  analyse(ev, L, duree) {
    const { re, im, x, sr } = this,
      T = L > 3400 ? 8192 : L > 1700 ? 4096 : 2048 * (sr > 13000 ? 2 : 1),
      ecart = Math.round(0.004 * sr),
      Lb = Math.max(Math.round(0.03 * sr), Math.min(L, ev.n - ecart - ev.avant)),
      hz = sr / T;
    re.fill(0, 0, T);
    im.fill(0, 0, T);
    // fenêtres centrées en 0 pour des phases simples : après dans re, avant dans im
    for (let i = 0; i < L; i++)
      re[(i - (L >> 1)) & (T - 1)] =
        (x[(ev.n + i) & (TAMPON - 1)] * (1 - Math.cos((2 * Math.PI * (i + 0.5)) / L))) / L;
    for (let i = 0; i < Lb; i++)
      im[(i - (Lb >> 1)) & (T - 1)] =
        (x[(ev.n - ecart - Lb + i) & (TAMPON - 1)] * (1 - Math.cos((2 * Math.PI * (i + 0.5)) / Lb))) / Lb;
    fourier(re, im, T);
    const imax = Math.min(T / 2 - 2, Math.floor(9500 / hz)),
      ar = new Float32Array(imax + 2),
      ai = new Float32Array(imax + 2),
      br = new Float32Array(imax + 2),
      bi = new Float32Array(imax + 2),
      A = new Float32Array(imax + 2),
      B = new Float32Array(imax + 2),
      R = new Float32Array(imax + 2);
    for (let i = 1; i <= imax + 1; i++) {
      const j = T - i;
      ar[i] = (re[i] + re[j]) / 2;
      ai[i] = (im[i] - im[j]) / 2;
      br[i] = (im[i] + im[j]) / 2;
      bi[i] = (re[j] - re[i]) / 2;
      A[i] = Math.sqrt(ar[i] * ar[i] + ai[i] * ai[i]);
      B[i] = Math.sqrt(br[i] * br[i] + bi[i] * bi[i]);
    }
    // ce qui sonnait déjà : chaque pic d'avant est prolongé (phase comprise) puis retiré
    const delta = (ecart + L / 2 + Lb / 2) / sr;
    let mb = 0;
    for (let i = 1; i <= imax; i++) if (B[i] > mb) mb = B[i];
    for (let i = 1; i <= imax;) {
      let j = i;
      while (j < imax && B[j + 1] >= B[j]) j++;
      let d = j;
      while (d < imax && B[d + 1] <= B[d]) d++;
      if (B[j] > mb * 1e-3 && B[j] > 0) {
        const f = (j + sommet(B, j)) * hz,
          c = Math.cos(2 * Math.PI * f * delta),
          s = Math.sin(2 * Math.PI * f * delta),
          pr = br[j] * c - bi[j] * s,
          pi = br[j] * s + bi[j] * c,
          a = Math.min(1.05, Math.max(0, (ar[j] * pr + ai[j] * pi) / (B[j] * B[j])));
        for (let u = i; u <= d; u++) {
          const p = ar[u] - a * (br[u] * c - bi[u] * s),
            q = ai[u] - a * (br[u] * s + bi[u] * c);
          R[u] = Math.sqrt(p * p + q * q);
        }
      } else for (let u = i; u <= d; u++) R[u] = A[u];
      i = d + 1;
    }
    // plancher local (moyenne géométrique) et pics
    const pics = { f: [], n: [], w: [], a: [], b: [] },
      prem = Math.max(2, Math.floor(25 / hz));
    let somme = 0,
      tot = 0,
      max = 0;
    const sol = new Float32Array(imax + 2);
    for (let i = prem; i <= imax;) {
      const fin = Math.min(imax, Math.max(i + Math.ceil(150 / hz), Math.ceil(i * 1.3)));
      let s = 0;
      for (let u = i; u <= fin; u++) s += Math.log(R[u] + 1e-12);
      s = Math.exp(s / (fin - i + 1));
      for (let u = i; u <= fin; u++) sol[u] = s;
      i = fin + 1;
    }
    for (let i = prem; i < imax; i++) {
      const f = i * hz,
        g = R[i] * (f < 800 ? Math.sqrt(f / 800) : 1);
      tot += R[i] * R[i];
      if (R[i] > R[i - 1] && R[i] >= R[i + 1]) {
        if (R[i] > 1.6 * sol[i]) {
          pics.f.push(f + sommet(R, i) * hz);
          pics.n.push(g);
          pics.a.push(A[i]);
          pics.b.push(Math.max(B[i], B[i - 1], B[i + 1]));
          pics.w.push(R[i] / sol[i]);
        }
        if (g > max) max = g;
      }
    }
    const np = pics.f.length,
      suiv = new Uint16Array(imax + 2);
    for (let i = 0; i < np; i++) {
      // poids : niveau du pic sous le plus fort (40 dB d'étendue), moindre s'il dépasse peu le plancher
      const niv = Math.max(0, 1 + (20 * Math.log10(pics.n[i] / max)) / 40);
      somme += pics.w[i] = niv * Math.min(1, Math.log2(pics.w[i] / 1.6) / 2.5 + 0.1);
    }
    for (let i = 0, p = 0; i <= imax + 1; i++) {
      while (p < np && pics.f[p] < i * hz) p++;
      suiv[i] = p;
    }
    const v = {
      pics,
      suiv,
      hz,
      imax,
      somme,
      max,
      duree,
      ev,
      L,
      A,
      B,
      R,
      net: 0,
      W: null,
      Smax: 0,
      notes: new Map(), // jugements déjà rendus
      indices: new Map(),
    };
    let pp = 0;
    for (let i = 0; i < np; i++) pp += R[Math.round(pics.f[i] / hz)] ** 2;
    v.net = pp / (tot + 1e-30);
    if (ev.raide === undefined) ev.raide = this.raideur(ev);
    v.accord = this.accord;
    this.attribue(v);
    return v;
  }

  /** Attribue les pics aux 88 notes : poids W, pic P et fréquence F de chaque partiel, total S. */
  attribue(v) {
    const { pics, suiv, hz, imax } = v,
      W = (v.W = new Float32Array(NB * HMAX)),
      P = (v.P = new Int16Array(NB * HMAX).fill(-1)),
      F = (v.F = new Float32Array(NB * HMAX)),
      S = (v.S = new Float32Array(NB)),
      tw = new Float32Array(HMAX),
      tp = new Int16Array(HMAX),
      acc = 2 ** (this.accord / 1200),
      flou = 24, // cents
      np = pics.f.length;
    for (let j = 0; j < NB; j++) {
      let mieux = -1;
      const n = NP[j];
      for (const r of RAPPORTS) {
        let s = 0,
          d = 0;
        for (let h = 0; h < n; h++) {
          const f = r[j * HMAX + h] * acc;
          tw[h] = 0;
          tp[h] = -1;
          const poids = 1 / (1 + 0.12 * h);
          if (f > 9000) break;
          d += poids;
          const large = (1731 * 0.13) / v.duree / f,
            sig = Math.sqrt(flou * flou + large * large),
            i0 = Math.max(0, Math.floor((f * 0.965) / hz)),
            haut = f * 1.036;
          for (let p = suiv[Math.min(imax, i0)]; p < np && pics.f[p] < haut; p++) {
            const e = (1731 * Math.log(pics.f[p] / f)) / sig,
              w = pics.w[p] * Math.exp(-0.5 * e * e);
            if (w > tw[h]) {
              tw[h] = w;
              tp[h] = p;
            }
          }
          s += tw[h] * poids;
        }
        s /= d || 1;
        if (s > mieux + 1e-6) {
          mieux = s;
          for (let h = 0; h < n; h++) {
            W[j * HMAX + h] = tw[h];
            P[j * HMAX + h] = tp[h];
            F[j * HMAX + h] = r[j * HMAX + h] * acc;
          }
        }
      }
      S[j] = mieux;
      if (mieux > v.Smax) v.Smax = mieux;
    }
  }

  /**
   * Indices décrivant à quel point l'attaque vue `v` contient la note `k`, sachant que les notes
   * `autres` sont attendues aussi. L'ordre est celui des arbres : le changer oblige à les réapprendre
   * sur des pianos simulés. -1 : sans objet.
   *  0-3   note, durée d'analyse, nombre d'autres notes attendues, force de l'attaque
   *  4-10  partiels de k : ensemble, ceux que nulle autre attendue ne partage, puis un par un
   *  11-13 marge face aux demi-tons et tons voisins
   *  14-18 partiels propres aux notes une octave, une douzième, deux octaves plus bas ou plus haut
   *  19-22, 34 meilleure rivale du clavier
   *  23-24 part du son nouveau expliquée sans k, puis avec
   *  25-28, 45 montée des partiels, niveau d'avant, justesse
   *  29-30, 35-36, 47 allure de l'attaque : son ou bruit, largeur, nombre de pics, raideur
   *  31-33, 44, 46 voie rapide autour des partiels de k
   *  37-43 k n'est-elle que l'harmonique d'une note plus grave ?
   *  48    niveau du fondamental
   *  49-51 glissement des partiels, évolution de leur niveau et du niveau général
   */
  indices(v, k, autres) {
    const x = new Float32Array(NB_INDICES).fill(-1),
      { W, P, F, S, pics, ev } = v,
      j0 = k - BAS,
      o0 = j0 * HMAX,
      n0 = NP[j0],
      flouHz = 0.55 / v.duree,
      proches = (f, g) => Math.abs(f - g) < Math.max(f * 0.026, flouHz),
      // un partiel de la note j tombe-t-il sur la fréquence f ? (partiels rangés par fréquence)
      couvre = (j, f) => {
        const m = Math.max(f * 0.026, flouHz),
          o = j * HMAX,
          fin = o + NP[j];
        for (let u = o; u < fin; u++) {
          const d = F[u] - f;
          if (d >= m) return false;
          if (d > -m) return true;
        }
        return false;
      },
      libre = new Uint8Array(HMAX);
    let nl = 0,
      sl = 0;
    for (let h = 0; h < n0; h++) {
      const f = F[o0 + h];
      if (f > 9000) continue;
      libre[h] = 1;
      for (const a of autres) if (couvre(a - BAS, f)) libre[h] = 0;
      if (libre[h]) {
        nl++;
        sl += W[o0 + h];
      }
    }
    // marge face à la note j : partiels propres à k contre partiels propres à j
    const face = j => {
      const o = j * HMAX,
        n = NP[j];
      let sk = 0,
        nk = 0,
        sj = 0,
        nj = 0;
      for (let h = 0; h < n0; h++) {
        if (!libre[h] || couvre(j, F[o0 + h])) continue;
        sk += W[o0 + h];
        nk++;
      }
      for (let u = 0; u < n; u++) {
        const f = F[o + u];
        if (f > 9000 || W[o + u] < 0) continue;
        if (couvre(j0, f) || autres.some(a => couvre(a - BAS, f))) continue;
        sj += W[o + u];
        nj++;
      }
      return [nk ? sk / nk : -1, nj ? sj / nj : -1, sk, sj];
    };
    x[0] = k;
    x[1] = v.duree * 1000;
    x[2] = autres.length;
    x[3] = ev.N;
    x[4] = S[j0];
    x[5] = nl ? sl / nl : -1;
    x[6] = nl;
    for (let h = 0; h < 3 && h < n0; h++) x[7 + h] = W[o0 + h];
    let s = 0;
    for (let h = 3; h < n0; h++) s += W[o0 + h];
    if (n0 > 3) x[10] = s / (n0 - 3);
    const present = j => j < 0 || j >= NB || autres.includes(j + BAS);
    let m1 = 9,
      m2 = 9,
      somme1 = 9;
    for (const d of [-1, 1, -2, 2]) {
      if (present(j0 + d)) continue;
      const [a, b, c, e] = face(j0 + d);
      if (a < 0) {
        // partiels non séparés : on compare l'attribution directe
        const m = S[j0] - S[j0 + d];
        if (Math.abs(d) == 1) m1 = Math.min(m1, m);
        else m2 = Math.min(m2, m);
        continue;
      }
      if (Math.abs(d) == 1) m1 = Math.min(m1, a - b);
      else m2 = Math.min(m2, a - b);
      somme1 = Math.min(somme1, c - e);
    }
    x[11] = m1;
    x[12] = m2;
    x[13] = somme1;
    if (!present(j0 - 12)) x[14] = face(j0 - 12)[1];
    if (!present(j0 - 19)) x[15] = face(j0 - 19)[1];
    if (!present(j0 - 24)) x[16] = face(j0 - 24)[1];
    if (!present(j0 + 12)) x[17] = face(j0 + 12)[0];
    if (!present(j0 + 19)) x[18] = face(j0 + 19)[0];
    // meilleure rivale parmi toutes les autres notes
    let jr = -1,
      sr = -1;
    for (let j = 0; j < NB; j++) if (j != j0 && !present(j) && S[j] > sr) ((sr = S[j]), (jr = j));
    x[19] = S[j0] - sr;
    if (jr >= 0) {
      const [a, b] = face(jr);
      x[20] = a;
      x[21] = b;
      x[22] = jr - j0;
    }
    // part des pics expliquée par toutes les notes attendues, et par les autres sans k
    const np = pics.f.length,
      expl = new Float32Array(np),
      marque = j => {
        for (let h = 0; h < NP[j]; h++) {
          const p = P[j * HMAX + h];
          if (p >= 0 && W[j * HMAX + h] > expl[p]) expl[p] = W[j * HMAX + h];
        }
      },
      total = () => expl.reduce((a, b) => a + b, 0) / (v.somme + 1e-9);
    for (const a of autres) marque(a - BAS);
    x[23] = total();
    marque(j0);
    x[24] = total();
    // montée des partiels de k, spectre long
    let md = 0,
      mp = 0,
      av = 0,
      na = 0,
      dc = 0,
      ds = 0,
      sm = 0,
      nette = 0,
      lenteur = -1;
    for (let h = 0; h < n0; h++) {
      const f = F[o0 + h],
        i = Math.round(f / v.hz);
      if (f > 9000) break;
      const a = Math.max(v.A[i], v.A[i - 1], v.A[i + 1]),
        b = Math.max(v.B[i], v.B[i - 1], v.B[i + 1]),
        poids = Math.max(0, 1 + (20 * Math.log10((a + 1e-12) / (v.max + 1e-12))) / 40);
      md += poids * Math.max(-10, Math.min(30, 20 * Math.log10((a + 1e-12) / (b + 1e-12))));
      mp += poids;
      av += Math.max(0, 1 + (20 * Math.log10((b + 1e-12) / (v.max + 1e-12))) / 40);
      na++;
      const p = P[o0 + h];
      if (a > 2 * b && W[o0 + h] > 0.1) nette++;
      if (p >= 0) {
        const c = 1200 * Math.log2(pics.f[p] / f),
          w = W[o0 + h];
        dc += w * c;
        ds += w * c * c;
        sm += w;
      }
    }
    x[25] = mp > 0.05 ? md / mp : -20;
    x[26] = av / (na || 1);
    x[27] = sm > 0.05 ? dc / sm : 0;
    x[28] = sm > 0.05 ? Math.sqrt(Math.max(0, ds / sm - (dc / sm) ** 2)) : 60;
    x[29] = v.net;
    x[30] = ev.large;
    // montée et creux des partiels de k dans la voie rapide
    const q = this.rapide(ev, F, o0, n0);
    if (q) {
      x[31] = q.monte;
      x[32] = q.creux;
      x[33] = q.snr;
      lenteur = q.vite;
    }
    x[34] = S[j0] / (sr + 1e-3);
    x[35] = np;
    x[36] = Math.min(400, (1000 * (ev.n - ev.avant)) / this.sr);
    // le fondamental de k dépasse-t-il les partiels voisins d'une note plus grave dont il serait l'harmonique ?
    const niv = f => {
        const i = Math.round(f / v.hz);
        return i < 2 || i > v.imax ? 0 : Math.max(v.R[i], v.R[i - 1], v.R[i + 1]);
      },
      n1 = niv(F[o0]),
      deborde = (j, h) => {
        const o = j * HMAX,
          a = niv(F[o + h - 2]),
          b = h < NP[j] ? niv(F[o + h]) : a;
        return Math.max(
          -30,
          Math.min(30, 20 * Math.log10((n1 + v.max * 1e-3) / (Math.sqrt(a * b) + v.max * 1e-3))),
        );
      };
    [12, 19, 24, 28, 31, 34, 36].forEach((d, i) => {
      if (j0 < d) return;
      const q = deborde(j0 - d, i + 2),
        c = 37 + Math.min(3, i);
      if (i < 4 || (NP[j0 - d] >= i + 3 && q < x[c])) x[c] = q;
    });
    // même question face aux autres notes attendues
    for (const a of autres) {
      const h = Math.round(F[o0] / F[(a - BAS) * HMAX]);
      if (h < 2 || h > NP[a - BAS] || !proches(F[o0], F[(a - BAS) * HMAX + h - 1])) continue;
      const q = deborde(a - BAS, h);
      if (x[41] == -1 || q < x[41]) x[41] = q;
    }
    // fondamental et partiels 1 à 3 des notes une octave et une douzième plus bas
    if (j0 >= 12) x[42] = Math.max(W[o0 - 12 * HMAX], W[o0 - 12 * HMAX + 2]);
    if (j0 >= 19) x[43] = Math.max(W[o0 - 19 * HMAX], W[o0 - 19 * HMAX + 1]);
    x[44] = x[31] - ev.N;
    x[45] = nette / (n0 || 1);
    x[46] = lenteur;
    x[47] = ev.raide;
    // une voix glisse et enfle, une corde frappée reste juste et décroît
    const w = ev.vues[v.e - 1];
    if (w) {
      let g = 0,
        q = 0;
      for (let h = 0; h < n0; h++) {
        const a = P[o0 + h],
          b = w.P[o0 + h],
          m = Math.min(W[o0 + h], w.W[o0 + h]);
        if (a < 0 || b < 0) continue;
        g += m * Math.abs(1200 * Math.log2(pics.f[a] / w.pics.f[b]));
        q += m;
      }
      if (q > 0.03) x[49] = g / q;
    }
    x[50] = this.enfle(ev, v.L, F, o0, n0);
    x[51] = this.enfle(ev, v.L);
    x[48] = 20 * Math.log10((n1 + v.max * 1e-3) / (v.max + 1e-30));
    return x;
  }

  /** Affine l'accord global du piano (±50 cents) à partir d'une note sûre. */
  accorde(v, k) {
    const o0 = (k - BAS) * HMAX;
    let s = 0,
      n = 0;
    for (let h = 0; h < NP[k - BAS]; h++) {
      const p = v.P[o0 + h],
        w = v.W[o0 + h];
      if (p < 0) continue;
      s += w * 1200 * Math.log2(v.pics.f[p] / v.F[o0 + h]);
      n += w;
    }
    if (n < 0.3) return;
    // l'écart est mesuré par rapport à l'accord en vigueur lors de l'analyse
    const c = s / n + v.accord;
    this.accordPoids = Math.min(12, this.accordPoids + 1);
    this.accord += (c - this.accord) / (this.accordPoids + 2);
    this.accord = Math.max(-50, Math.min(50, this.accord));
  }

  /** Niveau (dB) en fin d'analyse par rapport aux 30 premières ms, sur les partiels d'une note ou en tout. */
  enfle(ev, L, F = null, o0 = 0, n0 = 0) {
    const fin = Math.min(this.im1 - 1, ev.f + Math.round(L / PAS));
    if (ev.f < this.im1 - this.HIST + 4 || fin < ev.f + 7) return 0;
    const hc = this.sr / COURT,
      niveau = f => {
        let s = 0;
        if (!F) for (const e of this.ener[f % this.HIST]) s += Math.sqrt(e);
        const M = this.court[f % this.HIST];
        for (let h = 0; h < n0; h++) {
          const i = Math.round(F[o0 + h] / hc);
          if (i > 1 && F[o0 + h] < 9000) s += Math.sqrt(Math.max(M[i], M[i - 1], M[i + 1]));
        }
        return s;
      };
    let tot = 0,
      tard = 0;
    for (let f = ev.f + 1; f <= ev.f + 5; f++) tot = Math.max(tot, niveau(f));
    for (let f = fin - 2; f <= fin; f++) tard += niveau(f) / 3;
    return Math.max(-20, Math.min(20, 20 * Math.log10((tard + 1e-9) / (tot + 1e-9))));
  }

  /** Montée, creux d'avant, niveau sur le bruit et promptitude des partiels d'une note (images de 21 ms). */
  rapide(ev, F, o0, n0) {
    if (ev.f < this.im1 - this.HIST + 14 || ev.f < 12) return null;
    const hc = this.sr / COURT;
    let mr = 0,
      cr = 0,
      nr = 0,
      snr = -20,
      hautT = 0,
      hautV = 0;
    for (let h = 0; h < n0; h++) {
      const i = Math.round(F[o0 + h] / hc);
      if (F[o0 + h] > 9000 || i < 2) continue;
      let haut = 0,
        vite = 0,
        creux = 1e30,
        avant = 0;
      const lu = f => {
        const M = this.court[f % this.HIST];
        return Math.max(M[i], M[i - 1], M[i + 1]);
      };
      for (let f = ev.f; f <= ev.f + 6 && f < this.im1; f++) {
        haut = Math.max(haut, lu(f));
        if (f == ev.f + 2) vite = haut;
      }
      for (let f = ev.f - 6; f <= ev.f - 1; f++) creux = Math.min(creux, lu(f));
      for (let f = ev.f - 12; f <= ev.f - 6; f++) avant = Math.max(avant, lu(f));
      hautT += Math.sqrt(haut);
      hautV += Math.sqrt(vite);
      let b = 0;
      while (b < this.nb - 1 && this.bandes[b + 1] <= i) b++;
      const eps = 2 * this.bruit[b] + 1e-13;
      mr += Math.min(25, 10 * Math.log10((haut + eps) / (creux + eps)));
      cr += Math.min(25, 10 * Math.log10((avant + eps) / (creux + eps)));
      snr = Math.max(snr, 10 * Math.log10((haut + eps) / eps));
      nr++;
    }
    return nr ? { monte: mr / nr, creux: cr / nr, snr, vite: hautV / (hautT + 1e-15) } : null;
  }
  /** Instant d'attaque de `k` : celle de `ev`, ou celle qui la suit de près si les partiels y montent plus. */
  instant(ev, v, k) {
    const j = k - BAS,
      monte = e => this.rapide(e, v.F, j * HMAX, NP[j])?.monte ?? 0;
    let m = ev;
    for (const e of this.evenements)
      if (e.n > ev.n && e.n < ev.n + v.L && e.n < ev.n + ACCORD * this.sr && monte(e) > monte(m) + 2) m = e;
    return m.t;
  }

  /** La note comptée il y a peu sonne encore : l'attaque `ev` en est-elle une nouvelle frappe ? */
  refrappee(ev, v, k, autres) {
    const dt = ev.t - (this.prises.get(k) ?? -9);
    return dt > 1.5 || dt < 0 || decide(contexte(this, v, k, autres, dt), REPETITION) > REFRAPPE;
  }

  /** Vraisemblance (logit) que la note `k` soit attaquée dans la vue `v`. */
  juge(v, k, autres) {
    // aucun partiel de k n'est apparu : inutile d'aller plus loin
    const s = v.S[k - BAS];
    if (s < 0.03 || (!autres.length && s < 0.2 * v.Smax)) return -9;
    const cle = k + ':' + autres.join();
    let p = v.notes.get(cle);
    if (p === undefined) {
      const x = this.indices(v, k, autres);
      p = decide(x);
      v.indices.set(cle, x);
      v.notes.set(cle, p);
    }
    return p;
  }

  /**
   * Note jouée à la place des notes attendues `att`, ou 0 dans le doute. On la cherche sur tout le
   * clavier, 130 à 180 ms après l'attaque ; elle doit dépasser nettement toutes les autres.
   */
  fausseNote(ev, e, att, avant) {
    if (ev.nommee || e < 2) return 0;
    const v = ev.vues[e],
      // l'analyse suivante est-elle attendue ? une attaque proche l'interdit
      suite = e < 4 && !(ev.apres < ev.n + ETAPES[e + 1] * this.sr);
    if (suite) return 0;
    ev.nommee = true;
    const w = ev.vues[e - 1] || v,
      note = k => (this.juge(v, k, []) + this.juge(w, k, [])) / 2,
      rang = Array.from(v.S, (s, j) => [s, j + BAS])
        .sort((a, b) => b[0] - a[0])
        .slice(0, 8)
        .map(([, k]) => [note(k), k])
        .sort((a, b) => b[0] - a[0]),
      [p, k] = rang[0];
    if (p < 2.5 || p - rang[1][0] < 2 || att.includes(k) || avant.includes(k)) return 0;
    // la bonne note reste plausible : se taire
    return att.some(a => note(a) > -1) ? 0 : k;
  }
}
export const NB_INDICES = 52;

/** Décalage (en cases) du sommet de la parabole passant par le maximum local `i`. */
function sommet(M, i) {
  const a = Math.log(M[i - 1] + 1e-12),
    b = Math.log(M[i] + 1e-12),
    c = Math.log(M[i + 1] + 1e-12),
    d = a - 2 * b + c;
  return d < -1e-9 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / d)) : 0;
}

/** Ce qui départage une vraie répétition de `k` d'un frémissement, `dt` secondes après sa frappe. */
export function contexte(o, v, k, autres, dt) {
  const p = o.juge(v, k, autres),
    x = v.indices.get(k + ':' + autres.join());
  return [
    p,
    v.e,
    Math.min(3, Math.floor(dt / 0.15)),
    ...[3, 4, 25, 26, 30, 31, 32, 33, 46, 47, 49, 50, 51].map(i => x[i]),
  ];
}

/** Somme des arbres : `v` indice testé (-1 : feuille), `s` seuil ou valeur, `g` fils gauche, `d` droit. */
function decide(x, arbres = ARBRES) {
  const { debut, v, s, g, d } = arbres;
  let r = arbres.base;
  for (let i = 0; i < debut.length; i++) {
    let n = debut[i];
    while (v[n] >= 0) n = debut[i] + (x[v[n]] <= s[n] ? g[n] : d[n]);
    r += s[n];
  }
  return r;
}

export { ETAPES };

// ---------- Écoute d'une étape ----------
export class Ecoute {
  constructor(oreille) {
    this.o = oreille;
    this.att = [];
    this.ok = new Set();
    this.faux = 0;
    this.quand = new Map(); // note -> instant de son attaque
    this.attendre([], 0);
  }
  /** Commence à attendre `notes` à l'instant `t`. `precedentes` : notes que l'on vient de compter. */
  attendre(notes, t, precedentes = null) {
    const { prises, guettees } = this.o;
    this.att = [...new Set(notes)];
    this.ok = new Set();
    this.quand = new Map();
    this.faux = 0;
    this.depuis = this.debut = t - 0.02;
    this.avant = precedentes ?? [];
    this.apres = new Map(); // note -> n'accepter que les attaques plus tardives
    this.suivi = new Map(); // attaque -> prochaine étape d'analyse
    if (precedentes) {
      // une attaque arrivée juste avant l'appel compte, si elle suit celles déjà comptées
      let d = -Infinity;
      for (const k of precedentes) {
        if (prises.get(k) > t - MEMOIRE) d = Math.max(d, prises.get(k) + 0.001);
        // comptée sans qu'on l'écoute (clavier MIDI, écran) : ce qui a déjà sonné est à elle
        else if (!guettees.has(k)) this.apres.set(k, t - 0.02);
      }
      // étape passée sans être reconnue : la suivante vient peut-être d'être jouée
      this.depuis = Math.min(t, d > 0 ? d : t - 0.25);
    }
    for (const k of this.att) guettees.add(k);
    for (const k of this.att) if (prises.has(k)) this.apres.set(k, prises.get(k) + MEME);
  }
  /**
   * La note `k`, attaquée à l'instant `attaque`, vient de compter ailleurs : n'accepter ici qu'une
   * nouvelle attaque. L'instant donné peut être corrigé du retard du micro : on retrouve le nôtre.
   */
  reprend(k, t, attaque = t) {
    const p = this.o.prises.get(k);
    this.apres.set(
      k,
      Math.max(attaque, p !== undefined && Math.abs(p - attaque) < 0.15 ? p : -Infinity) + MEME,
    );
  }
  trame() {
    const o = this.o;
    this.faux = 0;
    if (!this.att.length) return this.ok;
    for (const ev of o.evenements) {
      if (ev.t < this.depuis || ev.muet || this.fini()) continue;
      let e = this.suivi.get(ev) ?? 0;
      for (; e < ETAPES.length; e++) {
        const v = o.vue(ev, e);
        if (v === null) break;
        if (v) this.examine(ev, v, e);
      }
      this.suivi.set(ev, e);
    }
    return this.ok;
  }
  examine(ev, v, e) {
    const o = this.o;
    let vus = 0;
    for (const k of this.att) {
      if (this.ok.has(k)) {
        if (Math.abs(this.quand.get(k) - ev.t) < ACCORD) vus++;
        continue;
      }
      if (ev.t < this.apres.get(k)) continue;
      const autres = this.att.filter(a => a != k),
        p = o.juge(v, k, autres);
      if (
        p > seuil(e, o.sensibilite) &&
        !(e < 3 && p < 3 && this.harmonique(v, k, p)) &&
        o.refrappee(ev, v, k, autres)
      ) {
        this.ok.add(k);
        const t = o.instant(ev, v, k);
        this.quand.set(k, t);
        o.prises.set(k, t);
        if (p > 2.5 && this.att.length < 4) o.accorde(v, k);
        vus++;
      }
    }
    if (!vus && ev.t >= this.debut) this.faux ||= o.fausseNote(ev, e, this.att, this.avant);
  }
  /** Une note plus grave, non attendue, dont `k` serait l'harmonique explique-t-elle mieux l'attaque ? */
  harmonique(v, k, p) {
    return SOUS_HARMONIQUES.some(
      d => k - d >= BAS && !this.att.includes(k - d) && this.o.juge(v, k - d, []) > p,
    );
  }
  fini() {
    return this.att.every(k => this.ok.has(k));
  }
}

/** Seuil de décision : plus exigeant sur les analyses les plus courtes. */
export function seuil(e, sensibilite) {
  return [2, 1.2, 0.6, 0.3, 0.2, 0.2][e] - 0.4 + (0.5 - sensibilite) * (sensibilite > 0.5 ? 2 : 4);
}
