# Design

## Context

See `proposal.md` and `specs/notebooks/spec.md`. Today the hand-off derives one file name per notebook, `<title-slug>__<uuid>.ipynb`, from the stored title and id: `notebookFileName(title, id)` in `src/lib/jupyterLocal.ts` (with `slugOf`, and the predicate `isSafeNotebookFileName` that accepts exactly those names), used by `fileOf()` in `src/middleware/jupyterLocal/client.ts` for status, push, pull and the open link. A notebook record is a Firestore document `notebooks/{id}` (`StoredNotebookDoc` in `functions/src/notebooks.ts`); `nbSave` is the metadata-only write (title, description, `version` 409), `summaryOf` shapes what the author sees, `nbList` already reads the author's notebooks with the single-field equality `authorEmail == <email>` and the create path counts with the same filter. The owner wants to choose the file name per notebook.

## Goals / Non-Goals

**Goals:** an optional per-notebook file name chosen in the JupyterLab panel and used by open, push, status, pull and the link; one validator shared by browser, hand-off server and the function; unique per author; no silent overwrite (existing 409 "exists" flow); renaming moves nothing and offers a push; notebooks without the field behave exactly as today.

**Non-Goals:** folders, moving or deleting files in JupyterLab, picking a file from JupyterLab's list, any new collection, index, function, cloud resource or secret.

## Decisions

### D1. Where the name lives: one optional field on the existing notebook document
`fileName?: string` on `StoredNotebookDoc` (the normalised name including `.ipynb`, e.g. `agent_loop.ipynb`; absent = automatic). It is set through the existing `nbSave` (see D3), returned only to the author (`summaryOf` and the stored notebook; never in the public header, page or `nbHeaders`/`nbPublicGet`, whose field lists are explicit) and never part of the notebook content (`draft.json`/`published.json` and exports are untouched). This is a small optional field on a document the function already owns, which the proposal accepts; **no new collection, index, function, cloud resource, IAM or secret** is needed (flagged to the PO as a stored-data FYI only). Old documents have no field and keep working.
*Rejected:* storing it in the notebook JSON (it would travel to JupyterLab and to published pages, and `sanitizeNotebook` would drop it); a separate collection for names (new data, and a uniqueness index); the browser's `localStorage` (the owner asked for a stored per-notebook setting, and the name must be unique per author across browsers).

### D2. One validator, three places (`parseJupyterFileName`)
New pure module `src/lib/jupyterFileName.ts` (no imports), mirrored byte for byte in `functions/src/jupyterFileName.ts` and diff-checked by a contract script, used by the browser form, by the hand-off server and by the function. Input: a string, trimmed; the empty string means "automatic" (`{ ok: true, name: null }`). Otherwise the result is `{ ok: true, name }` with the normalised file name, or `{ ok: false, reason }` with a fixed reason that never contains the input. Rules, applied to the trimmed text:
- a single name: no `/`, no `\`, no `..`, no other characters than letters, digits, space, dot, dash and underscore (`[A-Za-z0-9._ -]`), no control characters;
- the first character is a letter, digit or underscore (so not hidden, not a dash-leading name); no leading or trailing space or dot in the stem;
- `.ipynb` is appended when missing (a trailing `.ipynb`, case-insensitive, is normalised to lowercase `.ipynb`); the stem must not be empty; the final name is at most 100 characters;
- names containing the automatic pattern `__<uuid>` (a 36-character hex UUID) are **reserved** and refused, so a chosen name can never equal another notebook's automatic name (no collision check against automatic names is needed);
- case does not matter for uniqueness (JupyterLab may run on a case-insensitive filesystem): uniqueness compares the lower-cased name.
`isSafeNotebookFileName` becomes "the automatic pattern OR a name that passes `parseJupyterFileName` unchanged (`name === normalised name`)"; `notebookFileName(title, id)` stays as the automatic name; a new `fileNameFor(stored)` picks the chosen name when present and valid, else the automatic one. A stored `fileName` that fails validation (a tampered or hand-edited document) is not silently replaced: the hand-off answers 409 "This notebook's file name is not valid. Choose another." and writes nothing. The hand-off therefore only ever writes and reads one validated single-segment name at the top level of JupyterLab (contents path `/api/contents/<name>`, encoded per `encodeURIComponent`, no folder).

### D3. Setting the name: `nbSave` takes `fileName`, uniqueness inside its transaction
`nbSave { id, version, title?, description?, fileName? }`: `fileName` absent leaves it unchanged; `null` or `""` clears it (back to the automatic name); a string is validated with the mirrored parser (400 with the fixed reason) and normalised. Only the author may set it (unchanged rule), a legacy or unreadable notebook may not get one (409 "Import a .ipynb file first." since it cannot be opened in JupyterLab). **Uniqueness without a new index:** inside the existing transaction, read the author's notebooks with the same single-field equality query the function already uses (`authorEmail == email`, so no composite index; at most `maxNotebooksPerAuthor` documents, default 100) and refuse with 409 "That file name is already used by the notebook "<title>"." when another document's lower-cased `fileName` equals the new one (the title is the author's own). Because the transaction reads those documents, two concurrent saves that would collide make Firestore retry one of them, so the check is race-safe. The version bump and `updatedAt` follow the existing metadata save; the published snapshot fields and the draft object are untouched.
*Rejected:* a uniqueness field on a separate document or an index (tier 2); checking only in the browser (the function is authoritative); letting `nbSave` accept `fileName` silently on an old function (see Risks).

### D4. Hand-off changes
`fileOf(stored)` becomes `fileNameFor(stored)` (D2); status, push, pull and `openUrl` use it unchanged otherwise. The no-silent-overwrite rule is the existing one: push refuses an existing file with 409 `exists` unless `force`, and the UI confirms (the site cannot know whether that file was this notebook's own, so it always asks). Renaming moves nothing: the old file stays in JupyterLab untouched; the page's per-notebook sync record in `localStorage` gains the `fileName` last synced with, so when the effective name differs the panel says "This notebook is now linked to `<new name>`; `<old name>` stays in JupyterLab untouched. It is not in JupyterLab under the new name yet" and offers **Push**. A metadata-only save bumps the notebook version, so after saving a file name the page re-baselines the sync record's version when it was in sync (otherwise the next poll would show a false "changed on the site" conflict).

### D5. UI
In the JupyterLab panel (local runs only, unchanged availability), a **File name in JupyterLab** field per notebook (placeholder: the automatic name; `agent_loop` or `agent_loop.ipynb` both accepted), *Save name* (client-side `parseJupyterFileName` for instant feedback with the fixed reasons, then `saveNotebook` with the current version; the function's 409 "already used by <title>" is shown as is), a *Use automatic name* action that clears it, the effective name shown next to Open in JupyterLab, and the rename notice with *Push* of D4. Nothing renders on deployed environments. The name is also shown in the read-only header of the notebook page only in the panel (not on the public page).

### D6. Function change and deploy
The function changes (`nbSave`, `summaryOf`, `jupyterFileName.ts`), so **the dev `blog` function must be redeployed** after merge (the PO asks the owner, who approves each dev deploy), from the feature worktree, and the deploy is verified by listing the new source zip for `lib/notebooks.js` and `lib/jupyterFileName.js` (the earlier incident built from the wrong checkout). The pipeline deploys the functions stage before the app.

### D7. Verification
Contract scripts: `scripts/check-jupyter-file-name.mjs` (parser matrix: accepted `agent_loop`, `agent_loop.ipynb`, `Agent Loop 2`, `a.b-c_d`, `_private`, `AGENT.IPYNB` normalised to `AGENT.ipynb`... (lowercase suffix only), 100-character final name; refused empty stem, `.hidden`, `a/b`, `a\b`, `..`, `a..b`, `-x`, leading/trailing space or dot in the stem, non-ASCII, control characters, over 100, `x__<uuid>`, `.ipynb`, non-strings; no `reason` ever contains the input; the mirror `diff` is empty); the extended `scripts/check-notebook-save.mjs` over the in-memory fakes (set, clear, absent = unchanged, normalisation, case-insensitive uniqueness with the 409 naming the other notebook's title, own name re-save allowed, another author's name allowed, reserved automatic pattern refused, legacy notebook refused, version 409, summary has `fileName` only for the author and public headers/pages never, old documents unaffected; the fakes must support the transaction query); the extended `scripts/check-notebook-jupyter.mjs` (the chosen name drives status, push, pull and `openUrl`; automatic name when absent; an invalid stored name gives 409 and no request to JupyterLab; the name is always one safe segment; existing-file 409 flow unchanged; the old automatic-name tests still pass); the UI check renders the field states and the rename notice. Real-JupyterLab behaviour stays an owner/Tester check; signed-in flows go to the Tester.

## Risks / Trade-offs

- **App deployed before the function**: an old function ignores the unknown `fileName` field and `nbSave` would appear to succeed; the UI compares the returned `fileName` with what it sent and shows "the server did not store the file name (redeploy the dev function)" instead of pretending. The pipeline order (functions first) avoids it.
- **Uniqueness reads the author's notebooks inside a transaction** (up to `maxNotebooksPerAuthor` documents per rename); acceptable for a rare action and index-free.
- **Names are unique per author but JupyterLab is shared across them**: two authors (or a manually created file) can collide in the owner's JupyterLab; the 409 `exists` confirmation protects against silent overwrite.
- **Case-insensitive uniqueness** may refuse `Agent.ipynb` when `agent.ipynb` exists although a case-sensitive filesystem would allow both; intended.

## Migration Plan

None: the field is optional and absent on every existing document. After merge: the dev function redeploy (PO/owner), then the app through the pipeline.

## Open Questions (deferrable)

- Whether the public page or export should ever use the chosen name as its download name: not in this change.
