// Point d'entrée : relie les boutons, le clavier de l'ordinateur et la taille de l'écran aux modules.
import { $, creer, toast } from './util.js';
import { etat } from './etat.js';
import * as bibliotheque from './bibliotheque.js';
import * as lecteur from './lecteur.js';
import { boite, ouverte } from './dialogue.js';
import { montreReglages } from './reglages.js';
import { prepareBoucle } from './boucle.js';

const basculeJeu = () => (etat.marche ? lecteur.arreter() : lecteur.demarrer());

// ---------- Commandes du lecteur ----------
$('go').onclick = basculeJeu;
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
$('ret').onclick = () => {
  lecteur.fermer();
  bibliotheque.maj();
};

addEventListener('keydown', e => {
  if ($('jeu').hidden || !etat.pret || ouverte() || e.ctrlKey || e.metaKey) return;
  const actions = {
    Space() {
      document.activeElement?.blur?.(); // sinon le bouton qui a le focus réagit aussi
      basculeJeu();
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
  finPousse;
const vue = $('view');
function oubliePousse() {
  clearTimeout(finPousse);
  pousse = false;
}
for (const type of ['pointerdown', 'wheel', 'touchstart'])
  vue.addEventListener(type, () => (pousse = true), { passive: true });
vue.addEventListener(
  'scroll',
  () => {
    if (!pousse || etat.marche) return;
    lecteur.suitDefilement();
    clearTimeout(finPousse);
    finPousse = setTimeout(() => (pousse = false), 600); // l'élan continue après le doigt
  },
  { passive: true },
);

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
