# notebooks Specification

## Purpose
Let holders of `notebook:write` write Python notebooks, run them in a local-only kernel and publish them as public, read-only static pages, with limits and safe rendering of outputs.

## Requirements

### Requirement: Static publishing
An author SHALL be able to publish an imported notebook as a public, read-only page showing its text cells, code cells and the outputs kept after sanitising, and to unpublish it. The page SHALL be served without signing in, SHALL never execute code, and SHALL be unchanged by later imports or edits until the author publishes again. Drafts SHALL be visible only to their author (and the admin).

#### Scenario: Publish
- **WHEN** an author publishes a notebook
- **THEN** a visitor who is not signed in can open its page and sees its cells and outputs

#### Scenario: Later edits
- **WHEN** an author imports a newer file without publishing again
- **THEN** the public page keeps showing the previously published content

#### Scenario: Unpublish and delete
- **WHEN** an author unpublishes or deletes a published notebook
- **THEN** its public page answers not found

#### Scenario: Draft stays private
- **WHEN** a visitor requests a notebook that was never published
- **THEN** the response is not found

### Requirement: Published notebooks listing
Published notebooks SHALL be discoverable the way published posts are (title, author name, date, short description), without exposing the author's email or any private field, and SHALL be hidden when the feature is turned off.

#### Scenario: Listing
- **WHEN** a visitor opens the list of published notebooks
- **THEN** each entry shows title, author name, date and description and opens that notebook's page

### Requirement: Safe output rendering
Imported notebooks SHALL be sanitised when stored and rendered so that nothing in them can run script, load active content or alter the page. Text, error, stream and PNG, JPEG, GIF and WebP image outputs SHALL be kept; HTML, SVG, JavaScript, widget and any other output type SHALL be dropped. When an output keeps an allowed format next to a dropped one (such as a table with HTML and plain text), the allowed format is shown; when nothing renderable remains, a visible notice says an output was removed. Text cells SHALL render as Markdown without raw HTML.

#### Scenario: Script in an HTML output
- **WHEN** an imported notebook has an HTML output containing a script tag or an event handler
- **THEN** that output is dropped with a notice and nothing in the page can execute

#### Scenario: Script in output
- **WHEN** a notebook output contains a script tag or an event handler
- **THEN** the page shows no active script and nothing in it executes

#### Scenario: Chart image
- **WHEN** an imported notebook has a PNG chart output
- **THEN** the published page shows the image

#### Scenario: Raw HTML in a text cell
- **WHEN** a Markdown cell contains raw HTML
- **THEN** it is shown as inert text or dropped, never executed

### Requirement: Notebook limits
The number of notebooks per author, the size of an imported file, cells per notebook, the size of one output and the title and description lengths SHALL be limited, with a message naming the limit when exceeded, and the limits SHALL be configurable by the admin the way other site limits are.

#### Scenario: File too large
- **WHEN** an author imports a file larger than the limit
- **THEN** it is refused with a message naming the limit and nothing is stored

#### Scenario: Too large an output
- **WHEN** one output in the file exceeds the output limit
- **THEN** that output is cut or dropped with a visible notice and the rest imports

### Requirement: Standard notebook format
Notebooks SHALL be stored in the standard notebook format so that any tool, including a future server-side runner, can read them, and storing and publishing SHALL NOT depend on where the notebook was written or run.

#### Scenario: Same file elsewhere
- **WHEN** an imported notebook's stored content is exported
- **THEN** it is a notebook file that opens in JupyterLab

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

### Requirement: JupyterLab address entered by the owner
On a local run of the site, a user holding `notebook:write` SHALL be able to enter the exact address of their own running JupyterLab, including its token, and the site SHALL use it for opening notebooks in JupyterLab and syncing them back. An entered address SHALL take precedence over a JupyterLab started by the launcher. The address SHALL point to this machine only (`localhost`, `127.0.0.1` or `[::1]`, any port); any other host SHALL be refused.

#### Scenario: Connect to my JupyterLab
- **WHEN** an author enters the address and token of their JupyterLab running on another local port
- **THEN** opening a notebook in JupyterLab and saving it there syncs with the site notebook the same way as with the launcher

#### Scenario: Other host refused
- **WHEN** an author enters an address whose host is not this machine
- **THEN** it is refused with a message and nothing is stored or requested

#### Scenario: Deployed environment
- **WHEN** an author uses the notebook pages on dev or prod
- **THEN** no address field is shown and no request using an address is accepted

### Requirement: The JupyterLab token stays local
The token in an entered address SHALL NOT be stored in the cloud, SHALL be sent only to that local JupyterLab, and SHALL NOT appear in any log, error message or response.

#### Scenario: Wrong token or JupyterLab not running
- **WHEN** the entered address does not answer or rejects the token
- **THEN** the site says it cannot reach that JupyterLab, keeps the notebook unchanged and never shows the token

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
