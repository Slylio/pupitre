// La bibliothèque : dossiers, morceaux, ajout, déplacement, recherche.
import { $, creer, icone, memoire, presse, toast } from './util.js';
import { api, montreOriginal } from './api.js';
import { boite, ferme, saisie } from './dialogue.js';

const NIVEAUX = ['', 'Débutant', 'Intermédiaire', 'Avancé', 'Expert'],
  GLISSE = 'text/pupitre', // type des éléments glissés d'un dossier à l'autre
  POINTS = '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.5"/>',
  COEUR =
    '<path d="M12 20s-7.5-4.6-7.5-10A4.2 4.2 0 0 1 12 7.5 4.2 4.2 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
  DOSSIER =
    '<path d="M3 7a2 2 0 0 1 2-2h4l2.5 2.500H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="#a3163b" stroke="none"/>';

let contenu = { dossiers: [], morceaux: [] },
  ici = memoire.lire('dossier', ''), // dossier affiché
  onglet = 'tous',
  suivi, // minuterie pendant les conversions
  ouvrir = () => {};

export const quandOuvre = f => (ouvrir = f);

const parent = d => d.split('/').slice(0, -1).join('/'),
  morceau = chemin => contenu.morceaux.find(m => m.chemin == chemin);

/** Relit la bibliothèque et met l'écran à jour, puis recommence tant qu'une conversion est en cours. */
export async function maj() {
  clearTimeout(suivi);
  try {
    contenu = await (await api('liste')).json();
    if (ici && !contenu.dossiers.includes(ici)) ici = '';
    dessine();
  } catch (e) {
    toast(e.message);
  }
  clearTimeout(suivi);
  if (contenu.morceaux.some(m => /attente|conversion/.test(m.etat))) suivi = setTimeout(maj, 2000);
}
async function faire(action) {
  try {
    await action();
  } catch (e) {
    toast(e.message);
  }
  await maj();
}

// ---------- Affichage ----------
// Chaque fiche est créée une fois puis modifiée sur place : le focus, un appui en cours ou un
// glisser-déposer survivent à la mise à jour qui revient toutes les 2 s pendant une conversion.
const fiches = { dossiers: new Map(), morceaux: new Map() };

const ecrit = (e, champ, valeur) => {
  if (e[champ] !== valeur) e[champ] = valeur;
};

/** Affiche dans `zone` une fiche par clé, dans l'ordre, sans déplacer celles déjà en place. */
function aligne(zone, connues, elements, cle, cree) {
  const cles = new Set(elements.map(cle));
  for (const [k, f] of connues)
    if (!cles.has(k)) {
      f.element.remove();
      connues.delete(k);
    }
  elements.forEach((x, i) => {
    const k = cle(x);
    if (!connues.has(k)) connues.set(k, cree(k));
    const f = connues.get(k);
    f.maj(x);
    if (zone.children[i] !== f.element) zone.insertBefore(f.element, zone.children[i] ?? null);
  });
}

function vignette() {
  const element = creer('span', { className: 'v n' });
  return {
    element,
    maj(m) {
      const image = m.vignette ? `url("${m.vignette}")` : '';
      if (element.image === image) return;
      element.image = image;
      element.style.backgroundImage = image;
      element.classList.toggle('n', !image);
    },
  };
}
function jauge() {
  const element = creer('span', { className: 'bar' }, creer('i'));
  return { element, maj: m => (element.firstChild.style.width = (m.progres || 0) + '%') };
}
const estNeuf = m => !/attente|conversion|erreur/.test(m.etat) && !m.progres && !m.vu;
function statut(m) {
  if (m.etat == 'attente') return 'En attente de conversion';
  if (m.etat == 'conversion') return `Conversion, page ${m.page} sur ${m.pages}`;
  if (m.etat == 'erreur') return 'Conversion impossible';
  return [NIVEAUX[m.niveau || 0], m.progres ? m.progres + ' % acquis' : m.vu ? 'Commencé' : 'Nouveau']
    .filter(Boolean)
    .join(' · ');
}

function ficheMorceau(chemin) {
  const image = vignette(),
    barre = jauge(),
    nom = creer('strong'),
    detail = creer('small'),
    favori = creer(
      'button',
      {
        className: 'i etoile',
        'aria-label': 'Favori',
        onclick: () => faire(() => api('infos', { source: chemin }, { favori: !morceau(chemin).favori })),
      },
      icone(COEUR),
    ),
    plus = creer(
      'button',
      { className: 'i plus', onclick: () => menu(chemin, false, morceau(chemin).nom) },
      icone(POINTS),
    ),
    element = creer(
      'div',
      { className: 'c', draggable: true },
      creer('button', { onclick: () => touche(morceau(chemin)) }, image.element, nom, detail, barre.element),
      favori,
      plus,
    );
  element.addEventListener('dragstart', e => e.dataTransfer.setData(GLISSE, chemin));
  return {
    element,
    maj(m) {
      image.maj(m);
      barre.maj(m);
      ecrit(nom, 'textContent', m.nom);
      ecrit(detail, 'textContent', statut(m));
      ecrit(detail, 'className', m.etat == 'erreur' ? 'err' : '');
      element.classList.toggle('neuf', estNeuf(m));
      presse(favori, m.favori);
      favori.setAttribute('aria-label', 'Favori : ' + m.nom);
      plus.setAttribute('aria-label', 'Actions pour ' + m.nom);
    },
  };
}
function touche(m) {
  if (m.etat == 'pret') ouvrir(m);
  else if (m.etat == 'erreur') montreErreur(m);
  else toast("La conversion n'est pas finie.");
}

function ficheDossier(chemin) {
  const nom = chemin.split('/').pop(),
    nombre = creer('small'),
    element = creer(
      'div',
      { className: 'd' },
      creer('button', { onclick: () => va(chemin) }, icone(DOSSIER), creer('span', {}, nom, nombre)),
      creer(
        'button',
        { className: 'i', 'aria-label': 'Actions pour ' + nom, onclick: () => menu(chemin, true, nom) },
        icone(POINTS),
      ),
    );
  recoit(element, chemin);
  return {
    element,
    maj() {
      const n = contenu.morceaux.filter(m => (m.dossier + '/').startsWith(chemin + '/')).length;
      ecrit(nombre, 'textContent', n + (n > 1 ? ' morceaux' : ' morceau'));
    },
  };
}

/** `element` accepte les morceaux glissés vers `dossier`. */
function recoit(element, dossier) {
  element.addEventListener('dragover', e => {
    if (!e.dataTransfer.types.includes(GLISSE)) return;
    e.preventDefault();
    e.stopPropagation();
    element.classList.add('cible');
  });
  element.addEventListener('dragleave', () => element.classList.remove('cible'));
  element.addEventListener('drop', e => {
    const source = e.dataTransfer.getData(GLISSE);
    element.classList.remove('cible');
    if (!source) return;
    e.preventDefault();
    e.stopPropagation();
    if (source != dossier) faire(() => api('deplacer', { source, dossier }));
  });
}

function va(dossier) {
  ici = dossier;
  memoire.ecrire('dossier', dossier);
  dessine();
}

const reprise = { image: vignette(), nom: creer('b'), barre: jauge(), chemin: '' };
function prepareReprise() {
  const suite = creer('span', { className: 'b', textContent: 'Continuer' });
  suite.style.flex = 'none';
  $('hero').append(
    reprise.image.element,
    creer('span', {}, 'Reprendre', reprise.nom, reprise.barre.element),
    suite,
  );
  $('hero').onclick = () => ouvrir(morceau(reprise.chemin));
}
function dessineReprise(cachee) {
  const m = contenu.morceaux.filter(x => x.vu && x.etat == 'pret').sort((a, b) => b.vu - a.vu)[0];
  $('hero').hidden = !m || cachee;
  if (!m) return;
  if (!reprise.chemin) prepareReprise(); // rien à reprendre au premier lancement : on n'écrit rien
  reprise.chemin = m.chemin;
  reprise.image.maj(m);
  reprise.barre.maj(m);
  ecrit(reprise.nom, 'textContent', m.nom);
}

function prepareOnglets() {
  const onglets = [
    ['tous', 'Mes partitions'],
    ['fav', 'Favoris'],
    ['recents', 'Récents'],
    ...NIVEAUX.slice(1).map((n, i) => ['n' + (i + 1), n]),
  ];
  for (const [cle, texte] of onglets) {
    const b = creer('button', {
      textContent: texte,
      onclick() {
        onglet = cle;
        dessine();
      },
    });
    b.dataset.onglet = cle;
    $('tabs').append(b);
  }
}

let filAffiche = null;
function dessineFil() {
  if (filAffiche === ici) return;
  filAffiche = ici;
  const etape = (texte, dossier) => {
    const b = creer('button', { textContent: texte, onclick: () => va(dossier) });
    recoit(b, dossier);
    return b;
  };
  const noms = ici ? ici.split('/') : [];
  $('fil').replaceChildren(
    etape('Mes partitions', ''),
    ...noms.flatMap((n, i) => ['›', etape(n, noms.slice(0, i + 1).join('/'))]),
  );
}

const sansAccent = t =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

function dessine() {
  const cherche = sansAccent($('q').value.trim()),
    filtre = !!cherche || onglet != 'tous';
  dessineReprise(filtre || !!ici);
  for (const b of $('tabs').children) presse(b, b.dataset.onglet == onglet);
  $('fil').hidden = filtre || !ici;
  dessineFil();
  aligne(
    $('dos'),
    fiches.dossiers,
    filtre ? [] : contenu.dossiers.filter(d => parent(d) == ici),
    d => d,
    ficheDossier,
  );
  const garde =
    {
      tous: m => cherche || m.dossier == ici,
      fav: m => m.favori,
      recents: m => m.vu,
    }[onglet] ?? (m => m.niveau == onglet[1]);
  const morceaux = contenu.morceaux.filter(
    m => (!cherche || sansAccent(m.nom).includes(cherche)) && garde(m),
  );
  if (onglet == 'recents') morceaux.sort((a, b) => b.vu - a.vu);
  $('exemples').hidden = !contenu.exemplesManquants;
  $('vide')?.remove();
  aligne($('rows'), fiches.morceaux, morceaux, m => m.chemin, ficheMorceau);
  if (!morceaux.length && !$('dos').children.length) $('rows').append(rienAMontrer(filtre));
}
function rienAMontrer(filtre) {
  return creer(
    'div',
    { id: 'vide' },
    creer('h2', {
      textContent: filtre
        ? 'Aucun morceau trouvé'
        : ici
          ? 'Ce dossier est vide'
          : 'Ajoute ta première partition',
    }),
    creer('p', {
      textContent: filtre
        ? 'Change de filtre ou de recherche.'
        : 'Glisse un PDF ici, ou touche « Ajouter un PDF ».',
    }),
  );
}

// ---------- Actions ----------
function menu(source, estDossier, nom) {
  const m = morceau(source),
    bouton = (texte, action) => creer('button', { className: 'b', textContent: texte, onclick: action }),
    puis = action => () => {
      ferme();
      faire(action);
    },
    lignes = [];
  if (m) {
    const niveaux = creer('div', { className: 'seg' });
    niveaux.style.flexWrap = 'wrap';
    NIVEAUX.slice(1).forEach((texte, i) => {
      const actuel = m.niveau == i + 1;
      niveaux.append(
        creer('button', {
          textContent: texte,
          'aria-pressed': String(actuel),
          onclick: puis(() => api('infos', { source }, { niveau: actuel ? 0 : i + 1 })),
        }),
      );
    });
    lignes.push(creer('p', { textContent: 'Niveau' }), niveaux);
  }
  if (m?.temps) {
    const { s, gpu } = m.temps,
      duree = s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
    lignes.push(creer('p', { textContent: `Convertie en ${duree}${gpu ? ' · GPU' : ''}` }));
  }
  if (m?.source)
    lignes.push(
      bouton("Voir l'original", () => {
        ferme();
        montreOriginal(source);
      }),
      bouton(
        'Refaire la conversion',
        puis(() => api('reconvertir', { source })),
      ),
    );
  lignes.push(
    bouton('Renommer', () =>
      saisie('Renommer', nom, 'Renommer', v => faire(() => api('deplacer', { source, nom: v }))),
    ),
    bouton('Déplacer', () => {
      const actuel = m ? m.dossier : parent(source);
      boite(
        'Déplacer vers',
        'Annuler',
        ...['', ...contenu.dossiers]
          .filter(d => d != actuel && d != source && !d.startsWith(source + '/'))
          .map(dossier =>
            bouton(
              dossier || 'Mes partitions',
              puis(() => api('deplacer', { source, dossier })),
            ),
          ),
      );
    }),
    bouton('Supprimer', () =>
      boite(
        `Supprimer « ${nom} » ?`,
        'Annuler',
        creer('p', {
          textContent: estDossier
            ? 'Le dossier et ses partitions seront effacés définitivement.'
            : 'La partition sera effacée définitivement.',
        }),
        creer('button', {
          className: 'b danger',
          textContent: 'Supprimer',
          onclick: puis(async () => {
            await api('supprimer', { source });
            toast('Supprimé.');
          }),
        }),
      ),
    ),
  );
  boite(nom, 'Fermer', ...lignes);
}

async function montreErreur(m) {
  const f = await window.API.diagnostic(m.id).catch(() => null);
  const envoie = async () => {
    try {
      if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f] });
      else {
        const u = URL.createObjectURL(f);
        creer('a', { href: u, download: f.name }).click();
        setTimeout(() => URL.revokeObjectURL(u), 60000);
      }
    } catch (e) {
      if (e.name != 'AbortError') toast("L'enregistrement a échoué.");
    }
  };
  const boutons = f
    ? [creer('button', { className: 'b p', textContent: 'Enregistrer le diagnostic', onclick: envoie })]
    : [];
  boite('Conversion impossible', 'Fermer', creer('p', { textContent: m.message }), ...boutons);
}

async function ajoute(fichiers) {
  const dossier = ici,
    bilans = [],
    refus = [];
  let ajoutes = 0;
  for (const f of fichiers)
    try {
      toast('Ajout de ' + f.name);
      const { message } = await (await api('envoi', { nom: f.name, dossier }, f)).json();
      bilans.push(message);
      ajoutes++;
    } catch (e) {
      refus.push(`${f.name} : ${e.message}`);
    }
  await maj();
  const messages = bilans.filter(Boolean);
  if (refus.length)
    boite(
      ajoutes ? `${ajoutes} sur ${fichiers.length} ajoutés` : "Rien n'a été ajouté",
      'Fermer',
      ...refus.map(textContent => creer('p', { textContent })),
    );
  else
    toast(messages[0] ?? (ajoutes > 1 ? `${ajoutes} partitions ajoutées.` : fichiers[0].name + ' ajouté.'));
}

async function ajouteExemples() {
  await api('exemples');
  toast('Exemples ajoutés dans « Mes partitions ».');
}
/** Première ouverture : quatre morceaux à essayer tout de suite. Un échec sera retenté la fois suivante. */
export const premiersExemples = () => api('exemples', { premiere: 1 }).catch(e => console.error(e));

/** Prépare l'écran et ses commandes. */
export function prepare() {
  prepareOnglets();
  $('q').oninput = dessine;
  $('nd').onclick = () =>
    saisie('Nouveau dossier', '', 'Créer', nom => faire(() => api('dossier', { nom, parent: ici })));
  $('exemples').onclick = () => faire(ajouteExemples);
  $('file').onchange = e => {
    const fichiers = [...e.target.files];
    e.target.value = ''; // pour pouvoir choisir deux fois le même fichier
    ajoute(fichiers);
  };
  const survol = oui => $('bib').classList.toggle('sur', oui);
  addEventListener('dragover', e => {
    e.preventDefault();
    survol(e.dataTransfer.types.includes('Files'));
  });
  addEventListener('dragleave', e => !e.relatedTarget && survol(false));
  addEventListener('drop', e => {
    e.preventDefault();
    survol(false);
    if (!$('bib').hidden && e.dataTransfer.files.length) ajoute([...e.dataTransfer.files]);
  });
}
