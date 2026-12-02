## ADDED Requirements

### Requirement: File name chosen by the author
An author SHALL be able to choose the name of the notebook file used in JupyterLab, per notebook. The site SHALL use that name when it opens the notebook in JupyterLab and when it syncs it back; with no chosen name the site SHALL keep using its automatic name. A chosen name SHALL be a single file name of letters, digits, spaces, dots, dashes and underscores, ending in `.ipynb` (added when missing), not starting with a dot, at most 100 characters; any other name SHALL be refused with a message.

#### Scenario: Chosen name is used
- **WHEN** an author sets the file name to `agent_loop` and opens the notebook in JupyterLab
- **THEN** the file in JupyterLab is called `agent_loop.ipynb` and the link opens it

#### Scenario: Sync uses the chosen name
- **WHEN** the author saves `agent_loop.ipynb` in JupyterLab and syncs
- **THEN** the site notebook is updated from that file

#### Scenario: Unsafe name refused
- **WHEN** an author enters a name with a slash, a backslash, `..`, a leading dot or other odd characters, or one that is too long
- **THEN** it is refused with a message and nothing is requested from JupyterLab

#### Scenario: Automatic name by default
- **WHEN** a notebook has no chosen file name
- **THEN** the site uses its automatic name as before

### Requirement: File names never collide or overwrite silently
Two notebooks of the same author SHALL NOT use the same file name, and the site SHALL NOT overwrite an existing file in JupyterLab without the author's confirmation. Changing a notebook's file name SHALL NOT move or delete the old file.

#### Scenario: Name already used
- **WHEN** an author sets a file name that another of their notebooks already uses
- **THEN** it is refused and says which notebook uses it

#### Scenario: Existing file in JupyterLab
- **WHEN** a file with the chosen name already exists in JupyterLab and the author opens the notebook there
- **THEN** the site asks before overwriting it

#### Scenario: Rename later
- **WHEN** an author changes the file name of a notebook that was already opened in JupyterLab
- **THEN** the old file stays untouched and the site offers to push the notebook under the new name
