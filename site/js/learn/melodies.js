// Les suites de notes des dictées : courtes, chantables, tirées parmi toutes celles que ces règles permettent.
const GAMME = [60, 62, 64, 65, 67, 69, 71, 72],
  APPUIS = [60, 64, 67, 72], // do, mi, sol : on y commence, on y finit
  RESOUT = { 61: 62, 63: 62, 66: 67, 68: 67, 70: 69 }, // une touche noire mène à sa voisine
  ACCORDS = ['0,4,7', '2,5,9', '4,7,11', '0,5,9', '2,7,11', '0,4,9'], // les six accords parfaits de do majeur
  SAUT = 5; // demi-tons : la quarte et au-delà

/** Les intervalles, du plus facile au plus difficile, en demi-tons. Le triton, peu chantable, n'y est pas. */
export const PALIERS = [
  { nom: 'secondes et tierces', ecarts: [0, 1, 2, 3, 4] },
  { nom: 'quinte et octave', ecarts: [7, 12] },
  { nom: 'quarte', ecarts: [5] },
  { nom: 'sixtes et septièmes', ecarts: [8, 9, 10, 11] },
];
const palierDe = ecart => PALIERS.findIndex(p => p.ecarts.includes(ecart)),
  accord = notes => ACCORDS.includes([...new Set(notes.map(k => k % 12))].sort((a, b) => a - b).join());

/** La dernière note de `L` suit-elle bien les précédentes, dans une suite de `longueur` notes ? */
function chante(L, longueur) {
  const [z, a, b, c] = [-4, -3, -2, -1].map(i => L.at(i)),
    ecarts = L.slice(1).map((k, i) => k - L[i]),
    d = ecarts.at(-1),
    avant = ecarts.at(-2) ?? 0,
    deja = f => ecarts.slice(0, -1).some(f);
  if (L.length == 1) return longueur == 2 || APPUIS.includes(c);
  if (palierDe(Math.abs(d)) < 0) return false;
  if (!d) return longueur > 2 && !deja(x => !x) && !RESOUT[c]; // une seule note répétée
  if (RESOUT[b]) return c == RESOUT[b];
  if (RESOUT[c] && Math.abs(d) >= SAUT) return false;
  if (Math.abs(d) >= SAUT && deja(x => Math.abs(x) >= SAUT)) return false; // un seul saut
  // après un saut, on revient par une seconde ou une tierce
  if (Math.abs(avant) >= SAUT) return d * avant < 0;
  // deux grands pas dans le même sens : seulement sur un accord parfait
  if (d * avant > 0 && Math.min(Math.abs(d), Math.abs(avant)) > 2 && !accord([a, b, c])) return false;
  if (a < b && b == 71 && c < 67) return false; // le si monte vers do, ou redescend doucement
  return !(a == c && z == b); // pas de va-et-vient
}
/** La suite est-elle finie en repos ? Seules les plus courtes peuvent s'arrêter n'importe où. */
function finit(L, noires) {
  const k = L.at(-1);
  if (RESOUT[k] || (noires && !L.some(x => RESOUT[x]))) return false;
  return L.length < 4 || (APPUIS.includes(k) && palierDe(Math.abs(k - L.at(-2))) < 3);
}

const connues = {};
/** Toutes les suites possibles, rangées par palier de leur plus grand intervalle. */
export function suites(longueur, noires = false) {
  return (connues[[longueur, noires]] ??= (() => {
    const notes = noires ? [...GAMME, ...Object.keys(RESOUT).map(Number)] : GAMME,
      rangs = PALIERS.map(() => []);
    (function suit(L, rang) {
      if (L.length == longueur) {
        if (finit(L, noires)) rangs[rang].push(L);
        return;
      }
      for (const k of notes) {
        const M = [...L, k];
        if (chante(M, longueur)) suit(M, L.length ? Math.max(rang, palierDe(Math.abs(k - L.at(-1)))) : 0);
      }
    })([], 0);
    return rangs;
  })());
}
