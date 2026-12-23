"""Relie les pages lues une à une en une seule partition MusicXML."""
import copy
import xml.etree.ElementTree as ET
from fractions import Fraction


def _portees(partie) -> int:
    return max([int(s.text) for s in partie.iter("staves")], default=1)


def _durees(partie) -> list:
    """Pour chaque mesure : (durée écrite, durée attendue ou None), en noires."""
    out, div, attendue = [], 1, None
    for m in partie.findall("measure"):
        pos = fin = 0
        for e in m:
            if e.tag == "attributes":
                div = int(e.findtext("divisions") or div)
                t = e.find("time")
                if t is not None and t.findtext("beats"):
                    attendue = Fraction(4 * int(t.findtext("beats")), int(t.findtext("beat-type")))
            d = int(e.findtext("duration") or 0)
            if e.tag == "backup":
                pos -= d
            elif e.tag == "forward":
                pos += d
            elif e.tag == "note" and e.find("chord") is None and e.find("grace") is None:
                pos += d
            fin = max(fin, pos)
        out.append((Fraction(fin, div), attendue))
    return out


def _suspectes(partie) -> list:
    d = _durees(partie)
    return [i + 1 for i, (lue, att) in enumerate(d) if att and lue != att and 0 < i < len(d) - 1]


def _silence(duree: Fraction, portees: int, entete: bool):
    """Mesure vide de la durée voulue. « entete » : première mesure de la partie, avec ses clefs."""
    m = ET.Element("measure")
    a = ET.SubElement(m, "attributes")
    duree = duree or Fraction(4)
    ET.SubElement(a, "divisions").text = str(duree.denominator)
    if entete:
        ET.SubElement(ET.SubElement(a, "key"), "fifths").text = "0"
        ET.SubElement(a, "staves").text = str(portees)
        for p, (signe, ligne) in enumerate((("G", "2"), ("F", "4"))[:portees], 1):
            c = ET.SubElement(a, "clef", number=str(p))
            ET.SubElement(c, "sign").text = signe
            ET.SubElement(c, "line").text = ligne
    for p in range(1, portees + 1):
        if p > 1:
            ET.SubElement(ET.SubElement(m, "backup"), "duration").text = str(duree.numerator)
        n = ET.SubElement(m, "note")
        ET.SubElement(n, "rest", measure="yes")
        ET.SubElement(n, "duration").text = str(duree.numerator)
        ET.SubElement(n, "voice").text = str(p)
        ET.SubElement(n, "staff").text = str(p)
    return m


def _complete(parties) -> None:
    """Donne le même nombre de mesures à toutes les parties, avec des silences."""
    modele = max(parties, key=lambda p: len(p.findall("measure")))
    durees = [lue for lue, _ in _durees(modele)]
    for p in parties:
        n, portees = len(p.findall("measure")), _portees(p)
        for i in range(n, len(durees)):
            p.append(_silence(durees[i], portees, i == 0))


def _associe(parties, page) -> list:
    """Pour chaque partie de la page, le rang de la partie qu'elle prolonge, ou None si elle est nouvelle."""
    if len(parties) == len(page):
        return list(range(len(page)))
    libres, out = list(range(len(parties))), []
    for b in page:  # un piano prolonge un piano, un chant prolonge un chant
        k = next((k for k in libres if _portees(parties[k]) == _portees(b)), None)
        if k is not None:
            libres.remove(k)
        out.append(k)
    return out


def _nouvelle(base, page, partie, portees):
    """Ajoute à la partition une partie apparue en cours de route."""
    nom = f"P{len(base.findall('part')) + 1}"
    ancien = partie.get("id")
    s = copy.deepcopy(page.find(f"part-list/score-part[@id='{ancien}']"))
    for e in s.iter():
        if e.get("id"):
            e.set("id", nom + e.get("id")[len(ancien) :])
    base.find("part-list").append(s)
    p = ET.SubElement(base, "part", id=nom)
    durees = [lue for lue, _ in _durees(base.find("part"))]
    for i, d in enumerate(durees):
        p.append(_silence(d, portees, i == 0))
    return p


def _reprises(partie) -> None:
    """Retire les fins de reprise sans début : OSMD saute les mesures qui en portent."""
    ouvertes = set()
    for m in partie.findall("measure"):
        for b in m.findall("barline"):
            for e in b.findall("ending"):
                if e.get("type") == "start":
                    ouvertes.add(e.get("number"))
                elif e.get("number") in ouvertes:
                    ouvertes.discard(e.get("number"))
                else:
                    b.remove(e)
            if len(b) == 0:
                m.remove(b)


def relie(pages):
    base = pages[0]
    parties = base.findall("part")
    _complete(parties)
    for page in pages[1:]:
        suite = page.findall("part")
        _complete(suite)
        for k, b in zip(_associe(parties, suite), suite):
            if k is None:
                parties.append(_nouvelle(base, page, b, _portees(b)))
                k = len(parties) - 1
            for j, m in enumerate(b.findall("measure")):
                if j == 0 and m.find("print") is None:
                    m.insert(0, ET.Element("print", {"new-system": "yes"}))
                parties[k].append(m)
        _complete(parties)
    for p in parties:
        chiffrage = None
        for i, m in enumerate(p.findall("measure"), 1):
            m.set("number", str(i))
            a = m.find("attributes")
            t = a.find("time") if a is not None else None
            if t is not None:
                v = (t.findtext("beats"), t.findtext("beat-type"))
                if v == chiffrage:
                    a.remove(t)
                chiffrage = v
        _reprises(p)
    titre = base.find("work")
    if titre is not None:
        base.remove(titre)
    return base, sorted({n for p in parties for n in _suspectes(p)})
