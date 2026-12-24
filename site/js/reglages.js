// L'écran de réglages.
import { creer, presse } from './util.js';
import { etat, gardeReglages, reglages } from './etat.js';
import { boite } from './dialogue.js';
import { montreEssai } from './essai.js';
import { auRepos, choisitVitesse, interrompt, montreLecture, montreTouches, regrave } from './lecteur.js';

const ligne = (titre, detail, commande) =>
  creer(
    'div',
    { className: 'rg' },
    creer('span', {}, titre, ...(detail == null ? [] : [creer('small', { textContent: detail })])),
    commande,
  );

function interrupteur(titre, detail, cle, change = () => {}) {
  const b = creer('button', {
    className: 'sw',
    role: 'switch',
    'aria-label': titre,
    'aria-checked': String(reglages[cle]),
    onclick() {
      reglages[cle] = !reglages[cle];
      b.setAttribute('aria-checked', String(reglages[cle]));
      gardeReglages();
      change();
    },
  });
  return ligne(titre, detail, b);
}

function curseur(titre, detail, { valeur, min, max, step, unite }, change) {
  const i = creer('input', {
    type: 'range',
    min,
    max,
    step,
    'aria-label': titre,
    oninput() {
      change(+i.value);
      gardeReglages();
    },
  });
  i.value = valeur; // après min et max, sinon le navigateur la borne à 0–100
  if (!unite) return ligne(titre, detail, i);
  const lue = creer('output', { textContent: valeur + unite });
  i.addEventListener('input', () => (lue.textContent = i.value + unite));
  return ligne(titre, detail, creer('span', { className: 'val' }, lue, i));
}

function choixDesNoms() {
  const groupe = creer('div', { className: 'seg' });
  for (const [valeur, texte] of [
    ['fr', 'do ré mi'],
    ['en', 'C D E'],
    ['', 'Aucun'],
  ]) {
    const b = creer('button', {
      textContent: texte,
      'aria-pressed': String(reglages.noms == valeur),
      onclick() {
        reglages.noms = valeur;
        for (const x of groupe.children) presse(x, x == b);
        gardeReglages();
        if (!etat.pret) return;
        montreTouches();
        auRepos();
      },
    });
    groupe.append(b);
  }
  return ligne('Nom des notes', null, groupe);
}

// À l'essai : « Convertie en … » dans le menu du morceau dit si le temps y gagne.
function reglagePuce() {
  const { possible, voulue, regle } = window.API.puce;
  if (!possible) return [];
  const b = creer('button', {
    className: 'sw',
    role: 'switch',
    'aria-label': 'Puce graphique',
    'aria-checked': String(voulue()),
    onclick() {
      regle(!voulue());
      b.setAttribute('aria-checked', String(voulue()));
    },
  });
  return [ligne('Puce graphique (à l’essai)', 'Pour convertir plus vite. Télécharge 18 Mo', b)];
}

const sensibilite = (change = () => {}) =>
  curseur(
    'Sensibilité du micro',
    'À droite, il réagit à un jeu plus doux',
    { valeur: reglages.sensibilite, min: 0, max: 1, step: 0.05 },
    v => {
      reglages.sensibilite = v;
      change();
    },
  );

export function montreReglages() {
  interrompt();
  let attente;
  boite(
    'Réglages',
    'Fermer',
    choixDesNoms(),
    interrupteur(
      'Mode lecture',
      'Lis la partition. Les touches s’allument si tu bloques',
      'lecture',
      montreLecture,
    ),
    interrupteur('Décompte', 'Une mesure avant de partir', 'decompte'),
    interrupteur('Métronome', 'Sauf quand Pupitre t’attend', 'metro'),
    interrupteur('Accords souples', 'Tolère une note mal entendue dans un accord', 'souple'),
    ...reglagePuce(),
    ligne(
      'Micro',
      'Vérifie qu’il entend ton piano',
      creer('button', { className: 'b', textContent: 'Tester', onclick: () => montreEssai(sensibilite) }),
    ),
    sensibilite(),
    curseur(
      'Vitesse précise',
      'De 30 à 120 %',
      { valeur: Math.round(etat.vitesse * 100), min: 30, max: 120, step: 5, unite: ' %' },
      v => {
        choisitVitesse(v);
      },
    ),
    curseur('Taille de la partition', '', { valeur: reglages.zoom, min: 0.7, max: 1.5, step: 0.1 }, v => {
      reglages.zoom = v;
      clearTimeout(attente);
      attente = setTimeout(regrave, 250);
    }),
  );
}
