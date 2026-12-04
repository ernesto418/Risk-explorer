#!/usr/bin/env node
/* Applies and validates the automated tests of Risk Register Explorer.
   Usage:  node tests/run.cjs        (Node 18+, Playwright with Chromium: npm i -D playwright)
   Output: PASS/FAIL per test, tests/results/report.json and report.md, exit code 1 if anything fails.
   The tests only use the fictional fixtures in tests/fixtures and a private in-browser folder (OPFS):
   no real workbook or repository folder is ever touched. */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), fx = (n) => path.join(__dirname, 'fixtures', n);
const DIST = path.join(ROOT, 'dist', 'risk-register-explorer.html'), TEST = path.join(ROOT, 'dist', 'risk-register-explorer.test.html');
const results = [];
const assert = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), m + ' — expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
async function test(id, name, fn) {
  const t0 = Date.now(); let ok = true, note = '';
  try { note = (await fn()) || ''; } catch (e) { ok = false; note = String((e && e.message) || e).split('\n')[0]; }
  results.push({ id, name, ok, note, ms: Date.now() - t0 });
  console.log((ok ? 'PASS  ' : 'FAIL  ') + id.padEnd(4) + name + (ok ? '' : '\n        -> ' + note));
}
/* Runs inside every page before the app: records every file-system write, CSP violation, and offers a private test folder. */
const INIT = () => {
  window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
  const spy = window.__spy = { writes: [], creates: [], removes: [], paused: false };
  if (typeof FileSystemFileHandle !== 'undefined') {
    const P = FileSystemFileHandle.prototype, D = FileSystemDirectoryHandle.prototype, cw = P.createWritable, gf = D.getFileHandle, re = D.removeEntry;
    P.createWritable = function (...a) { if (!spy.paused) spy.writes.push(this.name); return cw.apply(this, a); };
    D.getFileHandle = function (n, o) { if (!spy.paused && o && o.create) spy.creates.push(n); return gf.call(this, n, o); };
    D.removeEntry = function (...a) { if (!spy.paused && window.__failRemove) return Promise.reject(new DOMException('The file is in use by another program (test)', 'NoModificationAllowedError')); if (!spy.paused) spy.removes.push(String(a[0])); return re.apply(this, a); };
  }
  const root = () => navigator.storage.getDirectory();
  window.__t = {
    async clear() { spy.paused = true; const r = await root(); const names = []; for await (const [n] of r.entries()) names.push(n); for (const n of names) await r.removeEntry(n, { recursive: true }); spy.paused = false; },
    async put(name, b64) { spy.paused = true; const fh = await (await root()).getFileHandle(name, { create: true }); const w = await fh.createWritable(); await w.write(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))); await w.close(); spy.paused = false; },
    async putPart(p, b64, append) { spy.paused = true; const parts = p.split('/'); let d = await root(); for (const x of parts.slice(0, -1)) d = await d.getDirectoryHandle(x, { create: true });
      const fh = await d.getFileHandle(parts[parts.length - 1], { create: true }), w = await fh.createWritable({ keepExistingData: !!append }); if (append) await w.seek((await fh.getFile()).size);
      await w.write(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))); await w.close(); spy.paused = false; },
    async tree() { const out = {}; const walk = async (dir, pre) => { for await (const [n, hd] of dir.entries()) { if (hd.kind === 'directory') await walk(hd, pre + n + '/'); else { const d = await crypto.subtle.digest('SHA-256', await (await hd.getFile()).arrayBuffer()); out[pre + n] = [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join(''); } } }; await walk(await root(), ''); return out; },
    async get(p) { const parts = p.split('/'); let d = await root(); for (const s of parts.slice(0, -1)) d = await d.getDirectoryHandle(s); const b = new Uint8Array(await (await (await d.getFileHandle(parts[parts.length - 1])).getFile()).arrayBuffer()); let x = ''; for (const c of b) x += String.fromCharCode(c); return btoa(x); },
    async read(p) { const parts = p.split('/'); let d = await root(); for (const s of parts.slice(0, -1)) d = await d.getDirectoryHandle(s); return (await (await d.getFileHandle(parts[parts.length - 1])).getFile()).text(); },
  };
  window.showOpenFilePicker = async (o) => [await (await root()).getFileHandle(o && o.id === 'rre-requirements' ? 'requirements.xlsx' : 'workbook.xlsx')]; // “Requirements…” asks with its own id
  window.showDirectoryPicker = async () => root();
};
const SD = 'Risk Explorer save data/'; // every file the tool writes is in this folder
const VIEWS = ['overview', 'matrix', 'risks', 'threats', 'mitigations', 'assumptions', 'components', 'connections', 'linker', 'history', 'issues', 'settings'];
const nav = async (page, v) => { await page.evaluate((x) => { location.hash = '#/' + x; }, v); await page.waitForTimeout(150); };
const load = async (page, url, file) => { await page.goto(url); await page.setInputFiles('#file-input', file); await page.waitForSelector('.topbar', { timeout: 8000 }); };

(async () => {
  execFileSync('node', ['build.mjs'], { cwd: ROOT }); execFileSync('node', ['build.mjs', '--test'], { cwd: ROOT });
  const src = fs.readdirSync(path.join(ROOT, 'src/js')).filter((f) => f.endsWith('.js')).map((f) => ({ f, s: fs.readFileSync(path.join(ROOT, 'src/js', f), 'utf8') }));

  /* ---------- static guarantees ---------- */
  await test('S1', 'Source: no network, HTML-injection, delete or save-as APIs anywhere (deleting only in safeDelete, only the search index)', () => {
    const bad = /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|importScripts|innerHTML|outerHTML|insertAdjacentHTML|\beval\s*\(|new Function|document\.write|removeEntry|showSaveFilePicker|\.move\s*\(/;
    for (const { f, s } of src) {
      /* the one exception: removeEntry inside safeDelete (07w-write.js), which only deletes the listed kinds (the search index) */
      const t = f === '07w-write.js' ? s.replace(/async function safeDelete[\s\S]*?\n}\n/, '') : s;
      const m = bad.exec(t); assert(!m, f + ' contains forbidden API “' + (m && m[0]) + '”');
    }
    const w = src.find((x) => x.f === '07w-write.js').s, del = /async function safeDelete[\s\S]*?\n}\n/.exec(w)[0];
    eq([(w.match(/removeEntry/g) || []).length, (del.match(/removeEntry\(name\)/g) || []).length], [1, 1], 'removeEntry: once, inside safeDelete');
    eq(src.filter((x) => /safeDelete\(/.test(x.s) && x.f !== '07w-write.js').map((x) => [x.f, x.s.match(/safeDelete\([^)]*\)/g)]), [['05l-lisa.js', ["safeDelete('index', n)"]]], 'safeDelete is called only for the search index');
    assert(w.split('\n').some((l) => /^\s*index: \{/.test(l) && l.includes('deletable: true')) && (w.match(/deletable: true/g) || []).length === 1, 'only the search index is a deletable kind');
  });
  await test('S2', 'Source: disk writes exist only inside safeWrite() in 07w-write.js', () => {
    for (const { f, s } of src) {
      const n = (s.match(/createWritable/g) || []).length, c = (s.match(/getFileHandle\([^)]*create:\s*true/g) || []).length, rw = (s.match(/readwrite/g) || []).length - (s.match(/\.transaction\(WS_STORE, 'readwrite'\)/g) || []).length; // IndexedDB (S7), not the disk
      if (f === '07w-write.js') { eq([n, c, rw], [1, 1, 5], 'write API occurrences in ' + f); // readwrite: write mode's folder, the workbook save, the index folder (chosen, and reopened from a workspace: query + request) const rw2 = s.slice(s.indexOf('async function rawWrite'), s.indexOf('async function safeAppendLog')); assert(rw2.includes('createWritable'), 'createWritable is not inside rawWrite');
        const callers = s.split(/\n(?=(?:async )?function )/).filter((c) => /await rawWrite\(/.test(c)).map((c) => /function (\w+)/.exec(c)[1]).sort(); eq(callers, ['safeAppendLog', 'safeWrite', 'writeWorkbookFile'], 'functions that call rawWrite'); }
      else { eq([n, c, rw], [0, 0, 0], 'write API occurrences in ' + f); assert(!/rawWrite\(/.test(s), f + ' calls rawWrite'); assert(f === '07z-edit.js' || !/writeWorkbookFile\(/.test(s), f + ' writes the workbook'); }
    }
  });
  await test('S3', 'Build: Content-Security-Policy blocks all network access and pins script and style by hash (WebAssembly allowed, nothing else)', () => {
    const html = fs.readFileSync(DIST, 'utf8'), csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
    for (const d of ["default-src 'none'", "connect-src 'none'", "object-src 'none'", "form-action 'none'"]) assert(csp.includes(d), 'CSP lacks ' + d);
    const h64 = (s) => "'sha256-" + crypto.createHash('sha256').update(s, 'utf8').digest('base64') + "'";
    assert(csp.includes(h64(/<script>([\s\S]*)<\/script>/.exec(html)[1])), 'script hash not in CSP'); assert(csp.includes(h64(/<style>([\s\S]*?)<\/style>/.exec(html)[1])), 'style hash not in CSP');
    /* the only exception: 'wasm-unsafe-eval' lets the embedded script compile WebAssembly (MiniLisa's engine) — no JS eval, no other source */
    eq(/script-src ([^;]+)/.exec(csp)[1].trim().split(/\s+/).slice(1), ["'wasm-unsafe-eval'"], 'script-src besides the script hash');
    assert(!/unsafe-inline|unsafe-eval|https?:|blob:/.test(csp.replace(" 'wasm-unsafe-eval'", '')), 'CSP allows inline/eval/remote sources'); assert(!/<script[^>]+src=|<link[^>]+href="(?!data:)/.test(html), 'external resource referenced');
  });

  await test('S6', 'Vendored code: every file in src/vendor is registered with version, license and SHA-256', () => {
    const vdir = path.join(ROOT, 'src', 'vendor'); if (!fs.existsSync(vdir)) return 'no vendored code';
    const files = fs.readdirSync(vdir).filter((f) => /\.(js|css)$/.test(f)), reg = fs.readFileSync(path.join(vdir, 'README.md'), 'utf8');
    for (const f of files) {
      const row = reg.split('\n').find((l) => l.startsWith('| ' + f + ' |')); assert(row, f + ' is not listed in src/vendor/README.md');
      const cells = row.split('|').map((x) => x.trim()); assert(cells.slice(2, 6).every((x) => x && x !== '—'), f + ': library, version, source and license are required');
      eq(cells[6], sha(fs.readFileSync(path.join(vdir, f))), f + ' SHA-256 in the registry');
    }
    return files.length + ' vendored file(s)';
  });
  await test('S7', 'Browser storage: only the theme (localStorage, 08-main.js) and saved workspaces (IndexedDB, only written in wsWrite of 07s-workspaces.js)', () => {
    for (const { f, s } of src) {
      const idb = (s.match(/indexedDB\./g) || []).length, ls = (s.match(/localStorage/g) || []).length, cache = /\bcaches\.|sessionStorage/.test(s);
      assert(!cache, f + ' uses another browser storage'); if (f !== '07s-workspaces.js') eq(idb, 0, 'IndexedDB use in ' + f); if (f !== '08-main.js') eq(ls, 0, 'localStorage use in ' + f);
    }
    const w = src.find((x) => x.f === '07s-workspaces.js').s;
    eq((w.match(/'readwrite'/g) || []).length, 1, 'IndexedDB write transactions'); assert(/async function wsWrite[\s\S]*?'readwrite'[\s\S]*?\n}/.test(w), 'the write transaction is outside wsWrite');
    eq(((w.match(/wsWrite\(/g) || []).length), 3, 'wsWrite callers (wsPut, wsDel) + definition');
    assert(!/getFileHandle|createWritable|requestPermission\(\{ mode: 'readwrite'/.test(w), 'workspaces write files or ask for write access');
  });
  const browser = await chromium.launch();
  const server = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(fs.readFileSync(TEST)); });
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const URL_T = 'http://127.0.0.1:' + server.address().port + '/', FILE_D = 'file://' + DIST, FILE_T = 'file://' + TEST;
  const newPage = async () => { const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } }); await ctx.addInitScript(INIT); const page = await ctx.newPage(); page.errors = []; page.reqs = []; page.on('pageerror', (e) => page.errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); }); page.on('request', (r) => page.reqs.push(r.url())); return page; };

  /* ---------- read-only behaviour of the shipped file ---------- */
  let page = await newPage();
  await test('S4', 'Read-only session (shipped file): no disk write, no network request, no script error', async () => {
    await load(page, FILE_D, fx('sample.xlsx')); await page.setInputFiles('#req-input', fx('requirements.xlsx')); await page.waitForSelector('#req-chip'); // the requirements workbook too
    for (const v of VIEWS) { await nav(page, v); const c = page.locator('.obj-head').first(); if (await c.count()) { await c.click(); const k = page.locator('.obj-body .chip').first(); if (await k.count()) { await k.click(); await page.keyboard.press('Escape'); } } }
    const st = await page.evaluate(async () => ({ spy: window.__spy, csp: window.__csp, ls: Object.keys(localStorage), idb: (await indexedDB.databases()).map((d) => d.name) }));
    eq([st.spy.writes, st.spy.creates, st.spy.removes], [[], [], []], 'file-system writes in read-only mode'); eq(st.csp, [], 'CSP violations'); eq(st.idb, [], 'IndexedDB databases (workspaces are created only by Save)');
    assert(st.ls.every((k) => k === 'rre-theme'), 'unexpected localStorage keys ' + st.ls); eq(page.reqs.filter((u) => !u.startsWith('file://')), [], 'non-local requests'); eq(page.errors, [], 'script errors');
  });
  await test('S5', 'Markup inside cells is displayed as text and never executed', async () => {
    await load(page, FILE_D, fx('xss.xlsx'));
    for (const v of VIEWS) await nav(page, v);
    await nav(page, 'risks'); await page.locator('.obj-head').first().click();
    const r = await page.evaluate(() => ({ x: window.__xss, n: document.querySelectorAll('#app img, #app script, #app iframe, #app svg[onload], #app [onmouseover], #app [onerror]').length, shown: document.body.textContent.includes('<img src=x onerror') }));
    eq([r.x === undefined, r.n, r.shown], [true, 0, true], 'injection check'); eq(page.errors, [], 'script errors');
  });
  await page.context().close();

  /* ---------- functional checks (test build exposes the model) ---------- */
  page = await newPage();
  const model = () => page.evaluate(() => { const { M } = window.__rre.state(); return { n: [M.threats.length, M.risks.length, M.rmis.length, M.groups.length, M.assumptions.length, M.components.length], codes: [...new Set(M.issues.map((i) => i.code))].sort(), cats: M.stats.cats, snap: JSON.stringify(window.__rre.snapshot(M)), sheets: M.sheetReport.map((s) => s.name + ':' + (s.role || 'ignored')) }; });
  let base = null;
  await test('F1', 'Sample workbook: sheets recognised, Beta sheet ignored, object counts as expected', async () => {
    await load(page, FILE_T, fx('sample.xlsx')); base = await model();
    eq(base.n, [19, 41, 42, 10, 10, 8], 'threats/risks/items (active)/groups/assumptions/components'); assert(base.sheets.includes('Assumed Risks Beta:ignored'), 'Beta sheet not ignored: ' + base.sheets);
  });
  await test('F2', 'Every seeded mistake of the sample is reported by its check', async () => {
    const want = ['C_ASSUMPTION_UNKNOWN', 'C_DUP_ID', 'C_INDEX', 'C_NOT_IN_GROUP', 'C_RMI_UNKNOWN', 'C_REDUCTION', 'C_THREAT_MISMATCH', 'F_ASSUMPTION_REF', 'F_RMI_REF', 'F_VALUE', 'W_AFTER_HIGHER', 'W_DUP_LINE', 'W_DUP_TEXT', 'W_MISSING', 'W_MULTI_GROUP', 'W_NOT_FORMULA', 'W_RELEVANCE', 'W_SIMILAR_NAME', 'W_UNUSED_ASSUMPTION', 'W_UNUSED_GROUP', 'W_UNUSED_RMI'];
    const miss = want.filter((c) => !base.codes.includes(c)); eq(miss, [], 'checks that did not fire');
    eq(base.codes.filter((c) => /^(F_BULLET|F_INTRO|F_EMPTY_ITEM|C_NO_MATCH|C_RMI_GROUPS|W_UNCACHED)$/.test(c)), [], 'text-based or obsolete checks that fired');
    const ui = await page.evaluate(() => [...document.querySelectorAll('.counter b')].map((b) => +b.textContent)); eq(ui, [base.cats.format, base.cats.consistency, base.cats.warning], 'top-bar counters vs model');
  });
  await test('F3', 'Reader: Excel-style (rich text, CR escapes) and LibreOffice copies give the identical model', async () => {
    for (const f of ['libreoffice-copy.xlsx', 'excel-style.xlsx']) { await load(page, FILE_T, fx(f)); const m = await model(); assert(m.snap === base.snap, f + ' differs from sample.xlsx'); eq(m.cats, base.cats, f + ' findings'); }
  });
  await test('F4', 'Risk matrix: chips in the cells equal the risks of the model, risks/threats switch works', async () => {
    await load(page, FILE_T, fx('sample.xlsx')); await nav(page, 'matrix');
    const r = await page.evaluate(() => { const { M } = window.__rre.state(); return { chips: document.querySelectorAll('.mx .mchip:not(.more)').length, placed: M.risks.filter((x) => x.freq && x.effect).length }; }); eq(r.chips, r.placed, 'risk chips');
    await page.click('.seg button:has-text("Threats")'); assert(await page.locator('.mx .mchip.th').count() > 0, 'no threat chips');
  });
  await test('F5', 'Connections: hover and multi-focus follow only the links of the risk analysis', async () => {
    await nav(page, 'connections'); await page.click('.seg.multi button:has-text("Components")'); await page.waitForTimeout(200);
    await page.hover('.fnode.t-component:has-text("Edge Gateway")'); await page.waitForTimeout(150);
    const hov = await page.evaluate(() => { const { M } = window.__rre.state(); const exp = M.by.component.get('Edge Gateway').risks.filter((r) => !r.notRelevant).map((r) => r.id).sort(); /* “Hide not relevant” is on by default */ return { hl: [...document.querySelectorAll('.fnode.hl.t-risk .fnode-id')].map((x) => x.textContent).sort(), exp }; }); eq(hov.hl, hov.exp, 'highlighted risks');
    await page.click('.fnode.t-component:has-text("Edge Gateway")'); await page.waitForTimeout(500); await page.click('.fnode.t-threat >> nth=1'); await page.waitForTimeout(500);
    const foc = await page.evaluate(() => { const { M, state } = window.__rre.state(), f = state.ui.flow.focus, objs = window.__rre.Q.exprAtoms(f).map((x) => x.n.o); const exp = M.risks.filter((r) => !r.notRelevant && objs.every((o) => o.risks.includes(r))); /* two plain clicks = A AND B */ return { k: f.k, n: objs.length, shown: [...document.querySelectorAll('.fnode.t-risk .fnode-id')].map((x) => x.textContent).sort(), exp: exp.map((r) => r.id).sort() }; }); eq([foc.k, foc.n, foc.shown], ['and', 2, foc.exp], 'multi-focus risks');
  });
  await test('F7', 'Connections: Ctrl+click collects several threats, applied together on Ctrl release as OR', async () => {
    await page.click('.focusbar .btn:has-text("Show everything")'); await page.waitForTimeout(200);
    await page.keyboard.down('Control'); await page.click('.fnode.t-threat >> nth=0'); await page.click('.fnode.t-threat >> nth=1'); await page.waitForTimeout(150);
    const before = await page.evaluate(() => { const { state } = window.__rre.state(); return [state.ui.flow.focus, state.ui.flow.pending.length, !!document.getElementById('flow-pending')]; });
    eq(before, [null, 2, true], 'focus / pending / pending bar before Ctrl release');
    await page.keyboard.up('Control'); await page.waitForTimeout(250);
    const r = await page.evaluate(() => { const { M, state } = window.__rre.state(), f = state.ui.flow.focus, term = f && f.k === 'or' ? f.c.map((x) => x.o) : []; return { terms: f && f.k === 'or' ? 1 : 0, size: term.length, pending: state.ui.flow.pending.length,
      shown: [...document.querySelectorAll('.fnode.t-risk .fnode-id')].map((x) => x.textContent).sort(), exp: M.risks.filter((x) => term.includes(x.threat) && !x.notRelevant).map((x) => x.id).sort(), threats: document.querySelectorAll('.fnode.t-threat').length }; });
    eq([r.terms, r.size, r.pending, r.threats], [1, 2, 0, 2], 'terms / objects in term / pending / threats shown'); eq(r.shown, r.exp, 'risks = union of both threats'); assert(r.exp.length > 0, 'no risks');
    await page.click('.fnode.t-component >> nth=0').catch(() => {}); await page.waitForTimeout(500);
  });
  await test('F8', 'Connections: double-click opens the details without changing the focus', async () => {
    await page.click('.focusbar .btn:has-text("Show everything")').catch(() => {}); await page.waitForTimeout(200);
    const id = await page.locator('.fnode.t-threat >> nth=2 >> .fnode-id').textContent();
    await page.dblclick('.fnode.t-threat >> nth=2'); await page.waitForTimeout(500);
    const r = await page.evaluate(() => ({ focus: window.__rre.Q.exprAtoms(window.__rre.state().state.ui.flow.focus).length, drawer: (document.querySelector('.drawer .dr-id') || {}).textContent }));
    eq([r.focus, r.drawer], [0, id], 'focus terms / opened object'); await page.keyboard.press('Escape');
    const bb = await page.locator('.fnode.t-threat >> nth=2').boundingBox(); const cx = bb.x + bb.width / 2, cy = bb.y + bb.height / 2;
    await page.mouse.click(cx, cy); await page.waitForTimeout(400); await page.mouse.click(cx, cy); await page.waitForTimeout(400);
    const slow = await page.evaluate(() => ({ focus: window.__rre.Q.exprAtoms(window.__rre.state().state.ui.flow.focus).length, drawer: (document.querySelector('.drawer .dr-id') || {}).textContent }));
    eq([slow.focus, slow.drawer], [0, id], 'slow double click: focus terms / opened object'); await page.keyboard.press('Escape'); await page.waitForTimeout(700);
    await page.click('.fnode.t-threat >> nth=2'); await page.waitForTimeout(500);
    eq(await page.evaluate(() => [window.__rre.Q.exprAtoms(window.__rre.state().state.ui.flow.focus).length, !!document.querySelector('.drawer')]), [1, false], 'single click still focuses');
  });
  await test('X1', 'Export to Excel: every module downloads a valid .xlsx; no disk write through the file-system API', async () => {
    await load(page, FILE_T, fx('sample.xlsx'));
    const dir = path.join(__dirname, 'results', 'exports'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const keys = await page.evaluate(() => Object.keys(window.__rre.EXPORTS)); const got = {};
    for (const k of keys) {
      await nav(page, k); await page.waitForTimeout(200);
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.click('#export-btn')]);
      const file = path.join(dir, dl.suggestedFilename()); await dl.saveAs(file);
      assert(/^RRE_.+_\d{4}-\d{2}-\d{2}_\d{6}\.xlsx$/.test(dl.suggestedFilename()), 'file name ' + dl.suggestedFilename()); got[k] = file;
    }
    const check = execFileSync('python3', ['-c', 'import sys,json\nfrom openpyxl import load_workbook\nout={}\nfor p in sys.argv[1:]:\n  wb=load_workbook(p)\n  out[p]={ws.title:ws.max_row-1 for ws in wb.worksheets}\nprint(json.dumps(out))', ...Object.values(got)]).toString();
    const rows = JSON.parse(check), byKey = {}; for (const k of keys) byKey[k] = rows[got[k]];
    /* every module's “Hide not relevant” is on by default: the exports leave out the same objects as the views */
    const exp = await page.evaluate(() => { const { M } = window.__rre.state(); const only = (o) => o.risks.length > 0 && o.risks.every((r) => r.notRelevant), rel = M.risks.filter((r) => !r.notRelevant);
      return { all: M.risks.length, risks: rel.length, threats: M.threats.filter((t) => !only(t)).length, groups: M.groups.filter((g) => !only(g)).length, rmis: M.rmis.filter((m) => !only(m)).length, assumptions: M.assumptions.length, components: M.components.length, issues: M.issues.length, links: rel.reduce((a, r) => a + r.items.length, 0) }; });
    eq([byKey.risks.Risks, byKey.risks['Risk-item links'], byKey.matrix.Positions, byKey.threats.Threats, byKey.mitigations['Mitigation groups'], byKey.mitigations['Mitigation items'], byKey.assumptions.Assumptions, byKey.components.Components, byKey.issues.Findings, byKey.connections.Paths],
      [exp.risks, exp.links, exp.all, exp.threats, exp.groups, exp.rmis, exp.assumptions, exp.components, exp.issues, exp.risks], 'rows per sheet');
    for (const k of keys) assert(byKey[k].About === 7, k + ': About sheet');
    eq(await page.evaluate(() => [window.__spy.writes.length, window.__spy.creates.length]), [0, 0], 'file-system writes during export'); eq(page.errors, [], 'script errors');
    return keys.length + ' modules exported';
  });
  await test('F10', 'Mitigation items: texts only from “Risk mitigations individual”, links only by RMI ID; unknown IDs reported once per use; text columns not read', async () => {
    const r = await page.evaluate(() => { const { M } = window.__rre.state(); const sheet = (n) => M.wb.sheets.find((x) => x.name === n);
      const msh = sheet('Risk mitigations individual'), master = new Map(msh.rows.slice(1).filter(Boolean).map((row) => [row[0], row[1]])), rc0 = msh.rows[0].indexOf('Removed');
      const removed = new Set(msh.rows.slice(1).filter((row) => row && /^yes$/i.test(String(row[rc0] == null ? '' : row[rc0]).trim())).map((row) => row[0]));
      const idCol = (sh) => { for (let i = 0; i < 10; i++) { const c = (sh.rows[i] || []).indexOf('RMI ID'); if (c >= 0) return c; } return -1; };
      const ra = sheet('Risik analysis Alpha'), rg = sheet('Risk Mitigation Groups'), rc = idCol(ra), gc = idCol(rg);
      /* independent reading of the RMI ID cells: lines that are exactly a master ID */
      const lines = (sh, c, row) => [...new Set(String(sh.rows[row][c] || '').split('\n').map((x) => x.trim()).filter((x) => master.has(x) && !removed.has(x)))];
      const exact = (items) => [...new Set(items.filter((o) => o.rmi.base && o.raw === o.rmi.id).map((o) => o.rmi.id))];
      const refs = M.risks.flatMap((k) => k.items).concat(M.groups.flatMap((g) => g.items));
      return { cols: rc >= 0 && gc >= 0, riskOk: M.risks.every((k) => JSON.stringify(exact(k.items)) === JSON.stringify(lines(ra, rc, k.row))), groupOk: M.groups.every((g) => JSON.stringify(exact(g.items)) === JSON.stringify(lines(rg, gc, g.row))),
        textOk: refs.filter((o) => o.rmi.base).every((o) => o.rmi.text === master.get(o.rmi.id) && o.text === o.rmi.text), unknown: refs.filter((o) => !o.rmi.base).length,
        nErr: M.issues.filter((i) => i.code === 'C_RMI_UNKNOWN').length, hint: M.issues.some((i) => i.code === 'C_RMI_UNKNOWN' && /^This is the text of RMI-\d+/.test(i.hint || '')),
        typed: M.issues.filter((i) => i.code === 'W_NOT_FORMULA').map((i) => i.refs[0].type).sort() }; });
    eq([r.cols, r.riskOk, r.groupOk, r.textOk, r.nErr], [true, true, true, true, r.unknown], 'RMI ID columns / risk links / group links / texts from the master list / one error per unknown ID');
    assert(r.unknown >= 3 && r.hint, 'sample should contain unknown IDs (incl. an item text instead of its ID)'); eq(r.typed, ['group', 'risk'], 'text cells typed instead of a formula');
  });
  await test('F9', 'Item → group only by the groups’ RMI ID column; used but in no group = consistency error; linked to no risk = warning (also when a group lists it)', async () => {
    const r = await page.evaluate(() => { const { M } = window.__rre.state();
      const wrong = M.rmis.filter((m) => JSON.stringify(m.groups.map((g) => g.id).sort()) !== JSON.stringify(M.groups.filter((g) => g.items.some((i) => i.rmi === m)).map((g) => g.id).sort())).length;
      const ni = M.issues.filter((i) => i.code === 'C_NOT_IN_GROUP'), un = M.issues.filter((i) => i.code === 'W_UNUSED_RMI');
      return { wrong, occWrong: M.risks.flatMap((k) => k.items).filter((o) => o.groups !== o.rmi.groups).length,
        ni: ni.map((i) => i.refs[0].id).sort(), expNi: M.rmis.filter((m) => m.base && m.risks.length && !m.groups.length).map((m) => m.id).sort(), niCats: [...new Set(ni.map((i) => i.cat))],
        un: un.map((i) => i.refs[0].id).sort(), expUn: M.rmis.filter((m) => m.base && !m.risks.length).map((m) => m.id).sort(), unCats: [...new Set(un.map((i) => i.cat))],
        unInGroup: un.filter((i) => i.refs.some((o) => o.type === 'group')).length, groupBadge: M.groups.some((g) => g.issues.some((i) => i.code === 'W_UNUSED_RMI')) }; });
    eq([r.wrong, r.occWrong, r.ni, r.niCats, r.un, r.unCats], [0, 0, r.expNi, ['consistency'], r.expUn, ['warning']], 'item-group links / C_NOT_IN_GROUP / W_UNUSED_RMI');
    assert(r.expNi.length > 0 && r.unInGroup > 0 && r.expUn.length > r.unInGroup && r.groupBadge, 'sample should contain: items in no group, unused items listed by a group and unused items in no group');
  });
  await test('F11', 'RMI ID cells: mis-typed references are format errors read as the intended ID; duplicates reported; formulas without results in unread columns ignored', async () => {
    const r = await page.evaluate(() => { const { M } = window.__rre.state(); const fmt = M.issues.filter((i) => i.code === 'F_RMI_REF'), rmiOf = (i) => i.refs.find((o) => o.type === 'rmi');
      return { kinds: [/not written exactly/, /only the RMI ID belongs/, /^Risk .*RMI IDs on one line/, /^Group .*RMI IDs on one line/].map((rx) => fmt.some((i) => rx.test(i.msg))),
        readAs: fmt.filter((i) => /read as/.test(i.msg)).every((i) => { const m = rmiOf(i); return m && m.base && i.msg.endsWith('(read as ' + m.id + ').'); }),
        split: fmt.filter((i) => /on one line/.test(i.msg)).every((i) => i.excerpt.split(/\s*[,;]\s*/).every((id) => i.refs[0].items.some((o) => o.rmi.id === id))),
        dup: M.issues.filter((i) => i.code === 'W_DUP_LINE').map((i) => i.refs[0].items.filter((o) => o.rmi === i.refs[1]).length),
        uncached: M.wb.sheets.reduce((a, x) => a + x.uncached.length, 0), uncachedIssue: M.issues.filter((i) => i.code === 'W_UNCACHED').length }; });
    eq([r.kinds, r.readAs, r.split, r.dup, r.uncachedIssue], [[true, true, true, true], true, true, [1], 0], 'kinds of format error / read as / IDs on one line all read / duplicate kept once / W_UNCACHED');
    assert(r.uncached > 0, 'the sample formulas should have no stored results');
  });
  await test('F12', '“Threat relevance” is an attribute of each risk: “not relevant” anywhere (any case) = not relevant; empty and look-alike texts are warnings and count as relevant', async () => {
    const r = await page.evaluate(() => { const { M } = window.__rre.state(); const sh = M.wb.sheets.find((x) => x.name === 'Risik analysis Alpha'), col = M.cols.risk.relevance, raw = (k) => String(sh.rows[k.row][col] == null ? '' : sh.rows[k.row][col]).trim();
      return { cls: M.risks.every((k) => k.notRelevant === /\bnot\s+relevant\b/i.test(raw(k)) && k.relevanceRaw === raw(k)), nr: M.risks.filter((k) => k.notRelevant).length, onThreat: M.threats.some((t) => 'relevance' in t),
        anyPos: M.risks.some((k) => k.notRelevant && !/^not/i.test(k.relevanceRaw)), missing: M.issues.filter((i) => i.code === 'W_MISSING' && /Threat relevance/.test(i.msg)).map((i) => i.refs[0].notRelevant),
        typo: M.issues.filter((i) => i.code === 'W_RELEVANCE').map((i) => i.refs[0].notRelevant) }; });
    eq([r.cls, r.onThreat, r.anyPos, r.missing, r.typo], [true, false, true, [false], [false]], 'classification / no threat relevance / any position / empty / look-alike'); assert(r.nr >= 3, 'sample should contain not-relevant risks');
  });
  await test('F13', '“Hide not relevant”: on by default and independent in Risks, Threats, Groups, Items and Connections; unused items stay; BSI tiles of only-not-relevant threats always blank', async () => {
    await load(page, FILE_T, fx('sample.xlsx'));
    const exp = await page.evaluate(() => { const { M } = window.__rre.state(); const only = (o) => o.risks.length > 0 && o.risks.every((r) => r.notRelevant);
      return { risks: M.risks.length, nr: M.risks.filter((r) => r.notRelevant).length, threats: M.threats.length, nrT: M.threats.filter((t) => t.risks.length && only(t)).map((t) => t.id),
        groups: M.groups.length, nrG: M.groups.filter(only).length, rmis: M.rmis.length, nrI: M.rmis.filter(only).length, unused: M.rmis.filter((m) => m.base && !m.risks.length).map((m) => m.id) }; });
    assert(exp.nr && exp.nrT.length && exp.nrG && exp.nrI && exp.unused.length, 'sample lacks not-relevant cases');
    const n = (sel) => page.locator(sel).count(), toggle = async () => { await page.click('#' + (await page.locator('.nr-toggle[id^="nr-"]').getAttribute('id'))); await page.waitForTimeout(150); };
    await nav(page, 'risks'); eq(await n('.view .obj.t-risk'), exp.risks - exp.nr, 'risks, filter on'); await toggle(); eq(await n('.view .obj.t-risk'), exp.risks, 'risks, filter off');
    await nav(page, 'threats'); eq(await n('.view .obj.t-threat'), exp.threats - exp.nrT.length, 'threats, filter still on (independent)');
    const tile = page.locator('.ttile:has-text("G 0.' + exp.nrT[0].split('.')[2] + ' ")').first(), tileInfo = async () => [await tile.getAttribute('class'), /Only not-relevant risks/.test(await tile.getAttribute('data-tip'))];
    eq(await tileInfo(), ['ttile listed', true], 'tile of an only-not-relevant threat'); await toggle(); eq(await n('.view .obj.t-threat'), exp.threats, 'threats, filter off'); eq(await tileInfo(), ['ttile listed', true], 'tile with the filter off');
    await nav(page, 'mitigations'); eq(await n('.view .obj.t-group'), exp.groups - exp.nrG, 'groups, filter on'); await toggle(); eq(await n('.view .obj.t-group'), exp.groups, 'groups, filter off');
    await page.click('.seg button:has-text("All items")'); await page.waitForTimeout(150); eq(await n('.view .obj.t-rmi'), exp.rmis - exp.nrI, 'items, filter on (own toggle)');
    const shown = await page.evaluate(() => [...document.querySelectorAll('.view .obj.t-rmi')].map((x) => x.textContent).join(' ')); assert(exp.unused.every((id) => shown.includes(id)), 'unused items hidden');
    await toggle(); eq(await n('.view .obj.t-rmi'), exp.rmis, 'items, filter off');
    await nav(page, 'connections'); await page.waitForTimeout(200);
    const th = async () => page.evaluate(() => [...document.querySelectorAll('.fnode.t-threat .fnode-id')].map((x) => x.textContent));
    eq(await n('.fnode.t-risk'), exp.risks - exp.nr, 'connections: risks, filter on'); assert(!(await th()).some((x) => exp.nrT.includes(x)) && (await th()).includes('T.BSI.43'), 'connections: threats');
    await toggle(); eq(await n('.fnode.t-risk'), exp.risks, 'connections: risks, filter off'); eq(page.errors, [], 'script errors');
  });
  await test('F14', 'Connections from a hidden object switches its filter off with a highlight; group boxes show relevant (total); not-relevant risks listed last and marked', async () => {
    await load(page, FILE_T, fx('sample.xlsx'));
    const rid = await page.evaluate(() => window.__rre.state().M.risks.find((r) => r.notRelevant).id);
    await page.fill('#global-search', rid); await page.click('.search-i:has-text("' + rid + '") >> nth=0'); await page.waitForSelector('.drawer .dr-id:has-text("' + rid + '")');
    assert((await page.textContent('.drawer')).includes('not relevant'), 'risk panel lacks the relevance'); await page.click('.dr-head .btn:has-text("Connections")'); await page.waitForTimeout(300);
    const r = await page.evaluate((id) => ({ off: window.__rre.state().state.ui.flow.hideNR, flash: !!document.querySelector('#nr-hideNR.flash:not(.on)'), shown: [...document.querySelectorAll('.fnode.t-risk .fnode-id')].map((x) => x.textContent).includes(id), other: window.__rre.state().state.ui.risks.hideNR }), rid);
    eq([r.off, r.flash, r.shown, r.other], [false, true, true, true], 'filter off / highlighted / risk shown / other views unchanged');
    const g = await page.evaluate(() => { const { M } = window.__rre.state(); const g = M.groups.find((x) => x.risks.some((k) => k.notRelevant) && x.risks.some((k) => !k.notRelevant)); return { id: g.id, rel: g.risks.filter((k) => !k.notRelevant).length, all: g.risks.length }; });
    await page.keyboard.press('Escape'); await page.fill('#global-search', g.id); await page.click('.search-i:has-text("' + g.id + '") >> nth=0'); await page.waitForSelector('.drawer .dr-id:has-text("' + g.id + '")');
    const box = page.locator('.drawer .stat:has-text("relevant risks addressed")');
    eq([(await box.locator('b').textContent()).replace(/\s+/g, ''), await box.getAttribute('data-tip')], [g.rel + '(' + g.all + ')', g.rel + ' relevant risk' + (g.rel === 1 ? '' : 's') + ' · ' + g.all + ' including not relevant (' + (g.all - g.rel) + ' not relevant)'], 'risks box');
    const rows = await page.evaluate(() => { const sec = [...document.querySelectorAll('.drawer section, .drawer details')].find((x) => /Risks addressed/.test(x.textContent.slice(0, 40)));
      const more = sec.querySelector('.more'); if (more) more.click(); return [...sec.querySelectorAll('.rrow')].map((x) => x.classList.contains('nr')); });
    eq(rows, rows.slice().sort((a, b) => a - b), 'not-relevant risks at the end'); assert(rows.includes(true), 'no not-relevant risk marked'); eq(page.errors, [], 'script errors');
  });
  await test('F15', 'Removed items (column “Removed”): hidden everywhere except the items tab (“Hide removed”, on by default); links to them are errors and ignored; no usage checks', async () => {
    await load(page, FILE_T, fx('sample.xlsx'));
    const r = await page.evaluate(() => { const { M } = window.__rre.state(); const sh = M.wb.sheets.find((x) => x.name === 'Risk mitigations individual'), c = sh.rows[0].indexOf('Removed');
      const exp = sh.rows.slice(1).filter((row) => row && row[0] && /^yes$/i.test(String(row[c] == null ? '' : row[c]).trim())).map((row) => row[0]).sort(), rem = M.allRmis.filter((m) => m.removed);
      return { ids: rem.map((m) => m.id).sort(), exp, inActive: M.rmis.some((m) => m.removed), linked: M.risks.some((k) => k.items.some((o) => o.rmi.removed)) || M.groups.some((g) => g.items.some((i) => i.rmi.removed)),
        errs: M.issues.filter((i) => i.code === 'C_RMI_REMOVED').length, refs: M.risks.concat(M.groups).reduce((a, o) => a + o.removedRefs.length, 0), own: rem.flatMap((m) => m.issues.map((i) => i.code)).filter((x) => x !== 'C_RMI_REMOVED'),
        invalid: M.issues.filter((i) => i.code === 'F_VALUE' && /“Removed”/.test(i.msg)).map((i) => i.refs[0].removed), dupText: rem.some((m) => m.text && M.rmis.some((x) => x.text === m.text)), active: M.rmis.length,
        holder: (M.risks.find((k) => k.removedRefs.length) || {}).id, linkedId: (rem.find((m) => m.issues.length) || {}).id }; });
    eq([r.ids, r.inActive, r.linked, r.errs, r.own, r.invalid, r.dupText], [r.exp, false, false, r.refs, [], [false], true], 'removed IDs / not among active items / not linked / one error per link / no other findings / invalid value / same text, no warning');
    assert(r.refs >= 2 && r.exp.length >= 2 && r.holder && r.linkedId, 'sample lacks removed items or links to them');
    await page.fill('#global-search', r.linkedId); await page.waitForTimeout(300); eq(await page.locator('.search-i:has-text("' + r.linkedId + '")').count(), 0, 'global search finds a removed item');
    await page.fill('#global-search', ''); eq(+(await page.locator('.nav-i:has-text("Mitigations") .count').textContent()), r.active, 'sidebar count');
    await page.fill('#global-search', r.holder); await page.click('.search-i:has-text("' + r.holder + '") >> nth=0'); await page.waitForSelector('.drawer .dr-id:has-text("' + r.holder + '")');
    assert(!(await page.locator('.drawer ul.items').textContent()).includes(r.linkedId), 'removed item listed in the risk panel'); await page.keyboard.press('Escape');
    await nav(page, 'connections'); await page.waitForTimeout(200); const fn = await page.evaluate(() => [...document.querySelectorAll('.fnode.t-rmi .fnode-id')].map((x) => x.textContent));
    assert(fn.length && !fn.some((x) => r.ids.includes(x)), 'removed item in Connections');
    await nav(page, 'mitigations'); await page.click('.seg button:has-text("All items")'); await page.waitForTimeout(200);
    const ids = () => page.evaluate(() => [...document.querySelectorAll('.view .obj.t-rmi .obj-head')].map((x) => x.textContent));
    const on = await ids(); assert(!on.some((t) => r.ids.some((id) => t.includes(id))), 'removed items shown with “Hide removed” on');
    await page.click('#rm-hideRemoved'); await page.waitForTimeout(200); eq((await ids()).length, on.length + r.ids.length, 'items with “Hide removed” off');
    await page.fill('.view .controls .searchbox input', r.linkedId); await page.waitForTimeout(400); eq((await ids()).filter((t) => t.includes(r.linkedId)).length, 1, 'items search finds the removed item');
    eq(page.errors, [], 'script errors');
  });
  /* ---------- search in Connections: logical search, focus bar, content filters, library ---------- */
  const ALL_COLS = ['component', 'assumption', 'threat', 'risk', 'rmi', 'group'];
  const qFocus = () => page.evaluate(() => window.__rre.Q.exprToText(window.__rre.state().state.ui.flow.focus));
  const qOpen = async () => { if (!(await page.locator('#flow-q').count())) await page.click('#flow-q-mini'); };
  const qApply = async (text) => { await qOpen(); await page.fill('#flow-q', text); await page.click('#flow-q-apply'); await page.waitForTimeout(250); };
  const qMini = () => page.textContent('#flow-q-mini .qmini-t');
  const qCol = (t) => page.evaluate((x) => [...document.querySelectorAll('.fnode.t-' + x + ' .fnode-id')].map((e) => e.textContent).sort(), t);
  const allCols = async () => { await page.evaluate((c) => { window.__rre.state().state.ui.flow.cols = c.slice(); }, ALL_COLS); await nav(page, 'overview'); await nav(page, 'connections'); await page.waitForTimeout(200); };
  await test('F16', 'Logical search: parser, precedence (AND before OR), printer, operator switch and error messages with position', async () => {
    await load(page, FILE_T, fx('sample.xlsx'));
    const r = await page.evaluate(() => {
      const { Q } = window.__rre, { M } = window.__rre.state();
      const T = (s) => { const x = Q.qParse(s); return x.err ? 'ERR ' + x.err.msg : Q.exprToText(x.ast); };
      const three = Q.qParse('T.BSI.15 AND T.BSI.43 AND RMI-008').ast, t1 = Q.exprToggleOp(three, [], 2), t2 = Q.exprToggleOp(t1, [], 1), t3 = Q.exprToggleOp(Q.qParse('T.BSI.15 OR T.BSI.43 OR RMI-008').ast, [], 2);
      const p = Q.qParse('T.BSI.15 AND XYZ').err;
      return { prec: T('T.BSI.15 or T.BSI.43 and not RMI-008'), sym: T('(t.bsi.15 | T.BSI.43) & !rmi-008'), round: T(T('T.BSI.15 or T.BSI.43 and not RMI-008')),
        name: T('Edge Gateway AND T.BSI.15'), quoted: T('"edge gateway"'), typed: T('rmi:RMI-008'), dneg: T('NOT NOT T.BSI.15'), empty: Q.qParse('   ').ast,
        toggles: [t1, t2, t3].map((x) => Q.exprToText(x)),
        errs: ['T.BSI.15 T.BSI.43', 'T.BSI.15 AND', '(T.BSI.15', 'T.BSI.15)', 'RMI-0O8', '"Edge', '@nope', 'group:RMI-008', '()', 'AND T.BSI.15', M.allRmis.find((m) => m.removed).id].map(T),
        pos: [p.s, p.e] }; });
    eq([r.prec, r.sym, r.round, r.name, r.quoted, r.typed, r.dneg, r.empty], ['T.BSI.15 OR (T.BSI.43 AND NOT RMI-008)', '(T.BSI.15 OR T.BSI.43) AND NOT RMI-008', 'T.BSI.15 OR (T.BSI.43 AND NOT RMI-008)',
      '"Edge Gateway" AND T.BSI.15', '"Edge Gateway"', 'RMI-008', 'T.BSI.15', null], 'parse → print');
    eq(r.toggles, ['(T.BSI.15 AND T.BSI.43) OR RMI-008', 'T.BSI.15 AND T.BSI.43 AND RMI-008', 'T.BSI.15 OR (T.BSI.43 AND RMI-008)'], 'switching one operator regroups with AND before OR');
    const want = [/^ERR Write AND or OR between “T\.BSI\.15” and “T\.BSI\.43”/, /^ERR The search ends too early/, /^ERR Missing “\)”/, /^ERR Unexpected “\)”/, /^ERR Unknown ID or name “RMI-0O8”\. Did you mean RMI-0\d8\?/,
      /^ERR Missing closing quote/, /^ERR There is no content filter or saved search called @nope/, /^ERR Unknown ID or name “RMI-008” among the mitigation groups/, /^ERR Empty brackets/, /^ERR Expected an ID, a name or @filter before “AND”/, /^ERR Unknown ID or name/];
    r.errs.forEach((e, i) => assert(want[i].test(e), 'error message ' + i + ': ' + e)); eq(r.pos, [13, 16], 'position of the unknown ID');
  });
  await test('F17', 'Logical search: AND / OR / NOT select exactly the risks linked to the objects; each column keeps only the objects the search names', async () => {
    await nav(page, 'connections'); await allCols();
    const P = await page.evaluate(() => {
      const { M } = window.__rre.state(), rel = M.risks.filter((r) => !r.notRelevant), ids = (l) => l.map((o) => o.id).sort();
      const th = M.threats.filter((t) => t.risks.some((r) => !r.notRelevant)).sort((a, b) => b.risks.length - a.risks.length), t1 = th[0], t2 = th[1];
      const m = t1.risks.filter((r) => !r.notRelevant).flatMap((r) => r.items.map((o) => o.rmi)).find((x) => x.risks.some((r) => r.threat !== t1) || true);
      const pair = rel.find((r) => r.assumptions.length >= 2), a1 = pair.assumptions[0], a2 = pair.assumptions[1], c1 = rel.find((r) => r.threat !== t1).components[0];
      const g = M.groups.find((x) => x.risks.some((r) => !r.notRelevant && r.threat === t1)), u = M.rmis.find((x) => x.base && !x.risks.length && x.groups.length);
      const uses = (r, o) => r.items.some((i) => i.rmi === o);
      return { t1: t1.id, t2: t2.id, m: m.id, a1: a1.id, a2: a2.id, c1: c1.name, g: g.id, u: u.id, uGroups: ids(u.groups), mGroups: ids(m.groups),
        e1: ids(rel.filter((r) => r.threat === t1 || r.threat === t2)), e2: ids(rel.filter((r) => (r.threat === t1 || r.threat === t2) && !uses(r, m))),
        e3: ids(rel.filter((r) => r.assumptions.includes(a1) && r.assumptions.includes(a2))), e3c: ids(rel.filter((r) => r.components.includes(c1) && r.threat !== t1)), e4: ids(rel.filter((r) => r.threat !== t1)), e5: ids(rel.filter((r) => uses(r, m))),
        e6: ids(rel.filter((r) => r.threat === t1 && r.groups.includes(g))), e6items: ids(uniqA(rel.filter((r) => r.threat === t1 && r.groups.includes(g)).flatMap((r) => r.items.map((o) => o.rmi)).filter((x) => x.groups.includes(g)))) };
      function uniqA(a) { return [...new Set(a)]; }
    });
    const q = (s) => s.replace(/\bc1\b/g, (x) => '"' + P[x] + '"').replace(/\b(t1|t2|a1|a2|m|g|u)\b/g, (x) => P[x]);
    await qApply(q('t1 OR t2')); eq([await qCol('risk'), await qCol('threat')], [P.e1, [P.t1, P.t2].sort()], 't1 OR t2: risks / threats');
    await qApply(q('(t1 OR t2) AND NOT m')); eq(await qCol('risk'), P.e2, '(t1 OR t2) AND NOT m: risks'); assert(!(await qCol('rmi')).includes(P.m), 'negated item shown');
    await qApply(q('a1 AND a2')); eq([await qCol('risk'), await qCol('assumption')], [P.e3, [P.a1, P.a2].sort()], 'a1 AND a2: risks relying on both / assumptions column = the two');
    await qApply(q('c1 AND NOT t1')); eq([await qCol('risk'), await qCol('component')], [P.e3c, [P.c1]], 'component AND NOT threat: risks / components column = the component');
    await qApply(q('NOT t1')); eq(await qCol('risk'), P.e4, 'NOT t1: risks'); assert(!(await qCol('threat')).includes(P.t1), 'negated threat shown');
    await qApply(q('m')); eq([await qCol('risk'), await qCol('rmi'), await qCol('group')], [P.e5, [P.m], P.mGroups], 'single item: its risks, itself, its groups');
    await qApply(q('g AND t1')); eq([await qCol('risk'), await qCol('rmi'), await qCol('group')], [P.e6, P.e6items, [P.g]], 'group AND threat: risks / only the items of the group / the group');
    await qApply(q('u')); eq([await qCol('risk'), await qCol('rmi'), await qCol('group')], [[], [P.u], P.uGroups], 'unused item: no risks, the item and its groups');
    await qApply(q('t1 AND t2')); assert(/No path satisfies the whole search/.test(await page.textContent('.flow-host')), 'empty AND without explanation');
    eq(page.errors, [], 'script errors');
  });
  await test('F18', 'Focus bar: a click on “and” / “or” switches that operator (brackets show the grouping), ¬ negates, “not” and × undo; the columns follow', async () => {
    const th = await page.evaluate(() => window.__rre.state().M.threats.filter((t) => t.risks.some((r) => !r.notRelevant)).sort((a, b) => b.risks.length - a.risks.length).slice(0, 3).map((t) => t.id));
    const risksOf = (ids, not) => page.evaluate(([a, n]) => window.__rre.state().M.risks.filter((r) => !r.notRelevant && (n ? !a.includes(r.threat && r.threat.id) : a.includes(r.threat && r.threat.id))).map((r) => r.id).sort(), [ids, !!not]);
    await qApply(th[0] + ' AND ' + th[1]); eq(await page.locator('.focusbar button.focus-op.op-and').count(), 1, 'one AND in the bar');
    await page.click('.focusbar button.focus-op.op-and'); await page.waitForTimeout(250);
    eq([await qFocus(), await qCol('risk')], [th[0] + ' OR ' + th[1], await risksOf([th[0], th[1]])], 'AND switched to OR');
    await page.click('.focusbar .focus-i:has(.chip-id:text-is("' + th[1] + '")) .focus-neg'); await page.waitForTimeout(250);
    const notT1 = await page.evaluate((a) => window.__rre.state().M.risks.filter((r) => !r.notRelevant && (r.threat && r.threat.id === a[0] || !(r.threat && r.threat.id === a[1]))).map((r) => r.id).sort(), th);
    eq([await qFocus(), await qCol('risk')], [th[0] + ' OR NOT ' + th[1], notT1], 'negated with ¬');
    await page.click('.focusbar button.focus-op.op-not'); await page.waitForTimeout(250); eq(await qFocus(), th[0] + ' OR ' + th[1], 'NOT removed by a click on “not”');
    await page.click('.focusbar .focus-i:has(.chip-id:text-is("' + th[1] + '")) .icon-btn:not(.focus-neg)'); await page.waitForTimeout(250); eq(await qFocus(), th[0], 'removed with ×');
    await qApply(th.join(' AND ')); await page.click('.focusbar button.focus-op.op-and >> nth=1'); await page.waitForTimeout(250);
    eq([await qFocus(), await page.locator('.focusbar .focus-term.multi').count(), await page.locator('.focusbar button.focus-op').allTextContents()], ['(' + th[0] + ' AND ' + th[1] + ') OR ' + th[2], 1, ['and', 'or']], 'second AND switched: (A and B) or C, shown with brackets');
    eq(await qCol('risk'), await risksOf([th[2]]), 'risks of (A and B) or C');
    await page.click('.focusbar button.focus-op.op-or'); await page.waitForTimeout(250); eq(await qFocus(), th.join(' AND '), 'and back');
    await page.click('.focusbar .btn:has-text("Show everything")'); await page.waitForTimeout(200); eq(await qFocus(), '', 'show everything');
    eq(page.errors, [], 'script errors');
  });
  await test('F19', 'Search box: compact in the header with “…” when the search does not fit; a click opens the large editor below the focus bar; ID and name autocompletion, Enter applies and closes, errors are marked, Esc closes', async () => {
    await page.evaluate(() => { window.__rre.state().state.ui.flow.cols = ['threat', 'risk', 'rmi', 'group']; }); await nav(page, 'overview'); await nav(page, 'connections');
    const lay = await page.evaluate(() => { const y = (s) => document.querySelector(s).getBoundingClientRect().top, head = document.querySelector('.view-head');
      return { inHead: ['#export-btn', '#nr-hideNR', '#flow-new-filter', '#flow-lib-btn', '#flow-q-mini'].every((s) => head.contains(document.querySelector(s))), order: y('#export-btn') < y('#nr-hideNR') && y('#nr-hideNR') < y('#flow-lib-btn') && y('#flow-lib-btn') < y('#flow-q-mini'), editor: !!document.getElementById('flow-q') }; });
    eq(lay, { inHead: true, order: true, editor: false }, 'header: Export, Hide not relevant, filter buttons, compact search box (top to bottom); editor closed');
    await page.keyboard.down('Control'); for (let i = 0; i < 7; i++) await page.click('.fnode.t-threat >> nth=' + i); await page.keyboard.up('Control'); await page.waitForTimeout(400);
    const mini = await page.evaluate(() => { const t = document.querySelector('#flow-q-mini .qmini-t'); return { text: t.textContent, over: t.scrollWidth > t.clientWidth, ell: getComputedStyle(t).textOverflow, tip: document.getElementById('flow-q-mini').dataset.tip }; });
    eq([mini.text, mini.over, mini.ell, mini.tip.startsWith(mini.text)], [await qFocus(), true, 'ellipsis', true], 'clicked search shown as text, cut with “…”, full text in the tooltip');
    await page.click('#flow-q-mini'); await page.waitForTimeout(150);
    const open = await page.evaluate(() => { const q = document.getElementById('flow-q'), bar = document.querySelector('.focusbar'), row = document.getElementById('flow-q-row');
      return { focused: document.activeElement === q, below: !!(bar.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING) && row.getBoundingClientRect().top > bar.getBoundingClientRect().bottom - 1, wider: row.getBoundingClientRect().width > 2 * document.getElementById('flow-q-mini').getBoundingClientRect().width, value: q.value.trim() }; });
    eq(open, { focused: true, below: true, wider: true, value: mini.text }, 'click: large editor below the focus bar, focused, with the search');
    await page.keyboard.press('Escape'); await page.waitForTimeout(150); eq(await page.locator('#flow-q').count(), 0, 'Esc closes the editor');
    await page.click('.focusbar .btn:has-text("Show everything")'); await page.waitForTimeout(150); eq(await qMini(), 'Logical search…', 'empty search: placeholder');
    await page.click('#flow-q-mini'); await page.keyboard.type('rmi-00'); await page.waitForTimeout(150);
    const sug = await page.locator('.qsug-i').allTextContents(); assert(sug.length >= 3 && sug.every((x) => /^RMI-00\d/.test(x)), 'suggestions for rmi-00: ' + sug.slice(0, 3));
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await page.waitForTimeout(100);
    const second = await page.locator('#flow-q').inputValue(); assert(/^RMI-00\d $/.test(second) && second.trim() === sug[1].slice(0, 7), 'ArrowDown + Enter inserted ' + second);
    await page.keyboard.type('and Edge Ga'); await page.waitForTimeout(150); eq((await page.locator('.qsug-i').first().textContent()).slice(0, 12), 'Edge Gateway', 'name with a space suggested');
    await page.keyboard.press('Tab'); await page.waitForTimeout(100); eq(await page.locator('#flow-q').inputValue(), second.trim() + ' and "Edge Gateway" ', 'Tab inserted the quoted name');
    await page.keyboard.press('Enter'); await page.waitForTimeout(300);
    const applied = second.trim() + ' AND "Edge Gateway"';
    eq([await qFocus(), (await page.evaluate(() => window.__rre.state().state.ui.flow.cols)).includes('component'), await page.locator('#flow-q').count(), await qMini()], [applied, true, 0, applied], 'applied; components column switched on; editor closed; box shows the search');
    await qOpen(); await page.fill('#flow-q', 'T.BSI.15 AND XYZ'); await page.keyboard.press('Enter'); await page.waitForTimeout(200);
    eq([await qFocus(), await page.locator('.qstatus.err').count(), (await page.textContent('.qstatus.err code.qx mark')), await page.locator('#flow-q').count()], [applied, 1, 'XYZ', 1], 'error shown and marked, focus unchanged, editor stays open');
    await page.click('.view-head h1'); await page.waitForTimeout(300); eq(await page.locator('#flow-q').count(), 1, 'unapplied text keeps the editor open when clicking elsewhere');
    await page.click('#flow-q-close'); await page.waitForTimeout(150); eq([await page.locator('#flow-q').count(), await qMini()], [0, applied], 'close drops the unapplied text');
    await page.click('#flow-q-mini'); await page.click('.view-head h1'); await page.waitForTimeout(300); eq(await page.locator('#flow-q').count(), 0, 'without changes, clicking elsewhere closes it');
    await page.click('.focusbar .btn:has-text("Show everything")'); await page.waitForTimeout(150); eq(page.errors, [], 'script errors');
  });
  await test('F20', 'Content filters by clicks (object → generic card → attribute → condition), errors and warnings included; saved, combined with AND / OR / NOT, saved searches nested; renaming and deleting are safe', async () => {
    const exp = await page.evaluate(() => { const { M } = window.__rre.state(), ids = (l) => l.map((o) => o.id).sort(), rel = (l) => l.filter((r) => !r.notRelevant);
      const gw = M.risks.filter((r) => r.components.some((c) => /gateway/i.test(c.name))), bad = new Set(M.rmis.filter((m) => m.issues.some((i) => i.cat !== 'warning')));
      return { nFields: window.__rre.Q.fieldList('risk').length, gw: gw.length, gwRel: ids(rel(gw)), bad: bad.size, gwClean: ids(rel(gw).filter((r) => !r.items.some((o) => bad.has(o.rmi)))),
        miss: M.risks.filter((r) => r.issues.some((i) => i.code === 'W_MISSING')).length, noGw: M.risks.filter((r) => !/gateway/i.test(r.description)).length,
        keyWhole: M.rmis.filter((m) => /\bkey\b/i.test(m.text)).length, keySub: M.rmis.filter((m) => /key/i.test(m.text)).length, all: M.risks.length }; });
    const newFilter = async (type, field, op, word, whole) => {
      await page.click('#flow-new-filter'); await page.click('.fb-type[data-type="' + type + '"]'); await page.click('.gfield[data-field="' + field + '"]');
      if (op) await page.click('.fb-cond .seg button:text-is("' + op + '")'); if (word != null) await page.fill('#fb-word', word); if (whole) await page.check('#fb-whole'); await page.waitForTimeout(100);
      return [+(await page.textContent('#fb-count')), await page.inputValue('#fb-name')];
    };
    await page.click('#flow-new-filter'); eq(await page.locator('.fb-type').count(), 6, 'every object type offered'); await page.click('.fb-type[data-type="risk"]');
    eq(await page.locator('.gcard .gfield').count(), exp.nFields, 'generic card lists every attribute'); assert(await page.locator('.gfield[data-field="errors"]').count() && await page.locator('.gfield[data-field="warnings"]').count(), 'errors and warnings are attributes');
    await page.click('.dialog .icon-btn'); await page.waitForTimeout(100);
    const [n1, f1] = await newFilter('risk', 'components', null, 'GateWay'); eq(n1, exp.gw, 'preview: risks whose component contains “gateway”');
    await page.click('#fb-save-add'); await page.waitForTimeout(300); eq([await qFocus(), await qCol('risk')], ['@' + f1, exp.gwRel], 'saved and added: the search shows these risks');
    const [n2, f2] = await newFilter('rmi', 'errors', 'is not empty'); eq(n2, exp.bad, 'preview: items with errors'); await page.click('#fb-save'); await page.waitForTimeout(200);
    const [n3, f3] = await newFilter('risk', 'warnings', null, 'w_missing'); eq(n3, exp.miss, 'preview: warnings contain a check code'); await page.click('#fb-save'); await page.waitForTimeout(200);
    const [n4] = await newFilter('risk', 'description', 'does not contain', 'gateway'); eq(n4, exp.noGw, 'preview: does not contain'); await page.click('.dialog .icon-btn'); await page.waitForTimeout(100);
    const [n5] = await newFilter('rmi', 'text', null, 'key'); const [n6] = [+(await (async () => { await page.check('#fb-whole'); await page.waitForTimeout(80); return page.textContent('#fb-count'); })())];
    eq([n5, n6], [exp.keySub, exp.keyWhole], 'substring / whole word'); assert(exp.keySub > exp.keyWhole, 'sample should contain “key” inside a longer word'); await page.click('.dialog .icon-btn'); await page.waitForTimeout(100);
    if (!(await page.locator('#flow-lib').count())) await page.click('#flow-lib-btn');
    await page.click('.lib-row[data-name="' + f2 + '"] .lib-op.op-andnot'); await page.waitForTimeout(250);
    eq([await qFocus(), await qCol('risk')], ['@' + f1 + ' AND NOT @' + f2, exp.gwClean], 'AND NOT from the library');
    await page.click('#flow-save'); await page.fill('#sd-name', 'gw clean'); await page.click('#sd-save'); await page.waitForTimeout(200);
    eq(await page.evaluate(() => window.__rre.Q.searchLib.items.filter((x) => x.kind === 'search').map((x) => [x.name, x.expr])), [['gw clean', '@' + f1 + ' AND NOT @' + f2]], 'saved search');
    await qApply('NOT @"gw clean"'); eq((await qCol('risk')).length, (await page.evaluate(() => window.__rre.state().M.risks.filter((r) => !r.notRelevant).length)) - exp.gwClean.length, 'saved search used inside another search');
    await page.click('.lib-row[data-name="gw clean"] [data-act="edit"]'); await page.fill('#sd-expr', '@"gw clean" OR T.BSI.15'); await page.waitForTimeout(100);
    eq([/refers to itself/.test(await page.textContent('#sd-err')), await page.isDisabled('#sd-save')], [true, true], 'a search cannot use itself'); await page.keyboard.press('Escape'); await page.waitForTimeout(100);
    await page.click('.lib-row[data-name="' + f1 + '"] [data-act="delete"]'); await page.waitForTimeout(150);
    assert(/is used by @gw clean/.test(await page.textContent('.toast.error')), 'deleting a used filter is blocked'); await page.click('.toast.error .icon-btn');
    await page.click('.lib-row[data-name="' + f2 + '"] [data-act="edit"]'); await page.fill('#fb-name', 'broken-items'); await page.click('#fb-save'); await page.waitForTimeout(200);
    eq(await page.evaluate(() => window.__rre.Q.searchLib.items.find((x) => x.name === 'gw clean').expr), '@' + f1 + ' AND NOT @broken-items', 'rename updates the saved search');
    await page.click('.lib-row[data-name="' + f3 + '"] [data-act="delete"]'); await page.click('#confirm-ok'); await page.waitForTimeout(150);
    eq(await page.evaluate(() => window.__rre.Q.searchLib.items.map((x) => x.name)), [f1, 'broken-items', 'gw clean'], 'library after rename and delete');
    eq(page.errors, [], 'script errors');
  });
  await test('F21', 'Library: downloaded as a JSON file (no file-system API, nothing in localStorage); loading it restores filters and searches; invalid files are refused', async () => {
    const dir = path.join(__dirname, 'results', 'library'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.click('#flow-lib .btn:has-text("Download library")')]);
    const file = path.join(dir, dl.suggestedFilename()); await dl.saveAs(file); assert(/^RRE_search-library_\d{4}-\d{2}-\d{2}_\d{6}\.json$/.test(dl.suggestedFilename()), 'file name ' + dl.suggestedFilename());
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')), mem = await page.evaluate(() => window.__rre.Q.searchLib.items);
    eq([saved.format, saved.items], ['risk-register-explorer/search-library', mem], 'file content = library');
    eq(await page.evaluate(() => [window.__spy.writes.length, window.__spy.creates.length, Object.keys(localStorage).filter((k) => k !== 'rre-theme')]), [0, 0, []], 'no file-system write, nothing stored in the browser');
    await page.goto(FILE_T); await page.setInputFiles('#file-input', fx('sample.xlsx')); await page.waitForSelector('.topbar'); await nav(page, 'connections');
    eq(await page.evaluate(() => window.__rre.Q.searchLib.items.length), 0, 'new tab: empty library');
    await page.click('#flow-lib-btn'); await page.setInputFiles('#lib-file', file); await page.waitForTimeout(300);
    eq(await page.evaluate(() => window.__rre.Q.searchLib.items), mem, 'library loaded'); assert(/2 added|3 added/.test(await page.textContent('.toast')), 'load message');
    await qApply('@"gw clean"'); assert((await qCol('risk')).length > 0, 'loaded saved search works');
    const bad = path.join(dir, 'not-a-library.json'); fs.writeFileSync(bad, JSON.stringify({ format: 'something else', items: [] }));
    await page.setInputFiles('#lib-file', bad); await page.waitForTimeout(250); assert(/could not be loaded: it is not a search library/.test(await page.textContent('.toast.error')), 'invalid file refused');
    const mixed = path.join(dir, 'mixed.json'); fs.writeFileSync(mixed, JSON.stringify({ format: 'risk-register-explorer/search-library', items: [{ kind: 'filter', name: 'ok-one', type: 'risk', field: 'id', op: 'contains', text: 'R.' }, { kind: 'filter', name: '<img src=x>', type: 'risk', field: 'id', op: 'contains', text: 'x' }, { kind: 'filter', name: 'bad-field', type: 'risk', field: 'nope', op: 'contains', text: 'x' }, { kind: 'search', name: 'empty', expr: '' }] }));
    await page.setInputFiles('#lib-file', mixed); await page.waitForTimeout(250); assert(/1 added, 0 replaced, 3 invalid entries skipped/.test(await page.locator('.toast').last().textContent()), 'invalid entries skipped');
    eq(page.errors, [], 'script errors');
  });
  await test('F22', 'Reloading the workbook keeps the search (objects by ID); the Connections export states the search and what each @filter means', async () => {
    await qApply('@risk-components-gateway AND NOT T.BSI.15'); const before = await qFocus(), risks = await qCol('risk');
    await page.setInputFiles('#file-input', fx('sample.xlsx')); await page.waitForTimeout(600); await nav(page, 'connections');
    eq([await qFocus(), await qCol('risk')], [before, risks], 'search and result after reloading the workbook');
    const dir = path.join(__dirname, 'results', 'library'); const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.click('#export-btn')]); const file = path.join(dir, 'connections.xlsx'); await dl.saveAs(file);
    const about = JSON.parse(execFileSync('python3', ['-c', 'import sys,json\nfrom openpyxl import load_workbook\nwb=load_workbook(sys.argv[1])\nprint(json.dumps({"about":{str(r[0].value):str(r[1].value) for r in wb["About"].iter_rows()},"paths":wb["Paths"].max_row-1}))', file]).toString());
    const scope = about.about['Filter / scope'];
    assert(scope.includes('search = ' + before) && scope.toLowerCase().includes('@risk-components-gateway = risks · affected component contains “gateway”'), 'About: ' + scope); eq(about.paths, risks.length, 'Paths rows = risks shown');
    eq(page.errors, [], 'script errors');
  });
  await test('F23', 'Dominance: off by default; the crown (leftmost active column at start, one at a time) sets the point of view of the search; the other columns show only what the shown dominant objects link; off = as before', async () => {
    await page.evaluate(() => { const u = window.__rre.state().state.ui.flow; u.cols = ['threat', 'risk', 'rmi', 'group']; u.focus = null; u.draft = null; u.dom = null; u.hideNR = true; });
    await nav(page, 'overview'); await nav(page, 'connections'); await page.waitForTimeout(200);
    const domState = () => page.evaluate(() => ({ dom: window.__rre.state().state.ui.flow.dom, pressed: document.getElementById('flow-dom').getAttribute('aria-pressed'),
      crowns: [...document.querySelectorAll('.seg.multi button.crown')].map((b) => b.className.match(/t-(\w+)/)[1]), on: [...document.querySelectorAll('.seg.multi button.crown.on')].map((b) => b.className.match(/t-(\w+)/)[1]),
      mark: [...document.querySelectorAll('.flow-col.dom')].map((c) => c.className.match(/t-(\w+)/)[1]) }));
    eq(await domState(), { dom: null, pressed: 'false', crowns: [], on: [], mark: [] }, 'off by default: no crowns');
    const off = await qCol('threat');
    await page.click('#flow-dom'); await page.waitForTimeout(250);
    eq(await domState(), { dom: 'threat', pressed: 'true', crowns: ['threat', 'risk', 'rmi', 'group'], on: ['threat'], mark: ['threat'] }, 'switched on: a crown on every active column, the leftmost one selected');
    await page.click('.seg.multi button.crown.t-rmi'); await page.waitForTimeout(250);
    const st = await domState(); eq([st.dom, st.on, st.mark], ['rmi', ['rmi'], ['rmi']], 'a click on a crown selects it and deselects the others');
    const P = await page.evaluate(() => {
      const { M } = window.__rre.state(), rel = M.risks.filter((r) => !r.notRelevant), ids = (l) => [...new Set(l.map((o) => o.id))].sort();
      const g1 = M.groups.find((g) => g.id === 'RMG01'), g4 = M.groups.find((g) => g.id === 'RMG04');
      const both = M.rmis.filter((m) => m.groups.includes(g1) && m.groups.includes(g4));
      const rBoth = rel.filter((r) => r.groups.includes(g1) && r.groups.includes(g4)), upd = rel.find((r) => r.id === 'R.UPD.1' && r.items.some((i) => i.rmi.id === 'RMI-003') && r.items.some((i) => i.rmi.id === 'RMI-016'));
      const in1 = M.rmis.filter((m) => m.groups.includes(g1)), r1 = rel.filter((r) => r.items.some((i) => in1.includes(i.rmi)));
      const c1 = rel.filter((r) => r.groups.includes(g1)), comps1 = [...new Set(c1.flatMap((r) => r.components))];
      const extra = rel.filter((r) => !r.groups.includes(g1) && r.components.some((c) => comps1.includes(c))); // risks of those components that RMG01 does not treat
      const lone = M.assumptions.filter((a) => !a.risks.some((r) => !r.notRelevant)), withComp = ids(rel.filter((r) => r.components.length).flatMap((r) => r.assumptions));
      return { both: both.length, rBoth: ids(rBoth), upd: !!upd, itemsBoth: ids(rBoth.flatMap((r) => r.items.map((i) => i.rmi)).filter((m) => m.groups.includes(g1) || m.groups.includes(g4))),
        in1: ids(in1), r1: ids(r1), c1: ids(c1), comps1: comps1.map((c) => c.name).sort(), extra: extra.length, lone: ids(lone), withComp };
    });
    eq([P.both, P.upd, P.rBoth.length > 0, P.extra > 0, P.lone.length > 0], [0, true, true, true, true], 'fixture preconditions (no item in RMG01 and RMG04; R.UPD.1 treated by both through different items)');
    await qApply('RMG01 AND RMG04');
    assert(/No path satisfies the whole search/.test(await page.textContent('.flow-host')) && /Dominance is on/.test(await page.textContent('.flow-host')), 'crown on items: RMG01 AND RMG04 = an item in both groups = none');
    await page.click('.seg.multi button.crown.t-risk'); await page.waitForTimeout(300);
    eq([await qCol('risk'), await qCol('rmi'), await qCol('group')], [P.rBoth, P.itemsBoth, ['RMG01', 'RMG04']], 'crown on risks: risks treated by both groups (through any of their items), their items of the two groups, the two groups');
    assert((await qCol('risk')).includes('R.UPD.1'), 'R.UPD.1 shown with the crown on risks');
    await page.click('.seg.multi button.crown.t-rmi'); await page.waitForTimeout(250); await qApply('RMG01');
    eq([await qCol('rmi'), await qCol('group'), await qCol('risk')], [P.in1, ['RMG01'], P.r1], 'crown on items, RMG01: the items of the group, the group, the risks of those items');
    await qOpen(); await page.fill('#flow-q', 'RMG01 OR RMG04'); await page.waitForTimeout(250);
    assert(/mitigation items \(dominant column\) match/.test(await page.textContent('#flow-q-status')), 'editor counts objects of the dominant column: ' + await page.textContent('#flow-q-status'));
    await page.keyboard.press('Escape'); await page.waitForTimeout(150);
    const exp = await page.evaluate(() => window.__rre.EXPORTS.connections.run().filter); assert(exp.includes('dominance = Mitigation items'), 'export states the dominance: ' + exp);
    await allCols(); await page.click('.seg.multi button.crown.t-component'); await page.waitForTimeout(250);
    eq([await qCol('component'), await qCol('risk')], [P.comps1, P.c1], 'crown on components, RMG01: the components and only the risks on the paths (treated by RMG01)');
    await page.click('.focusbar .btn:has-text("Show everything")'); await page.waitForTimeout(250);
    const asm = await qCol('assumption'); eq(asm, P.withComp, 'crown on components, no search: only assumptions linked to a component through a visible risk'); assert(!P.lone.some((a) => asm.includes(a)), 'an assumption without visible risks is shown');
    await page.click('.seg.multi button:has-text("Components")'); await page.waitForTimeout(250);
    eq((await domState()).on, ['assumption'], 'switching off the dominant column moves the crown to the leftmost active column');
    await page.click('#flow-dom'); await page.waitForTimeout(250);
    eq((await domState()).crowns, [], 'switched off: no crowns');
    const back = await qCol('assumption'); assert(P.lone.every((a) => back.includes(a)), 'off: assumptions without risks shown again, as before');
    await qApply('RMG01 AND RMG04'); eq(await qCol('risk'), P.rBoth, 'off: RMG01 AND RMG04 = risks treated by both, as before');
    await page.click('.focusbar .btn:has-text("Show everything")'); await page.evaluate(() => { window.__rre.state().state.ui.flow.cols = ['threat', 'risk', 'rmi', 'group']; }); await nav(page, 'overview'); await nav(page, 'connections');
    eq(await qCol('threat'), off, 'off: threats column as before');
    const q = await page.evaluate(() => { const { M } = window.__rre.state(), Q = window.__rre.Q, rel = M.risks.filter((r) => !r.notRelevant), ev = (s, d) => Q.evalFocus(Q.qParse(s).ast, rel, d).hits.length;
      return [ev('RMI-003 AND RMI-016', 'rmi'), ev('RMI-003 AND RMI-016', 'risk') === rel.filter((r) => ['RMI-003', 'RMI-016'].every((id) => r.items.some((i) => i.rmi.id === id))).length, ev('RMI-003 OR RMI-016', 'rmi')]; });
    eq(q, [0, true, 2], 'AND of two objects of the dominant column never holds; OR = both');
    eq(page.errors, [], 'script errors');
  });
  /* Linker: reset both columns; apply a filter in a column by typing it (empty = no filter) */
  const lkReset = () => page.evaluate(() => { const u = window.__rre.state().state.ui.linker; u.types = { L: 'risk', R: 'rmi' }; u.open = { L: [], R: [] }; u.linkMsg = false; u.hideNR = true;
    for (const k of ['L', 'R']) { u.flt[k] = { focus: null, draft: null, qOpen: false, libOpen: false, pending: [] }; u.lq[k] = { text: '', sim: null }; } });
  const lkFlt = async (side, text) => { if (!(await page.locator('#lk-' + side + '-q').count())) await page.click('#lk-' + side + '-q-mini'); await page.fill('#lk-' + side + '-q', text); await page.click('#lk-' + side + '-q-apply'); await page.waitForTimeout(250); };
  await test('F24', 'Linker (in development): two columns of chosen types; the left column opens details on the left, the right one on the right, both open at once; links stay in their window; Link changes nothing and says why', async () => {
    await lkReset();
    await nav(page, 'overview'); await nav(page, 'linker'); await page.waitForTimeout(200);
    eq([await page.locator('#lk-dev').count(), await page.locator('.view-head .tag.dev').count(), /MiniLisa: words only/.test(await page.textContent('#lk-lisa-mini'))], [0, 1, true], 'no development banner; the title is tagged; one line of MiniLisa status');
    assert((await page.textContent('.nav-i[data-view="linker"]')).includes('dev'), 'navigation marks the page as in development');
    const P = await page.evaluate(() => { const { M } = window.__rre.state(), r = M.risks.find((x) => !x.notRelevant && x.threat && x.items.length && M.risks.filter((y) => y.id === x.id).length === 1); const m = r.items[0].rmi, other = M.rmis.find((x) => !r.items.some((i) => i.rmi === x));
      return { nR: M.risks.filter((x) => !x.notRelevant).length, nM: M.rmis.length, nG: M.groups.length, r: r.id, m: m.id, line: r.items[0].line, other: other.id, threat: r.threat.id, g: M.groups[0].id }; });
    eq([await page.inputValue('#lk-type-L'), await page.inputValue('#lk-type-R'), await page.locator('#lk-rows-L .lk-row').count(), await page.locator('#lk-rows-R .lk-row').count()], ['risk', 'rmi', P.nR, P.nM], 'default columns: risks left, mitigation items right, every object listed (not-relevant risks hidden by default)');
    await page.click('#lk-rows-L .lk-row:has(.lk-row-id:text-is("' + P.r + '"))'); await page.waitForTimeout(200);
    eq([await page.textContent('#lk-det-L .dr-id'), await page.locator('#lk-det-R .lk-det').count(), await page.locator('#drawer .drawer').count()], [P.r, 0, 0], 'left object: details in the left window only (no side panel)');
    await page.mouse.move(5, 5); await page.waitForTimeout(100);
    /* the open object is outlined only; the linked objects of the other list get exactly the hover highlight of Connections */
    const look = await page.evaluate((rid) => {
      const { M } = window.__rre.state(), r = M.risks.find((x) => x.id === rid), cs = (el) => { const c = getComputedStyle(el); return [c.backgroundColor, c.borderTopColor, c.boxShadow]; };
      const like = (cls, t) => { const el = document.createElement('button'); el.className = 'fnode t-' + t + ' ' + cls; document.querySelector('.view').append(el); const v = cs(el); el.remove(); return v; };
      const on = document.querySelector('#lk-rows-L .lk-row.on'), plain = document.querySelector('#lk-rows-L .lk-row:not(.on):not(.hl):not(.nr)'), hl = document.querySelector('#lk-rows-R .lk-row.hl');
      return { on: [...document.querySelectorAll('#lk-rows-L .lk-row.on .lk-row-id')].map((e) => e.textContent), onBg: cs(on)[0] === cs(plain)[0], onLook: cs(on)[2] === like('focus', 'risk')[2],
        hl: [...document.querySelectorAll('#lk-rows-R .lk-row.hl .lk-row-id')].map((e) => e.textContent).sort(), exp: [...new Set(r.items.map((i) => i.rmi.id))].sort(), hlLook: JSON.stringify(cs(hl)) === JSON.stringify(like('hl', 'rmi')), hlFilled: cs(hl)[0] !== cs(plain)[0] };
    }, P.r);
    eq([look.on, look.onBg, look.onLook], [[P.r], true, true], 'open object: outlined like a focused object in Connections, not filled');
    eq([look.hl, look.hlLook, look.hlFilled], [look.exp, true, true], 'linked items of the other list: highlighted exactly like linked objects on hover in Connections');
    await lkFlt('R', P.m); eq(await page.locator('#lk-rows-R .lk-row').count(), 1, 'filter of the right column (an ID of its type)');
    await page.click('#lk-rows-R .lk-row'); await page.waitForTimeout(200);
    eq([await page.textContent('#lk-det-L .dr-id'), await page.textContent('#lk-det-R .dr-id'), await page.locator('#drawer .drawer').count()], [P.r, P.m, 0], 'both windows open at the same time');
    eq(await page.evaluate((mid) => [[...document.querySelectorAll('#lk-rows-L .lk-row.hl .lk-row-id')].map((e) => e.textContent).sort(), window.__rre.state().M.rmis.find((x) => x.id === mid).risks.filter((r) => !r.notRelevant).map((r) => r.id).sort()], P.m).then(([a, b]) => a.join() === b.join()), true, 'the risks using the right item are highlighted in the left list');
    const box = async (id) => page.locator(id + ' .lk-det').boundingBox(), bl = await box('#lk-det-L'), br = await box('#lk-det-R'), cl = await page.locator('#lk-rows-L').boundingBox(), cr = await page.locator('#lk-rows-R').boundingBox();
    assert(bl.x + bl.width <= cl.x && cl.x + cl.width <= cr.x && cr.x + cr.width <= br.x, 'order on screen: left window, left list, right list, right window');
    /* the windows follow the scroll of the lists: whole and just under the top bar while scrolling down (also at the end), back in place when scrolled up */
    const scrollTo = (y) => page.evaluate((y) => { const m = document.querySelector('main'); m.scrollTop = y === 'end' ? m.scrollHeight : y; }, y);
    const wins = () => page.evaluate(() => { const m = document.querySelector('main').getBoundingClientRect(), r = (s) => document.querySelector(s).getBoundingClientRect();
      return ['#lk-det-L .lk-det', '#lk-det-R .lk-det'].map((s) => [Math.round(r(s).top - m.top), r(s).bottom <= m.bottom]).concat([[Math.round(r('.lk-main').top - m.top), r('.lk-main').bottom > m.bottom]]); });
    const w0 = await wins(); assert(w0[2][0] > 100 && w0[2][1], 'the lists start below the panels and are longer than the screen: ' + JSON.stringify(w0));
    await scrollTo(w0[2][0] + 300); await page.waitForTimeout(100); eq((await wins()).slice(0, 2), [[8, true], [8, true]], 'scrolled down: both windows whole, 8 px under the top bar');
    await scrollTo('end'); await page.waitForTimeout(100); eq((await wins()).slice(0, 2), [[8, true], [8, true]], 'scrolled to the end of the lists: both windows still whole at the top');
    await scrollTo(0); await page.waitForTimeout(100); eq((await wins()).map((x) => x[0]), [w0[0][0], w0[1][0], w0[2][0]], 'scrolled back up: the windows are back at the top of the lists');
    const rel = await page.textContent('#lk-rel'); assert(rel.includes('Linked in the workbook') && rel.includes(P.r + ' lists ' + P.m) && rel.includes('line ' + P.line), 'link status: ' + rel);
    await page.click('#lk-det-L .chip.t-threat'); await page.waitForTimeout(200);
    eq([await page.textContent('#lk-det-L .dr-id'), await page.textContent('#lk-det-R .dr-id'), await page.locator('#drawer .drawer').count()], [P.threat, P.m, 0], 'a link inside the left window opens in the left window');
    await page.click('#lk-det-L .dr-head .icon-btn >> nth=0'); await page.waitForTimeout(200); eq(await page.textContent('#lk-det-L .dr-id'), P.r, 'back in the left window');
    const before = await page.evaluate(() => ({ w: window.__spy.writes.length + window.__spy.creates.length + window.__spy.removes.length, ls: Object.keys(localStorage).sort(), items: window.__rre.state().M.risks.map((r) => r.items.length).join() }));
    await page.click('#lk-link', { force: true }); await page.waitForTimeout(200);
    assert(/write version of the app is still in development/.test(await page.textContent('#lk-msg')) && /Nothing was changed/.test(await page.textContent('#lk-msg')), 'Link explains why it does not work');
    const after = await page.evaluate(() => ({ w: window.__spy.writes.length + window.__spy.creates.length + window.__spy.removes.length, ls: Object.keys(localStorage).sort(), items: window.__rre.state().M.risks.map((r) => r.items.length).join() }));
    eq(after, before, 'Link writes nothing (files, browser storage, model)');
    await lkFlt('R', P.other); await page.click('#lk-rows-R .lk-row'); await page.waitForTimeout(200);
    assert((await page.textContent('#lk-rel')).includes('Not linked'), 'not linked: ' + await page.textContent('#lk-rel'));
    await lkFlt('R', '');
    await page.selectOption('#lk-type-R', 'group'); await page.waitForTimeout(200); eq(await page.locator('#lk-rows-R .lk-row').count(), P.nG, 'right column switched to groups');
    await page.click('#lk-rows-R .lk-row:has(.lk-row-id:text-is("' + P.g + '"))'); await page.waitForTimeout(200); eq(await page.textContent('#lk-det-R .dr-id'), P.g, 'group opened on the right');
    await page.click('#lk-det-R .lk-close'); await page.click('#lk-det-L .lk-close'); await page.waitForTimeout(200);
    eq([await page.locator('.lk-det').count(), (await page.textContent('#lk-bar')).includes('Open an object in the left column')], [0, true], 'windows closed');
    eq(page.errors, [], 'script errors');
  });
  const plural2 = (n) => n + (n === 1 ? ' entry' : ' entries');
  const qCol2 = (side) => page.evaluate((x) => [...document.querySelectorAll('#lk-rows-' + x + ' .lk-row .lk-row-id')].map((e) => e.textContent).sort(), side);
  const qFocus2 = (side) => page.evaluate((x) => window.__rre.Q.exprToText(window.__rre.state().state.ui.linker.flt[x].focus), side);
  await test('F25', 'Linker column filters: the Connections filters of the column’s own type (builder without the object step, own “RMI ID” attribute in “Any attribute”), IDs of other types refused with a hint, library limited to the column type', async () => {
    await lkReset(); await page.evaluate(() => { const L = window.__rre.Q.searchLib; L.items = L.items.filter((x) => !/^lk-/.test(x.name)); });
    await nav(page, 'overview'); await nav(page, 'linker'); await page.waitForTimeout(200);
    const P = await page.evaluate(() => { const { M } = window.__rre.state(), Q = window.__rre.Q; const withId = M.risks.filter((r) => r.items.some((i) => i.rmi.id === 'RMI-003')), exp = withId.filter((r) => !r.notRelevant).map((r) => r.id).sort();
      const sec = M.rmis.filter((m) => /security/i.test(m.responsible || '')).map((m) => m.id).sort();
      return { exp, all: withId.length, any: Q.filterSet({ type: 'risk', field: 'any', op: 'contains', text: 'RMI-003', whole: true }).size, sec, nR: M.risks.filter((r) => !r.notRelevant).length }; });
    eq(P.any, P.all, '“Any attribute” of risks finds the RMI IDs of their “RMI ID” cell (also in Connections)'); assert(P.exp.length > 1 && P.sec.length > 1, 'fixture preconditions');
    await page.click('#lk-L-new-filter'); await page.waitForTimeout(200);
    eq([await page.locator('#fb-fixed').count(), await page.locator('.fb-type').count(), await page.locator('.gfield[data-field="rmiIds"]').count()], [1, 0, 1], 'builder: object fixed to the column type, no type tiles, RMI ID attribute in the card');
    await page.click('.gfield[data-field="any"]'); await page.fill('#fb-word', 'RMI-003'); await page.fill('#fb-name', 'lk-risk-rmi003'); await page.waitForTimeout(200);
    eq(await page.textContent('#fb-count'), String(P.exp.length), 'preview count'); await page.click('#fb-save-add'); await page.waitForTimeout(300);
    eq([await qCol2('L'), await page.textContent('#lk-L-q-mini .qmini-t'), await page.textContent('#lk-count-L')], [P.exp, '@lk-risk-rmi003', P.exp.length + ' / ' + P.nR], 'saved and added: the left column keeps exactly the risks that list RMI-003');
    await page.click('#lk-L-q-mini'); await page.fill('#lk-L-q', 'RMI-003'); await page.waitForTimeout(300);
    const st = await page.textContent('#lk-L-q-status'); assert(/“RMI-003” is a mitigation item/.test(st) && /“Any attribute” contains RMI-003/.test(st), 'other type refused with a hint: ' + st);
    eq(await page.locator('#lk-L-q-apply').isDisabled(), true, 'Apply is disabled for a refused search');
    await page.press('#lk-L-q', 'Enter'); await page.waitForTimeout(200); eq(await qFocus2('L'), '@lk-risk-rmi003', 'Enter does not apply it either');
    await page.fill('#lk-L-q', '@lk-risk-rmi003 AND NOT ' + P.exp[0]); await page.click('#lk-L-q-apply'); await page.waitForTimeout(250);
    eq(await qCol2('L'), P.exp.slice(1), 'AND NOT with an ID of the column type');
    await page.click('#lk-ctl-L .focusbar button.focus-op.op-and'); await page.waitForTimeout(250); eq([await qFocus2('L'), (await qCol2('L')).length], ['@lk-risk-rmi003 OR NOT ' + P.exp[0], P.nR], 'the focus bar switches AND to OR (f OR NOT r = every risk, as r is in f)');
    await page.evaluate(() => window.__rre.Q.searchLib.items.push({ kind: 'filter', name: 'lk-rmi-security', type: 'rmi', field: 'responsible', op: 'contains', text: 'security', whole: false }, { kind: 'search', name: 'lk-mixed', expr: 'RMI-003 OR T.BSI.15' }));
    await lkFlt('R', '@lk-rmi-security'); eq(await qCol2('R'), P.sec, 'right column (items) filtered by an item filter');
    /* the library is shared with Connections (earlier tests left entries in it): a column lists exactly the entries usable for its type */
    const libExp = (t) => page.evaluate((t) => { const { Q, L } = window.__rre, it = Q.searchLib.items; return { names: it.filter((x) => L.lkUsable(x, t)).map((x) => '@' + x.name), hidden: it.filter((x) => !L.lkUsable(x, t)).length }; }, t);
    const libShown = (side) => page.locator('#lk-' + side + '-lib .lib-name').allTextContents();
    await page.click('#lk-L-lib-btn'); await page.waitForTimeout(200);
    const eL = await libExp('risk'), sL = await libShown('L');
    eq([sL, sL.includes('@lk-risk-rmi003'), sL.includes('@lk-rmi-security') || sL.includes('@lk-mixed'), (await page.textContent('#lk-L-lib')).includes(plural2(eL.hidden) + ' of other types not shown')], [eL.names, true, false, true], 'left library: only the entries usable for risks');
    await page.click('#lk-R-lib-btn'); await page.waitForTimeout(200);
    const eR = await libExp('rmi'), sR = await libShown('R');
    eq([await page.locator('#lk-L-lib').count(), sR, sR.includes('@lk-rmi-security'), sR.includes('@lk-risk-rmi003')], [0, eR.names, true, false], 'one library panel at a time; right library: only the entries usable for items');
    await page.selectOption('#lk-type-L', 'threat'); await page.waitForTimeout(250);
    eq([await qFocus2('L'), await page.locator('#lk-rows-L .lk-row').count()], ['', await page.evaluate(() => window.__rre.state().M.threats.filter((t) => !(t.risks.length && t.risks.every((r) => r.notRelevant))).length)], 'changing the column type clears its filter');
    eq(page.errors, [], 'script errors');
  });
  await test('F28', 'Linker “Hide not relevant”: on by default; hides not-relevant risks and threats with only such risks in the lists (filters and highlights follow); off shows them', async () => {
    await lkReset(); await nav(page, 'overview'); await nav(page, 'linker'); await page.waitForTimeout(200);
    const P = await page.evaluate(() => { const { M } = window.__rre.state(), nr = M.risks.filter((r) => r.notRelevant), t = M.threats.find((x) => x.risks.length && x.risks.every((r) => r.notRelevant));
      const m = M.rmis.find((x) => x.risks.some((r) => r.notRelevant) && x.risks.some((r) => !r.notRelevant));
      return { all: M.risks.length, rel: M.risks.length - nr.length, nr: nr.map((r) => r.id), t: t && t.id, nT: M.threats.length, m: m && m.id, mRel: m && m.risks.filter((r) => !r.notRelevant).map((r) => r.id).sort(), mAll: m && m.risks.map((r) => r.id).sort() }; });
    assert(P.nr.length && P.t && P.m, 'fixture preconditions');
    eq([await page.getAttribute('#nr-hideNR', 'aria-pressed'), await page.locator('#lk-rows-L .lk-row').count(), (await qCol2('L')).some((id) => P.nr.includes(id))], ['true', P.rel, false], 'on by default: not-relevant risks hidden');
    await lkFlt('R', P.m); await page.click('#lk-rows-R .lk-row'); await page.waitForTimeout(200);
    eq(await page.evaluate(() => [...document.querySelectorAll('#lk-rows-L .lk-row.hl .lk-row-id')].map((e) => e.textContent).sort()), P.mRel, 'highlights: only the visible risks of the item');
    await page.selectOption('#lk-type-L', 'threat'); await page.waitForTimeout(200); assert(!(await qCol2('L')).includes(P.t), 'a threat with only not-relevant risks is hidden');
    await page.click('#nr-hideNR'); await page.waitForTimeout(250);
    eq([await page.getAttribute('#nr-hideNR', 'aria-pressed'), await page.locator('#lk-rows-L .lk-row').count(), (await qCol2('L')).includes(P.t)], ['false', P.nT, true], 'off: every threat');
    await page.selectOption('#lk-type-L', 'risk'); await page.waitForTimeout(200);
    eq([await page.locator('#lk-rows-L .lk-row').count(), await page.evaluate(() => [...document.querySelectorAll('#lk-rows-L .lk-row.hl .lk-row-id')].map((e) => e.textContent).sort())], [P.all, P.mAll], 'off: every risk, highlights through every risk');
    await lkReset(); eq(page.errors, [], 'script errors');
  });
  /* ---------- the requirements workbook (optional second workbook, read only) ---------- */
  const REQ_EXP = JSON.parse(execFileSync('python3', [path.join(ROOT, 'sample', 'make_requirements.py'), '--json'], { encoding: 'utf8' })); // what the generator put into the sheets
  const REQ_KEYS = ['id', 'mainCategory', 'subCategory', 'reqGroup', 'title', 'description', 'prioMil', 'prioCiv', 'stdOrigin', 'stdOriginId', 'originPriority', 'modalVerb'];
  const reqOpen = async (pg, f) => { await pg.setInputFiles('#req-input', f || fx('requirements.xlsx')); await pg.waitForSelector('#req-chip', { timeout: 8000 }); };
  await test('F30', 'Requirements workbook: only the sheets “HENSOLDT Secure SW req. …” (not the one called exactly so, not others) are read, header in row 3 from B3 found by names whatever the first word; every field read; its findings point to the file, sheet and cell; kept when the risk workbook is read again', async () => {
    await lkReset(); await nav(page, 'overview');
    const before = await page.evaluate(() => { const { M } = window.__rre.state(); return { issues: M.issues.length, cats: { ...M.stats.cats } }; });
    await reqOpen(page);
    const r = await page.evaluate((keys) => { const { M } = window.__rre.state(), RQ = window.__rre.R.RQ;
      return { reqs: M.reqs.map((q) => ({ sheet: q.sheet, row: q.row + 1, ...Object.fromEntries(keys.map((k) => [k, k === 'id' && q.issues.some((i) => i.code === 'F_MISSING_ID') ? '' : q[k]])) })),
        sheets: RQ.model.sheetReport.map((s) => [s.name, s.role || 'ignored', s.headerRow, s.rows]), types: [...new Set(M.reqs.map((q) => q.type))],
        issues: RQ.model.issues.map((i) => [i.code, i.sheet, i.cell, i.book, i.refs.map((o) => o.id).join(',')]), all: M.issues.length, cats: M.stats.cats,
        linked: M.reqs.every((q) => !q.rmis.length && !q.risks.length) && M.rmis.every((m) => Array.isArray(m.reqs) && !m.reqs.length) };
    }, REQ_KEYS);
    eq(r.reqs, REQ_EXP, 'every requirement and every field, as written by the generator (sheet, row, 12 columns; the word before “Main Category” etc. differs between sheets)');
    eq(r.sheets, [['Cover', 'ignored', null, 0], ['HENSOLDT Secure SW req.', 'ignored', null, 0], ['HENSOLDT Secure SW req. Auth', 'Requirements', 3, 5], ['HENSOLDT Secure SW req. Comms', 'Requirements', 3, 5],
      ['HENSOLDT Secure SW req. Logging', 'Requirements', 3, 3], ['HENSOLDT Secure SW req. Draft', 'Requirements', null, 0], ['Other requirements', 'ignored', null, 0]], 'sheets read and ignored (exact prefix and other names ignored although they have the same table)');
    const S = 'HENSOLDT Secure SW req. ';
    eq(r.issues, [['W_MISSING', S + 'Auth', 'F9', 'requirements.xlsx', 'AUTH-005'], ['C_DUP_ID', S + 'Comms', 'B7', 'requirements.xlsx', 'AUTH-002,AUTH-002'], ['F_MISSING_ID', S + 'Comms', 'B8', 'requirements.xlsx', '(Comms, row 8)'],
      ['F_STRUCT', S + 'Logging', 'row 3', 'requirements.xlsx', ''], ['F_STRUCT', S + 'Draft', null, 'requirements.xlsx', '']], 'findings: no title, duplicate ID, no ID, missing column, no header row — each with file, sheet and cell');
    eq([r.types, r.linked, r.all, r.cats.format + r.cats.consistency + r.cats.warning], [['req'], true, before.issues + 5, before.issues + 5], 'objects of type req, not linked yet; findings added to the risk workbook’s');
    eq(await page.evaluate(() => [...document.querySelectorAll('.counter b')].map((b) => +b.textContent)), [r.cats.format, r.cats.consistency, r.cats.warning], 'top-bar counters include the requirements’ findings');
    await nav(page, 'issues'); await page.fill('.view .searchbox input', 'AUTH-002'); await page.waitForTimeout(300);
    assert((await page.textContent('#main')).includes('requirements.xlsx · “HENSOLDT Secure SW req. Comms” · cell B7'), 'Errors & warnings: location with the requirements file');
    await page.fill('.view .searchbox input', ''); await page.waitForTimeout(200);
    /* global search and side panel */
    await page.fill('#global-search', 'payload encryption'); await page.waitForTimeout(300);
    await page.click('.search-i.t-req:has(.chip-id:text-is("COM-002"))'); await page.waitForSelector('#drawer .drawer');
    const dr = await page.textContent('#drawer .drawer');
    assert(/Requirement/.test(dr) && dr.includes('COM-002') && dr.includes('Telemetry payloads shall be encrypted end to end.') && dr.includes('IEC 62443-4-2') && dr.includes('Requirements workbook “requirements.xlsx”, sheet “HENSOLDT Secure SW req. Comms”, row 5') && /Not linked yet/.test(dr), 'side panel of a requirement: ' + dr.slice(0, 300));
    await page.keyboard.press('Escape');
    /* kept when the risk workbook is read again; a workbook without requirement sheets is refused and the requirements stay */
    await page.click('#reload-btn'); await page.waitForTimeout(500);
    eq(await page.evaluate(() => { const { M } = window.__rre.state(); return [M.reqs.length, M.issues.filter((i) => i.book).length, M.by.req.get('COM-002').title]; }), [REQ_EXP.length, 5, 'Payload encryption'], 'risk workbook read again: the requirements stay');
    await page.setInputFiles('#req-input', fx('sample.xlsx')); await page.waitForSelector('.toast.error:has-text("has no sheet whose name starts with")', { timeout: 5000 });
    eq(await page.evaluate(() => [window.__rre.R.RQ.model.file.name, window.__rre.state().M.reqs.length]), ['requirements.xlsx', REQ_EXP.length], 'a workbook without requirement sheets is refused; the requirements stay');
    /* the dialog: sheets, close */
    await page.click('#req-chip'); await page.waitForSelector('#req-sheets');
    assert((await page.textContent('#req-sheets')).includes('ignored (only the prefix: ignored)') && (await page.textContent('#req-sheets')).includes('no header row'), 'dialog lists the sheets');
    await page.click('#req-close'); await page.waitForSelector('#req-open');
    eq(await page.evaluate(() => { const { M } = window.__rre.state(); return [M.reqs.length, M.issues.length, window.__rre.R.RQ.model]; }), [0, before.issues, null], 'closed: no requirements, no findings of them');
    eq(page.errors, [], 'script errors');
  });
  await test('F31', 'Requirements in the Linker (column type, filters of their own attributes, MiniLisa, not linked yet) and in Connections (column right of the mitigation groups)', async () => {
    await reqOpen(page); await lkReset(); await nav(page, 'overview'); await nav(page, 'linker'); await page.waitForTimeout(200);
    assert((await page.locator('#lk-type-R option[value="req"]').count()) === 1, 'Requirements is a column type');
    await page.selectOption('#lk-type-R', 'req'); await page.waitForTimeout(250);
    const order = REQ_EXP.map((x) => x.id || '(Comms, row 8)');
    eq(await page.evaluate(() => [...document.querySelectorAll('#lk-rows-R .lk-row .lk-row-id')].map((e) => e.textContent)), order, 'every requirement, in the order of the workbook');
    await lkFlt('R', 'COM-003'); eq(await qCol2('R'), ['COM-003'], 'filter by a requirement ID');
    await page.click('#lk-R-q-mini'); await page.fill('#lk-R-q', 'RMI-001'); await page.waitForTimeout(300);
    assert(/is a mitigation item and this column lists requirements/.test(await page.textContent('#lk-R-q-status')) && await page.locator('#lk-R-q-apply').isDisabled(), 'an ID of another type is refused with a hint');
    await lkFlt('R', '');
    await page.evaluate(() => window.__rre.Q.searchLib.items.push({ kind: 'filter', name: 'mil-high', type: 'req', field: 'prioMil', op: 'contains', text: 'High', whole: true }));
    await lkFlt('R', '@mil-high');
    eq(await qCol2('R'), REQ_EXP.filter((x) => x.prioMil === 'High').map((x) => x.id || '(Comms, row 8)').sort(), 'content filter on a requirement attribute (Implementation priority (mil.))');
    /* MiniLisa (keywords without the models folder) among what the filter keeps */
    await page.fill('#lk-R-lisa', 'encrypted'); await page.press('#lk-R-lisa', 'Enter'); await page.waitForTimeout(400);
    const exp = await page.evaluate(async () => { const { L, Q } = window.__rre; const set = Q.filterSet(Q.searchLib.items.find((x) => x.name === 'mil-high')); return (await L.lisaSearch('encrypted', 'req', set)).hits.map((x) => x.o.id); });
    eq(await page.evaluate(() => [...document.querySelectorAll('#lk-rows-R .lk-row .lk-row-id')].map((e) => e.textContent)), exp, 'MiniLisa lists its ranking among the filtered requirements');
    assert(exp.length && exp.includes('COM-002'), 'keyword hit: ' + exp);
    await page.fill('#lk-R-lisa', ''); await page.press('#lk-R-lisa', 'Enter'); await lkFlt('R', ''); await page.waitForTimeout(200);
    /* an item on the left, a requirement on the right: not linked yet, no highlights */
    await page.selectOption('#lk-type-L', 'rmi'); await page.waitForTimeout(200);
    await page.click('#lk-rows-L .lk-row >> nth=0'); await page.click('#lk-rows-R .lk-row:has(.lk-row-id:text-is("AUTH-001"))'); await page.waitForTimeout(200);
    const rel = await page.textContent('#lk-rel');
    assert(/Not linked/.test(rel) && /no links to mitigation items yet/.test(rel), 'link status: ' + rel);
    eq([await page.locator('.lk-row.hl').count(), await page.textContent('#lk-det-R .dr-id')], [0, 'AUTH-001'], 'nothing highlighted; details on the right');
    await lkReset();
    /* Connections: the Requirements column right of the mitigation groups */
    const flow0 = await page.evaluate(() => ({ ...window.__rre.state().state.ui.flow }));
    await nav(page, 'connections'); await page.click('.seg.multi button:has-text("Requirements")'); await page.waitForTimeout(300);
    eq(await page.evaluate(() => [...document.querySelectorAll('.flow-col-h')].map((e) => e.firstChild && e.textContent.replace(/\d+$/, ''))), ['Threats', 'Risks', 'Mitigation items', 'Mitigation groups', 'Requirements'], 'column order: Requirements right of Mitigation groups');
    eq(await page.locator('.fnode.t-req').count(), REQ_EXP.length, 'without a search: every requirement (none is linked)');
    await page.evaluate(() => { const { M, state } = window.__rre.state(); state.ui.flow.focus = window.__rre.Q.QX.obj(M.by.req.get('LOG-002')); }); await nav(page, 'overview'); await nav(page, 'connections'); await page.waitForTimeout(300);
    eq([await page.evaluate(() => [...document.querySelectorAll('.fnode .fnode-id')].map((e) => e.textContent))], [['LOG-002']], 'a requirement in the search: only it (no links)');
    await page.click('#flow-q-mini'); await page.fill('#flow-q', 'req:AUTH-001 OR COM-001'); await page.press('#flow-q', 'Enter'); await page.waitForTimeout(300);
    eq(await page.evaluate(() => [...document.querySelectorAll('.fnode.t-req .fnode-id')].map((e) => e.textContent).sort()), ['AUTH-001', 'COM-001'], 'typed search with requirement IDs');
    await page.evaluate((f) => { const u = window.__rre.state().state.ui.flow; u.focus = null; u.cols = f.cols; u.qOpen = false; u.draft = null; }, flow0);
    await nav(page, 'overview'); eq(page.errors, [], 'script errors');
  });
  await test('F33', 'Black explanation box (tooltip): only after the mouse rests ~0.5 s; never on the objects of Connections and of the Linker lists; the page is called “Linker”', async () => {
    await lkReset(); await nav(page, 'overview'); await nav(page, 'connections'); await page.waitForTimeout(300);
    const shown = () => page.evaluate(() => document.querySelector('.tooltip').classList.contains('on'));
    await page.mouse.move(5, 5); await page.waitForTimeout(100);
    await page.hover('#nr-hideNR'); await page.waitForTimeout(200); const early = await shown();
    await page.waitForTimeout(600); const late = await shown();
    eq([early, late], [false, true], 'a button: not after 0.2 s, shown after 0.8 s');
    await page.hover('.fnode.t-risk >> nth=0'); await page.waitForTimeout(900); eq(await shown(), false, 'a Connections object: never');
    await page.hover('.fnode.t-risk .pill >> nth=0'); await page.waitForTimeout(900); eq(await shown(), false, 'not on what is inside an object either');
    await nav(page, 'linker'); await page.waitForTimeout(300);
    await page.hover('#lk-rows-L .lk-row >> nth=0'); await page.waitForTimeout(900); eq(await shown(), false, 'a Linker list object: never');
    eq([(await page.textContent('.nav-i[data-view="linker"] span')).trim(), (await page.textContent('.view-head h1')).includes('Linker'), (await page.textContent('#main')).includes('Linker helper')], ['Linker', true, false], 'called Linker');
    await page.mouse.move(5, 5); await nav(page, 'overview'); eq(page.errors, [], 'script errors');
  });
  await test('F34', 'Requirements “Main category” and “Sub-category” filters: chosen from their lists (and the workbook’s other values, marked); “is one of” / “is not one of”, any case; saved in the library and validated when loaded', async () => {
    const MAIN = ['Prepare Organization', 'Protect the Software', 'Produce well-secured Software - Technical Architecture', 'Produce well-secured Software - DevSecOps', 'Respond to Vulnerabilities', 'Other topics'];
    const SUB = ['Authentication', 'Authorization', 'API and Webinterfaces', 'Cryptography', 'Data Protection', 'Software integrity', 'Web frontend security', 'Container', 'Error handling', 'WebRTC',
      'Encoding and Sanitization', 'Secure Coding & Secure Architecture', 'Configuration', 'Logging', 'File handling', 'Session Management'];
    const ids = (field, pick, not) => REQ_EXP.filter((x) => pick.map((v) => v.toLowerCase()).includes(x[field].toLowerCase()) !== !!not).map((x) => x.id || '(Comms, row 8)').sort();
    const pickOf = () => page.evaluate(() => [...document.querySelectorAll('#fb-pick .fb-pick-i')].map((b) => [b.dataset.value, b.classList.contains('extra')]));
    const tick = async (vals) => { for (const v of vals) await page.click('#fb-pick .fb-pick-i[data-value="' + v + '"]'); };
    await lkReset(); await nav(page, 'overview'); await nav(page, 'linker'); await page.selectOption('#lk-type-R', 'req'); await page.waitForTimeout(200);
    await page.click('#lk-R-new-filter'); await page.click('.gfield[data-field="mainCategory"]'); await page.waitForTimeout(150);
    const ops = await page.evaluate(() => [...document.querySelectorAll('.fb-cond .seg button')].map((b) => [b.textContent, b.classList.contains('on')]));
    eq(ops.slice(0, 2), [['is one of', true], ['is not one of', false]], 'list conditions offered first, “is one of” chosen');
    eq(await pickOf(), MAIN.map((c) => [c, false]).concat([['Monitoring', true]]), 'main categories: the six of the list in order, then the workbook’s other value, marked');
    const T = 'Produce well-secured Software - Technical Architecture';
    await tick(['Protect the Software', T]);
    eq(await page.textContent('#fb-count'), String(ids('mainCategory', ['Protect the Software', T]).length), 'is one of two main categories (any case: one is written in lower case in the workbook)');
    /* the same choice for the sub-category */
    await page.click('.gfield[data-field="subCategory"]'); await page.waitForTimeout(150);
    eq(await pickOf(), SUB.map((c) => [c, false]).concat([['Certificates', true]]), 'sub-categories: the sixteen of the list in order, then the workbook’s other value, marked');
    await tick(['Authentication', 'Logging', 'Data Protection']);
    eq(await page.textContent('#fb-count'), String(ids('subCategory', ['Authentication', 'Logging', 'Data Protection']).length), 'is one of three sub-categories (any case)');
    await page.click('.fb-cond .seg button:text-is("is not one of")');
    eq(await page.textContent('#fb-count'), String(ids('subCategory', ['Authentication', 'Logging', 'Data Protection'], true).length), 'is not one of: the others');
    await page.click('#fb-save-add'); await page.waitForTimeout(300);
    eq(await qCol2('R'), ids('subCategory', ['Authentication', 'Logging', 'Data Protection'], true), 'saved and applied: the column keeps exactly those requirements');
    const lib = await page.evaluate(() => { const { searchLib, libItemFrom } = window.__rre.Q, it = searchLib.items.find((x) => x.field === 'subCategory');
      const bad = [{ ...it, name: 'b1', values: [] }, { ...it, name: 'b2', values: [3] }, { ...it, name: 'b3', field: 'title' }, { ...it, name: 'b4', op: 'is', values: undefined }].map((x) => libItemFrom(x));
      return { op: it.op, values: it.values, again: JSON.stringify(libItemFrom(JSON.parse(JSON.stringify(it)))) === JSON.stringify(it), bad }; });
    eq(lib, { op: 'isnot', values: ['Authentication', 'Logging', 'Data Protection'], again: true, bad: [null, null, null, null] }, 'library entry: the chosen values; loaded again unchanged; invalid entries refused (no value, not text, a field without a list)');
    await lkReset(); await nav(page, 'overview'); eq(page.errors, [], 'script errors');
  });
  await test('F35', 'Settings page holds MiniLisa (models folder, saved index) and the workspaces; the Linker: no banner, column panels above the lists (wider), foldable, the library compact inside its panel, details windows resizable (drag, keys, limits)', async () => {
    eq(await page.evaluate(() => [...document.querySelectorAll('.nav-i')].map((a) => a.dataset.view).filter((v) => /settings|workspaces/.test(v))), ['settings'], 'navigation: Settings, no separate Workspaces');
    await nav(page, 'settings'); await page.waitForTimeout(200);
    eq([await page.locator('#set-lisa #set-load-models').count(), await page.locator('#set-save-index').count(), await page.locator('#ws-panel').count()], [1, 1, 1], 'Settings: the MiniLisa card and the workspaces');
    await lkReset(); await nav(page, 'linker'); await page.waitForTimeout(250);
    eq([await page.locator('#set-lisa').count(), await page.locator('#lk-dev').count(), await page.locator('#lk-lisa-mini').count()], [0, 0, 1], 'Linker: no MiniLisa card, no banner, one status line');
    const rid = await page.evaluate(() => window.__rre.state().M.risks.find((r) => !r.notRelevant).id);
    await page.click('#lk-rows-L .lk-row >> nth=0'); await page.click('#lk-rows-R .lk-row >> nth=0'); await page.waitForTimeout(200);
    const box = (sel) => page.locator(sel).boundingBox();
    const [pl, pr, rl, cl] = [await box('#lk-panel-L'), await box('#lk-panel-R'), await box('#lk-rows-L'), await box('.lk-col-left')];
    assert(Math.abs(pl.y - pr.y) < 2 && pl.y + pl.height < rl.y && pl.width > cl.width + 50, 'panels side by side, above the lists and wider than a list: ' + JSON.stringify([pl, cl]));
    /* fold: one line with what is applied */
    await lkFlt('L', rid); await page.click('#lk-fold-L'); await page.waitForTimeout(100);
    eq([await page.locator('#lk-panel-b-L').isVisible(), await page.locator('#lk-sum-L').isVisible(), (await page.textContent('#lk-sum-L')).includes(rid), await page.getAttribute('#lk-fold-L', 'aria-expanded')], [false, true, true, 'false'], 'folded: only the summary of the filter');
    eq(await page.locator('#lk-rows-L .lk-row').count(), 1, 'the folded filter still applies');
    await page.click('#lk-fold-L'); eq(await page.locator('#lk-panel-b-L').isVisible(), true, 'unfolded'); await lkFlt('L', '');
    /* the library opens inside the panel of its column, compact */
    await page.click('#lk-R-lib-btn'); await page.waitForSelector('#lk-R-lib');
    eq(await page.evaluate(() => { const l = document.querySelector('#lk-R-lib'), list = l.querySelector('.lib-list'); return [!!l.closest('#lk-panel-R'), l.classList.contains('compact'), list ? getComputedStyle(list).maxHeight : '168px', !!l.querySelector('.lib-info'), document.querySelectorAll('.libp').length]; }),
      [true, true, '168px', true, 1], 'library: in the right panel, compact (short scrolling lists, the note in a tooltip), one at a time');
    await page.click('#lk-R-lib-btn'); eq(await page.locator('.libp').count(), 0, 'library closed');
    /* resizing the details windows */
    const w = (side) => page.evaluate((x) => document.querySelector('#lk-det-' + x).getBoundingClientRect().width, side);
    const wl0 = await w('L'), h = await box('#lk-resize-L');
    await page.mouse.move(h.x + h.width / 2, h.y + 40); await page.mouse.down(); await page.mouse.move(h.x + h.width / 2 + 120, h.y + 40, { steps: 6 }); await page.mouse.up();
    assert(Math.abs((await w('L')) - (wl0 + 120)) <= 2, 'dragging the left handle 120 px to the right widens the left window: ' + wl0 + ' -> ' + await w('L'));
    const wr0 = await w('R'); await page.focus('#lk-resize-R'); await page.keyboard.press('ArrowLeft');
    eq(Math.round(await w('R')) - Math.round(wr0), 24, 'arrow key toward the lists widens the right window');
    await page.mouse.move(h.x + 125, h.y + 40); await page.mouse.down(); await page.mouse.move(h.x - 900, h.y + 40, { steps: 4 }); await page.mouse.up();
    eq([Math.round(await w('L')), await page.getAttribute('#lk-resize-L', 'aria-valuenow')], [260, '260'], 'not narrower than 260 px');
    await page.click('#lk-det-L .lk-close'); eq(await page.locator('#lk-resize-L').isVisible(), false, 'no handle without a window');
    await page.evaluate(() => { const u = window.__rre.state().state.ui.linker; u.detW = { L: 440, R: 440 }; u.fold = { L: false, R: false }; });
    await lkReset(); await nav(page, 'overview'); eq(page.errors, [], 'script errors');
  });
  await test('F36', 'Connections → Linker: the Linker icon of a column sends exactly what the column shows (search, Dominance, “Hide not relevant”) to the left or right Linker column as @name, a Connections filter of the library computed again at every use; reused, renamed, usable like the other filters, loops refused, validated when loaded; nothing written', async () => {
    const flowSet = (o) => page.evaluate((o) => Object.assign(window.__rre.state().state.ui.flow, { cols: ['component', 'threat', 'risk', 'rmi', 'group'], focus: null, draft: null, qOpen: false, libOpen: false, pending: [], dom: null, hideNR: true }, o), o || {});
    const toConn = async (o) => { await flowSet(o); await nav(page, 'overview'); await nav(page, 'connections'); await page.waitForTimeout(200); };
    const entry = (n) => page.evaluate((n) => window.__rre.Q.searchLib.items.find((x) => x.name === n) || null, n);
    await lkReset(); await toConn();
    const before = await page.evaluate(() => ({ w: window.__spy.writes.length + window.__spy.creates.length + window.__spy.removes.length, ls: Object.keys(localStorage).sort(), n: window.__rre.Q.searchLib.items.length }));
    const P = await page.evaluate(() => { const { M } = window.__rre.state(), rel = M.risks.filter((r) => !r.notRelevant), gw = M.components.find((c) => c.name === 'Edge Gateway');
      const other = M.components.find((c) => c !== gw && c.risks.some((r) => !r.notRelevant)), t = M.threats.find((x) => x.risks.length > 1 && x.risks.every((r) => r.notRelevant)) || M.threats.find((x) => x.risks.length && x.risks.every((r) => r.notRelevant));
      const ids = (l) => [...new Set(l.map((o) => o.id))].sort();
      return { other: other.name, gwRisks: ids(rel.filter((r) => r.components.includes(gw))), otherRisks: ids(rel.filter((r) => r.components.includes(other))), t: t.id, tRisks: ids(t.risks) }; });
    /* 1. plain search: the items of the Edge Gateway go to the right column */
    await qApply('"Edge Gateway"'); const shown = await qCol('rmi'); assert(shown.length > 1, 'fixture: items of the Edge Gateway');
    eq(await page.locator('.flow-col-h .flow-lk').count(), 5, 'a Linker icon in the header of every column');
    await page.click('#flow-lk-rmi'); await page.waitForSelector('#cs-count');
    eq([+(await page.textContent('#cs-count')), await page.inputValue('#cs-name'), (await page.textContent('#cs-def')).includes('"Edge Gateway"'), await page.locator('#cs-same').count()], [shown.length, 'rmi-of-Edge-Gateway', true, 0], 'dialog: the count of the column, a proposed name, the search');
    await page.click('#cs-send-R'); await page.waitForTimeout(400);
    eq([await page.evaluate(() => location.hash), await page.inputValue('#lk-type-R'), await qFocus2('R'), await qCol2('R'), await page.textContent('#lk-count-R')], ['#/linker', 'rmi', '@rmi-of-Edge-Gateway', shown, shown.length + ' / ' + (await page.evaluate(() => window.__rre.state().M.rmis.length))], 'the Linker opens; its right column lists exactly these items, filtered by @name');
    eq(await entry('rmi-of-Edge-Gateway'), { kind: 'conn', name: 'rmi-of-Edge-Gateway', type: 'rmi', expr: '"Edge Gateway"', dom: null, hideNR: true }, 'the library keeps the definition (search, Dominance, Hide not relevant), not the list');
    assert(/@rmi-of-Edge-Gateway: \d+ mitigation items in the right column of the Linker/.test(await page.locator('.toast').last().textContent()), 'message: ' + await page.locator('.toast').last().textContent());
    /* 2. the same column and search again: the entry is used again, no copy */
    await toConn(); await qApply('"Edge Gateway"');
    await page.click('#flow-lk-rmi'); await page.waitForSelector('#cs-same');
    eq(await page.inputValue('#cs-name'), 'rmi-of-Edge-Gateway', 'the existing entry is proposed'); await page.click('#cs-save'); await page.waitForTimeout(200);
    eq(await page.evaluate(() => window.__rre.Q.searchLib.items.filter((x) => x.kind === 'conn').length), 1, 'no copy in the library');
    /* 3. computed at every use: a content filter inside the search changes, the Linker column follows */
    await page.evaluate(() => window.__rre.Q.searchLib.items.push({ kind: 'filter', name: 'cs-comp', type: 'component', field: 'name', op: 'contains', text: 'Edge Gateway', whole: false }));
    await qApply('@cs-comp'); const shownR = await qCol('risk'); eq(shownR, P.gwRisks, 'Connections: the risks of the component found by the filter');
    await page.click('#flow-lk-risk'); await page.waitForSelector('#cs-count'); await page.fill('#cs-name', 'gw-risks'); await page.click('#cs-send-L'); await page.waitForTimeout(400);
    eq([await page.inputValue('#lk-type-L'), await qFocus2('L'), await qCol2('L')], ['risk', '@gw-risks', P.gwRisks], 'left column: the same risks');
    await page.evaluate((n) => { window.__rre.Q.searchLib.items.find((x) => x.name === 'cs-comp').text = n; }, P.other); await nav(page, 'overview'); await nav(page, 'linker'); await page.waitForTimeout(250);
    eq(await qCol2('L'), P.otherRisks, 'the filter was changed: the left column follows (the list is not stored)');
    /* 4. Dominance: the column as the crown shows it */
    await toConn({ dom: 'rmi' }); await qApply('RMG01'); const domRisks = await qCol('risk');
    await page.click('#flow-lk-risk'); await page.waitForSelector('#cs-count');
    assert(/on mitigation items/.test(await page.textContent('#cs-def')), 'dialog states the Dominance'); await page.fill('#cs-name', 'dom-risks'); await page.click('#cs-send-L'); await page.waitForTimeout(400);
    eq([await qCol2('L'), (await entry('dom-risks')).dom], [domRisks, 'rmi'], 'Dominance on items: the left column = the risk column of Connections');
    /* 5. “Hide not relevant” off in Connections: not-relevant risks go to the Linker, whose filter is switched off */
    await toConn({ hideNR: false }); await qApply(P.t); eq(await qCol('risk'), P.tRisks, 'Connections shows the not-relevant risks of the threat');
    await page.click('#flow-lk-risk'); await page.waitForSelector('#cs-count'); assert(/not-relevant risks included/.test(await page.textContent('#cs-def')), 'dialog states Hide not relevant off');
    await page.fill('#cs-name', 'nr-risks'); await page.click('#cs-send-L'); await page.waitForTimeout(400);
    eq([await page.getAttribute('#nr-hideNR', 'aria-pressed'), await qCol2('L')], ['false', P.tRisks], 'Linker: “Hide not relevant” switched off, the not-relevant risks listed');
    assert(/switched off in the Linker/.test(await page.locator('.toast').last().textContent()), 'message says why');
    /* 6. like the other filters: the library of a column lists those of its type; usable in Connections searches */
    await page.click('#lk-R-lib-btn'); await page.waitForSelector('#lk-R-lib');
    eq(await page.locator('#lk-R-lib-conn .lib-name').allTextContents(), ['@rmi-of-Edge-Gateway'], 'right library (items): its Connections filter');
    await page.click('#lk-L-lib-btn'); await page.waitForSelector('#lk-L-lib');
    eq(await page.locator('#lk-L-lib-conn .lib-name').allTextContents(), ['@gw-risks', '@dom-risks', '@nr-risks'], 'left library (risks): the risk ones only');
    const viaItems = await page.evaluate(() => { const { M } = window.__rre.state(), Q = window.__rre.Q, set = Q.connSet(Q.searchLib.items.find((x) => x.name === 'rmi-of-Edge-Gateway')); return M.risks.filter((r) => !r.notRelevant && r.items.some((i) => set.has(i.rmi))).map((r) => r.id).sort(); });
    await toConn(); await qApply('@rmi-of-Edge-Gateway'); eq(await qCol('risk'), viaItems, 'in a Connections search: the risks that use one of the items');
    assert((await page.evaluate(() => window.__rre.EXPORTS.connections.run().filter)).includes('@rmi-of-Edge-Gateway = Mitigation items of Connections · search "Edge Gateway"'), 'the export states what @name means');
    /* 7. rename (the Linker column follows) and loops refused */
    await nav(page, 'linker'); await page.waitForTimeout(200); if (!(await page.locator('#lk-R-lib').count())) await page.click('#lk-R-lib-btn');
    await page.click('#lk-R-lib .lib-row[data-name="rmi-of-Edge-Gateway"] [data-act="edit"]'); await page.waitForSelector('#cs-expr');
    eq(+(await page.textContent('#cs-count')), shown.length, 'edit dialog: the live count'); await page.fill('#cs-name', 'gw-items'); await page.click('#cs-save'); await page.waitForTimeout(300);
    eq([await qFocus2('R'), await qCol2('R')], ['@gw-items', shown], 'renamed: the column filter follows');
    await page.click('#lk-R-lib .lib-row[data-name="gw-items"] [data-act="edit"]'); await page.waitForSelector('#cs-expr'); await page.fill('#cs-expr', '@gw-items OR RMI-001'); await page.waitForTimeout(150);
    eq([/refers to itself/.test(await page.textContent('#cs-info')), await page.isDisabled('#cs-save')], [true, true], 'a Connections filter cannot use itself'); await page.keyboard.press('Escape'); await page.waitForTimeout(100);
    /* 8. a library file: Connections filters validated field by field */
    eq(await page.evaluate(() => { const f = window.__rre.Q.libItemFrom; return [f({ kind: 'conn', name: 'ok', type: 'group', expr: ' T.BSI.15 ', dom: 'risk', hideNR: false }), f({ kind: 'conn', name: 'x', type: 'nope', expr: '', dom: null, hideNR: true }), f({ kind: 'conn', name: 'x', type: 'rmi', expr: '', dom: 'nope', hideNR: true }), f({ kind: 'conn', name: 'x', type: 'rmi', expr: '' })]; }),
      [{ kind: 'conn', name: 'ok', type: 'group', expr: 'T.BSI.15', dom: 'risk', hideNR: false }, null, null, null], 'loaded entries checked (type, Dominance, Hide not relevant)');
    const after = await page.evaluate(() => ({ w: window.__spy.writes.length + window.__spy.creates.length + window.__spy.removes.length, ls: Object.keys(localStorage).sort() }));
    eq(after, { w: before.w, ls: before.ls }, 'nothing written, nothing stored in the browser');
    await lkReset(); await flowSet(); await nav(page, 'overview'); eq(page.errors, [], 'script errors');
  });
  await test('F6','Invalid files give a clear message and leave the tool usable', async () => {
    for (const [f, rx] of [['not-a-workbook.xlsx', /not an Excel/], ['encrypted.xlsx', /encrypted|legacy/], ['other-workbook.xlsx', /no risk analysis sheet/]]) { await page.goto(FILE_T); await page.setInputFiles('#file-input', fx(f)); await page.waitForSelector('.toast.error', { timeout: 5000 }); assert(rx.test(await page.locator('.toast.error').first().textContent()), 'message for ' + f); }
    await load(page, FILE_T, fx('sample.xlsx')); eq(page.errors, [], 'script errors');
  });
  await page.context().close();

  /* ---------- MiniLisa search and workspaces (private test folder: the workbook, the fictional model, the real engine) ---------- */
  const ENGINE = path.join(__dirname, '.cache', 'ort-wasm-simd-threaded.asyncify.wasm'), MODELS = path.join(__dirname, 'fixtures', 'models', 'busqueda');
  /* the engine binary (27 MB) is not in the repository: fetched once from npm into tests/.cache and checked against the pinned SHA-256 */
  const ensureEngine = () => {
    const js = fs.readFileSync(path.join(ROOT, 'src/js/05l-lisa.js'), 'utf8'), ver = /ENGINE_VERSION = '([^']+)'/.exec(js)[1], want = /ENGINE_SHA256 = \['([0-9a-f]{64})'\]/.exec(js)[1];
    if (fs.existsSync(ENGINE) && sha(fs.readFileSync(ENGINE)) === want) return;
    const tmp = path.join(__dirname, '.cache', 'ort-pkg'); fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
    execFileSync('npm', ['pack', 'onnxruntime-web@' + ver, '--pack-destination', tmp], { stdio: 'ignore' });
    execFileSync('tar', ['-xzf', path.join(tmp, fs.readdirSync(tmp).find((f) => f.endsWith('.tgz'))), '-C', tmp, 'package/dist/ort-wasm-simd-threaded.asyncify.wasm']);
    fs.renameSync(path.join(tmp, 'package/dist/ort-wasm-simd-threaded.asyncify.wasm'), ENGINE); fs.rmSync(tmp, { recursive: true, force: true });
    if (sha(fs.readFileSync(ENGINE)) !== want) throw new Error('the engine fetched from npm does not have the pinned SHA-256');
  };
  let lp = await newPage();
  const LT = (fn, ...a) => lp.evaluate(([f, args]) => window.__t[f](...args), [fn, a]);
  const putFile = async (rel, buf) => { const N = 3 * 1024 * 1024; let i = 0; do { await LT('putPart', rel, buf.subarray(i, i + N).toString('base64'), i > 0); i += N; } while (i < buf.length); };
  const putModels = async (over) => {
    for (const f of fs.readdirSync(MODELS)) await putFile('modelos/busqueda/' + f, (over && over[f]) || fs.readFileSync(path.join(MODELS, f)));
    await putFile('modelos/runtime/ort-wasm-simd-threaded.asyncify.wasm', (over && over.wasm) || fs.readFileSync(ENGINE));
  };
  const lisaWait = async () => { await lp.waitForFunction(() => ['ready', 'error'].includes(window.__rre.L.lisa.status), null, { timeout: 90000 }); return lp.evaluate(() => ({ status: window.__rre.L.lisa.status, msg: window.__rre.L.lisa.msg })); };
  /* the models folder and the index folder are chosen on the Settings page; the helpers go there and come back */
  const viaSettings = async (fn) => { const back = await lp.evaluate(() => location.hash); await nav(lp, 'settings'); const r = await fn(); if (back !== '#/settings') { await lp.evaluate((x) => { location.hash = x; }, back); await lp.waitForTimeout(150); } return r; };
  const loadModels = () => viaSettings(async () => { await lp.click('#set-load-models'); await lp.waitForTimeout(100); return lisaWait(); });
  const rowsR = () => lp.evaluate(() => [...document.querySelectorAll('#lk-rows-R .lk-row .lk-row-id')].map((e) => e.textContent));
  const rowsAre = async (exp) => { await lp.waitForFunction((x) => JSON.stringify([...document.querySelectorAll('#lk-rows-R .lk-row .lk-row-id')].map((e) => e.textContent)) === JSON.stringify(x), exp, { timeout: 10000 }).catch(() => null); return rowsR(); };
  await test('F26', 'MiniLisa: models folder read only, accepted only with the pinned engine and model (others refused); keywords + meaning skip the objects not considered while scoring; filter first, then MiniLisa; “Similar to” the other window', async () => {
    ensureEngine();
    await lp.goto(URL_T); await LT('clear'); await putFile('workbook.xlsx', fs.readFileSync(fx('sample.xlsx'))); await putModels();
    await lp.click('.welcome .drop'); await lp.waitForSelector('.topbar', { timeout: 8000 }); await nav(lp, 'linker');
    await putFile('modelos/busqueda/model_quantized.onnx', Buffer.from('not the tested model'));
    let r = await loadModels(); assert(r.status === 'error' && /^Refused/.test(r.msg) && /not the tested version of the search model/.test(r.msg), 'another model refused: ' + r.msg);
    await putModels({ wasm: Buffer.from('not the engine') });
    r = await loadModels(); assert(r.status === 'error' && /^Refused/.test(r.msg) && /not the expected engine/.test(r.msg), 'another engine refused: ' + r.msg);
    eq(await lp.evaluate(() => window.__rre.L.lisa.model), null, 'nothing loaded after a refusal');
    await putModels(); r = await loadModels(); eq(r.status, 'ready', 'pinned engine and model loaded (' + r.msg + ')');
    const idx = await lp.evaluate(() => { const L = window.__rre.L.lisa, { M } = window.__rre.state(); return { dims: L.dims, docs: L.docs.length, all: [...L.has].every(Boolean), n: M.risks.length + M.rmis.length + M.groups.length + M.threats.length + M.assumptions.length + M.components.length, status: window.__rre.L.lisa.status }; });
    eq(idx, { dims: 32, docs: idx.n, all: true, n: idx.n, status: 'ready' }, 'one vector for every object of the workbook');
    /* the restriction: only the 6 items least similar to the query are considered */
    const q = 'encrypt telemetry payloads';
    const R = await lp.evaluate(async (q) => {
      const { L } = window.__rre, D = L.lisa.dims, [qv] = await L.lisaEmbed(['query: ' + q]);
      const cos = (i) => { let s = 0; for (let d = 0; d < D; d++) s += qv[d] * L.lisa.vecs[i * D + d]; return s; };
      const items = L.lisa.docs.map((d, i) => ({ o: d.o, i, c: cos(i) })).filter((x) => x.o.type === 'rmi').sort((a, b) => b.c - a.c);
      const low = items.slice(-6), allowed = new Set(low.map((x) => x.o)), idx = new Set(low.map((x) => x.i));
      const all = await L.lisaSearch(q, 'rmi', null), res = await L.lisaSearch(q, 'rmi', allowed);
      return { semOrder: res.sem.map((x) => x[0]), expOrder: low.map((x) => x.i), semCos: res.sem.map((x) => +x[1].toFixed(5)), expCos: low.map((x) => +x.c.toFixed(5)),
        kwOk: res.kwKeys.every((i) => idx.has(i)), hitsOk: res.hits.every((h) => allowed.has(h.o)), best: res.hits.some((h) => h.o === low[0].o), types: all.hits.every((h) => h.o.type === 'rmi'),
        n: res.hits.length, after: all.hits.filter((h) => allowed.has(h.o)).length };
    }, q);
    eq([R.semOrder, R.semCos], [R.expOrder, R.expCos], 'cosine scores exactly the considered objects, ordered as an independent computation');
    eq([R.kwOk, R.hitsOk, R.best, R.types], [true, true, true, true], 'keywords and results only among the considered objects (of the column type)');
    assert(R.n > R.after, 'skipping while scoring finds what filtering afterwards loses: ' + R.n + ' vs ' + R.after);
    /* in the page: filter of the column first, then MiniLisa among what it keeps */
    await lp.evaluate(() => window.__rre.Q.searchLib.items.push({ kind: 'filter', name: 'sec-items', type: 'rmi', field: 'responsible', op: 'contains', text: 'security', whole: false }));
    await lp.click('#lk-R-q-mini'); await lp.fill('#lk-R-q', '@sec-items'); await lp.click('#lk-R-q-apply'); await lp.waitForTimeout(250);
    const exp2 = await lp.evaluate(async (q) => { const { L, Q } = window.__rre, set = Q.filterSet(Q.searchLib.items.find((x) => x.name === 'sec-items')); return { ids: (await L.lisaSearch(q, 'rmi', set)).hits.map((h) => h.o.id), set: [...set].map((o) => o.id) }; }, q);
    await lp.fill('#lk-R-lisa', q); await lp.press('#lk-R-lisa', 'Enter');
    const shown = await rowsAre(exp2.ids);
    eq(shown, exp2.ids, 'listed by relevance, exactly the MiniLisa ranking among the filtered items'); assert(shown.length && shown.every((id) => exp2.set.includes(id)), 'all listed items are kept by the filter');
    eq([await lp.locator('#lk-rows-R .lk-rank').allTextContents(), /kept by the filter/.test(await lp.textContent('#lk-found-R'))], [shown.map((x, i) => '#' + (i + 1)), true], 'ranks and explanation');
    await lp.click('#lk-rows-L .lk-row >> nth=0'); await lp.waitForTimeout(200); await lp.click('#lk-R-sim'); await lp.waitForSelector('#lk-R-simchip');
    const exp3 = await lp.evaluate(async () => { const { L, Q } = window.__rre, o = window.__rre.state().state.ui.linker.open.L[0], set = Q.filterSet(Q.searchLib.items.find((x) => x.name === 'sec-items')); return (await L.lisaSearch(L.lisaText(o), 'rmi', set)).hits.map((h) => h.o.id); });
    eq(await rowsAre(exp3), exp3, '“Similar to” the object of the left window: its text is the query, among what the filter keeps');
    eq([await lp.evaluate(() => window.__csp), lp.reqs.filter((u) => !u.startsWith(URL_T)), await lp.evaluate(() => window.__spy.writes)], [[], [], []], 'no CSP violation, no request, no file written');
    eq(lp.errors, [], 'script errors');
  });
  await test('F27', 'Workspaces (Chrome / Edge): Save keeps only the browser’s access to the workbook, the models folder and the index folder (IndexedDB); Open reopens them and the saved index is reused; Rename, Update and Delete; nothing else stored, nothing written', async () => {
    await nav(lp, 'settings'); await lp.waitForSelector('#ws-save');
    eq(await lp.evaluate(async () => (await indexedDB.databases()).map((d) => d.name)), [], 'nothing stored before Save');
    await lp.click('#set-save-index'); await lp.waitForSelector('#save-warn'); await lp.click('#save-choose');
    await lp.waitForFunction(() => window.__rre.L.lisa.saved, null, { timeout: 30000 }); await lp.waitForSelector('#ws-list, .ws-body .empty');
    await lp.click('#ws-save'); await lp.fill('#ws-name', 'Test WS'); await lp.click('#ws-ok'); await lp.waitForSelector('#ws-list .ws-row');
    const recs = () => lp.evaluate(async () => (await window.__rre.W.wsAll()).map((w) => ({ name: w.name, wb: w.workbook.name, file: w.workbook.handle.kind, reqs: w.reqs, models: w.models ? w.models.handle.kind : null, save: w.save ? w.save.handle.kind : null, keys: Object.keys(w).sort(), updated: w.updated })));
    const saved = await recs();
    eq(saved.map(({ updated, ...x }) => x), [{ name: 'Test WS', wb: 'workbook.xlsx', file: 'file', reqs: null, models: 'directory', save: 'directory', keys: ['created', 'id', 'models', 'name', 'reqs', 'save', 'updated', 'workbook'] }], 'saved: a name and the access to the workbook, the models folder and the index folder, nothing else (no requirements workbook open)');
    await lp.goto(URL_T); await lp.waitForSelector('#ws-recent .ws-row', { timeout: 8000 });
    await lp.click('#ws-recent .ws-row [data-act="open"]'); await lp.waitForSelector('.topbar', { timeout: 8000 });
    const r = await lisaWait(); eq(r.status, 'ready', 'models folder loaded again from the workspace (' + r.msg + ')');
    eq(await lp.evaluate(() => { const L = window.__rre.L.lisa; return [!!window.__rre.save.dir, L.reused === L.docs.length, L.computed]; }), [true, true, 0], 'index folder reopened from the workspace: the saved index is reused, nothing computed');
    eq(await lp.evaluate(() => [window.__rre.state().M.file.name, window.__rre.state().state.ws.name, window.__rre.L.lisa.docs.length > 0]), ['workbook.xlsx', 'Test WS', true], 'workbook opened from the workspace');
    await nav(lp, 'settings'); await lp.waitForSelector('#ws-list .ws-row.cur');
    await lp.click('#ws-list [data-act="rename"]'); await lp.fill('#ws-name', 'Renamed WS'); await lp.click('#ws-ok'); await lp.waitForTimeout(400);
    await lp.click('#ws-save'); await lp.fill('#ws-name', 'renamed ws'); await lp.waitForTimeout(100);
    eq([/already a workspace/.test(await lp.textContent('#ws-err')), await lp.locator('#ws-ok').isDisabled()], [true, true], 'names are unique (any case)'); await lp.keyboard.press('Escape'); await lp.waitForTimeout(150);
    await lp.click('#ws-list [data-act="update"]'); await lp.click('#confirm-ok'); await lp.waitForTimeout(400);
    const after = await recs(); eq([after.length, after[0].name, after[0].updated > saved[0].updated], [1, 'Renamed WS', true], 'renamed and updated');
    await lp.click('#ws-list [data-act="delete"]'); await lp.click('#confirm-ok'); await lp.waitForTimeout(400);
    eq([(await recs()).length, await lp.locator('#ws-list .ws-row').count()], [0, 0], 'deleted');
    const st = await lp.evaluate(async () => ({ ls: Object.keys(localStorage).filter((k) => k !== 'rre-theme'), idb: (await indexedDB.databases()).map((d) => d.name), writes: window.__spy.writes }));
    eq(st, { ls: [], idb: ['rre-workspaces'], writes: [] }, 'browser storage: only the workspaces database; no file written');
    eq([lp.reqs.filter((u) => !u.startsWith(URL_T)), lp.errors], [[], []], 'no request, no script error');
  });
  await test('F29', 'Saved search index (also read-only): folder chosen after a confidentiality warning; “Risk Explorer save data” with README.txt (once) and one index per workbook; reused when the workbook is unchanged; only changed objects computed again; older index deleted (retried while held by another program); safeDelete only for the index', async () => {
    const tree = async () => Object.keys(await LT('tree')).filter((k) => !k.startsWith('modelos/')).sort();
    const st = () => lp.evaluate(() => { const L = window.__rre.L.lisa; return { status: L.status, reused: L.reused, computed: L.computed, saved: L.saved, note: L.idxNote, docs: L.docs.length }; });
    const waitIdx = () => lp.waitForFunction(() => { const L = window.__rre.L.lisa; return L.status === 'ready' && (L.saved || L.idxNote); }, null, { timeout: 60000 });
    const session = async () => { await lp.goto(URL_T); await lp.click('.welcome .drop'); await lp.waitForSelector('.topbar', { timeout: 8000 }); await nav(lp, 'linker'); };
    const chooseFolder = () => viaSettings(async () => { await lp.click('#set-save-index'); await lp.waitForSelector('#save-warn'); const w = await lp.textContent('#save-warn'); await lp.click('#save-choose'); await lp.waitForTimeout(300); return w; });
    await LT('clear'); await putFile('workbook.xlsx', fs.readFileSync(fx('sample.xlsx'))); await putModels(); await lp.evaluate(() => { window.__spy.writes = []; window.__spy.removes = []; });
    /* 1. read-only, models first, then the folder: the index is computed and saved */
    await session(); eq(await lp.evaluate(() => window.__rre.write.on), false, 'read-only mode'); await loadModels();
    eq((await st()).saved, null, 'nothing saved before a folder is chosen'); eq(await tree(), ['workbook.xlsx'], 'no file before the folder is chosen');
    const warn = await chooseFolder(); assert(/as confidential as the original Excel files/.test(warn) && /same repository/.test(warn), 'confidentiality warning: ' + warn);
    await waitIdx(); let s1 = await st(), t1 = await tree();
    eq([s1.computed, s1.reused, s1.saved && s1.saved.fresh], [s1.docs, 0, true], 'first index: every vector computed and saved');
    const idx1 = t1.filter((k) => k.endsWith('.rre-index.json')); eq([t1.length, idx1.length, t1.includes(SD + 'README.txt')], [3, 1, true], 'files: workbook, README.txt, one index');
    assert(/^Risk Explorer save data\/workbook\.\d{4}-\d{2}-\d{2}_\d{6}-\d{3}\.rre-index\.json$/.test(idx1[0]), 'index name: ' + idx1[0]);
    const readme1 = await LT('read', SD + 'README.txt'); assert(/as confidential as the original\nExcel files/.test(readme1) && /rre-index\.json/.test(readme1) && /baselines\//.test(readme1), 'README.txt');
    const chk = await lp.evaluate(async (name) => { const { L } = window.__rre, j = JSON.parse(await window.__t.read(name)), lisa = L.lisa, D = lisa.dims;
      let same = true; j.objects.forEach((x, i) => { const v = L.lisaDecode(x.v); for (let d = 0; d < D; d++) if (Math.abs(v[d] - lisa.vecs[i * D + d]) > 1e-6) same = false; });
      return { format: j.format, version: j.version, wb: j.workbook.sha256 === window.__rre.state().state.hash, model: j.model.sha256 === lisa.modelSha, dims: j.model.dims === D, n: j.objects.length === lisa.docs.length, same, keys: Object.keys(j.objects[0]).sort() }; }, idx1[0]);
    eq(chk, { format: 'risk-register-explorer/search-index', version: 1, wb: true, model: true, dims: true, n: true, same: true, keys: ['h', 'k', 'v'] }, 'index content: workbook and model SHA-256, one entry (ID, text hash, vector) per object');
    /* 2. a new session, folder first: the saved index is reused, nothing computed, nothing written */
    await session(); await chooseFolder(); await loadModels(); await waitIdx(); const s2 = await st();
    eq([s2.reused, s2.computed, s2.saved.fresh, await tree()], [s2.docs, 0, false, t1], 'unchanged workbook: every vector reused, no new file');
    /* 3. the workbook changes: only the changed objects are computed; the new index replaces the old one */
    const changed = await lp.evaluate(() => window.__rre.L.lisa.docs.map((d) => d.text));
    await putFile('workbook.xlsx', fs.readFileSync(fx('modified.xlsx'))); await lp.evaluate(() => { window.__rre.L.lisa.saved = null; window.__rre.L.lisa.idxNote = ''; /* a stale note would end waitIdx at once */ }); await lp.click('#reload-btn'); await waitIdx();
    const s3 = await st(), t3 = await tree(), idx3 = t3.filter((k) => k.endsWith('.rre-index.json'));
    const expComputed = await lp.evaluate((old) => window.__rre.L.lisa.docs.filter((d) => !old.includes(d.text)).length, changed);
    eq([s3.computed, s3.reused, s3.saved.fresh, idx3.length, idx3[0] !== idx1[0]], [expComputed, s3.docs - expComputed, true, 1, true], 'changed workbook: only the changed objects computed; one index, the new one');
    assert(expComputed > 0 && expComputed < s3.docs, 'fixture: some objects changed');
    eq(await LT('read', SD + 'README.txt'), readme1, 'README.txt written once, never rewritten');
    /* 4. the old index is held by another program: it stays, the new one is used, and it is deleted on a later save */
    await lp.evaluate(() => { window.__failRemove = true; window.__rre.L.lisa.saved = null; window.__rre.L.lisa.idxNote = ''; /* a stale note would end waitIdx at once */ }); await putFile('workbook.xlsx', fs.readFileSync(fx('sample.xlsx'))); await lp.click('#reload-btn'); await waitIdx();
    const s4 = await st(), idx4 = (await tree()).filter((k) => k.endsWith('.rre-index.json'));
    assert(idx4.length === 2 && /could not be deleted yet/.test(s4.note) && s4.saved.fresh, 'held index kept and reported: ' + JSON.stringify(s4) + ' ' + idx4);
    assert(/could not be deleted yet/.test(await viaSettings(() => lp.textContent('#set-idx-note'))), 'shown in the MiniLisa card (Settings)');
    await lp.evaluate(() => { window.__failRemove = false; window.__rre.L.lisa.saved = null; window.__rre.L.lisa.idxNote = ''; /* a stale note would end waitIdx at once */ }); await lp.click('#reload-btn'); await waitIdx();
    const idx5 = (await tree()).filter((k) => k.endsWith('.rre-index.json')), s5 = await st();
    eq([idx5.length, s5.note, s5.computed], [1, '', 0], 'released: the older index deleted, the newest kept (and reused)');
    /* 5. safeDelete deletes nothing but the index */
    const before = await LT('tree');
    const refused = await lp.evaluate(async () => { const out = []; for (const [k, n] of [['baselines', '2026-01-01_000000_x.xlsx'], ['readme', 'README.txt'], ['index', 'README.txt'], ['index', '../workbook.xlsx'], ['index', 'workbook.xlsx'], ['change-logs', '2026-01-01_000000_x.json']]) { try { await window.__rre.safeDelete(k, n); out.push('DELETED ' + k + '/' + n); } catch (e) { out.push('refused'); } } return out; });
    eq(refused, ['refused', 'refused', 'refused', 'refused', 'refused', 'refused'], 'safeDelete refuses everything but an index file'); eq(await LT('tree'), before, 'nothing deleted by the refused calls');
    const s = await lp.evaluate(() => ({ writes: window.__spy.writes, removes: window.__spy.removes }));
    assert(s.writes.every((n) => n === 'README.txt' || n.endsWith('.rre-index.json')) && !s.writes.includes('workbook.xlsx'), 'written only README.txt and index files: ' + s.writes);
    assert(s.removes.length >= 2 && s.removes.every((n) => n.endsWith('.rre-index.json')), 'deleted only index files: ' + s.removes);
    eq([lp.reqs.filter((u) => !u.startsWith(URL_T)), lp.errors], [[], []], 'no request, no script error');
  });
  await test('F32', 'Requirements with MiniLisa: indexed next to the workbook (“Similar to” an item finds requirements by meaning); their vectors in their own index file (.rre-req-index.json), reused next time, only a changed requirement computed again; a workspace keeps the requirements workbook', async () => {
    const tree = async () => Object.keys(await LT('tree')).filter((k) => !k.startsWith('modelos/')).sort();
    const st = () => lp.evaluate(() => { const L = window.__rre.L.lisa; return { docs: L.docs.length, reqs: L.docs.filter((d) => d.o.type === 'req').length, all: !!L.has && [...L.has].every(Boolean), reused: L.reused, computed: L.computed, by: L.computedBy, saved: L.saved, savedReq: L.savedReq, note: L.idxNote }; });
    const waitIdx = () => lp.waitForFunction(() => { const L = window.__rre.L.lisa; return L.status === 'ready' && ((L.saved && L.savedReq) || L.idxNote); }, null, { timeout: 60000 });
    const session = async () => { await lp.goto(URL_T); await lp.click('.welcome .drop'); await lp.waitForSelector('.topbar', { timeout: 8000 }); await lp.click('#req-open'); await lp.waitForSelector('#req-chip', { timeout: 8000 }); await nav(lp, 'linker'); };
    const chooseFolder = () => viaSettings(async () => { await lp.click('#set-save-index'); await lp.waitForSelector('#save-warn'); await lp.click('#save-choose'); await lp.waitForTimeout(300); });
    await LT('clear'); await putFile('workbook.xlsx', fs.readFileSync(fx('sample.xlsx'))); await putFile('requirements.xlsx', fs.readFileSync(fx('requirements.xlsx'))); await putModels();
    await lp.evaluate(() => { window.__spy.writes = []; window.__spy.removes = []; });
    /* 1. both workbooks, the folder, the models: one index file per workbook */
    await session(); await chooseFolder(); await loadModels(); await waitIdx();
    const s1 = await st();
    eq([s1.reqs, s1.all, s1.computed, s1.by, s1.note, s1.saved.fresh, s1.savedReq.fresh], [REQ_EXP.length, true, s1.docs, { wb: s1.docs - REQ_EXP.length, req: REQ_EXP.length }, '', true, true], 'every requirement indexed (with a vector), both indexes saved');
    const t1 = await tree(), wbIdx = t1.filter((k) => k.endsWith('.rre-index.json')), rqIdx = t1.filter((k) => k.endsWith('.rre-req-index.json'));
    eq([wbIdx.length, rqIdx.length, t1.length], [1, 1, 5], 'files: the two workbooks, README.txt, one index per workbook');
    assert(/^Risk Explorer save data\/requirements\.\d{4}-\d{2}-\d{2}_\d{6}-\d{3}\.rre-req-index\.json$/.test(rqIdx[0]), 'requirements index name: ' + rqIdx[0]);
    const cont = await lp.evaluate(async ([a, b]) => { const A = JSON.parse(await window.__t.read(a)), B = JSON.parse(await window.__t.read(b)), S = window.__rre.state().state, RQ = window.__rre.R.RQ;
      return { aReq: A.objects.some((x) => x.k.startsWith('req:')), aWb: A.workbook.sha256 === S.hash, bAll: B.objects.every((x) => x.k.startsWith('req:')), bN: B.objects.length, bWb: [B.workbook.name, B.workbook.sha256 === RQ.hash], fmt: [B.format, B.version] }; }, [wbIdx[0], rqIdx[0]]);
    eq(cont, { aReq: false, aWb: true, bAll: true, bN: REQ_EXP.length, bWb: ['requirements.xlsx', true], fmt: ['risk-register-explorer/search-index', 1] }, 'the risk index holds no requirement; the requirements index holds exactly the requirements and the SHA-256 of the requirements workbook');
    const card = await viaSettings(async () => [await lp.textContent('#set-idx-status'), await lp.textContent('#set-idx-req')]);
    assert(/\+ requirements:/.test(card[0]) && card[1] === rqIdx[0].slice(SD.length), 'the MiniLisa card (Settings) names both index files');
    /* “Similar to” a mitigation item in the left window: the requirements by meaning */
    await lp.selectOption('#lk-type-L', 'rmi'); await lp.selectOption('#lk-type-R', 'req'); await lp.waitForTimeout(200);
    const mfa = await lp.evaluate(() => window.__rre.state().M.rmis.find((m) => /multi-factor/i.test(m.text)).id);
    await lp.click('#lk-rows-L .lk-row:has(.lk-row-id:text-is("' + mfa + '"))'); await lp.waitForTimeout(150); await lp.click('#lk-R-sim'); await lp.waitForSelector('#lk-R-simchip');
    const sim = await lp.evaluate(async (id) => { const { L } = window.__rre, o = window.__rre.state().M.by.rmi.get(id), r = await L.lisaSearch(L.lisaText(o), 'req', null); return { ids: r.hits.map((x) => x.o.id), meaning: r.meaning, sem: r.hits.filter((x) => x.sem).length }; }, mfa);
    eq(await rowsAre(sim.ids), sim.ids, '“Similar to” an item: the requirements by relevance');
    assert(sim.meaning && sim.sem > 0 && sim.ids[0] === 'AUTH-001', 'found by meaning too, the multi-factor requirement first: ' + JSON.stringify(sim));
    /* 2. a new session: both indexes reused, nothing computed, nothing written */
    await session(); await chooseFolder(); await loadModels(); await waitIdx();
    const s2 = await st();
    eq([s2.reused, s2.computed, s2.saved.fresh, s2.savedReq.fresh, await tree()], [s2.docs, 0, false, false, t1], 'unchanged workbooks: every vector reused, no new file');
    /* 3. one requirement changes: only it is computed; only the requirements index is replaced */
    await putFile('requirements.xlsx', fs.readFileSync(fx('requirements-modified.xlsx'))); await lp.evaluate(() => { const L = window.__rre.L.lisa; L.saved = null; L.savedReq = null; L.idxNote = ''; });
    await lp.click('#req-chip'); await lp.click('#req-reload'); await waitIdx();
    const s3 = await st(), t3 = await tree();
    eq([s3.by, s3.saved.fresh, s3.savedReq.fresh, t3.filter((k) => k.endsWith('.rre-index.json')), t3.filter((k) => k.endsWith('.rre-req-index.json')).length], [{ req: 1 }, false, true, wbIdx, 1], 'changed requirement: one vector computed, the risk index kept, one requirements index (the new one)');
    assert(!t3.includes(rqIdx[0]), 'the older requirements index was deleted');
    const s = await lp.evaluate(() => ({ writes: window.__spy.writes, removes: window.__spy.removes })); // this page: the session of steps 2 and 3
    eq(s.writes.filter((n) => n !== 'README.txt'), [t3.find((k) => k.endsWith('.rre-req-index.json')).slice(SD.length)], 'written: only the new requirements index');
    eq(s.removes, [rqIdx[0].slice(SD.length)], 'deleted: only the older requirements index');
    /* 4. a workspace keeps the requirements workbook and opens it again */
    await nav(lp, 'settings'); await lp.waitForSelector('#ws-save'); await lp.click('#ws-save'); await lp.fill('#ws-name', 'Req WS'); await lp.click('#ws-ok'); await lp.waitForSelector('#ws-list .ws-row');
    eq(await lp.evaluate(async () => (await window.__rre.W.wsAll()).map((w) => [w.name, w.reqs && w.reqs.name, w.reqs && w.reqs.handle.kind, Object.keys(w).sort().join()])), [['Req WS', 'requirements.xlsx', 'file', 'created,id,models,name,reqs,save,updated,workbook']], 'workspace: the requirements workbook is one more file of the record');
    await lp.goto(URL_T); await lp.waitForSelector('#ws-recent .ws-row', { timeout: 8000 });
    assert((await lp.textContent('#ws-recent .ws-row')).includes('requirements.xlsx'), 'recent workspace names the requirements workbook');
    await lp.click('#ws-recent .ws-row [data-act="open"]'); await lp.waitForSelector('#req-chip', { timeout: 8000 });
    const r = await lisaWait(); eq(r.status, 'ready', 'models loaded from the workspace');
    eq(await lp.evaluate(() => { const L = window.__rre.L.lisa; return [window.__rre.R.RQ.model.file.name, window.__rre.state().M.reqs.length, L.reused === L.docs.length, L.computed]; }), ['requirements.xlsx', REQ_EXP.length, true, 0], 'opened from the workspace: requirements read, every vector reused');
    await nav(lp, 'settings'); await lp.waitForSelector('#ws-list .ws-row'); await lp.click('#ws-list [data-act="delete"]'); await lp.click('#confirm-ok'); await lp.waitForTimeout(300);
    eq(await lp.evaluate(() => [window.__spy.writes, window.__spy.removes]), [[], []], 'opening the workspace writes and deletes nothing');
    eq([lp.reqs.filter((u) => !u.startsWith(URL_T)), lp.errors], [[], []], 'no request, no script error');
  });
  await lp.context().close();

  /* ---------- write mode, baselines, change logs, history (private test folder) ---------- */
  page = await newPage();
  const T = (fn, ...a) => page.evaluate(([f, args]) => window.__t[f](...args), [fn, a]);
  const b64 = (n) => fs.readFileSync(fx(n)).toString('base64'), h0 = sha(fs.readFileSync(fx('sample.xlsx'))), h1 = sha(fs.readFileSync(fx('modified.xlsx')));
  const waitTree = async (n) => { for (let i = 0; i < 40; i++) { const t = await T('tree'); if (Object.keys(t).length === n) return t; await page.waitForTimeout(200); } return T('tree'); };
  const baseline = async () => { await page.click('#write-btn'); await page.click('#write-baseline'); };
  const spy = () => page.evaluate(() => window.__spy);
  let t1 = null, t2 = null, names = {};
  await test('W1', 'Write mode is off by default and cannot be enabled without a name', async () => {
    await page.goto(URL_T); await T('clear'); await T('put', 'workbook.xlsx', b64('sample.xlsx'));
    await page.click('.drop'); await page.waitForSelector('.topbar');
    assert(!(await page.evaluate(() => window.__rre.write.on)), 'write mode on at start'); assert((await page.textContent('#write-btn')).includes('Read-only'), 'button label');
    await page.click('#write-btn'); await page.click('#write-enable'); assert(!(await page.evaluate(() => window.__rre.write.on)), 'enabled without a name');
    await page.fill('#write-name', 'Test Author'); await page.click('#write-enable'); await page.waitForTimeout(300);
    assert(await page.evaluate(() => window.__rre.write.on), 'write mode not enabled'); eq(Object.keys(await T('tree')), ['workbook.xlsx'], 'files after enabling (nothing written yet)');
  });
  await test('W2', 'First baseline: exactly one .xlsx copy, one JSON log and README.txt are created in “Risk Explorer save data”; the workbook is untouched', async () => {
    await baseline(); t1 = await waitTree(4); const keys = Object.keys(t1).sort();
    names.b1 = keys.find((k) => k.startsWith(SD + 'baselines/')); names.l1 = keys.find((k) => k.startsWith(SD + 'change-logs/')); assert(names.b1 && names.l1 && keys.includes(SD + 'README.txt') && keys.length === 4, 'files: ' + keys);
    assert(/as confidential as the original\nExcel files/.test(await T('read', SD + 'README.txt')), 'README.txt explains the files and their confidentiality');
    eq(t1['workbook.xlsx'], h0, 'workbook hash'); eq(t1[names.b1], h0, 'baseline is a byte-identical copy');
    const s = await spy(); eq(s.writes.length, 3, 'number of files written'); assert(!s.writes.includes('workbook.xlsx') && !s.creates.includes('workbook.xlsx'), 'workbook was opened for writing'); eq(s.removes, [], 'deletions');
    const log = JSON.parse(await T('read', names.l1)); eq([log.author, log.initial, log.changes.length, log.baseline.sha256], ['Test Author', true, 0, h0], 'log content');
  });
  await test('W3', 'Baseline of an unchanged workbook writes nothing', async () => { await baseline(); await page.waitForTimeout(1500); eq(await T('tree'), t1, 'folder content'); });
  await test('W4', 'Second baseline: log lists exactly the edited objects; earlier baseline and log stay byte-identical', async () => {
    await T('put', 'workbook.xlsx', b64('modified.xlsx')); await page.click('#reload-btn'); await page.waitForTimeout(700); await baseline(); t2 = await waitTree(6); const keys = Object.keys(t2);
    names.b2 = keys.filter((k) => k.startsWith(SD + 'baselines/')).sort()[1]; names.l2 = keys.filter((k) => k.startsWith(SD + 'change-logs/')).sort()[1]; assert(names.b2 && names.l2 && keys.length === 6, 'files: ' + keys);
    eq([t2[names.b1], t2[names.l1]], [t1[names.b1], t1[names.l1]], 'earlier files'); eq([t2['workbook.xlsx'], t2[names.b2]], [h1, h1], 'workbook and new baseline');
    const log = JSON.parse(await T('read', names.l2)); eq(log.changes.map((c) => c.type + ' ' + c.id + ' ' + c.change).sort(), ['risk R.API.1 modified', 'risk R.GW.2 modified'], 'changed objects');
    const c = log.changes.find((x) => x.id === 'R.API.1'); eq([c.fields.frequency, c.linesAdded.length, c.linesRemoved.length], [{ from: 'frequently', to: 'rarely' }, 1, 1], 'R.API.1 change'); eq(SD + log.previousBaseline.file, names.b1, 'previous baseline (relative to the save folder)');
  });
  await test('W5', 'safeWrite refuses: other folders, path tricks, the workbook name, and overwriting existing files', async () => {
    const tries = [['baselines', '../evil.xlsx'], ['baselines', 'workbook.xlsx'], ['elsewhere', '2026-01-01_000000_x.json'], ['change-logs', 'notes.json'], ['baselines', names.b1.split('/').pop()], ['change-logs', names.l1.split('/').pop()], ['readme', 'README.txt'], ['index', 'notes.json']];
    const r = await page.evaluate(async (list) => { const out = []; for (const [k, n] of list) { try { await window.__rre.safeWrite(k, n, 'overwritten'); out.push('WRITTEN ' + k + '/' + n); } catch (e) { out.push('refused'); } } return out; }, tries);
    eq(r, tries.map(() => 'refused'), 'guard results'); eq(await T('tree'), t2, 'folder content after refused writes');
  });
  await test('H1', 'History: change logs are listed newest first with the changes of each object', async () => {
    await nav(page, 'history'); await page.waitForSelector('.hlog'); eq(await page.locator('.hlog').count(), 2, 'number of logs');
    const txt = await page.locator('.hlog').first().textContent(); for (const s of ['Test Author', 'R.API.1', 'R.GW.2', 'frequently', 'rarely', '+ RMI-019 — Create encrypted database backups', '− RMI-031']) assert(txt.includes(s), 'newest log lacks “' + s + '”');
  });
  await test('H2', 'History: comparing two baselines shows the same changes; latest baseline vs current workbook shows none', async () => {
    await page.click('.seg button:has-text("Compare baselines")'); await page.waitForSelector('#cmp-info'); assert((await page.textContent('#cmp-info')).startsWith('0 changed objects'), 'latest baseline vs current workbook');
    await page.locator('.controls select').nth(0).selectOption(names.b1.split('/').pop()); await page.waitForTimeout(300); await page.locator('.controls select').nth(1).selectOption(names.b2.split('/').pop());
    await page.waitForFunction(() => document.querySelectorAll('.view .chg').length === 2, null, { timeout: 5000 }); assert((await page.textContent('.view')).includes('rarely'), 'field change not shown');
  });
  await test('H3', 'History of one object is shown in its side panel', async () => {
    await page.fill('#global-search', 'R.API.1'); await page.click('.search-i >> nth=0'); await page.waitForSelector('.drawer');
    const d = await page.textContent('.drawer'); assert(d.includes('Change history') && d.includes('Test Author'), 'no change history in panel'); eq(await page.locator('.drawer .chg-entry').count(), 1, 'entries'); await page.keyboard.press('Escape');
  });
  await test('W6', 'Turning write mode off: no further write is possible; history stays readable (read access only)', async () => {
    await page.click('#write-btn'); await page.click('#write-off'); assert(!(await page.evaluate(() => window.__rre.write.on)), 'still on'); assert((await page.textContent('#write-btn')).includes('Read-only'), 'button label');
    const r = await page.evaluate(async () => { try { await window.__rre.safeWrite('baselines', '2030-01-01_000000_x.xlsx', 'x'); return 'WRITTEN'; } catch (e) { return 'refused'; } }); eq(r, 'refused', 'write while off');
    await nav(page, 'history'); await page.click('#hist-pick'); await page.click('.seg button:has-text("Change logs")'); await page.waitForSelector('.hlog'); eq(await page.locator('.hlog').count(), 2, 'logs in read-only history');
  });
  await test('W7', 'Whole session: 5 files written in total (2 baselines + 2 logs + README.txt once), nothing deleted, workbook never written', async () => {
    const s = await spy(); eq([s.writes.length, s.creates.length, s.removes.length], [5, 5, 0], 'writes/creates/deletes'); assert(!s.writes.includes('workbook.xlsx'), 'workbook written');
    eq(await T('tree'), t2, 'final folder content'); eq(page.errors, [], 'script errors'); eq(page.reqs.filter((u) => !u.startsWith(URL_T)), [], 'requests outside the local test page');
  });
  /* ---------- editing the workbook (write mode) ---------- */
  const edDir = path.join(__dirname, 'results', 'edit'); fs.rmSync(edDir, { recursive: true, force: true }); fs.mkdirSync(edDir, { recursive: true });
  let step = 0, prevFile = null;
  const snapWb = async () => { const f = path.join(edDir, (++step) + '.xlsx'); fs.writeFileSync(f, Buffer.from(await T('get', 'workbook.xlsx'), 'base64')); return f; };
  const pyDiff = (a, b) => JSON.parse(execFileSync('python3', [path.join(__dirname, 'xlsx_diff.py'), a, b]).toString());
  const calcOnLoad = (f) => execFileSync('python3', ['-c', 'import sys,zipfile\nprint(\'fullCalcOnLoad="1"\' in zipfile.ZipFile(sys.argv[1]).read("xl/workbook.xml").decode())', f]).toString().trim() === 'True';
  const openObjBy = async (q) => { await page.keyboard.press('Escape'); await page.fill('#global-search', q); await page.click('.search-i:has-text("' + q + '") >> nth=0'); await page.waitForSelector('.drawer .dr-id:has-text("' + q + '")'); };
  const save = async () => { await page.click('#form-save'); await page.waitForSelector('#edit-confirm', { timeout: 5000 }); await page.click('#edit-confirm'); await page.waitForSelector('.toast', { timeout: 8000 }); await page.waitForTimeout(400); const t = await page.locator('.toast').last().textContent(); await page.evaluate(() => document.querySelectorAll('.toast').forEach((x) => x.remove())); return t; };
  const modelOf = () => page.evaluate(() => { const { M } = window.__rre.state(); return M; }).catch(() => null);
  await test('E0', 'Editing is deprecated: in write mode no Edit / Add button is shown (the E tests switch the old code on in the test build only)', async () => {
    await page.click('#write-btn'); await page.fill('#write-name', 'Editor'); await page.click('#write-enable'); await page.waitForTimeout(300);
    await nav(page, 'risks'); const add = await page.locator('#add-btn').count(); await openObjBy('R.DB.2'); const btns = await page.locator('#edit-btn, #add-rmi-btn').count(); await page.keyboard.press('Escape');
    eq([await page.evaluate(() => [window.__rre.write.on, window.__rre.edit.enabled]), add, btns], [[true, false], 0, 0], 'write mode + editing flag / Add button / Edit buttons');
    await page.evaluate(() => { window.__rre.edit.enabled = true; }); // DEPRECATED editing code: still tested until it is rebuilt
  });
  await test('E1', 'Edit a risk field: exactly that cell changes (checked independently with openpyxl); save appended to the open log', async () => {
    prevFile = await snapWb();
    await openObjBy('R.DB.2'); await page.click('#edit-btn'); await page.fill('#f-description', 'Edited description of R.DB.2'); await page.click('#form-save'); await page.waitForSelector('#edit-confirm');
    const pv = await page.locator('.preview tbody tr').first().textContent(); assert(pv.includes('R.DB.2') && pv.includes('Risk description'), 'preview row lacks object/field: ' + pv);
    await page.click('.dialog-actions .btn:has-text("Cancel")'); await page.waitForTimeout(200); await page.click('#edit-btn'); await page.fill('#f-description', 'Edited description of R.DB.2'); const msg = await save();
    assert(/^Saved/.test(msg), msg); const cur = await snapWb(), d = pyDiff(prevFile, cur); prevFile = cur;
    eq(d.diff.map((x) => [x[0], x[3]]), [['Risik analysis Alpha', 'Edited description of R.DB.2']], 'changed cells'); eq(calcOnLoad(cur), false, 'recalculation requested without formulas involved');
    const logs = Object.keys(await T('tree')).filter((k) => k.startsWith(SD + 'change-logs/')).sort(), last = JSON.parse(await T('read', logs[logs.length - 1]));
    eq([last.schema, last.closed, last.entries.length, last.entries[0].author, last.entries[0].changes.map((c) => c.id)], [2, null, 1, 'Editor', ['R.DB.2']], 'open log');
  });
  await test('E2', 'Rename a mitigation item: only its cell in “Risk mitigations individual” changes; links stay; Excel recalculates the text formulas on opening', async () => {
    const pick = await page.evaluate(() => { const { M } = window.__rre.state(); const m = M.rmis.filter((x) => x.base && x.occ.length >= 2 && x.listed.length).sort((a, b) => b.occ.length - a.occ.length)[0];
      return { id: m.id, old: m.text, risks: m.risks.map((x) => x.id), groups: m.groups.map((g) => g.id) }; });
    await openObjBy(pick.id); await page.click('#edit-btn'); await page.fill('#f-text', pick.old + ' (renamed)'); const m2 = await save(); assert(/^Saved/.test(m2), m2);
    const cur = await snapWb(), d = pyDiff(prevFile, cur); prevFile = cur;
    eq(d.diff.map((x) => [x[0], x[2], x[3]]), [['Risk mitigations individual', pick.old, pick.old + ' (renamed)']], 'changed cells'); eq(calcOnLoad(cur), true, 'fullCalcOnLoad set');
    const r = await page.evaluate((id) => { const { M } = window.__rre.state(); const m = M.by.rmi.get(id); return [m.text, m.risks.map((x) => x.id), m.groups.map((g) => g.id)]; }, pick.id);
    eq(r, [pick.old + ' (renamed)', pick.risks, pick.groups], 'renamed item: new text, same risks and groups');
  });
  await test('E3', 'Add a mitigation item: a group is mandatory; its RMI ID is appended to the risk and the group; a new item gets a master-list row (ID, text, formulas)', async () => {
    const taken = await page.evaluate(() => window.__rre.state().M.by.rmi.get('RMI-019').text);
    await openObjBy('R.DB.2'); await page.click('#add-rmi-btn'); await page.fill('#f-text', 'Encrypt database volumes at rest'); await page.click('#form-save');
    assert(/required/.test(await page.textContent('.form-err')), 'saved without a group'); await page.selectOption('#f-group', 'RMG05'); await page.fill('#f-rmiId', 'RMI-001'); await page.click('#form-save');
    assert(/already exists/.test(await page.textContent('.form-err')), 'accepted an existing RMI ID'); await page.fill('#f-rmiId', 'RMI-900'); await page.fill('#f-text', taken); await page.click('#form-save');
    assert(/already exists as RMI-019/.test(await page.textContent('.form-err')), 'accepted the text of an existing item');
    await page.fill('#f-text', 'Encrypt database volumes at rest'); await page.click('#form-save'); await page.click('#edit-confirm'); await page.waitForSelector('.toast'); await page.waitForTimeout(400);
    let cur = await snapWb(), d = pyDiff(prevFile, cur); prevFile = cur; const two = d.diff.filter((x) => x[0] !== 'Risk mitigations individual'), ind = d.diff.filter((x) => x[0] === 'Risk mitigations individual');
    eq(two.map((x) => x[0]).sort(), ['Risik analysis Alpha', 'Risk Mitigation Groups'], 'changed cells'); assert(two.every((x) => String(x[3]) === String(x[2]) + '\nRMI-900'), 'RMI ID not appended as a new line: ' + JSON.stringify(two));
    const nr = ind.length ? ind[0][1].replace(/[A-Z]+/, '') : '?';
    eq(ind.slice(0, 2).map((x) => x[3]), ['RMI-900', 'Encrypt database volumes at rest'], 'new row in Risk mitigations individual');
    assert(ind.length === 4 && String(ind[2][3]).startsWith('=') && String(ind[2][3]).includes('A' + nr) && String(ind[3][3]).includes('C' + nr), 'Groups / Assigned formulas not copied to row ' + nr + ': ' + JSON.stringify(ind.slice(2)));
    let r = await page.evaluate(() => { const { M } = window.__rre.state(); const m = M.by.rmi.get('RMI-900'); return [m.text, m.risks.map((x) => x.id), m.groups.map((g) => g.id), m.issues.length]; });
    eq(r, ['Encrypt database volumes at rest', ['R.DB.2'], ['RMG05'], 0], 'text / risk / group / issues of the new item');
    /* existing item whose group already lists it: only the risk's RMI ID cell changes */
    await page.click('#add-rmi-btn'); await page.selectOption('#f-existing', 'RMI-019'); await page.selectOption('#f-group', 'RMG05'); await page.click('#form-save'); await page.click('#edit-confirm'); await page.waitForSelector('.toast'); await page.waitForTimeout(400);
    cur = await snapWb(); d = pyDiff(prevFile, cur); prevFile = cur;
    eq(d.diff.map((x) => [x[0], String(x[3]).split('\n').slice(-1)[0]]), [['Risik analysis Alpha', 'RMI-019']], 'existing item: changed cells');
    r = await page.evaluate(() => window.__rre.state().M.by.risk.get('R.DB.2').items.map((o) => o.rmi.id).slice(-2)); eq(r, ['RMI-900', 'RMI-019'], 'items of R.DB.2');
  });
  await test('E4', 'Add a risk and a group: appended after the last row, formatted like the row above, index computed, text-column formula copied', async () => {
    await page.keyboard.press('Escape'); await nav(page, 'risks'); await page.click('#add-btn');
    await page.selectOption('#f-threat', 't:T.BSI.25'); await page.fill('#f-riskId', 'R.DB.9'); await page.fill('#f-description', 'Storage controller failure'); await page.fill('#f-component', 'Telemetry Database');
    await page.check('#f-core input[value="A"]'); await page.selectOption('#f-freq', 'medium'); await page.selectOption('#f-effect', 'considerable'); await page.selectOption('#f-category', 'mitigation'); await page.selectOption('#f-freqAfter', 'rarely'); await page.selectOption('#f-effectAfter', 'considerable');
    assert(/^Saved/.test(await save()), 'not saved');
    const cur = await snapWb(), d = pyDiff(prevFile, cur); prevFile = cur; const rows = [...new Set(d.diff.map((x) => x[1].replace(/[A-Z]+/, '')))];
    const exp = await page.evaluate(() => { const { M } = window.__rre.state(); const r = M.by.risk.get('R.DB.9'); return { row: r.row + 1, last: Math.max(...M.risks.filter((x) => x !== r).map((x) => x.row)) + 1, idx: [r.index, r.residual], thr: r.threat.id }; });
    eq([rows, exp.row, exp.idx, exp.thr], [[String(exp.last + 1)], exp.last + 1, [15, 10], 'T.BSI.25'], 'new row / computed indices / threat');
    assert(Object.values(d.styles).length > 5 && Object.values(d.styles).every(Boolean), 'new cells not formatted like the row above');
    assert(d.diff.some((x) => /^P\d+$/.test(x[1]) && /^=_xlfn\.TEXTJOIN/.test(String(x[3])) && String(x[3]).includes('O' + exp.row)), '“Risk treatment option” formula not copied to the new row');
    /* a new group: appended after the last group, its Content gets the formula of the row above */
    await page.keyboard.press('Escape'); await nav(page, 'mitigations'); await page.click('#add-btn'); await page.fill('#f-id', 'RMG11'); await page.fill('#f-name', 'Supplier management'); assert(/^Saved/.test(await save()), 'group not saved');
    const cur2 = await snapWb(), d2 = pyDiff(prevFile, cur2); prevFile = cur2;
    const k = d2.diff.find((x) => /^K\d+$/.test(x[1])), gr = d2.diff.find((x) => x[3] === 'RMG11');
    assert(gr && k && k[1].slice(1) === gr[1].slice(1) && /^=_xlfn\.TEXTJOIN/.test(String(k[3])) && String(k[3]).includes('J' + gr[1].slice(1)), 'Content formula not copied to the new group row: ' + JSON.stringify(d2.diff));
  });
  await test('E5', 'Rename a component and an assumption title: propagated to every risk and assumption that uses them', async () => {
    await page.keyboard.press('Escape'); await nav(page, 'components'); await page.click('.comp-card:has-text("Update Server")'); await page.waitForSelector('.drawer'); await page.click('#edit-btn'); await page.fill('#f-name', 'Update Service'); assert(/^Saved/.test(await save()), 'component not saved');
    let r = await page.evaluate(() => { const { M } = window.__rre.state(); return [!!M.by.component.get('Update Server'), M.by.component.get('Update Service').risks.length, M.by.component.get('Update Service').assumptions.length]; }); eq([r[0], r[1] > 2, r[2] > 0], [false, true, true], 'component renamed everywhere');
    await page.keyboard.press('Escape'); await nav(page, 'assumptions'); await page.click('.obj-head:has-text("A.4") .icon-btn'); await page.waitForSelector('.drawer'); await page.click('#edit-btn'); await page.fill('#f-title', 'Devices have a hardware root of trust (secure element)'); assert(/^Saved/.test(await save()), 'assumption not saved');
    r = await page.evaluate(() => { const { M } = window.__rre.state(); return M.issues.filter((i) => i.code === 'W_ASSUMPTION_TITLE' && i.refs.some((o) => o.id === 'A.4')).length; }); eq(r, 0, 'risks citing A.4 with the old title');
    prevFile = await snapWb();
  });
  await test('E8', 'Relevance is edited per risk: only that risk’s “Threat relevance” cell changes; the threat form has no relevance field', async () => {
    await openObjBy('T.BSI.43'); await page.click('#edit-btn'); await page.waitForSelector('dialog[open] #f-name'); eq(await page.locator('dialog[open] #f-relevance').count(), 0, 'relevance field in the threat form'); await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    const before = await snapWb(); await openObjBy('R.DB.2'); await page.click('#edit-btn'); await page.fill('#f-relevance', 'Not relevant: decommissioned'); const msg = await save(); assert(/^Saved/.test(msg), msg);
    const cur = await snapWb(), d = pyDiff(before, cur); prevFile = cur;
    eq(d.diff.map((x) => [x[0], x[3]]), [['Risik analysis Alpha', 'Not relevant: decommissioned']], 'changed cells'); eq(d.diff[0][1].replace(/\d+/, ''), 'D', 'column “Threat relevance”');
    eq(await page.evaluate(() => window.__rre.state().M.by.risk.get('R.DB.2').notRelevant), true, 'R.DB.2 now not relevant');
  });
  await test('E6', 'Safety: no save when the workbook changed on disk; nothing written outside the workbook and “Risk Explorer save data” (baselines/, change-logs/, README.txt)', async () => {
    const before = await T('tree'); await T('put', 'workbook.xlsx', b64('modified.xlsx')); const changed = (await T('tree'))['workbook.xlsx'];
    await openObjBy('R.API.1'); await page.click('#edit-btn'); await page.fill('#f-description', 'must not be saved'); const msg = await save();
    assert(/Not saved/.test(msg) && /changed since it was loaded/.test(msg), 'message: ' + msg); eq((await T('tree'))['workbook.xlsx'], changed, 'workbook after refused save');
    const extra = Object.keys(before).filter((k) => !(k === 'workbook.xlsx' || k === SD + 'README.txt' || k.startsWith(SD + 'baselines/') || k.startsWith(SD + 'change-logs/'))); eq(extra, [], 'files outside the allowed places');
    const s = await spy(); eq(s.removes, [], 'deletions');
  });
  await test('E7', 'Baseline saves the Excel version and starts a new log; earlier logs are not modified', async () => {
    const t0 = await T('tree'), logs0 = Object.keys(t0).filter((k) => k.startsWith(SD + 'change-logs/')).sort(), cur = JSON.parse(await T('read', logs0[logs0.length - 1]));
    eq(cur.entries.length, 9, 'saves in the current log');
    await T('put', 'workbook.xlsx', fs.readFileSync(prevFile).toString('base64')); // back to the edited version (E6 replaced it)
    await page.keyboard.press('Escape'); await page.click('#reload-btn'); await page.waitForTimeout(700); await page.click('#write-btn'); await page.click('#write-baseline'); await page.waitForTimeout(1500);
    const t1 = await T('tree'), logs1 = Object.keys(t1).filter((k) => k.startsWith(SD + 'change-logs/')).sort(), neu = JSON.parse(await T('read', logs1[logs1.length - 1]));
    eq([logs1.length - logs0.length, Object.keys(t1).filter((k) => k.startsWith(SD + 'baselines/')).length - Object.keys(t0).filter((k) => k.startsWith(SD + 'baselines/')).length], [1, 1], 'new log / new baseline');
    for (const k of logs0) eq(t1[k], t0[k], 'earlier log ' + k);
    eq([neu.schema, neu.entries.length, neu.baseline.file.startsWith('baselines/')], [2, 0, true], 'new log');
    await nav(page, 'history'); await page.click('.seg button:has-text("Change logs")'); await page.waitForSelector('.hlog'); assert(await page.locator('.hlog').count() >= 9, 'history entries'); eq(page.errors, [], 'script errors');
  });
  await browser.close(); server.close(); fs.rmSync(TEST, { force: true });

  const failed = results.filter((r) => !r.ok);
  fs.mkdirSync(path.join(__dirname, 'results'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, 'results', 'report.json'), JSON.stringify({ date: new Date().toISOString(), passed: results.length - failed.length, failed: failed.length, results }, null, 2));
  fs.writeFileSync(path.join(__dirname, 'results', 'report.md'), '# Test report\n\n' + new Date().toISOString() + ' — ' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed\n\n| ID | Test | Result | Note |\n|---|---|---|---|\n' + results.map((r) => '| ' + r.id + ' | ' + r.name + ' | ' + (r.ok ? 'PASS' : '**FAIL**') + ' | ' + r.note.replace(/\|/g, '/') + ' |').join('\n') + '\n');
  console.log('\n' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed — report: tests/results/report.md');
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
