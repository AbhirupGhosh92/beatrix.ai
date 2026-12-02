## Why

After the real-Jupyter rework (change `real-jupyter-notebooks`), a notebook can only be imported from a `.ipynb` file. The owner also wants to create a notebook directly on the site, with text and code cells. Running code on the site is not wanted for now; the owner wants the creation part to be built so that a local execution module can be added later without redoing it.

Fixes #156.

## What Changes

- **Create a notebook on the site:** a notebook creator can create a blank notebook, add, edit, move and delete text and code cells, and save it. It is stored in the same standard notebook format as imported ones, so it can be published, exported and opened in JupyterLab.
- **Imported and created notebooks are the same thing:** an imported notebook can be edited cell by cell too; an edit keeps the saved outputs of other cells; the author can clear a code cell's outputs.
- **No execution now.** Code cells are edited as text; no run, interrupt or restart controls and no kernel. Nothing in this change adds the ability to run code anywhere.
- **Execution-agnostic by design:** the editor, the cell model and the stored format must not depend on any execution capability. A later local execution module (owner's machine) can be plugged in and add run controls without changing the editor's cell model, the stored format or published pages. The extension point is part of this change; the execution module is not.

## Capabilities

### New Capabilities
- none

### Modified Capabilities
- `notebooks`: authoring gains creating and editing cells on the site; a requirement states the editor works without execution and stays open to a later local execution module.

## Impact

- Adds back a cell editor (the earlier in-site editor was removed by `real-jupyter-notebooks`; this one edits the standard notebook format, not the first-version format), a create action and a cell-level save on the existing `blog` function actions (design to say whether `nbImport` is generalised), and the workspace UI.
- Same storage, same bucket, same publish and public pages, same sanitiser (a saved edit goes through the same validation and limits). No new cloud resource, function, secret or IAM.
- Docs: `CLAUDE.md`, `docs/ROLES.md` (the role still cannot run code), `docs/DEPLOYMENT.md` as needed.

## Out of scope

- Running code (local or server), run controls, kernel selection, and any execution module itself.
- Rich-text cell editing, drag-and-drop between notebooks, collaboration, version history beyond what exists, rendering of HTML/SVG/JavaScript outputs.
