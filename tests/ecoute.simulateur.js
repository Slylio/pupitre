/* global window, OfflineAudioContext */
// Simule ce que le micro entend : échantillons de piano mélangés et bruit de fond.
export const SR = 48000;
const BLOC = 768; // comme site/js/micro.js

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

/** Signal contenant les notes `[hauteur, début, durée, gain]`. */
export function enregistre(sons, notes, duree, alea) {
  const signal = new Float32Array(Math.floor(duree * SR));
  for (let i = 0; i < signal.length; i++) signal[i] = (alea() - 0.5) * 0.003;
  for (const [k, debut, tenue, gain] of notes) ajoute(signal, sons, k, debut, tenue, gain);
  return signal;
}

/**
 * Donne le signal à l'oreille bloc par bloc, comme le micro, et appelle `f(t)` après chacun à partir de
 * l'instant `debut`, jusqu'à ce qu'elle rende autre chose que undefined.
 */
export function ecoute(signal, oreille, debut, fin, f) {
  for (let n = BLOC; n <= Math.min(signal.length, fin * SR); n += BLOC) {
    oreille.entend(signal.subarray(n - BLOC, n), n / SR);
    const r = n / SR < debut ? undefined : f(n / SR);
    if (r !== undefined) return r;
  }
}

/** Fichier WAV 16 bits mono, celui que lit le faux micro de Chrome. */
export function wav(signal) {
  const b = Buffer.alloc(44 + signal.length * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + signal.length * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SR, 24);
  b.writeUInt32LE(SR * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(signal.length * 2, 40);
  signal.forEach((x, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32767), 44 + 2 * i));
  return b;
}

/** Les 4 premières secondes de chaque échantillon de piano du site, décodées par le navigateur. */
export async function chargeSons(navigateur, adresse) {
  const page = await navigateur.newPage();
  await page.goto(adresse + 'licences.html');
  const brut = await page.evaluate(async sr => {
    const ctx = new OfflineAudioContext(1, 1, sr),
      r = {};
    for (let k = 21; k <= 108; k += 3) {
      const son = await ctx.decodeAudioData(await (await fetch(`piano/${k}.mp3`)).arrayBuffer()),
        octets = new Uint8Array(son.getChannelData(0).slice(0, 4 * sr).buffer);
      let s = '';
      for (let i = 0; i < octets.length; i += 32768)
        s += String.fromCharCode(...octets.subarray(i, i + 32768));
      r[k] = window.btoa(s);
    }
    return r;
  }, SR);
  await page.close();
  const sons = {};
  for (const k in brut) {
    const b = Buffer.from(brut[k], 'base64');
    sons[k] = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  }
  return sons;
}
