'use strict';
// Bibliothèque gardée sur l'appareil (IndexedDB) et conversion des PDF, sans serveur.
{
  let dbp;
  const db = () =>
    (dbp ??= new Promise((ok, ko) => {
      const r = indexedDB.open('pupitre', 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('meta', { keyPath: 'id' });
        r.result.createObjectStore('data');
        r.result.createObjectStore('dossiers');
      };
      r.onsuccess = () => {
        const d = r.result;
        // iOS coupe parfois la connexion en arrière-plan : on en rouvrira une à la demande
        d.onclose = () => (dbp = null);
        d.onversionchange = () => {
          d.close();
          dbp = null;
        };
        ok(d);
      };
      r.onerror = () => {
        dbp = null;
        ko(Error("Le stockage de l'appareil est inaccessible."));
      };
    }));
  async function transaction(s, m) {
    try {
      return (await db()).transaction(s, m);
    } catch (e) {
      if (e.name != 'InvalidStateError') throw e;
      dbp = null; // connexion morte sans prévenir : une nouvelle tentative
      return (await db()).transaction(s, m);
    }
  }
  const tx = async (s, m, f) => {
    const t = await transaction(s, m);
    return new Promise((ok, ko) => {
      let r;
      t.oncomplete = () => ok(r?.result);
      t.onerror = t.onabort = () =>
        ko(
          Error(
            /quota/i.test(t.error?.name + t.error?.message)
              ? "Il n'y a plus assez de place sur l'appareil."
              : "L'enregistrement a échoué.",
          ),
        );
      try {
        r = f(...s.map(x => t.objectStore(x)));
      } catch (e) {
        console.error(e);
        t.abort();
      }
    });
  };
  const lit = id => tx(['meta'], 'readonly', m => m.get(id));
  // Change une fiche si elle existe encore ; « avec » écrit d'autres données dans la même transaction.
  const modif = (id, o, avec) =>
    tx(['meta', 'data'], 'readwrite', (m, d) => {
      const r = m.get(id);
      r.onsuccess = () => {
        if (!r.result) return;
        m.put({ ...r.result, ...o });
        avec?.(d);
      };
    });
  const data = k => tx(['data'], 'readonly', d => d.get(k));
  const tous = () => tx(['meta'], 'readonly', m => m.getAll()),
    doss = () => tx(['dossiers'], 'readonly', m => m.getAllKeys());
  const propre = n => {
    n = n
      .replace(/[/\\:*?"<>|]|\p{Cc}/gu, '')
      .trim()
      .slice(0, 120);
    if (!n) throw Error('Donne un nom valide.');
    return n;
  };
  const libre = (n, d, L, sauf) => {
    let k = n,
      i = 2;
    while (L.some(x => x.id != sauf && x.dossier == d && x.nom == k)) k = `${n} (${i++})`;
    return k;
  };
  // « a/b/c » donne « a », « a/b », « a/b/c »
  const lignee = d => (d ? d.split('/').map((_, i, L) => L.slice(0, i + 1).join('/')) : []);
  const dans = (d, s) => (d + '/').startsWith(s + '/');
  const rep = o => new Response(JSON.stringify(o ?? {}));
  const etat = {}; // conversions en cours, en mémoire

  // ---------- PDF ----------
  let pdfm;
  const pdf = async () => {
    if (!pdfm) {
      pdfm = await import('./vendor/pdfjs/pdf.min.mjs');
      pdfm.GlobalWorkerOptions.workerSrc = './vendor/pdfjs/pdf.worker.min.mjs';
    }
    return pdfm;
  };
  async function pages(buf, type) {
    // rend une liste de fonctions largeur -> canvas
    const toile = (w, h) => {
      const c = document.createElement('canvas'),
        k = Math.min(1, Math.sqrt(16e6 / (w * h))); // Safari refuse les canvas de plus de 16,7 millions de pixels
      c.width = Math.floor(w * k);
      c.height = Math.floor(h * k);
      const x = c.getContext('2d', { willReadFrequently: true });
      x.fillStyle = '#fff';
      x.fillRect(0, 0, c.width, c.height);
      return [c, x];
    };
    if (type != 'pdf') {
      const u = URL.createObjectURL(new Blob([buf], { type: 'image/' + type })),
        im = new Image();
      im.src = u;
      try {
        await im.decode();
      } catch {
        throw Error('Cette image est illisible.');
      }
      return {
        n: 1,
        fin() {
          URL.revokeObjectURL(u);
        },
        rend: async (_, L) => {
          const k = L / im.naturalWidth,
            [c, x] = toile(L, im.naturalHeight * k);
          x.imageSmoothingQuality = 'high';
          x.drawImage(im, 0, 0, c.width, c.height);
          return c;
        },
      };
    }
    const P = await pdf(),
      b = new URL('vendor/pdfjs/', document.baseURI).href;
    let d;
    try {
      d = await P.getDocument({
        data: new Uint8Array(buf.slice(0)),
        wasmUrl: b + 'wasm/',
        standardFontDataUrl: b + 'standard_fonts/',
      }).promise;
    } catch (e) {
      throw Error(
        e.name == 'PasswordException' ? 'Ce PDF est protégé par un mot de passe.' : 'Ce PDF est illisible.',
        { cause: e },
      );
    }
    return {
      n: d.numPages,
      fin() {
        d.loadingTask?.destroy?.();
      },
      rend: async (i, L) => {
        const p = await d.getPage(i + 1),
          u = p.getViewport({ scale: 1 }),
          [c, x] = toile(L, (u.height * L) / u.width),
          v = p.getViewport({ scale: c.width / u.width });
        await p.render({ canvasContext: x, viewport: v, canvas: c }).promise;
        p.cleanup();
        return c;
      },
    };
  }
  const jette = c => {
    c.width = c.height = 0;
  }; // rend la mémoire tout de suite, important sur iPad

  // ---------- Conversion ----------
  let F = null,
    compte = 0; // pages lues par le moteur en cours
  // Petit appareil : moins de fils, et un moteur neuf à chaque page. Lent, mais la mémoire reste basse.
  const petit = () => navigator.deviceMemory <= 4 || Math.min(screen.width, screen.height) < 600;
  let menage = petit();
  // Certains appareils calculent faux à plusieurs fils : une fois repéré, on reste à un seul.
  let unFil = false;
  try {
    unFil = localStorage.getItem('pupitre-fils') == '1';
  } catch {}

  // Puce graphique : ce que l'appareil a montré (verdict par modèle, pannes, arrêts de l'appli) est gardé ici.
  // Une mise à jour du système ou d'onnxruntime remet l'essai à zéro. « ?gpu=force » sert aux essais : il accepte
  // une puce simulée, même lente ; « ?gpu=non » s'en passe.
  const CLE_GPU = 'pupitre-gpu',
    VERSION_GPU = 'ort-1.31.1 ' + navigator.userAgent,
    choixGpu = new URLSearchParams(location.search).get('gpu');
  let gpu = { choix: {}, pannes: 0, arrets: 0 },
    sansGpu = false; // l'appli ou le moteur vient de tomber : ce morceau finit sans la puce
  try {
    const g = JSON.parse(localStorage.getItem(CLE_GPU));
    if (g?.version == VERSION_GPU) gpu = g;
  } catch {}
  const gardeGpu = o => {
    gpu = { ...gpu, ...o, version: VERSION_GPU };
    try {
      localStorage.setItem(CLE_GPU, JSON.stringify(gpu));
    } catch {}
  };
  // Réglage « Puce graphique », éteint au départ : aucun gain n'est encore prouvé sur un vrai appareil.
  const puceVoulue = () => {
    try {
      return localStorage.getItem('pupitre-puce') == '1';
    } catch {
      return false;
    }
  };
  async function reglageGpu() {
    if (!navigator.gpu || !('Suspending' in WebAssembly) || sansGpu || gpu.arrets >= 2 || choixGpu == 'non')
      return null;
    const forcer = choixGpu == 'force';
    if (!forcer && !puceVoulue()) return null;
    if (!forcer && !(await window.PUPITRE_INSTALLE?.gpu())) return null; // fichiers pas encore reçus
    return { choix: gpu.choix, pannes: gpu.pannes, pages: menage ? 1 : 3, forcer };
  }
  let bilan = {}; // pour le morceau en cours : « segnet gpu » : { n, ms }
  const puceServie = () => Object.keys(bilan).some(k => k.endsWith(' gpu'));
  async function moteur() {
    if (F) return F;
    const L = await (await fetch('modeles/liste.json')).json();
    for (const k in L) L[k].parts = L[k].parts.map(p => new URL('modeles/' + p, document.baseURI).href);
    const reglage = await reglageGpu();
    const multi = self.crossOriginIsolated && typeof SharedArrayBuffer != 'undefined',
      ch = new MessageChannel(),
      o = new Worker('conv/ort-fil.js', { type: 'module' }),
      c = new Worker('conv/conv-fil.js', { type: 'module' });
    const f = { o, c, n: 0, att: {} };
    o.onmessage = ({ data: d }) => {
      if (d.temps) {
        const [modele, mode, ms] = d.temps,
          b = (bilan[modele + ' ' + mode] ??= { n: 0, ms: 0 });
        b.n++;
        b.ms += Math.round(ms);
      }
      // effacé en fin de morceau : s'il reste, l'appli s'est arrêtée pendant que la puce servait
      if (d.puce) gardeGpu({ actif: (f.puce = true) });
      // iOS retire la puce aux applis passées derrière : ce n'est pas une panne
      if (d.gpu) gardeGpu(cachee ? { ...d.gpu, pannes: gpu.pannes } : d.gpu);
      if (d.essai) console.info('Essai de la puce graphique', JSON.stringify(d.essai));
    };
    const technique = (m, plus) => Object.assign(Error(m), { technique: true, ...plus });
    const meurt = m => {
      for (const k in f.att) f.att[k][1](technique(m));
      f.att = {};
      f.mort = m;
    };
    o.onerror = c.onerror = e => {
      console.error(e.message);
      meurt('Le convertisseur a planté.');
    };
    c.onmessage = ({ data: d }) => {
      const a = f.att[d.id ?? 0];
      if (!a) return;
      delete f.att[d.id ?? 0];
      if (!d.erreur) return a[0](d.r);
      console.error(d.trace || d.erreur);
      a[1](d.technique ? technique(d.erreur, { fatale: d.fatale }) : Error(d.erreur));
    };
    f.dit = (m, t = []) =>
      new Promise((ok, ko) => {
        if (f.mort) return ko(technique(f.mort));
        const id = ++f.n;
        f.att[id] = [ok, ko];
        c.postMessage({ ...m, id }, t);
      });
    const pret = new Promise((ok, ko) => (f.att[0] = [ok, ko]));
    o.postMessage(
      {
        init: 1,
        modeles: L,
        fils: multi
          ? Math.max(1, Math.min(unFil ? 1 : menage ? 2 : 4, (navigator.hardwareConcurrency || 2) - 1))
          : 1,
        port: ch.port1,
        gpu: reglage,
      },
      [ch.port1],
    );
    c.postMessage({ init: 1, port: ch.port2 }, [ch.port2]);
    F = f;
    try {
      await pret;
    } catch (e) {
      eteint();
      throw e;
    }
    return f;
  }
  function eteint() {
    F?.o.terminate();
    F?.c.terminate();
    F = null;
    compte = 0;
  }

  async function vignette(P) {
    const c = await P.rend(0, 480),
      v = document.createElement('canvas');
    v.width = 480;
    v.height = 360;
    v.getContext('2d').drawImage(c, 0, 20, 480, 360, 0, 0, 480, 360);
    const u = v.toDataURL('image/jpeg', 0.75);
    jette(c);
    jette(v);
    return u;
  }

  // Lit une page : {xml}, {vide} ou {ratee}. Lève une erreur si aucune page ne pourra être lue.
  async function lisPage(P, i, avant) {
    for (let essai = 1; ; essai++) {
      let w, h, px;
      try {
        const c = await P.rend(i, 1920);
        w = c.width;
        h = c.height;
        px = c.getContext('2d').getImageData(0, 0, w, h).data.buffer;
        jette(c);
      } catch (e) {
        console.error('page', i + 1, e);
        return { ratee: true };
      }
      try {
        const f = await moteur(),
          r = await f.dit({ i, pixels: new Uint8Array(px), w, h, avant }, [px]);
        return r.startsWith('vide') ? { vide: true, vu: JSON.parse(r.slice(4) || 'null') } : { xml: r };
      } catch (e) {
        console.error('page', i + 1, e);
        if (!e.technique) return { ratee: true };
        eteint(); // mémoire pleine ou fil mort : on repart d'un moteur neuf
        if (e.fatale) throw e;
        if (essai == 2) return { ratee: true, panne: e.message };
        menage = sansGpu = true;
      }
    }
  }

  // Ce que le modèle a vu, en une ligne à recopier ou à photographier.
  const explique = L =>
    L.slice(0, 3)
      .map(
        v =>
          `encre ${v.encre} %, ${v.taille}, zones ${v.lues}/${v.zones}, portées ${v.portee}, notes ${v.tetes}, clés ${v.cles}, ${v.motif} [${(v.trouve || []).join(' | ')}]`,
      )
      .join(' ; ');

  // Chaque page lue est gardée sous « id:pages » : une conversion coupée reprend où elle en était.
  let encours = null,
    boucle = null,
    cachee = false; // l'appli est passée derrière : la durée mesurée ne voudrait rien dire
  async function convertit(m) {
    const cle = m.id + ':pages',
      faites = (await data(cle)) || {},
      premiere = () => {
        let i = 0;
        while (faites[i]) i++;
        return i;
      };
    let P;
    menage = petit() || m.essais > 0; // l'appli s'est arrêtée pendant ce morceau : on ménage la mémoire
    sansGpu = m.essais > 0;
    if (sansGpu && gpu.actif) gardeGpu({ arrets: (gpu.arrets || 0) + 1, actif: false });
    if (menage || sansGpu) eteint();
    const debut = Date.now(),
      entiere = !Object.keys(faites).length; // sinon la durée ne dirait rien
    bilan = {};
    if (F?.puce) gardeGpu({ actif: true });
    cachee = document.visibilityState != 'visible';
    try {
      if ((m.essais || 0) >= 2) {
        // l'appli s'est arrêtée deux fois sur cette page : on la saute, sauf si la précédente a fait pareil
        const i = premiere();
        if (faites[i - 1]?.coupe)
          throw Error(`La conversion s'interrompt à la page ${i + 1}. Essaie avec moins de pages.`);
        faites[i] = { ratee: true, coupe: true };
        await modif(m.id, { essais: 0 }, d => d.put(faites, cle));
      }
      etat[m.id] = { etat: 'conversion', page: premiere() + 1, pages: '…' };
      await modif(m.id, { essais: ((await lit(m.id))?.essais || 0) + 1 });
      encours = m.id;
      P = await pages(await data(m.id + ':src'), m.type);
      if (!m.vignette) await modif(m.id, { vignette: await vignette(P) });
      const litTout = async () => {
        for (let i = 0; i < P.n; i++) {
          if (faites[i]) continue;
          if (!(await lit(m.id))) return false; // supprimé entre-temps
          etat[m.id] = { etat: 'conversion', page: i + 1, pages: P.n };
          let avant = null;
          for (let j = i - 1; j >= 0 && !avant; j--) avant = faites[j].xml;
          faites[i] = await lisPage(P, i, avant);
          await modif(m.id, { essais: 1 }, d => d.put(faites, cle));
          // d'une page à l'autre, la mémoire des fils ne redescend jamais : on les renouvelle
          let reste = false;
          for (let j = i + 1; j < P.n; j++) reste ||= !faites[j];
          if (++compte >= (menage ? 1 : 3) && reste) eteint();
        }
        return true;
      };
      if (!(await litTout())) return;
      // De l'encre mais aucune portée nulle part : le calcul à plusieurs fils, ou sur la puce, est peut-être faux ici.
      const vues = () => Array.from({ length: P.n }, (_, i) => faites[i]?.vu).filter(Boolean),
        rien = () => !Object.values(faites).some(p => p.xml);
      let avant = '';
      if (rien() && (!unFil || puceServie()) && vues().some(v => v.encre > 0.05)) {
        const parPuce = puceServie(),
          filAvant = unFil;
        avant = explique(vues());
        unFil = sansGpu = true;
        eteint();
        for (const i in faites) if (faites[i].vide) delete faites[i];
        if (!(await litTout())) return;
        if (rien()) unFil = filAvant;
        else if (parPuce) {
          // la puce d'abord : si les fils sont aussi en cause, le prochain morceau le montrera
          unFil = filAvant;
          gardeGpu({ choix: { segnet: 'cpu', encoder: 'cpu' } });
          eteint();
        } else
          try {
            localStorage.setItem('pupitre-fils', '1');
          } catch {}
      }
      const L = Array.from({ length: P.n }, (_, i) => faites[i]),
        lues = L.filter(p => p.xml);
      if (!lues.length)
        throw Error(
          L.find(p => p.panne)?.panne ||
            'Aucune portée trouvée dans ce fichier.' +
              (vues().length
                ? ` Diagnostic à envoyer : ${avant && avant + ' / 1 fil : '}${explique(vues())}`
                : ''),
        );
      const relie = async () => (await moteur()).dit({ fin: 1, pages: JSON.stringify(lues.map(p => p.xml)) });
      const r = JSON.parse(
          await relie().catch(e => {
            if (!e.technique) throw e;
            eteint();
            return relie();
          }),
        ),
        ratees = L.flatMap((p, i) => (p.xml ? [] : [i + 1])),
        temps =
          entiere && !cachee
            ? {
                s: Math.round((Date.now() - debut) / 1000),
                gpu: puceServie(),
              }
            : undefined;
      console.info('Temps par modèle', JSON.stringify(bilan));
      await modif(
        m.id,
        { etat: 'pret', suspectes: r.suspectes, pages_ratees: ratees, essais: 0, message: '', temps },
        d => {
          d.put(r.xml, m.id + ':xml');
          d.delete(cle);
        },
      );
    } catch (e) {
      console.error(e);
      if (F?.mort) eteint();
      const ancien = await data(m.id + ':xml');
      await modif(m.id, { etat: ancien ? 'pret' : 'erreur', essais: 0, message: e.message });
      if (ancien && (await lit(m.id)))
        self.PUPITRE?.toast(
          `${m.nom} : la conversion a échoué, l'ancienne partition est gardée. ${e.message}`,
        );
    } finally {
      encours = null;
      if (gpu.actif) gardeGpu({ actif: false });
      P?.fin();
      delete etat[m.id];
    }
  }

  // L'écran reste allumé pendant la conversion. iOS rend ce verrou dès que l'appli passe derrière.
  let veille = null;
  const eveille = async () => {
    try {
      veille = await navigator.wakeLock?.request('screen');
    } catch {}
  };
  document.addEventListener('visibilitychange', () => {
    const vu = document.visibilityState == 'visible';
    if (vu && boucle) eveille();
    if (!vu) cachee = true;
    // une appli fermée en arrière-plan n'est pas une page qui fait planter
    if (encours) modif(encours, { essais: vu ? 1 : 0 }).catch(() => {});
  });

  // Un seul onglet convertit à la fois ; les autres attendent leur tour.
  const seul = f =>
    navigator.locks ? navigator.locks.request('pupitre-conversion', f) : Promise.resolve().then(f);
  const suivant = async () =>
    (await tous()).filter(x => x.etat == 'attente').sort((a, b) => a.ajout - b.ajout)[0];
  // Avant le verrou, dont l'installation a aussi besoin pour changer de version.
  const attendInstalle = async () => void (await window.PUPITRE_INSTALLE?.complet());
  const file = () =>
    (boucle ??= attendInstalle().then(() =>
      seul(async () => {
        try {
          let m = await suivant();
          if (!m) return;
          const inst = window.PUPITRE_INSTALLE;
          if (inst && !(await inst.complet())) return void inst.requis();
          await eveille();
          for (; m; m = await suivant()) {
            await convertit(m);
            self.PUPITRE?.maj();
          }
        } catch (e) {
          console.error(e);
        } finally {
          eteint();
          veille?.release?.();
          veille = null;
          boucle = null; // tout de suite : un ajout fait maintenant doit relancer la file
        }
      }),
    ));

  async function ajoute(nom, dossier, f) {
    const x = nom.split('.').pop().toLowerCase(),
      buf = await f.arrayBuffer();
    if (x == 'zip') return restaure(buf);
    const type = {
      pdf: 'pdf',
      png: 'png',
      jpg: 'jpeg',
      jpeg: 'jpeg',
      heic: 'heic',
      musicxml: 'xml',
      xml: 'xml',
      mxl: 'xml',
    }[x];
    if (!type) throw Error('format non géré. Choisis un PDF, une photo ou un MusicXML.');
    const id = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      n = libre(propre(nom.replace(/\.[^.]+$/, '')), dossier, await tous()),
      src = type != 'xml';
    const m = { id, nom: n, dossier, source: src, type, ajout: Date.now(), etat: src ? 'attente' : 'pret' };
    const inst = window.PUPITRE_INSTALLE;
    // sans le lecteur de PDF, on garde le fichier : la vignette se fera à la conversion
    if (src && (type != 'pdf' || !inst || (await inst.complet()))) {
      const P = await pages(buf, type);
      try {
        m.vignette = await vignette(P);
      } finally {
        P.fin();
      }
    }
    await tx(['meta', 'data', 'dossiers'], 'readwrite', (a, d, b) => {
      a.put(m);
      d.put(buf, id + (src ? ':src' : ':xml'));
      for (const x of lignee(dossier)) b.put(1, x); // le dossier a pu disparaître pendant la lecture
    });
    navigator.storage?.persist?.();
    if (src) file();
  }
  // ---------- Exemples ----------
  // Identifiants fixes : jamais de doublon, même renommés, à deux onglets ou après une restauration.
  const EXEMPLES = [
    { fichier: 'au-clair-de-la-lune', nom: 'Au clair de la lune', niveau: 1 },
    { fichier: 'bach-prelude', nom: 'Prélude en do majeur (Bach)', niveau: 2 },
    { fichier: 'lettre-a-elise', nom: 'Lettre à Élise (Beethoven)', niveau: 3 },
    { fichier: 'maple-leaf-rag', nom: 'Maple Leaf Rag (Joplin)', niveau: 4 },
  ];
  const idExemple = x => 'exemple-' + x.fichier,
    manquants = L => EXEMPLES.filter(x => !L.some(m => m.id == idExemple(x)));
  /** Ajoute les exemples absents. `premiere` : une seule fois, et seulement si la bibliothèque est vide. */
  async function exemples(premiere) {
    const L = await tous();
    let ajoutes = 0;
    if (premiere) {
      try {
        if (localStorage.getItem('pupitre-exemples')) return { ajoutes };
      } catch {
        return { ajoutes }; // sans mémoire, ils reviendraient après chaque suppression
      }
    }
    if (!premiere || !L.length) {
      const choix = await Promise.all(
        manquants(L).map(async x => {
          const r = await fetch(`exemples/${x.fichier}.xml`);
          if (!r.ok) throw Error("Les exemples n'ont pas pu être lus.");
          return { ...x, xml: await r.arrayBuffer() };
        }),
      );
      await tx(['meta', 'data'], 'readwrite', (a, d) => {
        const t = a.getAll();
        t.onsuccess = () => {
          const ici = t.result; // relu ici : un autre onglet a pu ajouter entre-temps
          if (premiere && ici.length) return;
          for (const { fichier, nom, niveau, xml } of choix) {
            const id = idExemple({ fichier });
            if (ici.some(m => m.id == id)) continue;
            const n = libre(nom, '', ici);
            a.put({
              id,
              nom: n,
              dossier: '',
              source: false,
              type: 'xml',
              ajout: Date.now(),
              etat: 'pret',
              niveau,
            });
            d.put(xml, id + ':xml');
            ajoutes++;
          }
        };
      });
    }
    try {
      localStorage.setItem('pupitre-exemples', '1');
    } catch {}
    return { ajoutes };
  }
  const API = async (m, p, q = {}, corps) => {
    if (p == 'exemples') return rep(await exemples(!!q.premiere));
    if (p == 'liste') {
      const L = await tous();
      return rep({
        exemplesManquants: manquants(L).length > 0,
        dossiers: (await doss()).map(String).sort((a, b) => a.localeCompare(b)),
        morceaux: L.map(x => ({ ...x, chemin: x.id, ...etat[x.id] })).sort((a, b) =>
          String(a.nom ?? '').localeCompare(String(b.nom ?? ''), 'fr', { numeric: true }),
        ),
      });
    }
    if (p == 'partition') {
      const d = await data(q.source + ':xml');
      if (!d) throw Error("Cette partition n'est pas encore convertie.");
      return new Response(d);
    }
    if (p == 'infos')
      return (
        await modif(
          q.source,
          Object.fromEntries(
            Object.entries(JSON.parse(corps)).filter(([k]) =>
              ['niveau', 'favori', 'vu', 'mesure', 'progres', 'maitrise'].includes(k),
            ),
          ),
        ),
        rep()
      );
    if (p == 'envoi') {
      API.enCours++; // pas de rechargement automatique pendant un ajout
      try {
        return rep(await ajoute(q.nom, q.dossier || '', corps));
      } finally {
        API.enCours--;
      }
    }
    if (p == 'dossier') {
      const d = (q.parent ? q.parent + '/' : '') + propre(q.nom);
      if ((await doss()).includes(d)) throw Error('Ce dossier existe déjà.');
      await tx(['dossiers'], 'readwrite', s => s.put(1, d));
      return rep();
    }
    if (p == 'reconvertir') {
      if (etat[q.source]) throw Error('Conversion déjà en cours.');
      // des pages gardées viennent d'une conversion inachevée : on ne refait que celles qui ont raté
      const k = q.source + ':pages',
        lues = Object.entries((await data(k)) || {}).filter(([, p]) => p.xml);
      await modif(q.source, { etat: 'attente', essais: 0, message: '' }, d =>
        d.put(Object.fromEntries(lues), k),
      );
      file();
      return rep();
    }
    const x = await lit(q.source);
    if (p == 'deplacer') {
      if (x) {
        const d = q.dossier ?? x.dossier;
        await modif(x.id, { dossier: d, nom: libre(q.nom ? propre(q.nom) : x.nom, d, await tous(), x.id) });
        return rep();
      }
      const s = q.source,
        D = await doss(),
        pa = q.dossier ?? s.split('/').slice(0, -1).join('/'),
        n = (pa ? pa + '/' : '') + (q.nom ? propre(q.nom) : s.split('/').pop());
      if (n == s) return rep();
      if ((pa + '/').startsWith(s + '/')) throw Error('Un dossier ne peut pas aller dans lui-même.');
      if (D.includes(n)) throw Error('Un dossier porte déjà ce nom ici.');
      await tx(['meta', 'dossiers'], 'readwrite', (a, b) => {
        for (const d of D)
          if (dans(d, s)) {
            b.delete(d);
            b.put(1, n + d.slice(s.length));
          }
        // fiches lues dans la transaction, pour ne pas annuler une conversion qui vient de finir
        const r = a.getAll();
        r.onsuccess = () => {
          for (const y of r.result)
            if (dans(y.dossier, s)) a.put({ ...y, dossier: n + y.dossier.slice(s.length) });
        };
      });
      return rep();
    }
    if (p == 'supprimer') {
      const s = q.source;
      await tx(['meta', 'data', 'dossiers'], 'readwrite', (a, b, c) => {
        const efface = id => {
          a.delete(id);
          for (const k of [':src', ':xml', ':pages']) b.delete(id + k);
        };
        if (x) return void efface(x.id);
        const r = a.getAll(),
          t = c.getAllKeys();
        r.onsuccess = () => r.result.filter(y => dans(y.dossier, s)).forEach(y => efface(y.id));
        t.onsuccess = () => t.result.filter(d => dans(d, s)).forEach(d => c.delete(d));
      });
      return rep();
    }
    throw Error('Action inconnue.');
  };
  API.original = async id => {
    const o = document.getElementById('orig'),
      z = o.lastElementChild;
    o.fermer?.();
    let ouvert = true,
      P,
      guet,
      suite = Promise.resolve();
    o.hidden = false;
    o.scrollTop = 0;
    o.fermer = o.firstElementChild.onclick = () => {
      ouvert = false;
      o.hidden = true;
      o.fermer = null;
      guet?.disconnect();
      z.querySelectorAll('canvas').forEach(jette);
      z.replaceChildren();
      suite.finally(() => P?.fin());
    };
    try {
      const m = await lit(id);
      P = await pages(await data(id + ':src'), m.type);
      if (!ouvert) return void P.fin();
      // seules les pages proches de l'écran sont dessinées, les autres rendent leur mémoire
      const montre = async (e, i) => {
        if (!ouvert || !e.proche || e.firstChild) return;
        const c = await P.rend(i, 1400);
        if (!ouvert || !e.proche) return jette(c);
        e.append(c);
        e.style.minHeight = '';
      };
      guet = new IntersectionObserver(
        L => {
          for (const { target: e, isIntersecting } of L) {
            e.proche = isIntersecting;
            if (isIntersecting)
              suite = suite.then(() => montre(e, e.rang)).catch(x => ouvert && console.error(x));
            else if (e.firstChild) {
              e.style.minHeight = e.offsetHeight + 'px';
              jette(e.firstChild);
              e.replaceChildren();
            }
          }
        },
        { root: o, rootMargin: '100% 0px' },
      );
      for (let i = 0; i < P.n; i++) {
        const e = document.createElement('div');
        e.rang = i;
        e.style.minHeight = '120vw';
        z.append(e);
        guet.observe(e);
      }
    } catch (e) {
      if (!ouvert) return;
      o.fermer();
      PUPITRE.toast(e.message);
    }
  };

  // ---------- Sauvegarde ----------
  const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n;
  });
  const crc = u => {
    let c = ~0;
    for (const o of u) c = CRC[(c ^ o) & 255] ^ (c >>> 8);
    return ~c >>> 0;
  };
  // Archive zip sans compression, faite d'un Blob par fichier : un seul fichier en mémoire à la fois.
  function archive() {
    const corps = [],
      table = [];
    let pos = 0;
    const entete = (sig, champs, nom) => {
      const b = new DataView(new ArrayBuffer(champs.reduce((a, [t]) => a + t, 4)));
      b.setUint32(0, sig, true);
      let o = 4;
      for (const [t, v] of champs) {
        t == 2 ? b.setUint16(o, v, true) : b.setUint32(o, v, true);
        o += t;
      }
      return new Blob([b.buffer, nom]);
    };
    return {
      ajoute(chemin, contenu) {
        const u = typeof contenu == 'string' ? new TextEncoder().encode(contenu) : new Uint8Array(contenu),
          nom = new TextEncoder().encode(chemin),
          // version, noms en UTF-8, sans compression, heure et date fixes, somme, tailles, nom, extra
          commun = [
            [2, 20],
            [2, 0x800],
            [2, 0],
            [2, 0],
            [2, 33],
            [4, crc(u)],
            [4, u.length],
            [4, u.length],
            [2, nom.length],
            [2, 0],
          ],
          t = entete(0x04034b50, commun, nom);
        table.push(entete(0x02014b50, [[2, 20], ...commun, [2, 0], [2, 0], [2, 0], [4, 0], [4, pos]], nom));
        corps.push(t, new Blob([u]));
        pos += t.size + u.length;
        if (pos > 4e9) throw Error('La bibliothèque est trop grosse pour une seule sauvegarde.');
      },
      fin() {
        const n = table.length,
          t = table.reduce((a, b) => a + b.size, 0);
        const pied = entete(
          0x06054b50,
          [
            [2, 0],
            [2, 0],
            [2, n],
            [2, n],
            [4, t],
            [4, pos],
            [2, 0],
          ],
          '',
        );
        return new Blob([...corps, ...table, pied], { type: 'application/zip' });
      },
    };
  }
  API.sauve = async () => {
    const z = archive(),
      L = await tous();
    z.ajoute('pupitre.json', JSON.stringify({ v: 1, meta: L, dossiers: await doss() }));
    for (const m of L)
      for (const k of ['src', 'xml']) {
        const d = await data(m.id + ':' + k);
        if (d) z.ajoute(`data/${m.id}.${k}`, d);
      }
    return new File([z.fin()], `Pupitre ${new Date().toLocaleDateString('fr-CA')}.zip`, {
      type: 'application/zip',
    });
  };
  const chemin = d =>
    typeof d == 'string'
      ? d
          .split('/')
          .map(x => x.trim())
          .filter(Boolean)
          .join('/')
      : '';
  // Rend une fiche sûre à partir de ce que contient la sauvegarde, ou null si elle est inutilisable.
  function fiche(m, src, xml) {
    if (!m || typeof m.id != 'string' || !/^[\w-]{1,60}$/.test(m.id) || !(src || xml)) return null;
    let nom = 'Sans titre';
    try {
      nom = propre(m.nom);
    } catch {}
    const f = { id: m.id, nom, dossier: chemin(m.dossier), source: src, ajout: +m.ajout || Date.now() };
    f.type = !src ? 'xml' : ['pdf', 'png', 'jpeg', 'heic'].includes(m.type) ? m.type : 'pdf';
    f.etat = xml ? 'pret' : m.etat == 'erreur' ? 'erreur' : 'attente';
    f.message = typeof m.message == 'string' ? m.message : '';
    if (/^data:image\/[\w+]+;base64,[\w+/=]+$/.test(m.vignette)) f.vignette = m.vignette;
    for (const k of ['niveau', 'vu', 'mesure', 'progres']) if (Number.isFinite(m[k])) f[k] = m[k];
    if (m.favori) f.favori = true;
    if (m.maitrise && typeof m.maitrise == 'object') f.maitrise = m.maitrise;
    for (const k of ['suspectes', 'pages_ratees'])
      if (Array.isArray(m[k])) f[k] = m[k].filter(Number.isFinite);
    return f;
  }
  async function restaure(buf) {
    const z = await JSZip.loadAsync(buf).catch(() => null),
      j = z?.file('pupitre.json');
    if (!j) throw Error("ce fichier zip n'est pas une sauvegarde de Pupitre.");
    let s;
    try {
      s = JSON.parse(await j.async('string'));
    } catch {}
    if (!Array.isArray(s?.meta)) throw Error('cette sauvegarde est abîmée.');
    const dossiers = new Set((Array.isArray(s.dossiers) ? s.dossiers : []).map(chemin).flatMap(lignee));
    let ajoutees = 0,
      deja = 0,
      illisibles = 0;
    for (const brute of s.meta) {
      const zs = z.file(`data/${brute?.id}.src`),
        zx = z.file(`data/${brute?.id}.xml`),
        m = fiche(brute, !!zs, !!zx);
      if (!m) {
        illisibles++;
        continue;
      }
      // ce qui est sur l'appareil est plus récent : on n'y touche pas, sauf si la partition y manque
      const ici = await lit(m.id);
      if (ici && (!zx || (await data(m.id + ':xml')))) {
        deja++;
        continue;
      }
      let src, xml;
      try {
        src = await zs?.async('arraybuffer');
        xml = await zx?.async('arraybuffer');
      } catch {
        illisibles++;
        continue;
      }
      if (ici) Object.assign(m, ici, { etat: 'pret', message: '', suspectes: m.suspectes });
      await tx(['meta', 'data'], 'readwrite', (a, d) => {
        a.put(m);
        if (src) d.put(src, m.id + ':src');
        if (xml) d.put(xml, m.id + ':xml');
      });
      lignee(m.dossier).forEach(d => dossiers.add(d));
      ici ? deja++ : ajoutees++;
    }
    await tx(['dossiers'], 'readwrite', d => {
      for (const k of dossiers) d.put(1, k);
    });
    file();
    const pl = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
    let message = `Bibliothèque restaurée : ${pl(ajoutees, 'partition')} ${ajoutees > 1 ? 'ajoutées' : 'ajoutée'}`;
    if (deja) message += `, ${pl(deja, 'déjà présente')}`;
    if (illisibles) message += `, ${pl(illisibles, 'illisible')}`;
    return { message: message + '.' };
  }
  window.API = API;
  API.file = file;
  // Tout ce qu'il faut pour refaire la panne ailleurs : page, zones reconnues, journal, essais des fonctions d'image.
  API.diagnostic = async id => {
    const p = await data(id + ':pages');
    if (!p) return null;
    const j = { appareil: navigator.userAgent, coeurs: navigator.hardwareConcurrency, gpu, pages: p };
    return new File([JSON.stringify(j)], 'diagnostic-pupitre.txt', { type: 'text/plain' });
  };
  API.enCours = 0;
  API.puce = {
    possible: !!navigator.gpu && 'Suspending' in WebAssembly,
    voulue: puceVoulue,
    /** L'allumer refait l'essai de l'appareil à neuf. Sert dès le morceau suivant. */
    regle(oui) {
      try {
        localStorage.setItem('pupitre-puce', oui ? '1' : '0');
      } catch {}
      if (oui) {
        gardeGpu({ choix: {}, pannes: 0, arrets: 0 });
        window.PUPITRE_INSTALLE?.prendGpu();
      }
    },
  };
}
