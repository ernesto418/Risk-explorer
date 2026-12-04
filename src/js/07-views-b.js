/* ---------------------------------------------------------------------------
 * 07-views-b.js — Mitigations, Assumptions, Components, Connections, Issues.
 * ------------------------------------------------------------------------- */

/* =============================== MITIGATIONS =============================== */
function rmiCard(m) {
  return objCard(m, {
    main: [m.removed ? h('span.tag.removed', { tip: 'Marked as removed (column “Removed” = yes). Hidden everywhere else in the tool.' }, 'removed')
      : m.groups.length ? m.groups.map((g) => chip(g)) : h('span.tag.bad', { tip: 'Error: not assigned to any Risk Mitigation Group' }, 'no group'),
      h('span.meta-n', { tip: 'Risks using this item' }, icon('risk', 12), plural(m.risks.length, 'risk')),
      m.base ? null : h('span.tag.bad', { tip: 'Consistency error: this RMI ID is not in the master list' }, 'unknown ID')],
    side: m.risks.length ? pill(maxOf(m.risks, (r) => r.index), 'Highest initial risk index among the risks using this item') : null,
  });
}
function groupCard(g) {
  return objCard(g, {
    main: [h('span.meta-n', icon('rmi', 12), plural(g.rmis.length, 'item')), h('span.meta-n', icon('risk', 12), plural(g.risks.length, 'risk')),
      h('span.meta-n', icon('component', 12), plural(uniq(g.risks.flatMap((r) => r.components)).length, 'component')),
      g.risks.length ? levelBar(levelCounts(g.risks, (r) => r.index)) : null],
    side: g.risks.length ? h('span.pill-pair', pill(maxOf(g.risks, (r) => r.index), 'Highest index before treatment'), icon('arrow', 11), pill(maxOf(g.risks, (r) => r.residual), 'Highest index after treatment')) : null,
  });
}
VIEWS.mitigations = function () {
  const ui = state.ui.mit;
  const body = h('div'), controls = h('div.controls'), nrSlot = h('div.ctl.nr-slot');
  const unassigned = M.rmis.filter((m) => m.occ.length && !m.groups.length);
  /* “Hide not relevant”, separately per tab: hides groups / items whose risks are all not relevant (unused ones stay) */
  const draw = () => {
    clear(body);
    if (ui.tab === 'groups') {
      const groups = ui.hideNRg ? M.groups.filter((g) => !onlyNotRelevant(g)) : M.groups;
      fill(nrSlot, nrToggle(ui, 'hideNRg', plural(M.groups.length - groups.length, 'group') + ' hidden', draw));
      if (!M.groups.length) { body.append(emptyState('No mitigation groups found', 'The workbook has no “Risk Mitigation Groups” sheet or it is empty.')); }
      else {
        const rows = groups.slice().sort((a, b) => b.risks.length - a.risks.length || natCmp(a.id, b.id)).map((g) => ({ label: [h('b', g.id), ' ', truncate(g.name, 34)], value: g.risks.length, tip: g.id + ' — ' + g.name + '\n' + plural(g.rmis.length, 'item') + ', ' + plural(g.risks.length, 'risk') + ' addressed', onclick: () => openObj(g) }));
        body.append(cardBox('Reach of each group', 'Number of risks addressed by the mitigation items of each group', barList(rows), 'wide-labels'));
        body.append(h('h2.list-title', 'Mitigation groups ', h('span.count', groups.length)), h('div.list', groups.map(groupCard)));
      }
      if (unassigned.length) {
        add(body, h('h2.list-title', 'Used by risks but not in any group ', h('span.count', unassigned.length), h('span.ibadge.cat-consistency', { tip: 'Consistency error: every mitigation item used by a risk must be listed by a group' }, icon('consistency', 12))),
          h('div.list', unassigned.slice(0, 200).map(rmiCard)), unassigned.length > 200 ? h('p.note', 'Showing the first 200. Use “All items” to search.') : null);
      }
    } else {
      const q = ui.q.toLowerCase();
      /* the only place that can show removed items (“Hide removed”, on by default) */
      const pool = ui.hideRemoved ? M.rmis : M.allRmis, rmN = M.allRmis.length - M.rmis.length;
      let items = pool.filter((m) => !q || (m.id + ' ' + m.text + ' ' + m.groups.map((g) => g.id + ' ' + g.name).join(' ')).toLowerCase().includes(q));
      if (ui.only === 'unassigned') items = items.filter((m) => !m.groups.length);
      else if (ui.only === 'issues') items = items.filter((m) => m.issues.some((i) => i.cat !== 'warning'));
      else if (ui.only === 'orphan') items = items.filter((m) => !m.occ.length);
      else if (ui.only === 'shared') items = items.filter((m) => m.risks.length > 1);
      const nrN = ui.hideNRi ? items.filter(onlyNotRelevant).length : 0;
      if (ui.hideNRi) items = items.filter((m) => !onlyNotRelevant(m));
      fill(nrSlot, removedToggle(ui, rmN, draw), nrToggle(ui, 'hideNRi', plural(nrN, 'item') + ' hidden', draw));
      body.append(h('div.list-info', items.length + ' of ' + pool.length + ' mitigation items' + (nrN ? ' (' + nrN + ' linked only to not-relevant risks hidden)' : '') + (ui.hideRemoved && rmN ? ' · ' + plural(rmN, 'removed item') + ' hidden' : '')));
      const list = h('div.list');
      const show = (n) => { clear(list); items.slice(0, n).forEach((m) => list.append(rmiCard(m))); if (items.length > n) list.append(h('button.more', { type: 'button', onclick: () => show(n + 300) }, 'Show more (' + (items.length - n) + ' remaining)')); if (!items.length) list.append(emptyState('No mitigation items match')); };
      show(150);
      body.append(list);
    }
  };
  const drawControls = () => {
    fill(controls, segmented([{ value: 'groups', label: 'Groups', icon: 'group' }, { value: 'items', label: 'All items', icon: 'rmi' }], ui.tab, (v) => { ui.tab = v; drawControls(); draw(); }, 'View'));
    if (ui.tab === 'items') controls.append(searchBox('Search mitigation items…', ui.q, (v) => { ui.q = v; draw(); }),
      segmented([{ value: 'all', label: 'All' }, { value: 'unassigned', label: 'Without group' }, { value: 'shared', label: 'Used by several risks' }, { value: 'issues', label: 'With errors' }, { value: 'orphan', label: 'Not linked to any risk' }], ui.only, (v) => { ui.only = v; drawControls(); draw(); }, 'Filter'));
    controls.append(nrSlot); // always last: aligned to the right
  };
  drawControls(); draw();
  return h('div.view', viewHead('Mitigations', 'Mitigation items (RMI) and their texts come from “Risk mitigations individual”. Risks and Risk Mitigation Groups (RMG) refer to them by RMI ID in their “RMI ID” column (one ID per line).'), controls, body);
};

/* =============================== ASSUMPTIONS =============================== */
VIEWS.assumptions = function () {
  const ui = state.ui.asm;
  const list = h('div.list');
  const draw = () => {
    const q = ui.q.toLowerCase();
    const items = M.assumptions.filter((a) => !q || (a.id + ' ' + a.title + ' ' + a.description + ' ' + a.componentsRaw + ' ' + a.comment).toLowerCase().includes(q));
    clear(list);
    if (!items.length) list.append(emptyState(M.assumptions.length ? 'No assumptions match' : 'No assumptions found'));
    items.forEach((a) => list.append(objCard(a, {
      main: [h('span.meta-n', { tip: 'Validity for Alpha release' }, 'Alpha ', validityBadge(a.validityAlpha)), h('span.meta-n', { tip: 'Validity for Beta release' }, 'Beta ', validityBadge(a.validityBeta)),
        h('span.meta-n', icon('risk', 12), plural(a.risks.length, 'risk')), a.components.slice(0, 4).map((c) => h('span.meta-comp', icon('component', 12), c.name))],
      side: a.risks.length ? h('span.pill-pair', pill(maxOf(a.risks, (r) => r.index), 'Highest index before treatment among linked risks'), icon('arrow', 11), pill(maxOf(a.risks, (r) => r.residual), 'Highest index after treatment among linked risks')) : null,
    })));
  };
  draw();
  return h('div.view', viewHead('Architecture assumptions', 'Assumptions the risk assessment relies on. Linked risks are derived from the “Related assumptions” column of the risk analysis.'),
    h('div.controls', searchBox('Search assumptions…', ui.q, (v) => { ui.q = v; draw(); })), list);
};

/* =============================== COMPONENTS =============================== */
VIEWS.components = function () {
  const ui = state.ui.comp;
  const heatHost = h('div');
  const val = (r) => (ui.when === 'before' ? r.index : r.residual);
  const drawHeat = () => {
    clear(heatHost);
    const threats = M.threats.filter((t) => t.risks.length).sort((a, b) => (a.num || 999) - (b.num || 999) || natCmp(a.id, b.id));
    const comps = M.components.slice().sort((a, b) => (maxOf(b.risks, val) || 0) - (maxOf(a.risks, val) || 0) || b.risks.length - a.risks.length);
    if (!threats.length || !comps.length) { heatHost.append(emptyState('Nothing to show')); return; }
    const tbl = h('table.heat');
    tbl.append(h('thead', h('tr', h('th.heat-corner', 'Component \\ Threat'), threats.map((t) => h('th.heat-col', { tip: t.id + ' — ' + (t.name || '') }, h('button', { type: 'button', onclick: () => openObj(t) }, t.num != null ? 'G 0.' + t.num : t.id))), h('th.heat-sum', 'Highest'))));
    const tb = h('tbody');
    for (const c of comps) {
      const tr = h('tr', h('th.heat-row', h('button', { type: 'button', onclick: () => openObj(c), tip: c.name + ' — ' + plural(c.risks.length, 'risk') }, c.name)));
      for (const t of threats) {
        const rs = c.risks.filter((r) => r.threat === t);
        const mx = maxOf(rs, val);
        tr.append(h('td', rs.length ? h('button.heat-c.lvl-' + levelOf(mx), { type: 'button',
          tip: c.name + ' × ' + t.id + ' ' + (t.title || '') + '\n' + plural(rs.length, 'risk') + ' · highest index ' + (ui.when === 'before' ? 'before' : 'after') + ' treatment: ' + (mx == null ? '–' : mx),
          onclick: () => openList(c.name + ' × ' + t.id, 'Risks', rs) }, String(rs.length)) : h('span.heat-0')));
      }
      tr.append(h('td.heat-sum', pill(maxOf(c.risks, val))));
      tb.append(tr);
    }
    tbl.append(tb);
    heatHost.append(h('div.heat-scroll', tbl), h('div.legend', h('span.legend-i', 'Cell number = risks; colour = highest risk index in the cell:'), levelLegend()));
  };
  drawHeat();
  const cards = h('div.comp-grid', M.components.map((c) => h('button.card.comp-card', { type: 'button', onclick: () => openObj(c) },
    h('div.comp-card-h', h('span.obj-ico.t-component', icon('component', 15)), h('b', c.name), issueBadges(c.issues)),
    h('div.comp-card-s', h('span', plural(c.risks.length, 'risk')), h('span', plural(uniq(c.risks.map((r) => r.threat)).length, 'threat')), h('span', plural(c.assumptions.length, 'assumption'))),
    h('div.comp-card-b', h('span.prof-l', 'Before'), levelBar(levelCounts(c.risks, (r) => r.index)), pill(maxOf(c.risks, (r) => r.index))),
    h('div.comp-card-b', h('span.prof-l', 'After'), levelBar(levelCounts(c.risks, (r) => r.residual)), pill(maxOf(c.risks, (r) => r.residual))),
    h('div.comp-card-c', CFG.coreValues.map((cv) => h('span', { tip: 'Risks naming ' + cv.label }, h('b', cv.key), ' ' + c.risks.filter((r) => r.coreValues.includes(cv.key)).length))))));
  const seg = h('div');
  const drawSeg = () => fill(seg, segmented([{ value: 'before', label: 'Before treatment' }, { value: 'after', label: 'After treatment' }], ui.when, (v) => { ui.when = v; drawSeg(); drawHeat(); }, 'Assessment state'));
  drawSeg();
  return h('div.view', viewHead('Components', 'The affected assets of the project and where their risks concentrate.'),
    cardBox('Exposure map', 'Components (rows) × threats (columns)', heatHost, null, seg),
    h('h2.list-title', 'Components ', h('span.count', M.components.length)), cards);
};

/* =============================== CONNECTIONS =============================== */
let flowApply = null, clickTimer = null, lastClick = null;
const DBL_MS = 650, DBL_PX = 6;
/* Slow double click: the first click already applied the focus and the view was redrawn, so the second click lands
   on whatever is now under the pointer. A second click at the same spot within the double-click time undoes that
   focus and opens the details of the first object instead. */
let flowUndo = null;
document.addEventListener('click', (e) => {
    const lc = lastClick;
    if (state.view !== 'connections' || !flowUndo) return;
    if (!lc || !lc.applied || e.ctrlKey || e.metaKey || Date.now() - lc.t >= DBL_MS || !sameSpot(lc, e)) return;
    e.stopPropagation(); e.preventDefault(); clearTimeout(clickTimer); lastClick = null;
    flowUndo(lc);
}, true);
const sameSpot = (lc, e) => Math.abs(lc.x - e.clientX) <= DBL_PX && Math.abs(lc.y - e.clientY) <= DBL_PX;
document.addEventListener('keyup', (e) => { if ((e.key === 'Control' || e.key === 'Meta') && flowApply && state.view === 'connections') flowApply(); });
window.addEventListener('blur', () => { if (flowApply && state.view === 'connections') flowApply(); });
/* requirements (req) are placed right of the groups, although they will be linked to the mitigation items (no links
   yet): links between columns that are not neighbours in the risk analysis are derived through the risks */
const FLOW_ORDER = ['component', 'assumption', 'threat', 'risk', 'rmi', 'group', 'req'];
ICONS.crown = ['M2.6 11 2 4.6l3.3 3L8 3l2.7 4.6 3.3-3-.6 6.4z', 'M3 13.4h10'];
VIEWS.connections = function () {
  const ui = state.ui.flow;
  const controls = h('div.controls'), tools = h('div.flow-tools'), colsHost = h('div.flow-cols'), host = h('div.flow-host');
  /* Dominance: the crown sits on an active column; when that column is switched off it moves to the leftmost active one */
  const leftmost = () => FLOW_ORDER.find((t) => ui.cols.includes(t));
  const domFix = () => { if (ui.dom && !ui.cols.includes(ui.dom)) ui.dom = leftmost(); };
  const domName = (t) => TYPES[t].plural.toLowerCase();
  if (ui.draft == null) ui.qOpen = false; // the search editor opens only on request (or keeps unapplied text)
  flowUndo = (lc) => { if (lc.prev !== ui.focus) { ui.focus = lc.prev; ui.draft = null; drawControls(); draw(); } openObj(lc.o); };
  let cleanup = null;
  const baseRisks = () => connBase(ui.hideNR);
  /* Every change of the search goes through here: clicks in the columns, the focus bar, the search field, the library.
     cols: switch on the columns of the object types the search asks for; refocus: give the keyboard focus back to the search box. */
  const setFocus = (expr, opts) => {
    opts = opts || {};
    ui.focus = expr || null; ui.draft = null;
    if (opts.cols) { const need = exprTypes(ui.focus); if (need.some((t) => !ui.cols.includes(t))) ui.cols = FLOW_ORDER.filter((t) => ui.cols.includes(t) || need.includes(t)); }
    drawControls(); draw();
    if (opts.refocus) { const q = document.getElementById(ui.qOpen ? 'flow-q' : 'flow-q-mini'); if (q) q.focus(); }
  };
  /* the compact search box in the header opens the large editor below the “Focused on” bar, caret at the end */
  const openSearch = () => {
    ui.qOpen = true; drawControls();
    const q = document.getElementById('flow-q');
    if (q) { if (q.value && !/\s$/.test(q.value)) q.value += ' '; q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  };
  const api = { setFocus, getFocus: () => ui.focus, redraw: () => { drawControls(); draw(); }, controls: () => drawControls(), baseRisks, openSearch, dom: () => ui.dom, evalFocus: (ast) => evalFocus(ast, baseRisks(), ui.dom) };

  const draw = () => {
    if (cleanup) { cleanup(); cleanup = null; }
    clear(host); domFix();
    /* The search (ui.focus) is an expression tree (05q-query.js): every term asks whether an anchor — a risk with what it
       links, or an object no visible risk links — is linked to an object; AND / OR / NOT combine the answers. A plain
       click adds the object with AND, a Ctrl+click batch adds one OR term per object type. */
    const f = !!ui.focus, atoms = exprAtoms(ui.focus);
    const F = atoms.filter((x) => !x.neg && x.n.k === 'obj').map((x) => x.n.o); // objects the search names (highlighted)
    const cols = FLOW_ORDER.filter((t) => ui.cols.includes(t));
    /* “Hide not relevant”: not-relevant risks leave the view, and threats whose risks are all not relevant;
       every other column keeps its objects (only links through hidden risks disappear). */
    /* Dominance on: every term is a question about one object of the dominant column; the other columns show only what
       the dominant objects that satisfy the search link (05q-query.js, domAnchors / qRestrictDom). */
    const dom = ui.dom, res = evalFocus(ui.focus, baseRisks(), dom);
    const showNR = () => h('button.btn', { type: 'button', id: 'nr-show', onclick: () => { ui.hideNR = false; ui.hideNRFlash = true; drawControls(); draw(); } }, 'Show not relevant');
    if (res.error) { host.append(emptyState('The search cannot be evaluated', res.error)); return; }
    if (f && !res.hits.length) {
      if (res.hidden.length) host.append(emptyState('The focus contains objects hidden by “Hide not relevant”', res.hidden.join(', ') + ': their risks are all not relevant (column “Threat relevance”). Switch the filter off to show them.'), h('p', showNR()));
      else if (dom) host.append(emptyState('No path satisfies the whole search', 'Dominance is on: every part of the search is a question about one object of the dominant column, ' + domName(dom) + ', and none matches every part (an AND of two ' + domName(dom) + ' never does). Put the crown on another column or switch Dominance off, click an “and” in the focus bar to change it to “or”, or remove an object.'));
      else host.append(emptyState('No path satisfies the whole search', 'No risk (and no object without risks) of the risk analysis matches every part of the search. Click an “and” in the focus bar to change it to “or”, or remove an object.'));
      return;
    }
    const nodes = {};
    for (const t of cols) nodes[t] = uniq(res.hits.flatMap((x) => x.show[t]));
    /* every view of a hit with one risk is a path through that risk (without Dominance: the hit is the risk itself; with
       Dominance on another column: one view per witness risk of the dominant object) */
    const perRisk = new Map();
    for (const x of res.hits) for (const s of x.shows) if (s.risk.length === 1) { const r = s.risk[0]; if (!perRisk.has(r)) perRisk.set(r, []); perRisk.get(r).push(s); }
    const riskSet = baseRisks().filter((r) => perRisk.has(r)), showOf = new Map(riskSet.map((r) => [r, qMerge(perRisk.get(r))]));
    const baseSort = {
      component: (a, b) => natCmp(a.name, b.name), assumption: (a, b) => natCmp(a.id, b.id), threat: (a, b) => (a.num || 999) - (b.num || 999) || natCmp(a.id, b.id),
      risk: (a, b) => ((a.threat && a.threat.num) || 999) - ((b.threat && b.threat.num) || 999) || natCmp(a.id, b.id), rmi: (a, b) => natCmp(a.id, b.id), group: (a, b) => natCmp(a.id, b.id), req: reqOrder,
    };
    for (const t of cols) nodes[t].sort(baseSort[t]);
    /* edges between adjacent columns: per risk (weight = number of risks), drawn only between objects that one satisfied
       part of the search shows together; item → group edges are the group's “RMI ID” membership */
    const okey = (o) => o.type + ':' + (o.key || o.id);
    const edgeSets = [];
    for (let i = 0; i < cols.length - 1; i++) {
      const X = cols[i], Y = cols[i + 1], map = new Map();
      const add = (a, b, r) => { const k = okey(a) + '>' + okey(b); let e = map.get(k); if (!e) { e = { a, b, w: 1, warn: false }; map.set(k, e); } if (r) (e.risks || (e.risks = new Set())).add(r); };
      if (X === 'rmi' && Y === 'group') {
        for (const x of res.hits) for (const s of x.shows) for (const m of s.rmi) for (const g of m.groups) if (s.group.includes(g)) add(m, g, null);
      } else {
        for (const x of res.hits) for (const s of x.shows) if (s.risk.length === 1) for (const a of s[X]) for (const b of s[Y]) add(a, b, s.risk[0]);
      }
      for (const e of map.values()) if (e.risks) e.w = e.risks.size;
      edgeSets.push([...map.values()]);
    }
    /* reduce crossings: order each column by the average position of its neighbours */
    const pos = new Map();
    const index = (t) => nodes[t].forEach((n, i) => pos.set(n, i));
    cols.forEach(index);
    const sweep = (i, dir) => {
      const t = cols[i], edges = edgeSets[dir > 0 ? i - 1 : i], acc = new Map();
      if (!edges) return;
      for (const e of edges) { const self = dir > 0 ? e.b : e.a, other = dir > 0 ? e.a : e.b; const x = acc.get(self) || [0, 0]; x[0] += pos.get(other); x[1]++; acc.set(self, x); }
      const cur = new Map(nodes[t].map((n, k) => [n, k]));
      nodes[t].sort((a, b) => { const A = acc.get(a), B = acc.get(b); return (A ? A[0] / A[1] : 1e9) - (B ? B[0] / B[1] : 1e9) || cur.get(a) - cur.get(b); });
      index(t);
    };
    for (let pass = 0; pass < 2; pass++) { for (let i = 1; i < cols.length; i++) sweep(i, 1); for (let i = cols.length - 2; i >= 0; i--) sweep(i, -1); }
    for (let i = 1; i < cols.length; i++) sweep(i, 1);

    /* render */
    const total = sum(cols, (t) => nodes[t].length);
    flowLast = { riskSet, nodes, cols };
    const els = new Map();
    const flow = h('div.flow', { style: { gridTemplateColumns: 'repeat(' + cols.length + ', minmax(150px, 1fr))' } });
    const addFocus = (o) => setFocus(exprAdd(ui.focus, QX.obj(o), 'and'));
    /* Ctrl/Cmd + click: collect objects first; they are applied together when the key is released. */
    const togglePending = (o, el) => {
      ui.pending = ui.pending.includes(o) ? ui.pending.filter((x) => x !== o) : ui.pending.concat(o);
      el.classList.toggle('pending', ui.pending.includes(o));
      drawControls();
    };
    flowApply = () => {
      if (!ui.pending.length) return;
      const byT = groupBy(ui.pending.filter((o) => !F.includes(o)), (o) => o.type);
      ui.pending = [];
      setFocus([...byT.values()].reduce((acc, list) => exprAdd(acc, list.length > 1 ? { k: 'or', c: list.map(QX.obj) } : QX.obj(list[0]), 'and'), ui.focus));
    };
    /* the Linker icon of a column: send what the column shows to a column of the Linker, kept in the library as a
       Connections filter (the search, Dominance and “Hide not relevant” — computed again every time it is used) */
    const toLinker = (t) => h('button.icon-btn.sm.flow-lk', { type: 'button', id: 'flow-lk-' + t, disabled: !nodes[t].length,
      'aria-label': 'Send the ' + TYPES[t].plural.toLowerCase() + ' of this column to the Linker',
      tip: nodes[t].length ? 'Send these ' + plural(nodes[t].length, TYPES[t].label.toLowerCase()) + ' to the left or the right column of the Linker.\nKept in the library as a filter that is computed again from this search every time it is used.' : 'Nothing to send: this column is empty',
      onclick: () => connDialog(null, { type: t, expr: exprToText(ui.focus), dom: dom || null, hideNR: !!ui.hideNR }, api, true) }, icon('link', 14));
    for (const t of cols) {
      const col = h('div.flow-col.t-' + t + (dom === t ? '.dom' : ''), h('div.flow-col-h', icon(TYPES[t].icon, 14), TYPES[t].plural, h('span.count', nodes[t].length),
        dom === t ? h('span.dom-mark', { tip: 'Dominant column: the search is evaluated from the ' + domName(t) + '; the other columns show only what they link' }, icon('crown', 13)) : null, toLinker(t)));
      for (const o of nodes[t]) {
        const isF = F.includes(o), isM = !isF && res.matched.has(o);
        const el = h('button.fnode.t-' + t + (isF ? '.focus' : '') + (isM ? '.match' : '') + (ui.pending.includes(o) ? '.pending' : ''), {
          type: 'button', tip: TYPES[t].label + ' ' + objLabel(o) + (objTitle(o) ? '\n' + truncate(objTitle(o), 200) : '') + (isM ? '\nFound by a filter of the search' : '') + (isF ? '\nFocused — click to open details' : f ? '\nClick to add to the search (AND)' : '\nClick to isolate its connections') + '\nDouble-click: open details' + '\nCtrl+click: select several, applied when Ctrl is released (same type = OR)',
          onclick: (e) => {
            if (e.ctrlKey || e.metaKey) { togglePending(o, e.currentTarget); return; }
            /* Single click = focus, double click = details only. The focus is applied after a short delay; if the
               second click comes later than that (slow double click, or the system's double-click time is longer),
               the focus added by the first click is undone, so a double click never changes the focus. */
            const now = Date.now();
            clearTimeout(clickTimer);
            if (e.detail >= 2 || (lastClick && lastClick.o === o && now - lastClick.t < DBL_MS && sameSpot(lastClick, e))) {
              const lc = lastClick; lastClick = null;
              if (lc && lc.applied && lc.prev !== ui.focus) { ui.focus = lc.prev; ui.draft = null; drawControls(); draw(); }
              openObj(o); return;
            }
            const lc = lastClick = { o, t: now, x: e.clientX, y: e.clientY, prev: ui.focus, applied: false };
            clickTimer = setTimeout(() => { lc.applied = true; if (isF) openObj(o); else addFocus(o); }, 280);
          },
        }, icon(TYPES[t].icon, 13), h('span.fnode-id', objLabel(o)), t !== 'component' ? h('span.fnode-t', objTitle(o)) : null,
          t === 'risk' ? pill(o.residual, 'Risk index after treatment') : null, o.issues.some((i) => i.cat !== 'warning') ? h('i.fnode-err') : null);
        els.set(o, el);
        col.append(el);
      }
      if (!nodes[t].length) col.append(t === 'req' && !RQ.model ? h('div.muted.small.flow-noreq', 'No requirements workbook open. ', h('button.btn.sm', { type: 'button', id: 'flow-req-open', onclick: pickReqFile }, icon('req', 13), 'Open requirements…')) : h('div.muted.small', 'none'));
      flow.append(col);
    }
    const overlay = svg('svg', { class: 'flow-svg' });
    const wrap = h('div.flow-wrap', overlay, flow);
    host.append(wrap);
    const edges = edgeSets.flat();
    const paint = () => {
      clear(overlay);
      const base = wrap.getBoundingClientRect();
      if (!base.width) return;
      overlay.setAttribute('width', base.width); overlay.setAttribute('height', base.height);
      for (const e of edges) {
        const A = els.get(e.a), B = els.get(e.b);
        if (!A || !B) continue;
        const ra = A.getBoundingClientRect(), rb = B.getBoundingClientRect();
        const x1 = ra.right - base.left, y1 = ra.top + ra.height / 2 - base.top, x2 = rb.left - base.left, y2 = rb.top + rb.height / 2 - base.top, dx = (x2 - x1) * 0.5;
        e.el = svg('path', { d: 'M' + x1 + ' ' + y1 + ' C' + (x1 + dx) + ' ' + y1 + ' ' + (x2 - dx) + ' ' + y2 + ' ' + x2 + ' ' + y2, class: 'edge' + (e.warn ? ' warn' : ''), 'stroke-width': Math.min(4, 1 + (e.w - 1) * 0.6) });
        overlay.append(e.el);
      }
    };
    /* hover: highlight only what the risk analysis links to the hovered object. Every link runs through
       the risks: object -> its own risks -> the threats, components, assumptions, items and groups of exactly those risks
       (as far as the search shows them for that risk). */
    const inScope = new Set(riskSet);
    const lineage = (o) => {
      const rs = new Set((o.type === 'risk' ? [o] : o.risks).filter((r) => inScope.has(r)));
      const ns = new Set([o]);
      for (const r of rs) {
        const s = showOf.get(r);
        ns.add(r);
        if (o.type !== 'threat') s.threat.forEach((x) => ns.add(x));
        if (o.type !== 'component') s.component.forEach((c) => ns.add(c));
        if (o.type !== 'assumption') s.assumption.forEach((a) => ns.add(a));
        if (o.type !== 'rmi' && o.type !== 'group') { s.rmi.forEach((m) => ns.add(m)); s.group.forEach((g) => ns.add(g)); }
        if (o.type !== 'req') s.req.forEach((q) => ns.add(q));
      }
      if (o.type === 'rmi') o.groups.forEach((g) => ns.add(g));
      if (o.type === 'group') o.rmis.forEach((m) => ns.add(m));
      const es = new Set();
      for (const e of edges) {
        if (!ns.has(e.a) || !ns.has(e.b)) continue;
        if (!e.risks) { es.add(e); continue; } // item-to-group membership
        for (const r of e.risks) if (rs.has(r)) { es.add(e); break; }
      }
      return { ns, es };
    };
    const over = (ev) => {
      const el = ev.target.closest('.fnode');
      wrap.classList.toggle('hovering', !!el);
      wrap.querySelectorAll('.hl').forEach((x) => x.classList.remove('hl'));
      if (!el) return;
      let obj = null;
      for (const [o, e2] of els) if (e2 === el) { obj = o; break; }
      const { ns, es } = lineage(obj);
      for (const n of ns) { const ne = els.get(n); if (ne) ne.classList.add('hl'); }
      for (const e of es) if (e.el) { e.el.classList.add('hl'); overlay.append(e.el); }
    };
    wrap.addEventListener('mouseover', over);
    wrap.addEventListener('mouseleave', () => { wrap.classList.remove('hovering'); wrap.querySelectorAll('.hl').forEach((x) => x.classList.remove('hl')); });
    let ro = null;
    if (typeof ResizeObserver !== 'undefined') { ro = new ResizeObserver(() => requestAnimationFrame(paint)); ro.observe(wrap); }
    requestAnimationFrame(paint);
    cleanup = () => { if (ro) ro.disconnect(); };
    if (res.hidden.length) host.prepend(h('p.note.warn', icon('warning', 12), res.hidden.join(', ') + ' — hidden by “Hide not relevant”: their risks are all not relevant.', showNR()));
    const domTxt = dom ? 'Dominance on ' + domName(dom) + ': the search is evaluated from the ' + domName(dom) + ' and the other columns show only what the ' + plural(nodes[dom] ? nodes[dom].length : res.hits.length, TYPES[dom].label.toLowerCase()) + ' shown link. ' : '';
    host.prepend(h('p.note', icon('info', 12), domTxt + (f ? 'Showing ' + total + ' objects on the paths that satisfy the search' + (riskSet.length ? ' (' + plural(riskSet.length, 'risk') + ')' : '') + '. Click another object to narrow further (AND); click an “and” / “or” in the focus bar to switch it. ' : total + ' objects. Click any object to isolate its connections, or Ctrl+click several and release Ctrl; hover to highlight only the objects linked to it through its own risks. Write a logical search in the box at the top right, or build content filters. '),
      'Line thickness = number of risks behind a link. Items are linked to groups by the RMI IDs listed in the group’s “RMI ID” cell.',
      cols.includes('req') ? ' Requirements have no links yet: the requirements workbook does not link them to mitigation items.' : ''));
  };
  const drawControls = () => {
    const nrR = M.risks.filter((r) => r.notRelevant).length, nrT = M.threats.filter((t) => t.risks.length && onlyNotRelevant(t)).length;
    /* header, right: “Hide not relevant”, the filter buttons and the compact search box (Export to Excel above them) */
    fill(tools, h('div.ctl.nr-slot', nrToggle(ui, 'hideNR', plural(nrR, 'risk') + ', ' + plural(nrT, 'threat') + ' hidden', () => { drawControls(); draw(); })),
      flowToolButtons(ui, api), flowSearchMini(ui, api));
    /* header, left (below the description): “Dominance” and, below it, the columns; with Dominance on, a crown above
       every active column — the yellow one is the dominant column (one at a time) */
    domFix();
    const domOn = !!ui.dom;
    const domBtn = h('button.btn.sm.dom-toggle' + (domOn ? '.on' : ''), {
      type: 'button', id: 'flow-dom', 'aria-pressed': String(domOn),
      tip: (domOn ? 'On' : 'Off') + ': Dominance evaluates the search from one column (the yellow crown above the columns). Every part of the search then asks whether an object of that column is linked to the object it names, and the other columns show only what the shown objects of that column link. Off = every risk (and every object without risks) is a candidate, as before.' + (domOn ? '' : '\nClick to switch it on (crown on the leftmost column).'),
      onclick: () => { ui.dom = domOn ? null : leftmost(); drawControls(); draw(); },
    }, icon('crown', 13), 'Dominance', domOn ? h('span.muted.small', '· ' + TYPES[ui.dom].plural) : null);
    fill(colsHost, h('div.ctl', domBtn), h('div.ctl.flow-cols-r' + (domOn ? '.dom' : ''), h('span.ctl-l', 'Columns'), h('div.seg.multi' + (domOn ? '.dom' : ''), FLOW_ORDER.map((t) => {
      const on = ui.cols.includes(t);
      const btn = h('button.t-' + t + (on ? '.on' : ''), {
        type: 'button', 'aria-pressed': String(on),
        onclick: () => { if (on) { if (ui.cols.length > 2) ui.cols = ui.cols.filter((x) => x !== t); } else ui.cols = ui.cols.concat(t); domFix(); drawControls(); draw(); },
      }, icon(TYPES[t].icon, 13), TYPES[t].plural);
      if (!domOn) return btn;
      const crown = on ? h('button.crown.t-' + t + (ui.dom === t ? '.on' : ''), {
        type: 'button', 'aria-pressed': String(ui.dom === t), 'aria-label': 'Dominant column: ' + TYPES[t].plural,
        tip: ui.dom === t ? 'Dominant column: the search is evaluated from the ' + domName(t) + '.' : 'Make ' + TYPES[t].plural + ' the dominant column: evaluate the search from the ' + domName(t) + '.',
        onclick: () => { if (ui.dom !== t) { ui.dom = t; drawControls(); draw(); } },
      }, icon('crown', 15)) : null;
      return h('span.colw', crown, btn);
    }))));
    clear(controls);
    if (ui.focus) controls.append(flowFocusBar(ui, api));
    if (ui.qOpen) controls.append(flowSearchRow(ui, api)); // the large editor, below the “Focused on” bar
    if (ui.pending.length) controls.append(h('div.ctl.pendingbar', { id: 'flow-pending' }, h('span.ctl-l', 'Selecting'), ui.pending.map((o) => chip(o)), h('span.muted.small', 'release Ctrl to apply')));
    if (ui.libOpen) controls.append(flowLibrary(ui, api));
  };
  drawControls(); draw();
  const head = viewHead('Connections', 'How components, assumptions, threats, risks, mitigation items, groups and requirements hang together. Choose the columns; links between non-adjacent object types are derived through the risks. Search by clicks, by a logical expression or with content filters.', tools);
  head.classList.add('flow-head'); head.firstChild.append(colsHost);
  return h('div.view', head, controls, host);
};

/* =============================== ISSUES =============================== */
VIEWS.issues = function () {
  const ui = state.ui.issues;
  const tiles = h('div.q-tiles.big'), list = h('div.list'), info = h('div.list-info'), controls = h('div.controls');
  const catOrder = { format: 0, consistency: 1, warning: 2 };
  const draw = () => {
    fill(tiles, Object.keys(ISSUE_CATS).map((c) => h('button.q-tile.cat-' + c + (ui.cats.has(c) ? '.on' : ''), {
      type: 'button', 'aria-pressed': String(ui.cats.has(c)), tip: ISSUE_CATS[c].desc + '\nClick to filter',
      onclick: () => { if (ui.cats.has(c)) ui.cats.delete(c); else ui.cats.add(c); draw(); },
    }, h('span.ibadge.cat-' + c, icon(ISSUE_CATS[c].icon, 16)), h('b', M.stats.cats[c]), h('span', ISSUE_CATS[c].plural), h('small', ISSUE_CATS[c].desc))));
    const q = ui.q.toLowerCase();
    const items = M.issues.filter((it) => (!ui.cats.size || ui.cats.has(it.cat)) && (!q || (it.title + ' ' + it.msg + ' ' + (it.excerpt || '') + ' ' + (it.cell || '') + ' ' + it.refs.map((o) => o.id).join(' ')).toLowerCase().includes(q)));
    fill(info, items.length + ' of ' + M.issues.length + ' findings');
    clear(list);
    if (!items.length) { list.append(emptyState(M.issues.length ? 'No findings match the filter' : 'No findings — the workbook passes every check', M.issues.length ? null : 'Format conventions and cross-references are consistent.')); return; }
    const groups = [];
    if (ui.by === 'type') {
      for (const [code, arr] of groupBy(items, (it) => it.code)) groups.push({ key: code, cat: arr[0].cat, title: arr[0].title, sub: ISSUE_TYPES[code][2], items: arr });
      groups.sort((a, b) => catOrder[a.cat] - catOrder[b.cat] || b.items.length - a.items.length);
    } else if (ui.by === 'object') {
      const m = new Map();
      for (const it of items) for (const o of (it.refs.length ? it.refs : [null])) { if (!m.has(o)) m.set(o, []); m.get(o).push(it); }
      for (const [o, arr] of m) groups.push({ key: o ? o.type + o.id : '-', obj: o, title: o ? null : 'Workbook', items: arr });
      groups.sort((a, b) => b.items.length - a.items.length);
    } else {
      for (const [sheet, arr] of groupBy(items, (it) => it.sheet || 'Workbook')) groups.push({ key: sheet, title: '“' + sheet + '”', items: arr.slice().sort((a, b) => (a.row || 0) - (b.row || 0) || (a.col || 0) - (b.col || 0) || (a.line || 0) - (b.line || 0)) });
    }
    const openAll = items.length <= 40;
    groups.slice(0, 400).forEach((g, gi) => {
      const body = h('div.sec-b.issues');
      const fillRows = () => { if (body.firstChild) return; const show = (n) => { clear(body); g.items.slice(0, n).forEach((it) => body.append(issueRow(it, ui.by !== 'object'))); if (g.items.length > n) body.append(h('button.more', { type: 'button', onclick: () => show(g.items.length) }, 'Show all ' + g.items.length)); }; show(60); };
      const cats = uniq(g.items.map((it) => it.cat)).sort((a, b) => catOrder[a] - catOrder[b]);
      const det = h('details.card.igroup', { open: openAll || (gi < 3 && g.items.length <= 12), ontoggle: (e) => { if (e.target.open) fillRows(); } },
        h('summary', icon('chevron', 12), cats.map((c) => h('span.ibadge.cat-' + c, { tip: ISSUE_CATS[c].label }, icon(ISSUE_CATS[c].icon, 12))),
          g.obj ? [chip(g.obj), h('span.igroup-t', truncate(objTitle(g.obj), 90))] : h('span.igroup-t.strong', g.title), h('span.count', g.items.length), g.sub ? h('span.igroup-s', g.sub) : null), body);
      if (det.open) fillRows();
      list.append(det);
    });
  };
  const drawControls = () => fill(controls, searchBox('Search findings, cells, IDs…', ui.q, (v) => { ui.q = v; draw(); }), h('div.ctl.grow'),
    h('div.ctl', h('span.ctl-l', 'Group by'), segmented([{ value: 'type', label: 'Check' }, { value: 'object', label: 'Object' }, { value: 'sheet', label: 'Sheet & row' }], ui.by, (v) => { ui.by = v; drawControls(); draw(); }, 'Group by')));
  drawControls(); draw();
  return h('div.view', viewHead('Errors & warnings', 'Everything the tool noticed while reading the workbook. Each finding names the sheet, cell and line so it can be fixed in Excel.', info), tiles, controls, list);
};
