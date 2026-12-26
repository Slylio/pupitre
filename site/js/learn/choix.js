// Les réglages montrés en haut des exercices.
import { creer } from '../util.js';
import { facon } from './reponse.js';

/** Choix parmi quelques valeurs : `[[valeur, texte], …]`. `change(valeur)` au toucher. */
export function choix(nom, options, actuelle, change) {
  const boutons = options.map(([valeur, textContent]) =>
    creer('button', {
      textContent,
      'aria-pressed': String(valeur === actuelle),
      onclick() {
        for (const b of boutons) b.setAttribute('aria-pressed', String(b === this));
        change(valeur);
      },
    }),
  );
  return creer('div', { className: 'seg', role: 'group', 'aria-label': nom }, ...boutons);
}

/** « Je réponds à l'écran / sur mon piano », commun à tous les exercices. */
export const choixFacon = change =>
  choix(
    'Je réponds',
    [
      ['ecran', 'À l’écran'],
      ['piano', 'Sur mon piano'],
    ],
    facon.actuelle,
    v => {
      facon.actuelle = v;
      change(v);
    },
  );
