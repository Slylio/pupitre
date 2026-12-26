// La partie Learn : la liste des exercices, et l'écran où l'un d'eux se joue.
//
// Ajouter un exercice : écrire un module qui exporte
//   { id, titre, resume, trace, bilan(), ouvre(zone, outils) }
// et l'inscrire dans EXERCICES. `trace` : dessin SVG de l'icône. `bilan()` : une ligne sur où en est l'élève,
// ou ''. `ouvre` remplit `zone` et rend une fonction qui arrête tout (sons, minuteries, écoute).
import { $, creer, icone } from '../util.js';
import { gardeAllume } from '../ecran.js';
import { reveille } from '../son.js';
import { lectureDeNotes } from './notes.js';
import { oreille } from './oreille.js';

const EXERCICES = [lectureDeNotes, oreille];
const RETOUR = '<path d="M15 5l-7 7 7 7" />';

let arrete = null; // ferme l'exercice en cours

function quitte() {
  arrete?.();
  arrete = null;
}

export function montreLearn() {
  quitte();
  $('bib').hidden = true;
  $('learn').hidden = false;
  $('learn').className = '';
  $('learn').replaceChildren(
    creer(
      'header',
      {},
      creer('h1', { textContent: 'Pupitre' }),
      creer(
        'nav',
        { className: 'rubriques', 'aria-label': 'Rubriques' },
        creer('button', { textContent: 'Partitions', onclick: versPartitions }),
        creer('button', { textContent: 'Learn', 'aria-current': 'page' }),
      ),
    ),
    creer('div', { id: 'exercices' }, ...EXERCICES.map(carte)),
  );
  $('learn').scrollTop = 0;
}

function versPartitions() {
  quitte();
  $('learn').hidden = true;
  $('bib').hidden = false;
}

function carte(x) {
  const bilan = x.bilan();
  return creer(
    'button',
    { className: 'exercice', onclick: () => ouvre(x) },
    icone(x.trace),
    creer('b', { textContent: x.titre }),
    creer('span', { textContent: x.resume }),
    ...(bilan ? [creer('small', { textContent: bilan })] : []),
  );
}

function ouvre(x) {
  reveille().catch(() => {}); // le geste qui ouvre l'exercice autorise aussi le son
  const zone = creer('div', { id: 'exo', className: 'exo-' + x.id }),
    outils = creer('div', { className: 'outils' }),
    retour = creer('button', { className: 'i', 'aria-label': 'Retour aux exercices', onclick: montreLearn });
  retour.append(icone(RETOUR));
  $('learn').className = 'joue';
  $('learn').replaceChildren(
    creer('header', {}, retour, creer('h1', { textContent: x.titre }), outils),
    zone,
  );
  const laisse = gardeAllume(),
    ferme = x.ouvre(zone, outils);
  arrete = () => {
    laisse();
    ferme();
  };
}
