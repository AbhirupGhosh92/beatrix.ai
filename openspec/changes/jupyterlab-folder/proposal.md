## Why

The site writes and reads notebook files at the top level of the owner's JupyterLab. The owner's JupyterLab was started in a folder of their own, and they want to say where inside it the site's notebooks live. The first real test of the sync against their JupyterLab also failed with a misleading message, which may be related to where the file lands.

Fixes #156.

## What Changes

- **A folder setting next to the JupyterLab address.** In the JupyterLab panel the owner can enter a folder, a path inside JupyterLab (relative to the folder JupyterLab was started in, for example `notebooks/beatrix`). Empty means JupyterLab's top level, as today. Notebooks are pushed to, checked in, and pulled from that folder, and "Open in JupyterLab" opens that folder's file.
- The folder is created in JupyterLab if it does not exist yet.
- **Safe values only:** a relative path of plain folder names. Absolute paths, `..`, hidden names, backslashes and odd characters are refused, so the site can only touch files below that folder in the owner's JupyterLab.
- The folder is kept with the address in the browser's local storage (not the cloud, not the server), and applies to both an entered address and the launcher.
- A notebook already pushed to another folder is not moved; the site says that it is not in the chosen folder yet and offers to push.

## Constraints for the design

- The folder is a path inside JupyterLab's own root (the Jupyter contents API is relative to its root); the site cannot know or change the real disk folder. If the owner meant the absolute disk folder JupyterLab was started in, say so: it cannot be set from the site, and the message should tell them to start JupyterLab in the folder they want. Do not guess; the PO will ask.
- Reuse the parser rules and guards of the address (local run only, `notebook:write`, loopback, no token leakage); the folder value is validated on the browser and again on the server.

## Capabilities

### New Capabilities
- none

### Modified Capabilities
- `notebooks`: the hand-off can use a folder chosen by the owner.

## Impact

- `JupyterEndpointForm`/panel, the endpoint store (folder next to the address), the hand-off client (path composition), the API header or request field for the folder, `docs/JUPYTERLAB.md`, contract scripts. No cloud change, no stored data.

## Out of scope

- Changing JupyterLab's own root directory, browsing JupyterLab's folders from the site, moving existing files.
