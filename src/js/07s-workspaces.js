/* ---------------------------------------------------------------------------
 * 07s-workspaces.js — Workspaces: named sets of the files a user works with, to open them again with one click.
 * A workspace keeps ONLY the browser's access (File System Access handles) to the risk analysis workbook, to the
 * requirements workbook (04r-reqs.js) and to the MiniLisa models folder (all read only) and to the folder chosen for
 * the search index (read and write, 07w-write.js),
 * with their names — never their content, never other state. It is kept
 * in this browser's IndexedDB (database “rre-workspaces”), written only when the user clicks Save / Update / Rename /
 * Delete (wsPut / wsDel: the only writes to browser storage besides the theme). Opening asks the browser for read
 * permission again. Chromium only (Chrome / Edge): other browsers cannot keep access to files.
 * The workbook is never written through these handles (only read with getFile()).
 * ------------------------------------------------------------------------- */

ICONS.workspace = ['M2.5 5.5h11v7.6h-11z', 'M6 5.5V3.6h4v1.9', 'M2.5 8.9h11'];
const WS_DB = 'rre-workspaces', WS_STORE = 'workspaces', WS_NAME = /^[^\s].{0,59}$/;
const wsSupported = () => !!(window.indexedDB && window.showOpenFilePicker && window.showDirectoryPicker);
const wsReq = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
/* the database is created only by the first save (listing never creates it) */
async function wsExists() { try { return (await indexedDB.databases()).some((d) => d.name === WS_DB); } catch (e) { return false; } }
function wsDb() { const r = indexedDB.open(WS_DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(WS_STORE, { keyPath: 'id' }); return wsReq(r); }
async function wsAll() {
  if (!wsSupported() || !(await wsExists())) return [];
  const db = await wsDb();
  try { return (await wsReq(db.transaction(WS_STORE).objectStore(WS_STORE).getAll())).sort((a, b) => b.updated - a.updated); } finally { db.close(); }
}
async function wsWrite(fn) {
  const db = await wsDb();
  try {
    const tx = db.transaction(WS_STORE, 'readwrite');
    fn(tx.objectStore(WS_STORE));
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
  } finally { db.close(); }
}
const wsPut = (rec) => wsWrite((st) => st.put(rec));
const wsDel = (id) => wsWrite((st) => st.delete(id));

/** What the current session would save: the workbook (needs the browser's access, i.e. opened with Open… or dropped),
    the requirements workbook (opened with Requirements…), the models folder and the folder chosen for the search index. */
function wsCurrent() {
  return { workbook: M && state.handle ? { name: M.file.name, handle: state.handle } : null, reqs: RQ.model && RQ.handle ? { name: RQ.model.file.name, handle: RQ.handle } : null,
    models: lisa.dir && lisa.model ? { name: lisa.dirName, handle: lisa.dir } : null,
    save: save.dir ? { name: save.dir.name || 'chosen folder', handle: save.dir } : null };
}
async function wsOpen(rec) {
  const allow = async (hd, what) => {
    let p = await hd.queryPermission({ mode: 'read' });
    if (p !== 'granted') p = await hd.requestPermission({ mode: 'read' });
    if (p !== 'granted') throw new Error('the browser was not allowed to read ' + what);
  };
  /* every permission while the click still counts: the workbook is required; the models and index folders are not */
  try { await allow(rec.workbook.handle, 'the workbook “' + rec.workbook.name + '”'); }
  catch (e) { toast('Workspace “' + rec.name + '” not opened: ' + (e && e.message ? e.message : e) + '. Click Open again to allow it.', 'error'); return false; }
  const missing = [];
  let models = rec.models, reqs = rec.reqs || null, saveOk = false;
  if (reqs) { try { await allow(reqs.handle, 'the requirements workbook “' + reqs.name + '”'); } catch (e) { missing.push('the requirements workbook “' + reqs.name + '”'); reqs = null; } }
  if (models) { try { await allow(models.handle, 'the models folder “' + models.name + '”'); } catch (e) { missing.push('the models folder “' + models.name + '”'); models = null; } }
  if (rec.save) { try { await reuseSaveFolder(rec.save.handle); saveOk = true; } catch (e) { missing.push('the index folder “' + rec.save.name + '”'); } }
  let file;
  try { file = await rec.workbook.handle.getFile(); } catch (e) { toast('The workbook “' + rec.workbook.name + '” of workspace “' + rec.name + '” could not be read (moved, renamed or deleted?): ' + (e && e.message ? e.message : e), 'error'); return false; }
  if (!rec.reqs && RQ.model) { RQ.file = null; RQ.handle = null; RQ.hash = ''; RQ.model = null; } // a workspace without requirements: none open
  await loadFile(file, rec.workbook.handle); // the index folder is set before, so the saved index is read and reused
  if (state.file !== file) return false; // loadFile reported the problem
  if (reqs) {
    let rf = null;
    try { rf = await reqs.handle.getFile(); } catch (e) { missing.push('the requirements workbook “' + reqs.name + '” (moved, renamed or deleted?)'); }
    if (rf && !(await loadReqFile(rf, reqs.handle))) missing.push('the requirements workbook “' + reqs.name + '” (not read)');
  }
  state.ws = { id: rec.id, name: rec.name };
  toast('Workspace “' + rec.name + '” opened' + (models ? ': loading the search model from “' + models.name + '”' + (saveOk ? ' with the saved index' : '') + '…' : '.')
    + (missing.length ? ' Not allowed: ' + missing.join(' and ') + ' — click Open again to allow ' + (missing.length > 1 ? 'them' : 'it') + '.' : ''), missing.length ? 'error' : undefined);
  if (models) lisaLoadDir(models.handle);
  return true;
}
function wsNameDialog(title, value, names, okLabel, onOk) {
  const inp = h('input', { type: 'text', id: 'ws-name', maxlength: '60', spellcheck: 'false', autocomplete: 'off', value: value || '', oninput: () => check(), onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); ok.click(); } } });
  const err = h('div.form-err', { id: 'ws-err' });
  const ok = h('button.btn.primary', { type: 'button', id: 'ws-ok', onclick: () => { if (check()) { d.close(); onOk(inp.value.trim()); } } }, okLabel);
  const check = () => {
    const v = inp.value.trim(), e = !v ? 'Give the workspace a name.' : !WS_NAME.test(v) ? 'At most 60 characters.' : names.includes(v.toLowerCase()) ? 'There is already a workspace called “' + v + '”.' : '';
    fill(err, e); ok.disabled = !!e; return !e;
  };
  const d = openDialog(title, h('div', h('label.fieldbox', h('span', 'Name'), inp), err, h('div.dialog-actions', h('button.btn', { type: 'button', onclick: () => d.close() }, 'Cancel'), ok)));
  check(); setTimeout(() => inp.focus(), 0);
}
const wsWhat = (src) => { const l = [src.workbook ? 'workbook “' + src.workbook.name + '”' : null, src.reqs ? 'requirements workbook “' + src.reqs.name + '”' : null, src.models ? 'models folder “' + src.models.name + '”' : null, src.save ? 'index folder “' + src.save.name + '”' : null].filter(Boolean); return l.length > 1 ? l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1] : l.join(''); };
async function wsSaveNew(after) {
  const cur = wsCurrent();
  if (!cur.workbook) { toast('Open the workbook with “Open…” (or drop it on the page) so the browser can open it again from a workspace.', 'error'); return; }
  const names = (await wsAll()).map((w) => w.name.toLowerCase());
  wsNameDialog('Save as new workspace', M.file.name.replace(/\.(xlsx|xlsm)$/i, ''), names, 'Save workspace', async (name) => {
    const now = Date.now(), rec = { id: (crypto.randomUUID ? crypto.randomUUID() : String(now) + Math.random().toString(16).slice(2)), name, created: now, updated: now, ...cur };
    try { await wsPut(rec); } catch (e) { toast('The workspace could not be saved: ' + (e && e.message ? e.message : e), 'error'); return; }
    state.ws = { id: rec.id, name };
    toast('Workspace “' + name + '” saved: ' + wsWhat(cur) + '.'); if (after) after();
  });
}
function wsUpdate(rec, after) {
  const cur = wsCurrent();
  if (!cur.workbook) { toast('Open the workbook with “Open…” (or drop it on the page) so the browser can open it again from a workspace.', 'error'); return; }
  confirmDialog('Update workspace “' + rec.name + '”?', 'It keeps ' + wsWhat(rec) + '. It will keep the ' + wsWhat(cur) + ' instead' + (cur.models ? '' : ' (no models folder: none is loaded)') + '.', 'Update', async () => {
    try { await wsPut({ ...rec, ...cur, updated: Date.now() }); } catch (e) { toast('The workspace could not be updated: ' + (e && e.message ? e.message : e), 'error'); return; }
    state.ws = { id: rec.id, name: rec.name }; toast('Workspace “' + rec.name + '” updated.'); if (after) after();
  });
}
async function wsRename(rec, after) {
  const names = (await wsAll()).filter((w) => w.id !== rec.id).map((w) => w.name.toLowerCase());
  wsNameDialog('Rename workspace “' + rec.name + '”', rec.name, names, 'Rename', async (name) => {
    try { await wsPut({ ...rec, name, updated: Date.now() }); } catch (e) { toast('The workspace could not be renamed: ' + (e && e.message ? e.message : e), 'error'); return; }
    if (state.ws && state.ws.id === rec.id) state.ws.name = name;
    toast('Workspace renamed to “' + name + '”.'); if (after) after();
  });
}
function wsDelete(rec, after) {
  confirmDialog('Delete workspace “' + rec.name + '”?', 'Only the workspace is deleted from this browser: the ' + wsWhat(rec) + ' stay where they are.', 'Delete', async () => {
    try { await wsDel(rec.id); } catch (e) { toast('The workspace could not be deleted: ' + (e && e.message ? e.message : e), 'error'); return; }
    if (state.ws && state.ws.id === rec.id) state.ws = null;
    toast('Workspace “' + rec.name + '” deleted.'); if (after) after();
  });
}
/** One saved workspace: name, its files and the actions (open, and on the Workspaces page: update, rename, delete). */
function wsRow(rec, full, redraw) {
  const cur = state.ws && state.ws.id === rec.id;
  return h('div.ws-row' + (cur ? '.cur' : ''), { data: { id: rec.id } },
    h('span.ws-ico', icon('workspace', 16)),
    h('div.ws-main', h('b.ws-name', rec.name, cur ? h('span.tag', 'current') : null),
      h('span.ws-files', h('span', { tip: 'Risk analysis workbook' }, icon('file', 12), rec.workbook.name), rec.reqs ? h('span', { tip: 'Requirements workbook' }, icon('req', 12), rec.reqs.name) : null, rec.models ? h('span', { tip: 'MiniLisa models folder' }, icon('folder', 12), rec.models.name) : h('span.muted', 'no models folder'),
        rec.save ? h('span', { tip: 'Folder of the saved search index (“' + SAVE_DIR + '”)' }, icon('lisa', 12), rec.save.name) : h('span.muted', 'no index folder')),
      h('span.muted.small', 'saved ' + fmtTime(new Date(rec.updated)))),
    h('div.ws-act',
      h('button.btn.sm.primary', { type: 'button', data: { act: 'open' }, tip: 'Open the workbook' + (rec.models ? ' and load the models folder' : '') + ' (the browser asks for permission to read them)', onclick: () => wsOpen(rec).then((okd) => { if (okd && redraw) redraw(); }) }, 'Open'),
      full ? [
        h('button.btn.sm', { type: 'button', data: { act: 'update' }, tip: 'Keep the files open now in this workspace instead', disabled: !M, onclick: () => wsUpdate(rec, redraw) }, 'Update'),
        h('button.btn.sm', { type: 'button', data: { act: 'rename' }, onclick: () => wsRename(rec, redraw) }, 'Rename…'),
        h('button.icon-btn.sm', { type: 'button', data: { act: 'delete' }, tip: 'Delete the workspace (the files are not touched)', onclick: () => wsDelete(rec, redraw) }, icon('trash', 13))] : null));
}
/** “Recent workspaces” on the welcome screen (filled when the list is read; nothing when there is none). */
function wsRecent() {
  const host = h('div.ws-recent', { id: 'ws-recent' });
  if (wsSupported()) wsAll().then((list) => { if (list.length) fill(host, h('h2.ws-title', icon('workspace', 15), 'Recent workspaces'), list.slice(0, 6).map((w) => wsRow(w, false, null))); }).catch(() => null);
  return host;
}

VIEWS.workspaces = function () {
  const body = h('div.ws-body');
  const head = viewHead('Workspaces', 'Save the files you work with — the risk analysis workbook, the requirements workbook, the MiniLisa models folder and the folder of the saved search index — and open them again with one click.');
  const draw = async () => {
    if (!wsSupported()) { fill(body, emptyState('Workspaces need Chrome or Edge', 'Only Chromium browsers can keep access to files between sessions.')); return; }
    const list = await wsAll().catch(() => []), cur = wsCurrent(), curRec = state.ws && list.find((w) => w.id === state.ws.id);
    fill(body,
      h('p.note', icon('lock', 12), 'Kept in this browser only: the name of each workspace and the browser’s access to its files and folders — never their content and no other settings. Saved only when you click Save or Update. Opening a workspace asks the browser for permission again: to read the workbooks and the models folder, and to write the search index into its folder.'),
      h('section.card.box.ws-cur',
        h('header.box-head', h('div', h('h2', 'Current session'), h('p', curRec ? 'Opened from workspace “' + curRec.name + '”' : 'Not saved as a workspace'))),
        h('div.fields',
          field('Workbook', M ? [h('span', M.file.name), cur.workbook ? null : h('span.tag.bad', { tip: 'The browser has no access to this file: open it with “Open…” (or drop it on the page) to save it in a workspace' }, 'opened without file access')] : null),
          field('Requirements workbook', RQ.model ? [h('span', RQ.model.file.name), cur.reqs ? null : h('span.tag.bad', { tip: 'The browser has no access to this file: open it with “Requirements…” to save it in a workspace' }, 'opened without file access')]
            : M ? [h('span.muted', 'none'), h('button.btn.sm', { type: 'button', id: 'ws-req-open', onclick: () => pickReqFile().then(draw) }, icon('req', 13), 'Open requirements…')] : null),
          field('Models folder', lisa.dir ? [h('span', lisa.dirName), lisa.model ? null : h('span.tag.bad', 'not loaded')] : [h('span.muted', 'not loaded'), h('button.btn.sm', { type: 'button', onclick: () => lisaPickFolder().then(draw) }, icon('folder', 13), 'Load models folder…')]),
          field('Index folder', save.dir ? [h('span', (save.dir.name || 'chosen folder') + ' / ' + SAVE_DIR)] : [h('span.muted', 'not chosen — the search index is computed again in every session'),
            h('button.btn.sm', { type: 'button', id: 'ws-save-index', tip: 'Keep the search index in the workbook’s folder (it is as confidential as the workbook)', onclick: () => chooseSaveFolder(() => { draw(); if (lisa.status === 'ready') lisaPersist(); }) }, icon('folder', 13), 'Save the index…')])),
        h('div.ws-cur-act',
          h('button.btn.primary', { type: 'button', id: 'ws-save', disabled: !cur.workbook, tip: cur.workbook ? 'Save the ' + wsWhat(cur) + ' as a new workspace' : 'Open the workbook with “Open…” first', onclick: () => wsSaveNew(draw) }, icon('plus', 13), 'Save as new workspace…'),
          curRec ? h('button.btn', { type: 'button', id: 'ws-update-cur', disabled: !cur.workbook, onclick: () => wsUpdate(curRec, draw) }, 'Update “' + curRec.name + '”') : null)),
      h('h2.list-title', 'Saved workspaces ', h('span.count', list.length)),
      list.length ? h('div.ws-list', { id: 'ws-list' }, list.map((w) => wsRow(w, true, draw))) : emptyState('No workspaces yet', 'Open a workbook (and the models folder in the Linker helper), then click “Save as new workspace…”.'));
  };
  draw();
  return h('div.view', head, body);
};
