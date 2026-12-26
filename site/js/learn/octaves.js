// Reconnaître une note au micro à n'importe quelle octave.
const FAUX_AIGUS = [28, 34]; // écarts d'une note à ses partiels 5 et 7, qui portent un autre nom qu'elle

export const octavesDe = k => [-36, -24, -12, 0, 12, 24, 36].map(d => k + d).filter(n => n >= 24 && n <= 108);

/**
 * Quand toute octave est guettée, un partiel d'une note grave passe parfois pour une note aiguë : mi4 joué
 * donnerait sol♯6. Vrai si la note entendue `k`, attaquée à l'instant `quand`, s'explique mieux ainsi.
 */
export function estPartiel(oreille, k, quand) {
  const ecart = ev => Math.abs(ev.t - quand),
    [ev] = [...oreille.evenements].sort((a, b) => ecart(a) - ecart(b)),
    vue = ev?.vues.filter(Boolean).at(-1);
  return (
    !!vue && FAUX_AIGUS.some(d => k - d >= 21 && oreille.juge(vue, k - d, []) > oreille.juge(vue, k, []))
  );
}
