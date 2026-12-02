# CLAUDE.md — instructions for coding agents

Risk Explorer is a single-file, offline web app (plain JavaScript, no dependencies) that reads — and in optional write
mode edits — a BSI 200-3 cybersecurity risk analysis kept in an Excel workbook.

## Start here
1. Read the **Index** and **§0 Routing table** of [`ARCHITECTURE.md`](ARCHITECTURE.md).
2. Read only the sections the routing table lists for your task (always §1 and §15).
3. Use the recipes in §18 for common changes.

## Hard rules (do not break)
- **No network at runtime, no CDN.** Everything stays inline in one HTML file that works 100 % offline; the CSP must
  stay `default-src 'none'` with hash-pinned script/style (ARCHITECTURE §3, §14). The **only** extra source is
  `'wasm-unsafe-eval'` in `script-src`, for the MiniLisa search engine (owner decision 2026-12); never add
  `unsafe-inline`, `unsafe-eval`, `blob:` or URLs.
- **Libraries / external code are allowed only when vendored**: browser build stored in `src/vendor/` — or a bundle made
  by a committed script in `tools/` from exact versions (`node tools/vendor-minilisa.mjs <MiniLisa checkout>`) — exact
  version, license and SHA-256 recorded in `src/vendor/README.md`, inlined by `build.mjs` (ARCHITECTURE recipe 18.5).
  Large binaries (the WebAssembly engine and the model of MiniLisa) are **not** vendored: they are read from the models
  folder the user chooses, read only, and used only if their SHA-256 equals the pin in `src/js/05l-lisa.js`.
- **Nothing is modified by mistake.** Disk writes only through `safeWrite` / `safeAppendLog` / `writeWorkbookFile`
  (which call `rawWrite`) in `src/js/07w-write.js`, and only into `Risk Explorer save data/` of a folder the user picks
  (baselines/ and change-logs/ only in write mode; the search index and README.txt also in read-only mode, never the
  workbook). The only deletion is `safeDelete`, which accepts only kinds listed as deletable — today only the search
  index. Never add another write or delete path, another deletable kind (without the owner), or an overwrite of
  existing files. Workbook edits must go through the `ChangeSet` pipeline in `07z-edit.js` (preview → verify → write).
- **Browser storage**: only the theme (localStorage) and the workspaces the user saves explicitly (IndexedDB, written only
  in `wsWrite` of `07s-workspaces.js`: names + handles of the workbook, the requirements workbook and the models folder
  (read only) and of the
  folder chosen for the search index (its write access is asked again only by `reuseSaveFolder` in `07w-write.js`),
  nothing else). Workbook content, filters and the search index never go into browser storage (test S7).
- **Render workbook text only as text** (`h()` / `textContent`), never `innerHTML`.
- **UI, code and docs in English.** The project owner writes in Spanish — answer them in Spanish.
- **Never commit real workbooks, baselines or change logs**; fixtures and the sample are fictional.
- **Workbook editing is DEPRECATED and disabled in the UI** (`edit.enabled = false` in `src/js/07z-edit.js`, owner
  decision 2026-11). Keep the code (it will be rebuilt), do not extend it or re-enable it without the owner; the E tests
  switch it on only in the test build (`window.__rre.edit.enabled = true`).
- If a requested change has a technical or logical ambiguity (especially anything that writes to the workbook), stop
  and ask the owner before implementing.

## Commands
```bash
node build.mjs
node tests/run.cjs
python3 tests/make_fixtures.py
python3 tests/make_model_fixture.py
node tools/vendor-minilisa.mjs ../MiniLisa
```
Build → `dist/risk-register-explorer.html`. Tests need Playwright + Chromium and Python openpyxl (fixtures also need
LibreOffice; the model fixture needs onnx, tokenizers, numpy). The first test run fetches the ONNX Runtime engine
(27 MB) once with npm into `tests/.cache/` (git-ignored, checked by SHA-256). File load order = alphabetical file names in
`src/js/` (ARCHITECTURE §3).

## Definition of done
- `node tests/run.cjs` green; new rules/editable fields have a test (`tests/TEST_PLAN.md` updated).
- `dist/risk-register-explorer.html` rebuilt and committed.
- `README.md` and `ARCHITECTURE.md` updated where behaviour or structure changed (add a decision to §16 if you made one).
