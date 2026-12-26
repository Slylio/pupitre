// Plein écran : la barre d'adresse mange la moitié d'un téléphone couché.
import { $, creer, memoire } from './util.js';
import { boite } from './dialogue.js';

const racine = document.documentElement,
  entre = racine.requestFullscreen || racine.webkitRequestFullscreen,
  sort = document.exitFullscreen || document.webkitExitFullscreen,
  // lu au départ : en plein écran, le mode d'affichage change aussi dans un simple onglet
  installee =
    navigator.standalone || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches,
  telephone = () => matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;

const estPlein = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
/** Le bouton ne sert qu'à la souris : au doigt, le plein écran est permanent. */
const possible = () => !!entre && !installee && !tactile.matches;

async function pleinEcran(oui = !estPlein()) {
  try {
    if (oui && !estPlein()) await entre?.call(racine, { navigationUI: 'hide' });
    else if (!oui && estPlein()) await sort?.call(document);
  } catch {} // refusé sans geste de l'utilisateur : on reste comme on est
}

const tactile = matchMedia('(pointer: coarse)');
// Ces gestes ont besoin d'être seuls : choisir un fichier, écrire, suivre un lien, partager une sauvegarde.
const RESERVES = 'input, select, textarea, label, a, #sauve, .partage';

/**
 * Au doigt, toute l'appli est en plein écran, même installée. Le navigateur ne l'accorde que dans un geste :
 * le premier toucher l'ouvre, et le suivant le remet si un balayage l'a fermé.
 */
document.addEventListener(
  'click',
  e => {
    if (tactile.matches && entre && !estPlein() && !e.target.closest?.(RESERVES)) pleinEcran(true);
  },
  true, // avant que l'appli ne réponde au geste
);

/** iPhone sans plein écran : seule l'appli installée retire la barre de Safari. Dit une fois. */
export function conseilleInstallation() {
  if (installee || entre || !telephone() || memoire.lire('conseil-ecran', false)) return;
  memoire.ecrire('conseil-ecran', true);
  boite(
    'Plus de place pour jouer',
    'Compris',
    creer('p', {
      textContent:
        "Pour retirer la barre d'adresse, installe Pupitre : touche Partager, puis « Sur l'écran d'accueil », et ouvre-le depuis son icône. Pour retrouver tes morceaux, fais d'abord « Sauvegarder ma bibliothèque ».",
    }),
  );
}

/** Garde l'écran allumé, même après un passage en arrière-plan. Rend de quoi le laisser s'éteindre. */
export function gardeAllume() {
  let veille = null,
    fini = false;
  async function demande() {
    if (fini || document.hidden) return;
    try {
      const v = await navigator.wakeLock?.request('screen');
      if (fini) v?.release();
      else veille = v;
    } catch {}
  }
  document.addEventListener('visibilitychange', demande);
  demande();
  return () => {
    fini = true;
    document.removeEventListener('visibilitychange', demande);
    veille?.release();
  };
}

const bouton = $('plein');
function montreBouton() {
  bouton.hidden = !possible();
  bouton.setAttribute('aria-pressed', String(estPlein()));
}
bouton.onclick = () => pleinEcran();
for (const t of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(t, montreBouton);
montreBouton();
