# Architecture — Risk Explorer

How the code is built and why. Read the **index**, then use the **routing table** to read only the sections your
change needs. Sections are self-contained; cross-references are given as `§n`.

## Index

| § | Section | Read it when you… |
|---|---|---|
| 0 | [Routing table](#0-routing-table) | start any task |
| 1 | [Goals and hard constraints](#1-goals-and-hard-constraints) | always (short) |
| 2 | [Repository layout](#2-repository-layout) | look for a file |
| 3 | [Build and runtime](#3-build-and-runtime) | add a file, touch the build, CSP, the test hook |
| 4 | [Workbook format and domain rules](#4-workbook-format-and-domain-rules) | touch anything that reads or writes workbook content |
| 5 | [XLSX reader](#5-xlsx-reader-02-xlsxjs) | have a file that does not open or reads wrong |
| 6 | [Domain model and checks](#6-domain-model-and-checks-04-modeljs) | change how objects are built, linked or checked |
| 7 | [Configuration](#7-configuration-03-configjs) | change scales, thresholds, allowed values, issue texts |
| 8 | [UI architecture](#8-ui-architecture-01-05-08) | change shared UI pieces, routing, state, side panel |
| 9 | [Views](#9-views-06-07-07x) | change a specific screen |
| 10 | [Write mode, baselines and change logs](#10-write-mode-baselines-and-change-logs-07w-writejs) | touch anything that writes to disk |
| 11 | [Editing the workbook](#11-editing-the-workbook-07z-editjs) | add/change an editable field or an “Add …” action |
| 12 | [History](#12-history-07x-historyjs) | change how logs/baselines are shown or compared |
| 13 | [Export to Excel](#13-export-to-excel-07y-exportjs) | change exported sheets/columns |
| 14 | [Security and privacy](#14-security-and-privacy) | add any I/O, HTML rendering, storage |
| 15 | [Testing](#15-testing) | always before finishing |
| 16 | [Decision log](#16-decision-log) | wonder “why is it done like this?” |
| 17 | [Known limitations and open points](#17-known-limitations-and-open-points) | plan a larger change |
| 18 | [Recipes](#18-recipes) | do a common change step by step |

## 0. Routing table

| Task | Read |
|---|---|
| New/changed format or consistency check | §4, §6, §7, §15, recipe 18.1 |
| New column in a sheet (read) | §4, §6, recipe 18.2 |
| New editable field / new “Add …” action | §4, §10, §11, §15, recipe 18.3 |
| New view or change a view | §8, §9, recipe 18.4 |
| Matrix, colors, thresholds, scale values | §7, §9 |
| Connections view (focus, hover, clicks) | §9.8 |
| Linker (two detail windows, link status, Link button, column filters) | §8, §9.11, §9.12, §11 |
| MiniLisa search (models folder, index, BM25 / cosine, restriction) | §3, §9.12, §9.13, §14, recipe 18.5 |
| Workspaces (saved access to the workbook and the models folder) | §9.14, §14 |
| Requirements workbook (reading, `req` objects, Linker / Connections column, its index) | §4.1, §6, §9.8, §9.12, §9.13, §16 D32 |
| Connections search (logical search, content filters, library, Dominance) | §9.8, §9.11, §14, recipe 18.6 |
| Connections → Linker (Linker icon of a column, Connections filters) | §9.8, §9.11, §9.12, §16 D36 |
| Baselines, logs, History | §10, §12 |
| Export | §13 |
| Workbook does not open / wrong values | §5, §4 |
| Anything touching disk, network or HTML injection | §14 first, then §10 |
| Build, CSP, icon, single-file output | §3 |
| Use a third-party library / external code | §1, §3, §14, recipe 18.5 |

## 1. Goals and hard constraints

- **Local only.** No network at runtime, no CDN, no web fonts loaded from URLs. Enforced by the CSP (§3) and tests
  S1/S3. **Third-party libraries and external code are allowed** if they are vendored in `src/vendor/` and inlined into
  the built HTML, so it keeps working 100 % offline (recipe 18.5). Vendored today: the MiniLisa search algorithms and
  Transformers.js with ONNX Runtime Web (D26). The only CSP addition is `'wasm-unsafe-eval'` (the embedded script may
  compile WebAssembly); the engine binary and the model are read from the user’s models folder, only with the pinned
  SHA-256 (§14).
- **Single HTML file** for users (`dist/risk-register-explorer.html`); sources stay modular in `src/`.
- **Excel stays the database.** The app interprets it; it does not replace it.
- **Nothing is modified by mistake.** The workbook is never written in read-only mode; every disk write goes through
  one guarded function family into `Risk Explorer save data/` of a folder the user picks, the only deletion is the
  search index (§10); workbook edits are verified cell by cell (§11). Browser storage holds only the theme (localStorage)
  and the workspaces the user saves explicitly (IndexedDB: names + read access to the workbook and the models folder, D27).
- **English UI.** (The project owner communicates in Spanish; code, UI and docs are English.)
- **Single user** on the workbook (no concurrent Excel co-authoring while the app writes).
- Target browsers: current Edge/Chrome (write mode, the models folder and workspaces need the File System Access API);
  Firefox read-only, without MiniLisa’s meaning-based search and without workspaces.

## 2. Repository layout

```
build.mjs                  concatenates src/ into dist/ (no dependencies)
src/index.template.html    page skeleton + CSP with hash placeholders
src/styles.css             all styles (light/dark via CSS variables)
src/vendor/                third-party code (*.js / *.css), inlined before the app; registry + licenses/ in its README.md
tools/vendor-minilisa.mjs  rebuilds the vendored MiniLisa algorithms and Transformers.js bundle from exact versions
src/js/01-util.js          DOM builder h(), icons, string/number helpers, fuzzy matching
src/js/02-xlsx.js          minimal read-only XLSX/ZIP reader
src/js/03-config.js        scales, bands, categories, BSI threat catalogue, issue catalogue
src/js/04-model.js         buildModel(): sheets -> linked objects + all checks
src/js/04r-reqs.js         the optional requirements workbook: buildReqModel() (sheets “HENSOLDT Secure SW req. …”), RQ, attachReqs()
src/js/05-ui-core.js       shared UI: chips, pills, badges, object cards, detail renderers, side panel, filters
src/js/05l-lisa.js         MiniLisa search engine: index of all objects, BM25 + cosine, models folder (pinned SHA-256)
src/js/05q-query.js        search language of Connections: expression trees, parser/printer, content filters, library, evaluation
src/js/06-views-a.js       views: overview, risk matrix, risks, threats
src/js/07-views-b.js       views: mitigations, assumptions, components, connections, issues
src/js/07c-search.js       search UI of Connections: search field + autocomplete, focus bar, library panel, filter builder,
                           “Send to the Linker” dialog of a column / edit dialog of a Connections filter (connDialog)
src/js/07l-linker.js       Linker view (in development): two columns (filter, then MiniLisa), a details window on each side
src/js/07s-workspaces.js   workspaces: saved read access to the workbook and the models folder (IndexedDB), wsPanel()
src/js/07t-settings.js     Settings page: the MiniLisa card (models folder, saved index; lisaCard) and the workspaces
src/js/07w-write.js        every disk write / delete: “Risk Explorer save data”, safeWrite, safeDelete, baselines, change logs, snapshot/diff
src/js/07x-history.js      History view and per-object change history
src/js/07y-export.js       Export to Excel (own XLSX writer)
src/js/07z-edit.js         editing the workbook (change sets, XML patching, verification, forms)
src/js/08-main.js          app shell: file opening, navigation, search, dialogs, theme, start-up
assets/                    icon (svg/png/ico); embedded into the HTML by build.mjs
sample/make_sample.py      generates the fictional sample workbook (with deliberate mistakes)
sample/make_requirements.py generates the fictional requirements workbook (mistakes included; --json = what must be read)
tests/                     run.cjs (Playwright suite), TEST_PLAN.md, xlsx_diff.py, make_fixtures.py, fixtures/,
                           make_model_fixture.py (fictional tiny model in fixtures/models/), .cache/ (engine from npm, git-ignored)
dist/                      built single file (committed for users)
```

## 3. Build and runtime

- `node build.mjs` reads every `src/js/*.js` **in alphabetical order**, concatenates them into one
  `(() => { "use strict"; … })()` and inlines it with `styles.css` into `index.template.html`.
  Consequences: all files share one scope (top-level `const`/`function` are visible to later files); **the file name
  decides load order** (`04-model` < `04r-reqs` < `05-ui-core` < `05l-lisa` < `05q-query` < `06`, `07-views-b` < `07c-search` < `07l-linker` < `07s-workspaces` < `07t-settings` < `07w` < `07x` < `07y` < `07z` < `08`). Top-level code that runs immediately
  may only use what earlier files defined; functions may reference later files because they run after start-up.
- Before the app, `build.mjs` inlines **`src/vendor/*.js`** (alphabetical, classic-script scope, each ends with `;`;
  `</script` is escaped) and **`src/vendor/*.css`**. Vendor scripts run first and expose their API on `globalThis`;
  the app (inside its IIFE) uses them as globals.
- The CSP in the template is filled with the **SHA-256 of the exact script and style**:
  `default-src 'none'; script-src 'sha256-…' 'wasm-unsafe-eval'; style-src 'sha256-…'; img-src data:; connect-src 'none'; …`.
  `'wasm-unsafe-eval'` only lets the pinned script compile WebAssembly (the ONNX Runtime engine of MiniLisa, D26); it does
  not allow JavaScript eval. Never add `unsafe-inline`, `unsafe-eval`, `blob:`, external URLs or `<link href>` other
  than `data:` (test S3). The CSP also stops the library defaults: Transformers.js points ONNX Runtime at a CDN unless
  `wasmPaths` is cleared (`lisaLoadDir` does), and such a load is refused by the browser.
- The icon is embedded as `data:` URIs (`assets/icon.svg`, `icon-32.png`, `icon-256.png`).
- `node build.mjs --test` writes `dist/risk-register-explorer.test.html` that additionally exposes
  `window.__rre = { state(), write, hist, safeWrite, snapshot, diffSnapshots, EXPORTS, edit, Q, L, W, R }` (`Q` = parser, printer,
  evaluation and library of the search, §9.11; `L` = MiniLisa and the Linker column filter; `W` = workspaces; `R` = the
  requirements workbook, `RQ` and `buildReqModel`) and adds the
  SHA-256 of the fictional test model (`tests/fixtures/models`) to `MODEL_SHA256`. It is used only by
  tests, deleted after the run, and git-ignored. The shipped file has no hook.
- Start-up (`08-main.js`, last lines): `initTheme()`, `initTooltip()`, `initFileHandling()`, `renderApp()`.

## 4. Workbook format and domain rules

Sheets are recognised by **header names** (`findHeader`, first 60 rows), not by position or sheet name (the name only
breaks ties). Column lookup uses case-insensitive, whitespace-normalised header text; several headers match by prefix
(`Frequency…`/`Effects…`/`Risk index…`, with or without `after`). See §17 for the risk of look-alike headers.

| Sheet (role) | Key rules |
|---|---|
| **Risk analysis** (“Risik analysis Alpha”) | One row per risk. Threat ID `T.BSI.<n>` and Threat `G 0.<n> <name>` may be **merged** across the risk rows of a threat (the reader fills merged cells). Risk ID `<letters>.<letters>.<n>`. **Threat relevance**: one value **per risk** (not per threat): not relevant = the words “not relevant” anywhere, any case (`relevanceOf`). Core values: comma list of Confidentiality/Integrity/Availability. Related assumptions: lines starting with `A.<n>`. Frequency/Effects: fixed lists (§7). **RMI ID**: the RMI IDs of the risk’s mitigation items, one per line. **Risk treatment option**: a formula that shows the texts of those IDs — **not read**, only checked to be a formula. |
| **Architecture Assumptions** | One row per assumption, ID `A.<n>`. “Linked risks” is usually empty: links are **derived** from the risks’ “Related assumptions”. |
| **Risk Mitigation Groups** | One row per group (RMG). **RMI ID**: the RMI IDs of the items in the group, one per line. **Content**: a formula that shows their texts — **not read**, only checked to be a formula. |
| **Risk mitigations individual** | **Master list of mitigation items (RMI)** and the **only place that holds their text**: RMI ID + Mitigation item; Extended Description, Comment, Responsible. “Groups” and “Assigned” are formulas generated from the group sheet — **not read and not checked**. **Removed**: empty / no = active, yes = removed (any case), other = `F_VALUE` and active. |

### 4.1 Requirements workbook (optional second file, `04r-reqs.js`)

Opened separately (“Requirements…”, `loadReqFile`), read only, kept in `RQ = { file, handle, hash, model }`.
- **Sheets**: only those whose name (whitespace-normalised, any case) **starts with `REQ_PREFIX` = “HENSOLDT Secure SW
  req.” and has something after it** (`isReqSheet`); the sheet called exactly the prefix and every other sheet are
  ignored. A workbook without such a sheet is refused (the open requirements stay).
- **Header row** by names (`findHeader` with ID, Title, Description; normally row 3 from B3). Columns (`REQ_COLS`): `ID`,
  `Title`, `Description`, `Requirement standard origin`, `… origin ID`, `Requirement origin priority`, `… modal verb` by
  exact name; `<word> Main Category`, `<word> Sub-category`, `<word> Group`, `<word> Implementation Priority (mil.)` /
  `(civ.)` by the end of the name — the first word is unknown and not needed. A missing column is `F_STRUCT` (the sheet
  is still read), a sheet without header row `F_STRUCT` (not read).
- **Rows**: every row with an ID, a title or a description is one requirement (`req`); rows with other notes only are
  skipped. Checks: no ID `F_MISSING_ID`, an ID twice in the workbook (any sheets) `C_DUP_ID` (the second one gets the key
  `ID#sheet!row`), no title `W_MISSING`. The ID format is not checked (unknown). Findings carry `book` (the file name),
  shown before the sheet in Errors & warnings and in the export.
- **Links**: requirements will be linked **n:n with mitigation items**; the workbook has no link column yet, so
  `req.rmis`, `req.risks` and `rmi.reqs` are empty (D32).

Core domain rules (implemented in §6):
- **Risk index = frequency value × effects value** (rarely 2, medium 3, frequently 6, very frequently 7;
  negligible 1, limited 3, considerable 5, threatening the existence 7). Bands: ≤10 low, 11–20 medium, >20 high.
- **Accepted risks** without an after-treatment assessment keep their initial position/index in “after” views
  (`risk.assumedAfter`, `risk.residual`).
- **Mitigation items are identified by RMI ID.** Risks and groups refer to master-list items through their “RMI ID”
  cells; the text always comes from the master list. An ID that is not in the master list is `C_RMI_UNKNOWN` (once per
  use). A line that is not exactly one ID (several IDs on one line, other spelling, text after the ID) is `F_RMI_REF`
  and is read as the intended ID where it can be recognised.
- **Item → group link = the group’s “RMI ID” cell lists the item’s ID.** An item used by a risk but listed by no group
  is `C_NOT_IN_GROUP` (error); an item linked to no risk is `W_UNUSED_RMI` (warning), also when a group lists it.
- **Components** come from “Affected component” (split on `;`/line breaks; on commas only if every part is a known
  single name).

## 5. XLSX reader (`02-xlsx.js`)

- Own ZIP reader (central directory, ZIP64, stored/deflate via the browser’s `DecompressionStream`) and XML via
  `DOMParser`. Reads shared strings, inline strings, rich-text runs (phonetic runs skipped), `_xHHHH_` escapes,
  CR/LF → `\n`, booleans, cached formula results, merged ranges (filled with the top-left value).
- Returns `{ sheets: [{ name, path, hidden, rows[r][c], merges, formulas, uncached, formulasWithoutValue }], zip, wbPath }`.
  `rows` holds the stored (cached) result of formula cells; `formulas` is the Set of `"r:c"` of every formula cell
  (used by `W_NOT_FORMULA`); `uncached` lists formula cells without a stored result (no `<v>`, or an empty numeric
  `<v/>` as written by openpyxl). `W_UNCACHED` counts only those in columns the model reads.
  `zip.list()` / `zip.raw()` expose entries and compressed bytes so §11 can rebuild the archive byte-for-byte.
- Detects OLE files (legacy `.xls`, password/label-encrypted) and non-ZIP input with explicit messages.
- **Why own reader:** written when libraries were not allowed; the subset needed is small and it gives byte-level
  control needed by the editor (§11). Replacing it with a vendored library is possible but must keep `zip.list()` /
  `zip.raw()` and the verification of §11.

## 6. Domain model and checks (`04-model.js`)

`buildModel(wb, fileInfo)` → `M` with:
`assumptions, threats, risks, rmis, groups, components, issues`, maps `M.by.<type>` (keyed by ID; RMIs by `m.key`),
`sheetReport`, `sheetNames`, `sheetObj` (raw sheets by role), `cols` (column index per field and role),
`lastRow` (per role, for appending), `wb`, `stats`, and `reqs` / `by.req` (empty until `attachReqs`).

**Requirements** (§4.1) are built by `buildReqModel(wb, fileInfo)` → `{ file, reqs, by, issues, sheetReport, found, read }`
and put into the current model by `attachReqs()` after every `buildModel` and every requirements load / close:
`M.reqs`, `M.by.req`, `M.issues = M.ownIssues + their findings` (numbered after the workbook's), `M.stats.cats`; it also
clears the name and filter caches of the search. The same `req` objects survive reading the risk workbook again (they
link nothing). `req`: `id, key, title, description, mainCategory, subCategory, reqGroup, prioMil, prioCiv, stdOrigin,
stdOriginId, originPriority, modalVerb, topic` (sheet name after the prefix), `sheet, row, seq` (workbook order), `book`,
`rmis[], risks[]` (empty). In the search dimensions (`qRiskDims`) a risk reaches requirements through its items
(`rmi.reqs`); requirements without visible risks are anchors of their own (`flowAnchors`).

Order inside `buildModel` (matters for cross-references):
1. locate sheets and columns; 2. groups (IDs and raw “RMI ID” only); 3. assumptions; 4. RMI master list (by ID, text
duplicates `W_DUP_TEXT`), then risks (threats are created on the fly per Threat ID; each ID of the risk’s “RMI ID” cell
becomes an occurrence `occ` linked to an RMI via `readRmiRefs`); 5. components; 6. risks ↔ assumptions; 7. group “RMI
ID” cells → items (`readRmiRefs`); 8. item ↔ group/risk links by ID, item checks (`C_NOT_IN_GROUP`, `W_UNUSED_RMI`,
`W_MULTI_GROUP`, only for master-list items), derived `g.rmis`, `g.risks`, `risk.groups`; `W_UNCACHED`.
Removed items (`m.removed`): `M.rmis` holds the **active** items only, `M.allRmis` also the removed ones (used only by
the Mitigations items tab, its export and `snapshot`; `M.by.rmi` holds all so findings can open them). A reference to a
removed item is not linked: it goes to `owner.removedRefs` and raises `C_RMI_REMOVED`; removed items get no usage or text
checks (`C_DUP_ID` still applies).
`readRmiRefs` is the single reader of “RMI ID” cells (tolerant parsing, `F_RMI_REF`, `C_RMI_UNKNOWN`, `W_DUP_LINE`);
`checkFormula` emits `W_NOT_FORMULA` when “Risk treatment option” / “Content” is not a formula.

Object shapes (main fields): every object has `type, id, issues[]`, and `sheet,row` when it maps to a row.
- `risk`: `threat, description, components[], coreValues[], assumptions[], freq/effect/freqAfter/effectAfter` (config
  items), `…Raw` strings (incl. `rmiRaw`, `relevanceRaw`), `notRelevant`, `index, indexAfter, residual, assumedAfter, category, items[occ], groups[]`.
- `occ` (one ID in a risk’s “RMI ID” cell): `risk, rmi, line, raw, text (= rmi.text), groups (= rmi.groups)`;
  group `item` (one ID in a group’s “RMI ID” cell): `group, rmi, line, raw, text`.
- `rmi`: `id`, `key` (unique; `?<id>` for unknown IDs), `base` (row in the master list; false = referenced ID that is not
  there, no text), `text, occ[], listed[], groups[], risks[]`, master fields `extDescription, comment, responsible`.
  UI shows the text through `rmiText(m)`.
- `threat`: `id, name, title, num, risks[]` (no relevance: it belongs to the risks); `group`: `id, name, treatment, rmiRaw, items[], rmis[], risks[]`;
  `assumption`: `id, title, …, risks[], components[]`; `component`: `name, risks[], assumptions[]`.

`onlyNotRelevant(o)`: a not-relevant risk, or an object whose risks are all not relevant (false without risks). It is
the single rule behind every “Hide not relevant” filter, the blank BSI tiles and the automatic switch-off (§9).

**Issue system.** `addIssue(code, msg, {sheet,row,col,line,excerpt,hint,on:[objects]})`. The code’s category
(`format` / `consistency` / `warning`), title and explanation live in `ISSUE_TYPES` (§7). `on` attaches the issue to
objects; the UI shows per-object badges and the Errors view groups them. Every issue must point to a sheet/cell/line
so it can be fixed in Excel.

**Why:** one pass builds a fully linked in-memory graph so every view is a cheap read; Excel’s “one cell, many
items” is normalised into objects (decision D3).

## 7. Configuration (`03-config.js`)

`CFG.freq`, `CFG.effect` (keys, labels, values, regex for accepted spellings incl. the workbook typo “threatining”),
`CFG.bands` (thresholds), `CFG.categories` (A–D treatment options), `CFG.coreValues`, `CFG.patterns` (ID formats),
`BSI_THREATS` (47 elementary threats with C/I/A from BSI 200-3 Table 1), `ISSUE_CATS`, `ISSUE_TYPES`.
Change values here, never hard-code them in views. Issue codes are referenced by tests (F2), keep them stable.

## 8. UI architecture (01, 05, 08)

- **No framework.** `h('tag.class', {props}, …children)` builds DOM; children are always text nodes
  (`textContent`), never HTML strings (§14). `svg()` for SVG, `icon(name)` from the `ICONS` path table.
  Use `add()/fill()` helpers (they flatten arrays and skip null) instead of `el.append()` with arrays.
- **State**: global `M` (model) and `state` (`file, handle, hash, view, drawer stack, expanded cards, ui.<view>
  filters`). Views keep their filter state in `state.ui.<view>` so it survives navigation. The Connections search is
  `state.ui.flow.focus` (an expression tree or null, §9.11); the library of content filters and saved searches is the
  global `searchLib` (in memory only). The optional requirements workbook is the global `RQ` (§4.1); after reading
  either workbook `remapUi()` (08-main.js) remaps the searches and the Linker windows by type and ID.
- **Routing**: `location.hash` `#/<view>` → `showView()` renders `VIEWS[key]()` into `<main>`, then appends the
  view’s **Add** button (§11) and **Export** button (§13) to the view header.
- **Side panel** (`openObj(o)`, `renderDrawer`): stack with back button; content from `DETAIL[type]`; plus Edit
  buttons (§11) and Change history (§12). `objCard` = expandable card used by list views.
- **Opener**: `chip`, `itemButton` and `riskRow` take `opener()` when they are created — `openObj` (side panel) by default,
  or the function set with `withOpener(fn, render)` while `render` runs (used by the Linker windows; `riskList`
  keeps it for its “Show all” rows).
- Tooltips (the “black explanation box”): any element with `data-tip` (`tip:` prop), shown after 0.5 s of rest (`TIP_DELAY`), at once on keyboard focus, never inside `.fnode` / `.lk-row` (`TIP_NONE`, D33). Theme: `data-theme` on `<html>`; colours as CSS variables in
  `styles.css` (palette validated for colour-vision deficiency; status colours always with icon + label).

## 9. Views (06, 07, 07x)

Each `VIEWS.<key>` returns a fresh element; heavy views redraw only their body on filter changes.
1. **overview** – KPIs, profile bars, count matrices, top residual risks, treatment/core-value bars, quality tiles.
2. **matrix** – 4×4 grid; cells list risks or threats; before / after / side by side / movement (SVG arrows).
3. **risks** – filterable, groupable list of risk cards. 4. **threats** – 47-tile BSI coverage + threat cards.
5. **mitigations** – groups (reach bars, cards) and all items. 6. **assumptions**. 7. **components** – heat map.
8. **connections** – columns of object types, links derived through risks, SVG curves.
   Focus = the **search**, an expression tree (`state.ui.flow.focus`, §9.11), evaluated from the risks or — with
   **Dominance** on — from the dominant column chosen with the crown (`state.ui.flow.dom`, §9.11). A plain click adds the object with AND;
   a Ctrl/Cmd+click batch (applied on key release) adds one OR term per object type. The search can also be typed
   (search field with autocompletion) and combined with content filters and saved searches (§9.11). `FLOW_ORDER` ends
   with **`req`, right of the groups** (owner, D32), although requirements will link to items: edges between neighbouring
   columns are drawn per risk, so group → requirement edges come through risks (none today: no links). Without a
   requirements workbook the column says so and offers “Open requirements…”. Every change goes
   through `setFocus(expr, {cols, refocus})` inside the view. Every column header ends with a **Linker icon**
   (`#flow-lk-<type>`, disabled when the column is empty): it opens `connDialog` to send what the column shows to a
   Linker column as a Connections filter (§9.11, §9.12; D36). Hover highlights only objects linked through the
   hovered object’s own risks (as far as the search shows them for each risk). Single click is delayed 280 ms; a double
   click (also a slow one on the same spot within 650 ms) opens details and never changes the focus (`clickTimer`,
   `lastClick`, `flowUndo`).
9. **history** (§12). 10. **issues** – findings grouped by check / object / sheet & row.
11. **Search in Connections** (`05q-query.js` logic, `07c-search.js` UI).
   - *Expression tree* (immutable): `{k:'obj', o}` | `{k:'ref', name}` (library entry, written `@name`) | `{k:'not', a}` |
     `{k:'and'|'or', c:[…]}`; `exprSimplify` flattens same-operator children, drops single-child nodes and double NOT.
   - *Language* (`qParse` / `exprToText`): IDs or component names (quoted when they have spaces; an unquoted run of
     words that is a known name is accepted), `AND`/`&`, `OR`/`|`, `NOT`/`!`, brackets, `@name`, `type:ID` only when two
     types share an ID. **AND binds before OR.** Errors carry the position (`{msg, s, e}`) and a “did you mean”.
   - *Semantics* (`evalFocus`): the view is built from **anchors** = every visible risk with the objects it links, plus
     objects no visible risk links (unused items with their groups, empty groups, components/assumptions without
     visible risks) — without a search the anchors are exactly what the view showed before. Every term asks whether an
     anchor is linked to the object (a content filter: to any object it finds); AND / OR / NOT combine the answers per
     anchor, so `A AND B` (same type) = risks linked to both. For display the search is put in disjunctive normal form
     (`qDnf`, at most 512 conjunctions, otherwise no column restriction): for every satisfied conjunction each column
     keeps only the objects the conjunction names positively (`qRestrict`; groups narrow the items to those in the
     groups, the groups column follows the items shown). Edges are drawn per conjunction, weight = number of risks.
   - *Dominance* (`state.ui.flow.dom`: null = off, else the dominant type; D24): the search is evaluated **from one column**.
     Off = the anchors above, unchanged. On (`evalFocus(ast, baseRisks, dom)`): the anchors are only the objects of the
     dominant column (`domAnchors`; hidden like the column hides them — not-relevant risks, threats whose risks are all
     hidden; threats without risks are shown) and `d` is what each one links through its visible risks, items ↔ groups
     by membership; `d[dom]` = the object itself, so `A AND B` of the dominant type never holds. For each satisfied
     conjunction `qRestrictDom` returns one view per **witness risk** — the object’s risks that link every object the
     conjunction names outside its own column and its item ↔ group membership; if none does, those that link at least
     one; if it names nothing there, all its risks (a dominant group with named items reaches its risks only through
     them) — plus the object itself with its items / groups; named columns keep only the named objects (`qRestrict` per
     risk). Objects of the other columns appear only through these views. The view takes every view with one risk as a
     path through that risk (`showOf`, hover, edges; weight = distinct risks). UI: the **Dominance** toggle above
     *Columns* (`#flow-dom`); with it on, a crown (`.crown`) above every active column, yellow = dominant, one at a time;
     the leftmost active column at switch-on and when the dominant column is switched off (`domFix`); a crown in the
     dominant column’s header. The editor counts objects of the dominant column (`api.evalFocus`, `api.dom`); the
     Connections export states `dominance = …`. Library entries do not store a crown (the current one applies).
   - *Focus bar* (`flowFocusBar`): the tree as chips; every “and” / “or” is a button that flips **that** operator and
     regroups the node with AND before OR (`exprToggleOp`: “A and B and C” → “(A and B) or C”); nested nodes are drawn
     as bracketed boxes; ¬ negates a chip, the red “not” removes the negation, × removes the chip.
   - *Layout*: the view header holds, on the right from top to bottom, Export to Excel, “Hide not relevant”, “Content
     filter” + “Filters & saved searches” (`flowToolButtons`) and the **compact search box** (`flowSearchMini`); the
     **Dominance** toggle and, below it, the Columns selector (crowns above it when Dominance is on) sit under the description. The box shows the current search as one line of text — also when it
     was built by clicks — cut with “…” when it does not fit (full text in its tooltip).
   - *Search editor* (`flowSearchRow`, open while `ui.qOpen`): a click on the box opens the large editor **below the
     “Focused on” bar**, focused with the caret at the end. Live validation (“reads as …”, number of matching risks);
     suggestions for the word at the caret (objects by ID/name, then by title; `@` lists the library; AND/OR/NOT where
     they fit); ↑ ↓ Enter/Tab; Enter applies and closes it; applying switches on the columns of the types the search asks
     for (`exprTypes`). Esc or × closes it without applying; leaving it closes it unless it holds unapplied text
     (`ui.draft`).
   - *Content filters* (`FILTER_FIELDS`, `filterMatcher`, `filterSet`): one condition on one attribute of one object
     type — contains / does not contain a word or phrase (case-insensitive, optional whole word) / is empty / is not empty.
     An attribute with `choices` (the requirements’ Main category and Sub-category, D34) also offers **is one of** / **is not one of** a set
     of chosen values (`values`; any case, `qChoices` = the fixed list, then the workbook’s other values).
     Every type has “Any attribute” (own attributes, not links) and **Errors** / **Warnings** (title, message, cell text and
     check code of its findings). Built by clicks in `filterDialog`: object type tiles → generic card of the type (every
     attribute with an example value and how many objects have one) → condition with a live preview (count + snippets).
   - *Library* (`searchLib.items`: filters and saved searches, unique names, `@name`): in memory while the tab is open
     (kept when a workbook is reloaded or another one is opened); **Download library** = JSON file via a `blob:` download,
     **Load library…** = a file input, every entry validated (`libItemFrom`), same name = replaced. Renaming a filter
     rewrites `@old` in saved searches and in the focus (`qRenameRef`); a filter used by a saved search cannot be
     deleted; a saved search cannot refer to itself (checked when saving and when evaluating).
   - After reading a workbook again the focus is remapped by type and ID (`exprRemap`); missing objects are dropped.
   - *Connections filters* (library kind `conn`, D36): `{kind: 'conn', name, type, expr, dom, hideNR}` = the objects of
     type `type` that the Connections column of that type shows for the search `expr` (text, `''` = no search), with
     Dominance `dom` and “Hide not relevant” `hideNR`. Only the definition is kept; `connSet(it)` computes the set at
     every use, exactly as the view does (`evalFocus(ast, connBase(hideNR), dom)`, union of `show[type]` over the hits).
     In `qCore` it is a set term of its type like a content filter (so it works in Connections searches, saved searches
     and Linker column filters of its type); `matched` marks its objects as found by a filter. Loops (a filter whose
     search uses itself, directly or through other entries) are refused: `qCore` and `evalFocus` carry the stack of the
     entries being evaluated. Made by `connDialog(null, def, api, true)` from the Linker icon of a column: it shows the
     definition and the live count / first objects, proposes a free name (`connAutoName`: `<type>-of-<search>`), reuses an
     entry with the same definition (a new name renames it), and **Left column** / **Right column** call `lkSend` (§9.12),
     **Save only** only keeps it. Edited from the library or the focus bar with `connDialog(prev, null, api, false)`
     (name, column, search, Dominance, Hide not relevant, live count). Listed in the library panel in its own section
     (*Connections filters*, `#…lib-conn`, count computed now); renames and deletion follow the rules of the other entries
     (`libPut` rewrites `@old` in saved searches and Connections filters, `libUsers` blocks deleting a used entry);
     loading a library file validates it field by field (`libItemFrom`: known type, Dominance null or a known type,
     boolean `hideNR`). Helpers shared by all kinds: `libDesc`, `libKind`, `libIcon`, `libCount`, `libEdit`.

12. **linker** – **Linker, in development** (`07l-linker.js`, state `state.ui.linker`; D25, D35). The title and the
   navigation are tagged “in development” (no banner); a line next to the title gives the MiniLisa status
   (`lisaStatusText`, link to Settings). **Layout** (D35): one panel per column at the top, side by side over the full
   width (`.lk-find`: type selector, filter tools, focus bar, search editor, library, MiniLisa row); a chevron folds a
   panel to one summary line (`ui.fold[side]`, the filter still applies); the library opens inside the panel of its
   column, compact (`api.compact`: the note in a tooltip, lists of at most 168 px that scroll), one at a time; then the
   link bar; then `[left details | handle | left list | right list | handle | right details]` (`.lk-main`). The
   handles (`.lk-resize`, role separator) set the width of their details window by dragging or with ← → (24 px),
   260–980 px, kept in `ui.detW` while the tab is open; hidden without a window. The windows follow the scroll of the
   lists (CSS only): `.lk-det` is `position: sticky; top: 8px` inside `.lk-det-host`, which stretches to the height of
   `.lk-main` (`align-self: stretch`; without it the host is as tall as the window and sticky never moves), and its
   `max-height` (100vh − top bar 54 − 8 − bottom padding of the view 60 = `calc(100vh - 122px)`) keeps it whole even at
   the end of the lists; under 1000 px it is static. Two columns, each with an object-type selector (default: risks left, mitigation items right) and the list of
   the objects of that type (removed items excluded, not-relevant risks marked), found in two optional steps:
   **1. filter** — a search of the column’s own type, made of the Connections pieces (`flowSearchMini`, `flowSearchRow`,
   `flowFocusBar`, `flowLibrary`, `filterDialog`) with the column’s own `ui` (`flt[side]`) and an `api` (IDs `lk-L-…` /
   `lk-R-…`, `type()`, `check`, `usable`, §9.11); **2. MiniLisa** (§9.13) — words, a question or “Similar to” the object
   open in the other window, searched only among the objects the filter keeps, listed by relevance (#rank, W = words,
   M = meaning). A click in the left list opens the object in the **left details window** (left of the lists), in the right list in the **right window** (right of the lists); both can
   be open at once, the global side panel stays closed. The object open in a window is outlined in its list (`.lk-row.on`
   = `.fnode.focus`, outline only), and every object of the other list linked to it gets `.hl`, the same rule as the
   linked objects of a hovered object in Connections (shared CSS; linked = `lkRelation(…).linked`, the links of the
   Connections hover: through risks, items ↔ groups by membership; not-relevant risks count, there is no filter here). Each window is a stack (back / close); links inside it
   (chips, item buttons, risk rows) open in the same window because the window renders `detailBody` inside
   `withOpener(fn, …)` (§8). The bar above shows the two open objects and how they are linked in the workbook
   (`lkRelation`: risk–item by the risk’s “RMI ID” cell with its line, item–group by the group’s “RMI ID” cell,
   requirement–item by `req.rmis` (none yet: “Not linked … no links to mitigation items yet”),
   risk–assumption, risk–component, risk–threat, risk–group through items; every other pair through shared risks; same
   type = compare). **Link** has `aria-disabled` and only shows why it does not work: it calls no write function and
   changes nothing (test F24). **Hide not relevant** (`ui.hideNR`, on by default, D31): as in Connections, not-relevant
   risks and threats whose risks are all not relevant leave the lists (`lkPool`), so the filters and MiniLisa only see
   the visible objects, and highlights ignore links through hidden risks (`lkRelation(a, b, vis)`); the windows and the
   bar still show the workbook as it is (test F28). After reading a workbook again the open objects, the filters and “Similar to” are
   remapped by type and ID. **Requirements** (`req`, D32) are one more column type (`LK_TYPES`), listed in workbook order;
   without a requirements workbook the column offers “Open requirements…”. **From Connections** (`lkSend(side, it)`,
   D36): a Connections filter sent from a Connections column sets the column's type to its type, replaces the column
   filter with `@name` and clears the MiniLisa query of the column, unfolds its panel and opens the Linker; if “Hide not
   relevant” of the Linker would hide some of its objects, it is switched off (`hideNRFlash`). A toast says how many
   objects the column lists. Only view state changes.
   - *Column filter* (`lkCheck`, `lkFilter`, `lkUsable`; D28): only objects, content filters, Connections filters and
     saved searches of the column’s type. An ID of another type (`RMI-003` in a risk column), or a filter / saved search of another type, is
     refused with a hint (“create a content filter: “Any attribute” contains RMI-003”); Apply and Enter do nothing. The
     filter builder skips the object step (`api.type`), the library panel (above the columns, one at a time) lists only
     usable entries and says how many are hidden; the library itself is the one of Connections (renames and deletions
     reach every search: `searchFocuses`). Changing the column type clears its filter. Evaluation: every term is a set of
     objects of the type, combined per object (`qBool` with `d = {[T]: [o]}`).
13. **MiniLisa** (`05l-lisa.js`; D26) — one index per workbook over every object (risks, items, groups, threats,
   assumptions, components, and the requirements of an open requirements workbook — rebuilt when either changes); text = the object’s own attributes (`fieldValues` of “Any attribute”). **Keywords**: BM25
   with prefix/infix matching and quoted phrases (`MiniLisa.KeywordIndex`, `applyPhrases`). **Meaning**: e5 vectors
   (mean of the token vectors, normalised; “passage: ” / “query: ” prefixes) and exact cosine (`MiniLisa.vectorSearch`).
   Both fused with Reciprocal Rank Fusion, at most `LISA_LIMIT` = 40 results, semantic hits more than 0.08 below the best
   one dropped (`MiniLisa.fuse`, MiniLisa’s defaults). **Restriction**: `lisaSearch(query, type, allowed)` builds a mask
   (type ∧ the column filter’s set, minus the “Similar to” object) and passes it to both scorers, which skip the other
   objects while scoring — never “rank everything, then filter” (test F26: the cosine list is exactly the considered
   objects in the independent order; a restricted search finds objects that filtering afterwards loses). BM25 statistics
   (IDF) stay those of the whole index. **Models folder** (`lisaPickFolder` → `showDirectoryPicker({mode: 'read'})`,
   `lisaLoadDir`): MiniLisa’s layout, files found by name up to 4 levels deep — `model_quantized.onnx`,
   `tokenizer.json`, `tokenizer_config.json`, `config.json`, `special_tokens_map.json`, and the engine
   `ort-wasm-simd-threaded.asyncify.wasm`; the `.mjs` next to it is never run (the engine JavaScript is inside the
   vendored bundle). Engine and model must match `ENGINE_SHA256` / `MODEL_SHA256` or the folder is **refused** with a
   message and nothing is loaded. Transformers.js gets its files through `env.fetch` answered from the folder
   (`new Response(file)`, no request), `allowRemoteModels`/caches off, one thread, no worker. Vectors are computed in
   batches after loading (progress in the MiniLisa card), one model call at a time (`lisa.queue`), again for every
   workbook. Status: off / checking / loading / indexing / ready / error (`lisa.listeners`).
   **Saved index** (D29; test F29): only when a folder was chosen for it (`saveRoot('index')`), also in read-only mode.
   One file per workbook, `<workbook>.<stamp>.rre-index.json` in `Risk Explorer save data`: `{format, version: 1, created,
   workbook: {name, sha256}, model: {name, sha256, dims}, objects: [{k: type:ID, h: SHA-256 of the embedded text,
   v: base64 Float32}]}`. `lisaEmbedAll` hashes every text, reads the newest valid index of the workbook made with the
   loaded model (`lisaReadIndex`; untrusted: format, version, model SHA-256, dimensions, size ≤ 64 MB and every vector
   are checked, else it is ignored), reuses the vector of every unchanged text, gives a changed object its previous
   vector (by type:ID) until the new one is computed, computes the rest, and then `lisaPersist` writes a new index unless
   the saved one is up to date (same workbook SHA-256, nothing computed) and deletes the older index files of the
   workbook with `safeDelete`; one that another program holds stays, is reported in the card and is deleted at a later
   save. The workbook SHA-256 in the index tells whether it is up to date. Only the newest index of a workbook is kept.
   **Per source** (`lisaSources`, D32): the risk workbook's index holds every object but the requirements; the
   requirements are saved in their own file `<requirements workbook>.<stamp>.rre-req-index.json` with the SHA-256 of the
   requirements workbook — read, reused, written and deleted the same way, independently (`lisa.computedBy[wb|req]`,
   `lisa.saved` / `lisa.savedReq`, published together after the older files were deleted). The different ending keeps
   the files of one workbook from ever matching the name pattern of the other.
14. **workspaces** (`07s-workspaces.js`; D27) — a workspace = `{ id, name, created, updated, workbook: {name, handle},
   reqs: {name, handle} | null, models: {name, handle} | null, save: {name, handle} | null }` (`reqs` = the requirements
   workbook, read; opening a workspace without it closes the open requirements; records saved before have no `reqs`) in IndexedDB `rre-workspaces` (store `workspaces`),
   nothing else; `save` = the folder chosen for the search index (§10). The database is
   created by the first Save only (listing checks `indexedDB.databases()` first); writes only in `wsWrite` (`wsPut`,
   `wsDel`; test S7). Save needs the browser’s access to the workbook (`state.handle`: opened with Open… or dropped;
   the file-input fallback has none). Open (`wsOpen`, on the welcome screen “Recent workspaces” or the Settings page)
   asks every permission in the same click — read for the workbook (required) and the models folder, read and write
   for the index folder through `reuseSaveFolder` (07w-write.js, the only other place that asks for write access) —,
   sets the index folder first, reads the workbook with `getFile()` → `loadFile`, then loads the models folder in the
   background, so the saved index is read and reused (test F27). A folder that is not allowed is reported and left out
   (click Open again); `state.ws` = the current one. The Settings page (07t-settings.js) holds the workspaces (`wsPanel`) under the MiniLisa card, which loads the models folder and chooses the index folder. Update (confirmation) replaces the two
   sources, Rename (unique names, any case), Delete (confirmation; the files are not touched). Chromium only.

**Hide removed** (`removedToggle`, `state.ui.mit.hideRemoved`, on by default) exists only in the Mitigations items tab:
it is the only place where removed items can appear (with its own search). Everywhere else they are absent because
views read `M.rmis`.

**Hide not relevant** (`nrToggle` in a `.nr-slot`, always the last control of the view, aligned right — in Connections
it is in the view header above the search tools; state
`state.ui.<view>.hideNR…`, on at start, kept while the tab is open): one
independent toggle in Risks (`risks.hideNR`), Threats (`threats.hideNR`, list only), Mitigations (`mit.hideNRg` groups
tab, `mit.hideNRi` items tab) and Connections (`flow.hideNR`: hides not-relevant risks and threats with only such risks;
every other column keeps its objects). Hidden = `onlyNotRelevant`; objects without risks are never hidden. The drawer’s
“Connections” button switches `flow.hideNR` off for such an object and sets `hideNRFlash` (one CSS highlight). A focus
that contains hidden objects shows an explanation with “Show not relevant” instead of an empty view. BSI tiles of
threats with only not-relevant risks are always “listed” (blank). Risk lists (`riskList`, RMI “Used in risks”) put
not-relevant risks last, marked (`nrTag`, `.rrow.nr`); group stat boxes show relevant values with the total in brackets
(`relevanceStats`).

## 10. Write mode, baselines, change logs and the saved search index (`07w-write.js`)

**Everything the tool writes is in one folder, `Risk Explorer save data/`, inside a folder the user picks** (the
workbook’s folder, the same repository; D29):

| Kind (`SAFE_KINDS`) | Where | When | Deletable |
|---|---|---|---|
| `baselines` | `Risk Explorer save data/baselines/` | write mode only (`write.dir`) | no |
| `change-logs` | `Risk Explorer save data/change-logs/` | write mode only | no |
| `index` | `Risk Explorer save data/<workbook>.<YYYY-MM-DD_HHMMSS-mmm>.rre-index.json`, and `….rre-req-index.json` for the requirements workbook | also read-only (`save.dir`, else `write.dir`) | **yes** (the only one) |
| `readme` | `Risk Explorer save data/README.txt` | with the first file written there, once | no |

Write mode (`write = { on, author, dir }`) is enabled with a name and a folder picked with `showDirectoryPicker`.
The folder for the index (`save = { dir }`) is picked with `chooseSaveFolder` (Settings, “Save the index…”), also
in read-only mode, after a warning that the index is as confidential as the original Excel files and must be kept in
the same repository; if the opened workbook (same SHA-256) is not in the chosen folder, a second confirmation is asked.
README.txt says what each file is and that the files are as confidential as the workbook; it is written once and never
rewritten (test F29).

**All disk writes go through `rawWrite()`, and only three guarded functions may call it** (enforced by test S2):
- `safeWrite(kind, name, data)` — new file of a listed kind only, in its place in `Risk Explorer save data`; name must
  match the kind’s generated pattern; never the workbook name; write-mode kinds only in write mode; **refuses existing
  files**; read-back hash check; leaves README.txt with the first write.
- `safeAppendLog(name, oldText, newObj)` — rewrites the current log only if the file is unchanged since read and the
  new content only **appends entries** (header and earlier entries must be identical).
- `writeWorkbookFile(handle, bytes)` — the workbook, only the opened handle, only if the file on disk still has the
  hash loaded (`state.hash`); restores the original bytes if the write fails.

**The only deletion is `safeDelete(kind, name)`** (D30, tests S1, F29): only kinds marked `deletable` — today only
`index` —, only a name of that kind, only a file directly in `Risk Explorer save data` (never a folder, the workbook, a
baseline, a log or README.txt); `removeEntry` is not recursive. It fails, changing nothing, when another program holds
the file. The only caller is `lisaPersist` (§9.13), after the newer index has been written.

**Baselines and logs** (paths relative to `Risk Explorer save data/`). *Create baseline* copies the workbook byte-for-byte to
`baselines/<YYYY-MM-DD_HHMMSS>_<workbook>.xlsx` (skipped if identical to the latest one) and **starts a new log**
`change-logs/<stamp>_<author>.json` (schema 2): header with author, time, hashes, previous baseline and the object-level
diff since it, plus `entries: []`. Every save from the editor appends `{type:'save', at, author, action, workbook
{sha256Before, sha256After}, cells[{sheet, cell, object, field, calculated, old, new}], summary, changes}` to the newest
log. A baseline never modifies an earlier log.
`snapshot(M)` / `diffSnapshots(a,b)` produce the object-level diff (risks, threats, assumptions, groups, master RMIs).
Risks and groups record their linked RMI IDs (`rmis`); added/removed IDs are logged as `linesAdded` / `linesRemoved`
and History shows them with the item’s current text.

## 11. Editing the workbook (`07z-edit.js`) — DEPRECATED

**Disabled in the UI** (owner decision 2026-11): `edit.enabled = false`, so `canEdit()` is false and no Edit / Add button
appears. The code below is kept until editing is rebuilt; the E tests switch it on in the test build only. Do not extend it.

Pipeline of every save:
1. **High-level edit → `ChangeSet`** (`editRisk`, `renameRmi`, `addRmi`, `editThreat`, `editAssumption`,
   `renameComponent`, `editGroup`, `addRisk`, `addAssumption`, `addGroup`). A change set holds cell writes
   (`set(sh,r,c,value,computed)`) and appended rows (`addRow`). Unchanged values are dropped. Merged-child cells and
   formula cells (unless “computed”) are refused.
2. **Preview** (`commit`): object, column header, cell, old → new, “calculated” marker. User confirms.
3. **Build** (`buildEdited`): parse only the touched sheet XMLs, patch cells (inline strings; style `s` kept), append
   rows copying the template row’s attributes and cell styles, shift template formulas for computed columns, extend
   conditional-formatting / data-validation / autofilter / table ranges that ended at the last row, set
   `fullCalcOnLoad` when formulas are involved. `rebuildZip` copies every untouched entry’s **compressed bytes as
   is**; only patched parts are re-deflated.
4. **Verify** (`verifyEdited`): re-read the new bytes and compare **every cell of every sheet** with the old workbook;
   only planned cells may differ; merges must be equal. Otherwise nothing is written.
5. **Write** (`writeWorkbookFile`, §10), **log** (`appendSaveLog`), **reload** the workbook and reopen the object.

Propagation rules (decided with the owner): the text of a mitigation item is written **only** in its master-list row
(risks and groups show it through their formulas; the save sets `cs.recalc` so `fullCalcOnLoad` makes Excel recalculate
on opening); assumption titles in “Related assumptions”; component names in risks and assumptions; threat names in every
row of the Threat ID (the threat form no longer has “Threat relevance”: it is edited per risk in the risk form). New values use the **spelling already used in the workbook** (`spelling()`); new rows go **after
the last row** of the table. Adding an item to a risk appends its RMI ID as a new line to the risk’s “RMI ID” cell and,
unless already there, to the chosen group’s (a group is required); a new item requires a new RMI ID and a text not used
by another item and gets a master-list row (ID + text). Text columns that are formulas (“Risk treatment option”,
“Content”, “Groups”, “Assigned”, Risk index…) are written as `{computed}` values in new rows: the formula of the row
above is copied and shifted (plain, shared and single-cell array formulas; the `cm` attribute of dynamic arrays is
kept).

UI entry points: `editButtons(o)` in the side panel, `ADDERS` per view (`addButton`). Forms: `formDialog(title,
fields, onSubmit)` where `onSubmit` returns a `ChangeSet` or throws a user-readable error.

## 12. History (`07x-history.js`)

Reads `Risk Explorer save data/baselines/` and `…/change-logs/` of write mode’s folder or of a folder picked for History
(read access is enough; picking `Risk Explorer save data` itself also works). Folders at the old place (directly in the
repository) are not read (owner: not in use).
Log files are flattened into `hist.logs` entries (baseline headers and every save). Tabs: *Change logs* and
*Compare baselines* (any two baselines or baseline vs current workbook, computed live with `diffSnapshots`).
`historySection(o)` adds an object’s change history to its side panel. Old schema-1 logs remain readable.

## 13. Export to Excel (`07y-export.js`)

`EXPORTS[view] = { label, run() → { filter, sheets: [{ name, cols: [[header, width]], rows }] } }`. `buildXlsx` writes
a minimal valid XLSX (inline strings, styles for header and Low/Medium/High fills, frozen header, autofilter) and
`zipFiles` stores it (CRC-32, no compression). Downloaded via a `blob:` link with `download` — no file-system API, so
it cannot touch the workbook or the repository folder. Every export adds an “About” sheet (source, time, filter).
Exports respect the current filters/focus of the view, including its “Hide not relevant” toggle (stated in “About”).
The Connections export states the search as text and the definition of every `@name` it uses.

## 14. Security and privacy

- No network: CSP + no fetch/XHR/WebSocket in our sources (test S1). Vendored code is not scanned by S1 but cannot reach
  the network because of the CSP; review it before adding (recipe 18.5). No `innerHTML`, `eval`, `new Function` (S1); cell text
  is rendered as text (test S5 with injection fixture).
- Disk writes only via §10 guards; the only deletion is `safeDelete` for the search index (`removeEntry` allowed by S1
  only there).
- The requirements workbook (§4.1) is read like the risk workbook: one file the user chooses, read only, never written.
  The requirements' search index (`.rre-req-index.json`) is kept in the same `Risk Explorer save data` folder and is as
  confidential as the requirements workbook (README.txt says so).
- Files on disk: only in `Risk Explorer save data/` of a folder the user picks (§10). The saved search index is
  derived from the workbook and is as confidential as it: the folder is chosen after a warning, should be the
  workbook’s own folder (checked by name and SHA-256), and README.txt says so. A saved index is read as untrusted data.
- WebAssembly: the CSP allows `'wasm-unsafe-eval'` only (S3), for ONNX Runtime. Its binary and the model come from a
  folder the user chooses, opened **read only**; both are accepted only with the pinned SHA-256 (`ENGINE_SHA256`,
  `MODEL_SHA256`) — any other file is refused (F26). The `.mjs` engine file of the folder is never executed; the engine
  JavaScript is part of the vendored, hash-pinned script.
- `localStorage` holds only the theme preference. **IndexedDB** holds only the workspaces the user saves (names and
  read-only file/folder handles, never content; only written by `wsWrite`, S7). On `file://` pages the browser storage
  is shared by all local pages, so another local HTML file could see the workspace names (it cannot read the files
  without the user’s permission). The search library (§9.11) lives in memory; it leaves the tab only as a
  download chosen by the user (`blob:` link, like the export) and comes back only through a file input; loaded entries
  are validated field by field and every text is rendered with `h()` (tests F20–F21).
- Real workbooks, baselines and logs must never be committed (`.gitignore`); all fixtures are fictional.

## 15. Testing

`node tests/run.cjs` rebuilds both outputs, runs every test in Chromium and writes `tests/results/report.md/json`.
Groups: **S** static/security guarantees, **F** functional reading/checks/views, **X** export, **W** write mode &
baselines, **H** history, **E** editing (each edit is diffed independently with `tests/xlsx_diff.py` / openpyxl).
Write tests use the browser’s private file system (OPFS) and shimmed pickers — never real folders.
`tests/TEST_PLAN.md` lists every test and what is still to automate. Fixtures: `python3 tests/make_fixtures.py`
(regenerates sample, LibreOffice copy, Excel-style rich-text copy, injection and broken files) and
`python3 tests/make_model_fixture.py` (a fictional tiny stand-in for the search model with the real file names and
inputs/outputs — one fixed vector per word of the sample — in `tests/fixtures/models/busqueda/`; needs onnx, tokenizers,
numpy). `sample/make_requirements.py` writes the fictional requirements workbook (`tests/fixtures/requirements.xlsx`,
copied to `sample/`; `make_fixtures.py` also writes `requirements-modified.xlsx` with one title changed);
`--json` prints what must be read, the expectation of test F30. The real model is never needed. The real engine binary (27 MB) is fetched once by `run.cjs` with
`npm pack onnxruntime-web@<ENGINE_VERSION>` into the git-ignored `tests/.cache/` and checked against `ENGINE_SHA256`.
MiniLisa and workspace tests (F26, F27) run on `http://127.0.0.1` with the files in OPFS and the shimmed pickers.
**Every change must keep the suite green; add a test for every new rule or editable field.**

## 16. Decision log

| # | Decision | Why |
|---|---|---|
| D1 | One self-contained HTML, CSP `default-src 'none'`; libraries only inlined from `src/vendor/` | Sensitive data; must run offline on locked-down machines; nothing can leak or be fetched. Libraries allowed since Nov 2026 (owner decision) under the vendoring rules. |
| D2 | Own XLSX reader and writer | Written when no dependencies were allowed; needed subset is small; byte-level control needed for safe editing. |
| D3 | Normalise Excel into linked objects (RMI per line, components, derived links) | Excel keeps several items per cell and no relations; views and checks need a graph. |
| D4 | Columns found by header text | Owner inserts/moves columns; positions are unstable. |
| D5 | *(superseded by D15)* Identity of mitigation items = identical text; unknown = RMI-X | Was needed while items had no ID in the treatment/Content cells. |
| D6 | *(superseded by D15)* Group tags `[ID]` ignored; links by identical Content text | Tags duplicated information and drifted. |
| D7 | Issues always carry sheet/cell/line, three categories with distinct icons | The fix happens in Excel; users must find the cell. |
| D8 | Read-only by default; write mode needs a name; three guarded write functions | “Nothing modified by mistake” is the top priority; author recorded in logs. |
| D9 | Edits patch only the target cells, copy all other archive parts byte-for-byte, verify every cell | Avoids reformatting/losing Excel features; makes unintended changes detectable before writing. |
| D10 | Baseline = byte copy + new log; saves append to the newest log; logs never rewritten otherwise | Owner requirement: one log per baseline period; audit trail must be append-only. |
| D11 | New rows appended after the table, formatted like the row above | Inserting rows would shift merges, formulas, CF ranges — higher risk (owner chose “end of table”). |
| D12 | Single user, refuse save if file changed on disk | Excel co-authoring cannot be joined from a local file; avoids overwriting others’ work. |
| D13 | Connections: AND between clicks, OR within a Ctrl batch, double click = details | Owner requirements for exploring paths. |
| D14 | Export via download, not file-system API | Keeps export unable to touch workbook or repository. |
| D15 | Mitigation items identified by **RMI ID**: text only in “Risk mitigations individual”; risks and groups link through their “RMI ID” column (one ID per line); “Risk treatment option”, “Content”, “Groups”, “Assigned” are formulas and are not read; only the new format is supported | Owner “formalised” the workbook. One source of truth for the text; IDs are stable keys, so renaming an item touches one cell. |
| D16 | No introductory line for treatments; “Groups”/“Assigned” not checked; item linked to no risk (also if only a group lists it) = warning; item used by risks but in no group = error; unknown IDs reported only as `C_RMI_UNKNOWN`; tolerant reading of mis-typed “RMI ID” lines (`F_RMI_REF`) | Owner decisions (2026-11). Avoids double findings for one cause while keeping links usable. |
| D17 | Text formula columns only checked to *be* formulas (`W_NOT_FORMULA`), their cached result is not compared with the IDs | The tool cannot evaluate Excel formulas; comparing the result would depend on the exact formula output. |
| D18 | “Threat relevance” is a risk attribute; not relevant = the words “not relevant” anywhere; “Hide not relevant” per view, on by default; threats/groups/items hidden only when all their risks are not relevant; unused objects never hidden; empty or look-alike values = warning, counted as relevant | Owner decisions (2026-11). Never hide something on a guess; never hide a gap of the analysis. |
| D19 | “Removed” column: removed items hidden everywhere except the items tab (“Hide removed”, on by default); links to them are errors and ignored; no usage/text checks for them; invalid values = format error, treated as active | Owner decisions (2026-11). One switch (`M.rmis` = active) so no view can forget to hide them. |
| D20 | Workbook editing deprecated: UI disabled, code kept, still covered by the E tests via the test hook | Owner: editing will be rebuilt later; keeping the tested code avoids losing the safe-write pipeline. |
| D21 | Connections search = expression tree over objects and `@` library entries; each term is a question about an anchor (risk-level: “linked to X?”); columns restricted per DNF conjunction to the objects named positively; AND binds before OR; clicking one operator flips only it and regroups | Owner request (2026-11): switch and/or in the focus bar, write own logical expressions with ID autocompletion. Risk-level terms keep the click behaviour (`A AND B` = risks linked to both, also for two objects of one type) and make NOT intuitive (“risks without this item”). |
| D22 | Content filter = one condition (contains / does not contain / is empty / is not empty) on one attribute of one object type, errors and warnings included; filters and saved searches combine through the same logic language | Owner request (2026-11), built by clicks (object → generic card → attribute). One condition per filter keeps each filter readable; combinations are expressed — and saved — as searches. |
| D23 | Library of filters and searches kept in memory; kept between sessions only as a downloaded JSON file loaded again by the user; nothing in `localStorage` | “Stays in memory” promise and §14: filter words can contain workbook content; `file://` pages share one storage origin. Can be changed by the owner (then update §14 and test S4). |
| D24 | Connections **Dominance**: optional point of view, off by default (off = D21 unchanged); the crown chooses the dominant column, whose objects become the only anchors; other columns show only what the shown dominant objects link, on the witness risks of the search (paths that satisfy it); assumption ↔ component only through risks (the “Affected components” of the assumptions sheet is not used); default crown = leftmost active column; a crown is applied before the search and is not part of saved searches | Owner request (2026-11): the meaning of AND depends on the point of view (`RMG01 AND RMG04` = an item in both groups with the crown on items, a risk treated by both with the crown on risks). Owner decisions: only paths that satisfy the search (not every risk of a dominant object), objects linked to no dominant object hidden also with the crown on risks, the direct assumption → component link ignored for now. |
| D25 | **Linker** as its own page, marked in development: two lists side by side with a details window on the side of each list (in the page, not overlay drawers), so both details stay open next to the lists; links inside a window stay in it (`withOpener`); a Link button that does nothing but explain that writing is in development; plain text filter until the search engine (MiniLisa) is added | Owner request (2026-11): compare two objects before linking them. Writing is disabled (D20), so the button must not touch the workbook; in-page windows keep both lists usable while two details are open. |
| D26 | MiniLisa in the Linker: vendored algorithms + Transformers.js / ONNX Runtime (bundle built by `tools/vendor-minilisa.mjs`); CSP + `'wasm-unsafe-eval'` only; engine binary and model read from MiniLisa’s models folder, read only, accepted only with the pinned SHA-256 (otherwise refused); not a term of the logical search but a step after the filter, searching only among what the filter keeps (skipped while scoring); at most 40 results as in MiniLisa | Owner decisions (2026-12): vector search wanted (rules changed for it), folder like MiniLisa, “warn and refuse” other models, MiniLisa not combinable with AND/OR because with it the order of the factors changes the result. The engine’s JavaScript is vendored so no code from the folder runs; the CSP keeps refusing any other source. The bundle leaves out one unused class, the Mistral 3 one (`Mistral3` + `ForConditionalGeneration`, never written in one piece in this repository): GitHub secret scanning takes its 32-character name for a Mistral AI API key and refuses the push (owner decision; the plugin in `tools/vendor-minilisa.mjs` explains it and stops if the library changes). |
| D27 | Workspaces: named, explicit saves of the browser’s access to the risk workbook and the models folder (read) and to the folder of the saved search index (read and write), in IndexedDB; nothing else (no content, no view state); Chromium only | Owner decisions (2026-12): one click to reopen the files (only possible with stored handles), “for now only the files”, explicit Save / Update with confirmation, no write-mode folder. A second workbook will be one more source of the same record. The index folder was added later (owner, 2026-12) so the saved index is reused without choosing the folder again. |
| D28 | Linker column filters use only the column’s own type; an ID or filter of another type is refused with a hint to use a content filter; the risk’s and the group’s “RMI ID” cell is an own attribute (so “Any attribute” contains RMI-003 finds the risks listing it — also in Connections) | Owner: the fields always come from the column’s module, and searching a risk’s attributes for RMI-003 must find the risks whose treatment lists it. |
| D29 | Everything the tool writes goes into `Risk Explorer save data/` of a folder the user picks: baselines/ and change-logs/ (write mode), the MiniLisa index (one file per workbook, also in read-only mode, only the newest kept, reused by text hash, up to date when its workbook SHA-256 matches) and README.txt (written once). The folder for the index is chosen after a warning that it is as confidential as the workbook and belongs in the same repository | Owner decisions (2026-12): through safeWrite, one folder for all, the index directly in it, a README stating the confidentiality; read-only is fine because the workbook can never be touched; keep working with the previous index until the new one is ready; recompute only what changed. Old folders at the repository root are not read (not in use). |
| D30 | A guarded deletion, `safeDelete`, that only accepts kinds listed as deletable — today only the search index | Owner: only one index version is kept, so the older one must go once the new one is ready and no other program holds it. Everything else stays append-only / never deleted. |
| D31 | “Hide not relevant” also in the Linker (on by default), with the Connections rules | Owner: missing when the column filters were added. |
| D32 | External **requirements** from a separate workbook: only sheets starting with “HENSOLDT Secure SW req.” (not the one called exactly so), header by names (row 3 from B3; the first word of five headers is unknown and ignored); object type `req`, kept across reloads of the risk workbook; links n:n with mitigation items prepared (`req.rmis`, `rmi.reqs`) but empty — the workbook has no links yet; Connections column right of the groups; a column type of the Linker; indexed by MiniLisa with its own saved index file per requirements workbook; one more file of a workspace | Owner request (2026-12): “the important part is the Linker, where the requirements column can be chosen”; the column right of RMG although it has no direct link to groups, “it will be solved when the column positions become flexible”. Own index file: one index per workbook (D29) and the requirements’ vectors are reused with any risk workbook. Requirements are not part of baselines, logs or History (they are not the risk workbook). |
| D33 | The Linker helper is called **Linker**. The black explanation box (tooltip, `data-tip`) appears only after the mouse rests 0.5 s on an element (`TIP_DELAY`; at once for keyboard focus) and never on the objects of the Connections columns and the Linker lists (`TIP_NONE` = `.fnode, .lk-row`, children included) | Owner (2026-12): the box covered the neighbouring objects while moving over the columns and appeared too eagerly elsewhere. |
| D34 | The requirements’ **Main category** and **Sub-category** are list attributes: the content filter offers their lists (`REQ_MAIN_CATEGORIES`: 6 main categories, `REQ_SUB_CATEGORIES`: 16 sub-categories, the owner's lists) and then the other values of the workbook (marked “not in the list”) with **is one of** / **is not one of** (`FILTER_OPS` with `pick`, filter field `values`, any case); the text conditions stay available. Values outside the lists are not reported as findings | Owner request (2026-12): choose the category instead of typing it (first list given was the sub-categories, corrected). “Requirement categories” at the top of the owner's list read as its title, not a category. No finding for other values, since the owner did not ask for a check. |
| D35 | **Settings page** for the MiniLisa card (models folder, saved index) and the workspaces (no Workspaces page any more); the Linker loses its development banner and its MiniLisa card (one status line instead) and gets column panels above the lists (full half width, foldable), the library compact inside the panel of its column, and details windows whose width is dragged | Owner request (2026-12): the page was cluttered, the column filters too narrow next to the lists, the library too long; sections should open and close as needed. The widths and folds are kept in memory only (browser storage stays as in D23 / D27). |
| D36 | **Connections → Linker**: a Linker icon in the header of every Connections column sends what the column shows to the left or the right Linker column; it is kept in the library as a **Connections filter** (`conn`) that stores the search, Dominance and “Hide not relevant” of the view — not the list — and is computed again at every use, like the other filters; the Linker column gets its type and `@name` as its whole filter (MiniLisa query cleared); an entry with the same definition is reused; the Linker's “Hide not relevant” is switched off when it would hide some of the sent objects | Owner request (2026-12): find a set of objects in Connections (e.g. the items linked to one component), send it to a Linker column, “save it as a filter, an active filter that calculates the objects in the moment, like the other filters”. Through the library (not an unnamed term) so it has a name, can be combined, edited, downloaded and used in Connections too. The definition includes Dominance and “Hide not relevant” because both change what the column shows. Replacing the column filter (not AND) gives exactly the sent objects; the user can combine afterwards. |

## 17. Known limitations and open points

- No delete of objects (risk, item, group, assumption) from the app; on disk the tool deletes only older search indexes.
- Rewritten cells lose partial rich-text formatting (cell style kept).
- New rows copy formulas only for Risk index / index after / reduction and the text formula columns (“Risk treatment
  option”, “Content”, “Groups”, “Assigned”); multi-cell array formulas are not copied.
- Workbooks in the old text-based format (no “RMI ID” columns) are not supported: they show `F_STRUCT` and no item
  links, so comparing an old baseline with a new one shows every link as changed once.
- Look-alike headers (a new column starting with “Frequency”, “Effects”, “Risk index”, “Comment”…) placed left of the
  original can be picked instead; header detection takes the first match.
- Write mode, History folder access, the models folder and workspaces need Chromium (File System Access API).
- MiniLisa: the meaning-based search is tested only with a fictional tiny model (the real model cannot be fetched in CI);
  the real model is checked by its pinned SHA-256 and was tested by MiniLisa. A newer engine or model needs new pins.
  Without a folder for the index (chosen, or kept in a workspace), vectors are recomputed in every session. Reopening a
  workspace may need several clicks on Open if the browser asks for each permission separately.
  Duplicate IDs (C_DUP_ID) share one “previous vector” while their new ones are computed.
- Workspaces keep handles, not paths: a moved or renamed file is not found again (the workspace says so); the stored
  names are visible to other local `file://` pages of the same browser.
- Search: a saved search refers to objects by ID, so in another workbook it may not resolve (shown as “cannot be used
  here”); a search with more than 512 conjunctions in normal form is still evaluated exactly but its columns are not
  restricted; duplicate IDs (C_DUP_ID) are written in a search as their first object; the library is lost when the tab
  is closed unless it was downloaded.
- Not tested against real Microsoft Excel files in CI (LibreOffice/openpyxl only); Excel-written fixture is simulated.
- Requirements (D32): not linked yet (no link column in the workbook; the Link button does not write); the Connections
  column is fixed right of the groups and its edges would come through risks; the prefix of the sheet names is fixed in
  `REQ_PREFIX`; the ID format is not checked; there is no Requirements list view or export of its own (the Linker,
  Connections, global search, side panel and Errors & warnings show them); the requirements workbook is not watched for
  changes (reload it from its chip); not part of baselines, change logs or History.

## 18. Recipes

**18.1 Add a check.** Add the code to `ISSUE_TYPES` (§7, category/title/explanation) → emit it in `buildModel` with
`addIssue(code, msg, {sheet,row,col,line,on:[objects]})` at the right step (§6 order) → add the seeded mistake to
`sample/make_sample.py`, regenerate fixtures (`python3 tests/make_fixtures.py`) → add the code to the F2 list or a
dedicated test → update `tests/TEST_PLAN.md`.

**18.2 Read a new column.** Add it to the `columns(…)` spec of its sheet in `buildModel` (header regex, label,
required?) → store it on the object → show it in `DETAIL[type]` (05) and, if useful, in `EXPORTS` (13) and in
`snapshot()` (10) so History tracks it.

**18.3 Make a field editable / add an action.** Write an edit function that only calls `cs.set` / `cs.addRow`
(never touches XML) → add the field to the form in `EDITORS` / `*Fields()` with validation that throws readable
errors → if the text is duplicated elsewhere, propagate to every identical occurrence (§11) → add an **E** test that
diffs the workbook with `xlsx_diff.py` and asserts exactly the expected cells changed.

**18.4 Add a view.** `VIEWS.<key> = function () { … return h('div.view', viewHead(…), …) }` in a views file →
add it to `NAV` in `08-main.js` → optional `EXPORTS.<key>` and `ADDERS.<key>` → add it to the `VIEWS` list in
`tests/run.cjs` (S4 tour) and a functional test.

**18.5 Use a third-party library.** Check the license allows redistribution (MIT/BSD/Apache-2.0/ISC…) → download the
**browser build** (UMD/IIFE that defines a global; no runtime imports) of an **exact version** — or, when the library
ships only ES modules, write a script in `tools/` that installs exact versions and bundles them as an IIFE (like
`tools/vendor-minilisa.mjs`, which also writes the registry rows and the license texts) → save it
as `src/vendor/<name>-<version>.js` (and `.css`) with its license header → add a row (file, library, version, source,
license, SHA-256) to `src/vendor/README.md` (test S6 fails otherwise) → use the global from app code → make sure it
does not fetch anything, write to disk or inject workbook text as HTML → `node build.mjs && node tests/run.cjs` and
check the size of `dist/`. Add a decision to §16 if it replaces own code.

**18.6 Make an attribute searchable by content filters / extend the search.** Add `{ key, label, from, get(o) }` to
`FILTER_FIELDS[type]` in `05q-query.js` (`get` returns a text or a list of texts; `rel: true` for values derived from
links, which “Any attribute” leaves out) — add `choices: () => qChoices(list, values)` for a list attribute (is one of / is not one of) — the generic card, preview, matching and library validation pick it up. A new
operator of the language goes into `qTokens` / `qParse` / `exprToText` and needs an F16 case; a new filter condition into
`FILTER_OPS` / `filterMatcher` and an F20 case. Never render a value with anything but `h()`.

**After any change:** `node build.mjs && node tests/run.cjs`, keep `README.md`, this document and
`tests/TEST_PLAN.md` in sync.
