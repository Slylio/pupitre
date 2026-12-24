// La boucle, à la main : deux poignées que l'on tire aux bords de la zone, comme une sélection de texte.
import { $, creer, presse } from './util.js';
import { etat } from './etat.js';
import { dessineFonds, mesureSous } from './partition.js';

const APPUI_LONG = 450, // ms
  BOUGE = 10, // px : au-delà, c'est un défilement et non un appui
  BORD = 70, // px : zone où la partition défile pendant qu'on tire
  LONGUEURS = [1, 2, 4, 8];

let choisir = () => {}, // (mesures ou null) : fixe la boucle
  tire = null, // {cote, autre, x, y, mesures} pendant un glissement
  appui = null,
  ignoreClic = false;

const derniere = () => etat.cadres.length - 1,
  numero = mi => etat.etapes.find(s => s.mi == mi)?.m ?? mi + 1;

const nomBoucle = ([a, b]) => (a == b ? `Mesure ${numero(a)}` : `Mesures ${numero(a)} à ${numero(b)}`);

// ---------- Poignées ----------
const poignees = ['debut', 'fin'].map(cote => {
  const e = creer('button', { className: 'poignee ' + cote, hidden: true, role: 'slider' }, creer('span'));
  e.setAttribute('aria-label', cote == 'debut' ? 'Début de la boucle' : 'Fin de la boucle');
  e.addEventListener('pointerdown', ev => {
    ev.preventDefault();
    ev.stopPropagation();
    const [a, b] = etat.boucle;
    e.setPointerCapture(ev.pointerId);
    etat.tenue = true;
    tire = { fixe: cote == 'debut' ? b : a, x: ev.clientX, y: ev.clientY, mesures: etat.boucle };
    requestAnimationFrame(suitDoigt);
  });
  // sinon tirer une poignée passerait aussi pour pousser la partition
  e.addEventListener('touchstart', ev => ev.stopPropagation(), { passive: true });
  e.addEventListener('pointermove', ev => {
    if (tire) Object.assign(tire, { x: ev.clientX, y: ev.clientY });
  });
  const lache = () => {
    if (!tire) return;
    const { mesures } = tire;
    tire = null;
    etat.tenue = false;
    ignoreClic = true;
    setTimeout(() => (ignoreClic = false), 50);
    choisir(mesures);
  };
  e.addEventListener('pointerup', lache);
  e.addEventListener('pointercancel', lache);
  // au clavier et avec VoiceOver : une mesure à la fois
  e.addEventListener('keydown', ev => {
    const pas = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
    if (!pas) return;
    ev.preventDefault();
    ev.stopPropagation();
    let [a, b] = etat.boucle;
    if (cote == 'debut') a = Math.max(0, Math.min(b, a + pas));
    else b = Math.min(derniere(), Math.max(a, b + pas));
    choisir([a, b]);
  });
  return e;
});

function suitDoigt() {
  if (!tire) return;
  const vue = $('view'),
    r = vue.getBoundingClientRect(),
    pousse = (v, min, max) => (v < min + BORD ? v - min - BORD : v > max - BORD ? v - max + BORD : 0) / 6;
  if (etat.enPage) vue.scrollTop += pousse(tire.y, r.top, r.bottom);
  else vue.scrollLeft += pousse(tire.x, r.left, r.right);
  const mi = mesureSous(
    Math.max(r.left + 2, Math.min(r.right - 2, tire.x)),
    Math.max(r.top + 2, Math.min(r.bottom - 2, tire.y)),
  );
  if (mi >= 0) {
    tire.mesures = [Math.min(tire.fixe, mi), Math.max(tire.fixe, mi)];
    dessineFonds(tire.mesures);
    placePoignees(tire.mesures);
    $('bouclenom').textContent = nomBoucle(tire.mesures);
  }
  requestAnimationFrame(suitDoigt);
}

function placePoignees(boucle) {
  poignees.forEach((e, i) => {
    const q = boucle && etat.cadres[boucle[i]];
    e.hidden = !q;
    if (!q) return;
    e.style.cssText = `left:${i ? q.x + q.w : q.x}px;top:${q.y}px;height:${q.h}px`;
    e.setAttribute('aria-valuetext', 'mesure ' + numero(boucle[i]));
    e.setAttribute('aria-valuenow', numero(boucle[i]));
  });
}

// ---------- Panneau ----------
const longueurs = LONGUEURS.map(n =>
  creer('button', {
    textContent: String(n),
    'aria-label': n > 1 ? `${n} mesures` : 'Une mesure',
    onclick() {
      const a = etat.boucle[0];
      choisir([a, Math.min(derniere(), a + n - 1)]);
    },
  }),
);

/** Met l'écran d'accord avec `etat.boucle`. */
export function montreBoucle() {
  const { boucle } = etat;
  placePoignees(boucle);
  presse($('loop'), boucle);
  $('panneau').hidden = !boucle;
  if (!boucle) return;
  $('bouclenom').textContent = nomBoucle(boucle);
  longueurs.forEach((b, i) => presse(b, boucle[1] - boucle[0] + 1 == LONGUEURS[i]));
}

/** `f(mesures)` fixe la boucle ; `f(null)` la retire. */
export function prepareBoucle(f) {
  choisir = f;
  $('over').append(...poignees);
  $('longueurs').append(...longueurs);
  $('sansboucle').onclick = () => choisir(null);
  $('loop').onclick = () => {
    if (etat.pret)
      choisir(etat.boucle ? null : [etat.etapes[etat.position].mi, etat.etapes[etat.position].mi]);
  };

  // appui long sur une mesure : la boucle commence là
  const zone = $('wrap');
  zone.addEventListener('pointerdown', e => {
    if (!etat.pret || tire) return;
    const { clientX, clientY } = e;
    appui = {
      x: clientX,
      y: clientY,
      minuterie: setTimeout(() => {
        appui = null;
        const mi = mesureSous(clientX, clientY);
        if (mi < 0) return;
        ignoreClic = true;
        choisir([mi, mi]);
      }, APPUI_LONG),
    };
  });
  const oublie = () => {
    clearTimeout(appui?.minuterie);
    appui = null;
  };
  zone.addEventListener('pointermove', e => {
    if (appui && Math.hypot(e.clientX - appui.x, e.clientY - appui.y) > BOUGE) oublie();
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) zone.addEventListener(type, oublie);
  zone.addEventListener('contextmenu', e => e.preventDefault());
  zone.addEventListener(
    'click',
    e => {
      if (!ignoreClic) return;
      ignoreClic = false;
      e.stopImmediatePropagation();
    },
    true,
  );
}
