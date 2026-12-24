// Petits outils communs : DOM, mémoire locale, messages.

export const $ = id => document.getElementById(id);

/** Valeurs gardées d'une visite à l'autre. Sans stockage (navigation privée), on s'en passe. */
export const memoire = {
  lire(cle, defaut) {
    try {
      return JSON.parse(localStorage.getItem('pupitre2' + cle)) ?? defaut;
    } catch {
      return defaut;
    }
  },
  ecrire(cle, valeur) {
    try {
      localStorage.setItem('pupitre2' + cle, JSON.stringify(valeur));
    } catch {}
  },
};

/** Crée un élément. Les clés inconnues du DOM (aria-…, data-…) deviennent des attributs. */
export function creer(balise, proprietes = {}, ...enfants) {
  const e = document.createElement(balise);
  for (const k in proprietes) {
    if (k in e) e[k] = proprietes[k];
    else e.setAttribute(k, proprietes[k]);
  }
  e.append(...enfants);
  return e;
}

export function icone(trace) {
  const s = creer('span');
  s.innerHTML = `<svg viewBox="0 0 24 24">${trace}</svg>`;
  return s.firstChild;
}

export const presse = (bouton, oui) => bouton.setAttribute('aria-pressed', String(!!oui));

let minuterie;
export function toast(texte) {
  const e = $('toast');
  e.textContent = texte;
  e.style.display = 'block';
  clearTimeout(minuterie);
  minuterie = setTimeout(() => (e.style.display = 'none'), 4500);
}

/** Bandeau au-dessus de la partition. */
export function message(texte, erreur = false) {
  $('msg').textContent = texte;
  $('msg').className = erreur ? 'err' : '';
}

/** Consigne au-dessus du clavier. */
export function info(texte, classe = '') {
  $('info').textContent = texte;
  $('info').className = classe;
}

/** Donne ce fichier à l'élève : feuille de partage si elle existe, sinon téléchargement. Depuis un geste. */
export async function partage(f) {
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
}
