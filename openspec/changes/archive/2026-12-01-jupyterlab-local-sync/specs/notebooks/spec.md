## ADDED Requirements

### Requirement: Notebook management
A user holding `notebook:write` SHALL be able to create a blank notebook, import a Jupyter notebook file (`.ipynb`, nbformat 4) as a notebook, list their notebooks, open one read-only, edit its title and description, replace its content by importing a newer file, export it as a `.ipynb` file, and delete it. An author SHALL read, edit and delete only their own notebooks.

#### Scenario: Create blank
- **WHEN** a notebook creator creates a new notebook with a title
- **THEN** it appears in their list as an empty notebook that opens in JupyterLab

#### Scenario: Upload and replace
- **WHEN** an author uploads a valid `.ipynb` file as a new notebook or onto an existing one
- **THEN** the notebook shows its cells and saved outputs and the public page is unchanged until it is published again

#### Scenario: Invalid or large upload
- **WHEN** an author uploads a file that is not a valid notebook or exceeds a limit
- **THEN** nothing is stored and the message names the problem or the limit

#### Scenario: Export
- **WHEN** an author exports a notebook
- **THEN** the file is a notebook that opens in JupyterLab

#### Scenario: Another author's notebook
- **WHEN** a notebook creator who is not admin requests another author's notebook
- **THEN** the response is not found and no content is returned

### Requirement: Authoring in the official JupyterLab
The site SHALL NOT provide its own cell editor. Notebook cells SHALL be created, edited and run in the official JupyterLab on the author's own machine, with its normal features such as code completion, and the author SHALL be able to start that from the site (opening a site notebook in JupyterLab) on a local run of the site. A notebook saved in JupyterLab SHALL come back to the site as the same notebook, through the same validation, sanitising and limits as an upload.

#### Scenario: Open in JupyterLab
- **WHEN** an author on a local run of the site opens a notebook in JupyterLab
- **THEN** the notebook opens in the official JupyterLab with its cells and outputs

#### Scenario: Save back to the site
- **WHEN** the author edits and saves the notebook in JupyterLab
- **THEN** the site's notebook shows the new content, and the public page is unchanged until it is published again

#### Scenario: Rejected save
- **WHEN** a notebook saved in JupyterLab fails validation or a limit
- **THEN** the site keeps the previous content and the author sees which limit or problem caused it

#### Scenario: No site editor
- **WHEN** an author opens a notebook on the site
- **THEN** the site shows it read-only with its title and description form and the hand-off controls, not an editable cell interface

### Requirement: The site never executes code
The site's own server SHALL NOT execute notebook code and SHALL NOT offer a way to run it. Code SHALL run only in the author's own JupyterLab outside the site. On every deployed environment the site SHALL offer no JupyterLab hand-off, while creating, uploading, viewing, exporting and publishing keep working.

#### Scenario: Deployed environment
- **WHEN** an author uses the notebook pages on dev or prod
- **THEN** no JupyterLab hand-off control is shown, and no request can start one

#### Scenario: Other roles
- **WHEN** a user without `notebook:write` requests any notebook management or hand-off action
- **THEN** it is refused

## REMOVED Requirements

### Requirement: Notebook authoring
**Reason**: Replaced by "Notebook management" and "Authoring in the official JupyterLab". The owner does not want the site's own cell editor.
**Migration**: Edit notebooks in JupyterLab; creating, uploading and replacing stay on the site.

### Requirement: Editing without execution
**Reason**: The site no longer has a cell editor to say this about; "The site never executes code" states the rule.
**Migration**: None.

### Requirement: Execution-agnostic notebook module
**Reason**: The owner chose the official JupyterLab, which provides execution; a site-side module registry is no longer needed.
**Migration**: None; nothing used the empty registry.
