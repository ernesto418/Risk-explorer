# Third-party code (vendored)

Libraries and other external code are allowed **only if they are stored here and inlined into the built HTML**, so the
downloaded `dist/risk-register-explorer.html` keeps working 100 % offline.

Rules:
- Put the **browser build** of the library here as a file (`*.js` UMD/IIFE build that defines a global, `*.css`).
  When the library only ships ES modules, the file may be a **bundle made by a committed, reproducible script** in
  `tools/` that installs exact versions and writes the file (e.g. `tools/vendor-minilisa.mjs`, esbuild IIFE). Never edit
  such a file by hand: change the script and run it again.
  `node build.mjs` inlines every `src/vendor/*.js` / `*.css` (alphabetical order) **before** the app code.
- Large binaries (the WebAssembly engine and the model of the MiniLisa search, ~27 MB + ~120 MB) are **not** vendored:
  the app reads them from the models folder the user chooses (read only) and accepts them only if their SHA-256 equals
  the pinned value (`ENGINE_SHA256`, `MODEL_SHA256` in `src/js/05l-lisa.js`). License texts are in `licenses/`.
- `transformers-*.js` leaves out the unused Mistral 3 class (`Mistral3` + `ForConditionalGeneration`; never written in one
  piece in this repository): GitHub secret scanning takes its
  32-character name for a Mistral AI API key and blocks the push. `tools/vendor-minilisa.mjs` comments it out (with the
  reason) before bundling and fails if the library no longer matches.
- Never load anything at runtime from a URL (no CDN `<script src>`, no `import()` of URLs, no fetch of fonts/data).
  The CSP (`default-src 'none'`, `connect-src 'none'`) blocks it anyway, and test S3 fails on external references.
- Pin an exact version and record it in the table below with source, license and SHA-256 of the file.
- Use only licenses that allow redistribution inside the HTML (MIT, BSD, Apache-2.0, ISC…); keep the license header
  in the file.
- A library must not write to disk or bypass the guarded write functions (ARCHITECTURE §10); it must not render
  workbook text as HTML (§14).
- Prefer small, dependency-free libraries; check the size impact on the single file.

| File | Library | Version | Source | License | SHA-256 |
|---|---|---|---|---|---|
| minilisa-search-15ba9d5.js | MiniLisa search algorithms (analyzer, BM25, vector search, fusion) | commit 15ba9d5cabdd | github.com/ernesto418/MiniLisa src/algorithms, bundled by tools/vendor-minilisa.mjs | MIT | 5727786d04d8c9ff9972adb4c927813a6cd42056ffca585d05bb0beb00ce83bd |
| transformers-4.3.2.js | Transformers.js + ONNX Runtime Web (bundle build; Mistral 3 class left out, see the script) | 4.3.2 / 1.31.0-dev.20260914-8d85527a0 | npm @huggingface/transformers, onnxruntime-web, onnxruntime-common; bundled by tools/vendor-minilisa.mjs | Apache-2.0 / MIT | 3efd4d336ebc31be3746330f0fd1741f6a8f3724a57d5b245b3485ef4f1b8bee |
