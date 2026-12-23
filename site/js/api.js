// Accès à la bibliothèque gardée sur l'appareil (stock.js, script classique chargé avant).

/** `corps` : un fichier tel quel, ou un objet envoyé en JSON. */
export function api(action, parametres = {}, corps = undefined) {
  const envoi = corps === undefined || corps instanceof Blob ? corps : JSON.stringify(corps);
  return window.API(action == 'liste' || action == 'partition' ? 'GET' : 'POST', action, parametres, envoi);
}
export const montreOriginal = id => window.API.original(id);
