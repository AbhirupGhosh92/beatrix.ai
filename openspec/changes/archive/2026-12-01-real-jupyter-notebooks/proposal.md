## Why

The owner wants real Jupyter (IPython) notebooks, not a notebook editor built into the site. The first version of this feature (OpenSpec change `notebooks`, #156, PR #157) built its own cell editor and its own Python kernel. The owner decided: write and run notebooks in real JupyterLab on their own machine, and use the site only to publish them as static pages, the way blog posts are published. PR #157 is held and reworked before review.

Fixes #156.

## What Changes

- **Authoring moves to real Jupyter.** The owner writes and runs `.ipynb` files in JupyterLab on their machine (installing Jupyter is the owner's step). The site no longer has a cell editor.
- **The site imports a `.ipynb` file** (upload) as a notebook, keeping its text cells, code cells and saved outputs, and publishes it as a public read-only static page. Re-importing a new version of the file updates the notebook.
- **The site no longer runs code.** The local Python kernel, the run, interrupt and restart routes and the local-only availability rules are removed. This removes the most sensitive capability of the first version (code execution on the owner's machine from the site).
- **Safe publishing of real notebook output.** Real notebooks hold HTML, SVG and JavaScript outputs; the published page keeps text, error, image (PNG, JPEG, GIF, WebP) and table-like text outputs and drops active outputs with a visible notice, so nothing in a notebook can run script in a reader's browser.
- **Kept from the first version:** the `notebook-creator` role and `notebook:write`, the roles document, private storage in the `blog` function and bucket, publish / unpublish / delete, public `/notebook` pages and list, limits config.
- The roles document and docs drop the warning that the role can run code on the machine.

## Capabilities

### New Capabilities
- none

### Modified Capabilities
- `notebooks`: authoring becomes `.ipynb` import and management, execution is removed, publishing and safe rendering handle the standard notebook format.

## Impact

- Removed: the workspace editor and run controls, `scripts/notebook-kernel/`, `src/middleware/notebookRunner/`, run routes, the runner contract script and the runner part of `docs/DEPLOYMENT.md`/`CLAUDE.md`.
- Changed: the stored notebook format moves to the standard notebook format (nbformat 4) with a validation and sanitising step; import UI replaces the editor.
- No new cloud resource, function, secret or IAM (same `blog` function actions, same bucket). Notebooks already saved in the first version's format are not in use anywhere (PR #157 is unmerged), so no migration.
- Owner steps: install JupyterLab locally.

## Out of scope

- Running notebooks anywhere from the site (local or server); a server runner is a later, separate decision.
- Rendering HTML, SVG or JavaScript outputs, interactive widgets, notebook search, collaboration, non-Python kernels.
