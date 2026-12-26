// La boîte de dialogue unique de l'appli.
import { $, creer } from './util.js';

const dlg = $('dlg');
dlg.addEventListener('click', e => {
  if (e.target == dlg) dlg.close(); // toucher à côté ferme
});

export const ferme = () => dlg.close();
/** Une boîte, ou la lecture en pleine page, couvre-t-elle l'écran ? */
export const ouverte = () => !!document.querySelector('dialog[open]');

export function boite(titre, fermer, ...contenu) {
  dlg.replaceChildren(
    creer('h2', { id: 'dlgt', textContent: titre }),
    ...contenu,
    creer('button', { className: 'b', textContent: fermer, onclick: ferme }),
  );
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
}

/** Demande un texte, puis appelle `valide(texte)`. */
export function saisie(titre, valeur, bouton, valide) {
  const champ = creer('input', { value: valeur, 'aria-label': titre, maxLength: 100 }),
    ok = () => {
      const texte = champ.value.trim();
      if (!texte) return;
      ferme();
      valide(texte);
    };
  champ.onkeydown = e => {
    if (e.key != 'Enter') return;
    e.preventDefault();
    ok();
  };
  boite(titre, 'Annuler', champ, creer('button', { className: 'b p', textContent: bouton, onclick: ok }));
  champ.focus();
  champ.select();
}
