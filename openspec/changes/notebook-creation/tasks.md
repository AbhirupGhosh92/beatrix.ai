# Tasks

Waves run in order: **W1** group 1 (builder-1), **W2** group 2 (builder-2), **W3** group 3 (builder-3), **W4** group 4 (architect). Sequential on purpose: the edit semantics, the function and routes, and the UI each build on the merged earlier group so every branch compiles. File sets do not overlap. Each group ends with `npm run check` (and `npm run functions:build` when it touches `functions/`) passing. Decisions are `D1`..`D7` in `design.md`; the merged import-and-publish code is the starting point. No task adds anything that runs code.

## 1. Edit semantics in the standard format (owner: builder-1, W1)

File set: `src/lib/nbformat.ts`, `functions/src/nbformat.ts` (byte-for-byte mirror, import-free), `scripts/check-nbformat-edit.mjs`.

- [x] 1.1 Add `blankNotebook()` (one empty code cell, valid stored notebook), the edit types and `applyEdits(stored, edits, limits) -> { notebook, report }` per D2 (order from the edit list, stored outputs/execution_count/notice flags kept for known ids, unknown-id code cells blank, `outputs` provided = replace through the shared output sanitiser with the notice flag not trusted, `[]` = clear, source cleaning and `maxCellSourceLength`, id validation/generation/de-duplication, stored metadata kept, cell and byte limits with messages naming them, result checked with `parseStoredNotebook`), export unchanged. Verify: `check-nbformat-edit.mjs` (run: `node --experimental-strip-types --no-warnings scripts/check-nbformat-edit.mjs` after `npm run functions:build`) covers every case listed for it in D7 and the mirror `diff` is empty; the existing `scripts/check-nbformat.mjs` still passes; `npm run check`, `npm run functions:build`.

## 2. Create and save: function, service, routes, client API (owner: builder-2, W2; needs 1 merged)

File set: `functions/src/notebooks.ts`, `functions/src/blog.ts` (header comment only), `src/middleware/notebookService.ts`, `src/lib/notebookResponses.ts`, `src/app/api/notebooks/create/route.ts` (new), `src/app/api/notebooks/[id]/route.ts`, `src/store/api.ts`, `src/store/notifications.ts`, `scripts/check-notebook-save.mjs` (new).

- [ ] 2.1 Function actions per D1: `nbCreate` (blank notebook, shared cap helper, `storedFormat`), `nbSave` (author only, version 409, legacy/unreadable draft with `cells` 409 "Import a .ipynb file first", metadata-only save for any notebook, `cells` through `applyEdits` with the forwarded and re-validated limits, published snapshot untouched, `cellCount`/`bytes`/`version` updated, rollback of the document if the object write fails as in `nbImport`), remove `nbRename`; `nbImport`, list/get/delete/publish/unpublish/headers/publicGet unchanged. Verify: `npm run functions:build`; `check-notebook-save.mjs` over the in-memory fakes as listed in D7 (and the existing `check-notebook-import.mjs` still passes after `nbRename` is replaced).
- [ ] 2.2 Service, routes and client API per D4: `POST /api/notebooks/create`, `PUT /api/notebooks/[id]` as the save with the `maxNotebookBytes + 64 KB` `Content-Length` guard (413 naming the limit), `notebookGuard` checks, no-store, 404 when disabled; `createNotebook` and `saveNotebook` (replacing `renameNotebook`) in `store/api.ts`, snackbars in `notifications.ts`; `StoredNotebook` and the save payload types in `notebookResponses.ts`. Verify: `npm run check`, `npm run build` (retry once if only the Next `upgrade --agent=security` nudge exits 1; do not run the upgrade); dev-server anonymous `POST /api/notebooks/create` and `PUT /api/notebooks/x` -> 401 (state plainly that signed-in calls were not run if no session).

## 3. Editor UI and extension point (owner: builder-3, W3; needs 2 merged)

File set: `src/lib/notebookEditorState.ts` (new), `src/lib/notebookModules.ts` (new), `src/components/notebooks/NotebookView.tsx`, `NotebookEditorBody.tsx` (new, presentational), `CellEditor.tsx` (new), `NotebookList.tsx`, `NotebooksPage.tsx`, `PublishPanel.tsx`, `ImportPanel.tsx` (confirm-on-unsaved hook only if needed), `src/styles/components/notebook-editor.css` (new), `src/index.css` (one `@import`), `scripts/check-notebook-ui.mjs` (new), `docs/pr-assets/156/`.

- [ ] 3.1 State and extension point per D3: the pure reducer and `toSavePayload` (duplicate gives a new id; only `clearOutputs`/`setOutputs` mark outputs for sending), the empty module registry with the `NotebookModule` interface and slots; no execution code, no `fetch`, no run wording in the registry. Verify: `check-notebook-ui.mjs` reducer matrix (add above/below, move, delete, update, clear, setOutputs, duplicate id, payload contents) passes.
- [ ] 3.2 Editor per D5: `NotebookEditorBody` (cells, toolbars, module slots rendered from `getNotebookModules()`), `CellEditor`, `NotebookView` wiring (title/description, Save via `saveNotebook`, dirty flag and `beforeunload`, 409 reload prompt, Publish disabled while dirty, Export, Delete, Replace-by-import with confirm when dirty), "New notebook" in the list via `createNotebook`, legacy and unreadable notebooks keep the explanatory message with no cell editing. Verify: `npm run check`, `npm run build`; `check-notebook-ui.mjs` server-renders `NotebookEditorBody` with no module and asserts no run/interrupt/restart/kernel control or text, then with a test-only module registered asserts its slot appears (extension point proven, nothing executes).
- [ ] 3.3 Browser verification only if a signed-in notebook-creator/admin session on a dev project is available (no credentials may be invented or requested), otherwise state plainly what was not run: scenarios Create and edit, Edit an imported notebook, Cell management, Clear outputs, Created notebook exports, Save too large, No run controls; screenshots narrow and desktop, both themes, under `docs/pr-assets/156/`. Verify: the report lists each scenario as run or not run.

## 4. Docs and scripts (owner: architect, W4)

File set: `package.json`, `CLAUDE.md`, `docs/ROLES.md`, `docs/DEPLOYMENT.md`, `README.md` (via the hook).

- [ ] 4.1 Add the three new check scripts to `check:notebooks`; run it with `npm run check`, `npm run build`, `npm run functions:build`. Verify: all pass.
- [ ] 4.2 Docs: `CLAUDE.md` Notebooks section (create and edit on the site over the stored format, `nbCreate`/`nbSave`, `applyEdits` preserving untouched outputs, the extension point and the rule that no execution exists, the removed `nbRename`), `docs/ROLES.md` (the role still cannot run code), `docs/DEPLOYMENT.md` (dev function redeploy needed for create/save; no new resource). Verify: `grep -n "nbRename" CLAUDE.md docs` finds nothing; `node scripts/update-readme.mjs` leaves no diff after commit.
- [ ] 4.3 Scenario map for the Tester (every scenario in `specs/notebooks/spec.md` to its verification, and which cannot be run here: signed-in browser flows, JupyterLab opening an export) and the post-merge owner steps (redeploy dev function and app through the pipeline). Verify: the table is in the report to the PO.

## Workflow follow-up

- The owner approves the change, then group 1 starts. The PO archives `notebook-creation` before the PR is ready.
