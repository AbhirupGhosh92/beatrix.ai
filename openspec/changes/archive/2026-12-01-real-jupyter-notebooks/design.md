# Design

## Context

See `proposal.md` and `specs/notebooks/spec.md`. This reworks the first version (change `notebooks`, archived, unmerged PR #157). Facts that shape the approach:

- Merged on the branch from the first version and kept: the `notebook-creator` role, `notebook:write`, `docs/ROLES.md`, `notebook-config.json` plumbing, the `nb*` actions in the `blog` function (`functions/src/notebooks.ts`, Firestore `notebooks/{id}`, objects `notebooks/<id>/draft.json` and `published.json` in the `<project>-blog` bucket), `src/middleware/notebookService.ts` (30 s public caches), the author API routes, the public pages `/notebook` and `/notebook/[id]`, `PublishPanel`, `NotebookList`, the renderer components.
- To remove: the cell editor, the kernel and runner, the run routes and everything that only served running code.
- Real notebooks (nbformat 4) are arbitrary untrusted JSON: HTML/SVG/JavaScript/widget outputs, ANSI-coloured tracebacks, `source` as a string or a list of lines, base64 images as a string or list of lines, notebooks without cell ids (4.0 to 4.4), huge outputs. The owner's machine produces them, but the file crosses the same trust boundary as any upload.
- Body limits on the request path (browser -> Next route -> `blog` function): `src/proxy.ts` matches every request, and Next 16 buffers at most `proxyClientMaxBodySize` (default 10 MB) of a request body that passes through the proxy, truncating beyond it; Cloud Run caps an HTTP/1 request at 32 MB; a gen-2 function parses a JSON body up to its framework limit (10 MB default). These defaults are the working assumption; builder-2 verifies them with a body just under and just over the chosen limit (D6).

## Goals / Non-Goals

**Goals:** import a `.ipynb`, store it sanitised in nbformat 4, show it read-only, edit title and description, replace by re-import, export a file that opens in JupyterLab, publish/unpublish/delete as before, with no code execution anywhere in the site and no new cloud resource, function, secret or IAM.

**Non-Goals:** rendering HTML/SVG/JavaScript/LaTeX/Markdown-typed outputs or widgets, running notebooks, `.ipynb` v3, notebook search, auto-sync from the owner's machine, migrating first-version data (none exists).

## Decisions

### D1. Stored format: sanitised nbformat 4.5
The stored `draft.json` and `published.json` are standard nbformat documents containing only what the sanitiser keeps:
```
{ nbformat: 4, nbformat_minor: 5,
  metadata: { kernelspec?: {name, display_name, language?}, language_info?: {name, version?} },
  cells: [ { cell_type: "markdown", id, metadata: {}, source }
         | { cell_type: "raw",      id, metadata: {}, source }
         | { cell_type: "code",     id, metadata: {}, source, execution_count: number|null, outputs: Output[] } ] }
Output = { output_type: "stream", name: "stdout"|"stderr", text }
       | { output_type: "error", ename, evalue, traceback: string[] }
       | { output_type: "display_data"|"execute_result", data: { "text/plain"?: string, "image/png"|"image/jpeg"|"image/gif"|"image/webp"?: base64 }, metadata: {}, execution_count?: number|null }
```
`source` and `text` are stored as one string (valid nbformat; JupyterLab reads both forms); export splits them into lists of lines for the conventional shape. Notices (D3) are `display_data` outputs with `data: {"text/plain": "..."}` and `metadata: {"beatrix": {"notice": true}}`, so a notebook exported from the site still opens in JupyterLab and shows the notice as text. Everything else in a source notebook is dropped silently: cell and notebook metadata other than the two kept blocks, `attachments`, `outputs[].metadata` content, unknown top-level keys. Any language is accepted (code cells render as plain text; the kernel language is shown in the page header).
*Rejected:* keeping the first version's own format (spec requires the standard format; no data to migrate); storing the file as uploaded and sanitising only at render (unsafe data at rest, the function's public path would have to trust every reader); using the `nbformat` Python package (no Python in the function; a dependency for a small schema).

### D2. Sanitise on import, at the function
The authoritative step is `sanitizeNotebook(raw, limits) -> { notebook, report }` in `src/lib/nbformat.ts`, mirrored byte for byte in `functions/src/nbformat.ts` (import-free; mirror `diff` checked), run inside the `blog` function on every import and replace (the browser never decides what gets stored) and re-run structurally (`parseStoredNotebook`, no limits) on every read so a hand-edited object cannot reach a page. It builds a fresh object from whitelisted fields only (never spreads or copies input objects, so `__proto__`/`constructor` keys cannot pollute or survive), caps nesting by only reading fixed paths, and:
- Rejects with a named message: not an object, `nbformat` not 4 (message: only nbformat 4 is supported; v3 and earlier are refused), no `cells` array, too many cells, a file over `maxImportBytes`, a cell that is not an object, an unknown `cell_type`.
- Generates unique ids for cells that lack a valid one (`^[A-Za-z0-9_-]{1,64}$`, unique) and writes `nbformat_minor: 5`.
- Joins `source`/`text` lists, strips ANSI escape sequences and C0 control characters except `\n` `\t` from text and tracebacks, enforces `maxCellSourceLength`, `maxOutputTextBytes` (cut with a notice) and `maxOutputsPerCell`.
- Keeps `text/plain` and the four raster image mimes (base64 re-validated: charset, `maxImageBytes`, magic bytes via `imageMatchesMime`, at most `maxImagesPerCell`; invalid or oversized images become a notice). From a mime bundle only these are kept.
- `report = { cells, outputsKept, outputsRemoved, outputsCut, imagesRemoved }`, returned to the importer and shown ("3 outputs removed: HTML, JavaScript").

### D3. What counts as "removed" and the visible notice
An output is replaced by a notice output `[output removed: <comma separated mime or type names>]` when no kept mime remains in it (HTML-only, SVG-only, JavaScript, widget views, `text/markdown`/`text/latex`-only, unknown `output_type`). When a bundle has an allowed mime next to a dropped one (the common pandas DataFrame: `text/html` + `text/plain`) the allowed one is kept and the dropped one is not announced, because a notice on every table would drown the page and the plain text is the same content; the import report still counts it under `outputsRemoved` by type. This is the design's reading of "dropped and replaced by a visible notice" and is flagged to the PO. The notice and report never include dropped content, so hostile text cannot ride in it (mime names are matched against a closed set and shown only if they pass `^[a-z0-9.+/-]{1,60}$`, else "other").

### D4. Markdown and rendering
Markdown cells render with `react-markdown` without raw HTML and without images (as before, links http/https/mailto only); raw cells and `text/plain` render as text nodes in `<pre>`; ANSI is already gone; images render only as `<img src="data:<mime>;base64,...">` for the four mimes after re-checking mime and magic bytes at render. No `dangerouslySetInnerHTML`. `NotebookContent` and `OutputView` are reworked for the nbformat shapes (same props `notebook`), still server-compatible and shared by the workspace read-only view and the public page. The Markdown renderer ignores the cell's `attachments` (dropped at import).

### D5. Import, replace, rename, export: functions, routes, UI
`blog` actions (in `functions/src/notebooks.ts`, replacing `nbSave`; list/get/delete/publish/unpublish/headers/publicGet stay): `nbImport` `{ id?, title?, notebook, version? }` (no id: create, checks `maxNotebooksPerAuthor` -> 409, title from the request or the notebook's first Markdown heading or "Untitled notebook"; with id: replace content of the caller's own notebook, `version` required, mismatch -> 409, title and description kept, `draft.json` replaced, `published.json` untouched) returning `{ notebook, report }`; `nbRename` `{ id, title, description, version }` (metadata only, 409 on mismatch, content untouched). Admin stays read/delete only on other authors' notebooks (as in the first version). Next routes: `POST /api/notebooks` (import new), `POST /api/notebooks/[id]/import` (replace), `PUT /api/notebooks/[id]` (rename), `GET /api/notebooks/[id]/export` (`.ipynb` download: `Content-Type: application/x-ipynb+json`, `Content-Disposition: attachment; filename="<slugified title>.ipynb"`, `no-store`, content split into line lists), plus the unchanged list/get/delete/publish. The workspace is: list (Import button), import dialog/panel (file picker and drop, limits shown, the report after import), a notebook page with the read-only `NotebookContent`, title/description form with counters, "Replace by importing a newer file", Export, Publish panel, Delete. No cell editing anywhere. The browser reads the file (`File.text()`), checks `file.size <= maxImportBytes` first, `JSON.parse`s it, and sends the parsed object (not the file text, which would add string escaping) so the request is about the file's size.
*Rejected:* multipart/form-data upload (routes have no file parser dependency and the function takes JSON); uploading straight to Storage with a signed URL (new IAM/signing capability, tier 2, and it would skip sanitising); keeping the first version's `nbSave`.

### D6. Upload size and body limits
`notebook-config.json` gets `maxImportBytes` (default 5 000 000, range 10 000 to 8 000 000) next to the existing `maxNotebookBytes` (the sanitised stored size, default 5 MB, range up to 8 MB); the browser, the route and the function each enforce `maxImportBytes`: the browser from `file.size`, the route from `Content-Length` (413 with the limit named, before reading the body) and again on the parsed JSON length, the function on the serialised input it received. The ceiling of 8 MB exists because the whole path must stay under the smallest default (10 MB proxy buffer and 10 MB function JSON limit) with slack for the envelope and the config limits the service adds to each call. We do NOT raise `proxyClientMaxBodySize` (a global change that widens every route) and a file over 8 MB cannot be imported: the message tells the author to clear outputs in JupyterLab (Kernel > Restart and Clear Outputs) or save a lighter file. Builder-2's verification includes posting a body just under and just over the limit through the dev server to prove the 413 comes from our check and not from a silent proxy truncation (a truncated body would otherwise surface as a confusing JSON error, so the route also treats a parse failure on a body whose length equals the proxy cap as "file too large").
*Rejected:* base64-wrapping the file (+33 % for nothing); chunked uploads (complexity for a rare case).

### D7. Config changes
`notebook-config.json` keeps `enabled`, `maxNotebooksPerAuthor`, `maxCellsPerNotebook`, `maxNotebookBytes`, `maxCellSourceLength`, `maxOutputTextBytes`, `maxImageBytes`, `maxImagesPerCell`, `maxTitleLength`, `maxDescriptionLength`; adds `maxImportBytes`, `maxOutputsPerCell` (default 100); removes `runTimeoutSeconds`, `maxKernels`, `maxTableRows`, `maxTableColumns` (a stored file that still has them is read fine: the sanitiser ignores unknown keys, and the example no longer lists them). The editor-config route returns the same subset. Public config unchanged.

### D8. Removal and no-migration
Removed: `scripts/notebook-kernel/`, `scripts/check-notebook-runner.mjs`, `src/middleware/notebookRunner/`, `src/lib/notebookRunnerEnv.ts`, the runner/run/interrupt/restart routes, `NotebookEditor`, `CellEditor`, `RunControls`, `notebook-editor.css`, the run client endpoints and `Runner` tag in `store/api.ts`, `RunnerStatus` in `notebookResponses.ts`, the first-version `notebookDoc.ts` pair and its check script, the run warnings in `docs/ROLES.md`, `CLAUDE.md` (Notebooks section) and `docs/DEPLOYMENT.md`. New formats live in new files (`nbformat.ts`) so the old and new code coexist until each consumer is moved, which keeps every group's branch compiling; the old files are deleted at the end (group 6). No data is migrated or deleted (see D8a for the old-format notebooks that may exist on the dev project).

### D8a. Old-format notebooks on dev (first-version data)
The first version's `blog` function with the `nb*` actions was deployed to the **dev** project, so dev may hold notebooks in the first version's own format (Firestore `notebooks/{id}` documents and `notebooks/<id>/draft.json` / `published.json` objects in the dev blog bucket). Prod has none. After the rework the dev function is redeployed by the normal pipeline on merge to `main` (stage 2 functions before stage 3 app), and those notebooks must neither crash a list nor be touched. Design:
- **Marker.** Every document written by the new code carries `storedFormat: "nbformat4"` (set by `nbImport`) and, when published, `publishedFormat: "nbformat4"` (set by `nbPublish`). A document without `storedFormat` is *legacy*. Nothing is rewritten to add the marker to old documents.
- **Lists never read objects.** `nbList` and `nbHeaders` read Firestore documents only, so an old document can never make them fail. `nbList` returns `legacy: true` for a document without `storedFormat`; the Next side passes it through and the list shows an "Old format" badge and the text "created with the earlier editor, not importable".
- **Open.** `nbGet` on a legacy notebook returns its summary with `legacy: true` and no `notebook` (the object is not read); the workspace shows a message ("This notebook was created with an earlier version of the editor and cannot be shown. Import a .ipynb file to replace its content, or delete it.") and offers Import (replace), rename and Delete only.
- **Replace and rename work on legacy notebooks.** `nbImport` with an id replaces `draft.json` with a new-format object and sets `storedFormat`; the old `published.json` object is left in place (bucket versioning also keeps old versions). `nbRename` only edits metadata. `nbDelete` deletes the document and the objects without reading them.
- **Publish and public read.** `nbPublish` on a legacy notebook is refused with 409 "Import a .ipynb file first". The public paths require `publishedFormat === "nbformat4"`: `nbHeaders` skips documents without it (they stay `status: "published"` in the author's list, shown as "Published (old format, not shown publicly)") and `nbPublicGet` answers 404 for them; a stored object that fails `parseStoredNotebook` is also a 404 publicly and a clear "unreadable" state for the author, never an exception that escapes the action. So an old published notebook silently stops being public after the dev deploy; that is intended (its old format cannot be rendered safely) and the author can re-import and re-publish.
- **No deletion by the rework.** No migration job, no cleanup script and no automatic delete; the owner removes old dev notebooks from the workspace if they want to.

### D9. Access
Unchanged: `notebook-creator` is no longer able to run code, so the role's blast radius shrinks to "write content that becomes public". `docs/ROLES.md` drops the code-execution warning and says the role publishes public pages. `functions/src/policy.ts`/`access.ts` need no change.

### D10. Verification
No test runner; contract scripts in the existing style: `scripts/check-nbformat.mjs` (sanitiser matrix over fixtures in `scripts/fixtures/notebooks/*.ipynb`: a Jupyter-style notebook with stream, execute_result with text/html+text/plain (pandas style), a matplotlib PNG display_data, an ANSI traceback, an SVG output, an HTML output with `<script>` and `onerror`, a JavaScript output, a widget-view output, a notebook without cell ids, an nbformat 3 file, `source` as list and string, `__proto__` keys, an over-limit output and over-limit image; asserts kept/dropped, notices, report, ids unique, ANSI gone, export shape required fields, mirror `diff`), and the reworked `check-notebook-render.mjs`. `npm run check:notebooks` runs them plus the access matrix. "Opens in JupyterLab" cannot be run here (Jupyter is not installed on this machine): the script asserts the nbformat 4.5 required fields (`nbformat`, `nbformat_minor`, `metadata`, `cells[].cell_type/id/metadata/source`, code cells `execution_count` and `outputs`, output field sets) and the owner confirms by opening an exported file once after installing Jupyter; the PR says so.

## Risks / Trade-offs

- **Plain-text-only display of rich outputs** (tables, Plotly, widgets, LaTeX) loses fidelity -> by spec; the removed-output notice makes it visible; a safe richer renderer is a later change.
- **Notice reading** (D3) differs slightly from a literal "every dropped output gets a notice" -> flagged to the PO.
- **Size ceiling 8 MB** may refuse notebooks with many images -> message with the remedy; the limit is config, but cannot exceed the path's 10 MB proxy default without a platform change (tier decision, not made here).
- **Hostile or malformed JSON** -> whitelist copy, closed mime set, magic bytes, ANSI strip, caps; sanitiser runs server-side only for storage.
- **Sanitiser mirror drift** -> byte-for-byte `diff` check.
- **Old-format notebooks on dev** -> marker-based legacy handling (D8a): listed with a badge, never read, never crash, never deleted.

## Migration Plan

None for stored data (old dev notebooks are handled by D8a, nothing is rewritten or deleted). Deploy normally (merge to `main` redeploys the dev function, then the app); after merge the owner installs JupyterLab locally and imports a notebook. Rollback: revert; stored notebooks inert.

## Open Questions (deferrable)

- Should `text/markdown` outputs (`display(Markdown(...))`) later render through the safe Markdown renderer? Not in this change.
