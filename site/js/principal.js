// Point d'entrée : relie les boutons, le clavier de l'ordinateur et la taille de l'écran aux modules.
import { $, creer, toast } from './util.js';
import { etat } from './etat.js';
import * as bibliotheque from './bibliotheque.js';
import * as lecteur from './lecteur.js';
import { boite, ouverte } from './dialogue.js';
import { montreReglages } from './reglages.js';
import { prepareBoucle } from './boucle.js';
import { lire } from './lire.js';
import { montreLearn } from './learn/ecran.js';

// ---------- Commandes du lecteur ----------
$('go').onclick = lecteur.basculeJeu;
$('deb').onclick = lecteur.auDebut;
$('saut').onclick = lecteur.passeEtape;
$('hr').onclick = () => lecteur.basculeMain('r');
$('hl').onclick = () => lecteur.basculeMain('l');
$('attend').onclick = lecteur.basculeAttente;
$('vit').onclick = () => {
  const v = Math.round(etat.vitesse * 100);
  lecteur.choisitVitesse(v >= 100 ? 75 : v >= 75 ? 50 : 100);
};
prepareBoucle(lecteur.changeBoucle);
$('wrap').addEventListener('click', e => {
  oubliePousse(); // c'était un toucher, pas un glissement
  lecteur.touchePartition(e);
});
$('pg').onclick = () => {
  oubliePousse();
  lecteur.changeAffichage();
};
$('ecouter').onclick = lecteur.basculeEcoute;
$('set').onclick = montreReglages;
$('versLire').onclick = () => {
  if (!etat.morceau) return;
  lecteur.interrompt();
  lire(etat.morceau, lecteur.relance);
};
$('versLearn').onclick = montreLearn;
$('ret').onclick = () => {
  lecteur.fermer();
  bibliotheque.maj();
};

addEventListener('keydown', e => {
  if ($('jeu').hidden || !etat.pret || ouverte() || e.ctrlKey || e.metaKey) return;
  const actions = {
    Space() {
      document.activeElement?.blur?.(); // sinon le bouton qui a le focus réagit aussi
      lecteur.basculeJeu();
    },
    ArrowRight: () => lecteur.changeMesure(1),
    ArrowLeft: () => lecteur.changeMesure(-1),
  };
  if (!actions[e.code]) return;
  e.preventDefault();
  actions[e.code]();
});

// pousser la partition au doigt déplace la lecture ; le défilement que fait Pupitre lui-même est ignoré
let pousse = false,
  doigt = false, // encore posé
  depart = 0,
  connu = 0, // endroit au dernier défilement vu : le navigateur défile parfois avant d'annoncer le geste
  finPousse;
const vue = $('view'),
  endroit = () => vue.scrollLeft + vue.scrollTop;
function oubliePousse() {
  clearTimeout(finPousse);
  pousse = doigt = etat.tenue = false;
}
/** L'élan continue après le doigt : la partition n'est posée qu'un moment après le dernier mouvement. */
function attendFinPousse() {
  clearTimeout(finPousse);
  finPousse = setTimeout(() => {
    if (doigt) return;
    oubliePousse();
    if (!etat.marche && etat.pret) lecteur.relance();
  }, 600);
}
function commencePousse({ type }) {
  if (!pousse) depart = connu;
  pousse = etat.tenue = true;
  doigt = type != 'wheel';
  if (!doigt) attendFinPousse();
}
for (const type of ['pointerdown', 'wheel', 'touchstart'])
  vue.addEventListener(type, commencePousse, { passive: true });
// au doigt, « pointercancel » dit seulement que le défilement commence : c'est « touchend » qui compte
for (const type of ['pointerup', 'touchend', 'touchcancel'])
  addEventListener(
    type,
    () => {
      if (!doigt) return;
      doigt = false;
      attendFinPousse();
    },
    { passive: true },
  );
vue.addEventListener(
  'scroll',
  () => {
    connu = endroit();
    // le reste d'un mouvement du jeu lui-même n'est pas un geste
    if (!pousse || (etat.marche && Math.abs(connu - depart) < 10)) return;
    lecteur.suitDefilement();
    attendFinPousse();
  },
  { passive: true },
);
// après un long silence ou un refus du navigateur, un toucher n'importe où relance l'écoute
document.addEventListener('click', () => lecteur.eveille());

// Safari zoome parfois au double toucher malgré la feuille de style. Le second toucher rapproché est
// annulé, et son clic refait à la main pour que rien ne se perde.
let dernierToucher = 0;
document.addEventListener(
  'touchend',
  e => {
    const t = e.timeStamp,
      proche = t - dernierToucher < 350;
    dernierToucher = t;
    if (!proche || !e.cancelable || e.touches.length || e.target.closest('input, label, a')) return;
    e.preventDefault();
    const { clientX, clientY } = e.changedTouches[0];
    e.target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX, clientY }));
  },
  { passive: false },
);
for (const type of ['dblclick', 'gesturestart'])
  document.addEventListener(type, e => e.preventDefault(), { passive: false });

// barre de progression : on touche ou on glisse
const barre = $('prog'),
  viseBarre = e => {
    const r = barre.getBoundingClientRect();
    lecteur.allerAPart(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)));
  };
barre.addEventListener('pointerdown', e => {
  barre.setPointerCapture(e.pointerId);
  viseBarre(e);
});
barre.addEventListener('pointermove', e => barre.hasPointerCapture(e.pointerId) && viseBarre(e));

let taille = '',
  attente;
new ResizeObserver(() => {
  const { clientWidth: w, clientHeight: h } = $('view'),
    premiere = !taille;
  if (!w || taille == `${w}x${h}`) return;
  taille = `${w}x${h}`;
  if (premiere) return;
  clearTimeout(attente);
  attente = setTimeout(lecteur.regrave, 200);
}).observe($('view'));

// ---------- Démarrage ----------
bibliotheque.quandOuvre(lecteur.ouvrir);
bibliotheque.prepare();
lecteur.choisitMode();
lecteur.montreAffichage();
lecteur.choisitVitesse(Math.round(etat.vitesse * 100));
lecteur.dessineBouton();

// ce dont installe.js et stock.js, scripts classiques, ont besoin
window.PUPITRE = { maj: bibliotheque.maj, toast, boite, el: creer };
bibliotheque.premiersExemples().then(bibliotheque.maj);
