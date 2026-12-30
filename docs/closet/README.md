# Closet

A separate Home Screen app served at `/accountability-tracker/closet/`. Plain HTML, CSS and JavaScript, with no build step: this folder is both the source and what GitHub Pages serves.

- `index.html`, `app.css`, `app.js`: the app
- `rules.js`: how outfits are chosen: reads his plans, learns from his thumbs (no AI). Also runs in Node for the tests
- `cutout.js`, `cutout-worker.js`: turn a photo into a clean cutout on the device (the worker runs the model; the other tidies the edges and measures the color)
- `zip.js`: "Download everything"
- `sw.js`, `manifest.json`, icons: Home Screen install and offline opening
- `AI-PHOTOS.md`: setting up AI-made product photos (optional, paid)
- `backup.gs`, `BACKUP.md`: nightly copy to Google Drive

## Third-party files (`vendor/`)

| File | What | License | SHA-256 |
|---|---|---|---|
| `ort.js` | ONNX Runtime Web 1.20.1 | MIT | `f28b6bdd344d5e1d7af3df8cb84729adb1a6ce9b4e506e878165dfdca1dc501a` |
| `ort-glue.js` | ONNX Runtime Web 1.20.1 | MIT | `745eb7c0ce6f18a6aa521971b2877babc7ffb27eecb58ab3bc6e5ef4692672e8` |
| `ort.wasm` | ONNX Runtime Web 1.20.1 | MIT | `207d02be4591c156b0a98f024f3d58005b5b04c92274d759fb390338c63559ea` |
| `isnet-768-q8.onnx` | IS-Net general use (DIS, Qin et al.), from rembg's release files; weights cut to 8 bits and input set to 768 px with `tools/closet_model.py` | Apache 2.0 | `d0547f3784eccd35380a64eb83c3d69c68f87deb295a4c8096d14fec1a5048b9` |
| `caslon-condensed.woff2` | Libre Caslon Condensed | OFL 1.1 | `c89e0d02d92d15f256f36c2e3a6dc6d3b60c1e0169aa93b3724b4e21a37156b6` |
| `hanken-grotesk.woff2` | Hanken Grotesk | OFL 1.1 | `d13336905b9d4300fcc457ec86a8d1ae52b64ee16fa9e208c6e81e061af51c85` |
