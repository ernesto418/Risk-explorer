/* ---------------------------------------------------------------------------
 * 05l-lisa.js — MiniLisa search engine (used by the Linker helper columns).
 * One index over every object of the workbook; the text of an object = its own attributes (the values of “Any
 * attribute”, never its links). Keyword search: BM25 (always). Meaning-based search: multilingual-e5-small vectors and
 * cosine similarity, once the models folder is loaded. Both lists are fused with Reciprocal Rank Fusion, at most
 * LISA_LIMIT results — the algorithms are MiniLisa's own code (vendored, globalThis.MiniLisa).
 * Restriction: a search only considers the `allowed` objects (the column type, and the objects its filter keeps).
 * They are skipped while scoring — BM25 and cosine never score the others — so the best results among the allowed
 * objects are found, instead of filtering a list that was ranked over everything.
 * The model runs on Transformers.js + ONNX Runtime Web (vendored, globalThis.RRETransformers; the engine's JavaScript is
 * inside the vendored file). Its WebAssembly binary and the model files are read from the models folder the user
 * chooses (read only, MiniLisa's layout) and accepted only if their SHA-256 is the pinned one; anything else is refused.
 * Saved index: when the user chose the workbook's folder (07w-write.js, chooseSaveFolder) — also in read-only mode —
 * the vectors are kept in “Risk Explorer save data/<workbook>.<time>.rre-index.json” (safeWrite) with the SHA-256 of
 * the workbook and of the model and a hash of every object's text. The requirements of the requirements workbook
 * (04r-reqs.js) are indexed too and saved in their own file, “<requirements workbook>.<time>.rre-req-index.json”, so
 * each saved index belongs to one workbook (lisaSources). On loading, vectors of unchanged texts are reused;
 * changed objects keep their previous vector until the new one is computed; then the new index is saved and the older
 * ones are deleted (safeDelete; retried when another program holds them). Only the newest index of a workbook is kept.
 * A saved index is untrusted data: it is used only if format, model, dimensions and every vector check out.
 * ------------------------------------------------------------------------- */

/* the files of MiniLisa's models folder (dist/modelos: busqueda/ and runtime/) that the search needs */
const LISA_FILES = { onnx: 'model_quantized.onnx', tokenizer: 'tokenizer.json', tokenizerConfig: 'tokenizer_config.json', config: 'config.json', specialTokens: 'special_tokens_map.json', wasm: 'ort-wasm-simd-threaded.asyncify.wasm' };
const LISA_NEED = ['onnx', 'tokenizer', 'tokenizerConfig', 'config', 'wasm'];
/* pinned versions: ONNX Runtime Web 1.31.0-dev.20260914-8d85527a0 (the one in Transformers.js 4.3.2 and in MiniLisa's
   runtime folder) and multilingual-e5-small ONNX int8 as tested by MiniLisa (its THIRD_PARTY_NOTICES.md) */
const ENGINE_VERSION = '1.31.0-dev.20260914-8d85527a0', ENGINE_SHA256 = ['49871f5a4409519797e127440868a6d1923339d9185907f301a5b2a1d90af082'];
const MODEL_SHA256 = ['f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193'];
const LISA_LIMIT = 40, LISA_BATCH = 8, LISA_INDEX_FORMAT = 'risk-register-explorer/search-index', LISA_INDEX_MAX = 64e6;
const lisa = {
  M: null, reqs: null, docs: [], kw: null, // index of the current workbook and requirements: docs[i] = { o, text }
  status: 'off', msg: '', done: 0, dir: null, dirName: '', model: null, tok: null, dims: 0, vecs: null, has: null, gen: 0, load: 0, queue: Promise.resolve(),
  modelSha: '', hashes: null, reused: 0, computed: 0, computedBy: {}, saved: null, savedReq: null, idxNote: '', // saved index: what was reused / computed (per source), the files kept
  listeners: new Set(),
};
function lisaNotify() { for (const f of [...lisa.listeners]) f(); }
/** The text of an object for the search: its own attributes, like “Any attribute” of the content filters. */
function lisaText(o) { return fieldValues(o, fieldList(o.type)[0]).join('\n'); }
/** (Re)builds the keyword index when another workbook was read; vectors are computed again if the model is loaded. */
function lisaIndex() {
  if (!M || (lisa.M === M && lisa.reqs === M.reqs)) return;
  lisa.M = M; lisa.reqs = M.reqs; lisa.gen++;
  lisa.docs = ['risk', 'rmi', 'group', 'threat', 'assumption', 'component', 'req'].flatMap((t) => qPool(t)).map((o) => ({ o, text: lisaText(o) }));
  lisa.kw = new MiniLisa.KeywordIndex();
  lisa.kw.build(lisa.docs.map((d) => ({ x: d.text })), () => '');
  lisa.vecs = null; lisa.has = null; lisa.done = 0;
  if (lisa.model) lisaEmbedAll();
}

/* ---- models folder -------------------------------------------------------------------------------------------- */
async function lisaHash(file) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join(''); }
/** Finds the model files by name in the folder and its subfolders (as MiniLisa does), at most 4 levels deep. */
async function lisaScan(dir) {
  const files = {}, paths = {};
  const walk = async (d, depth, prefix) => {
    if (depth > 4) return;
    for await (const [name, hd] of d.entries()) {
      const p = prefix ? prefix + '/' + name : name;
      if (hd.kind === 'directory') { if (!name.startsWith('.')) await walk(hd, depth + 1, p); continue; }
      const k = Object.keys(LISA_FILES).find((x) => LISA_FILES[x] === name.toLowerCase());
      if (k && !files[k]) { files[k] = await hd.getFile(); paths[k] = p; }
    }
  };
  await walk(dir, 0, '');
  return { files, paths, missing: LISA_NEED.filter((k) => !files[k]).map((k) => LISA_FILES[k]) };
}
async function lisaPickFolder() {
  let dir;
  try { dir = await window.showDirectoryPicker({ id: 'rre-models', mode: 'read' }); } catch (e) { if (!e || e.name !== 'AbortError') toast('The folder could not be opened: ' + (e && e.message ? e.message : e), 'error'); return false; }
  return lisaLoadDir(dir);
}
const lisaFail = (msg) => { lisa.status = 'error'; lisa.msg = msg; lisaNotify(); toast(msg, 'error'); return false; };
/** Loads the search model from a models folder (a directory handle, read only). */
async function lisaLoadDir(dir) {
  const load = ++lisa.load;
  lisa.model = null; lisa.tok = null; lisa.vecs = null; lisa.has = null; lisa.dir = null; lisa.dirName = ''; lisa.gen++; // a new folder replaces the old one
  lisa.status = 'checking'; lisa.msg = 'Checking the files of “' + dir.name + '”…'; lisaNotify();
  let found;
  try { found = await lisaScan(dir); } catch (e) { return lisaFail('The models folder “' + dir.name + '” could not be read: ' + (e && e.message ? e.message : e)); }
  if (found.missing.length) return lisaFail('The folder “' + dir.name + '” is not a MiniLisa models folder: ' + found.missing.join(', ') + ' not found. Choose MiniLisa’s “modelos” folder (with busqueda/ and runtime/).');
  const f = found.files, engine = await lisaHash(f.wasm), model = await lisaHash(f.onnx);
  if (!ENGINE_SHA256.includes(engine)) return lisaFail('Refused: ' + found.paths.wasm + ' is not the expected engine (ONNX Runtime Web 1.31.0-dev.20260914, as in MiniLisa built with Transformers.js 4.3.2). SHA-256 ' + engine.slice(0, 16) + '…. Nothing was loaded.');
  lisa.modelSha = model;
  if (!MODEL_SHA256.includes(model)) return lisaFail('Refused: ' + found.paths.onnx + ' is not the tested version of the search model (multilingual-e5-small, ONNX int8). SHA-256 ' + model.slice(0, 16) + '…. Nothing was loaded.');
  if (load !== lisa.load) return false;
  lisa.status = 'loading'; lisa.msg = 'Loading the search model…'; lisaNotify();
  try {
    const { env, AutoTokenizer, AutoModel } = globalThis.RRETransformers, byName = {};
    for (const k of Object.keys(f)) byName[LISA_FILES[k]] = f[k];
    env.allowRemoteModels = false; env.allowLocalModels = true; env.useBrowserCache = false; env.useWasmCache = false; env.useFSCache = false;
    env.localModelPath = '/local-models/';
    /* the library asks for its files by URL; they are answered from the folder (no request ever leaves the page) */
    env.fetch = async (url) => { const n = String(url).split('?')[0].split('/').pop(), x = byName[n]; return x ? new Response(x, { status: 200, headers: { 'Content-Length': String(x.size) } }) : new Response('', { status: 404, statusText: 'Not Found' }); };
    const ort = env.backends.onnx;
    ort.wasm.numThreads = 1; ort.wasm.proxy = false;
    ort.wasm.wasmPaths = {}; // no URL: use the engine JavaScript inside the vendored file (Transformers.js defaults to a CDN)
    ort.wasm.wasmBinary = await f.wasm.arrayBuffer();
    const tok = await AutoTokenizer.from_pretrained('e5'), mdl = await AutoModel.from_pretrained('e5', { dtype: 'q8', device: 'wasm' });
    if (load !== lisa.load) return false;
    lisa.tok = tok; lisa.model = mdl; lisa.dims = 0;
    lisa.dims = (await lisaEmbed(['query: test']))[0].length;
  } catch (e) { lisa.model = null; console.error(e); return lisaFail('The search model could not be loaded: ' + (e && e.message ? e.message : e)); }
  lisa.dir = dir; lisa.dirName = dir.name || 'chosen folder';
  if (M) { lisa.M = null; lisaIndex(); } else { lisa.status = 'ready'; lisaNotify(); } // computes the vectors of the open workbook
  return true;
}
/** Embeddings (MiniLisa's method: mean of the token vectors, normalised); one model call at a time. */
function lisaEmbed(texts) {
  const run = async () => {
    const inp = lisa.tok(texts, { padding: true, truncation: true, max_length: 512 }), out = await lisa.model(inp);
    const hs = out.last_hidden_state, [B, T, D] = hs.dims, data = hs.data, mask = inp.attention_mask.data, res = [];
    for (let b = 0; b < B; b++) {
      const v = new Float32Array(D); let c = 0;
      for (let t = 0; t < T; t++) if (Number(mask[b * T + t])) { c++; const o = (b * T + t) * D; for (let d = 0; d < D; d++) v[d] += data[o + d]; }
      let n = 0; for (let d = 0; d < D; d++) { v[d] /= c || 1; n += v[d] * v[d]; }
      n = Math.sqrt(n) || 1; for (let d = 0; d < D; d++) v[d] /= n;
      res.push(v);
    }
    if (hs.dispose) hs.dispose();
    return res;
  };
  const p = lisa.queue.then(run, run);
  lisa.queue = p.catch(() => null);
  return p;
}
async function lisaEmbedAll() {
  const gen = lisa.gen, docs = lisa.docs, n = docs.length, D = lisa.dims;
  lisa.vecs = new Float32Array(n * D); lisa.has = new Uint8Array(n); lisa.done = 0; lisa.reused = 0; lisa.computed = 0; lisa.computedBy = {}; lisa.saved = null; lisa.savedReq = null; lisa.idxNote = '';
  lisa.status = 'indexing'; lisa.msg = ''; lisaNotify();
  const hashes = await Promise.all(docs.map((d) => sha256(new TextEncoder().encode('passage: ' + d.text))));
  const priors = {}; // the saved index of each source (risk workbook, requirements workbook)
  for (const src of lisaSources()) { try { priors[src.key] = await lisaReadIndex(src); } catch (e) { priors[src.key] = { name: null }; } }
  if (gen !== lisa.gen) return; // another workbook or model meanwhile
  lisa.hashes = hashes;
  const prior = { byHash: { get: (h) => lisaFind(priors, 'byHash', h) }, byKey: { get: (k) => lisaFind(priors, 'byKey', k) } };
  /* the saved index: same text = same vector; a changed object keeps its previous vector until the new one is computed */
  const todo = [];
  docs.forEach((d, i) => {
    const v = prior.byHash.get(hashes[i]);
    if (v) { lisa.vecs.set(v, i * D); lisa.has[i] = 1; lisa.reused++; return; }
    const old = prior.byKey.get(lisaKey(d.o));
    if (old) { lisa.vecs.set(old, i * D); lisa.has[i] = 1; }
    todo.push(i);
  });
  lisa.done = n - todo.length; lisaNotify();
  for (let j = 0; j < todo.length; j += LISA_BATCH) {
    const part = todo.slice(j, j + LISA_BATCH);
    let vs;
    try { vs = await lisaEmbed(part.map((i) => 'passage: ' + docs[i].text)); } catch (e) { console.error(e); lisaFail('The search index could not be built: ' + (e && e.message ? e.message : e)); return; }
    if (gen !== lisa.gen) return;
    vs.forEach((v, t) => { lisa.vecs.set(v, part[t] * D); lisa.has[part[t]] = 1; const k = lisaSrcKey(docs[part[t]].o); lisa.computedBy[k] = (lisa.computedBy[k] || 0) + 1; });
    lisa.computed += part.length; lisa.done += part.length;
    lisaNotify();
    await new Promise((r) => setTimeout(r, 0));
  }
  lisa.status = 'ready'; lisaNotify();
  await lisaPersist(priors);
}

/* ---- the saved index (in “Risk Explorer save data” of the folder chosen for it) ---------------------------------- */
const lisaKey = (o) => o.type + ':' + (o.key || o.id);
/* one saved index per workbook: the risk workbook (every object but the requirements) and, when one is open, the
   requirements workbook (the requirements) — with different endings, so the files of one never match the other */
const lisaSrcKey = (o) => (o.type === 'req' ? 'req' : 'wb');
const lisaSources = () => (!M ? [] : [{ key: 'wb', name: M.file.name, sha: state.hash, ext: '.rre-index.json', what: 'risk analysis' }]
  .concat(RQ.model ? [{ key: 'req', name: RQ.model.file.name, sha: RQ.hash, ext: '.rre-req-index.json', what: 'requirements' }] : []));
const lisaFind = (priors, map, k) => { for (const p of Object.values(priors)) { const v = p[map] && p[map].get(k); if (v) return v; } return null; };
const lisaBase = (name) => (String(name).replace(/\.(xlsx|xlsm)$/i, '').replace(/[^\w .-]+/g, '_').slice(0, 80) || 'workbook');
const lisaEsc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const lisaIndexRx = (src) => new RegExp('^' + lisaEsc(lisaBase(src.name)) + '\\.\\d{4}-\\d{2}-\\d{2}_\\d{6}-\\d{3}' + lisaEsc(src.ext) + '$');
function lisaEncode(v) { const b = new Uint8Array(v.buffer, v.byteOffset, v.byteLength); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); }
function lisaDecode(s) {
  try {
    const bin = atob(s);
    if (bin.length % 4) return null;
    const b = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    const v = new Float32Array(b.buffer);
    for (const x of v) if (!Number.isFinite(x)) return null;
    return v;
  } catch (e) { return null; }
}
/** The index files of one source (workbook) in the save folder, oldest first (none when no folder was chosen). */
async function lisaIndexFiles(src) {
  const root = saveRoot('index');
  if (!root || !M || !src) return { top: null, names: [] };
  let top;
  try { top = await root.getDirectoryHandle(SAVE_DIR); } catch (e) { return { top: null, names: [] }; }
  return { top, names: await listFiles(top, lisaIndexRx(src)) };
}
/** The newest saved index of one source made with the loaded model (default: the risk workbook). Untrusted: checked
    field by field, else ignored. */
async function lisaReadIndex(src) {
  const { top, names } = await lisaIndexFiles(src || lisaSources()[0]);
  for (const name of names.slice().reverse()) {
    try {
      const f = await (await top.getFileHandle(name)).getFile();
      if (f.size > LISA_INDEX_MAX) continue;
      const j = JSON.parse(await f.text());
      if (!j || j.format !== LISA_INDEX_FORMAT || j.version !== 1 || !j.model || j.model.sha256 !== lisa.modelSha || j.model.dims !== lisa.dims
        || !j.workbook || typeof j.workbook.sha256 !== 'string' || !Array.isArray(j.objects)) continue;
      const byHash = new Map(), byKey = new Map();
      for (const x of j.objects) {
        if (!x || typeof x.k !== 'string' || typeof x.h !== 'string' || typeof x.v !== 'string') continue;
        const v = lisaDecode(x.v);
        if (!v || v.length !== lisa.dims) continue;
        byHash.set(x.h, v); if (!byKey.has(x.k)) byKey.set(x.k, v);
      }
      return { name, workbookSha: j.workbook.sha256, byHash, byKey };
    } catch (e) { /* not a valid index: ignored */ }
  }
  return { name: null };
}
/** Saves the index of every source (risk workbook, requirements workbook) when a folder was chosen for it and its saved
    one is not up to date; then deletes the older ones of that source (only the newest index of a workbook is kept; one
    that another program holds is deleted on a later save). priors: the saved indexes read before, by source. */
async function lisaPersist(priors) {
  if (!saveRoot('index') || lisa.status !== 'ready' || !M || lisa.M !== M || lisa.reqs !== M.reqs || !lisa.hashes) return;
  const gen = lisa.gen, notes = [], kept = {};
  priors = priors || {};
  for (const src of lisaSources()) {
    let prior = priors[src.key];
    if (!prior) { try { prior = await lisaReadIndex(src); } catch (e) { prior = { name: null }; } }
    if (gen !== lisa.gen) return;
    let keep = prior.name, saved;
    if (!(prior.name && prior.workbookSha === src.sha && !lisa.computedBy[src.key])) {
      const now = new Date(), name = lisaBase(src.name) + '.' + stamp(now) + '-' + String(now.getMilliseconds()).padStart(3, '0') + src.ext, objects = [];
      lisa.docs.forEach((d, i) => { if (lisaSrcKey(d.o) === src.key) objects.push({ k: lisaKey(d.o), h: lisa.hashes[i], v: lisaEncode(lisa.vecs.subarray(i * lisa.dims, (i + 1) * lisa.dims)) }); });
      const data = JSON.stringify({ format: LISA_INDEX_FORMAT, version: 1, tool: 'Risk Register Explorer', created: now.toISOString(),
        note: 'Search index of the MiniLisa search (' + src.what + '). As confidential as the workbook: see README.txt.',
        workbook: { name: src.name, sha256: src.sha }, model: { name: 'multilingual-e5-small', sha256: lisa.modelSha, dims: lisa.dims }, objects });
      try { await safeWrite('index', name, data); } catch (e) { notes.push('The search index' + (src.key === 'req' ? ' of the requirements' : '') + ' could not be saved: ' + (e && e.message ? e.message : e)); continue; }
      if (gen !== lisa.gen) return;
      keep = name; saved = { name, fresh: true };
    } else saved = { name: prior.name, fresh: false };
    kept[src.key] = saved;
    const { names } = await lisaIndexFiles(src), failed = [];
    for (const n of names) if (n !== keep) { try { await safeDelete('index', n); } catch (e) { failed.push(n); } }
    if (failed.length) notes.push(plural(failed.length, 'older index', 'older indexes') + ' could not be deleted yet (in use by another program?): ' + failed.join(', ') + ' — retried at the next save.');
  }
  if (gen !== lisa.gen) return;
  /* published together, once the older files were dealt with */
  lisa.saved = kept.wb || null; lisa.savedReq = kept.req || null; lisa.idxNote = notes.join(' ');
  lisaNotify();
}

/* ---- search ----------------------------------------------------------------------------------------------------- */
/**
 * Searches the objects of one type. allowed: a Set of objects (the column's filter result) or null = every object of the
 * type; the others are skipped while scoring. Returns { hits: [{ o, kw: {rank, score}|null, sem: {rank, cos}|null }],
 * meaning (cosine used), sem (raw [docIndex, cosine] list), kwKeys } — the last two for the tests.
 */
async function lisaSearch(query, type, allowed) {
  lisaIndex();
  if (!M) return { hits: [], meaning: false, sem: [], kwKeys: [] };
  const q = String(query || '').trim(), mask = new Uint8Array(lisa.docs.length);
  lisa.docs.forEach((d, i) => { mask[i] = d.o.type === type && (!allowed || allowed.has(d.o)) ? 1 : 0; });
  if (!q) return { hits: [], meaning: false, sem: [], kwKeys: [] };
  const kw = lisa.kw.search(q, { infix: true, allowed: mask });
  MiniLisa.applyPhrases(kw.hits, kw.phrases, lisa.docs.map((d) => ({ x: d.text })));
  let sem = [];
  const meaning = !!(lisa.model && lisa.has && lisa.dims);
  if (meaning) { const [qv] = await lisaEmbed(['query: ' + q]); sem = MiniLisa.vectorSearch(qv, lisa.vecs, lisa.has, lisa.dims, mask); }
  return { hits: MiniLisa.fuse(kw.hits, sem, LISA_LIMIT).map((x) => ({ o: lisa.docs[x.i].o, kw: x.kw ? { rank: x.kwRank, score: x.kw.score } : null, sem: x.sem != null ? { rank: x.semRank, cos: x.sem } : null })),
    meaning, sem, kwKeys: [...kw.hits.keys()] };
}
