"""Imite onnxruntime en passant par le second fil, qui exécute les modèles."""
import json, os
import numpy as np
import js


async def _appel(meta, tableaux=()):
    e = js.Array.new(); d = []
    for a in tableaux:
        a = np.ascontiguousarray(a); t = js.Uint8Array.new(a.nbytes)
        if a.nbytes: t.assign(a.reshape(-1).view(np.uint8))
        e.push(t); d.append({"t": a.dtype.name, "s": list(a.shape)})
    r = await js.ortAppel(json.dumps({**meta, "e": d}), e); m = json.loads(r.meta)
    if "erreur" in m: raise RuntimeError(m["erreur"])
    return [None if x is None else np.frombuffer(r.data[i].to_bytes(), x["t"]).reshape(x["s"]).copy() for i, x in enumerate(m["s"])]


class OrtValue:
    def __init__(s, a=None, ref=None): s.a, s.ref = a, ref
    @staticmethod
    def ortvalue_from_numpy(a, *_): return OrtValue(a)
    def numpy(s): return s.a


class _Lien:
    def __init__(s): s.i, s.o = {}, []
    def bind_cpu_input(s, n, a): s.i[n] = OrtValue(a)
    def bind_ortvalue_input(s, n, v): s.i[n] = v
    def bind_output(s, n, *_):
        if n not in s.o: s.o.append(n)
    def get_outputs(s): return s.r


class InferenceSession:
    def __init__(s, chemin, providers=None): s.nom = os.path.basename(chemin)
    def io_binding(s): return _Lien()
    def get_providers(s): return ["CPUExecutionProvider"]
    async def run(s, noms, entrees): return await _appel({"c": "run", "m": s.nom, "n": list(entrees), "r": {}, "o": None, "g": []}, list(entrees.values()))
    async def run_with_iobinding(s, b=None, iobinding=None):
        b = b or iobinding; dir_ = {k: v for k, v in b.i.items() if v.ref is None}
        garde = [n for n in b.o if n.startswith("cache_out")]  # restent dans l'autre fil
        r = await _appel({"c": "run", "m": s.nom, "n": list(dir_), "r": {k: v.ref for k, v in b.i.items() if v.ref}, "o": b.o, "g": garde}, [v.a for v in dir_.values()])
        b.r = [OrtValue(ref=n) if n in garde else OrtValue(a) for n, a in zip(b.o, r)]


def set_default_logger_severity(*_): pass
def get_available_providers(): return ["CPUExecutionProvider"]
def __getattr__(n): raise AttributeError(n)
