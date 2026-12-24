// Notes justes ou manquées, mesures acquises, bilan de fin.
import { creer } from './util.js';
import { active, etat } from './etat.js';
import { dessinePoint } from './partition.js';
import { boite, ferme } from './dialogue.js';
import { nomPrecis } from './clavier.js';

const MAINS = ['r', 'l'],
  NOTES_A_REVOIR = 5;

/**
 * Note le résultat de l'étape `i`, avec les mains jouées à ce moment-là. `erreurs` : note attendue ->
 * nombre d'erreurs. `fausses` : fausses notes à laisser sur la partition, {k, pour}.
 */
export function note(i, ok, resultats = etat.resultats, { erreurs = {}, fausses = [] } = {}) {
  resultats[i] = { ok, mains: MAINS.filter(active), erreurs, fausses };
  if (resultats === etat.resultats) dessinePoint(i);
}

/**
 * Pour chaque mesure, chaque main : true si toutes ses notes ont été réussies dans un même passage,
 * false si l'une a été manquée, absente si la mesure n'a pas été jouée en entier par cette main.
 */
function mesuresJouees(resultats = etat.resultats) {
  const { etapes } = etat,
    bilan = {};
  for (let i = 0; i < etapes.length;) {
    const debut = i,
      { mi } = etapes[i];
    do i++;
    while (
      i < etapes.length &&
      etapes[i].mi == mi &&
      !(etapes[i].debutMesure && etapes[i].sec > etapes[i - 1].sec)
    );
    // un passage interrompu n'est acquis pour aucune des mains qui jouaient
    const passage = etapes.slice(debut, i).map((x, j) => ({ notes: x.notes, r: resultats[debut + j] })),
      enJeu = new Set(passage.flatMap(x => x.r?.mains ?? [])),
      entier = passage.every(x => x.r || !x.notes.some(n => enJeu.has(n.h)));
    for (const h of MAINS) {
      let jouees = 0,
        manquees = 0,
        absentes = 0;
      for (const { notes, r } of passage) {
        if (!notes.some(n => n.h == h)) continue;
        if (!r?.mains.includes(h)) absentes++;
        else if (r.ok) jouees++;
        else manquees++;
      }
      const m = (bilan[mi] ??= {});
      if (manquees) m[h] = false;
      else if (entier && jouees && !absentes && m[h] !== false) m[h] = true;
    }
    if (!Object.keys(bilan[mi]).length) delete bilan[mi];
  }
  return bilan;
}

// anciennes sauvegardes : un seul oui ou non par mesure
const parMain = v => (typeof v == 'object' && v ? v : v == null ? {} : { r: v, l: v });

/** Reporte ces résultats dans les mesures acquises du morceau. */
export function acquiert(resultats = etat.resultats) {
  const m = etat.morceau;
  if (!m) return;
  const bilan = mesuresJouees(resultats);
  m.maitrise = { ...m.maitrise };
  for (const mi in bilan) m.maitrise[mi] = { ...parMain(m.maitrise[mi]), ...bilan[mi] };
}

/** Part du morceau acquise, en %. Une mesure à deux mains compte pour chacune. */
export function progres() {
  const parties = new Set();
  for (const s of etat.etapes) for (const n of s.notes) if (n.h != 'o') parties.add(s.mi + n.h);
  const acquises = [...parties].filter(p => parMain(etat.morceau.maitrise?.[p.slice(0, -1)])[p.slice(-1)]);
  return parties.size ? Math.round((100 * acquises.length) / parties.size) : 0;
}

/** Plus longue suite de mesures voisines : [première, dernière]. */
function plusLongueSuite(mesures) {
  let mieux = null;
  for (let i = 0, j; i < mesures.length; i = j + 1) {
    j = i;
    while (j + 1 < mesures.length && mesures[j + 1] - mesures[j] <= 1) j++;
    if (!mieux || j - i > mieux[1] - mieux[0]) mieux = [i, j];
  }
  // au-delà de quatre mesures, ce n'est plus un passage à travailler mais le morceau
  return mieux && [mesures[mieux[0]], Math.min(mesures[mieux[1]], mesures[mieux[0]] + 3)];
}

/** Additionne les erreurs par `cle(étape, note)`, et trie de la plus à la moins ratée : [[clé, nombre]]. */
function compteErreurs(cle) {
  const total = new Map();
  for (const i in etat.resultats)
    for (const [k, n] of Object.entries(etat.resultats[i].erreurs ?? {})) {
      const c = cle(+i, +k);
      total.set(c, (total.get(c) ?? 0) + n);
    }
  return [...total].sort((a, b) => b[1] - a[1]);
}

/** Bilan de fin de morceau. Rend false s'il n'y a rien à en dire. */
export function montreBilan(mode, { travailler, rejouer }) {
  const v = Object.values(etat.resultats);
  if (!v.length) return false;
  const pourcent = Math.round((100 * v.filter(r => r.ok).length) / v.length),
    numero = mi => etat.etapes.find(s => s.mi == mi).m,
    grille = creer('div', { id: 'mes' }),
    manquees = [];
  for (const [mi, m] of Object.entries(mesuresJouees())) {
    const ok = !Object.values(m).includes(false),
      e = creer('i', { textContent: (ok ? '✓' : '✕') + '\u2009' + numero(mi) });
    e.setAttribute('aria-label', `mesure ${numero(mi)} ${ok ? 'réussie' : 'à revoir'}`);
    e.setAttribute('role', 'img');
    e.style.background = ok ? 'var(--ok)' : 'var(--ko)';
    grille.append(e);
    if (!ok) manquees.push(+mi);
  }
  const contenu = [
    creer('p', { id: 'pct', textContent: pourcent + ' %' }),
    creer('p', {
      textContent:
        mode == 'attente'
          ? 'des notes trouvées du premier coup. Mesure par mesure :'
          : 'des notes jouées à temps. Mesure par mesure :',
    }),
    grille,
  ];
  const puis = f => () => {
    ferme();
    f();
  };
  const notes = compteErreurs((_, k) => k).slice(0, NOTES_A_REVOIR);
  if (notes.length)
    contenu.push(
      creer('p', { textContent: 'Notes à revoir :' }),
      creer(
        'ul',
        { id: 'revoir' },
        ...notes.map(([k, n]) =>
          creer('li', { textContent: `${nomPrecis(k)} : ${n} erreur${n > 1 ? 's' : ''}` }),
        ),
      ),
    );
  const travail = (className, textContent, mesures) =>
    contenu.push(creer('button', { className, textContent, onclick: puis(() => travailler(mesures)) }));
  const [a, b] = plusLongueSuite(manquees) ?? [];
  if (a != null) {
    const pire = compteErreurs(i => etat.etapes[i].mi).find(([mi]) => manquees.includes(mi))?.[0] ?? a;
    travail('b p', `Répéter la mesure ${numero(pire)}${manquees.length > 1 ? ', la plus ratée' : ''}`, [
      pire,
      pire,
    ]);
    if (b > a) travail('b', `Répéter les mesures ${numero(a)} à ${numero(b)}`, [a, b]);
  }
  contenu.push(creer('button', { className: 'b', textContent: 'Rejouer', onclick: puis(rejouer) }));
  boite(pourcent >= 95 ? 'Très bien joué' : 'Morceau terminé', 'Fermer', ...contenu);
  return true;
}
