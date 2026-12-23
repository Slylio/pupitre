"""Sous-ensemble d'OpenCV utilisé par homr, au-dessus d'opencv.js. Le reste est en numpy."""
import math
import numpy as np
import js
from pyodide.ffi import to_js

_c = js.cv
class error(Exception): pass
THRESH_BINARY, THRESH_BINARY_INV, THRESH_OTSU = 0, 1, 8
MORPH_ERODE, MORPH_DILATE, MORPH_OPEN, MORPH_CLOSE = 0, 1, 2, 3
MORPH_RECT, MORPH_CROSS, MORPH_ELLIPSE = 0, 1, 2
INTER_NEAREST, INTER_LINEAR, INTER_CUBIC, INTER_AREA = 0, 1, 2, 3
BORDER_CONSTANT, BORDER_REFLECT_101 = 0, 4
COLOR_BGR2GRAY, COLOR_GRAY2BGR, COLOR_RGB2BGR = 6, 8, 4
RETR_EXTERNAL, RETR_LIST, RETR_CCOMP, RETR_TREE = 0, 1, 2, 3
CHAIN_APPROX_NONE, CHAIN_APPROX_SIMPLE = 1, 2
INTERSECT_NONE, INTERSECT_PARTIAL, INTERSECT_FULL = 0, 1, 2
CV_64F = 6
ADAPTIVE_THRESH_GAUSSIAN_C, LINE_AA, FONT_HERSHEY_SIMPLEX, FONT_HERSHEY_PLAIN = 1, 16, 0, 1
_D = {"uint8": (0, js.Uint8Array), "int32": (4, js.Int32Array), "float32": (5, js.Float32Array), "float64": (6, js.Float64Array)}
_N = {0: np.uint8, 1: np.int8, 2: np.uint16, 3: np.int16, 4: np.int32, 5: np.float32, 6: np.float64}


def _m(a):
    a = np.ascontiguousarray(a)
    if a.dtype == np.bool_: a = a.astype(np.uint8)
    if a.dtype == np.int64: a = a.astype(np.int32)
    d, T = _D[a.dtype.name]
    ch = 1 if a.ndim < 3 else a.shape[2]
    r, c = (a.shape[0], 1) if a.ndim == 1 else a.shape[:2]
    m = _c.Mat.new(r, c, d + (ch - 1) * 8)
    if a.size:
        t = T.new(a.size); t.assign(a.reshape(-1))
        js.cvEcrit(m, t)
    return m


def _a(m, squeeze=True):
    t, ch = m.type() & 7, (m.type() >> 3) + 1
    o = np.frombuffer(js.cvLit(m).to_bytes(), dtype=_N[t]).copy()
    m.delete()
    return o


def _im(m):
    r, c, ch = m.rows, m.cols, (m.type() >> 3) + 1
    o = _a(m)
    return o.reshape(r, c) if ch == 1 else o.reshape(r, c, ch)


def _op(f, src, *args):
    s, d = _m(src), _c.Mat.new()
    try: f(s, d, *args)
    finally: s.delete()
    return _im(d)


def _sc(v=0): return _c.Scalar.new(*( [float(v)] * 4 if np.isscalar(v) else [float(x) for x in v]))

IMAGES = {}
def imread(p, *_): return IMAGES.get(p)
def imwrite(*_): return True


def cvtColor(a, code):
    if code == COLOR_GRAY2BGR: return np.repeat(a[..., None], 3, axis=2)
    if code == COLOR_RGB2BGR: return a[..., ::-1].copy()
    return _op(_c.cvtColor, a, code, 0)


def resize(a, size, dst=None, fx=0, fy=0, interpolation=INTER_LINEAR):
    if a.shape[1] == size[0] and a.shape[0] == size[1]: return a.copy()
    return _op(_c.resize, a, _c.Size.new(int(size[0]), int(size[1])), 0, 0, interpolation)


def threshold(a, t, mx, typ):
    s, d = _m(a), _c.Mat.new()
    v = _c.threshold(s, d, float(t), float(mx), typ); s.delete()
    return v, _im(d)


def getStructuringElement(shape, size):
    return _im(_c.getStructuringElement(shape, _c.Size.new(int(size[0]), int(size[1]))))


def morphologyEx(a, op, kernel, iterations=1):
    k = _m(np.asarray(kernel).astype(np.uint8))
    try: return _op(_c.morphologyEx, a, op, k, _c.Point.new(-1, -1), iterations)
    finally: k.delete()


def erode(a, kernel, iterations=1): return morphologyEx(a, MORPH_ERODE, kernel, iterations)
def dilate(a, kernel, iterations=1): return morphologyEx(a, MORPH_DILATE, kernel, iterations)
def blur(a, k): return _op(_c.blur, a, _c.Size.new(*k), _c.Point.new(-1, -1), BORDER_REFLECT_101)


def filter2D(a, depth, k):
    m = _m(np.asarray(k, dtype=np.float32))
    try: return _op(_c.filter2D, a, depth, m, _c.Point.new(-1, -1), 0, BORDER_REFLECT_101)
    finally: m.delete()


def bitwise_and(a, b, mask=None):
    r = a & b
    if mask is not None: r[mask == 0] = 0
    return r


def calcHist(imgs, ch, mask, size, rng):
    a = imgs[0]; a = a[..., ch[0]] if a.ndim == 3 else a
    return np.bincount(a.reshape(-1), minlength=256).astype(np.float32).reshape(-1, 1)


class _Clahe:
    def __init__(s, c, t): s.c, s.t = c, t
    def apply(s, a):
        k = _c.CLAHE.new(s.c, _c.Size.new(*s.t))
        try: return _op(lambda x, y: k.apply(x, y), a)
        finally: k.delete()
def createCLAHE(clipLimit=40.0, tileGridSize=(8, 8)): return _Clahe(clipLimit, tileGridSize)


def findContours(a, mode, method):
    s = _m(np.asarray(a).astype(np.uint8)); r = js.cvContours(s, mode, method); s.delete()
    lens = np.frombuffer(r.lens.to_bytes(), np.int32); pts = np.frombuffer(r.pts.to_bytes(), np.int32).reshape(-1, 1, 2)
    out, i = [], 0
    for n in lens: out.append(pts[i:i + n].copy()); i += n
    h = np.frombuffer(r.hier.to_bytes(), np.int32).reshape(1, -1, 4) if len(lens) else None
    return tuple(out), h


def _pts(p):
    p = np.asarray(p); f = np.issubdtype(p.dtype, np.floating)
    p = p.reshape(-1, 1, 2).astype(np.float32 if f else np.int32)
    return _m2(p)
def _m2(p):
    d, T = _D[p.dtype.name]; m = _c.Mat.new(p.shape[0], 1, d + 8); t = T.new(p.size); t.assign(p.reshape(-1)); js.cvEcrit(m, t); return m


def _rr(r): return (r.center.x, r.center.y), (r.size.width, r.size.height), r.angle
def minAreaRect(p):
    m = _pts(p); r = _c.minAreaRect(m); m.delete()
    (cx, cy), (w, h), a = _rr(r)
    # opencv.js 4.12 et cv2 4.13 peuvent choisir l'autre côté : même rectangle, angle ramené dans [0, 90]
    if a <= 0: a += 90; w, h = h, w
    if a > 90: a -= 90; w, h = h, w
    return (cx, cy), (w, h), a
def fitEllipse(p):
    m = _pts(p)
    try: return _rr(_c.fitEllipse(m))
    finally: m.delete()


def boxPoints(box):
    (cx, cy), (w, h), a = box
    t = math.radians(a); b, s = math.cos(t) * .5, math.sin(t) * .5
    p = [(cx - s * h - b * w, cy + b * h - s * w), (cx + s * h - b * w, cy - b * h - s * w)]
    p += [(2 * cx - p[0][0], 2 * cy - p[0][1]), (2 * cx - p[1][0], 2 * cy - p[1][1])]
    return np.array(p, dtype=np.float32)


def boundingRect(p):
    p = np.asarray(p)
    if p.size == 0: return 0, 0, 0, 0
    p = p.reshape(-1, 2); x0, y0 = np.floor(p.min(0)); x1, y1 = np.floor(p.max(0))
    return int(x0), int(y0), int(x1 - x0 + 1), int(y1 - y0 + 1)


def contourArea(p):
    p = np.asarray(p, dtype=np.float64).reshape(-1, 2)
    return abs(float(np.sum(p[:, 0] * np.roll(p[:, 1], -1) - np.roll(p[:, 0], -1) * p[:, 1]))) / 2


def convexHull(p):
    f = np.issubdtype(np.asarray(p).dtype, np.floating); m, d = _pts(p), _c.Mat.new()
    _c.convexHull(m, d, False, True); m.delete(); return _a(d).reshape(-1, 1, 2)


def pointPolygonTest(poly, pt, dist):
    x, y = pt; p = np.asarray(poly, dtype=np.float64).reshape(-1, 2).tolist(); ins = False; n = len(p)
    for i in range(n):
        x1, y1 = p[i]; x2, y2 = p[i - 1]
        cr = (x - x1) * (y2 - y1) - (y - y1) * (x2 - x1)
        if cr == 0 and min(x1, x2) <= x <= max(x1, x2) and min(y1, y2) <= y <= max(y1, y2): return 0.
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1: ins = not ins
    return 1. if ins else -1.


def _clip(P, Q):
    def aire(p): return sum(p[i - 1][0] * p[i][1] - p[i][0] * p[i - 1][1] for i in range(len(p))) / 2
    if aire(Q) < 0: Q = Q[::-1]
    for i in range(len(Q)):
        a, b = Q[i - 1], Q[i]; R = []
        if not P: break
        sd = [(b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) for p in P]
        for j in range(len(P)):
            p, q, d, e = P[j - 1], P[j], sd[j - 1], sd[j]
            if (d >= 0) != (e >= 0): t = d / (d - e); R.append((p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])))
            if e >= 0: R.append(q)
        P = R
    return P, abs(aire(P)) if P else 0.


def intersectConvexConvex(p, q):
    P, a = _clip([tuple(x) for x in np.asarray(p, float).reshape(-1, 2).tolist()], [tuple(x) for x in np.asarray(q, float).reshape(-1, 2).tolist()])
    return a, np.array(P, dtype=np.float32).reshape(-1, 1, 2)


def rotatedRectangleIntersection(a, b):
    # test rapide des cercles englobants, puis axes séparateurs
    (ax, ay), (aw, ah), aa = a; (bx, by), (bw, bh), ba = b
    if (ax - bx) ** 2 + (ay - by) ** 2 > ((math.hypot(aw, ah) + math.hypot(bw, bh)) / 2) ** 2: return INTERSECT_NONE, None
    dx, dy = bx - ax, by - ay
    for t in (math.radians(aa), math.radians(aa + 90), math.radians(ba), math.radians(ba + 90)):
        ux, uy = math.cos(t), math.sin(t)
        r = 0
        for w, h, g in ((aw, ah, math.radians(aa)), (bw, bh, math.radians(ba))):
            c, s = math.cos(g), math.sin(g); r += abs(w / 2 * (c * ux + s * uy)) + abs(h / 2 * (-s * ux + c * uy))
        if abs(dx * ux + dy * uy) >= r: return INTERSECT_NONE, None
    return INTERSECT_PARTIAL, None


def ellipse2Poly(c, ax, ang, a0, a1, d):
    t = np.radians(np.arange(a0, a1 + 1, d)); g = math.radians(ang)
    x, y = ax[0] * np.cos(t), ax[1] * np.sin(t)
    p = np.rint(np.stack([c[0] + x * math.cos(g) - y * math.sin(g), c[1] + x * math.sin(g) + y * math.cos(g)], 1)).astype(np.int32)
    return p[np.r_[True, np.any(p[1:] != p[:-1], axis=1)]]


def getAffineTransform(s, d):
    A = np.c_[np.asarray(s, float).reshape(3, 2), np.ones(3)]
    try: return np.linalg.solve(A, np.asarray(d, float).reshape(3, 2)).T
    except np.linalg.LinAlgError as e: raise error(str(e)) from e
def invertAffineTransform(m):
    m = np.asarray(m, float); D = np.linalg.det(m[:, :2]); I = np.linalg.inv(m[:, :2]) if D else np.zeros((2, 2)); return np.c_[I, -I @ m[:, 2]]


def warpAffine(a, M, size, flags=INTER_LINEAR, borderMode=0, borderValue=0):
    m = _m(np.asarray(M, dtype=np.float64))
    try: return _op(_c.warpAffine, a, m, _c.Size.new(int(size[0]), int(size[1])), flags, borderMode, _sc(borderValue))
    finally: m.delete()
def remap(a, mx, my, interpolation=1, dst=None, borderMode=0, borderValue=0):
    x, y = _m(mx.astype(np.float32)), _m(my.astype(np.float32))
    try: return _op(_c.remap, a, x, y, interpolation, borderMode, _sc(borderValue))
    finally: x.delete(); y.delete()


def HoughLinesP(a, rho, th, t, minLineLength=0, maxLineGap=0):
    s, d = _m(a), _c.Mat.new(); _c.HoughLinesP(s, d, rho, th, t, minLineLength, maxLineGap); s.delete()
    if d.rows == 0: d.delete(); return None
    return _a(d).reshape(-1, 1, 4)


def _dessine(img, f):
    m = _m(img); f(m); img[...] = _im(m).astype(img.dtype); return img
def fillConvexPoly(img, p, v):
    q = _m2(np.asarray(p).reshape(-1, 1, 2).astype(np.int32)); _dessine(img, lambda m: _c.fillConvexPoly(m, q, _sc(v))); q.delete(); return img
def fillPoly(img, ps, v):
    for p in ps: fillConvexPoly(img, p, v)  # homr ne l'appelle que sur des enveloppes convexes
    return img


class Subdiv2D:  # triangulation de Delaunay (Bowyer-Watson)
    def __init__(s, r): s.p = []; s.r = r
    def insert(s, p):
        if p not in s.p: s.p.append(p)
    def getTriangleList(s):
        x, y, w, h = s.r; M = 3 * max(w, h)
        P = s.p + [(x + M, y), (x, y + M), (x - M, y - M)]; n = len(s.p)
        def cc(t):
            (ax, ay), (bx, by), (cx, cy) = (P[i] for i in t); d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
            if abs(d) < 1e-12: return None
            a, b, c = ax * ax + ay * ay, bx * bx + by * by, cx * cx + cy * cy
            ux = (a * (by - cy) + b * (cy - ay) + c * (ay - by)) / d; uy = (a * (cx - bx) + b * (ax - cx) + c * (bx - ax)) / d
            return ux, uy, (ax - ux) ** 2 + (ay - uy) ** 2
        T = {(n, n + 1, n + 2): cc((n, n + 1, n + 2))}
        for i in range(n):
            px, py = P[i]; bad = [t for t, c in T.items() if (px - c[0]) ** 2 + (py - c[1]) ** 2 < c[2] * (1 + 1e-12)]; E = {}
            for t in bad:
                for a, b in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])): k = (min(a, b), max(a, b)); E[k] = E.get(k, 0) + 1
                del T[t]
            for (a, b), k in E.items():
                if k == 1:
                    c = cc((a, b, i))
                    if c: T[(a, b, i)] = c
        # comme OpenCV, on rend aussi les triangles qui touchent les sommets fictifs : homr les écarte
        return np.array([[*P[a], *P[b], *P[c]] for a, b, c in T], dtype=np.float32).reshape(-1, 6)


def __getattr__(n):  # dessins de débogage : sans effet
    if n in ("rectangle", "line", "circle", "ellipse", "putText", "drawContours", "adaptiveThreshold"): return lambda img=None, *a, **k: img
    raise AttributeError(n)
import types, sys as _s, typing as _t
typing = types.ModuleType("cv2.typing"); typing.MatLike = typing.RotatedRect = typing.Scalar = typing.Point = _t.Any; _s.modules["cv2.typing"] = typing
