# Design

## Context

See `proposal.md` and `specs/notebooks/spec.md`. Starting point (merged on this branch): notebooks are sanitised nbformat 4.5 (`src/lib/nbformat.ts`, mirrored in `functions/src/nbformat.ts`), stored as `notebooks/<id>/draft.json` and `published.json` in the `<project>-blog` bucket with a Firestore document (`version`, `storedFormat`, `publishedFormat`, legacy handling D8a of the earlier change). Actions in `functions/src/notebooks.ts`: `nbImport` (whole untrusted file -> `sanitizeNotebook` -> create or author-only replace), `nbRename` (metadata only), list/get/delete/publish/unpublish/headers/publicGet. The workspace is import, list and a read-only `NotebookView` with a rename form, `PublishPanel`, `ImportPanel`. The cell editor, kernel and runner were removed.

Facts that shape the design:
- `sanitizeNotebook` deliberately **ignores** a `beatrix.notice` flag from input (a forged flag is not trusted), so re-sanitising an already stored notebook on every save would silently turn stored notice outputs into plain text and, for imported notebooks, re-run limits over outputs that were fine when stored.
- A save must not rewrite what the author did not touch (spec: editing a cell changes no other cell and no saved output).
- The route path has a 10 MB default body buffer (earlier change D6); a save carrying only cell sources stays far below it.

## Goals / Non-Goals

**Goals:** create a blank notebook; edit title, description and text/code cells (add, edit, move, delete, clear a code cell's outputs) for created and imported notebooks over the existing stored format; saves through the same sanitiser rules and limits with version conflicts and legacy handling; an extension point for a later local execution module that adds run controls and writes outputs into cells, with no execution code now.

**Non-Goals:** running code anywhere (no run/interrupt/restart controls, no kernel, no run route, no execution module), converting a cell between code and text, rich-text editing, syntax highlighting, autosave, undo history, drag-and-drop between notebooks, any new cloud resource, function, secret or IAM.

## Decisions

### D1. New actions `nbCreate` and `nbSave`; `nbImport` stays as is
- `nbCreate { title? }` creates a blank notebook for the caller: one empty code cell, title from the request or "Untitled notebook", the same per-author cap as import (shared helper, message "...Delete one to create another."), `storedFormat: "nbformat4"`, version 1, returns the stored notebook.
- `nbSave { id, version, title?, description?, cells? }` is the single write for editing. Without `cells` it is a metadata-only save (this folds in `nbRename`, which is removed; legacy and unreadable notebooks may still be renamed). With `cells` it replaces the draft's cells (D2). Author only (the admin reads and deletes, as before), `version` required, mismatch -> 409 "changed elsewhere", legacy or unreadable draft with `cells` -> 409 "Import a .ipynb file first" (a legacy notebook has no readable draft to edit; import-replace is the way out), `storedFormat` set, the published snapshot untouched, `cellCount`/`bytes` updated.
- `nbImport` keeps meaning "whole untrusted file". *Rejected:* generalising `nbImport` to also take edits: it sanitises everything including outputs from an untrusted source and drops notice flags, while an edit is a partial, cell-level change that must preserve stored outputs byte for byte; one action with two trust models would need modes and branching everywhere. *Rejected:* a client that sends the whole notebook back on every save (payload up to 8 MB, and it would have to resend outputs the author never touched).

### D2. Cell-level edits, outputs preserved on the server
`nbSave.cells` is an ordered list of edits `{ id, cell_type: "markdown"|"raw"|"code", source, outputs? }`. `applyEdits(stored, edits, limits)` in `src/lib/nbformat.ts` (mirrored byte for byte in `functions/src/nbformat.ts`, import-free) builds the new notebook:
- the new order is the order of `cells`; a cell whose `id` exists in the stored draft keeps its **stored outputs, `execution_count` and notice flags exactly**; a code cell with an unknown id starts with no outputs; a text cell never has outputs;
- `source` is cleaned with the same rules as import (control characters stripped, `maxCellSourceLength` enforced with a message naming the cell and the limit);
- `outputs` on a code cell is optional and means "replace this cell's outputs": `[]` is **clear outputs**; a non-empty list (what a future execution module would write, or any other source) goes through the shared output sanitiser of `sanitizeNotebook` (text/plain and the four raster image mimes only, ANSI/control stripping, per-output and per-cell limits, notice outputs for what is dropped, flag not trusted), with `execution_count` supplied alongside or null;
- ids are validated (`^[A-Za-z0-9_-]{1,64}$`, unique); a missing, malformed or duplicate id is replaced by a generated one; metadata (kernelspec, language_info) is kept from the stored draft; cell and notebook limits (`maxCellsPerNotebook`, `maxNotebookBytes` on the result) are enforced with messages naming the limit, and nothing is stored on failure;
- the result is passed through `parseStoredNotebook` before it is written, so what lands in storage is always a valid stored notebook.
The browser sends sources, order and ids (plus `outputs` only for a cell whose outputs the author cleared or a module wrote), never the untouched outputs, so a save payload is small and cannot alter other cells' outputs. `applyEdits` returns the same `ImportReport` shape for any provided outputs.
*Rejected:* re-running `sanitizeNotebook` on the whole stored notebook (loses notice flags, re-applies limits to old outputs, trusts nothing it already trusts); trusting a client-sent flag.

### D3. Execution-agnostic editor and the extension point
No execution capability exists anywhere; the editor is built so one can be added without touching its model, the stored format or the pages:
- **Pure state module** `src/lib/notebookEditorState.ts` (no React, no I/O): `EditorNotebook = { title, description, cells: EditorCell[] }`, `EditorCell = { id, cell_type, source, outputs, executionCount, outputsChanged }`, and a reducer with actions `addCell(position, type)`, `updateSource`, `moveCell`, `deleteCell`, `clearOutputs`, `setOutputs(cellId, outputs, executionCount)` and `markSaved`. Only `clearOutputs` and `setOutputs` set `outputsChanged`; `toSavePayload(state)` sends `outputs` only for those cells. Execution is represented by nothing but `setOutputs`: a data operation any producer can call.
- **Module registry** `src/lib/notebookModules.ts`: `interface NotebookModule { id: string; cellActions?(ctx: CellContext): ReactNode; notebookActions?(ctx: NotebookContext): ReactNode }`, where `CellContext` exposes the cell (read-only copy), `notebookId` and an `api` with `setOutputs(cellId, outputs, executionCount)` and `clearOutputs(cellId)`; `registerNotebookModule(module)`, `getNotebookModules()`. The registry is empty in this change: `getNotebookModules()` returns `[]`, the editor renders each registered module's `cellActions` in a fixed slot of the cell toolbar and `notebookActions` in the notebook toolbar, and renders nothing when there is none. The registry file contains no execution code and no `fetch`. A future local module would live in its own folder, register itself (feature-gated by its own availability rule such as the first version's local-only check), call `api.setOutputs` with results and rely on `nbSave` to persist and sanitise them; no change to the stored format, the reducer, the actions or the published page.
- The editor never imports anything from `notebookModules.ts` except `getNotebookModules`, and no run/interrupt/restart wording or control exists in the shipped UI. A check proves both (D7).
*Rejected:* adding run controls behind a flag (spec forbids shipping the ability); a server-side module interface (nothing server-side runs code; a future server module is a separate decision); React context-only slots without a registry (a registry keeps the module outside the editor's file set).

### D4. Routes and client API
`POST /api/notebooks/create` (`{ title? }` -> stored notebook; a static segment, which Next matches before `[id]`), `PUT /api/notebooks/[id]` becomes the save (`{ version, title?, description?, cells? }`, replacing rename), size guard for save: `Content-Length` above `maxNotebookBytes` plus 64 KB -> 413 naming the limit (a source-only payload is normally tiny; the guard also stops an oversized body before the function). Import, replace, export, publish and delete are unchanged. Client API: `createNotebook`, `saveNotebook` (replaces `renameNotebook`), snackbars "Notebook created." and "Notebook saved." (the save snackbar mentions outputs removed or cut only if the report says so).

### D5. Workspace UI
`NotebookView` becomes the editor for any readable notebook: title and description form, the cell list, Save, Export, `PublishPanel`, Delete, Replace-by-import (asks to confirm when there are unsaved edits). A cell is a card: type badge, execution count when set, a monospace auto-growing `<textarea>` for code (Tab inserts four spaces), a textarea with a rendered-preview toggle (`NotebookTextCell`) for Markdown, add-above/add-below (text or code), move up/down, delete, and for a code cell with outputs the stored outputs rendered by `OutputView` plus a "Clear outputs" button; the module slots of D3 sit in the cell toolbar. The list has "New notebook" next to "Import". Unsaved edits: a dirty flag, `beforeunload` guard, Publish disabled until saved (the public page shows the last published snapshot and publish copies the saved draft). 409 shows a reload prompt. Counters for cells and per-cell characters from the editor config. Legacy and unreadable notebooks keep the explanatory message and only Import-replace, metadata edit and Delete (D8a of the earlier change); no cell editing for them.

### D6. Limits and config
No new config key: `maxCellsPerNotebook`, `maxCellSourceLength`, `maxNotebookBytes`, `maxOutputTextBytes`, `maxImageBytes`, `maxImagesPerCell`, `maxOutputsPerCell`, `maxNotebooksPerAuthor`, title and description limits already cover creation and editing. The editor config route already returns what the UI needs.

### D7. Verification
No test runner; contract scripts: `scripts/check-nbformat-edit.mjs` (`applyEdits` matrix: editing one cell keeps every other cell and its outputs and notice flags identical, new cell blank, reorder, delete, clear (`[]`), provided outputs sanitised (HTML dropped with a notice, forged notice flag ignored, image magic bytes), id generation and de-duplication, an unknown id with outputs treated as new, each limit naming itself and storing nothing, result passes `parseStoredNotebook`, exported file has the nbformat 4.5 required fields, mirror `diff`); `scripts/check-notebook-save.mjs` (the `nbCreate`/`nbSave` handlers over the in-memory fakes: create, cap 409, version 409, another author 404, admin cannot rewrite, legacy/unreadable with `cells` -> 409 but metadata-only save works, published snapshot untouched, `cellCount`/`bytes` updated, outputs of untouched cells byte-identical); `scripts/check-notebook-ui.mjs` (reducer matrix; server-render of the presentational editor body with no module: no control or text for run/interrupt/restart/kernel; with a test-only module registered, its slot appears, proving the extension point without any execution). "Opens in JupyterLab" stays an owner check (earlier change D10). Signed-in browser flows go to the Tester.

## Risks / Trade-offs

- **Dev function redeploy**: `nbCreate`/`nbSave` exist only after the dev function is redeployed (owner step, the pipeline on merge); until then the new site build against the old function would answer "Unknown action" for create and save. Deploy order is the pipeline's (functions stage before the app).
- **Preserving outputs by id** means a client that sends a stored id with edits keeps the stored outputs; duplicating a cell in the UI must give the copy a new id (the reducer does) or it would inherit outputs, which is acceptable but undesired.
- **Large notebooks**: edits send all sources every save (up to `maxNotebookBytes`); acceptable at the configured limits, no diffing.
- **Concurrent edit**: last-writer protection is the version check; there is no merge.
- **The extension point is unexercised by real execution** -> proved only by the test module; the real module may need small additions (documented as a follow-up, not designed here).

## Migration Plan

None for stored data: created notebooks are the same stored format and legacy handling is unchanged. After merge the owner redeploys the dev function (PO runs it) and the app through the pipeline.

## Open Questions (deferrable)

- Converting a cell between code and text, and syntax highlighting: a later change.
