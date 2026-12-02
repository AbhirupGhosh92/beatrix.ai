## Why

The site names the file it writes into the owner's JupyterLab `<title-slug>__<id>.ipynb`, for example `test__ad8ba922-....ipynb`. The owner wants to choose the file name themselves, for instance `agent_loop.ipynb`.

Fixes #156.

## What Changes

- **A file name field per notebook**, in the JupyterLab panel of the notebook page. The owner types the name of the notebook file (for example `agent_loop` or `agent_loop.ipynb`); the site uses it when it opens the notebook in JupyterLab and when it syncs back. Empty means the current automatic name.
- **Safe names only:** a single file name of letters, digits, spaces, dots, dashes and underscores, ending in `.ipynb` (added when missing), not hidden (no leading dot), at most 100 characters, no slashes, no backslashes, no `..`. Anything else is refused with a message.
- **No silent overwrite.** If a file with the chosen name already exists in JupyterLab and the site did not put it there for this notebook, the site asks before overwriting (as it does today); it never overwrites another notebook's file.
- **Renaming later** does not move or delete the old file. The site says the notebook is now linked to the new file name and offers to push it.
- Two notebooks of the same author cannot use the same file name, so syncing never mixes them up.
- The name is stored with the notebook as a small extra field (see Constraints), and shown in the panel.

## Constraints for the design

- The file name is notebook metadata. The owner asked for this, so a new optional field on the existing notebook record is accepted; the Architect decides the exact place (the existing notebook document and its save path), keeps old notebooks working with no field, and flags anything beyond a small optional field (a new collection, index, function or cloud resource is a tier-2 decision for the PO, and for the owner).
- Validate on the browser and again on the server and in the function that stores it; the hand-off must only ever write and read that one validated name at the top level of the chosen JupyterLab (no path pieces).
- The existing automatic name must keep working for notebooks with no chosen name.

## Capabilities

### New Capabilities
- none

### Modified Capabilities
- `notebooks`: the author can choose the notebook's file name in JupyterLab.

## Impact

- Hand-off client and routes, the panel, the notebook record and its save, name validation shared by browser and server, `docs/JUPYTERLAB.md`, contract scripts. Dev functions need a redeploy if the function changes (the PO asks the owner first).

## Out of scope

- Folders, moving or deleting files in JupyterLab, importing a file by name from JupyterLab's file list.
