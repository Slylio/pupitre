// Simule ce que le micro entend : échantillons de piano mélangés, bruit de fond, puis le même
// spectre que l'AnalyserNode du navigateur (fenêtre de Blackman, en décibels).
export const SR = 48000;
const COURTE = 8192,
  LONGUE = 16384,
  BREVE = 2048;

/** Générateur pseudo-aléatoire : mêmes essais à chaque lancement. */
export function hasard(graine = 1) {
  let s = graine;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Ajoute la note `k` au signal, à partir de l'échantillon enregistré le plus proche. */
function ajoute(signal, sons, k, debut, duree, gain) {
  const ref = Object.keys(sons)
      .map(Number)
      .sort((a, b) => Math.abs(a - k) - Math.abs(b - k))[0],
    son = sons[ref],
    pas = 2 ** ((k - ref) / 12);
  for (let i = 0, n = Math.floor(debut * SR); n < signal.length; i++, n++) {
    const p = i * pas,
      j = Math.floor(p);
    if (j + 1 >= son.length) break;
    const t = i / SR,
      e = t > duree ? gain * Math.exp(-(t - duree) / 0.12) : gain;
    if (e < 1e-4) break;
    signal[n] += e * (son[j] + (p - j) * (son[j + 1] - son[j]));
  }
}

const tables = {};
function fft(re, im) {
  const n = re.length;
  tables[n] ??= {
    cos: Float64Array.from({ length: n / 2 }, (_, i) => Math.cos((-2 * Math.PI * i) / n)),
    sin: Float64Array.from({ length: n / 2 }, (_, i) => Math.sin((-2 * Math.PI * i) / n)),
  };
  const { cos, sin } = tables[n];
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let l = 2; l <= n; l <<= 1) {
    const h = l / 2,
      q = n / l;
    for (let i0 = 0; i0 < n; i0 += l)
      for (let k = 0; k < h; k++) {
        const c = cos[k * q],
          s = sin[k * q],
          i = i0 + k,
          x = re[i + h] * c - im[i + h] * s,
          y = re[i + h] * s + im[i + h] * c;
        re[i + h] = re[i] - x;
        im[i + h] = im[i] - y;
        re[i] += x;
        im[i] += y;
      }
  }
}

const fenetres = {};
function spectre(signal, fin, taille) {
  const f = (fenetres[taille] ??= Float64Array.from(
    { length: taille },
    (_, i) => 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / taille) + 0.08 * Math.cos((4 * Math.PI * i) / taille),
  ));
  const re = new Float64Array(taille),
    im = new Float64Array(taille);
  for (let i = 0; i < taille; i++) re[i] = (signal[fin - taille + i] ?? 0) * f[i];
  fft(re, im);
  const db = new Float32Array(taille / 2);
  for (let i = 0; i < db.length; i++) db[i] = 20 * Math.log10(Math.hypot(re[i], im[i]) / taille + 1e-9);
  return db;
}

/** Signal contenant les notes `[hauteur, début, durée, gain]`. */
export function enregistre(sons, notes, duree, alea) {
  const signal = new Float32Array(Math.floor(duree * SR));
  for (let i = 0; i < signal.length; i++) signal[i] = (alea() - 0.5) * 0.003;
  for (const [k, debut, tenue, gain] of notes) ajoute(signal, sons, k, debut, tenue, gain);
  return signal;
}

/** Appelle `f(haut, bas, t, bref)` à chaque image, jusqu'à ce qu'elle rende autre chose que undefined. */
export function ecoute(signal, debut, fin, pas, f) {
  for (let t = debut; t < fin; t += pas) {
    const n = Math.floor(t * SR),
      r = f(spectre(signal, n, COURTE), spectre(signal, n, LONGUE), t, spectre(signal, n, BREVE));
    if (r !== undefined) return r;
  }
}
