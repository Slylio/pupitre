// À importer avant onnxruntime.
// Une mémoire partagée entre fils est réservée d'avance, jusqu'à son plafond. onnxruntime demande 4 Go :
// iPad et téléphones refusent. On propose des plafonds de plus en plus petits ; l'usage réel, lui, grandit à la demande.
const PLAFONDS = [1024, 768, 512, 384]; // en Mo ; une page en demande environ 330
const Memoire = WebAssembly.Memory;
WebAssembly.Memory = function (d) {
  if (!d.shared) return new Memoire(d);
  let refus;
  for (const Mo of PLAFONDS) {
    const maximum = Math.min(d.maximum, Mo * 16); // pages de 64 Ko
    if (maximum < d.initial) break;
    try {
      return new Memoire({ ...d, maximum });
    } catch (e) {
      refus = e;
    }
  }
  throw refus;
};
WebAssembly.Memory.prototype = Memoire.prototype; // « instanceof » doit continuer à marcher
