# JupyterLab with the site (local setup guide)

The site has no notebook editor of its own. You edit notebooks in the **official JupyterLab** running on your machine, and the site (when you run it locally with `npm run dev`) keeps its stored copy in sync with it. This guide is for the owner. Design: `openspec/changes/jupyterlab-local-sync/design.md`.

## 1. Install or update JupyterLab (you do this, the launcher never installs)

```bash
pip install jupyterlab        # first time
pipx install jupyterlab       # alternative, isolated from other Python packages
pip install -U jupyterlab     # update to the latest release
```

## 2. Start it

```bash
npm run jupyterlab
```

This runs `scripts/jupyterlab/start.mjs`. It:

- finds `jupyter lab` (then `python3 -m jupyterlab`, then `python -m jupyterlab`); if none works it prints the install step and exits without installing anything;
- creates the notebook folder `~/BeatrixNotebooks` (change it with `BEATRIX_NOTEBOOK_DIR`);
- starts JupyterLab bound to `127.0.0.1` only, on port `8899` (change it with `BEATRIX_JUPYTER_PORT`; it never picks another port), with a random token made for this launch, no password and no CORS settings;
- lets JupyterLab open your browser itself (so the browser gets JupyterLab's login cookie); the launcher also prints the tokenised URL in case it does not open;
- writes the connection file (section 5), prints the JupyterLab version, and removes the file and stops JupyterLab when you press Ctrl+C or the process ends.

Then open a notebook from the site: **Notebooks > Open in JupyterLab**.

## 2b. Use your own JupyterLab instead (no launcher)

If you already run JupyterLab (for example on port 9000 of this machine), you do not need `npm run jupyterlab`:

1. Copy the exact URL of your JupyterLab, token included, from its tab or from its terminal output (for example `http://localhost:9000/lab?token=...`).
2. On a local run of the site, open a notebook, find the **JupyterLab address** box in the JupyterLab panel, paste the URL and press **Connect**. The site checks that JupyterLab answers and accepts the token, then stores the address and clears the box.
3. Push, status, pull and "Open in JupyterLab" now use that JupyterLab. An entered address takes precedence over the launcher's; if it stops answering the panel says so and does **not** fall back to the launcher. Press **Forget** to remove it, after which the launcher's JupyterLab (if running) applies again.

What is accepted: `http` or `https`, host exactly `localhost`, `127.0.0.1` or `[::1]` (this machine only; any port), no user name or password in the URL, and a `token=` in the URL. The part of the path before `/lab`, `/tree` and similar is kept as the base (so `/jupyter/lab?token=...` works). Anything else is refused with a message that never repeats what you pasted.

Where the token lives: only in this browser's own local storage (key `jupyter-endpoint`) and, for each request, in two request headers to the site's own server on this machine, which uses them for that request and keeps nothing. It is never stored in the cloud, never logged, never returned, never put in a link, and never sent anywhere except to that local JupyterLab. The "Open in JupyterLab" link carries no token: your browser already holds JupyterLab's login cookie from when you opened it yourself; if JupyterLab asks you to log in, paste the token there. Deployed sites (dev and prod) show no address box and refuse the headers.

## 2c. Choose the file name of a notebook

By default the site names the file it puts in your JupyterLab `<title>__<id>.ipynb` (for example `test__ad8ba922-....ipynb`). You can choose the name per notebook:

1. Open the notebook on the site (local run), find **File name in JupyterLab** in the JupyterLab panel, type a name such as `agent_loop` or `agent_loop.ipynb` and press **Save name**. `.ipynb` is added when missing. **Use automatic name** goes back to the default.
2. What is accepted: a single file name of letters, digits, spaces, dots, dashes and underscores, starting with a letter, digit or underscore (not hidden), at most 100 characters including `.ipynb`; no slashes, backslashes or `..`; names that contain the automatic `__<id>` pattern are reserved. Anything else is refused with a message that never repeats what you typed.
3. A name is **unique per author** (compared without regard to upper or lower case, because your filesystem may ignore it): if another of your notebooks already uses it, the site refuses and names that notebook.
4. The site never overwrites a file in JupyterLab silently: if a file with that name already exists when you open the notebook, it asks first.
5. **Renaming later moves nothing.** The old file stays in JupyterLab untouched; the panel says the notebook is now linked to the new name and offers **Push** to write it under that name.
6. The name is stored with the notebook on the site (the notebook record, visible only to you), never in the notebook file, the published page or an export. Saving a name needs the current `blog` function (the dev function must be redeployed after this change); if it is older the panel says the name was not stored.

## 3. What the site does and does not do

Does (local development only, signed in as a notebook author):

- Open in JupyterLab: copies the stored notebook into `~/BeatrixNotebooks` as `<title-slug>__<id>.ipynb` and opens it in JupyterLab.
- Pulls your saved changes back into the site through the normal sanitiser and limits.
- Keeps manual upload (Import) and Export available.

Does not:

- run any notebook code (JupyterLab does, on your machine; the site never does);
- start processes (you start JupyterLab with the launcher);
- offer any of this on a deployed environment (dev or prod): there the controls are absent and the hand-off routes answer 403.

## 4. How the sync works, and its limit

The site tab drives the sync. While a notebook page is open it checks JupyterLab every few seconds and when the window regains focus; when the file changed it pulls it into the site. Opening the page does one check, so edits saved in JupyterLab while the page was closed are picked up on the next visit. **There is no background sync**: with no site tab open nothing is copied. (Background sync would need a credential held by a local process; that is a separate decision.)

A pulled notebook is sanitised like any import (HTML, SVG and JavaScript outputs are dropped, size and count limits apply). If it is rejected, the message is shown and the site keeps its previous content.

Conflicts: if the site copy changed since the last sync you choose between **Use JupyterLab's version** and **Overwrite JupyterLab with the site version**. Opening a notebook never overwrites an existing local file without that confirmation, because it may hold edits that were not synced yet.

## 5. Connection file and security

`~/.beatrix-notebooks/jupyter.json` (directory mode `0700`, file mode `0600`):

```json
{ "url": "http://localhost:8899", "token": "...", "pid": 12345, "root": "/home/you/BeatrixNotebooks", "startedAt": "2026-01-01T00:00:00.000Z" }
```

- JupyterLab listens on loopback only. The token is random per launch, lives only in this file (and in the tokenised URL line the launcher prints) and is deleted when JupyterLab stops. It is read only by the local site server and never reaches the browser page or the cloud.
- `pid` is the JupyterLab process. A file whose process is gone is stale; the launcher removes it on the next start.
- The site only copies notebook JSON between JupyterLab's contents API and its own stored notebooks; it never executes content and never starts processes.
- You can still send a notebook by hand: **Import** a `.ipynb` file in the site, or **Export** one.

## 6. Troubleshooting

| Symptom | What to do |
| --- | --- |
| Site says JupyterLab is not running | Run `npm run jupyterlab` in a terminal and leave it open. |
| Launcher: "JupyterLab was not found" | Install it (section 1). |
| Launcher: "already running" | Use the running one, or stop it (Ctrl+C in its terminal) first. |
| Stale connection file | Start the launcher again; it removes a file whose process is dead. Or delete `~/.beatrix-notebooks/jupyter.json`. |
| Port busy (JupyterLab exits at start) | Another program uses 8899: stop it or set `BEATRIX_JUPYTER_PORT=8900 npm run jupyterlab`. |
| Controls missing on the notebook page | You are not on a local `npm run dev` server at `localhost`, or you are on a deployed site, by design. |
| Browser did not open | Use the tokenised URL printed by the launcher. |

## 7. Checking the real flow once

1. `pip install jupyterlab`, then `npm run jupyterlab`.
2. `npm run dev`, sign in as a notebook author, create a notebook, press Open in JupyterLab.
3. Edit a cell, save in JupyterLab (Ctrl+S), and see the site notebook update within a few seconds.
4. Stop the launcher and confirm `~/.beatrix-notebooks/jupyter.json` is gone.

`node --experimental-strip-types --no-warnings scripts/check-jupyter-launcher.mjs` tests the launcher with a fake `jupyter`. Only a real JupyterLab can prove: that the current JupyterLab accepts these `--ServerApp.*` options, that its browser opens and sets the auth cookie, that `/lab/tree/<file>` links open without a token, that the contents API answers the site's calls without CORS, and that the port-busy behavior is as described.
