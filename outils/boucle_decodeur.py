"""Met la boucle de décodage dans le modèle ONNX : le cache reste dans WebAssembly."""
import sys
import onnx
from onnx import helper as h, TensorProto as T, numpy_helper as nh
import numpy as np
src, dest = sys.argv[1:3]
m = onnx.load(src); g = m.graph
N = sum(i.name.startswith('cache_in') for i in g.input); toks = ['rhythms', 'pitchs', 'lifts', 'articulations', 'slurs']
out = {'rhythms': 'out_rhythms', 'pitchs': 'out_pitchs', 'lifts': 'out_lifts', 'articulations': 'out_articulations', 'slurs': 'out_slurs', 'positions': 'out_positions'}
vi = lambda n, t, s: h.make_tensor_value_info(n, t, s)
C = lambda n, v, t: nh.from_array(np.array(v, dtype=t), n)
types = {i.name: i for i in g.input}
nodes = list(g.node); fin = []
for k, o in out.items():  # choix glouton : dernier pas, plus grande valeur
    fin += [h.make_node('Gather', [o, 'b_m1'], [f'b_{k}_l'], axis=1), h.make_node('ArgMax', [f'b_{k}_l'], [f'b_{k}_a'], axis=-1, keepdims=0), h.make_node('Reshape', [f'b_{k}_a', 'b_11'], [f'b_{k}_n'])]
fin += [h.make_node('Concat', [f'b_{k}_n' for k in out], ['b_tok'], axis=1),
        h.make_node('Reshape', ['b_rhythms_n', 'b_sc'], ['b_r0']), h.make_node('Equal', ['b_r0', 'b_eos'], ['b_f']), h.make_node('Not', ['b_f'], ['b_cond']),
        h.make_node('Slice', ['context', 'b_z', 'b_u', 'b_u'], ['b_ctx']), h.make_node('Add', ['cache_len', 'b_u'], ['b_len'])]
etat = toks + ['context', 'cache_len'] + [f'cache_in{i}' for i in range(N)]
suite = [f'b_{k}_n' for k in toks] + ['b_ctx', 'b_len'] + [f'cache_out{i}' for i in range(N)]
att = next(o for o in g.output if o.name == 'attention')
libre = lambda n, t: vi(n, t, None)
et = {**{k: T.INT64 for k in toks}, 'cache_len': T.INT64, 'context': T.FLOAT}
corps = h.make_graph(nodes + fin, 'corps', [vi('b_i', T.INT64, []), vi('b_c', T.BOOL, [])] + [libre(k, et.get(k, T.FLOAT)) for k in etat],
    [vi('b_cond', T.BOOL, [])] + [libre(s, et.get(k, T.FLOAT)) for k, s in zip(etat, suite)] + [vi('b_tok', T.INT64, [1, 6]), libre('attention', T.FLOAT)])
init = list(g.initializer) + [C('b_m1', -1, np.int64), C('b_11', [1, 1], np.int64), C('b_sc', [], np.int64), C('b_eos', 2, np.int64), C('b_z', [0], np.int64), C('b_u', [1], np.int64),
    C('max', 608, np.int64), C('vrai', True, np.bool_), C('un', [[1]], np.int64), C('zero', [[0]], np.int64), C('l0', [0], np.int64), nh.from_array(np.zeros((1, 8, 0, 64), np.float32), 'vide')]
boucle = h.make_node('Loop', ['max', 'vrai', 'un', 'zero', 'zero', 'zero', 'zero', 'contexte', 'l0'] + ['vide'] * N, [f'f{i}' for i in range(len(etat))] + ['jetons', 'attentions'], body=corps)
ng = h.make_graph([boucle], 'decodeur', [vi('contexte', T.FLOAT, [1, None, 512])], [vi('jetons', T.INT64, [None, 1, 6]), libre('attentions', T.FLOAT)], init)
nm = h.make_model(ng, opset_imports=m.opset_import, ir_version=m.ir_version); onnx.save(nm, dest)
import onnxruntime as ort
s = ort.InferenceSession(dest); r = s.run(None, {'contexte': np.zeros((1, 1281, 512), np.float32)}); assert r[0].shape[1:] == (1, 6) and r[1].shape[1] == 2
