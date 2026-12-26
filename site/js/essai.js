// « Tester le micro » : niveau, dernière note entendue, et enregistrement à nous envoyer.
import { Ecoute, Oreille } from '../ecoute.js';
import { $, creer, partage, toast } from './util.js';
import { reglages } from './etat.js';
import { nomNote } from './clavier.js';
import { boite } from './dialogue.js';
import { ac, reveille } from './son.js';
import { decritMicro, enDb, ouvreMicro, partNiveau } from './micro.js';

const DUREE = 20, // s enregistrées
  GROUPE = 0.06, // s : reconnaissances rapprochées, dues à une même frappe
  PARENTES = [0, 12, 19, 24, 28, 31, 36], // écarts entre une note et celles qui partagent ses harmoniques
  FENETRE = 4096; // échantillons comparés pour départager deux octaves

/** Ressemblance du son avec lui-même, décalé d'une période de la note `k` : 1 si elle est exacte. */
function periodicite(son, k, sr) {
  const periode = sr / (440 * 2 ** ((k - 69) / 12));
  let mieux = 0;
  for (const p of [Math.floor(periode), Math.ceil(periode)]) {
    const debut = son.length - FENETRE - p;
    if (debut < 0) continue;
    let produit = 0,
      energie = 1e-12;
    for (let i = debut; i < debut + FENETRE; i++) {
      const a = son[i],
        b = son[i + p];
      produit += a * b;
      energie += a * a + b * b;
    }
    mieux = Math.max(mieux, (2 * produit) / energie);
  }
  return mieux;
}

/** Une écoute par touche du piano. Appelle `surNote({k, t, quand})` à chaque frappe. */
function ecouteTout(sr, surNote) {
  const oreille = new Oreille(sr, { sensibilite: reglages.sensibilite }),
    son = new Float32Array(FENETRE * 2),
    brutes = []; // tout ce que l'écoute a cru entendre, octaves comprises
  let ecoutes = null,
    groupe = null, // {t, notes: Map(k -> quand)}
    derniere = null;
  function choisit() {
    const L = [...groupe.notes].map(([k, quand]) => ({ k, quand, p: periodicite(son, k, sr) })),
      max = Math.max(...L.map(x => x.p)),
      // le son d'une note se répète aussi à la période des octaves du dessous : on garde la plus haute
      { k, quand } = L.filter(x => x.p >= 0.9 * max).reduce((a, b) => (b.k > a.k ? b : a)),
      { t } = groupe;
    groupe = null;
    const reste =
      derniere && t - derniere.t < 0.2 && k != derniere.k && PARENTES.includes(Math.abs(k - derniere.k));
    if (reste) return;
    derniere = { k, t, quand };
    surNote(derniere);
  }
  return {
    brutes,
    entend(bloc, t) {
      son.copyWithin(0, bloc.length);
      son.set(bloc, son.length - bloc.length);
      oreille.entend(bloc, t);
      ecoutes ??= Array.from({ length: 88 }, (_, i) => {
        const d = new Ecoute(oreille);
        d.attendre([i + 21], t);
        return d;
      });
      for (const d of ecoutes) {
        d.trame(t);
        if (!d.fini()) continue;
        const [k] = d.att,
          quand = d.quand.get(k);
        d.ok.delete(k);
        d.reprend(k, t, quand);
        brutes.push({ k, t, quand });
        groupe ??= { t, notes: new Map() };
        groupe.notes.set(k, quand);
      }
      if (groupe && t - groupe.t >= GROUPE) choisit();
    },
  };
}

/** Son mono en virgule flottante : rien n'est arrondi, même joué doucement. */
function wav(son, sr) {
  const tete = new DataView(new ArrayBuffer(58)),
    mot = (o, s) => [...s].forEach((c, i) => tete.setUint8(o + i, c.charCodeAt(0))),
    octets = son.length * 4;
  mot(0, 'RIFF');
  tete.setUint32(4, 50 + octets, true);
  mot(8, 'WAVEfmt ');
  tete.setUint32(16, 18, true);
  tete.setUint16(20, 3, true); // virgule flottante
  tete.setUint16(22, 1, true);
  tete.setUint32(24, sr, true);
  tete.setUint32(28, sr * 4, true);
  tete.setUint16(32, 4, true);
  tete.setUint16(34, 32, true);
  mot(38, 'fact');
  tete.setUint32(42, 4, true);
  tete.setUint32(46, son.length, true);
  mot(50, 'data');
  tete.setUint32(54, octets, true);
  return new Blob([tete, son], { type: 'audio/wav' });
}

/** Garde le son et les notes, puis en fait un seul fichier zip : iOS ne télécharge pas bien deux fichiers. */
function enregistreur(sr) {
  const son = new Float32Array(DUREE * sr),
    niveaux = [], // dB, un par bloc
    notes = [];
  let n = 0,
    debut = 0;
  const relatif = ({ k, t, quand }) => ({
    k,
    nom: nomNote(k),
    t: +(t - debut).toFixed(3),
    attaque: +(quand - debut).toFixed(3),
  });
  return {
    note: x => n && notes.push(x),
    get reste() {
      return Math.ceil((son.length - n) / sr);
    },
    /** Rend true quand c'est plein. */
    ajoute(bloc, tFin) {
      if (!n) debut = tFin - bloc.length / sr;
      const place = Math.min(bloc.length, son.length - n);
      son.set(place < bloc.length ? bloc.subarray(0, place) : bloc, n);
      n += place;
      let e = 0;
      for (const x of bloc) e += x * x;
      niveaux.push(enDb(Math.sqrt(e / bloc.length)));
      return n == son.length;
    },
    async fichier(brutes) {
      const tries = [...niveaux].sort((a, b) => a - b),
        infos = {
          version: $('version').textContent,
          date: new Date().toISOString(),
          appareil: {
            navigateur: navigator.userAgent,
            ecran: `${screen.width}x${screen.height}`,
            points: navigator.maxTouchPoints, // un iPad se présente comme un Mac, mais tactile
          },
          frequence: sr,
          latence: { base: ac.baseLatency, sortie: ac.outputLatency },
          micro: decritMicro(),
          sensibilite: reglages.sensibilite,
          bruit_db: +tries[Math.floor(tries.length / 10)].toFixed(1), // le moment le plus calme
          crete_db: +enDb(son.reduce((m, x) => Math.max(m, Math.abs(x)), 0)).toFixed(1),
          notes: notes.map(relatif),
          brutes: brutes.filter(x => x.t > debut).map(relatif),
        },
        zip = new window.JSZip();
      zip.file('micro.wav', wav(son, sr));
      zip.file('micro.json', JSON.stringify(infos, null, 1));
      const contenu = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      return new File([contenu], 'pupitre-micro.zip', { type: 'application/zip' });
    },
  };
}

/** Ouvre l'écran d'essai. `sensibilite(change)` : la ligne de réglage du même nom. */
export async function montreEssai(sensibilite) {
  const note = creer('strong', { textContent: '…' }),
    aide = creer('small', { textContent: 'Joue une note, elle s’affiche ici.' }),
    barre = creer('i'),
    enregistre = creer('button', { className: 'b p', textContent: `Enregistrer ${DUREE} s`, disabled: true }),
    zone = creer(
      'div',
      { id: 'essai' },
      creer('p', { 'aria-live': 'polite' }, note, aide),
      creer('span', { className: 'niv', 'aria-hidden': 'true' }, barre),
      sensibilite(() => (tout = null)),
      enregistre,
      creer('small', {
        textContent:
          'Pour nous aider : joue du grave à l’aigu, doucement puis fort, et répète vite une note. Le fichier contient le son, les notes reconnues et le type d’appareil. C’est toi qui l’envoies.',
      }),
    ),
    dlg = $('dlg');
  let tout = null,
    prise = null,
    rendMicro = null,
    fini = false;

  function arrete(texte) {
    aide.textContent = texte;
    enregistre.textContent = 'Enregistrement impossible';
    enregistre.disabled = true;
    prise = null;
    rendMicro?.();
    rendMicro = null;
  }
  /** iOS coupe le micro en arrière-plan sans le dire. */
  function quitte() {
    if (document.hidden && rendMicro) arrete('Le micro s’est arrêté. Ferme et recommence.');
  }
  function ferme() {
    if (fini) return;
    fini = true;
    dlg.removeEventListener('close', ferme);
    document.removeEventListener('visibilitychange', quitte);
    rendMicro?.();
  }
  const surNote = x => {
    const nom = nomNote(x.k) || String(x.k);
    note.textContent = nom;
    aide.textContent = x.k < 48 ? 'dans le grave' : x.k < 72 ? 'au milieu du clavier' : 'dans l’aigu';
    note.classList.remove('vu');
    void note.offsetWidth; // relance l'animation, même pour une note répétée
    note.classList.add('vu');
    prise?.note(x);
  };
  function recoit(bloc, t) {
    tout ??= ecouteTout(ac.sampleRate, surNote);
    tout.entend(bloc, t);
    if (!prise) return;
    const plein = prise.ajoute(bloc, t),
      texte = `Joue… ${prise.reste} s`;
    if (enregistre.textContent != texte) enregistre.textContent = texte;
    if (plein) termine();
  }
  async function termine() {
    const p = prise;
    prise = null;
    enregistre.textContent = 'Préparation…';
    try {
      const f = await p.fichier(tout.brutes);
      enregistre.textContent = 'Envoyer l’enregistrement';
      enregistre.classList.add('partage');
      enregistre.onclick = () => partage(f); // un nouveau geste : iOS l'exige pour partager
    } catch {
      toast("L'enregistrement a échoué.");
      pret();
    }
    enregistre.disabled = false;
  }
  function pret() {
    enregistre.textContent = `Enregistrer ${DUREE} s`;
    enregistre.disabled = false;
    enregistre.onclick = () => {
      enregistre.disabled = true;
      prise = enregistreur(ac.sampleRate);
    };
  }
  function anime() {
    if (fini) return;
    if (!zone.isConnected) return ferme(); // une autre boîte a pris la place
    barre.style.transform = `scaleX(${partNiveau()})`;
    requestAnimationFrame(anime);
  }

  boite('Tester le micro', 'Fermer', zone);
  dlg.addEventListener('close', ferme);
  document.addEventListener('visibilitychange', quitte);
  try {
    await reveille();
  } catch (e) {
    arrete(e.message);
    return;
  }
  try {
    rendMicro = await ouvreMicro({
      recoit,
      perte: () => arrete('Le micro s’est arrêté. Ferme et recommence.'),
      utile: () => !fini,
    });
    if (!rendMicro) return;
  } catch {
    arrete('Micro bloqué. Autorise-le dans les réglages de l’appareil.');
    return;
  }
  pret();
  anime();
}
