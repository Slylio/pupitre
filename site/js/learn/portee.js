// Dessin d'une portée et de ses notes, en SVG. Unité : l'interligne ; y vers le bas, 0 sur la 5e ligne.
import { hampe, lignesEnPlus, place } from './notes-logique.js';

const SVG = 'http://www.w3.org/2000/svg';
export const ECART = 7.5; // entre les deux portées d'un système
export const LARGEUR_CLE = 4.4; // place de la clé, à gauche
/** Haut de la portée de chaque clé dans le système. */
export const hautDe = (cle, deux) => (deux && cle == 'fa' ? 4 + ECART : 0);
const y = p => (8 - p) / 2,
  r = x => Math.round(x * 1000) / 1000;

/** Trait à la plume : contour lisse autour de points [x, y, épaisseur]. */
function plume(points) {
  const P = [],
    lisse = (a, b, c, d, t) =>
      0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3);
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b, c, d] = [-1, 0, 1, 2].map(j => points[Math.max(0, Math.min(points.length - 1, i + j))]);
    for (let t = 0; t < 1; t += 0.1) P.push([0, 1, 2].map(j => lisse(a[j], b[j], c[j], d[j], t)));
  }
  P.push(points.at(-1));
  const cote = s =>
    P.map(([x, y, e], i) => {
      const a = P[Math.max(0, i - 1)],
        b = P[Math.min(P.length - 1, i + 1)],
        n = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return `${r(x - (s * e * (b[1] - a[1])) / n / 2)} ${r(y + (s * e * (b[0] - a[0])) / n / 2)}`;
    });
  return `M${[...cote(1), ...cote(-1).reverse()].join('L')}Z`;
}
const rond = (x, y, a) => `M${x - a} ${y}a${a} ${a} 0 1 0 ${2 * a} 0a${a} ${a} 0 1 0 ${-2 * a} 0Z`;

// Clé de sol : la boucle entoure la 2e ligne (y = 3). Clé de fa : les points encadrent la 4e (y = 1).
const CLES = {
  sol:
    plume([
      [1.32, 3.52, 0.06],
      [0.98, 3.2, 0.16],
      [1.0, 2.62, 0.26],
      [1.55, 2.22, 0.36],
      [2.2, 2.5, 0.36],
      [2.42, 3.1, 0.3],
      [2.1, 3.72, 0.2],
      [1.42, 3.95, 0.15],
      [0.62, 3.65, 0.28],
      [0.2, 2.85, 0.4],
      [0.42, 1.85, 0.38],
      [1.15, 0.95, 0.32],
      [1.82, 0.15, 0.3],
      [2.05, -0.65, 0.22],
      [1.86, -1.27, 0.1],
      [1.42, -0.85, 0.2],
      [1.24, 0.05, 0.2],
      [1.38, 1.3, 0.15],
      [1.66, 3.1, 0.13],
      [1.86, 4.4, 0.13],
      [1.72, 5.2, 0.13],
      [1.2, 5.53, 0.12],
      [0.72, 5.25, 0.08],
    ]) + rond(0.9, 4.95, 0.36),
  fa:
    plume([
      [0.42, 0.95, 0.1],
      [0.5, 0.4, 0.12],
      [1.05, 0.06, 0.15],
      [1.72, 0.4, 0.38],
      [1.9, 1.15, 0.46],
      [1.55, 2.2, 0.32],
      [0.9, 2.95, 0.16],
      [0.1, 3.48, 0.05],
    ]) +
    rond(0.66, 1.0, 0.36) +
    rond(2.62, 0.5, 0.21) +
    rond(2.62, 1.5, 0.21),
};
const ALTERATIONS = {
  diese: 'M-.26-1.22h.12V1.4h-.12ZM.16-1.4h.12V1.22H.16ZM-.5-.32.5-.68v.32L-.5 0ZM-.5.68.5.32v.32L-.5 1Z',
  bemol:
    'M-.42-1.75h.13v1.5C-.05-.48.45-.5.45-.02.45.4-.1.62-.42.95ZM-.29-.03V.55C.02.3.17.12.17-.08.17-.3-.1-.25-.29-.03Z',
  becarre: 'M-.36-1.4h.12V-.42L.36-.6V1.4H.24V.46L-.36.64ZM-.24-.1V.3L.24.14v-.4Z',
};

function element(balise, attributs = {}, ...enfants) {
  const e = document.createElementNS(SVG, balise);
  for (const k in attributs) e.setAttribute(k, attributs[k]);
  e.append(...enfants);
  return e;
}
/** `[x, y, largeur, hauteur]` : la partie du dessin à montrer. */
const toile = (vue, classe, ...enfants) =>
  element('svg', { viewBox: vue.map(r).join(' '), class: classe, 'aria-hidden': 'true' }, ...enfants);
const trait = (x, y, w, h) => element('rect', { x: r(x), y: r(y), width: r(w), height: r(h) });

/** Haut et bas du dessin pour montrer ces notes, leur nom compris. */
export function cadre(notes, deux) {
  const Y = notes.map(n => hautDe(n.cle, deux) + y(place(n)));
  return [
    Math.min(-2, ...Y.map(v => v - 2.6)),
    // le nom d'une note dièse est écrit plus bas
    Math.max(deux ? 10 + ECART : 6, ...Y.map((v, i) => v + (notes[i].alt > 0 ? 3.2 : 2.6))),
  ];
}

/** Les lignes et les clés, sur `largeur` interlignes. */
export function dessinePortee(cles, [haut, bas], largeur) {
  const deux = cles.length > 1,
    marge = deux ? 0.9 : 0,
    s = toile([0, haut, largeur, bas - haut], 'portee');
  for (const c of cles) {
    const h = hautDe(c, deux);
    for (let i = 0; i < 5; i++) s.append(trait(marge, h + i - 0.05, largeur - marge, 0.1));
    s.append(element('path', { d: CLES[c], transform: `translate(${marge + 0.6} ${h})` }));
  }
  if (deux) {
    const fin = 8 + ECART,
      m = fin / 2,
      accolade = plume([
        [0.78, 0, 0.05],
        [0.45, 0.9, 0.24],
        [0.52, m * 0.55, 0.3],
        [0.5, m * 0.85, 0.2],
        [0.12, m, 0.05],
        [0.5, m * 1.15, 0.2],
        [0.52, m * 1.45, 0.3],
        [0.45, fin - 0.9, 0.24],
        [0.78, fin, 0.05],
      ]);
    s.append(trait(marge, -0.06, 0.14, fin + 0.12), element('path', { d: accolade }));
  }
  return s;
}

/** Une noire avec ce qu'il lui faut autour, la tête en x = `x`. `nom` : écrit du côté sans hampe. */
export function dessineNote(n, nom = '', x = 0, deux = false) {
  const p = place(n),
    { monte, longueur } = hampe(p),
    tete = y(p),
    signe = n.alt > 0 ? 'diese' : n.alt < 0 ? 'bemol' : n.becarre ? 'becarre' : '',
    g = element('g', { transform: `translate(${r(x)} ${hautDe(n.cle, deux)})` });
  for (const l of lignesEnPlus(p)) g.append(trait(-1.05, y(l) - 0.07, 2.1, 0.14));
  g.append(
    element('ellipse', { rx: 0.63, ry: 0.45, transform: `translate(0 ${tete}) rotate(-22)` }),
    monte
      ? trait(0.47, tete - longueur, 0.12, longueur - 0.12)
      : trait(-0.59, tete + 0.12, 0.12, longueur - 0.12),
  );
  if (signe)
    g.append(
      element('path', {
        d: ALTERATIONS[signe],
        transform: `translate(-1.6 ${tete}) scale(1.1)`,
        'fill-rule': signe == 'diese' ? 'nonzero' : 'evenodd', // la boucle du bémol est creuse
      }),
    );
  if (nom) {
    const t = element('text', {
      y: r(monte ? tete + (n.alt > 0 ? 2.7 : 2.1) : tete - 1.1),
      'text-anchor': 'middle',
    });
    t.textContent = nom;
    g.append(t);
  }
  return g;
}

export const LARGEUR_NOTE = 6;
/** La note seule dans son dessin, pour la file qui défile. */
export const noteSeule = (n, [haut, bas], nom, deux) =>
  toile(
    [-LARGEUR_NOTE / 2, haut, LARGEUR_NOTE, bas - haut],
    'note',
    element('rect', {
      class: 'fond',
      x: -2.3,
      y: haut,
      width: 4.2,
      height: bas - haut,
      rx: 0.7,
    }),
    dessineNote(n, nom, 0, deux),
  );
