// La partition : lecture du fichier, étapes à jouer, gravure et repères dessinés par-dessus.
import { $, creer } from './util.js';
import { etat, reglages } from './etat.js';

const NOIRES = { whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25 },
  TEMPO_DEFAUT = 100,
  // OSMD coupe la ligne à 32 767 px par défaut : un long morceau passerait sur deux lignes
  LARGEUR_MAX = 1e6,
  ETAPES_MAX = 60000; // garde-fou contre une reprise sans fin

let osmd;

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
function nettoieVoltas(doc) {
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
    const etape = { sec, mi, m: mesure.MeasureNumber, x: 0, notes: [], clics: [] };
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
      if (!n || n.isRest() || n.IsGraceNote || n.IsCueNote) continue;
      const liaison = n.NoteTie;
      if (liaison && liaison.StartNote !== n) continue;
      etape.notes.push({
        k: n.halfTone + 12,
        d: ((liaison ? liaison.Duration : n.Length).RealValue * 4 * 60) / bpm,
        h: main(n.ParentStaff),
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

/** Point vert ou rouge sous l'étape `i`, si elle a été jouée. */
export function dessinePoint(i) {
  const s = etat.etapes[i],
    r = etat.resultats[i],
    q = s && etat.cadres[s.mi];
  if (!q || !r) return;
  const e = creer('i', { className: 'pt' });
  e.style.cssText = `left:${s.x}px;top:${q.y + q.h - 10}px;background:var(--${r.ok ? 'ok' : 'ko'})`;
  $('pts').append(e);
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
    defilement = x;
    return;
  }
  if (etat.enPage) {
    if (saut || q.y < vue.scrollTop || q.y + q.h > vue.scrollTop + vue.clientHeight)
      vue.scrollTo({ top: Math.max(0, q.y - 20), behavior: saut || calme.matches ? 'auto' : 'smooth' });
  } else {
    defilement = saut ? x : defilement + (x - defilement) * 0.25;
    vue.scrollLeft = defilement;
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
