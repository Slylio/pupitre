"""Écrit les quatre morceaux d'exemple dans site/exemples/.

    pip install lilypond
    git clone --depth 1 https://github.com/MutopiaProject/MutopiaProject.git
    python outils/exemples.py MutopiaProject chemin/vers/bin/lilypond

« Au clair de la lune » est arrangé ici. Les trois autres viennent du projet Mutopia, fichiers placés dans
le domaine public (CC0) par leurs copistes : LilyPond lit la source et dit chaque note, ce programme en fait
un MusicXML à deux portées. Doigtés, nuances et liaisons d'expression ne sont pas repris.
"""

import pathlib
import re
import subprocess
import sys
import tempfile
from fractions import Fraction as F
from xml.sax.saxutils import escape

ICI = pathlib.Path(__file__).resolve().parent
SORTIE = ICI.parent / "site/exemples"
DIVISIONS = 48  # par noire : tombe juste pour les triples croches et les triolets
TYPES = {0: "whole", 1: "half", 2: "quarter", 3: "eighth", 4: "16th", 5: "32nd"}

# Relève chaque note, silence et liaison de tenue : voix, instant, hauteur, durée, clé.
RELEVE = r"""
#(define (releve ctx)
  (define (dit nom ev)
    (let ((m (ly:context-current-moment ctx)) (d (ly:event-property ev 'duration))
          (p (ly:event-property ev 'pitch)) (st (ly:context-find ctx 'Staff)))
      (format #t "@@~a|~a|~a|~a|~a|~a|~a\n" nom (object-address ctx) (ly:moment-main m) (ly:moment-grace m)
        (if (ly:pitch? p) (list (ly:pitch-octave p) (ly:pitch-notename p) (ly:pitch-alteration p)) '-)
        (if (ly:duration? d) (list (ly:duration-log d) (ly:duration-dot-count d) (ly:duration-scale d)) '-)
        (ly:context-property st 'clefGlyph))))
  (make-engraver (listeners
    ((note-event e ev) (dit "note" ev)) ((rest-event e ev) (dit "rest" ev))
    ((multi-measure-rest-event e ev) (dit "rest" ev)) ((tie-event e ev) (dit "tie" ev)))))
\layout { \context { \Voice \consists #releve } }
"""


class Accord:
    """Des notes jouées ensemble par une voix, ou un silence (aucune hauteur)."""

    def __init__(self, debut, ecrit, cle, ornement=False):
        self.debut, self.ecrit, self.cle, self.ornement = debut, ecrit, cle, ornement
        log, points, echelle = ecrit
        self.duree = 0 if ornement else F(1, 2**log) * (2 - F(1, 2**points)) * echelle
        self.hauteurs, self.tenue, self.suite = [], False, set()
        self.tenues = set()  # hauteurs liées à l'accord suivant


def lit(source: str, lilypond: str) -> list[list[Accord]]:
    """Voix du morceau, dans l'ordre où LilyPond les crée."""
    with tempfile.TemporaryDirectory() as t:
        t = pathlib.Path(t)
        (t / "releve.ily").write_text(RELEVE)
        (t / "m.ly").write_text(source, encoding="utf-8")
        commande = [lilypond, "--loglevel=ERROR", f"-dinclude-settings={t}/releve.ily", "-dbackend=svg"]
        r = subprocess.run([*commande, "-o", t / "m", t / "m.ly"], capture_output=True, text=True, check=True)
    voix = {}
    for ligne in r.stdout.splitlines():
        if not ligne.startswith("@@"):
            continue
        quoi, v, instant, avant, hauteur, duree, cle = ligne[2:].split("|")
        liste = voix.setdefault(v, [])
        if quoi == "tie":
            liste[-1].tenue = True
            continue
        log, points, echelle = duree.strip("()").split()
        ecrit, place = (int(log), int(points), F(echelle)), (F(instant), F(avant))
        if quoi == "rest" or not liste or liste[-1].place != place or not liste[-1].hauteurs:
            liste.append(Accord(F(instant), ecrit, cle[-1], avant != "0"))
            liste[-1].place = place
        if quoi == "note":
            octave, degre, alteration = hauteur.strip("()").split()
            liste[-1].hauteurs.append((int(octave) + 4, int(degre), int(F(alteration) * 2)))
    return list(voix.values())


def ecrite(texte: str, cle: str) -> list[Accord]:
    """Voix écrite en clair : « C4q » noire, « D3h » blanche, « G3w » ronde."""
    voix, t = [], F(0)
    for x in texte.replace("|", " ").split():
        a = Accord(t, ({"w": 0, "h": 1, "q": 2}[x[2]], 0, F(1)), cle)
        a.hauteurs.append((int(x[1]), "CDEFGAB".index(x[0]), 0))
        voix.append(a)
        t += a.duree
    return voix


def lie(voix):
    """Une tenue ne relie que les hauteurs communes aux deux accords."""
    vraies = [a for a in voix if not a.ornement]
    for a, b in zip(vraies, vraies[1:], strict=False):
        if a.tenue:
            a.tenues = set(a.hauteurs) & set(b.hauteurs)
            b.suite = a.tenues
            assert a.tenues, a.debut


def ligatures(accords, debut, chiffrage):
    """Barres reliant croches et plus courtes : par temps, ou toute la mesure à 3/8."""
    court = any(a.ecrit[0] > 4 or a.ecrit[2] != 1 for a in accords)
    pas = F(1, 4) if chiffrage[1] == 4 else F(1, 8) if court else F(3, 8)
    groupes, avant = [], None
    for a in accords:
        k = (a.debut - debut) // pas if not a.ornement else ("ornement", a.debut)
        if not a.hauteurs or a.ecrit[0] < 3:
            avant = None
            continue
        if k != avant:
            groupes.append([])
        groupes[-1].append(a)
        avant = k
    barres = {}
    for g in groupes:
        for niveau in range(1, 4 if len(g) > 1 else 1):
            dedans = [a.ecrit[0] - 2 >= niveau for a in g]
            for i, a in enumerate(g):
                if not dedans[i]:
                    continue
                gauche, droite = i > 0 and dedans[i - 1], i + 1 < len(g) and dedans[i + 1]
                etat = {(0, 1): "begin", (1, 1): "continue", (1, 0): "end"}.get((gauche, droite))
                etat = etat or ("backward hook" if i else "forward hook")
                barres.setdefault(id(a), []).append(f'<beam number="{niveau}">{etat}</beam>')
    return barres


def triolets(accords):
    """Première et dernière note de chaque triolet."""
    L = [a for a in accords if a.ecrit[2] == F(2, 3)]
    return {id(a): ("start", None, "stop")[i % 3] for i, a in enumerate(L)}


def note(a, portee, voix, seule, barres, triolet):
    log, points, echelle = a.ecrit
    x = []
    duree = "" if a.ornement else f"<duration>{int(a.duree * 4 * DIVISIONS)}</duration>"
    forme = f"<voice>{voix}</voice><type>{TYPES[log]}</type>" + "<dot/>" * points
    if echelle != 1:
        forme += "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>"
    if a.hauteurs and not seule and log:
        forme += f"<stem>{'up' if voix % 4 == 1 else 'down'}</stem>"
    forme += f"<staff>{portee}</staff>"
    if not a.hauteurs:
        return f"<note><rest/>{duree}{forme}</note>"
    for i, h in enumerate(sorted(a.hauteurs, key=lambda h: (h[0] * 7 + h[1], h[2]))):
        octave, degre, alteration = h
        tenues = [t for t, oui in (("stop", h in a.suite), ("start", h in a.tenues)) if oui]
        signes = "".join(f'<tied type="{t}"/>' for t in tenues)
        if not i and triolet.get(id(a)):
            signes += f'<tuplet type="{triolet[id(a)]}" bracket="no"/>'
        x.append(
            "<note>"
            + ("<grace/>" if a.ornement else "")
            + ("<chord/>" if i else "")
            + f"<pitch><step>{'CDEFGAB'[degre]}</step>"
            + (f"<alter>{alteration}</alter>" if alteration else "")
            + f"<octave>{octave}</octave></pitch>{duree}"
            + "".join(f'<tie type="{t}"/>' for t in tenues)
            + forme
            + ("" if i else "".join(barres.get(id(a), [])))
            + (f"<notations>{signes}</notations>" if signes else "")
            + "</note>"
        )
    return "".join(x)


def cle_xml(lettre, portee):
    return f'<clef number="{portee}"><sign>{lettre}</sign><line>{2 if lettre == "G" else 4}</line></clef>'


def partition(m, droite, gauche) -> str:
    """`droite`, `gauche` : voix de chaque main. `mesures` : longueurs différentes du chiffrage."""
    mains = [(1, droite), (2, gauche)]
    for _, L in mains:
        for v in L:
            lie(v)
    temps, unite = m["chiffrage"]
    fin = max(a.debut + a.duree for _, L in mains for v in L for a in v)
    t, i, corps, cles, ecrits = F(0), 0, [], {}, 0
    levee = 0 if m.get("mesures", {}).get(0) else 1
    while t < fin:
        longueur = min(m.get("mesures", {}).get(i, F(temps, unite)), fin - t)
        tete = [f"<divisions>{DIVISIONS}</divisions>"] if i == 0 else []
        if i in m["armures"]:
            tete.append(f"<key><fifths>{m['armures'][i]}</fifths></key>")
        if i == 0:
            tete.append(f"<time><beats>{temps}</beats><beat-type>{unite}</beat-type></time><staves>2</staves>")
            for p, L in mains:
                cles[p] = L[0][0].cle
                tete.append(cle_xml(cles[p], p))
        gauches, droites = m.get("debuts", {}).get(i, ""), m.get("fins", {}).get(i, "")
        if t + longueur == fin and not droites:
            droites = "<bar-style>light-heavy</bar-style>"
        x = f'<barline location="left">{gauches}</barline>' if gauches else ""
        x += f"<attributes>{''.join(tete)}</attributes>" if tete else ""
        if i == 0:
            x += (
                f'<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit>'
                f"<per-minute>{m['tempo']}</per-minute></metronome></direction-type><staff>1</staff>"
                f'<sound tempo="{m["tempo"]}"/></direction>'
            )
        premiere = True
        for p, L in mains:
            for rang, v in enumerate(L):
                ici = [a for a in v if t <= a.debut < t + longueur]
                assert sum(a.duree for a in ici) == longueur, (m["titre"], i, p, rang)
                if not premiere:
                    x += f"<backup><duration>{int(longueur * 4 * DIVISIONS)}</duration></backup>"
                premiere = False
                barres, triolet = ligatures(ici, t, m["chiffrage"]), triolets(ici)
                for a in ici:
                    if a.cle != cles[p]:
                        cles[p] = a.cle
                        x += f"<attributes>{cle_xml(a.cle, p)}</attributes>"
                    x += note(a, p, p * 4 - 3 + rang, len(L) == 1, barres, triolet)
                    ecrits += 1
        x += f'<barline location="right">{droites}</barline>' if droites else ""
        partielle = ' implicit="yes"' if i == 0 and not levee else ""
        corps.append(f'<measure number="{i + levee}"{partielle}>{x}</measure>')
        t += longueur
        i += 1
    assert ecrits == sum(len(v) for _, L in mains for v in L)
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="3.1">'
        f"<work><work-title>{escape(m['titre'])}</work-title></work><identification>"
        f'<creator type="composer">{escape(m["auteur"])}</creator><rights>{escape(m["droits"])}</rights>'
        f"<encoding><software>Pupitre, outils/exemples.py</software></encoding>"
        f"<source>{escape(m['source'])}</source></identification>"
        '<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">\n'
        + "\n".join(corps)
        + "\n</part></score-partwise>\n"
    )


AVANT = '<repeat direction="forward"/>'
ARRIERE = '<repeat direction="backward"/>'


def reprises(*blocs):
    """Un bloc (a, b) : mesures a à b, répétées, avec b et b + 1 pour première et seconde fin."""
    debuts, fins = {}, {}
    for a, b in blocs:
        if a:
            debuts[a] = AVANT
        debuts[b] = '<ending number="1" type="start"/>'
        fins[b] = '<ending number="1" type="stop"/>' + ARRIERE
        debuts[b + 1] = '<ending number="2" type="start"/>'
        fins[b + 1] = '<ending number="2" type="stop"/>'
    return {"debuts": debuts, "fins": fins}


CC0 = "Domaine public (CC0 1.0)"
MUTOPIA = [
    {
        "fichier": "bach-prelude",
        "ly": "BachJS/BWV846/wtk1-prelude1/wtk1-prelude1.ly",
        "titre": "Prélude en do majeur, BWV 846",
        "auteur": "Johann Sebastian Bach",
        "chiffrage": (4, 4),
        "armures": {0: 0},
        "tempo": 60,
    },
    {
        "fichier": "lettre-a-elise",
        "ly": "BeethovenLv/WoO59/fur_Elise_WoO59/fur_Elise_WoO59.ly",
        "titre": "Lettre à Élise, WoO 59",
        "auteur": "Ludwig van Beethoven",
        "chiffrage": (3, 8),
        "armures": {0: 0},
        "tempo": 72,
        "mesures": {0: F(1, 8), 8: F(2, 8)},
        **reprises((0, 8), (10, 23)),
    },
    {
        "fichier": "maple-leaf-rag",
        "ly": "JoplinS/maple/maple.ly",
        "titre": "Maple Leaf Rag",
        "auteur": "Scott Joplin",
        "chiffrage": (2, 4),
        "armures": {0: -4, 51: -5, 68: -4},
        "tempo": 100,
        "mesures": {0: F(1, 8)},
        **reprises((1, 16), (18, 33), (51, 66), (68, 83)),
    },
]
LUNE = {
    "titre": "Au clair de la lune",
    "auteur": "Air traditionnel",
    "droits": "Air du domaine public. Arrangement : Pupitre, CC0 1.0",
    "source": "Arrangement écrit pour Pupitre",
    "chiffrage": (4, 4),
    "armures": {0: 0},
    "tempo": 84,
}
AIR = "C4q C4q C4q D4q | E4h D4h | C4q E4q D4q D4q | C4w |"
MILIEU = "D4q D4q D4q D4q | A3h A3h | D4q C4q B3q A3q | G3w |"
BASSE_AIR = "C3h E3h | G3h F3h | E3h G3h | C3w |"
BASSE_MILIEU = "G3w | F3w | D3h F3h | D3w |"


def main(mutopia: str, lilypond: str) -> None:
    SORTIE.mkdir(exist_ok=True)

    def ecris(nom, xml):
        (SORTIE / f"{nom}.xml").write_text(xml, encoding="utf-8")
        print(nom, len(xml) // 1000, "Ko")

    air = ecrite(AIR * 2 + MILIEU + AIR, "G"), ecrite(BASSE_AIR * 2 + BASSE_MILIEU + BASSE_AIR, "F")
    ecris("au-clair-de-la-lune", partition(LUNE, [air[0]], [air[1]]))
    for m in MUTOPIA:
        source = (pathlib.Path(mutopia) / "ftp" / m["ly"]).read_text(encoding="utf-8")
        if not re.search(r'license\s*=\s*"CC0-1\.0"', source):
            sys.exit(f"{m['ly']} : licence inattendue.")
        copiste, reference = (
            re.search(rf'^\s*{k}\s*=\s*"(.*?)"', source, re.M)[1] for k in ("maintainer", "footer")
        )
        m |= {"droits": CC0, "source": f"Projet Mutopia, {reference}, copie de {copiste}"}
        # maple.ly : une ligne que LilyPond ne lit plus, et une seconde partition qui ne sert qu'au MIDI
        source = re.sub(r"^\s*system-system-spacing #'.*$", "", source, flags=re.M)
        source = re.split(r"(?<=\n)\\score(?=[^\0]*unfold-repeats)(?![^\0]*\\score)", source)[0]
        voix = lit(source, lilypond)
        # les voix d'une portée se suivent ; seul le prélude en a deux à gauche
        ecris(m["fichier"], partition(m, voix[:1], voix[1:]))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(*sys.argv[1:])
