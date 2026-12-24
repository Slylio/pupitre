"""Prépare le site : code Python de conversion, modèles découpés, liste des fichiers, service worker.

    pip install "homr[cpu]==1.0.0" onnx && homr --init
    python outils/construire.py            # tout
    python outils/construire.py --rapide   # sans refaire les modèles
"""

import ast
import hashlib
import importlib.util
import json
import pathlib
import shutil
import subprocess
import sys
import tempfile
import zipfile

ICI = pathlib.Path(__file__).resolve().parent
SITE = ICI.parent / "site"
_spec = importlib.util.find_spec("homr")
HOMR = pathlib.Path(_spec.origin).parent if _spec else None
PAQUET = 20_000_000  # les hébergeurs refusent souvent les fichiers de plus de 25 Mo

# Fonctions de homr qui finissent par appeler un modèle : elles deviennent asynchrones.
ASYNCHRONES = {
    "detect_single_staffs", "detect_staffs_in_image", "extract", "generate", "get_predictions",
    "group_staffs", "inference", "join_pieces_with_model", "load_and_preprocess_predictions",
    "parse_staff_image", "parse_staff_tromr", "parse_staffs", "predict", "predict_best",
    "process_image", "read", "read_numbers", "run", "run_with_iobinding",
}  # fmt: skip
INTACTS = ("download_utils.py", "title_detection.py", "pdf_utils.py")


def appelle_un_modele(appel: ast.Call) -> bool:
    f = appel.func
    nom = f.id if isinstance(f, ast.Name) else f.attr if isinstance(f, ast.Attribute) else None
    if nom not in ASYNCHRONES:
        return False
    if nom == "group_staffs":  # celle de staff_relations porte le même nom et reste synchrone
        return isinstance(f, ast.Name)
    if nom == "run":
        cible = ast.unparse(f.value).lower()
        return cible.endswith("session") or "segnet" in cible
    if nom == "read":
        return "reader" in ast.unparse(f).lower()
    return True


class Attend(ast.NodeTransformer):
    def visit_Call(self, appel):
        self.generic_visit(appel)
        return ast.Await(appel) if appelle_un_modele(appel) else appel


def rend_asynchrone(p: pathlib.Path) -> str:
    source, rel = p.read_text(encoding="utf-8"), p.relative_to(HOMR).as_posix()
    if rel.startswith("music_xml/") or rel in INTACTS:
        return source
    arbre = ast.parse(source)
    if not any(isinstance(x, ast.Call) and appelle_un_modele(x) for x in ast.walk(arbre)):
        return source
    arbre = Attend().visit(arbre)
    for n in ast.walk(arbre):
        for _, v in ast.iter_fields(n):
            for i, x in enumerate(v) if isinstance(v, list) else ():
                if isinstance(x, ast.FunctionDef) and any(isinstance(y, ast.Await) for y in ast.walk(x)):
                    champs = {k: getattr(x, k, None) for k in ast.AsyncFunctionDef._fields}
                    v[i] = ast.AsyncFunctionDef(**champs, lineno=x.lineno, col_offset=0)
    entete = "# homr, rendu asynchrone automatiquement pour Pupitre (outils/construire.py).\n"
    return entete + ast.unparse(ast.fix_missing_locations(arbre))


def python() -> None:
    with zipfile.ZipFile(SITE / "conv/homr.zip", "w", zipfile.ZIP_DEFLATED) as z:

        def ajoute(nom, contenu):  # date fixe : le même contenu donne le même fichier
            z.writestr(zipfile.ZipInfo(nom, (2026, 1, 1, 0, 0, 0)), contenu, zipfile.ZIP_DEFLATED)

        for f in sorted(HOMR.rglob("*")):
            if f.is_file() and "__pycache__" not in f.parts and f.suffix in (".py", ".json"):
                contenu = rend_asynchrone(f) if f.suffix == ".py" else f.read_bytes()
                ajoute("homr/" + f.relative_to(HOMR).as_posix(), contenu)
        ajoute("typing_extensions.py", (HOMR.parent / "typing_extensions.py").read_bytes())
        for f in sorted((ICI / "python").glob("*.py")):
            ajoute(f.name, f.read_bytes())
        ajoute("LICENSE", (SITE / "LICENCE-AGPL.txt").read_bytes())


def modeles() -> None:
    dossier, index = SITE / "modeles", {}
    # construit à côté, puis échangé : un échec laisse les modèles en place
    with tempfile.TemporaryDirectory(dir=SITE.parent) as t:
        t = pathlib.Path(t)
        neuf = t / "modeles"
        neuf.mkdir()
        decodeur = next(HOMR.rglob("decoder_*.onnx"))
        boucle = t / "decodeur_boucle.onnx"
        rapide = t / "decodeur_rapide.onnx"
        subprocess.run([sys.executable, ICI / "boucle_decodeur.py", decodeur, boucle], check=True)
        subprocess.run([sys.executable, ICI / "decodeur_rapide.py", boucle, rapide], check=True)
        for f in [*(x for x in sorted(HOMR.rglob("*.onnx")) if x != decodeur), rapide]:
            contenu, morceaux = f.read_bytes(), []
            for i in range(0, len(contenu), PAQUET):
                morceaux.append(f"{f.stem.split('-')[0]}.{i // PAQUET}.bin")
                (neuf / morceaux[-1]).write_bytes(contenu[i : i + PAQUET])
            index[decodeur.name if f == rapide else f.name] = {"taille": len(contenu), "parts": morceaux}
        (neuf / "liste.json").write_text(json.dumps(index, indent=1))
        neuf.chmod(0o755)
        if dossier.exists():
            shutil.move(dossier, t / "anciens")
        shutil.move(neuf, dossier)


def empreinte(fichiers) -> str:
    h = hashlib.sha256()
    for f in fichiers:
        h.update(f.relative_to(SITE).as_posix().encode() + b"\0" + f.read_bytes())
    return h.hexdigest()[:12]


def listes() -> None:
    """Fichiers légers : mis en cache d'office. Fichiers lourds : téléchargés avec une progression."""

    def rel(f):
        return f.relative_to(SITE).as_posix()

    # conv/ est avec les lourds : code de conversion et modèles changent toujours ensemble.
    lourds_dans = ("conv/", "modeles/", "piano/", "vendor/pyodide/", "vendor/ort/", "vendor/ort-gpu/", "vendor/pdfjs/", "vendor/opencv")
    tout = [
        f
        for f in sorted(SITE.rglob("*"))
        if f.is_file() and f.name not in ("sw.js", "fichiers.json", ".nojekyll")
    ]
    lourds = [f for f in tout if rel(f).startswith(lourds_dans)]
    legers = [f for f in tout if f not in lourds] + [SITE / "fichiers.json"]
    fiches = [{"u": rel(f), "t": f.stat().st_size, "h": empreinte([f])} for f in lourds]
    for x in fiches:  # réservés aux appareils qui ont une puce graphique utilisable (voir installe.js)
        if x["u"].startswith("vendor/ort-gpu/"):
            x["gpu"] = 1
    (SITE / "fichiers.json").write_text(json.dumps({"fichiers": fiches}))
    sw = (ICI / "sw.modele.js").read_text(encoding="utf-8")
    sw = sw.replace("__VERSION__", empreinte(legers)).replace("__LEGERS__", json.dumps([rel(f) for f in legers]))
    (SITE / "sw.js").write_text(sw, encoding="utf-8")
    poids = sum(f.stat().st_size for f in lourds) / 1e6
    print(f"{len(legers)} fichiers légers, {len(lourds)} lourds ({poids:.0f} Mo)")


if __name__ == "__main__":
    if HOMR is None:
        sys.exit("homr n'est pas installé (voir en tête de ce fichier).")
    python()
    if "--rapide" not in sys.argv:
        modeles()
    listes()
