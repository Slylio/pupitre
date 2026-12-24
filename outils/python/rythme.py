"""Corrige deux règles de homr quand il écrit la partition : l'instant des notes et les liaisons de tenue."""
from collections import Counter, defaultdict
from fractions import Fraction
from itertools import pairwise

from homr.music_xml import passes, tokens

_horloge_homr = tokens._set_start_times
_liaisons_homr = passes.convert_ties


def _mesures(groupes):
    """Les mesures (groupes, barre finale ou None) et les chiffrages imprimés : rang de mesure -> durée ou None."""
    mesures, mesure, chiffrages = [], [], {}
    for g in groupes:
        if g.is_barline():
            mesures.append((mesure, g))
            mesure = []
            continue
        if g.rhythm.startswith("timeSignature"):
            haut, bas = g.rhythm.removeprefix("timeSignature").split("/")
            chiffrages[len(mesures)] = Fraction(int(haut), int(bas)) if haut else None
        mesure.append(g)
    return [*mesures, (mesure, None)], chiffrages


def _chrono(g):
    return g.timed() if g.is_notes() else []


def _duree(mesure) -> Fraction:
    return max((g.start + tokens.length(n) for g in mesure for n in _chrono(g)), default=Fraction(0))


def _debuts_sans_voix(mesure) -> list:
    """Chaque accord commence quand finit la plus courte des notes qui sonnent, sans tenir compte des voix."""
    debuts, t, fins = [], Fraction(0), []
    for g in mesure:
        debuts.append(t)
        if notes := _chrono(g):
            fins += [t + tokens.length(n) for n in notes]
            t = min(f for f in fins if f > t)
            fins = [f for f in fins if f > t]
    return debuts


def _attendues(durees, chiffrages) -> list:
    """Durée attendue de chaque mesure : la plus fréquente autour d'elle, ou celle du chiffrage si la musique la suit."""
    attendues = []
    for a, b in pairwise(sorted({0, *chiffrages, len(durees)})):
        section, imprimee = durees[a:b], chiffrages.get(a)
        for k in range(len(section)):
            votes = Counter()
            for j, (homr, autre) in enumerate(section):
                for d in {homr, autre} - {0}:
                    votes[d] += (1 if d == homr else 0.9) * (0.35 + 1 / (2 + abs(j - k)))
            if imprimee and votes[imprimee] > 0.2 * sum(votes.values()):
                attendues.append(imprimee)
            elif len(section) > 1 or imprimee:
                attendues.append(votes.most_common(1)[0][0] if votes else None)
            else:
                attendues.append(None)
    return attendues


def horloge(groupes) -> None:
    """
    homr fait attendre une note tant que la précédente de sa voix sonne. Si le modèle donne la même voix à une
    note tenue et à celles qui bougent, toute la mesure est repoussée. Dans une mesure trop longue, on garde
    donc l'horloge sans les voix quand elle tombe plus près de la durée attendue.
    """
    _horloge_homr(groupes)
    mesures, chiffrages = _mesures(groupes)
    durees, autres = [], []
    for mesure, _ in mesures:
        homr, avant = _duree(mesure), [g.start for g in mesure]
        autres.append(_debuts_sans_voix(mesure))
        _pose(mesure, autres[-1])
        durees.append((homr, _duree(mesure)))
        _pose(mesure, avant)
    for (mesure, barre), (homr, autre), debuts, attendue in zip(
        mesures, durees, autres, _attendues(durees, chiffrages), strict=True
    ):
        if attendue and autre < homr and abs(autre - attendue) < abs(homr - attendue):
            _pose(mesure, debuts)
            if barre is not None:
                barre.start = min(barre.start, autre)


def _pose(mesure, debuts) -> None:
    for g, t in zip(mesure, debuts, strict=True):
        g.start = t


def liaisons(partie) -> None:
    """homr ne lie deux notes que dans la même voix. Ici, il suffit qu'elles se suivent sur la même portée."""
    _liaisons_homr(partie)
    suites, base = defaultdict(list), 0
    for mesure in partie.measures:
        for n in mesure.notes():
            if n.pitch is not None and not n.is_grace:
                debut = base + n.start
                suites[n.staff, n.pitch.key()].append((debut, debut + (n.duration or 0), n))
        base += mesure.end()
    for suite in suites.values():
        suite.sort(key=lambda x: x[0])
        for (_, fin, a), (debut, _, b) in pairwise(suite):
            ouvre, ferme = passes._slur(a, "start"), passes._slur(b, "stop")
            if fin != debut or not ouvre or not ferme or "start" in a.ties or "stop" in b.ties:
                continue
            a.slurs.remove(ouvre)
            b.slurs.remove(ferme)
            a.ties.insert(0, "start")
            b.ties.insert(0, "stop")


def installe() -> None:
    tokens._set_start_times = horloge
    passes.PASSES[passes.PASSES.index(_liaisons_homr)] = liaisons
