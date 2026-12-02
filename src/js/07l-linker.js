/* ---------------------------------------------------------------------------
 * 07l-linker.js — Linker helper (IN DEVELOPMENT). Two columns of objects side by
 * side, the object type of each chosen by the user. An object opened from the
 * left column shows its details in a window on the LEFT, one from the right
 * column in a window on the RIGHT, so two details are open at the same time
 * (links inside a window open in the same window: withOpener, 05-ui-core.js).
 * The bar between them says how the two objects are linked in the workbook; the object open in a window is
 * outlined in its list and the objects of the other list linked to it are highlighted (as hover in Connections).
 * Each column lists its objects through two optional steps:
 *   1. a filter — a search of the column's own type, built like in Connections (content filters on the attributes of
 *      that type, AND / OR / NOT, saved searches; IDs of other types are refused with a hint), and then
 *   2. MiniLisa (05l-lisa.js) — words, a question, or “Similar to” the object open in the other window; it searches
 *      only among the objects the filter kept (they are skipped while scoring, not filtered afterwards) and lists them
 *      by relevance.
 * Linking itself is not available: it needs the write version of the app, which is in development — the Link button
 * only says so and changes nothing. State: state.ui.linker.
 * ------------------------------------------------------------------------- */

ICONS.lisa = ['M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z', 'M10.3 10.3 14 14', 'M7 4.6v1.4M7 8v1.4M4.6 7H6M8 7h1.4'];
ICONS.link = ['M6.6 9.4l2.8-2.8', 'M7.4 4.6l1.1-1.1a2.6 2.6 0 0 1 3.7 3.7l-1.1 1.1', 'M8.6 11.4l-1.1 1.1a2.6 2.6 0 0 1-3.7-3.7l1.1-1.1'];
const LK_SIDE = { L: 'left', R: 'right' };
const LK_TYPES = ['risk', 'rmi', 'group', 'req', 'threat', 'assumption', 'component']; // req: the requirements workbook (04r-reqs.js)
const lkList = (t) => ({ component: M.components, assumption: M.assumptions, threat: M.threats, risk: M.risks, rmi: M.rmis, group: M.groups, req: M.reqs })[t];
const LK_SORT = {
  component: (a, b) => natCmp(a.name, b.name), threat: (a, b) => (a.num || 999) - (b.num || 999) || natCmp(a.id, b.id),
  risk: (a, b) => ((a.threat && a.threat.num) || 999) - ((b.threat && b.threat.num) || 999) || natCmp(a.id, b.id),
  req: (a, b) => reqOrder(a, b),
};
/* “Hide not relevant” (on by default, as in Connections): not-relevant risks leave the lists, and threats whose risks are
   all not relevant; every other type keeps its objects; highlights ignore links through hidden risks */
const lkPool = (ui, t) => (!ui.hideNR ? lkList(t) : t === 'risk' ? M.risks.filter((r) => !r.notRelevant) : t === 'threat' ? M.threats.filter((x) => !onlyNotRelevant(x)) : lkList(t));
const lkTop = (ui, side) => ui.open[side][ui.open[side].length - 1] || null;

/** How two objects are linked in the workbook (read-only; the same links the rest of the tool uses). */
function lkRelation(a, b, vis) {
  if (a === b) return { linked: null, text: 'The same object is open on both sides.' };
  if (a.type === b.type) return { linked: null, text: 'Two ' + TYPES[a.type].plural.toLowerCase() + ': compare their details side by side.' };
  const pair = (t1, t2) => (a.type === t1 && b.type === t2 ? [a, b] : a.type === t2 && b.type === t1 ? [b, a] : null);
  const ids = (l) => l.slice(0, 8).map(objLabel).join(', ') + (l.length > 8 ? ', …' : '');
  let p;
  if ((p = pair('risk', 'rmi'))) {
    const [r, m] = p, occ = r.items.filter((i) => i.rmi === m);
    return occ.length ? { linked: true, text: r.id + ' lists ' + m.id + ' in its “RMI ID” cell (line ' + occ.map((o) => o.line).join(', ') + ').' } : { linked: false, text: r.id + ' does not list ' + m.id + ' in its “RMI ID” cell.' };
  }
  if ((p = pair('req', 'rmi'))) {
    const [q, m] = p;
    return q.rmis.includes(m) ? { linked: true, text: q.id + ' is linked to ' + m.id + '.' } : { linked: false, text: q.id + ' is not linked to ' + m.id + ': the requirements workbook has no links to mitigation items yet.' };
  }
  if ((p = pair('rmi', 'group'))) {
    const [m, g] = p;
    return m.groups.includes(g) ? { linked: true, text: g.id + ' lists ' + m.id + ' in its “RMI ID” cell.' } : { linked: false, text: g.id + ' does not list ' + m.id + ' in its “RMI ID” cell.' };
  }
  if ((p = pair('risk', 'assumption'))) {
    const [r, x] = p;
    return r.assumptions.includes(x) ? { linked: true, text: r.id + ' names ' + x.id + ' under “Related assumptions”.' } : { linked: false, text: r.id + ' does not name ' + x.id + ' under “Related assumptions”.' };
  }
  if ((p = pair('risk', 'component'))) {
    const [r, c] = p;
    return r.components.includes(c) ? { linked: true, text: '“Affected component” of ' + r.id + ' names ' + c.name + '.' } : { linked: false, text: '“Affected component” of ' + r.id + ' does not name ' + c.name + '.' };
  }
  if ((p = pair('risk', 'threat'))) {
    const [r, t] = p;
    return r.threat === t ? { linked: true, text: r.id + ' is a risk of threat ' + t.id + '.' } : { linked: false, text: r.id + ' is a risk of ' + (r.threat ? 'threat ' + r.threat.id : 'no threat') + ', not of ' + t.id + '.' };
  }
  if ((p = pair('risk', 'group'))) {
    const [r, g] = p, via = uniq(r.items.map((i) => i.rmi)).filter((m) => m.groups.includes(g));
    return via.length ? { linked: true, text: r.id + ' is treated by ' + g.id + ' through ' + plural(via.length, 'item') + ': ' + ids(via) + '.' } : { linked: false, text: 'None of the items of ' + r.id + ' is listed by ' + g.id + '.' };
  }
  /* every other pair is linked only through risks (as in Connections) */
  const rs = (o) => (o.type === 'risk' ? [o] : o.risks).filter((r) => !vis || vis.has(r)), rb = new Set(rs(b)), shared = rs(a).filter((r) => rb.has(r));
  return shared.length ? { linked: true, text: 'through ' + plural(shared.length, 'shared risk') + ': ' + ids(shared) + '.' } : { linked: false, text: 'No shared risk: not linked through the risk analysis.' };
}

/** Why a search cannot be used in a column of type T (an object, filter or saved search of another type), or null. */
function lkCheck(ast, T, stack) {
  const what = (t) => TYPES[t].plural.toLowerCase(), col = 'this column lists ' + what(T);
  const walk = (n) => {
    if (n.k === 'obj') return n.o.type === T ? null : '“' + objLabel(n.o) + '” is ' + (/^[aeiou]/i.test(TYPES[n.o.type].label) ? 'an ' : 'a ') + TYPES[n.o.type].label.toLowerCase() + ' and ' + col
      + '. To find ' + what(T) + ' by it, create a content filter: “Any attribute” contains ' + objLabel(n.o) + '.';
    if (n.k === 'not') return walk(n.a);
    if (n.k === 'ref') {
      const it = libGet(n.name);
      if (!it) return null; // reported by the evaluation
      if (it.kind === 'filter') return it.type === T ? null : '@' + it.name + ' is a content filter of ' + what(it.type) + ' and ' + col + '.';
      const lower = it.name.toLowerCase();
      if (stack.includes(lower)) return null; // a loop: reported by the evaluation
      const r = qParse(it.expr);
      if (r.err || !r.ast) return null;
      const bad = lkCheck(r.ast, T, stack.concat(lower));
      return bad ? 'Saved search @' + it.name + ': ' + bad : null;
    }
    for (const c of n.c) { const b = walk(c); if (b) return b; }
    return null;
  };
  return walk(ast);
}
/** The objects of type T that a column filter keeps: { set } (null = no filter, all of them) or { error }. */
function lkFilter(ast, T) {
  if (!ast) return { set: null };
  const bad = lkCheck(ast, T, []);
  if (bad) return { error: bad };
  let core;
  try { core = qCore(ast, []); } catch (e) { if (!e.qeval) throw e; return { error: e.message }; }
  return { set: new Set(qPool(T).filter((o) => qBool(core, { d: { [T]: [o] } }))) };
}
/** A library entry can be used in a column of type T: a filter of that type, or a saved search of only that type. */
function lkUsable(it, T) {
  if (it.kind === 'filter') return it.type === T;
  const r = qParse(it.expr);
  return !r.err && !!r.ast && !lkCheck(r.ast, T, [it.name.toLowerCase()]);
}

VIEWS.linker = function () {
  const ui = state.ui.linker, SIDES = ['L', 'R'], other = (side) => (side === 'L' ? 'R' : 'L');
  const bar = h('section.card.lk-bar', { id: 'lk-bar', 'aria-live': 'polite' });
  const lisaCard = h('section.card.lk-lisa', { id: 'lk-lisa' }), libHost = h('div.lk-lib-host');
  const det = { L: h('div.lk-det-host', { id: 'lk-det-L' }), R: h('div.lk-det-host', { id: 'lk-det-R' }) };
  const rows = { L: h('div.lk-rows', { id: 'lk-rows-L' }), R: h('div.lk-rows', { id: 'lk-rows-R' }) };
  const counts = { L: h('span.count', { id: 'lk-count-L' }), R: h('span.count', { id: 'lk-count-R' }) };
  const ctl = { L: h('div.lk-ctl', { id: 'lk-ctl-L' }), R: h('div.lk-ctl', { id: 'lk-ctl-R' }) };
  const lrow = { L: h('div.lk-lq', { id: 'lk-lq-L' }), R: h('div.lk-lq', { id: 'lk-lq-R' }) };
  const seq = { L: 0, R: 0 };

  /* a click in the list starts a new details stack on that side; a link inside a window opens on top of it */
  const open = (side, o, fromList) => {
    const st = ui.open[side];
    if (fromList) ui.open[side] = [o];
    else if (st[st.length - 1] !== o) st.push(o);
    ui.linkMsg = false; drawDet(side); marks(); drawBar(); drawLq(other(side));
  };
  const closeSide = (side) => { ui.open[side] = []; ui.linkMsg = false; drawDet(side); marks(); drawBar(); drawLq(other(side)); };

  const drawDet = (side) => {
    const host = det[side], st = ui.open[side], o = lkTop(ui, side);
    clear(host);
    host.parentNode && host.parentNode.classList.toggle('has-det', !!o);
    if (!o) return;
    const t = TYPES[o.type];
    const back = st.length > 1 ? h('button.icon-btn', { type: 'button', tip: 'Back', onclick: () => { st.pop(); ui.linkMsg = false; drawDet(side); marks(); drawBar(); drawLq(other(side)); } }, icon('back', 15)) : null;
    const close = h('button.icon-btn.lk-close', { type: 'button', tip: 'Close this window', onclick: () => closeSide(side) }, icon('close', 15));
    const body = withOpener((x) => open(side, x), () => { const b = detailBody(o, {}); const hs = historySection(o); if (hs) b.append(hs); return b; });
    host.append(h('section.card.lk-det.lk-det-' + LK_SIDE[side], { 'aria-label': 'Details, ' + LK_SIDE[side] + ' window', data: { side } },
      h('header.dr-head.t-' + o.type, back, h('span.obj-ico', icon(t.icon, 16)), h('div.dr-title', h('span.dr-type', t.label + ' · ' + LK_SIDE[side]), h('span.dr-id', objLabel(o))), issueBadges(o.issues), close),
      h('div.dr-body', body)));
  };

  /* ---- step 1: the filter of each column (a search of the column's type, the Connections pieces with their own ui/api) ---- */
  const apis = {};
  for (const side of SIDES) {
    const f = ui.flt[side];
    apis[side] = {
      idp: 'lk-' + side, type: () => ui.types[side], help: false, placeholder: null,
      getFocus: () => f.focus,
      setFocus: (expr, opts) => { f.focus = expr || null; f.draft = null; drawCtl(side); drawRows(side); if (opts && opts.refocus) { const q = document.getElementById('lk-' + side + (f.qOpen ? '-q' : '-q-mini')); if (q) q.focus(); } },
      redraw: () => { drawCtl(side); drawLib(); drawRows(side); }, controls: () => { drawCtl(side); drawLib(); },
      openSearch: () => {
        f.qOpen = true; drawCtl(side);
        const q = document.getElementById('lk-' + side + '-q');
        if (q) { if (q.value && !/\s$/.test(q.value)) q.value += ' '; q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
      },
      baseRisks: () => M.risks, dom: () => null,
      check: (ast) => lkCheck(ast, ui.types[side], []),
      usable: (it) => lkUsable(it, ui.types[side]),
      evalFocus: (ast) => { const r = lkFilter(ast, ui.types[side]); return { hits: r.set ? [...r.set].map((o) => ({ a: { o } })) : [], error: r.error, matched: new Set(), hidden: [] }; },
      countText: (ev) => plural(ev.hits.length, TYPES[ui.types[side]].label.toLowerCase()),
      showLib: () => { for (const k of SIDES) ui.flt[k].libOpen = k === side; },
      libTitle: () => ' — ' + LK_SIDE[side] + ' column, ' + TYPES[ui.types[side]].plural.toLowerCase(),
    };
  }
  const drawCtl = (side) => {
    const f = ui.flt[side], api = apis[side];
    api.placeholder = 'Filter: all ' + TYPES[ui.types[side]].plural.toLowerCase() + '…';
    fill(ctl[side],
      h('div.lk-tools',
        h('button.btn.sm', { type: 'button', id: 'lk-' + side + '-new-filter', tip: 'New content filter on an attribute of the ' + TYPES[ui.types[side]].plural.toLowerCase() + ' (errors and warnings included)', onclick: () => filterDialog(null, api) }, icon('plus', 13), 'Content filter'),
        h('button.btn.sm.lib-btn' + (f.libOpen ? '.on' : ''), { type: 'button', id: 'lk-' + side + '-lib-btn', 'aria-expanded': String(!!f.libOpen), tip: 'Filters and saved searches of ' + TYPES[ui.types[side]].plural.toLowerCase() + ': combine them with AND, OR and NOT',
          onclick: () => { const on = !f.libOpen; for (const k of SIDES) ui.flt[k].libOpen = false; f.libOpen = on; drawCtl('L'); drawCtl('R'); drawLib(); } }, icon('filter', 13), 'Filters', h('span.count', searchLib.items.filter((x) => lkUsable(x, ui.types[side])).length))),
      flowSearchMini(f, api),
      f.focus ? flowFocusBar(f, api) : null,
      f.qOpen ? flowSearchRow(f, api) : null);
  };
  const drawLib = () => {
    const side = SIDES.find((k) => ui.flt[k].libOpen);
    fill(libHost, side ? flowLibrary(ui.flt[side], apis[side]) : null);
  };

  /* ---- step 2: MiniLisa, on what the filter kept ---- */
  const drawLq = (side) => {
    const lq = ui.lq[side], o2 = lkTop(ui, other(side)), T = ui.types[side];
    const inp = h('input', { type: 'search', id: 'lk-' + side + '-lisa', value: lq.text, placeholder: 'MiniLisa — words or a question…', 'aria-label': 'MiniLisa search in the ' + LK_SIDE[side] + ' column',
      spellcheck: 'false', autocomplete: 'off',
      /* late input events are ignored: the field was replaced (e.g. “Similar to” was clicked meanwhile) or Enter already searched this text */
      oninput: debounce((e) => { if (!e.target.isConnected || (e.target.value === lq.text && !lq.sim)) return; lq.text = e.target.value; lq.sim = null; drawRows(side); }, 350),
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); lq.text = e.target.value; lq.sim = null; drawRows(side); } } });
    const sim = h('button.btn.sm.lk-sim', { type: 'button', id: 'lk-' + side + '-sim', disabled: !o2,
      tip: o2 ? 'Find ' + TYPES[T].plural.toLowerCase() + ' similar to ' + objLabel(o2) + ' (open in the ' + LK_SIDE[other(side)] + ' window): MiniLisa searches with its text, among what the filter of this column keeps' : 'Open an object in the ' + LK_SIDE[other(side)] + ' window first',
      onclick: () => { lq.sim = o2; lq.text = ''; drawLq(side); drawRows(side); } }, icon('lisa', 13), o2 ? 'Similar to ' + objLabel(o2) : 'Similar to…');
    fill(lrow[side],
      lq.sim ? h('span.lk-simchip', { id: 'lk-' + side + '-simchip' }, icon('lisa', 13), 'Similar to ', chip(lq.sim), h('button.icon-btn.sm', { type: 'button', tip: 'Stop the similarity search', onclick: () => { lq.sim = null; drawLq(side); drawRows(side); } }, icon('close', 11)))
        : h('label.searchbox.lk-lisa-q', icon('lisa', 14), inp),
      lq.sim ? null : sim);
  };
  const query = (side) => { const lq = ui.lq[side]; return lq.sim ? lisaText(lq.sim) : lq.text.trim(); };

  const rowEl = (side, o, hit, n) => {
    const T = o.type, title = objTitle(o);
    const why = hit ? [hit.kw ? 'words (keyword rank ' + hit.kw.rank + ')' : null, hit.sem ? 'meaning (rank ' + hit.sem.rank + ', cosine ' + hit.sem.cos.toFixed(3) + ')' : null].filter(Boolean).join(' and ') : '';
    const el = h('button.lk-row.t-' + T + (o.notRelevant ? '.nr' : ''), {
      type: 'button', tip: TYPES[T].label + ' ' + objLabel(o) + (title ? '\n' + truncate(title, 200) : '') + (hit ? '\nMiniLisa #' + n + ': found by ' + why : '') + '\nClick: details in the ' + LK_SIDE[side] + ' window',
      onclick: () => open(side, o, true),
    }, hit ? h('span.lk-rank', '#' + n) : null, icon(TYPES[T].icon, 13), h('span.lk-row-id', objLabel(o)), T !== 'component' ? h('span.lk-row-t', title || '') : null,
      hit ? h('span.lk-why', hit.kw ? h('b', { tip: 'Found by words (BM25)' }, 'W') : null, hit.sem ? h('b', { tip: 'Found by meaning (cosine similarity)' }, 'M') : null) : null,
      o.notRelevant ? nrTag(o) : null, T === 'risk' ? pill(o.residual, 'Risk index after treatment') : null, o.issues.some((i) => i.cat !== 'warning') ? h('i.fnode-err') : null);
    el._lkObj = o;
    return el;
  };
  const drawRows = async (side) => {
    const run = ++seq[side], T = ui.types[side], host = rows[side], f = ui.flt[side];
    const all = lkPool(ui, T).slice().sort(LK_SORT[T] || ((a, b) => natCmp(a.id, b.id)));
    const fr = lkFilter(f.focus, T);
    if (fr.error) { counts[side].textContent = '–'; fill(host, emptyState('The filter cannot be used', fr.error)); return; }
    if (T === 'req' && !RQ.model) { counts[side].textContent = '0'; fill(host, h('div.lk-noreq', emptyState('No requirements workbook open', 'Open the Excel file with the requirement sheets (“' + REQ_PREFIX + ' …”). It is only read.'), h('p', h('button.btn', { type: 'button', id: 'lk-' + side + '-req-open', onclick: pickReqFile }, icon('req', 14), 'Open requirements…')))); return; }
    const kept = fr.set ? all.filter((o) => fr.set.has(o)) : all, q = query(side);
    if (!q) {
      counts[side].textContent = fr.set ? kept.length + ' / ' + all.length : String(all.length);
      fill(host, kept.length ? kept.map((o) => rowEl(side, o, null)) : h('div.muted.small.lk-none', all.length ? 'The filter keeps no ' + TYPES[T].label.toLowerCase() + '.' : 'None in this workbook.'));
      marks(); return;
    }
    /* MiniLisa among the kept objects only (the object of “Similar to” itself is not a result) */
    const allowed = new Set(kept); if (ui.lq[side].sim) allowed.delete(ui.lq[side].sim);
    if (!host.querySelector('.lk-row')) fill(host, h('div.muted.small.lk-none', 'Searching…'));
    const res = await lisaSearch(q, T, allowed);
    if (run !== seq[side]) return; // a newer search started meanwhile
    counts[side].textContent = res.hits.length + ' / ' + kept.length;
    counts[side].setAttribute('data-tip', res.hits.length + ' found by MiniLisa among ' + plural(kept.length, TYPES[T].label.toLowerCase()) + (fr.set ? ' kept by the filter' : ''));
    fill(host, h('div.lk-found', { id: 'lk-found-' + side }, icon('lisa', 12), plural(res.hits.length, 'result') + ' by relevance among ' + (fr.set ? 'the ' + kept.length + ' kept by the filter' : 'all ' + kept.length + ' ' + TYPES[T].plural.toLowerCase())
      + ' · ' + (res.meaning ? 'words + meaning' : 'words only (load the models folder for meaning)')),
      res.hits.length ? res.hits.map((x, i) => rowEl(side, x.o, x, i + 1)) : h('div.muted.small.lk-none', 'MiniLisa found nothing' + (fr.set ? ' among the objects the filter keeps.' : '.')));
    marks();
  };
  /* the object open in a window is outlined in its own list (like a focused object in Connections); the objects of the
     other list that are linked to it are highlighted like the linked objects of a hovered object in Connections */
  const marks = () => {
    const vis = ui.hideNR ? new Set(M.risks.filter((r) => !r.notRelevant)) : null;
    for (const side of SIDES) {
      const top = lkTop(ui, side), o2 = lkTop(ui, other(side));
      for (const el of rows[side].children) {
        if (!el._lkObj) continue;
        el.classList.toggle('on', el._lkObj === top);
        el.classList.toggle('hl', !!o2 && lkRelation(o2, el._lkObj, vis).linked === true);
      }
    }
  };

  const drawBar = () => {
    const a = lkTop(ui, 'L'), b = lkTop(ui, 'R');
    const slot = (o, side) => (o ? chip(o, { label: true, max: 44 }) : h('span.muted.small.lk-empty', 'Open an object in the ' + LK_SIDE[side] + ' column'));
    const rel = a && b ? lkRelation(a, b) : null;
    const linkBtn = h('button.btn.lk-link', {
      type: 'button', id: 'lk-link', 'aria-disabled': 'true',
      tip: 'Not available yet: linking writes to the workbook, and the write version of the app is in development. Nothing is changed.',
      onclick: () => { ui.linkMsg = true; drawBar(); },
    }, icon('link', 14), 'Link');
    fill(bar,
      h('div.lk-bar-r', slot(a, 'L'), h('span.lk-arrow', icon('link', 15)), slot(b, 'R'), h('span.spacer'), linkBtn),
      rel ? h('p.lk-rel' + (rel.linked ? '.on' : rel.linked === false ? '.off' : ''), { id: 'lk-rel' }, icon(rel.linked ? 'check' : 'info', 12), rel.linked ? 'Linked in the workbook: ' : rel.linked === false ? 'Not linked: ' : '', rel.text) : null,
      ui.linkMsg ? h('p.note.warn.lk-msg', { id: 'lk-msg', role: 'status' }, icon('warning', 12), 'Linking does not work yet: it writes to the workbook, and the write version of the app is still in development. Nothing was changed.') : null);
  };

  /* MiniLisa status: keyword search always; meaning-based search once the models folder is loaded */
  let lastStatus = lisa.status;
  const drawLisa = () => {
    const st = lisa.status, n = lisa.docs.length || 0;
    const state2 = st === 'ready' ? [icon('check', 12), h('b', 'Meaning-based search ready'), h('span.muted', ' · models folder “' + lisa.dirName + '”')]
      : st === 'indexing' ? [h('span.lk-spin'), h('b', 'Indexing for meaning… '), h('span.muted', lisa.done + ' / ' + n + ' objects'), h('progress', { max: String(n || 1), value: String(lisa.done) })]
      : st === 'checking' || st === 'loading' ? [h('span.lk-spin'), h('span', lisa.msg)]
      : st === 'error' ? [icon('warning', 12), h('span.lk-err', lisa.msg)]
      : [h('span.muted', 'Meaning-based search: not loaded.')];
    fill(lisaCard, h('div.lk-lisa-h', icon('lisa', 15), h('b', 'MiniLisa'), h('span.muted.small', 'keyword search (BM25) always; meaning-based search (multilingual-e5-small) with the models folder; results fused by rank. Runs in this tab, nothing leaves it.')),
      h('div.lk-lisa-s', { id: 'lk-lisa-status', data: { status: st } }, state2, h('span.spacer'),
        h('button.btn.sm', { type: 'button', id: 'lk-load-models', disabled: st === 'checking' || st === 'loading', tip: 'Choose MiniLisa’s models folder (“modelos”, with busqueda/ and runtime/). It is only read; the engine and the model are used only if they are the expected versions (SHA-256).', onclick: () => lisaPickFolder() },
          icon('folder', 13), lisa.dirName ? 'Change models folder…' : 'Load models folder…')),
      drawIdx());
  };
  /* the saved index: where it is kept, and what was reused / computed */
  const drawIdx = () => {
    const root = saveRoot('index'), where = root ? '“' + (root.name || 'chosen folder') + '/' + SAVE_DIR + '”' : null;
    const what = lisa.status === 'ready' && lisa.docs.length ? ' · ' + plural(lisa.reused, 'vector') + ' reused, ' + lisa.computed + ' computed' : '';
    const text = !root ? [h('span.muted', 'Search index: kept in this tab only (computed again next time).')]
      : !lisa.saved ? [h('span', 'Search index: kept in ' + where + (lisa.status === 'ready' || lisa.status === 'indexing' ? '' : ' (once the models folder is loaded)') + '.')]
      : [icon('check', 12), h('span', 'Search index ' + (lisa.saved.fresh ? 'saved' : 'up to date') + ' in ' + where + ': '), h('code.lk-idx-name', lisa.saved.name),
        lisa.savedReq ? [h('span', { tip: 'The requirements have their own index file (requirements workbook)' }, ' + requirements: '), h('code.lk-idx-name', { id: 'lk-idx-req' }, lisa.savedReq.name)] : null, h('span.muted', what)];
    return h('div.lk-lisa-s.lk-idx', { id: 'lk-idx-status', data: { saved: lisa.saved ? (lisa.saved.fresh ? 'fresh' : 'current') : root ? 'pending' : 'memory' } }, text,
      lisa.idxNote ? h('span.lk-err', { id: 'lk-idx-note' }, icon('warning', 12), lisa.idxNote) : null, h('span.spacer'),
      h('button.btn.sm', { type: 'button', id: 'lk-save-index', tip: 'Keep the search index in the workbook’s folder, so it is not computed again next time. It is as confidential as the workbook.',
        onclick: () => chooseSaveFolder(() => { lisaNotify(); if (lisa.status === 'ready') lisaPersist(); }) }, icon('folder', 13), root ? 'Change index folder…' : 'Save the index…'));
  };
  const onLisa = () => {
    if (!lisaCard.isConnected) { lisa.listeners.delete(onLisa); return; }
    drawLisa();
    if (lisa.status !== lastStatus) { const was = lastStatus; lastStatus = lisa.status; if (lisa.status === 'ready' || was === 'ready') for (const s2 of SIDES) if (query(s2)) drawRows(s2); }
  };
  lisa.listeners.add(onLisa);

  const column = (side) => {
    const typeSel = selectBox(side === 'L' ? 'Left' : 'Right', LK_TYPES.map((t) => ({ value: t, label: TYPES[t].plural })), ui.types[side],
      (v) => { ui.types[side] = v; const f = ui.flt[side]; f.focus = null; f.draft = null; f.qOpen = false; drawCtl(side); drawLib(); drawLq(side); drawRows(side); }, true);
    typeSel.classList.add('lk-type'); typeSel.querySelector('select').id = 'lk-type-' + side; typeSel.setAttribute('data-tip', 'Object type of the ' + LK_SIDE[side] + ' column (changing it clears the filter of the column)');
    return h('section.lk-col.lk-col-' + LK_SIDE[side], h('div.lk-col-h', typeSel, counts[side]), ctl[side], lrow[side], rows[side]);
  };
  const half = (side) => h('div.lk-half.lk-half-' + LK_SIDE[side] + (lkTop(ui, side) ? '.has-det' : ''), side === 'L' ? [det.L, column('L')] : [column('R'), det.R]);

  const banner = h('div.lk-dev', { id: 'lk-dev', role: 'note' }, icon('warning', 15), h('div',
    h('b', 'In development. '), 'This page is a first version and may change.',
    h('ul',
      h('li', h('b', 'Linking does not work yet: '), 'it needs to write to the workbook, and the write version of the app is in development. The Link button only explains this; nothing is changed.'),
      h('li', h('b', 'Finding objects: '), 'each column can be filtered like in Connections, then searched with MiniLisa — only among what the filter keeps.'),
      h('li', h('b', 'Requirements: '), 'choose “Requirements” as the type of a column to list the requirements of the requirements workbook (button “Requirements…” at the top). They are not linked to mitigation items yet.'))));
  const nrSlot = h('div.ctl.nr-slot');
  const drawNR = () => {
    const nrR = M.risks.filter((r) => r.notRelevant).length, nrT = M.threats.filter((t) => t.risks.length && onlyNotRelevant(t)).length;
    fill(nrSlot, nrToggle(ui, 'hideNR', plural(nrR, 'risk') + ', ' + plural(nrT, 'threat') + ' hidden', () => { drawNR(); for (const s2 of SIDES) drawRows(s2); }));
  };
  drawNR();
  const head = viewHead(['Linker helper ', h('span.tag.dev', { tip: 'In development' }, 'in development')],
    'Two columns side by side; choose the object type of each. An object opened from the left column shows its details in a window on the left, one from the right column on the right — so two details are open at the same time to compare them. Links inside a window open in the same window.', nrSlot);
  const view = h('div.view.lk-view', head, banner, lisaCard, bar, libHost, h('div.lk-main', half('L'), half('R')));
  lisaIndex(); drawLisa();
  for (const side of SIDES) { drawCtl(side); drawLq(side); drawDet(side); drawRows(side); }
  drawLib(); drawBar();
  return view;
};
