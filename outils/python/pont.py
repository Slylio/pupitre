"""Pont entre le navigateur et homr."""
import json, os, sys, types
import numpy as np
import xml.etree.ElementTree as ET


def _faux(nom, **k):
    m = types.ModuleType(nom); m.__dict__.update(k); sys.modules[nom] = m; return m


# --- modules absents du navigateur ---
class _Img:
    def __init__(s, a): s.a, s.size = a, (a.shape[1], a.shape[0])
    def __array__(s, *_, **__): return s.a
    def resize(s, t):
        """Même calcul que Pillow (bicubique avec anti-crénelage)."""
        a = s.a.astype(np.float32)
        for axe, n in ((1, t[0]), (0, t[1])):
            m = a.shape[axe]
            if m == n: continue
            e = m / n; f = max(e, 1.0); r = 2 * f; c = (np.arange(n) + .5) * e
            g = np.maximum((c - r + .5).astype(int), 0); d = np.minimum((c + r + .5).astype(int), m); w = int((d - g).max())
            i = g[:, None] + np.arange(w); x = np.abs((i + .5 - c[:, None]) / f)
            p = np.where(x < 1, (1.5 * x - 2.5) * x * x + 1, np.where(x < 2, ((-.5 * x + 2.5) * x - 4) * x + 2, 0)) * (i < d[:, None])
            p = (p / p.sum(1, keepdims=True)).astype(np.float32); i = np.minimum(i, m - 1)
            o = 0
            for j in range(w):
                q = np.take(a, i[:, j], axis=axe); o = o + q * (p[:, j].reshape((-1, 1, 1) if axe == 0 else (1, -1, 1))[..., :1] if a.ndim == 3 else p[:, j].reshape((-1, 1) if axe == 0 else (1, -1)))
            a = np.clip(np.rint(o), 0, 255)
        return _Img(a.astype(np.uint8))
_i = _faux("PIL.Image", fromarray=_Img, Image=_Img); _faux("PIL", Image=_i)
_faux("requests"); _faux("pypdfium2")
_faux("rapidocr", RapidOCR=None); _faux("rapidocr.utils"); _faux("rapidocr.utils.output", RapidOCROutput=None)
_faux("homr.title_detection", detect_title=None, download_ocr_weights=None)

import cv2
from homr import main as H, simple_logging
from homr.music_xml_generator import XmlGeneratorArguments
from homr.segmentation import inference_segnet as SEG
from reliure import relie
import rythme

rythme.installe()

from homr import number_recognition as NR
os.makedirs(os.path.dirname(NR.model_path), exist_ok=True); open(NR.model_path, 'w').close()  # présent côté modèles : homr vérifie seulement qu'il existe
VU = {}  # ce que le modèle a vu sur la dernière page, pour expliquer un échec


JOURNAL = []
class _Copie:
    """Garde les dernières lignes écrites par homr, en plus de la console."""
    def __init__(s, f): s.f = f
    def write(s, t):
        if t.strip(): JOURNAL.append(t.strip()[:200]); del JOURNAL[:-80]
        return s.f.write(t)
    def __getattr__(s, n): return getattr(s.f, n)
sys.stderr = _Copie(sys.stderr)


def _tests(classes):
    """Résultats de chaque fonction d'image sur des données fixes et sur la page, à comparer avec un autre appareil."""
    import zlib
    r = {}
    def essai(nom, f):
        try: v = f()
        except Exception as e: v = f"{type(e).__name__}: {e}"
        r[nom] = v
    def h(a): a = np.asarray(a); return [str(a.dtype), list(a.shape), zlib.crc32(np.ascontiguousarray(a).tobytes()), float(np.asarray(a, float).sum())]
    y, x = np.mgrid[0:120, 0:160]; g = ((x * 7 + y * 13 + x * y) % 256).astype(np.uint8); b = ((x // 9 + y // 7) % 3 == 0).astype(np.uint8)
    pts = np.array([[10, 10], [60, 22], [55, 40], [8, 28], [30, 45], [41, 9]], np.int32).reshape(-1, 1, 2)
    essai("gris", lambda: h(cv2.cvtColor(np.stack([g, g[::-1], 255 - g], 2), cv2.COLOR_BGR2GRAY)))
    essai("taille", lambda: h(cv2.resize(g, (77, 191)))); essai("seuil", lambda: h(cv2.threshold(g, 100, 255, 0)[1])); essai("otsu", lambda: h(cv2.threshold(g, 0, 255, 8)[1]))
    essai("noyau", lambda: h(cv2.getStructuringElement(2, (5, 3)))); essai("ouvre", lambda: h(cv2.morphologyEx(b, 2, np.ones((3, 3), np.uint8)))); essai("dilate", lambda: h(cv2.dilate(b, np.ones((1, 5), np.uint8), iterations=2)))
    essai("flou", lambda: h(cv2.blur(g, (7, 7)))); essai("filtre", lambda: h(cv2.filter2D(g, -1, np.array([[0, 1, 0], [1, -4, 1], [0, 1, 0]])))); essai("clahe", lambda: h(cv2.createCLAHE(1.0, (8, 8)).apply(g)))
    essai("contours", lambda: [len(cv2.findContours(b, 3, 2)[0]), h(np.concatenate(cv2.findContours(b, 3, 2)[0]))])
    essai("rect", lambda: cv2.minAreaRect(pts)); essai("rectf", lambda: cv2.minAreaRect(pts.astype(np.float32) * 1.1)); essai("ellipse", lambda: cv2.fitEllipse(pts)); essai("enveloppe", lambda: cv2.convexHull(pts).tolist())
    essai("affine", lambda: h(cv2.warpAffine(g, np.array([[1, .1, 3], [-.1, 1, 5]]), (160, 120)))); essai("solve", lambda: cv2.getAffineTransform([[0, 0], [1, 0], [0, 1]], [[2, 3], [4, 3], [2, 6]]).tolist())
    for k, nom in ((4, "portee"), (2, "tetes"), (3, "cles"), (1, "hampes")):
        def f():
            c = cv2.findContours((classes == k).astype(np.uint8), 3, 2)[0]
            return [len(c), [[len(q), cv2.minAreaRect(q)] for q in c[:12]]]
        essai(nom, f)
    return r


async def _segmente(image_org, use_gpu_inference, batch_size, step_size, win_size):
    """Même résultat que homr, sans passer les zones blanches dans le modèle."""
    if SEG._segnet_inference is None: SEG._segnet_inference = SEG.Segnet(use_gpu_inference)
    pas = step_size if step_size > 0 else win_size // 2
    im = np.transpose(cv2.cvtColor(image_org, cv2.COLOR_GRAY2BGR), (2, 0, 1)); _, h, w = im.shape
    zones = []; lues = 0
    for y in range(0, max(h, win_size), pas):
        for x in range(0, max(w, win_size), pas):
            p = SEG.extract_patch(im, min(y, h - win_size), min(x, w - win_size), win_size)
            if int(p.max()) - int(p.min()) <= 8: zones.append(np.zeros((win_size, win_size), np.uint8)); continue
            lues += 1
            zones.append(np.argmax((await SEG._segnet_inference.run(p[None].astype(np.float32)))[0], axis=0).astype(np.uint8))
    m = SEG.merge_patches(zones, (h, w), win_size, pas)
    VU["classes"] = m.astype(np.uint8)
    VU.update(zones=len(zones), lues=lues, portee=int((m == 4).sum()), tetes=int((m == 2).sum()), cles=int((m == 3).sum()))
    return tuple((m == k).astype(np.uint8) for k in (4, 5, 1, 2, 3))
SEG.inference = _segmente
_ext = SEG.extract
async def _ext2(*a, **k): return await _ext(*a, **{**k, "batch_size": 1})
H.extract = _ext2

# La boucle de décodage est dans le modèle (voir outils/boucle.py) : un seul appel par portée,
# et le cache d'attention ne quitte jamais WebAssembly.
from homr.transformer import decoder_inference as DEC
from homr.transformer.vocabulary import EncodedSymbol


async def _decode(self, start_tokens, nonote_tokens, **kw):
    jetons, attentions = await self.net.run(None, {"contexte": kw["context"].astype(np.float32)})
    voc = [self.inv_rhythm_vocab, self.inv_pitch_vocab, self.inv_lift_vocab, self.inv_articulation_vocab, self.inv_slur_vocab, self.inv_position_vocab]
    out = []
    for t, a in zip(jetons[:, 0].tolist(), attentions):
        if t[0] == self.eos_token: break
        r, p, l, ar, sl, po = (v[x] for v, x in zip(voc, t))
        out.append(EncodedSymbol(rhythm=r, pitch=p, lift=l, articulation=ar, slur=sl, position=po, coordinates=a))
    return out
DEC.ScoreDecoder.generate = _decode
_conf = H.ProcessingConfig(False, False, False, False, -1, False, False, False, False)
_args = XmlGeneratorArguments(False, None, None)


async def page(px, w, h, i, avant=""):
    """Lit une page. « avant » : MusicXML de la page lue juste avant, pour hériter de sa mesure."""
    temps = H.last_time_signatures(ET.fromstring(avant)) if avant else None
    a = np.frombuffer(px.to_bytes(), np.uint8).reshape(h, w, 4)[..., [2, 1, 0]].copy()
    n = f"/tmp/p{i}.png"
    cv2.IMAGES.clear(); VU.clear(); JOURNAL.clear()
    cv2.IMAGES[n] = a
    try:
        x = await H.process_image(n, _conf, _args, temps)
    except H.NoStaffDetectedError as e:
        import base64, zlib
        def z(t): return base64.b64encode(zlib.compress(np.ascontiguousarray(t).tobytes(), 6)).decode()
        classes = VU.pop("classes", None)
        lourd = {"journal": list(JOURNAL), "page": z(a.min(-1))}
        if classes is not None: lourd |= {"classes": z(classes), "tests": _tests(classes)}
        trouve = [t for t in JOURNAL if t.startswith(("Found", "Average"))]
        return "vide" + json.dumps({"encre": round(float((a < 128).any(-1).mean()) * 100, 2), "taille": f"{w}x{h}", "motif": str(e), "trouve": trouve, "lourd": lourd, **VU}, default=float)
    finally:
        cv2.IMAGES.clear()
    r = ET.parse(x).getroot()
    os.remove(x)
    return ET.tostring(r, encoding="unicode")


def fin(pages):
    """Relie les pages (liste JSON de MusicXML) en une seule partition."""
    xml, suspectes = relie([ET.fromstring(p) for p in json.loads(pages)])
    entete = '<?xml version="1.0" encoding="UTF-8"?>'
    return json.dumps({"xml": entete + ET.tostring(xml, encoding="unicode"), "suspectes": suspectes})
