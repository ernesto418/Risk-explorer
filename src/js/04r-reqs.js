/* ---------------------------------------------------------------------------
 * 04r-reqs.js — the external REQUIREMENTS workbook (read only, optional, opened next to the risk workbook).
 * Only the sheets whose name starts with “HENSOLDT Secure SW req.” are read; the sheet called exactly
 * “HENSOLDT Secure SW req.” (nothing after the prefix) is ignored, like every other sheet. Each sheet has a table whose
 * header row (normally row 3, starting in column B) is found by its column names: ID, “<word> Main Category”,
 * “<word> Sub-category”, “<word> Group”, Title, Description, “<word> Implementation Priority (mil.)”,
 * “<word> Implementation Priority (civ.)”, Requirement standard origin, Requirement standard origin ID, Requirement
 * origin priority, Requirement origin modal verb — <word> is not known in advance and not needed to find the column.
 * Every row with an ID, a title or a description is one requirement (object type 'req').
 * Requirements will be linked n:n with mitigation items, but the workbook has no links yet: req.rmis / req.risks and
 * rmi.reqs are empty. They survive reading the risk workbook again (attachReqs puts them into the current model).
 * ------------------------------------------------------------------------- */

ICONS.req = ['M5.6 1.8h4.8v2.4H5.6z', 'M5.6 3H3.2v11.2h9.6V3h-2.4', 'M5.5 8.7 7 10.2l3.1-3.3'];
const REQ_PREFIX = 'HENSOLDT Secure SW req.';
const reqSheetName = (n) => String(n || '').replace(/\s+/g, ' ').trim();
/** Sheets read: the name starts with the prefix (any case) and has something after it. */
const isReqSheet = (n) => { const s = reqSheetName(n).toLowerCase(), p = REQ_PREFIX.toLowerCase(); return s.startsWith(p) && s.length > p.length; };
/* columns: header test on the normalised header text (lower case, single spaces), label for messages and the UI */
const REQ_COLS = {
  id: [/^id$/, 'ID'],
  mainCategory: [/(^|\s)main[ -]?category$/, '… Main Category'],
  subCategory: [/(^|\s)sub[ -]?category$/, '… Sub-category'],
  reqGroup: [/(^|\s)group$/, '… Group'],
  title: [/^title$/, 'Title'],
  description: [/^description$/, 'Description'],
  prioMil: [/(^|\s)implementation priority ?\( ?mil\.? ?\)$/, '… Implementation Priority (mil.)'],
  prioCiv: [/(^|\s)implementation priority ?\( ?civ\.? ?\)$/, '… Implementation Priority (civ.)'],
  stdOrigin: [/^requirement standard origin$/, 'Requirement standard origin'],
  stdOriginId: [/^requirement standard origin id$/, 'Requirement standard origin ID'],
  originPriority: [/^requirement origin priority$/, 'Requirement origin priority'],
  modalVerb: [/^requirement origin modal verb$/, 'Requirement origin modal verb'],
};
/** The main categories and sub-categories of the requirements (owner, 2026-12), offered as choices by the content filters
    of “Main category” / “Sub-category” (“is one of” / “is not one of”, 05q-query.js); values of the workbook outside these
    lists are offered too, marked. */
const REQ_MAIN_CATEGORIES = ['Prepare Organization', 'Protect the Software', 'Produce well-secured Software - Technical Architecture',
  'Produce well-secured Software - DevSecOps', 'Respond to Vulnerabilities', 'Other topics'];
const REQ_SUB_CATEGORIES = ['Authentication', 'Authorization', 'API and Webinterfaces', 'Cryptography', 'Data Protection', 'Software integrity',
  'Web frontend security', 'Container', 'Error handling', 'WebRTC', 'Encoding and Sanitization', 'Secure Coding & Secure Architecture', 'Configuration',
  'Logging', 'File handling', 'Session Management'];
/** The requirements workbook currently open: file, browser handle (for workspaces / reload), SHA-256, model. */
const RQ = { file: null, handle: null, hash: '', model: null };

/** Reads the requirement sheets. Returns { file, reqs, by (key -> req), issues, sheetReport, found, read }. */
function buildReqModel(wb, fileInfo) {
  const R = { file: fileInfo, reqs: [], by: new Map(), issues: [], sheetReport: [], found: 0, read: 0 }; // found: requirement sheets, read: those with a header row
  let seq = 0;
  const addIssue = (code, msg, o) => {
    o = o || {};
    const def = ISSUE_TYPES[code];
    const it = { n: ++seq, code, cat: def[0], title: def[1], msg, sheet: o.sheet || null, row: o.row == null ? null : o.row, col: o.col == null ? null : o.col,
      line: null, excerpt: o.excerpt || null, hint: o.hint || null, refs: [], book: fileInfo.name };
    it.cell = it.row != null ? (it.col != null ? colName(it.col) + (it.row + 1) : 'row ' + (it.row + 1)) : null;
    for (const obj of (o.on || [])) if (obj && !obj.issues.includes(it)) { obj.issues.push(it); it.refs.push(obj); }
    R.issues.push(it);
    return it;
  };
  for (const sh of wb.sheets) {
    const name = sh.name, rep = { name, role: null, rows: 0, headerRow: null, hidden: !!sh.hidden };
    R.sheetReport.push(rep);
    if (!isReqSheet(name)) { if (reqSheetName(name).toLowerCase() === REQ_PREFIX.toLowerCase()) rep.note = 'only the prefix: ignored'; continue; }
    rep.role = 'Requirements'; R.found++;
    const hd = findHeader(sh, [/^id$/, /^title$/, /^description$/]);
    if (!hd) { rep.note = 'no header row: not read'; addIssue('F_STRUCT', 'Sheet “' + name + '”: no header row with the columns “ID”, “Title” and “Description” (expected in row 3, from column B). The sheet is not read.', { sheet: name }); continue; }
    rep.headerRow = hd.row + 1; R.read++;
    const C = {};
    for (const k in REQ_COLS) {
      const hit = hd.heads.find((x) => REQ_COLS[k][0].test(x.n));
      C[k] = hit ? hit.c : null;
      if (!hit) addIssue('F_STRUCT', 'Column “' + REQ_COLS[k][1] + '” not found in sheet “' + name + '” (header row ' + (hd.row + 1) + ').', { sheet: name, row: hd.row });
    }
    const topic = reqSheetName(name).slice(REQ_PREFIX.length).replace(/^[\s:.–—-]+/, '').trim();
    const cell = (r, c) => (c == null ? '' : str(sh.rows[r] && sh.rows[r][c]));
    for (let r = hd.row + 1; r < sh.rows.length; r++) {
      const v = {};
      for (const k in REQ_COLS) v[k] = cell(r, C[k]);
      if (!v.id && !v.title && !v.description) continue; // not a requirement (empty row, or a row with other notes only)
      rep.rows++;
      const q = { type: 'req', ...v, id: v.id || '(' + (topic || 'sheet') + ', row ' + (r + 1) + ')', key: '', topic, sheet: name, row: r, seq: R.reqs.length, book: fileInfo.name, cols: C, rmis: [], risks: [], issues: [] };
      q.key = q.id;
      R.reqs.push(q);
      const loc = { sheet: name, row: r };
      if (!v.id) addIssue('F_MISSING_ID', 'Requirement row without an ID.', { ...loc, col: C.id, on: [q] });
      else if (R.by.has(v.id)) { const o = R.by.get(v.id); addIssue('C_DUP_ID', 'Requirement ID “' + v.id + '” is used more than once (also in sheet “' + o.sheet + '”, row ' + (o.row + 1) + ').', { ...loc, col: C.id, on: [q, o] }); q.key = v.id + '#' + name + '!' + (r + 1); }
      if (v.id && !R.by.has(v.id)) R.by.set(v.id, q);
      if (!v.title) addIssue('W_MISSING', 'Requirement ' + q.id + ' has no title.', { ...loc, col: C.title, on: [q] });
    }
  }
  for (const q of R.reqs) if (!R.by.has(q.key)) R.by.set(q.key, q); // duplicates under their unique key
  if (!R.found) addIssue('F_STRUCT', 'No requirement sheet found. Expected sheets whose name starts with “' + REQ_PREFIX + '” (the sheet called exactly “' + REQ_PREFIX + '” is ignored).');
  return R;
}

/** Requirements in the order of the workbook (sheet by sheet, row by row). */
const reqOrder = (a, b) => a.seq - b.seq;
/** Puts the open requirements into the current model (M.reqs, M.by.req, their findings in M.issues). No links yet. */
function attachReqs() {
  if (!M) return;
  const R = RQ.model;
  if (!M.ownIssues) M.ownIssues = M.issues;
  M.reqs = R ? R.reqs : [];
  M.by.req = R ? R.by : new Map();
  if (R) R.issues.forEach((it, i) => { it.n = M.ownIssues.length + i + 1; }); // numbered after the risk workbook's findings
  M.issues = R ? M.ownIssues.concat(R.issues) : M.ownIssues;
  M.stats.cats = { format: 0, consistency: 0, warning: 0 };
  for (const it of M.issues) M.stats.cats[it.cat]++;
  qNamesOf = null; qSetsOf = null; // the search names and the content filter results include the requirements
}
