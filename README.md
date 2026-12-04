# Risk Explorer (Risk Register Explorer)

A local, single-file web app for working with a cybersecurity risk analysis that is kept in an Excel workbook and follows
**BSI Standard 200-3** (elementary threats G 0.1–G 0.47, frequency × effects risk matrix, treatment options A–D).

The Excel workbook stays the database. The app opens it, turns rows and multi-line cells into connected objects (threats,
risks, mitigation items, mitigation groups, assumptions, components), checks the writing conventions and the consistency
between sheets, and shows everything in views that Excel cannot provide. A second, optional workbook with **external
requirements** can be opened next to it (see below). Write mode is optional and off by default.

- **100 % local**: one HTML file, no server, nothing loaded from the internet at runtime. Third-party libraries are
  allowed, but only inlined into that HTML at build time (`src/vendor/`). The page's Content-Security-Policy makes the
  browser refuse every network request. The optional MiniLisa search model is read from a folder on your computer.
- **Read-only by default**: nothing is written unless write mode is switched on and the change is confirmed.
- **English UI**.

## Quick start

1. Open `dist/risk-register-explorer.html` in a current Edge or Chrome (Firefox works read-only).
2. Click **Choose the workbook…** (or drop the `.xlsx` on the page).
3. Try it first with `sample/sample-risk-workbook.xlsx`, a fictional workbook with deliberate mistakes.
4. Optionally click **Requirements…** in the top bar and choose the requirements workbook (try
   `sample/sample-requirements.xlsx`, fictional as well).

The app icon is embedded in the HTML (browser tab). For a desktop shortcut use `assets/icon.ico`.

## Expected workbook

| Sheet | Columns (found by header name, any position) |
|---|---|
| Architecture Assumptions | Assumption ID, Title, Description, Affected components, Linked risks, Validity for Alpha Release, Validity for Beta Release, Comment |
| Risik analysis Alpha | Threat ID, Threat, Threat relevance, Risk ID, Risk description, Affected component, Core values at risk, Related assumptions, Frequency of occurence, Effects without additional safeguards, Risk index, Description for SAVe database, Risk Treatment category, **RMI ID**, Risk treatment option *(formula)*, Frequency of occurence (after treatment), Effects after rollout of treatment, Risk index (after treatment), Risk reduction value |
| Risk Mitigation Groups | Risk Mitigation Group ID, Risk treatment, Security Measure Group, **RMI ID**, Content *(formula)* |
| Risk mitigations individual | RMI ID, Mitigation item, Groups *(formula)*, Assigned *(formula)*, Extended Description, Comment, Responsible, Removed |

“Assumed Risks Beta” and any other sheet are ignored. Columns can be inserted or moved; only the header text matters.

### Requirements workbook (optional, a separate file)

Opened with **Requirements…** in the top bar (read only, like the risk workbook). Only the sheets whose name starts
with **“HENSOLDT Secure SW req.”** are read; the sheet called exactly “HENSOLDT Secure SW req.” (nothing after it) and
every other sheet are ignored. Each of these sheets has a table whose header row is normally row 3, starting in B3:

| Column | Found by |
|---|---|
| ID, Title, Description | exact name (these three locate the header row) |
| *XXX* Main Category, *XXX* Sub-category, *XXX* Group, *XXX* Implementation Priority (mil.), *XXX* Implementation Priority (civ.) | the end of the name — the first word (*XXX*) does not matter and may differ between sheets |
| Requirement standard origin, Requirement standard origin ID, Requirement origin priority, Requirement origin modal verb | exact name |

Every row with an ID, a title or a description is one **requirement**. Findings (shown in *Errors & warnings* with the
file, sheet and cell): a missing column or header row (format error), a row without ID (format error), an ID used twice
in the workbook (consistency error), a requirement without title (warning). The requirements stay open when the risk
workbook is read again or another one is opened; the chip in the top bar shows the sheets read and can reload or close
them. Requirements will be linked **n:n with the mitigation items**; the workbook has no links yet, so for now they are
not linked to anything.

**Mitigation items (RMI)** are identified by their RMI ID. Their text lives only in “Risk mitigations individual”. A
risk and a group list the IDs of their items in their **RMI ID** column, one ID per line; that is how items are linked
to risks and to groups. “Risk treatment option”, “Content”, “Groups” and “Assigned” are formulas in the workbook and are
not read (the app only warns when a “Risk treatment option” or “Content” cell is not a formula). Workbooks in the older
text-based layout (no “RMI ID” columns) are not supported.

**Removed** (in “Risk mitigations individual”): empty or “no” = active, “yes” = removed (any case); any other value is
a format error and the item stays active. Removed items are hidden everywhere in the app (search, counts, panels,
Connections, exports) except **Mitigations → All items**, where **Hide removed** (on by default) can show them. They raise
no “not used” / “no group” findings; a risk or group that still lists a removed item is a consistency error and that
link is ignored.

**Threat relevance** is read per risk row: despite its name it says whether the **risk** is relevant. A risk is *not
relevant* when the text contains the words “not relevant” (any case, anywhere in the text); an empty cell or a text that
only resembles them (“Not relevent”) is a warning and counts as relevant. **Hide not relevant** is on by default, and
separately for each of Risks, Threats, Mitigations (groups tab and items tab) and Connections. It hides not-relevant
risks, and threats, groups and items whose risks are all not relevant. Items and groups without any risk stay visible.
Opening Connections from the panel of such an object switches its filter off (the button flashes). In the BSI coverage
grid, threats with only not-relevant risks are always shown blank. Not-relevant risks are listed last and marked
everywhere else.

## What the app shows

The black explanation boxes (tooltips) appear when the mouse rests about half a second on a button or label; not on
the objects of the Connections columns and of the Linker lists (click them to open their details).

Overview · Risk matrix (risks or threats per cell; before, after, side by side, movement) · Risks · Threats (coverage of
the 47 elementary threats) · Mitigations (items and groups) · Assumptions · Components (exposure map) · Connections
(linked columns with hover tracing and a search: click = AND, Ctrl+click = OR, double-click = details, logical
search, content filters and an optional point of view, *Dominance* — see below; a **Requirements** column, right of the
mitigation groups, when a requirements workbook is open) · Linker (*in development*, with the MiniLisa search and
the requirements, see below) · Settings (the MiniLisa models folder and saved index, and the workspaces that reopen your files with one click) · History (baselines and change logs) · Errors & warnings (format errors,
consistency errors, warnings, each with sheet, cell and line). Every module can be exported to a new Excel file.

## Searching in Connections

- **By clicks.** Click an object to add it to the search (AND); Ctrl+click several and release Ctrl to add them
  together (same type = OR). In the **Focused on** bar every “and” / “or” can be clicked to switch it (AND binds before
  OR, brackets show the grouping), ¬ negates an object (click the red “not” to undo) and × removes it.
- **Logical search.** The compact box at the top right (under *Content filter* and *Filters & saved searches*) always
  shows the current search as text — also when it was built by clicks — and ends in “…” when it does not fit. Click it
  and a large editor opens below the *Focused on* bar: type your own expression, e.g.
  `(T.BSI.15 OR T.BSI.43) AND NOT RMI-008` or `"Edge Gateway" AND NOT @no-owner` — IDs or component names, `AND` `OR`
  `NOT` `( )`, `@name` for library entries. Suggestions complete IDs and names while typing (↑ ↓, Enter or Tab); the
  line below says how the search reads and how many risks match, or what is wrong and where. Enter applies it and
  closes the editor; Esc closes it without applying. The ⓘ button explains the syntax with examples from
  the opened workbook.
- **Content filters.** *Content filter* opens a builder that works by clicks: choose the object type, click the
  attribute in its generic card (every attribute, plus **Errors** and **Warnings**), choose contains / does not contain /
  is empty / is not empty and type the word. A live preview shows what matches. Saved filters are used as `@name`.
- **Combine and save.** *Filters & saved searches* lists the filters; AND / OR / AND NOT add one to the search, so
  content filters, objects and logic combine freely. *Save search* keeps the current search, which can be shown again or
  used inside other searches as `@name`.
- **Meaning.** Every term asks whether a path of the risk analysis (a risk with its threat, components, assumptions,
  mitigation items and groups) is linked to the object: `A AND B` = risks linked to both, `NOT A` = risks not linked to
  A. The columns then show only the objects the search names, plus everything else those risks link.
- **Dominance (point of view).** Off by default; then everything works as described above. Click **Dominance** (above
  *Columns*) to switch it on: a crown appears above every active column and the crown of the leftmost one is yellow.
  Click another crown to choose the **dominant column** (one at a time). The search is then evaluated from that column:
  every term asks whether an object of that column is linked to the object it names. With the crown on mitigation
  items, `RMG01 AND RMG04` asks for an item that is in both groups; with the crown on risks, for a risk treated by both
  groups through any of its items. The dominant column shows its objects that satisfy the search; the other columns show
  only what those objects link, on the paths that satisfy the search (e.g. crown on components, `RMG01`: only the risks
  that RMG01 treats). Objects linked to no shown dominant object disappear — with the crown on components, the
  assumptions that no component reaches through a risk (the components named in the assumptions sheet are not used),
  with the crown on risks, the unused items. Two objects of the dominant column joined with AND never match (an object
  is not another one); use OR. Saved searches and filters are not tied to a crown: they are evaluated from the current
  one. Switching the dominant column off moves the crown to the leftmost active column; the export states the dominance.
- **Send a column to the Linker.** Every column header has a small **Linker icon** (a chain link, as in the navigation).
  Click it to send what the column shows — e.g. the mitigation items of a component after searching `"Edge Gateway"` —
  to the **left** or the **right column of the Linker**. The dialog shows how many objects go (with the first ones), the
  search, Dominance and “Hide not relevant”, and proposes a name (e.g. `rmi-of-Edge-Gateway`); *Left column* / *Right
  column* open the Linker with that column set to the type and filtered by `@name` (its previous filter is replaced),
  *Save only* just keeps it. It is kept in the library as a **Connections filter**: an active filter that stores the
  search, Dominance and “Hide not relevant” — not the list — so the objects are **computed again every time it is used**
  (after reloading the workbook, or when a content filter used in the search changes). Use it like the other filters: in
  any Linker column of its type (*Filters*, section *Connections filters*), combined with AND / OR / NOT, or in a
  Connections search as `@name`; edit or rename it from the library. Sending the same column with the same search again
  reuses the entry. If some of the objects are not relevant and the Linker hides them, its “Hide not relevant” is
  switched off (it flashes).
- **Where they are kept.** Filters, saved searches and Connections filters stay while the tab is open (also when you
  reload or open another workbook). Nothing is stored in the browser: **Download library** saves them as a JSON file and **Load library…**
  reads it back — also to share them with colleagues. The Connections export states the search and what each `@name`
  means.

## Linker (in development)

A page to compare two objects before linking them (the title is tagged *in development*: linking does not write yet).
At the top, one **panel per column**, side by side over the full width: the object type of the **left** and the
**right** column (by default risks and mitigation items), its filter and its MiniLisa search. The chevron of a panel
folds it to one line that shows what is applied (the filter keeps working); the *Filters* library opens inside the
panel of its column, compact (short lists that scroll). Below: the link bar, then the two lists with a details window
on each side. **Drag the inner edge of a details window** (or focus it and use ← →) to make it wider or narrower
(260–980 px, kept while the tab is open). The details windows follow the scroll: while you scroll down a long list they
stay whole at the top of the screen, and go back above the lists when you scroll up. An object opened from the left column shows its details in a
window on the **left**, one from the right column in a window on the **right**, so two details are open at the same
time; links inside a window (threat, items, risks…) open in the same window, with a back button. As in Connections, the
object open in a window is outlined in its list, and the objects of the other list that are linked to it are
highlighted (the same highlight as the linked objects when you hover an object in Connections; linked = through the
risks, and items ↔ groups by the groups’ “RMI ID” cells). The bar above the columns shows both objects and how they are
linked in the workbook (e.g. “R.API.1 lists RMI-009 in its “RMI ID” cell (line 1)” or “Not linked”).

Each column finds its objects in two optional steps:

1. **Filter**, as in Connections: *Content filter* (it opens directly on the attributes of the column’s type), the
   column’s *Filters* library, and the logical search box (AND, OR, NOT, brackets, `@name`, IDs of the column’s type).
   The fields always come from the column’s type: in a risk column, `RMI-003` alone is refused with a hint — use the
   content filter **Any attribute contains RMI-003**, which finds the risks whose “RMI ID” cell lists it. The library is
   the same as in Connections; a column shows only the entries of its type — including the **Connections filters**
   sent from a column of Connections with its Linker icon (see *Searching in Connections*), computed again at every use.
2. **MiniLisa**: type words or a question, or click **Similar to …** to search with the text of the object open in the
   other window. MiniLisa searches **only among the objects the filter keeps** — the others are skipped while scoring,
   not filtered out afterwards — and lists them by relevance (#1, #2…; *W* = found by words, *M* = by meaning), at most
   40.

**Requirements**: choose *Requirements* as the type of a column (e.g. mitigation items left, requirements right) to
list the requirements of the requirements workbook, in the order of the workbook. They are filtered by their own
attributes (ID, title, description, categories, priorities, origin…, the sheet) and searched with MiniLisa like any
other type — **Similar to** an item open in the other window finds the requirements closest to it. They are not linked
to mitigation items yet, so the bar says “Not linked” and nothing is highlighted. In the content filter, **Main
category** and **Sub-category** are chosen from their lists with **is one of** / **is not one of** (tick one or
several; any case). Main categories: Prepare Organization, Protect the Software, Produce well-secured Software -
Technical Architecture, Produce well-secured Software - DevSecOps, Respond to Vulnerabilities, Other topics.
Sub-categories: Authentication, Authorization, API and Webinterfaces, Cryptography, Data Protection, Software integrity,
Web frontend security, Container, Error handling, WebRTC, Encoding and Sanitization, Secure Coding & Secure Architecture,
Configuration, Logging, File handling, Session Management. Other values found in the workbook are offered too, marked
“not in the list”.

**Hide not relevant** (top right, on by default) works as in Connections: not-relevant risks and threats whose risks
are all not relevant are left out of the lists, the filters, MiniLisa and the highlights.

**MiniLisa** ([github.com/ernesto418/MiniLisa](https://github.com/ernesto418/MiniLisa)) always searches by keywords
(BM25); one line next to the title of the Linker says what is available. For the **meaning-based search**, go to
**Settings**, click **Load models folder…** and choose MiniLisa’s `modelos` folder (with
`busqueda/` and `runtime/`, as built by MiniLisa). The folder is only read. The engine
(`ort-wasm-simd-threaded.asyncify.wasm`) and the model (`model_quantized.onnx`, multilingual-e5-small) are used only if
they are exactly the tested versions (SHA-256); any other file is refused. The vectors are computed in this tab after
loading (a progress bar shows it).

**Saving the index** (also in read-only mode): on **Settings**, click **Save the index…** and choose the folder that holds the workbook.
The index is as confidential as the original Excel files, so it must stay in the same repository (the app warns, and asks
again if the workbook is not in that folder). The app keeps it in `Risk Explorer save data/` as
`<workbook>.<date>_<time>.rre-index.json`, next to a `README.txt` (written once) that explains the files. The
requirements have their own file, `<requirements workbook>.<date>_<time>.rre-req-index.json`, so each index belongs to
one workbook (and the requirements’ vectors are reused with any risk workbook). Next time,
choose the folder before loading the models folder (or open a workspace that keeps it): vectors of unchanged objects are reused and only changed objects are
computed again (meanwhile the search uses their previous vectors). The SHA-256 of the workbook in the index tells whether
it is up to date. Only the newest index of each workbook is kept: the older one is deleted once the new one is saved; if
another program holds it, it stays until a later save.

- **Linking does not work yet.** The **Link** button only explains that linking needs to write to the workbook and
  that the write version of the app is in development; nothing is changed.

## Workspaces (Chrome / Edge) — on the Settings page

A workspace remembers the files you work with — the risk analysis workbook, the requirements workbook, the MiniLisa
models folder and the folder of the saved search index — so you can open them again with one click: on the start screen (**Recent workspaces**) or on the **Settings** page.

- **Save as new workspace…** (Settings page) keeps the workbook open now, the requirements workbook, if open (with
  **Requirements…**), the models folder, if loaded, and the index folder, if chosen (**Save the index…**). Open the workbook with **Open…** or drop it on the page, so the browser can
  open it again later.
- **Open** asks the browser for permission again (to read the workbooks and the models folder, to write the index), opens
  the workbooks and loads the models folder (a workspace without requirements closes the open ones); the saved index is reused, so only changed objects are computed. If the
  browser asks for each permission separately, click Open again for the ones that were not allowed.
- **Update** (with confirmation) keeps the files open now instead; **Rename** and **Delete** (the files are not touched).
- Only the names and the browser’s access to the files are kept, in this browser — never their content or other
  settings. A moved or renamed file is not found again.

## Write mode (optional)

Click **Read-only** in the top bar, enter your name and choose the repository folder that holds the workbook. Everything
the tool writes goes into `Risk Explorer save data/` there (with a `README.txt`); the files are as confidential as the
workbook.

- **Editing the workbook is currently disabled (deprecated)**: the Edit / Add buttons are not shown. The code is kept
  and will be rebuilt later; until then the workbook is only changed in Excel. (When it was enabled, it edited fields of
  risks, threats, items, groups, assumptions and components, and added risks, assumptions, groups and items, with a
  cell-by-cell preview and verification.) Every save shows a cell-by-cell preview, is verified cell by cell before and
  after writing, and is refused if the file changed on disk. Close the workbook in Excel before saving (single user).
- **Create baseline**: copies the workbook to `Risk Explorer save data/baselines/` and starts a new JSON log in
  `Risk Explorer save data/change-logs/`; every later save is appended to that log. Existing baselines and logs are
  never modified or deleted (the only file the tool ever deletes is an older search index).

## Development

```bash
node build.mjs
```

Builds `dist/risk-register-explorer.html` from `src/`. External libraries or code may be used if they are stored in
`src/vendor/` (browser build or a bundle made by a script in `tools/`, pinned version, license and hash recorded in
`src/vendor/README.md`); the build inlines them, so the downloaded HTML still works 100 % offline. Never reference a CDN
or any URL at runtime. The vendored MiniLisa code is rebuilt with `node tools/vendor-minilisa.mjs <MiniLisa checkout>`. Tests:

```bash
node tests/run.cjs
```

Needs Node 18+, Playwright with Chromium, Python 3 with openpyxl (and LibreOffice only to regenerate fixtures with
`python3 tests/make_fixtures.py`). The MiniLisa tests use a fictional tiny model (`python3 tests/make_model_fixture.py`)
and fetch the real engine once from npm into `tests/.cache/`. See `tests/TEST_PLAN.md`.

**Before changing code read [`CLAUDE.md`](CLAUDE.md) and the relevant sections of [`ARCHITECTURE.md`](ARCHITECTURE.md).**

## Privacy

Never commit real workbooks, baselines, change logs or search indexes (`Risk Explorer save data/`) to this repository (`.gitignore` blocks `*.xlsx` except the
fictional sample and test fixtures). All sample and fixture data is invented.
