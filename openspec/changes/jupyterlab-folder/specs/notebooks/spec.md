## ADDED Requirements

### Requirement: Folder inside JupyterLab chosen by the owner
On a local run of the site, a user holding `notebook:write` SHALL be able to enter a folder, a path inside their JupyterLab relative to the folder JupyterLab was started in, where the site puts and finds their notebooks. An empty folder SHALL mean JupyterLab's top level. The folder SHALL be created in JupyterLab when it does not exist. Only relative paths of plain folder names SHALL be accepted.

#### Scenario: Notebooks go to the chosen folder
- **WHEN** an author sets the folder to `notebooks/beatrix` and opens a notebook in JupyterLab
- **THEN** the notebook file is written into that folder and the link opens that file

#### Scenario: Sync reads the same folder
- **WHEN** the author saves the notebook in JupyterLab and syncs
- **THEN** the site reads the file from the chosen folder

#### Scenario: Unsafe folder refused
- **WHEN** an author enters an absolute path, a path with `..`, a hidden name, a backslash or other odd characters
- **THEN** it is refused with a message and nothing is requested from JupyterLab

#### Scenario: File in another folder
- **WHEN** a notebook was pushed earlier to a different folder and the author syncs with the new folder
- **THEN** the site says the notebook is not in the chosen folder yet and offers to push it there, and moves nothing

### Requirement: The folder setting stays local
The folder SHALL be kept only in the owner's browser and SHALL NOT be stored in the cloud or by the server.

#### Scenario: Cleared with the address
- **WHEN** the author forgets the JupyterLab address
- **THEN** the folder setting is cleared too
