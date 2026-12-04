/* ---------------------------------------------------------------------------
 * 07t-settings.js — the Settings page: the MiniLisa search (models folder, folder of the saved search index, status)
 * and the workspaces (07s-workspaces.js). Nothing here is stored by itself: the models folder is only read, the index
 * is written through safeWrite (07w-write.js), workspaces through wsWrite.
 * ------------------------------------------------------------------------- */

ICONS.settings = ['M8 10.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z',
  'M8 1.6v1.6M8 12.8v1.6M1.6 8h1.6M12.8 8h1.6M3.5 3.5l1.1 1.1M11.4 11.4l1.1 1.1M3.5 12.5l1.1-1.1M11.4 4.6l1.1-1.1', 'M8 4.4a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.2z'];

/** Short status of MiniLisa, for the Linker header (the full card is on the Settings page). */
function lisaStatusText() {
  const st = lisa.status;
  return st === 'ready' ? 'words + meaning' : st === 'indexing' ? 'indexing for meaning… ' + lisa.done + ' / ' + (lisa.docs.length || 0)
    : st === 'checking' || st === 'loading' ? 'loading the model…' : st === 'error' ? 'words only (the models folder was refused)' : 'words only';
}

/** The MiniLisa card: status, models folder, and the folder of the saved search index. Redraws itself on every status change. */
function lisaCard() {
  const card = h('section.card.lk-lisa', { id: 'set-lisa' });
  const drawIdx = () => {
    const root = saveRoot('index'), where = root ? '“' + (root.name || 'chosen folder') + '/' + SAVE_DIR + '”' : null;
    const what = lisa.status === 'ready' && lisa.docs.length ? ' · ' + plural(lisa.reused, 'vector') + ' reused, ' + lisa.computed + ' computed' : '';
    const text = !root ? [h('span.muted', 'Search index: kept in this tab only (computed again next time).')]
      : !lisa.saved ? [h('span', 'Search index: kept in ' + where + (lisa.status === 'ready' || lisa.status === 'indexing' ? '' : ' (once the models folder is loaded)') + '.')]
      : [icon('check', 12), h('span', 'Search index ' + (lisa.saved.fresh ? 'saved' : 'up to date') + ' in ' + where + ': '), h('code.lk-idx-name', lisa.saved.name),
        lisa.savedReq ? [h('span', { tip: 'The requirements have their own index file (requirements workbook)' }, ' + requirements: '), h('code.lk-idx-name', { id: 'set-idx-req' }, lisa.savedReq.name)] : null, h('span.muted', what)];
    return h('div.lk-lisa-s.lk-idx', { id: 'set-idx-status', data: { saved: lisa.saved ? (lisa.saved.fresh ? 'fresh' : 'current') : root ? 'pending' : 'memory' } }, text,
      lisa.idxNote ? h('span.lk-err', { id: 'set-idx-note' }, icon('warning', 12), lisa.idxNote) : null, h('span.spacer'),
      h('button.btn.sm', { type: 'button', id: 'set-save-index', tip: 'Keep the search index in the workbook’s folder, so it is not computed again next time. It is as confidential as the workbook.',
        onclick: () => chooseSaveFolder(() => { lisaNotify(); if (lisa.status === 'ready') lisaPersist(); }) }, icon('folder', 13), root ? 'Change index folder…' : 'Save the index…'));
  };
  const draw = () => {
    const st = lisa.status, n = lisa.docs.length || 0;
    const state2 = st === 'ready' ? [icon('check', 12), h('b', 'Meaning-based search ready'), h('span.muted', ' · models folder “' + lisa.dirName + '”')]
      : st === 'indexing' ? [h('span.lk-spin'), h('b', 'Indexing for meaning… '), h('span.muted', lisa.done + ' / ' + n + ' objects'), h('progress', { max: String(n || 1), value: String(lisa.done) })]
      : st === 'checking' || st === 'loading' ? [h('span.lk-spin'), h('span', lisa.msg)]
      : st === 'error' ? [icon('warning', 12), h('span.lk-err', lisa.msg)]
      : [h('span.muted', 'Meaning-based search: not loaded.')];
    fill(card, h('div.lk-lisa-h', icon('lisa', 15), h('b', 'MiniLisa'), h('span.muted.small', 'search of the Linker: keywords (BM25) always; meaning (multilingual-e5-small) with the models folder; results fused by rank. Runs in this tab, nothing leaves it.')),
      h('div.lk-lisa-s', { id: 'set-lisa-status', data: { status: st } }, state2, h('span.spacer'),
        h('button.btn.sm', { type: 'button', id: 'set-load-models', disabled: st === 'checking' || st === 'loading', tip: 'Choose MiniLisa’s models folder (“modelos”, with busqueda/ and runtime/). It is only read; the engine and the model are used only if they are the expected versions (SHA-256).', onclick: () => lisaPickFolder() },
          icon('folder', 13), lisa.dirName ? 'Change models folder…' : 'Load models folder…')),
      drawIdx());
  };
  const onLisa = () => { if (!card.isConnected) { lisa.listeners.delete(onLisa); return; } draw(); };
  lisa.listeners.add(onLisa);
  lisaIndex(); draw();
  return card;
}

VIEWS.settings = function () {
  const ws = wsPanel();
  /* the workspaces show the models and index folders: redrawn when MiniLisa changes */
  let last = '';
  const onLisa = () => {
    if (!ws.isConnected) { lisa.listeners.delete(onLisa); return; }
    const k = lisa.status + '|' + lisa.dirName + '|' + (save.dir ? save.dir.name : ''); // not on every progress step
    if (k !== last) { last = k; if (ws._redraw) ws._redraw(); }
  };
  lisa.listeners.add(onLisa);
  return h('div.view.set-view',
    viewHead('Settings', 'The search of the Linker (MiniLisa: models folder and saved index) and the workspaces that open your files again with one click.'),
    h('h2.set-title', { id: 'set-search' }, icon('lisa', 16), 'Search (MiniLisa)'), lisaCard(),
    h('h2.set-title', { id: 'set-workspaces' }, icon('workspace', 16), 'Workspaces'),
    h('p.muted.small', 'Save the files you work with — the risk analysis workbook, the requirements workbook, the MiniLisa models folder and the folder of the saved search index — and open them again with one click.'), ws);
};
