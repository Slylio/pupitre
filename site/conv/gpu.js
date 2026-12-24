// Choix entre puce graphique et wasm, modèle par modèle. Aucune erreur ne sort d'ici : si la puce échoue,
// « appel » rend null et ort-fil.js refait le même calcul en wasm.
//
// Le verdict est rendu une fois par appareil, au premier usage : la même entrée est calculée des deux façons.
// Il est gardé par la page (stock.js), car un Worker n'a pas localStorage.
const MODELES = {
  // appels : ce qu'une petite page demande, pour amortir la mise en route
  segnet: { appels: 28, juge: memesClasses, probant: deLaMusique },
  encoder: { appels: 4, juge: memesValeurs, probant: () => true },
};
const PANNES = 3; // au-delà, la puce n'est plus essayée sur cet appareil
const genre = m => Object.keys(MODELES).find(k => m.startsWith(k));

const gagne = (v, i, C, N) => {
  let c = 0;
  for (let k = 1; k < C; k++) if (v[k * N + i] > v[c * N + i]) c = k;
  return c;
};
// Une zone presque vide ne prouverait rien : l'essai attend plus d'un pixel sur cent hors du fond.
export function deLaMusique(v, [, C, H, L]) {
  const N = H * L;
  let encre = 0;
  for (let i = 0; i < N; i++) if (gagne(v, i, C, N)) encre++;
  return encre > N / 100;
}
// Segmentation : même classe gagnante pour au moins 99,9 % des pixels.
export function memesClasses(a, b, [, C, H, L]) {
  const N = H * L;
  let egaux = 0;
  if (a.length == b.length) for (let i = 0; i < N; i++) if (gagne(a, i, C, N) == gagne(b, i, C, N)) egaux++;
  return { juste: egaux >= 0.999 * N, mesure: egaux / N };
}
// Encodeur : norme de la différence sur norme du résultat.
export function memesValeurs(a, b) {
  let d = 0,
    n = 0;
  for (let i = 0; i < b.length; i++) {
    d += (a[i] - b[i]) ** 2;
    n += b[i] ** 2;
  }
  const ecart = Math.sqrt(d / n);
  return { juste: a.length == b.length && ecart < 1e-3, mesure: ecart }; // NaN : faux
}
const fini = v => {
  for (let i = 0; i < v.length; i++) if (!Number.isFinite(v[i])) return false;
  return true;
};

export class Gpu {
  // o : { choix, pannes, pages, forcer } ; choix[genre] : 'gpu', 'cpu' ou rien si l'essai reste à faire
  constructor(o, outils, dit) {
    Object.assign(this, { o, dit, ...outils });
    this.choix = { ...o.choix };
    this.pannes = o.pannes || 0;
    this.suite = 0; // appels réussis depuis la dernière panne
    this.route = {}; // mise en route de chaque modèle en wasm, en ms
    this.att = {};
    this.n = 0;
    this.lenteur = o.forcer ? 60 : 1; // puce simulée des essais
  }
  prend(m) {
    const g = genre(m);
    return !!g && !this.arrete && this.pannes < PANNES && this.choix[g] != 'cpu';
  }
  retient() {
    this.dit({ gpu: { choix: this.choix, pannes: this.pannes, puce: this.puce } });
  }
  demande(action, d, secondes, t = []) {
    return new Promise((ok, ko) => {
      const id = ++this.n,
        garde = setTimeout(
          () => ko(Object.assign(Error(action + ' : pas de réponse'), { muette: true })),
          secondes * 1000 * this.lenteur,
        );
      this.att[id] = [ok, ko, garde];
      this.fil.postMessage({ action, id, ...d }, t);
    });
  }
  coupe(raison) {
    this.arrete = true;
    this.fil?.terminate();
    this.fil = null;
    for (const k in this.att) {
      clearTimeout(this.att[k][2]);
      this.att[k][1](Error(raison));
    }
    this.att = {};
  }
  async demarre() {
    if (this.arrete) return false;
    if (this.fil) return true;
    this.fil = new Worker(new URL('gpu-fil.js', import.meta.url), { type: 'module' });
    this.fil.onerror = e => {
      e.preventDefault?.();
      this.panne(Error(e.message || "le fil de la puce graphique n'a pas démarré"));
    };
    this.fil.onmessage = ({ data: d }) => {
      if (d.perdu) return this.panne(Error(d.perdu));
      const a = this.att[d.id];
      if (!a) return;
      delete this.att[d.id];
      clearTimeout(a[2]);
      d.erreur ? a[1](Error(d.erreur)) : a[0](d.r);
    };
    this.puce = await this.demande('adaptateur', { logiciel: this.o.forcer }, 5);
    if (!this.puce) {
      this.coupe('pas de puce graphique');
      return false;
    }
    this.dit({ puce: this.puce }); // avant tout gros calcul : la page saura à quoi imputer un arrêt de l'appli
    await this.demande('prepare', {}, 30);
    return true;
  }
  panne(e) {
    if (this.arrete) return;
    console.warn('Puce graphique abandonnée, suite en wasm :', e.message);
    this.coupe(e.message);
    this.pannes += e.muette ? 2 : 1; // une attente vaine coûte cher : deux suffisent
    this.suite = 0;
    this.retient();
  }
  // Un modèle illisible n'est pas la faute de la puce : on s'en passe pour ce moteur, sans compter de panne.
  echoue(e) {
    e.fatale ? this.coupe(e.message) : this.panne(e);
  }
  async calcule(m, entree) {
    if (this.charge != m) {
      this.charge = null;
      const octets = await this.octets(m);
      await this.demande('charge', { octets }, 60, [octets.buffer]);
      this.charge = m;
      this.neuf = true;
    }
    // l'entrée est copiée, pas transférée : en cas de panne, wasm en aura besoin
    const r = await this.demande('calcule', entree, this.neuf ? 30 : 10);
    this.neuf = false;
    if (!fini(r.valeurs)) throw Error('résultat invalide');
    return r;
  }
  async appel(m, entree) {
    try {
      if (this.choix[genre(m)] != 'gpu') return await this.essaie(m, entree);
      if (!(await this.demarre())) return null;
      const r = await this.calcule(m, entree);
      if (++this.suite == 100 && this.pannes) {
        this.pannes = 0;
        this.retient();
      }
      return { ...r, mode: 'gpu' };
    } catch (e) {
      this.echoue(e);
      return null; // wasm refait le calcul, et dit lui-même ce qui manque s'il échoue aussi
    }
  }
  // La même entrée des deux côtés. C'est toujours le résultat de wasm, la référence, qui est rendu.
  async essaie(m, entree) {
    const g = genre(m),
      { appels, juge, probant } = MODELES[g];
    let t = performance.now();
    const b = { ...(await this.wasm(m, entree)), mode: 'cpu' };
    this.route[g] ??= performance.now() - t; // chargement et premier passage, toujours plus lents
    if (!probant(b.valeurs, b.forme)) return b;
    try {
      t = performance.now();
      if (!(await this.demarre())) return b;
      const a1 = await this.calcule(m, entree); // une puce peut être juste au premier passage et fausse au suivant
      const route = performance.now() - t,
        a = await this.calcule(m, entree),
        b2 = await this.wasm(m, entree),
        J = [a1, a].map(x => juge(x.valeurs, b.valeurs, b.forme)),
        juste = J.every(j => j.juste),
        mesure = J.map(j => j.mesure),
        N = appels * (this.o.pages || 1),
        rapide = route + a.ms * N < this.route[g] + b2.ms * N;
      this.choix[g] = juste && (rapide || this.o.forcer) ? 'gpu' : 'cpu';
      this.dit({
        essai: {
          modele: g,
          choix: this.choix[g],
          juste,
          mesure,
          gpu: a.ms,
          wasm: b2.ms,
          route,
          routeWasm: this.route[g],
        },
      });
      this.retient();
      if (this.choix[g] == 'gpu')
        await this.lache(m); // la copie en wasm ne sert plus
      // plus aucun modèle pour la puce : on rend sa mémoire
      else if (Object.keys(MODELES).every(k => this.choix[k] == 'cpu')) this.coupe('puce inutile');
    } catch (e) {
      this.echoue(e);
    }
    return b;
  }
}
