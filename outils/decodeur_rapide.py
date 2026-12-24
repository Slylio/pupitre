"""decodeur_boucle.onnx -> même calcul, sans travail répété (mêmes poids int8, même arithmétique quantifiée).
À chaque symbole, le modèle d'origine recopie les clés/valeurs d'attention croisée (8 couches x 2 x 1280x512 flottants) et y ajoute
une ligne K1/V1 toujours identique (context[:, :1]). Au pas n les clés valent donc [K, K1 répétée n fois].
Softmax sur n lignes égales = une seule ligne avec log(n) ajouté à son score : on garde [K, K1] fixes, hors de la boucle.
usage : decodeur_rapide.py source.onnx destination.onnx"""
import sys, onnx, numpy as np
from onnx import helper as h, numpy_helper as nh, TensorProto as T
src, dst = sys.argv[1:3]; m = onnx.load(src); g = m.graph; L = next(n for n in g.node if n.op_type == 'Loop'); corps = next(a.g for a in L.attribute if a.name == 'body')
N = list(corps.node); prod = {o: n for n in N for o in n.output}; C = 1280; init = {}; avant = []
def cst(nom, v): init[nom] = nh.from_array(np.asarray(v), nom); return nom
f32, i64 = np.float32, np.int64
cst('r_0', np.array([0], i64)); cst('r_1', np.array([1], i64)); cst('r_bthd', np.array([1, C + 1, 8, 64], i64)); cst('r_q', np.array([1, 1, 8, 64], i64)); cst('r_o', np.array([1, 1, 512], i64))
cst('r_ech', f32(0.125)); cst('r_unite', f32(1)); cst('r_zeros', np.zeros((1, 1, 1, C), f32)); cst('r_forme1', np.array([1, 1, 1, 1], i64))
cst('r_log', np.concatenate([[-1e9], np.log(np.arange(1, 609))]).astype(f32))
avant.append(h.make_node('Slice', ['contexte', 'r_0', 'r_1', 'r_1'], ['r_ctx1']))
def dehors(sortie, suffixe, ctx, faits):  # recopie hors boucle les nœuds qui ne dépendent que de context
    if sortie == 'context': return ctx
    if sortie not in prod: return sortie  # poids
    n = prod[sortie]
    if n.output[0] + suffixe not in faits:
        e = [dehors(i, suffixe, ctx, faits) for i in n.input]; c = onnx.NodeProto(); c.CopyFrom(n); c.name = ''
        del c.input[:]; c.input.extend(e); del c.output[:]; c.output.extend(o + suffixe for o in n.output); avant.append(c); faits.add(n.output[0] + suffixe)
    return sortie + suffixe
faits = set(); etat_retire = set(); neufs = []; score = {}
croix = [n for n in N if n.op_type == 'MultiHeadAttention' and not any(a.name == 'unidirectional' and a.i for a in n.attribute)]; assert len(croix) == 8
for k, n in enumerate(croix):
    for r, i, perm in (('k', n.input[1], [0, 2, 3, 1]), ('v', n.input[2], [0, 2, 1, 3])):
        a, b = dehors(i, '__plein', 'contexte', faits), dehors(i, '__un', 'r_ctx1', faits)
        avant += [h.make_node('Concat', [a, b], [f'r_{r}{k}a'], axis=1), h.make_node('Reshape', [f'r_{r}{k}a', 'r_bthd'], [f'r_{r}{k}b']), h.make_node('Transpose', [f'r_{r}{k}b'], [f'r_{r}{k}c'], perm=perm),
                  h.make_node('Mul', [f'r_{r}{k}c', 'r_ech' if r == 'k' else 'r_unite'], [f'r_{r}{k}'])]  # /racine(64) fait ici : 0,125 est exact en binaire, et le produit vecteur-matrice garde son chemin rapide
    etat_retire |= {n.input[6], n.input[7]}; score[n.output[1]] = f'r_s{k}'
remplace = {}
for n in N:
    if n in croix:
        k = croix.index(n)
        neufs += [h.make_node('Reshape', [n.input[0], 'r_q'], [f'r_q{k}a']), h.make_node('Transpose', [f'r_q{k}a'], [f'r_q{k}'], perm=[0, 2, 1, 3]), h.make_node('MatMul', [f'r_q{k}', f'r_k{k}'], [f'r_m{k}']),
                  h.make_node('Add', [f'r_m{k}', 'r_biais'], [f'r_f{k}']), h.make_node('Softmax', [f'r_f{k}'], [f'r_s{k}'], axis=-1),
                  h.make_node('MatMul', [f'r_s{k}', f'r_v{k}'], [f'r_o{k}a']), h.make_node('Transpose', [f'r_o{k}a'], [f'r_o{k}b'], perm=[0, 2, 1, 3]), h.make_node('Reshape', [f'r_o{k}b', 'r_o'], [n.output[0]])]
    elif n.op_type == 'Einsum':  # même produit que l'attention de la couche : on réutilise ses poids
        mul = next(x for x in N if n.output[0] in x.input); sm = next(x for x in N if mul.output[0] in x.input); assert (mul.op_type, sm.op_type) == ('Mul', 'Softmax')
        remplace[sm.output[0]] = score[n.input[1]]
    else: neufs.append(n)
for n in neufs:
    for i, x in enumerate(n.input):
        if x in remplace: n.input[i] = remplace[x]
neufs = [h.make_node('Gather', ['r_log', 'cache_len'], ['r_l']), h.make_node('Reshape', ['r_l', 'r_forme1'], ['r_l4']), h.make_node('Concat', ['r_zeros', 'r_l4'], ['r_biais'], axis=3)] + neufs
# variables de boucle devenues inutiles : context et les 16 caches croisés
noms = [i.name for i in corps.input][2:]; retire = etat_retire | {'context'}; garde = [k for k, x in enumerate(noms) if x not in retire]; ne = len(noms)
so = list(corps.output); gi = [corps.input[0], corps.input[1]] + [corps.input[2 + k] for k in garde]; go = [so[0]] + [so[1 + k] for k in garde] + so[1 + ne:]
gi, go = [onnx.ValueInfoProto.FromString(x.SerializeToString()) for x in gi], [onnx.ValueInfoProto.FromString(x.SerializeToString()) for x in go]
utiles = {x.name for x in go}; tri = []
for n in reversed(neufs):  # retire les nœuds morts
    if any(o in utiles for o in n.output): tri.append(n); utiles |= set(n.input); utiles |= {i for a in n.attribute if a.type == 5 for x in a.g.node for i in x.input}
tri = [onnx.NodeProto.FromString(n.SerializeToString()) for n in reversed(tri)]
li = list(L.input); lo = list(L.output); del L.input[:]; L.input.extend(li[:2] + [li[2 + k] for k in garde]); del L.output[:]; L.output.extend([lo[k] for k in garde] + lo[ne:])
del corps.node[:]; corps.node.extend(tri); del corps.input[:]; corps.input.extend(gi); del corps.output[:]; corps.output.extend(go)
boucle = onnx.NodeProto.FromString(L.SerializeToString()); del g.node[:]; g.node.extend(avant + [boucle]); g.initializer.extend(init.values())
vus = {i for n in list(g.node) + tri for i in n.input}
for i in [i for i in g.initializer if i.name not in vus]: g.initializer.remove(i)
g.input[0].type.tensor_type.shape.dim[1].dim_value = C; onnx.save(m, dst)
