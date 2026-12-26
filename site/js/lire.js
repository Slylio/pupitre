// Lire un morceau comme une feuille posée sur un pupitre : la page entière, sans rien par-dessus.
// Le PDF d'origine quand il existe ; sinon une gravure à part, qui ne touche pas à celle du lecteur.
import { $, creer, toast } from './util.js';
import { api, jette, original } from './api.js';
import { gardeAllume } from './ecran.js';
import { lireFichier, nettoieVoltas } from './partition.js';

export const LIVRE =
  '<path d="M12 6.500C10 5 7 4.500 3 4.500v14c4 0 7 .5 9 2 2-1.500 5-2 9-2v-14c-4 0-7 .5-9 2zM12 6.500v14"/>';

const BORD = 0.3, // part de l'écran, à gauche et à droite, qui tourne la page
  BARRE = 4000, // ms : la barre se cache seule
  LARGEUR_LISIBLE = 480, // px : en dessous, pas deux pages côte à côte
  PERTE_MAX = 0.8, // ni si chacune devient plus petite que cette part de la page seule
  DENSITE_MAX = 3,
  PIXELS_MAX = 8e6, // par page : un iPad de 13 pouces en demande 5,7 millions
  // recadrage
  ANALYSE = 800, // px : largeur de la page examinée
  ENCRE = 24, // écart de gris avec le papier, sur 255 : même un trait pâle compte
  NOIR = 60, // idem pour un bord de scan
  PLEIN = 0.85, // part sombre d'une ligne qui n'est que bord de scan : une barre de mesure en a moins
  BORD_SCAN = 0.08, // un bord plus épais n'en est peut-être pas un
  MARGE = 0.015, // papier gardé autour de la musique, en part de la largeur
  RECADRAGE_MIN = 0.6; // part de la largeur gardée au moins : trois notes ne remplissent pas l'écran

// ---------- Recadrage ----------
/**
 * Ce qu'il faut montrer d'une page, en parts de sa largeur et de sa hauteur : `papier`, sans les bords
 * sombres d'un scan, et `musique`, sans les marges. Dans le doute, tout est gardé.
 */
export function cadres(canvas) {
  const { width: L, height: H } = canvas,
    { data } = canvas.getContext('2d').getImageData(0, 0, L, H),
    gris = new Uint8Array(L * H),
    nombre = new Uint32Array(256);
  for (let i = 0; i < gris.length; i++) {
    gris[i] = (data[4 * i] * 3 + data[4 * i + 1] * 6 + data[4 * i + 2]) / 10;
    nombre[gris[i]]++;
  }
  const fond = nombre.indexOf(Math.max(...nombre)), // la teinte la plus courante est celle du papier
    b = { g: 0, h: 0, d: L - 1, b: H - 1 },
    /** Pixels plus sombres que le papier de `ecart` sur la colonne, ou la ligne, `n` de la boîte. */
    compte = (colonne, n, ecart) => {
      const [de, a, pas, base] = colonne ? [b.h, b.b, L, n] : [b.g, b.d, 1, n * L];
      let t = 0;
      for (let i = de; i <= a; i++) if (gris[base + i * pas] < fond - ecart) t++;
      return t;
    },
    cotes = [
      ['g', 1, true],
      ['d', -1, true],
      ['h', 1, false],
      ['b', -1, false],
    ];
  // bords de scan : seulement des lignes presque toutes sombres, à partir du bord même de la page
  for (const [cote, sens, colonne] of cotes) {
    const long = () => (colonne ? b.b - b.h : b.d - b.g) + 1,
      max = (colonne ? L : H) * BORD_SCAN;
    let n = 0;
    while (n <= max && compte(colonne, b[cote] + sens * n, NOIR) > PLEIN * long()) n++;
    if (n && n <= max) b[cote] += sens * (n + 2); // deux de plus : le passage du sombre au papier
  }
  const papier = { ...b };
  for (const [cote, sens, colonne] of cotes) {
    const [bas, haut] = colonne ? [b.g, b.d] : [b.h, b.b];
    let n = b[cote];
    // un pixel seul est une poussière
    while (n >= bas && n <= haut && compte(colonne, n, ENCRE) < 2) n += sens;
    if (n < bas || n > haut) break; // page blanche
    b[cote] = n;
  }
  const marge = MARGE * L,
    manque = Math.max(0, RECADRAGE_MIN * (papier.d - papier.g) - (b.d - b.g)) / 2,
    parts = ({ g, h, d, b }) => ({ x: g / L, y: h / H, l: (d + 1 - g) / L, h: (b + 1 - h) / H });
  return {
    papier: parts(papier),
    musique: parts({
      g: Math.max(papier.g, b.g - marge - manque),
      d: Math.min(papier.d, b.d + marge + manque),
      h: Math.max(papier.h, b.h - marge),
      b: Math.min(papier.b, b.b + marge),
    }),
  };
}

/** S'il reste de la place en hauteur, montre plus de papier : une page à moitié vide garde sa musique en haut. */
function complete({ papier, musique }, hauteur) {
  const h = Math.min(papier.h, Math.max(musique.h, hauteur)),
    y = Math.max(papier.y, Math.min(musique.y, papier.y + papier.h - h));
  return { ...musique, y, h };
}

// ---------- Les deux sources ----------
// { n, forme, page(i, W, H), fin() } ; `forme` : largeur sur hauteur ; `page` : la page i, entière dans W x H.

/** Place `e` au milieu de W x H, sur un pixel entier de l'écran pour rester net. */
function pose(e, l, h, W, H) {
  const net = x => Math.round(x * devicePixelRatio) / devicePixelRatio;
  e.style.cssText = `width:${l}px;height:${h}px;left:${net((W - l) / 2)}px;top:${net((H - h) / 2)}px`;
  return e;
}

function depuisOriginal(P) {
  const connus = [];
  const examine = async i => {
    if (connus[i]) return connus[i];
    const c = await P.rend(i, ANALYSE);
    try {
      return (connus[i] = { ...cadres(c), forme: c.width / c.height });
    } finally {
      jette(c);
    }
  };
  return {
    n: P.n,
    forme: async () => (await examine(0)).forme,
    async page(i, W, H) {
      const x = await examine(i),
        z = complete(x, (x.musique.l * x.forme * H) / W),
        forme = (z.l * x.forme) / z.h,
        l = Math.min(W, H * forme),
        densite = Math.min(devicePixelRatio, DENSITE_MAX, Math.sqrt((PIXELS_MAX * forme) / (l * l))),
        c = await P.rend(i, Math.floor(l * densite), z);
      return pose(c, c.width / densite, c.height / densite, W, H);
    },
    fin: () => P.fin(),
  };
}

/** Pages d'un MusicXML. Un petit écran reçoit des pages à sa forme, avec des notes plus grosses. */
async function depuisPartition(m, zone) {
  const xml = await lireFichier(await (await api('partition', { source: m.chemin })).blob()),
    doc = new DOMParser().parseFromString(xml, 'text/xml'),
    partition = doc.querySelector('score-partwise,score-timewise');
  if (!partition) throw Error("Ce fichier n'est pas une partition MusicXML.");
  nettoieVoltas(doc);
  if (![...doc.querySelectorAll('work-title,movement-title')].some(e => e.textContent.trim())) {
    const titre = doc.createElement('movement-title');
    titre.textContent = m.nom;
    doc.querySelectorAll('movement-title').forEach(e => e.remove());
    const suite = [...partition.children].find(e => !/^(work|movement-number)$/.test(e.tagName));
    partition.insertBefore(titre, suite);
  }
  const [court, long] = [innerWidth, innerHeight].sort((a, b) => a - b),
    [L, H] = court < 600 ? [640, Math.round((640 * long) / court)] : [1000, 1400],
    presse = creer('div', { id: 'presse' });
  presse.style.width = L + 'px';
  zone.append(presse);
  try {
    const osmd = new opensheetmusicdisplay.OpenSheetMusicDisplay(presse, {
      autoResize: false,
      backend: 'svg',
      disableCursor: true,
      drawTitle: true,
      drawSubtitle: true,
      drawComposer: true,
      drawLyricist: false,
      drawPartNames: false,
      drawMeasureNumbersOnlyAtSystemStart: true,
    });
    const regles = osmd.EngravingRules;
    regles.PageLeftMargin = regles.PageRightMargin = regles.TitleTopDistance = regles.PageTopMargin = 2.5;
    osmd.setPageFormat(`${L}x${H}`);
    await osmd.load(new XMLSerializer().serializeToString(doc));
    osmd.render();
    const feuilles = [...presse.querySelectorAll('svg')];
    for (const s of feuilles) s.setAttribute('viewBox', `0 0 ${L} ${H}`);
    return {
      n: feuilles.length,
      forme: () => L / H,
      page(i, W, H2) {
        const k = Math.min(W / L, H2 / H);
        return pose(feuilles[i], L * k, H * k, W, H2);
      },
      fin() {},
    };
  } finally {
    presse.remove();
  }
}

// ---------- Lecture ----------
/** Ouvre la lecture de `m`. `apres` est appelé quand elle se ferme. */
export async function lire(m, apres = () => {}) {
  const dlg = $('lire'),
    zone = $('feuilles'),
    barre = $('barre'),
    [bouton, titre, compteur] = barre.children,
    ecoute = new AbortController(),
    { signal } = ecoute;
  if (dlg.open) return;

  let source = null,
    premiere = 0, // première page montrée
    pas = 1, // pages montrées à la fois
    version = 0, // change avec la taille de l'écran : les dessins d'avant sont à refaire
    occupe = false,
    affichees = [],
    minuterie = 0,
    attente = 0;
  const pages = new Map(); // seulement celles montrées et leurs voisines : {element, version}

  const suite = (de, n = pas) =>
      Array.from({ length: n }, (_, k) => de + k).filter(i => i >= 0 && i < source.n),
    montrees = () => suite(premiere),
    // la suivante passe avant la précédente : c'est là qu'on va
    voulues = () => [...montrees(), ...suite(premiere + pas), ...suite(premiere - pas)],
    libere = e => e instanceof HTMLCanvasElement && jette(e);

  function montreBarre(oui) {
    clearTimeout(minuterie);
    barre.hidden = !oui;
    if (oui && affichees.length) minuterie = setTimeout(montreBarre, BARRE, false);
  }
  function compte() {
    const [a, b] = montrees();
    compteur.textContent = `page ${a + 1}${b ? '-' + (b + 1) : ''} / ${source.n}`;
    if (b) compteur.textContent = compteur.textContent.replace('page', 'pages');
  }
  /** Montre les pages voulues dès qu'elles sont toutes prêtes ; d'ici là, les précédentes restent. */
  function montre() {
    const L = montrees();
    if (L.every(i => pages.has(i))) {
      const places = Array.from({ length: pas }, (_, k) =>
        creer('div', { className: 'feuille' }, ...(L[k] == null ? [] : [pages.get(L[k]).element])),
      );
      zone.replaceChildren(...places);
      const debut = !affichees.length;
      affichees = L;
      $('attente').hidden = true;
      if (debut) montreBarre(!barre.hidden);
    }
    const garde = [...voulues(), ...affichees];
    for (const [i, p] of pages)
      if (!garde.includes(i)) {
        libere(p.element);
        pages.delete(i);
      }
  }
  async function dessine(i) {
    try {
      return await source.page(i, Math.floor(zone.clientWidth / pas), zone.clientHeight);
    } catch (e) {
      if (!signal.aborted) console.error('page', i + 1, e);
      return creer('p', { textContent: `La page ${i + 1} est illisible.` });
    }
  }
  /** Dessine ce qui manque, une page à la fois, la plus utile d'abord. */
  async function prepare() {
    if (occupe) return;
    occupe = true;
    while (!signal.aborted) {
      const i = voulues().find(i => pages.get(i)?.version != version);
      if (i == null) break;
      const v = version,
        element = await dessine(i);
      if (signal.aborted || v != version || !voulues().includes(i)) {
        libere(element);
        continue;
      }
      const ancien = pages.get(i)?.element;
      pages.set(i, { element, version: v });
      montre();
      if (ancien != element) libere(ancien);
    }
    occupe = false;
  }
  function tourne(sens) {
    const i = premiere + sens * pas;
    if (!source || i < 0 || i >= source.n) return;
    premiere = i;
    compte();
    montre();
    if (!barre.hidden) montreBarre(true);
    prepare();
  }
  /** Une page ou deux, selon l'écran. */
  async function mesure() {
    const forme = await source.forme(),
      { clientWidth: W, clientHeight: H } = zone;
    if (signal.aborted || !W || !H) return;
    const seule = Math.min(W, H * forme),
      cote = Math.min(W / 2, H * forme);
    pas = source.n > 1 && cote >= Math.max(LARGEUR_LISIBLE, PERTE_MAX * seule) ? 2 : 1;
    premiere -= premiere % pas;
    version++;
    compte();
    prepare();
  }

  const laisse = gardeAllume(),
    taille = new ResizeObserver(() => {
      clearTimeout(attente);
      attente = setTimeout(mesure, affichees.length ? 150 : 0);
    });
  dlg.addEventListener(
    'close',
    () => {
      ecoute.abort();
      clearTimeout(minuterie);
      clearTimeout(attente);
      taille.disconnect();
      laisse();
      for (const p of pages.values()) libere(p.element);
      pages.clear();
      zone.replaceChildren();
      source?.fin();
      apres();
    },
    { signal },
  );
  bouton.onclick = () => dlg.close();
  dlg.addEventListener(
    'click',
    e => {
      if (barre.contains(e.target)) return;
      const x = e.clientX / innerWidth;
      if (x < BORD) tourne(-1);
      else if (x > 1 - BORD) tourne(1);
      else montreBarre(barre.hidden);
    },
    { signal },
  );
  document.addEventListener(
    'keydown',
    e => {
      const sens = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[e.key];
      if (!sens || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      tourne(sens);
    },
    { signal },
  );

  titre.textContent = m.nom;
  compteur.textContent = '';
  dlg.setAttribute('aria-label', 'Lecture : ' + m.nom);
  $('attente').hidden = false;
  montreBarre(true);
  dlg.showModal();
  try {
    await new Promise(r => setTimeout(r, 30)); // laisse « Ouverture… » s'afficher
    const P = m.source && (await original(m.chemin));
    if (signal.aborted) return void (P && P.fin());
    source = P ? depuisOriginal(P) : await depuisPartition(m, dlg);
    if (signal.aborted) return source.fin();
    await source.forme(); // un fichier illisible se voit ici
    if (!signal.aborted) taille.observe(zone);
  } catch (e) {
    if (signal.aborted) return;
    console.error(e);
    dlg.close();
    toast(e.message);
  }
}
