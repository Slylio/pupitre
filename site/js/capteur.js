// Fil audio : regroupe le son du micro en blocs datés sur l'horloge audio et les envoie au lecteur.
// Ce fil ne s'arrête pas quand la page est occupée : les blocs attendent alors leur tour, aucun ne se perd.
class Capteur extends AudioWorkletProcessor {
  constructor({ processorOptions: { taille } }) {
    super();
    this.taille = taille;
    this.libres = []; // blocs déjà lus, rendus par la page : en régime normal, rien n'est alloué
    this.bloc = new Float32Array(taille);
    this.n = 0;
    this.ouvert = true;
    this.port.onmessage = ({ data }) => {
      if (data) this.libres.push(data);
      else this.ouvert = false;
    };
  }
  process([entree], [sortie]) {
    const voie = entree[0], // absente quand le micro ne livre rien : le temps passe quand même
      longueur = voie?.length ?? sortie[0].length;
    for (let i = 0; i < longueur; i++) {
      this.bloc[this.n++] = voie ? voie[i] : 0;
      if (this.n < this.taille) continue;
      this.port.postMessage({ bloc: this.bloc, tFin: (currentFrame + i + 1) / sampleRate }, [
        this.bloc.buffer,
      ]);
      this.bloc = this.libres.pop() ?? new Float32Array(this.taille);
      this.n = 0;
    }
    return this.ouvert;
  }
}
registerProcessor('capteur', Capteur);
