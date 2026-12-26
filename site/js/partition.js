// La partition : lecture du fichier, étapes à jouer, gravure et repères dessinés par-dessus.
import { $, creer } from './util.js';
import { etat, reglages } from './etat.js';
import { nomEcrit } from './clavier.js';

const NOIRES = { whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25 },
  TEMPO_DEFAUT = 100,
  // OSMD coupe la ligne à 32 767 px par défaut : un long morceau passerait sur deux lignes
  LARGEUR_MAX = 1e6,
  LIGNES_MAX = 5, // lignes supplémentaires : plus loin, une fausse note n'est plus lisible
  ETAPES_MAX = 60000; // garde-fou contre une reprise sans fin

// degré et altération de chaque note, selon que la tonalité va vers les dièses ou les bémols
const DEGRES = {
    diese: [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6],
    bemol: [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6],
    libre: [0, 0, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6], // comme les noms du clavier
  },
  NATURELLES = [0, 2, 4, 5, 7, 9, 11],
  ORDRE_DIESES = [3, 0, 4, 1, 5, 2, 6]; // fa do sol ré la mi si

let osmd,
  armures = [], // dièses (ou bémols, en négatif) à la clé de chaque mesure
  fautes = []; // fausses notes montrées en ce moment : {i, k, pour}

// ---------- Lecture du fichier ----------
/** Texte MusicXML d'un fichier .musicxml ou .mxl (archive). */
export async function lireFichier(blob) {
  const tampon = await blob.arrayBuffer(),
    octets = new Uint8Array(tampon);
  const texte = b => {
    const code = b[0] == 255 && b[1] == 254 ? 'utf-16le' : b[0] == 254 && b[1] == 255 ? 'utf-16be' : 'utf-8';
    return new TextDecoder(code).decode(b);
  };
  if (octets[0] != 0x50 || octets[1] != 0x4b) return texte(octets);
  const zip = await JSZip.loadAsync(tampon),
    index = zip.file('META-INF/container.xml');
  let chemin =
    index &&
    new DOMParser()
      .parseFromString(await index.async('string'), 'text/xml')
      .querySelector('rootfile')
      ?.getAttribute('full-path');
  if (!chemin || !zip.file(chemin))
    chemin = Object.keys(zip.files).find(k => /\.(xml|musicxml)$/i.test(k) && !k.startsWith('META-INF'));
  if (!chemin) throw Error('Cette archive ne contient pas de partition MusicXML.');
  return texte(await zip.file(chemin).async('uint8array'));
}

/** Noires par minute, là où une mesure indique un tempo. */
function tempos(doc) {
  const bpm = [];
  for (const partie of doc.querySelectorAll('part'))
    [...partie.children]
      .filter(e => e.tagName == 'measure')
      .forEach((mesure, i) => {
        if (bpm[i]) return;
        const son = +mesure.querySelector('sound[tempo]')?.getAttribute('tempo');
        if (son > 0) {
          bpm[i] = son;
          return;
        }
        const metronome = mesure.querySelector('metronome'),
          v = parseFloat(metronome?.querySelector('per-minute')?.textContent);
        if (v > 0)
          bpm[i] =
            v *
            (NOIRES[metronome.querySelector('beat-unit')?.textContent] || 1) *
            (metronome.querySelector('beat-unit-dot') ? 1.5 : 1);
      });
  return bpm;
}

/** Retire les fins de volta sans début, que la lecture d'un PDF laisse parfois : OSMD sauterait la mesure. */
export function nettoieVoltas(doc) {
  let change = false;
  for (const partie of doc.querySelectorAll('part')) {
    let ouverte = null;
    for (const volta of partie.querySelectorAll('ending')) {
      const n = volta.getAttribute('number');
      if (volta.getAttribute('type') == 'start') ouverte = n;
      else if (ouverte == n) ouverte = null;
      else {
        volta.remove();
        change = true;
      }
    }
  }
  return change;
}

/** Charge et grave une partition. Lève une erreur lisible si c'est impossible. */
export async function charger(xml, suspectes) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  if (!doc.querySelector('score-partwise,score-timewise'))
    throw Error("Ce fichier n'est pas une partition MusicXML.");
  if (nettoieVoltas(doc)) xml = new XMLSerializer().serializeToString(doc);
  osmd ??= new opensheetmusicdisplay.OpenSheetMusicDisplay('osmd', {
    autoResize: false,
    backend: 'svg',
    drawTitle: false,
    drawSubtitle: false,
    drawComposer: false,
    drawLyricist: false,
    drawPartNames: false,
    followCursor: false,
  });
  osmd.EngravingRules.SheetMaximumWidth = LARGEUR_MAX;
  osmd.EngravingRules.RenderSingleHorizontalStaffline = !etat.enPage;
  await osmd.load(xml);
  osmd.zoom = 1;
  osmd.render();
  construit(tempos(doc));
  etat.suspectes = suspectes;
}

/** Parcourt la partition dans l'ordre joué (reprises comprises) et en tire les étapes. */
function construit(bpms) {
  const etapes = [],
    parties = osmd.Sheet.Instruments,
    piano = parties.find(p => p.Staves.length > 1),
    portees = piano ? piano.Staves : parties.flatMap(p => p.Staves).slice(0, 2);
  const main = p => (p === portees[0] ? 'r' : portees.includes(p) ? 'l' : 'o');
  $('hl').disabled = portees.length < 2;
  // un tempo vaut jusqu'au suivant dans l'ordre écrit : une reprise retrouve celui de sa mesure
  let bpm = bpms.find(x => x) || TEMPO_DEFAUT;
  const tempoDe = Array.from(osmd.Sheet.SourceMeasures, (_, i) => (bpm = bpms[i] || bpm));
  let armure = 0;
  armures = Array.from(
    osmd.Sheet.SourceMeasures,
    m => (armure = m.getKeyInstruction(0)?.keyTypeOriginal ?? armure),
  );
  const c = osmd.cursor;
  c.show();
  c.reset();
  let sec = 0,
    avant = 0,
    miAvant = -1;
  while (!c.Iterator.EndReached && etapes.length < ETAPES_MAX) {
    const it = c.Iterator,
      noire = it.CurrentEnrolledTimestamp.RealValue * 4,
      mi = it.CurrentMeasureIndex,
      mesure = it.CurrentMeasure;
    sec += (Math.max(0, noire - avant) * 60) / (tempoDe[miAvant] ?? tempoDe[mi]);
    avant = noire;
    bpm = tempoDe[mi];
    const etape = { sec, mi, m: mesure.MeasureNumber, x: 0, notes: [], libres: [], clics: [] };
    if (mi != miAvant || it.currentTimeStamp.RealValue <= mesure.AbsoluteTimestamp.RealValue + 1e-6) {
      const chiffrage = mesure.ActiveTimeSignature,
        unite = chiffrage?.Denominator || 4,
        noires = mesure.Duration.RealValue * 4;
      etape.debutMesure = true;
      etape.temps = ((4 / unite) * 60) / bpm;
      etape.nbTemps = chiffrage?.Numerator || 4;
      for (let k = 0; (k * 4) / unite < noires - 1e-6; k++) etape.clics.push(k * etape.temps);
    }
    miAvant = mi;
    for (const n of c.NotesUnderCursor()) {
      if (!n || n.isRest()) continue;
      const k = n.halfTone + 12;
      // appoggiatures, trilles, mordants : permis, jamais demandés
      if (n.ParentVoiceEntry.OrnamentContainer) etape.libres.push(k - 2, k - 1, k + 1, k + 2);
      if (n.IsGraceNote || n.IsCueNote) {
        etape.libres.push(k);
        continue;
      }
      const liaison = n.NoteTie;
      if (liaison && liaison.StartNote !== n) continue;
      etape.notes.push({
        k,
        d: ((liaison ? liaison.Duration : n.Length).RealValue * 4 * 60) / bpm,
        h: main(n.ParentStaff),
        ecrite: n, // la note d'OSMD, pour retrouver sa place sur la portée
      });
    }
    etapes.push(etape);
    c.next();
  }
  c.hide();
  if (!etapes.some(s => s.notes.length)) throw Error('Aucune note trouvée dans cette partition.');
  etat.etapes = etapes;
  etat.total = etapes.reduce((t, s) => Math.max(t, s.sec + Math.max(0.1, ...s.notes.map(n => n.d))), 0);
}

// ---------- Gravure ----------
/** Haut et bas réels de la musique, à l'échelle 1. */
function hauteurs() {
  osmd.zoom = 1;
  osmd.render();
  const b = $('osmd').querySelector('svg').getBBox(),
    mesure = osmd.GraphicSheet.MeasureList.find(c => c.some(Boolean))
      .filter(Boolean)
      .pop();
  return [b.y, Math.max(b.y + b.height, mesure.PositionAndShape.AbsolutePosition.y * 10 + 58)];
}

/** (Re)dessine la partition à la bonne taille et relève les positions. */
export function graver() {
  if (!etat.etapes.length || !osmd) return;
  const vue = $('view'),
    enveloppe = $('wrap').style,
    page = etat.enPage,
    W = vue.clientWidth;
  osmd.EngravingRules.RenderSingleHorizontalStaffline = !page;
  let haut = 0;
  enveloppe.padding = '0';
  if (page) {
    osmd.zoom = (W < 600 ? 0.7 : 1) * reglages.zoom;
    osmd.render();
  } else {
    const h = hauteurs();
    osmd.zoom = Math.max(0.45, Math.min(2, vue.clientHeight / (h[1] - h[0] + 20))) * reglages.zoom;
    osmd.render();
    haut = h[0] - 10;
  }
  const u = 10 * osmd.zoom, // pixels par unité OSMD
    c = osmd.cursor;
  c.show();
  c.reset();
  for (const s of etat.etapes) {
    if (c.Iterator.EndReached) break;
    s.x = (parseFloat(c.cursorElement.style.left) || 0) + 15 * osmd.zoom;
    c.next();
  }
  c.hide();
  etat.cadres = osmd.GraphicSheet.MeasureList.map(colonne => {
    const g = colonne.filter(Boolean);
    if (!g.length) return null;
    const a = g[0].PositionAndShape,
      z = g[g.length - 1].PositionAndShape;
    return {
      x: a.AbsolutePosition.x * u,
      w: a.Size.width * u,
      y: (a.AbsolutePosition.y - 2) * u,
      h: (z.AbsolutePosition.y - a.AbsolutePosition.y + 8) * u,
    };
  });
  // en ligne, le curseur reste au tiers de l'écran : il faut du vide avant et après la musique
  if (!page) enveloppe.padding = `0 ${W * 0.68}px 0 ${W * 0.32}px`;
  $('over').style.left = page ? '0' : W * 0.32 + 'px';
  enveloppe.marginTop = page ? '' : -haut * osmd.zoom + 'px';
  dessineFonds();
  dessinePoints();
  dessineFautes();
  placeCurseur(etat.position, true);
}

// ---------- Repères par-dessus la partition ----------
/** Colore les mesures douteuses et la boucle. */
export function dessineFonds(boucle = etat.boucle) {
  const F = $('fonds');
  F.replaceChildren();
  const ajoute = (mi, classe) => {
    const q = etat.cadres[mi];
    if (!q) return;
    const e = creer('i', { className: classe });
    e.style.cssText = `left:${q.x}px;top:${q.y}px;width:${q.w}px;height:${q.h}px`;
    F.append(e);
  };
  etat.suspectes.forEach(m => ajoute(m - 1, 'sus'));
  if (boucle) for (let i = boucle[0]; i <= boucle[1]; i++) ajoute(i, 'bo');
}

/** Place de la note `n` telle qu'elle est écrite, en unités d'OSMD : centre de la tête, portée, degré. */
function place(n) {
  const g = osmd.EngravingRules.GNote(n.ecrite),
    portee = g?.parentVoiceEntry?.parentStaffEntry?.parentMeasure?.ParentStaffLine;
  if (!portee || !n.ecrite.Pitch) return null;
  const { x, y } = g.PositionAndShape.AbsolutePosition,
    f = n.ecrite.Pitch.FundamentalNote, // demi-tons depuis do
    alteration = ((((n.k - f + 6) % 12) + 12) % 12) - 6,
    degre = 7 * Math.round((n.k - alteration - f) / 12) + NATURELLES.indexOf(f);
  return { x, y, haut: portee.PositionAndShape.AbsolutePosition.y, degre, alteration };
}

/** Centre de la tête de `n`, en pixels dans #over. */
export function placeEcran(n) {
  const p = place(n),
    u = 10 * osmd.zoom;
  return p && { x: p.x * u, y: p.y * u };
}

/** Note écrite pour cette main la plus proche de l'étape `i` : elle dit quelle clé vaut là. */
function repere(i, h) {
  const { etapes } = etat;
  for (let d = 0; d < etapes.length; d++)
    for (const j of [i - d, i + d]) {
      const n = etapes[j]?.notes.find(n => n.h == h);
      if (n) return place(n);
    }
  return null;
}

/** Lignes supplémentaires pour une tête à la hauteur `y`, comptée depuis la ligne du haut. */
const lignesEnPlus = y => {
  const l = [];
  for (let v = -1; v >= y - 0.01; v--) l.push(v);
  for (let v = 5; v <= y + 0.01; v++) l.push(v);
  return l;
};

/** Degré et altération de la note `k`, comme on l'écrirait dans la tonalité de l'étape `i`. */
function epelle(i, k) {
  const armure = armures[etat.etapes[i].mi] ?? 0,
    degre = 7 * Math.floor(k / 12) + DEGRES[armure > 0 ? 'diese' : armure < 0 ? 'bemol' : 'libre'][k % 12],
    alteration = k - 12 * Math.floor(degre / 7) - NATURELLES[degre % 7];
  return { armure, degre, alteration, signe: ['bemol', '', 'diese'][alteration + 1] };
}
/** Nom de la fausse note `k`, le même sur le clavier que sur la portée. */
export const nomFausse = (i, k) => nomEcrit(k, epelle(i, k).signe);

/** Où écrire la fausse note `k` jouée à l'étape `i` à la place de `pour` ; `pour` peut manquer. */
function ouEcrire(i, k, pour) {
  const etape = etat.etapes[i],
    { armure, degre, signe } = epelle(i, k),
    proche = (a, b) => (Math.abs(b.k - (pour ?? k)) < Math.abs(a.k - (pour ?? k)) ? b : a),
    siennes = etape.notes.filter(n => n.h != 'o'),
    modele = siennes.length ? siennes.reduce(proche) : null,
    main = modele?.h ?? (k >= 60 ? 'r' : 'l'),
    essaie = (h, r) => {
      if (!r) return null;
      const y = r.y - r.haut - (degre - r.degre) / 2;
      return { h, y, haut: r.haut, lignes: lignesEnPlus(y) };
    };
  let ici = essaie(main, modele ? place(modele) : repere(i, main));
  // trop loin de cette portée : l'autre, si la note y tient mieux
  if (!ici || ici.lignes.length > 2) {
    const autre = main == 'r' ? 'l' : 'r',
      la = essaie(autre, repere(i, autre));
    if (la && (!ici || la.lignes.length < ici.lignes.length)) ici = la;
  }
  if (!ici) return null;
  // une altération plus tôt dans la mesure, ou à la clé, vaut encore : la note naturelle le dit
  const n = degre % 7,
    aLaCle = armure > 0 ? ORDRE_DIESES.slice(0, armure) : ORDRE_DIESES.slice(7 + armure),
    changee =
      (armure && aLaCle.includes(n)) ||
      etat.etapes.some(
        s =>
          s.mi == etape.mi &&
          s.notes.some(x => {
            const p = x.h == ici.h && place(x);
            return p && p.degre == degre && p.alteration;
          }),
      );
  return {
    x: (modele && place(modele)?.x) ?? etape.x / (10 * osmd.zoom),
    signe: signe || (changee ? 'becarre' : ''),
    ...ici,
  };
}

const SIGNES = {
  diese: 'M-.25 -1.2V1.35M.25 -1.35V1.2M-.55 -.3L.55 -.6M-.55 .6L.55 .3',
  bemol: 'M-.35 -1.7V.65C.2 .3 .5 0 .4 -.3C.2 -.6 -.2 -.4 -.35 -.1',
  becarre: 'M-.3 -1.4V.6L.3 .4M.3 1.4V-.6L-.3 -.4',
};
/** Une tête à la hauteur `y`, de demi-hauteur `r`, tient-elle dans ce que l'écran montre ou peut montrer ? */
function visible(y, r) {
  const o = $('over').getBoundingClientRect(),
    { top, bottom } = etat.enPage ? o : $('view').getBoundingClientRect();
  return o.top + y - r >= top && o.top + y + r <= bottom;
}
/** Tête de note rouge, à côté de la note attendue. */
function dessineFausse(ou, i, k, pour, plus = '') {
  const p = etat.cadres[etat.etapes[i].mi] && ouEcrire(i, k, pour);
  if (!p || p.lignes.length > LIGNES_MAX) return;
  const u = 10 * osmd.zoom,
    e = creer('i', { className: 'fausse ' + plus });
  if (!visible((p.haut + p.y) * u, u / 2)) return;
  // le repère est au centre de la tête
  const lignes = p.lignes.map(v => `M-1 ${v - p.y}H1`).join('');
  e.innerHTML = `<svg viewBox="-3 -6 6 12"><path d="${lignes}"/><ellipse rx=".64" ry=".46" transform="rotate(-20)"/>${
    p.signe ? `<path class="signe" transform="translate(-1.35 0)" d="${SIGNES[p.signe]}"/>` : ''
  }</svg>`;
  Object.assign(e.dataset, { k, i });
  // l'altération se lit entre les deux têtes
  e.style.cssText = `left:${(p.x + (p.signe ? 2.7 : 1.7) - 3) * u}px;top:${(p.haut + p.y - 6) * u}px;width:${6 * u}px;height:${12 * u}px`;
  $(ou).append(e);
}
function dessineFautes() {
  $('fautes').replaceChildren();
  for (const f of fautes) dessineFausse('fautes', f.i, f.k, f.pour);
}
/** Montre la fausse note `k`, jouée à l'étape `i` au lieu de `pour`. */
export function montreFausse(i, k, pour) {
  if (fautes.some(f => f.i == i && f.k == k)) return;
  fautes.push({ i, k, pour });
  dessineFautes();
}
/** Efface les fausses notes de l'étape `i` (ou toutes), ou seulement celles jouées au lieu de `pour`. */
export function effaceFausses(i, pour) {
  const reste = fautes.filter(f => i != null && (f.i != i || (pour != null && f.pour != pour)));
  if (reste.length == fautes.length) return;
  fautes = reste;
  dessineFautes();
}

/** Point vert ou rouge sous l'étape `i`, si elle a été jouée ; ses notes ratées sont entourées. */
export function dessinePoint(i) {
  const s = etat.etapes[i],
    r = etat.resultats[i],
    q = s && etat.cadres[s.mi];
  if (!q || !r) return;
  const e = creer('i', { className: 'pt' });
  e.style.cssText = `left:${s.x}px;top:${q.y + q.h - 10}px;background:var(--${r.ok ? 'ok' : 'ko'})`;
  $('pts').append(e);
  const u = 10 * osmd.zoom;
  for (const n of s.notes) {
    const p = r.erreurs?.[n.k] && r.mains.includes(n.h) && placeEcran(n);
    if (!p) continue;
    const c = creer('i', { className: 'ratee' });
    c.style.cssText = `left:${p.x}px;top:${p.y}px;width:${2.1 * u}px;height:${1.8 * u}px`;
    $('pts').append(c);
  }
  for (const { k, pour } of r.fausses ?? []) dessineFausse('pts', i, k, pour, 'passee');
}
export function dessinePoints() {
  $('pts').replaceChildren();
  for (const i in etat.resultats) dessinePoint(i);
}

const calme = matchMedia('(prefers-reduced-motion: reduce)');
let defilement = 0;
/** Place le curseur sur l'étape `i`, ou en `x` entre deux étapes. `saut` : sans mouvement progressif. `defile` : la partition suit. */
export function placeCurseur(i, saut = false, x = undefined, defile = true) {
  const s = etat.etapes[i],
    q = s && etat.cadres[s.mi],
    vue = $('view');
  if (!q) return;
  x ??= s.x;
  const numero = s.m < 1 ? 'Levée' : `${innerWidth < 600 ? '' : 'Mesure '}${s.m}/${etat.etapes.at(-1).m}`;
  if ($('nm').textContent != numero) $('nm').textContent = numero;
  $('cur').style.cssText = `display:block;left:${x - 15}px;top:${q.y}px;height:${q.h}px`;
  const part = Math.round((1000 * s.sec) / etat.total) / 10;
  $('prog').firstElementChild.style.width = part + '%';
  $('prog').setAttribute('aria-valuenow', Math.round(part));
  $('prog').setAttribute('aria-valuetext', `mesure ${s.m}`);
  if (!defile) {
    defilement = etat.enPage ? x : vue.scrollLeft;
    return;
  }
  if (etat.enPage) {
    if (saut || q.y < vue.scrollTop || q.y + q.h > vue.scrollTop + vue.clientHeight)
      vue.scrollTo({ top: Math.max(0, q.y - 20), behavior: saut || calme.matches ? 'auto' : 'smooth' });
  } else {
    defilement = saut ? x : defilement + (x - defilement) * 0.25;
    // posée, la partition reste libre de suivre la molette ou le doigt
    if (Math.abs(vue.scrollLeft - defilement) >= 1) vue.scrollLeft = defilement;
  }
}
export const cacheCurseur = () => ($('cur').style.display = 'none');

/** Coche verte au-dessus de ce qui vient d'être bien joué. */
export function coche() {
  const e = creer('i', { className: 'coche' }),
    c = $('cur').style;
  e.style.left = parseFloat(c.left) + 15 + 'px';
  e.style.top = c.top;
  $('over').append(e);
  setTimeout(() => e.remove(), 700);
}

/** Étape la plus proche du curseur fixe quand la partition défile en ligne. */
export function etapeSousCurseur() {
  const x = $('view').scrollLeft,
    { etapes, plage } = etat;
  let mieux = 0;
  for (let i = plage?.s ?? 0, fin = plage?.e ?? etapes.length, d = Infinity; i < fin; i++) {
    const e = Math.abs(etapes[i].x - x);
    if (e < d - 0.5) {
      d = e;
      mieux = i;
    }
  }
  return mieux;
}

/** Mesure gravée sous le point touché (coordonnées de l'écran), ou -1. */
export function mesureSous(clientX, clientY) {
  const b = $('over').getBoundingClientRect(),
    x = clientX - b.left,
    y = clientY - b.top;
  return etat.cadres.findIndex(
    r => r && x >= r.x && x <= r.x + r.w && (!etat.enPage || (y >= r.y - 10 && y <= r.y + r.h + 10)),
  );
}
/** Étape de la mesure `mi` la plus proche du point touché, dans la boucle si possible, ou -1. */
export function etapeSous(mi, clientX) {
  const x = clientX - $('over').getBoundingClientRect().left,
    p = etat.plage;
  let mieux = -1,
    distance = Infinity;
  etat.etapes.forEach((s, i) => {
    if (s.mi != mi) return;
    const d = Math.abs(s.x - x) + (p && (i < p.s || i >= p.e) ? 1e6 : 0);
    if (d < distance - 0.5) {
      distance = d;
      mieux = i;
    }
  });
  return mieux;
}
