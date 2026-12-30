"""Rebuilds docs/closet/vendor/isnet-768-q8.onnx, the Closet app's background remover.
pip install onnx onnxruntime; download isnet-general-use.onnx from
https://github.com/danielgatis/rembg/releases/tag/v0.0.0, then:
    python3 tools/closet_model.py isnet-general-use.onnx docs/closet/vendor/isnet-768-q8.onnx
Keeps only the final mask, cuts the weights to 8 bits, and sets the input to 768 px (the resize
steps inside the model have their sizes written in, so those are scaled too)."""
import os, sys, tempfile
import numpy as np, onnx
from onnx import numpy_helper as nh
from onnxruntime.quantization import quantize_dynamic, QuantType

src, dst, N = sys.argv[1], sys.argv[2], 768
m = onnx.load(src)
mask = m.graph.output[0]
del m.graph.output[:]
m.graph.output.append(mask)
del m.graph.value_info[:]
with tempfile.TemporaryDirectory() as tmp:
    a, b = os.path.join(tmp, "a.onnx"), os.path.join(tmp, "b.onnx")
    onnx.save(m, a)
    quantize_dynamic(a, b, weight_type=QuantType.QUInt8)
    m = onnx.load(b)

init = {i.name: i for i in m.graph.initializer}
const = {n.output[0]: n for n in m.graph.node if n.op_type == "Constant"}
made_by = {o: n for n in m.graph.node for o in n.output}
done = set()

def scale(name):
    if not name or name in done:
        return
    t = init.get(name) or (const[name].attribute[0].t if name in const else None)
    if t is None:
        n = made_by.get(name)
        if n is not None and n.op_type == "Concat":
            for i in n.input:
                scale(i)
        return
    a = nh.to_array(t)
    if a.dtype == np.int64 and a.size and a.min() >= 8:
        t.CopyFrom(nh.from_array((a * N // 1024).astype("int64"), t.name))
        done.add(name)

for n in m.graph.node:
    if n.op_type == "Resize" and len(n.input) > 3:
        scale(n.input[3])
for v in (m.graph.input[0], m.graph.output[0]):
    for i in (2, 3):
        v.type.tensor_type.shape.dim[i].dim_value = N
del m.graph.value_info[:]
onnx.save(m, dst)
print(f"{dst}: {os.path.getsize(dst) / 1e6:.0f} MB, {len(done)} sizes scaled")
