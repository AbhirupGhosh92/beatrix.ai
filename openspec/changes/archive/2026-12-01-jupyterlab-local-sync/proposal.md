## Why

The owner tried the site's own cell editor (change `notebook-creation`) and does not want it: it is a custom React interface, not a real notebook. They want the official, current JupyterLab, with code completion and everything it offers, to create and edit notebooks, and to save and upload them from the website. They chose: real JupyterLab runs locally on their machine, and the site syncs notebooks with it. Running code stays local; the site itself never runs code.

Fixes #156.

## What Changes

- **Remove the site's own cell editor** and its extension-point module registry. The site keeps no notebook editing UI of its own.
- **Create a notebook from the site and work on it in the official JupyterLab.** "New notebook" on the site creates a blank notebook and offers to open it in the author's local JupyterLab. Editing, running, completion and everything else happen in JupyterLab. The author installs JupyterLab (owner step).
- **Sync with the site.** A notebook edited and saved in the local JupyterLab goes back to the site as the same stored notebook (same sanitiser and limits), and a site notebook can be opened in JupyterLab. The mechanism is the Architect's design (see Constraints); the owner should not have to download and upload files by hand for the normal path. Manual upload and download of `.ipynb` stay as a fallback.
- **Keep:** the `notebook-creator` role, import and replace by upload, list, read-only view, title and description edit, export, publish and unpublish, public pages, safe rendering, limits, storage, roles document.
- **Safety rule:** the site's own server never executes notebook code. Execution happens only in the author's own JupyterLab, outside the site. The JupyterLab hand-off is offered only on a local run of the site; deployed environments still create, import, view and publish but offer no hand-off.

## Constraints for the design (owner decisions already made)

- Official JupyterLab, latest version, not a rebuilt or embedded imitation.
- Local only for now; a server-side option may come later and must not be blocked.
- Escalate to the PO, do not decide, anything that needs a new cloud resource, function, secret, long-lived credential or token handed to a local process, or any code that starts processes from the site (if the site starts JupyterLab it must keep the first version's safeguards: local-only environment check, `notebook:write` on every request, loopback host, same-origin, scrubbed environment).

## Capabilities

### New Capabilities
- none

### Modified Capabilities
- `notebooks`: authoring moves to the official JupyterLab with sync; the site's own cell editor and execution-agnostic module requirement are removed.

## Impact

- Removed: `NotebookView` cell editing, editor state and module registry, `nbSave` cells path (design decides what to keep for metadata and sync).
- Added: the local hand-off and sync, the New notebook flow, owner setup instructions (install JupyterLab).
- Same storage, same bucket and `blog` function actions where possible. Docs: `CLAUDE.md`, `docs/ROLES.md`, `docs/DEPLOYMENT.md`.

## Out of scope

- A server-side Jupyter or kernel, JupyterLite, running notebooks on the site or deployed environments, real-time collaboration, rendering HTML/SVG/JavaScript outputs on published pages.
