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

export const estPlein = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
/** Sans barre d'adresse à retirer (appli installée) ou sans moyen de le faire, le bouton ne sert à rien. */
export const possible = () => !!entre && !installee;

export async function pleinEcran(oui = !estPlein()) {
  try {
    if (oui && !estPlein()) await entre?.call(racine, { navigationUI: 'hide' });
    else if (!oui && estPlein()) await sort?.call(document);
  } catch {} // refusé sans geste de l'utilisateur : on reste comme on est
}

/** À l'ouverture d'un morceau, dans le geste même qui l'ouvre. */
export function ouvreEcran() {
  if (installee || !telephone()) return;
  if (entre) {
    pleinEcran(true);
    return;
  }
  // iPhone sans plein écran : seule l'appli installée retire la barre de Safari
  if (memoire.lire('conseil-ecran', false)) return;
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

const bouton = $('plein');
export function montreBouton() {
  bouton.hidden = !possible();
  bouton.setAttribute('aria-pressed', String(estPlein()));
}
bouton.onclick = () => pleinEcran();
for (const t of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(t, montreBouton);
montreBouton();
