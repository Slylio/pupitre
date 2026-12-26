'use strict';
// Installation : écran d'accueil iOS, téléchargement unique, mode hors ligne.
(async () => {
  const { toast, el } = PUPITRE,
    I = document.getElementById('inst'),
    dit = (...c) => {
      I.replaceChildren(el('div', {}, el('img', { src: 'icone-180.png', alt: '' }), ...c));
      I.hidden = false;
    };
  // derrière cet écran, ni Tab ni VoiceOver ne doivent atteindre la bibliothèque
  I.setAttribute('role', 'dialog');
  I.setAttribute('aria-modal', 'true');
  new MutationObserver(() => {
    for (const id of ['bib', 'jeu']) document.getElementById(id).inert = !I.hidden;
    if (!I.hidden) I.querySelector('button')?.focus({ preventScroll: true });
  }).observe(I, { attributes: true, attributeFilter: ['hidden'] });
  const ios =
      /iPad|iPhone/.test(navigator.userAgent) ||
      (navigator.platform == 'MacIntel' && navigator.maxTouchPoints > 1),
    app = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  // Point d'entrée pour stock.js : sait si le convertisseur est là, et rouvre l'écran de téléchargement.
  // Le contrôle a lieu plus bas ; s'il est impossible, on laisse la conversion passer par le réseau.
  let controle,
    propose,
    gpuPret = () => false,
    completeGpu = () => {},
    enTelechargement = false;
  const verifie = new Promise(ok => (controle = ok));
  window.PUPITRE_INSTALLE = {
    complet: () => verifie.then(v => !v || v()),
    gpu: () => verifie.then(() => gpuPret()), // les fichiers de la puce graphique sont-ils là ?
    prendGpu: () => verifie.then(() => completeGpu()), // réglage allumé : on va chercher ce qu'il faut
    requis: () => verifie.then(() => propose?.()),
  };
  const lire = k => {
      try {
        return localStorage.getItem(k);
      } catch {
        return null;
      }
    },
    ecr = (k, v) => {
      try {
        localStorage.setItem(k, v);
      } catch {}
    };
  document.getElementById('sauve').onclick = async () => {
    toast('Préparation de la sauvegarde…');
    try {
      const f = await API.sauve(),
        b = el('button', {
          className: 'b p partage',
          textContent: 'Enregistrer le fichier',
          onclick: async () => {
            try {
              if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f] });
              else {
                const u = URL.createObjectURL(f);
                el('a', { href: u, download: f.name }).click();
                setTimeout(() => URL.revokeObjectURL(u), 60000);
              }
              document.getElementById('dlg').close();
            } catch (e) {
              if (e.name != 'AbortError') toast("L'enregistrement a échoué.");
            }
          },
        });
      PUPITRE.boite(
        'Sauvegarde prête',
        'Fermer',
        el('p', {
          textContent:
            'Enregistre-la dans Fichiers. Pour la restaurer, touche « Ajouter un PDF » et choisis ce fichier zip.',
        }),
        b,
      );
    } catch (e) {
      toast(e.message);
    }
  };
  if (!('serviceWorker' in navigator)) {
    toast('Ouvre cette page dans Safari.');
    controle();
    return;
  }
  if (ios && !app && !lire('pupitre-navigateur')) {
    const li = h => {
      const e = el('li');
      e.innerHTML = h;
      return e;
    };
    dit(
      el('h1', {
        textContent: `Installe Pupitre sur ton ${/iPhone/.test(navigator.userAgent) ? 'iPhone' : 'iPad'}`,
      }),
      el(
        'ol',
        {},
        li(
          'Touche <b>Partager</b> <svg viewBox="0 0 24 24"><path d="M12 15V3M8 7l4-4 4 4M6 11H5v10h14V11h-1"/></svg> dans Safari.',
        ),
        li('Choisis <b>Sur l’écran d’accueil</b>, puis <b>Ajouter</b>.'),
        li('Ouvre Pupitre depuis son icône. C’est là que la suite se télécharge.'),
      ),
      el('p', {
        textContent:
          "Dans Safari, la bibliothèque est séparée : les partitions ajoutées ici n'apparaîtront pas dans l'appli installée. Pour les y retrouver, il faudra passer par une sauvegarde.",
      }),
      el('button', {
        className: 'b s',
        textContent: 'Continuer dans Safari',
        onclick: () => {
          ecr('pupitre-navigateur', '1');
          location.reload();
        },
      }),
    );
    controle();
    return;
  }
  // Nouvelle version reçue : on recharge dès que rien n'est en cours.
  const recharge = async () => {
    const L = (await navigator.locks?.query())?.held ?? [],
      occupe =
        enTelechargement ||
        API.enCours > 0 ||
        L.some(v => v.name == 'pupitre-conversion') ||
        document.getElementById('bib').hidden ||
        document.querySelector('dialog[open]');
    if (occupe) setTimeout(recharge, 2000);
    else location.reload();
  };
  if (navigator.serviceWorker.controller)
    navigator.serviceWorker.addEventListener('controllerchange', recharge, { once: true });
  try {
    const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
    // une appli iPad revient souvent d'arrière-plan sans se relancer : on cherche aussi à ce moment-là
    let vu = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState != 'visible' || Date.now() - vu < 600000) return;
      vu = Date.now();
      reg.update().catch(() => {});
    });
  } catch (e) {
    console.error(e);
    toast("Le mode hors ligne n'a pas pu s'activer. Vérifie ta connexion, puis relance Pupitre.");
    controle();
    API.file();
    return;
  }
  await navigator.serviceWorker.ready;
  caches.keys().then(L => {
    const v = L.find(n => n.startsWith('pupitre-') && n != 'pupitre-lourd');
    if (v) document.getElementById('version').textContent = 'Version ' + v.slice(8, 14);
  });
  if (!navigator.serviceWorker.controller || !crossOriginIsolated) {
    // recharge pour activer le calcul sur plusieurs cœurs ; sans cela tout marche, en plus lent
    let n;
    try {
      n = +sessionStorage.getItem('r') || 0;
      sessionStorage.setItem('r', n + 1);
    } catch {
      n = 2; // sans compteur, on ne risque pas de recharger sans fin
    }
    if (n < 2) {
      if (!navigator.serviceWorker.controller)
        await new Promise(r => {
          navigator.serviceWorker.addEventListener('controllerchange', r, { once: true });
          setTimeout(r, 1500);
        });
      location.reload();
      return;
    }
  }
  try {
    sessionStorage.removeItem('r');
  } catch {}

  // ---------- Fichiers lourds ----------
  // Chaque fichier est rangé avec son empreinte, à côté de l'ancienne version. « actif.json » dit au
  // service worker quel lot servir : il ne change qu'une fois tout le nouveau lot reçu.
  const ACTIF = new URL('actif.json', document.baseURI).href,
    C = await caches.open('pupitre-lourd'),
    adresse = u => new URL(u, document.baseURI).href;
  let L, Lgpu;
  try {
    const tout = (await (await fetch('fichiers.json')).json()).fichiers;
    L = tout.filter(f => !f.gpu);
    Lgpu = tout.filter(f => f.gpu); // 18 Mo, seulement pour les appareils dont la puce peut servir
  } catch (e) {
    console.error(e);
    controle();
    API.file();
    return;
  }
  const range = f => adresse(f.u) + '?h=' + f.h;
  let actif = await (await C.match(ACTIF))?.json();
  const ancienne = actif,
    manque = [],
    manqueGpu = [];
  for (const f of Lgpu) if (!(await C.match(range(f)))) manqueGpu.push(f);
  gpuPret = () => Lgpu.length > 0 && Lgpu.every(f => actif?.[adresse(f.u)] == f.h);
  const puce = async () => {
    if (!API.puce?.voulue() || !('Suspending' in WebAssembly)) return false; // la variante employée en a besoin (voir gpu-fil.js)
    try {
      const a = await Promise.race([
        navigator.gpu?.requestAdapter(),
        new Promise(ok => setTimeout(ok, 3000)), // certains pilotes ne répondent jamais
      ]);
      return !!a && !(a.info?.isFallbackAdapter ?? a.isFallbackAdapter);
    } catch {
      return false;
    }
  };
  for (const f of L) {
    if (await C.match(range(f))) continue;
    // fichiers reçus par une version plus ancienne, rangés sans empreinte dans l'adresse
    const vieux = await C.match(adresse(f.u));
    if (vieux?.headers.get('X-Empreinte') == f.h) {
      await C.put(range(f), vieux);
      await C.delete(adresse(f.u));
    } else manque.push(f);
  }
  // première installation : tout vient d'un coup, sous la même barre de progression
  if (!actif && manqueGpu.length && (await puce())) manque.push(...manqueGpu.splice(0));
  const bascule = async () => {
    const lot = Object.fromEntries((manqueGpu.length ? L : [...L, ...Lgpu]).map(f => [adresse(f.u), f.h]));
    const va = async () => {
      await C.put(ACTIF, new Response(JSON.stringify(lot)));
      actif = lot;
      const garde = new Set([ACTIF, ...L.map(range), ...Lgpu.map(range)]);
      for (const r of await C.keys()) if (!garde.has(r.url)) await C.delete(r);
    };
    // jamais pendant une conversion, qui lit ses modèles au fur et à mesure
    await (navigator.locks ? navigator.locks.request('pupitre-conversion', va) : va());
  };
  const somme = L => L.reduce((a, f) => a + f.t, 0),
    Mo = x => Math.max(1, Math.round(x / 1e6));
  const verifieEmpreinte = async (f, B) => {
    const h = await crypto.subtle.digest('SHA-256', await new Blob([f.u + '\0', B]).arrayBuffer());
    const x = Array.from(new Uint8Array(h), o => o.toString(16).padStart(2, '0')).join('');
    if (x.slice(0, 12) != f.h) throw Object.assign(Error('empreinte fausse : ' + f.u), { abime: true });
  };
  async function recoit(f, avance) {
    const coupe = new AbortController();
    let guet;
    const patiente = () => {
      clearTimeout(guet);
      guet = setTimeout(() => coupe.abort(), 30000); // plus rien ne vient : on n'attend pas sans fin
    };
    patiente();
    const r = await fetch(f.u + '?h=' + f.h, { cache: 'no-store', signal: coupe.signal });
    if (!r.ok) throw Error('fichier ' + f.u + ' introuvable (' + r.status + ')');
    const R = r.body.getReader(),
      P = [];
    for (;;) {
      const { done, value } = await R.read();
      if (done) break;
      patiente();
      P.push(value);
      avance(value.length);
    }
    clearTimeout(guet);
    const B = new Blob(P);
    await verifieEmpreinte(f, B);
    const type = r.headers.get('Content-Type') || 'application/octet-stream';
    await C.put(range(f), new Response(B, { headers: { 'X-Empreinte': f.h, 'Content-Type': type } }));
  }

  // Ce qui change dans la version, dit une seule fois, et jamais à la toute première installation.
  const annonce = async maj => {
    try {
      const N = await (await fetch('nouveautes.json')).json();
      if (maj && lire('pupitre-nouveautes') != N.id) {
        // ni pendant un morceau, ni par-dessus une autre fenêtre
        while (!I.hidden || document.getElementById('bib').hidden || document.querySelector('dialog[open]'))
          await new Promise(ok => setTimeout(ok, 1000));
        PUPITRE.boite(
          'Pupitre est à jour',
          'Compris',
          el('ul', { id: 'nouv' }, ...N.points.map(p => el('li', { textContent: p }))),
        );
      }
      ecr('pupitre-nouveautes', N.id);
    } catch (e) {
      console.error(e);
    }
  };
  // Petite mise à jour : sans écran ni question. En cas d'échec, l'ancienne version sert encore.
  const majDiscrete = async () => {
    enTelechargement = true;
    try {
      while (manque.length) {
        await recoit(manque[0], () => {});
        manque.shift();
      }
      await bascule();
      annonce(true);
    } catch (e) {
      console.error(e);
    }
    enTelechargement = false;
  };
  // Appareil déjà installé : les fichiers de la puce viennent sans bruit, et servent dès le morceau suivant.
  completeGpu = async () => {
    const reseau = navigator.connection;
    if (!manqueGpu.length || enTelechargement || reseau?.saveData || reseau?.type == 'cellular') return;
    if (!(await puce())) return;
    enTelechargement = true;
    try {
      while (manqueGpu.length) {
        await recoit(manqueGpu[0], () => {});
        manqueGpu.shift();
      }
      await bascule();
    } catch (e) {
      console.error(e); // sans eux, tout marche en wasm
    }
    enTelechargement = false;
  };
  const telecharge = async () => {
    if (enTelechargement) return;
    enTelechargement = true;
    const b = el('span', { className: 'bar' }, el('i')),
      t = el('p'),
      h = el('h1', { textContent: actif ? 'Mise à jour de Pupitre' : 'Préparation de Pupitre' }),
      tot = somme(L) + (manque.some(f => f.gpu) ? somme(Lgpu) : 0);
    dit(
      h,
      el('p', {
        textContent: actif
          ? 'Quelques secondes. Tes partitions ne bougent pas.'
          : 'Une seule fois. Garde cet écran ouvert ; ensuite, l’appli marche sans internet.',
      }),
      b,
      t,
    );
    let fait = tot - somme(manque),
      v;
    const montre = () => {
        b.firstChild.style.width = (100 * fait) / tot + '%';
        t.textContent = `${Mo(fait)} Mo sur ${Mo(tot)} Mo`;
      },
      eveille = async () => {
        try {
          if (document.visibilityState == 'visible') v = await navigator.wakeLock?.request('screen');
        } catch {}
      };
    montre();
    await eveille();
    document.addEventListener('visibilitychange', eveille);
    try {
      navigator.storage?.persist?.();
      while (manque.length) {
        await recoit(manque[0], n => {
          fait += n;
          montre();
        });
        manque.shift();
      }
      const maj = !!actif;
      await bascule(); // attend la fin d'une conversion en cours
      I.hidden = true;
      if (!maj) toast('Pupitre est prêt.');
      annonce(maj);
      API.file();
    } catch (e) {
      console.error(e);
      h.textContent = 'Téléchargement interrompu';
      t.textContent = /quota/i.test(e.name + e.message)
        ? "Il n'y a pas assez de place sur l'appareil."
        : e.abime
          ? "Un fichier reçu n'est pas le bon. Réessaie dans quelques minutes."
          : 'Vérifie ta connexion. Ce qui est déjà reçu est gardé.';
      I.firstChild.append(
        el('button', { className: 'b', textContent: 'Reprendre', onclick: telecharge }),
        el('button', { className: 'b s', textContent: 'Plus tard', onclick: () => (I.hidden = true) }),
      );
    }
    enTelechargement = false;
    document.removeEventListener('visibilitychange', eveille);
    v?.release?.();
  };
  propose = () => {
    if (enTelechargement) return void (I.hidden = false);
    dit(
      el('h1', { textContent: actif ? 'Mise à jour de Pupitre' : 'Encore une étape' }),
      el('p', {
        textContent: `Pupitre télécharge de quoi lire tes PDF directement sur l'appareil : ${Mo(somme(manque))} Mo, une seule fois. Préfère le Wi-Fi.`,
      }),
      el('button', { className: 'b', textContent: 'Télécharger', onclick: telecharge }),
      el('button', { className: 'b s', textContent: 'Plus tard', onclick: () => (I.hidden = true) }),
    );
  };
  const recus = manqueGpu.length ? L : [...L, ...Lgpu];
  if (!manque.length && (!actif || recus.some(f => actif[adresse(f.u)] != f.h)))
    await bascule().catch(e => console.error(e));
  controle(() => !!actif);
  if (!manque.length) annonce(!!ancienne);
  else if (actif && somme(manque) < 5e6) await majDiscrete();
  else propose();
  if (actif) API.file(); // l'ancien lot reste utilisable en attendant le nouveau
  if (actif && !manque.length) completeGpu();
})();
