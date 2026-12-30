/* Finds the garment in a photo, off the main thread so the app stays responsive.
   Model: IS-Net general use (DIS), Apache 2.0, 8-bit weights at 768 px. Runtime: ONNX Runtime Web, MIT. */
let session;
const here = p => new URL(p, self.location.href).href, bytes = async p => { const r = await fetch(here(p)); if (!r.ok) throw new Error('load ' + p); return r.arrayBuffer(); };
const open = () => session ||= (async () => {
  importScripts(here('vendor/ort.js'));
  const [wasm, model] = await Promise.all([bytes('vendor/ort.wasm'), bytes('vendor/isnet-768-q8.onnx')]);
  ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = { mjs: here('vendor/ort-glue.js') }; ort.env.wasm.wasmBinary = wasm;
  return ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'], enableMemPattern: false });
})().catch(e => { session = null; throw e; });
self.onmessage = async ({ data: { id, px, N } }) => {
  try {
    const s = await open(), t = new Float32Array(3 * N * N);
    for (let i = 0; i < N * N; i++) for (let j = 0; j < 3; j++) t[j * N * N + i] = px[i * 4 + j] / 255 - .5;
    const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', t, [1, 3, N, N]) }), raw = out[s.outputNames[0]].data, m = new Float32Array(N * N);
    let a = 1 / 0, b = -1 / 0; for (let i = 0; i < N * N; i++) { a = Math.min(a, raw[i]); b = Math.max(b, raw[i]); }
    for (let i = 0; i < N * N; i++) m[i] = (raw[i] - a) / (b - a || 1);
    self.postMessage({ id, m }, [m.buffer]);
  } catch (e) { self.postMessage({ id, error: String(e && e.message || e) }); }
};
