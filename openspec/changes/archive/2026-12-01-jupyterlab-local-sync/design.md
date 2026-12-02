# Design

## Context

See `proposal.md` and `specs/notebooks/spec.md`. Starting point (merged on this branch): sanitised nbformat 4.5 storage in the `blog` function and bucket, `nbImport` (create or author-only replace through `sanitizeNotebook`, version 409), `nbCreate`/`nbSave` (create blank; save with `cells` through `applyEdits`), export, publish, legacy handling, a React cell editor with a reducer and an empty module registry. The owner rejected the editor: they want the **official, latest JupyterLab** running locally, with the site syncing notebooks with it, no hand-made download and upload on the normal path, and no code execution by the site.

Constraints that decide the design:
- **Auth.** Anything that writes to the site must do so as the signed-in notebook creator. Today that is the `__session` cookie the browser sends (httpOnly, 5 days, verified by the function on every call). A *separate* local process has no such identity; giving it one means a credential for a local process (tier 2, owner decides).
- JupyterLab is a Python package the owner installs (not installed on this machine; `python3` 3.14, no `jupyter`). Its server has a documented REST contents API (`/api/status`, `GET/PUT /api/contents/<path>`) protected by a token; a launched server prints a tokenised URL and a browser that opened it holds an auth cookie.
- The first version proved a safe pattern for local-only features (server environment check, loopback host, same-origin, `notebook:write`) which this design reuses, minus any process spawn or code execution.

## Goals / Non-Goals

**Goals:** remove the site's own editor; official JupyterLab opens a site notebook with one click; saving in JupyterLab brings the notebook back to the site through the same sanitiser and limits; the owner never hand-carries files on the normal path; manual upload/export remain; deployed environments offer no hand-off; no new cloud resource, function, secret, IAM or long-lived credential; the site's server never runs notebook code and never starts a process.

**Non-Goals:** background sync with no site tab open (needs a credential for a local process, tier 2, see D2); a server-side Jupyter; JupyterLite; collaboration; installing JupyterLab for the owner (an owner step, the launcher only checks); real-time conflict merge.

## Decisions

### D1. Mechanism: the site's local server talks to the owner's JupyterLab; the browser stays the sync trigger
JupyterLab is started by the owner with a small launcher (D3). The **site's server on a local run** (the same Next process the owner already runs with `npm run dev`) makes loopback HTTP calls to that JupyterLab's contents API. All sync routes run **inside the signed-in user's request**, so the existing session cookie is the only identity: the route reads the notebook from JupyterLab, then calls the existing `nbImport` replace through the existing service with *that request's* cookie. No credential is created, stored or handed to anything.
- **Push (site -> JupyterLab):** `POST /api/notebooks/[id]/jupyter/push`: the server loads the stored draft with the caller's cookie (`nbGet` ownership rules), exports it (`exportNotebook`), and `PUT`s `<slug>__<uuid>.ipynb` into JupyterLab's root through its contents API; it answers with the JupyterLab URL `<base>/lab/tree/<file>`. The browser opens that URL in a new tab.
- **Status:** `GET /api/notebooks/[id]/jupyter/status?since=<last_modified>`: `{ running, exists, lastModified, changed }` from `GET /api/contents/<file>?content=0`.
- **Pull (JupyterLab -> site):** `POST /api/notebooks/[id]/jupyter/pull` `{ baseVersion }`: the server reads the file (`type=notebook&content=1`), checks its size against `maxImportBytes` (413 naming the limit) and replaces the site notebook with the existing import-replace path (sanitiser, limits, version check). A rejected pull returns the sanitiser's message and **keeps the previous site content** (spec "Rejected save"). A site version newer than `baseVersion` is a 409 "changed on the site" and the UI offers *Use JupyterLab's version* (re-pull with the fresh version) or *Overwrite JupyterLab with the site version* (push with `force`).
- **When it runs:** the notebook page, while open, polls `status` every 3 s (and on window focus) and calls `pull` automatically when `changed` is true and the site version equals the last synced one; opening the page does one `status` check, so edits saved in JupyterLab while the page was closed are picked up on the next open. This is the honest limit: **the site tab (or the next visit) drives the sync; there is no background daemon**.
- **Manual fallback stays:** upload/replace by file, export download.
*Rejected:*
1. **A local companion that syncs a folder with the site API** (watcher + a site credential): works with no tab open, but needs a credential held by a local process (an API key, a refresh token or a minted short-lived token, which also needs a signing secret or a new store), so it is a tier-2 owner decision; offered as the follow-up if background sync is wanted.
2. **The site starts JupyterLab itself** (spawns `jupyter lab` from the Next server): one-click, but it puts process creation in the web server, needs the first version's safeguards, and widens what a mistake or a bug can do; also tier 2 by the owner's rule. The launcher in D3 gives the same convenience as one owner-run command.
3. **The site only links to JupyterLab:** fails the "no hand-made download/upload" requirement.
4. **Browser calls JupyterLab directly** (CORS + token in the page): puts JupyterLab's token in the browser and needs `allow_origin` tuning on the owner's server; the server-to-server route keeps the token on the server, needs no CORS and uses the same session as every other site action.
5. **File System Access API sync** (page watches a local folder): Chromium only, permission prompt per session, owner picks the folder by hand.
6. **A Jupyter server extension that POSTs to the site:** needs a credential in a Python package and an install step.

### D2. Auth and credentials: none created (nothing to escalate for the chosen design)
- The site is reached only through the user's own session; the sync routes require `notebook:write` and an ownership check on every call.
- The Jupyter token is **per launch**, random, lives in a `0600` file in the owner's home (`~/.beatrix-notebooks/jupyter.json`, written by the launcher, deleted when it exits) and is read only by the local site server; it never reaches the browser or the cloud. It is a credential of the owner's own JupyterLab on loopback, not a credential for the site, and not handed to any process that did not already hold it. (Flagged to the PO as an FYI because it is token-shaped; no decision needed.)
- Background (tab-less) sync would require a site credential in a local process: **not designed here; tier 2**, escalated to the PO as an optional follow-up.

### D3. The launcher: `npm run jupyterlab` (owner-run, not site code)
`scripts/jupyterlab/start.mjs`: finds the official JupyterLab (`jupyter lab`, falling back to `python3 -m jupyterlab`; if absent, prints the owner's install step and exits non-zero; it never installs), creates the workspace folder (default `~/BeatrixNotebooks`, override `BEATRIX_NOTEBOOK_DIR`), generates a 32-byte random token, starts `jupyter lab` bound to `127.0.0.1` on a fixed port (default 8899, `BEATRIX_JUPYTER_PORT`) with `--ServerApp.token`, `--ServerApp.root_dir`, `--ServerApp.password=''`, no CORS (`allow_origin` left unset: the browser never calls it), and `--ServerApp.open_browser=True` so the owner's browser receives JupyterLab's auth cookie (the later `/lab/tree/...` links from the site then open without a token in the URL), writes the `0600` connection file `{ url, token, pid, root, startedAt }`, forwards the child's output, and removes the file and stops the child on exit or signal. It runs with the owner's normal environment (it *is* their JupyterLab). It prints "Open a notebook from the site (Notebooks > Open in JupyterLab)". The owner installs JupyterLab themselves (`pip install jupyterlab`, documented in `docs/JUPYTERLAB.md`); "latest" is the owner's `pip install -U jupyterlab`, and the launcher prints the installed version.
*Rejected:* installing JupyterLab from the launcher (a download/execute step the owner should own); bundling a pinned copy (not "latest").

### D4. Local-only availability and request checks (reused from the first version, without execution)
`localHandoffAvailable(env)` (pure, in `src/lib/jupyterLocal.ts`): true only when `NODE_ENV === 'development'` and none of `K_SERVICE`, `K_REVISION`, `K_CONFIGURATION` is set (Cloud Run / App Hosting); the decision comes from the server's own environment, never a client header. Every hand-off route additionally requires: a verified session with `can(role, 'notebook:write')`, notebook config `enabled`, the request `Host` is loopback (`localhost`, `127.0.0.1`, `[::1]`), `Content-Type: application/json` on POST, same-origin `Origin` when sent, a valid notebook id owned by the caller (checked through `nbGet` with the caller's cookie, so another author's id is a 404), and for the connection file: it must live at the fixed path, parse to `{ url: http://localhost|127.0.0.1:<port>, token: [A-Za-z0-9_-]{16,128}, pid, root }`, and the JupyterLab responds to `/api/status`. Otherwise the route answers 403 (not local) or 503 "JupyterLab is not running. Start it with `npm run jupyterlab`" and `GET /api/notebooks/jupyter` returns `{ available: false }` or `{ available: true, running: false }` so the UI shows or hides the controls. On dev and prod `available` is false: no control is rendered and every hand-off route answers 403 before reading any file or making any request. The routes never spawn a process and never execute notebook content; they only copy JSON between the contents API and the existing site actions.
- **Path safety:** the file name is built only from `slug(title)` (`[a-z0-9-]{0,40}`) plus `__` plus the validated UUID plus `.ipynb`; the contents API path is that single name (no separators), so traversal is impossible; the server refuses to overwrite a local file that exists on `push` unless `force: true` (the UI confirms), because it may hold unsynced edits.

### D5. Removing the editor, keeping what stays
Removed: `NotebookEditorBody`, `CellEditor`, `src/lib/notebookEditorState.ts`, `src/lib/notebookModules.ts`, their CSS, `scripts/check-notebook-ui.mjs`, `applyEdits` in `nbformat.ts` (and the mirror) and `scripts/check-nbformat-edit.mjs`, the `cells` path of `nbSave` (it stays as the metadata-only save of title and description, `nbCreate` and `blankNotebook()` stay: "New notebook" creates a blank stored notebook that is then pushed to JupyterLab), the `cells` payload type and the client code that sent them, and the editor docs. `NotebookView` goes back to read-only `NotebookContent`, title and description form, Export, Publish panel, Delete, Replace-by-import, plus the new hand-off panel (D6). Legacy and unreadable notebooks keep the explanatory message and show no hand-off.

### D6. UI
Notebook page: a **JupyterLab panel** (rendered only when `GET /api/notebooks/jupyter` says `available`): *Open in JupyterLab* (push if the local file is missing, then open `<base>/lab/tree/<file>` in a new tab; the tab is opened synchronously from the click to survive popup blockers), a sync state line (`Synced <time>`, `Changes in JupyterLab: syncing...`, `JupyterLab is not running: start it with npm run jupyterlab`, `Rejected: <sanitiser message>`), *Sync now*, and the conflict choices of D1. "New notebook" asks for a title, calls `createNotebook`, and when available continues with Open in JupyterLab (otherwise the notebook opens read-only with Import as the way to fill it). The last synced `lastModified` and site version per notebook live in `localStorage` (a per-browser convenience; losing it only causes one extra pull). Deployed: the panel is absent and everything else works.

### D7. Server-ready, limits and config
Nothing here blocks a later server-side Jupyter: the stored format, sanitiser, routes' auth model and the status/push/pull contract are independent of where JupyterLab runs (a future server variant would replace the loopback base URL and connection file with its own). No new config key is needed (`maxImportBytes` already bounds a pull); the editor config response keeps what it had.

### D8. Verification
No test runner; contract scripts: `scripts/check-notebook-jupyter.mjs` (a stub Jupyter contents API server on a random loopback port with token auth, exercising availability matrix, host and origin matrix, connection-file validation (bad URL, short token, stale file), push (new, refuse existing, force), status, pull (valid notebook replaced through the sanitiser, hostile outputs dropped, oversized file 413, invalid file rejected with the previous content kept, version conflict 409), path traversal and slug cases, another author's id 404, deployed env 403 before any file or network access), and `scripts/check-jupyter-launcher.mjs` (a fake `jupyter` on PATH records its arguments: loopback bind, token set, root dir, connection file `0600` and removed on exit, missing Jupyter gives the install message and non-zero exit). The real protocol (CORS-free contents API, auth cookie behaviour, `/lab/tree/` link) can only be proven against a real JupyterLab: that check is run by the Tester or the owner **after the owner installs JupyterLab** (we ask the owner to install it before the build starts so builders can run it; without it those checks are reported as not run). Signed-in browser flows go to the Tester.

## Risks / Trade-offs

- **Sync needs the site tab (or the next visit).** Edits saved in JupyterLab sit in the local file until the page polls or is reopened; mitigated by auto-check on open and clear state text. Background sync is the tier-2 follow-up.
- **Local overwrite**: pushing the site version over a local file with unsynced edits -> refused unless forced with confirmation.
- **Token file on disk (per launch, `0600`, loopback, deleted on exit)** -> stale file handled by the `/api/status` probe.
- **JupyterLab API drift**: the contents API is stable and versioned; the client uses only `status` and `contents` and treats any other response as "not running or incompatible".
- **Dev function redeploy**: `nbCreate`/`nbImport` paths already exist; removing the `cells` path of `nbSave` needs the function redeployed to stop accepting it (harmless if not; owner step).
- **Local origin only**: the dev server runs on `localhost:3000`; if the owner serves it from another host the loopback-host check refuses.

## Migration Plan

None for stored data (same format). Owner steps after merge: install JupyterLab (`pip install jupyterlab`), run `npm run jupyterlab`, redeploy the dev function and app through the pipeline.

## Open Questions (deferrable)

- Whether to add background sync later (tier 2: needs a credential for a local process).
- A one-click "Start JupyterLab" from the site (tier 2: process start from the site).
