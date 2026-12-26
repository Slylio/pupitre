// Accès à la bibliothèque gardée sur l'appareil (stock.js, script classique chargé avant).

/** `corps` : un fichier tel quel, ou un objet envoyé en JSON. */
export function api(action, parametres = {}, corps = undefined) {
  const envoi = corps === undefined || corps instanceof Blob ? corps : JSON.stringify(corps);
  return window.API(action == 'liste' || action == 'partition' ? 'GET' : 'POST', action, parametres, envoi);
}
/** Le PDF ou l'image d'origine d'un morceau, page par page, ou null. */
export const original = id => window.API.original(id);
/** Rend tout de suite la mémoire d'un canvas. */
export const jette = canvas => window.API.jette(canvas);
