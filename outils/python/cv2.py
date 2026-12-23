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
    _c.threshold(s, d, float(t), float(mx), typ); s.delete()
    return float(t), _im(d)  # homr n'utilise pas le seuil trouvé par Otsu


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


def _calipers(P):
    """cv::minAreaRect, même algorithme. OpenCV n'est plus appelé : Safari sur iPad abîme les nombres à virgule qu'il renvoie."""
    n = len(P); V = []; L = []
    for i in range(n):
        x, y = P[i]; u, v = P[(i + 1) % n]; V.append((u - x, v - y)); L.append(1 / math.hypot(u - x, v - y))
    X = [p[0] for p in P]; Y = [p[1] for p in P]
    seq = [Y.index(min(Y)), X.index(max(X)), Y.index(max(Y)), X.index(min(X))]
    ax, ay = V[-1]; a = b = 0.
    for u, v in V:
        c = ax * v - ay * u
        if c: a = 1. if c > 0 else -1.; break
        ax, ay = u, v
    mini = math.inf; out = None
    for _ in range(n):
        s0, s1, s2, s3 = (V[i] for i in seq)
        d = (a * s0[0] + b * s0[1], -b * s1[0] + a * s1[1], -a * s2[0] - b * s2[1], b * s3[0] - a * s3[1])
        c = [np.float32(e * L[i]) for e, i in zip(d, seq)]; k = c.index(max(c)); i = seq[k]
        u, v = V[i][0] * L[i], V[i][1] * L[i]
        a, b = ((u, v), (v, -u), (-u, -v), (-v, u))[k]
        seq[k] = (i + 1) % n
        p0, p1, p2, p3 = (P[j] for j in seq)
        w = (p1[0] - p3[0]) * a + (p1[1] - p3[1]) * b; h = -(p2[0] - p0[0]) * b + (p2[1] - p0[1]) * a
        if np.float32(w * h) <= mini: mini = np.float32(w * h); out = (a, b, w, h, p3, p0)
    a, b, w, h, g, m = out
    c1 = a * g[0] + b * g[1]; c2 = -b * m[0] + a * m[1]; q = a * a + b * b
    x, y = (c1 * a - c2 * b) / q, (a * c2 + b * c1) / q
    return (x + (a * w - b * h) / 2, y + (b * w + a * h) / 2), (abs(w), abs(h)), math.degrees(math.atan2(b * w, a * w))


def minAreaRect(p):
    P = [tuple(x) for x in convexHull(p).reshape(-1, 2).astype(float).tolist()]
    if len(P) > 2: (cx, cy), (w, h), a = _calipers(P)
    elif len(P) == 2:
        (x, y), (u, v) = P; cx, cy, w, h, a = (x + u) / 2, (y + v) / 2, math.hypot(u - x, v - y), 0., math.degrees(math.atan2(v - y, u - x))
    else: (cx, cy), w, h, a = P[0], 0., 0., 0.
    # même rectangle décrit par l'un ou l'autre côté : angle ramené dans ]0, 90]
    a = float(np.float32(a))
    while a <= 0: a += 90; w, h = h, w
    while a > 90: a -= 90; w, h = h, w
    f = lambda v: float(np.float32(v))
    return (f(cx), f(cy)), (f(w), f(h)), f(a)


def _ellipse5(d, k):
    """cv::fitEllipseDirect (Halir et Flusser), qu'OpenCV emploie quand il n'y a que cinq points."""
    x, y = d[:, 0].astype(float) * k, d[:, 1].astype(float) * k
    D1 = np.stack([x * x, x * y, y * y], 1); D2 = np.stack([x, y, np.ones(len(x))], 1)
    S3 = D2.T @ D2
    if abs(np.linalg.det(S3)) < 1e-9: return None
    T = -np.linalg.solve(S3, D2.T @ D1); M = D1.T @ D1 + (D1.T @ D2) @ T
    w, v = np.linalg.eig(np.stack([M[2] / 2, -M[1], M[0] / 2])); v = np.real(v)
    c = 4 * v[0] * v[2] - v[1] ** 2
    if not (c > 0).any(): return None
    A, B, C = v[:, int(np.argmax(c))]; D, E, F = T @ np.array([A, B, C])
    if A < 0: A, B, C, D, E, F = -A, -B, -C, -D, -E, -F
    q = 4 * A * C - B * B; x0, y0 = (B * E - 2 * C * D) / q, (B * D - 2 * A * E) / q
    f = -(F + (D * x0 + E * y0) / 2); r = math.hypot(A - C, B)
    if f <= 0 or A + C - r <= 0: return None
    petit, grand = 2 * math.sqrt(2 * f / (A + C + r)), 2 * math.sqrt(2 * f / (A + C - r))
    # le grand axe suit la direction où la forme quadratique est la plus faible
    ang = (math.degrees(.5 * math.atan2(B, A - C)) + 180) % 180
    return x0 / k, y0 / k, petit / k, grand / k, ang


def fitEllipse(p):
    """cv::fitEllipse (moindres carrés), même méthode."""
    p = np.asarray(p, dtype=np.float32).reshape(-1, 2); n = len(p)
    if n < 5: raise error("fitEllipse : moins de 5 points")
    c = p.sum(0, dtype=np.float32) / np.float32(n); d = (p - c).astype(np.float32)
    s = float(np.abs(d).astype(float).sum()); e = 1.1920929e-07; k = 100. / max(s, e)
    if n == 5:
        r = _ellipse5(d, k)
        if r: return (float(np.float32(r[0] + c[0])), float(np.float32(r[1] + c[1]))), (float(np.float32(r[2])), float(np.float32(r[3]))), float(np.float32(r[4]))
    def systeme(q):
        x, y = q[:, 0].astype(float) * k, q[:, 1].astype(float) * k
        return np.stack([-x * x, -y * y, -x * y, x, y], 1)
    A = systeme(d); u, w, vt = np.linalg.svd(A, full_matrices=False)
    if w[0] * e > w[4]:  # points alignés ou trop symétriques : OpenCV les écarte d'un rien
        r = np.float32(s / (n * 2) * 1e-3); i = np.arange(n)
        d = (d + np.stack([((i & 1) * 2 - 1) * r, ((i & 2) - 1) * r], 1)).astype(np.float32)
        A = systeme(d); u, w, vt = np.linalg.svd(A, full_matrices=False)
    def resous(u, w, vt, b):
        inv = np.where(w > 2 * np.finfo(float).eps * w.sum(), 1 / np.where(w == 0, 1, w), 0); return vt.T @ (inv * (u.T @ b))
    g = resous(u, w, vt, np.full(n, 10000.))
    x0, y0 = resous(*np.linalg.svd(np.array([[2 * g[0], g[2]], [g[2], 2 * g[1]]])), g[3:5])
    x, y = d[:, 0].astype(float) * k - x0, d[:, 1].astype(float) * k - y0
    g = resous(*np.linalg.svd(np.stack([x * x, y * y, x * y], 1), full_matrices=False), np.ones(n))
    t = -.5 * math.atan2(g[2], g[1] - g[0]); m = 1e-8
    q = g[2] / math.sin(-2 * t) if abs(g[2]) > m else g[1] - g[0]
    a, b = abs(g[0] + g[1] - q), abs(g[0] + g[1] + q)
    if a > m: a = math.sqrt(2 / a)
    if b > m: b = math.sqrt(2 / b)
    f = lambda v: float(np.float32(v))
    a, b, ang = f(a * 2 / k), f(b * 2 / k), 0.
    if a > b: a, b, ang = b, a, f(90 + t * 180 / math.pi)
    if ang < -180: ang += 360
    if ang > 360: ang -= 360
    return (f(np.float32(x0 / k) + c[0]), f(np.float32(y0 / k) + c[1])), (a, b), ang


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
