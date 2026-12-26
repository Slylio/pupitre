// Le clavier dessiné en bas et les notes qui descendent vers lui.
import { $, creer } from './util.js';
import { active, enLecture, etat, reglages } from './etat.js';

const NOIRES = [1, 3, 6, 8, 10],
  NOMS = {
    fr: ['do', 'do♯', 'ré', 'mi♭', 'mi', 'fa', 'fa♯', 'sol', 'la♭', 'la', 'si♭', 'si'],
    en: ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'],
  },
  COULEURS = { r: '#5aa2ff', l: '#ff9a3d', o: '#8a7a80' }, // claires : le nom y est écrit en sombre
  TEMPS_VISIBLES = 5; // hauteur de la zone de chute, en temps

export const nomNote = k => NOMS[reglages.noms]?.[k % 12] ?? '';
/** Nom de `k` tel que la partition l'écrit : `signe` vaut 'diese', 'bemol' ou rien. */
export const nomEcrit = (k, signe) =>
  ({ diese: nomNote(k - 1) && nomNote(k - 1) + '♯', bemol: nomNote(k + 1) && nomNote(k + 1) + '♭' })[signe] ??
  nomNote(k);
/** Nom avec l'octave, même sans nom affiché ailleurs : « si3 », ou « B4 » (le do du milieu est do3 ou C4). */
export const nomPrecis = k =>
  (NOMS[reglages.noms] ?? NOMS.fr)[k % 12] + (Math.floor(k / 12) - (reglages.noms == 'en' ? 1 : 2));

let touches = {}, // hauteur -> élément
  places = {}, // hauteur -> [gauche, largeur] en %
  allumees = [];

/** Dessine les octaves utiles au morceau. */
export function dessineClavier() {
  let bas = Infinity,
    haut = -Infinity;
  for (const s of etat.etapes)
    for (const n of s.notes) {
      bas = Math.min(bas, n.k);
      haut = Math.max(haut, n.k);
    }
  bas -= bas % 12;
  haut += 11 - (haut % 12);
  const largeurMin = innerWidth < 600 ? 24 : 36;
  while (haut - bas + 1 < largeurMin) {
    if (bas > 36) bas -= 12;
    else haut += 12;
  }
  allumees = [];
  ({ touches, places } = poseTouches($('keys'), Math.max(21, bas), Math.min(108, haut)));
}

/** Pose les touches de `bas` à `haut` dans `conteneur`. Rend l'élément et la place de chacune. */
export function poseTouches(conteneur, bas, haut) {
  const touches = {},
    places = {};
  let blanches = 0;
  for (let k = bas; k <= haut; k++) if (!NOIRES.includes(k % 12)) blanches++;
  const w = 100 / blanches,
    elements = [];
  let i = 0;
  for (let k = bas; k <= haut; k++) {
    const noire = NOIRES.includes(k % 12),
      e = creer('b', { className: noire ? 'k' : '' });
    places[k] = noire ? [i * w - w * 0.3, w * 0.6] : [i * w, w];
    if (!noire) i++;
    e.style.left = places[k][0] + '%';
    e.style.width = places[k][1] + '%';
    e.dataset.k = k;
    touches[k] = e;
    elements.push(e);
  }
  conteneur.replaceChildren(...elements);
  return { touches, places };
}

/** Allume exactement ces notes, à la couleur de leur main. */
export function allume(notes) {
  for (const k of allumees) {
    const e = touches[k];
    if (!e) continue;
    e.classList.remove('r', 'l', 'o', 'ok');
    e.removeAttribute('data-nom');
  }
  allumees = notes.map(n => n.k);
  for (const n of notes) {
    const e = touches[n.k];
    if (!e) continue;
    e.classList.add(n.h);
    e.dataset.nom = nomNote(n.k);
  }
}
/** Passe en vert une touche allumée. Rend false si elle est éteinte : elle resterait verte ensuite. */
export function valide(k) {
  if (!allumees.includes(k)) return false;
  touches[k]?.classList.add('ok');
  return true;
}
export function clignoteVert(k) {
  const e = touches[k];
  if (!e) return;
  e.classList.add('fl');
  e.dataset.nom = nomNote(k);
  setTimeout(() => {
    e.classList.remove('fl');
    if (!allumees.includes(k)) e.removeAttribute('data-nom');
  }, 320);
}
const rouges = {}; // hauteur -> minuterie qui éteint la touche
/** Touche jouée à tort : rouge, avec le nom de la note. */
export function clignoteRouge(k, nom) {
  const e = touches[k];
  if (!e) return;
  clearTimeout(rouges[k]);
  e.classList.add('ko');
  e.dataset.nom = nom;
  rouges[k] = setTimeout(() => {
    e.classList.remove('ko');
    if (allumees.includes(k)) e.dataset.nom = nomNote(k);
    else e.removeAttribute('data-nom');
  }, 1000);
}

const toile = $('lane'),
  ctx = toile.getContext('2d');

/** Dessine les notes à venir. `pos` : instant du morceau, en secondes à 100 %. */
export function dessineChute(pos) {
  const W = toile.clientWidth,
    H = toile.clientHeight,
    d = Math.min(2, devicePixelRatio || 1),
    { etapes, position, plage, marche } = etat;
  if (!W || !H) return;
  const largeur = Math.round(W * d),
    hauteur = Math.round(H * d);
  if (toile.width != largeur || toile.height != hauteur) {
    toile.width = largeur;
    toile.height = hauteur;
  }
  ctx.setTransform(d, 0, 0, d, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (enLecture()) return; // ce qui descend dirait la note avant qu'elle soit lue
  ctx.fillStyle = '#ffffff12';
  for (const k in places) if (k % 12 == 0) ctx.fillRect((places[k][0] * W) / 100, 0, 1, H);
  const visible = (etapes.find(s => s.debutMesure)?.temps || 0.6) * TEMPS_VISIBLES,
    v = H / visible; // pixels par seconde
  const cote = W < 600 ? 11 : 14;
  ctx.font = `700 ${cote}px system-ui`;
  ctx.textAlign = 'center';
  // on repart un peu en arrière pour les notes longues encore tenues
  for (let i = Math.max(0, position - 40), fin = plage?.e ?? etapes.length; i < fin; i++) {
    const s = etapes[i];
    if (s.sec > pos + visible) break;
    const bas = H - (s.sec - pos) * v;
    if (s.debutMesure && bas > 0 && bas < H) {
      ctx.fillStyle = '#ffffff1f';
      ctx.fillRect(0, bas, W, 1);
    }
    for (const n of s.notes) {
      const place = places[n.k];
      if (!place) continue;
      const h = Math.max(place[1] * W > 2300 ? 21 : 14, n.d * v - 4),
        y = bas - h;
      if (y > H || (marche != 'attente' && bas > H + h)) continue;
      const aJouer = i == position && active(n.h);
      ctx.globalAlpha = !active(n.h) ? 0.28 : aJouer ? 1 : 0.72;
      ctx.fillStyle = COULEURS[n.h];
      const x = (place[0] * W) / 100 + 1.5,
        w = (place[1] * W) / 100 - 3;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, w, h, Math.min(7, w / 2));
      else ctx.rect(x, y, w, h);
      ctx.fill();
      if (aJouer) {
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#fff';
        ctx.stroke();
      }
      if (h > cote + 4 && w > cote * (nomNote(n.k).length > 2 ? 1.7 : 1.2)) {
        ctx.fillStyle = '#1c1115';
        ctx.fillText(nomNote(n.k), x + w / 2, Math.min(H, bas) - 7);
      }
    }
  }
  ctx.globalAlpha = 1;
}
