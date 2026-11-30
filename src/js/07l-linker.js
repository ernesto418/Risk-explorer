/* ---------------------------------------------------------------------------
 * 07l-linker.js — Linker helper (IN DEVELOPMENT). Two columns of objects side by
 * side, the object type of each chosen by the user. An object opened from the
 * left column shows its details in a window on the LEFT, one from the right
 * column in a window on the RIGHT, so two details are open at the same time
 * (links inside a window open in the same window: withOpener, 05-ui-core.js).
 * The bar between them says how the two objects are linked in the workbook; the object open in a window is
 * outlined in its list and the objects of the other list linked to it are highlighted (as hover in Connections).
 * Linking itself is not available: it needs the write version of the app, which
 * is in development — the Link button only says so and changes nothing. The
 * search engine (MiniLisa) that will help to find objects is not included yet;
 * the lists have a plain text filter. State: state.ui.linker.
 * ------------------------------------------------------------------------- */

ICONS.link = ['M6.6 9.4l2.8-2.8', 'M7.4 4.6l1.1-1.1a2.6 2.6 0 0 1 3.7 3.7l-1.1 1.1', 'M8.6 11.4l-1.1 1.1a2.6 2.6 0 0 1-3.7-3.7l1.1-1.1'];
const LK_SIDE = { L: 'left', R: 'right' };
const LK_TYPES = ['risk', 'rmi', 'group', 'threat', 'assumption', 'component'];
const lkList = (t) => ({ component: M.components, assumption: M.assumptions, threat: M.threats, risk: M.risks, rmi: M.rmis, group: M.groups })[t];
const LK_SORT = {
  component: (a, b) => natCmp(a.name, b.name), threat: (a, b) => (a.num || 999) - (b.num || 999) || natCmp(a.id, b.id),
  risk: (a, b) => ((a.threat && a.threat.num) || 999) - ((b.threat && b.threat.num) || 999) || natCmp(a.id, b.id),
};
const lkTop = (ui, side) => ui.open[side][ui.open[side].length - 1] || null;

/** How two objects are linked in the workbook (read-only; the same links the rest of the tool uses). */
function lkRelation(a, b) {
  if (a === b) return { linked: null, text: 'The same object is open on both sides.' };
  if (a.type === b.type) return { linked: null, text: 'Two ' + TYPES[a.type].plural.toLowerCase() + ': compare their details side by side.' };
  const pair = (t1, t2) => (a.type === t1 && b.type === t2 ? [a, b] : a.type === t2 && b.type === t1 ? [b, a] : null);
  const ids = (l) => l.slice(0, 8).map(objLabel).join(', ') + (l.length > 8 ? ', …' : '');
  let p;
  if ((p = pair('risk', 'rmi'))) {
    const [r, m] = p, occ = r.items.filter((i) => i.rmi === m);
    return occ.length ? { linked: true, text: r.id + ' lists ' + m.id + ' in its “RMI ID” cell (line ' + occ.map((o) => o.line).join(', ') + ').' } : { linked: false, text: r.id + ' does not list ' + m.id + ' in its “RMI ID” cell.' };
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
  const rs = (o) => (o.type === 'risk' ? [o] : o.risks), rb = new Set(rs(b)), shared = rs(a).filter((r) => rb.has(r));
  return shared.length ? { linked: true, text: 'through ' + plural(shared.length, 'shared risk') + ': ' + ids(shared) + '.' } : { linked: false, text: 'No shared risk: not linked through the risk analysis.' };
}

VIEWS.linker = function () {
  const ui = state.ui.linker;
  const bar = h('section.card.lk-bar', { id: 'lk-bar', 'aria-live': 'polite' });
  const det = { L: h('div.lk-det-host', { id: 'lk-det-L' }), R: h('div.lk-det-host', { id: 'lk-det-R' }) };
  const rows = { L: h('div.lk-rows', { id: 'lk-rows-L' }), R: h('div.lk-rows', { id: 'lk-rows-R' }) };
  const counts = { L: h('span.count'), R: h('span.count') };

  /* a click in the list starts a new details stack on that side; a link inside a window opens on top of it */
  const open = (side, o, fromList) => {
    const st = ui.open[side];
    if (fromList) ui.open[side] = [o];
    else if (st[st.length - 1] !== o) st.push(o);
    ui.linkMsg = false; drawDet(side); marks(); drawBar();
  };
  const closeSide = (side) => { ui.open[side] = []; ui.linkMsg = false; drawDet(side); marks(); drawBar(); };

  const drawDet = (side) => {
    const host = det[side], st = ui.open[side], o = lkTop(ui, side);
    clear(host);
    host.parentNode && host.parentNode.classList.toggle('has-det', !!o);
    if (!o) return;
    const t = TYPES[o.type];
    const back = st.length > 1 ? h('button.icon-btn', { type: 'button', tip: 'Back', onclick: () => { st.pop(); ui.linkMsg = false; drawDet(side); marks(); drawBar(); } }, icon('back', 15)) : null;
    const close = h('button.icon-btn.lk-close', { type: 'button', tip: 'Close this window', onclick: () => closeSide(side) }, icon('close', 15));
    const body = withOpener((x) => open(side, x), () => { const b = detailBody(o, {}); const hs = historySection(o); if (hs) b.append(hs); return b; });
    host.append(h('section.card.lk-det.lk-det-' + LK_SIDE[side], { 'aria-label': 'Details, ' + LK_SIDE[side] + ' window', data: { side } },
      h('header.dr-head.t-' + o.type, back, h('span.obj-ico', icon(t.icon, 16)), h('div.dr-title', h('span.dr-type', t.label + ' · ' + LK_SIDE[side]), h('span.dr-id', objLabel(o))), issueBadges(o.issues), close),
      h('div.dr-body', body)));
  };

  const drawRows = (side) => {
    const type = ui.types[side], q = ui.q[side].trim().toLowerCase();
    const all = lkList(type).slice().sort(LK_SORT[type] || ((a, b) => natCmp(a.id, b.id)));
    const list = q ? all.filter((o) => (objLabel(o) + ' ' + (objTitle(o) || '')).toLowerCase().includes(q)) : all;
    counts[side].textContent = q ? list.length + ' / ' + all.length : String(all.length);
    clear(rows[side]);
    if (!list.length) { rows[side].append(h('div.muted.small.lk-none', all.length ? 'No ' + TYPES[type].label.toLowerCase() + ' contains “' + ui.q[side].trim() + '”.' : 'None in this workbook.')); return; }
    for (const o of list) {
      const title = objTitle(o);
      const el = h('button.lk-row.t-' + type + (o.notRelevant ? '.nr' : ''), {
        type: 'button', tip: TYPES[type].label + ' ' + objLabel(o) + (title ? '\n' + truncate(title, 200) : '') + '\nClick: details in the ' + LK_SIDE[side] + ' window',
        onclick: () => open(side, o, true),
      }, icon(TYPES[type].icon, 13), h('span.lk-row-id', objLabel(o)), type !== 'component' ? h('span.lk-row-t', title || '') : null,
        o.notRelevant ? nrTag(o) : null, type === 'risk' ? pill(o.residual, 'Risk index after treatment') : null, o.issues.some((i) => i.cat !== 'warning') ? h('i.fnode-err') : null);
      el._lkObj = o;
      rows[side].append(el);
    }
    marks();
  };
  /* the object open in a window is outlined in its own list (like a focused object in Connections); the objects of the
     other list that are linked to it are highlighted like the linked objects of a hovered object in Connections */
  const marks = () => {
    for (const side of ['L', 'R']) {
      const top = lkTop(ui, side), other = lkTop(ui, side === 'L' ? 'R' : 'L');
      for (const el of rows[side].children) {
        if (!el._lkObj) continue;
        el.classList.toggle('on', el._lkObj === top);
        el.classList.toggle('hl', !!other && lkRelation(other, el._lkObj).linked === true);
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

  const column = (side) => {
    const typeSel = selectBox(side === 'L' ? 'Left' : 'Right', LK_TYPES.map((t) => ({ value: t, label: TYPES[t].plural })), ui.types[side],
      (v) => { ui.types[side] = v; drawRows(side); }, true);
    typeSel.classList.add('lk-type'); typeSel.querySelector('select').id = 'lk-type-' + side; typeSel.setAttribute('data-tip', 'Object type of the ' + LK_SIDE[side] + ' column');
    const filter = searchBox('Filter by ID or text', ui.q[side], (v) => { ui.q[side] = v; drawRows(side); });
    filter.classList.add('lk-filter'); filter.querySelector('input').id = 'lk-q-' + side;
    return h('section.lk-col.lk-col-' + LK_SIDE[side], h('div.lk-col-h', typeSel, counts[side]), filter, rows[side]);
  };
  const half = (side) => h('div.lk-half.lk-half-' + LK_SIDE[side] + (lkTop(ui, side) ? '.has-det' : ''), side === 'L' ? [det.L, column('L')] : [column('R'), det.R]);

  const banner = h('div.lk-dev', { id: 'lk-dev', role: 'note' }, icon('warning', 15), h('div',
    h('b', 'In development. '), 'This page is a first version and may change.',
    h('ul',
      h('li', h('b', 'Linking does not work yet: '), 'it needs to write to the workbook, and the write version of the app is in development. The Link button only explains this; nothing is changed.'),
      h('li', h('b', 'The search engine is not included yet: '), 'MiniLisa (keyword and meaning-based search that runs in the browser) will help to find the objects to link. For now each column has a plain text filter only.'))));
  const head = viewHead(['Linker helper ', h('span.tag.dev', { tip: 'In development' }, 'in development')],
    'Two columns side by side; choose the object type of each. An object opened from the left column shows its details in a window on the left, one from the right column on the right — so two details are open at the same time to compare them. Links inside a window open in the same window.');
  const view = h('div.view.lk-view', head, banner, bar, h('div.lk-main', half('L'), half('R')));
  drawRows('L'); drawRows('R'); drawDet('L'); drawDet('R'); drawBar();
  return view;
};
