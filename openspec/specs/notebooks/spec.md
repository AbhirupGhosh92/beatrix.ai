# notebooks Specification

## Purpose
Let holders of `notebook:write` write Python notebooks, run them in a local-only kernel and publish them as public, read-only static pages, with limits and safe rendering of outputs.

## Requirements

### Requirement: Notebook authoring
A user holding `notebook:write` SHALL be able to create a blank notebook, import a Jupyter notebook file (`.ipynb`, nbformat 4) as a notebook, list their notebooks, open and edit one (title, description, and its text and code cells), replace its content by importing a newer file, and delete it. A notebook SHALL keep its text cells, code cells and saved outputs, whether it was created on the site or imported.

#### Scenario: Import
- **WHEN** a notebook creator imports a valid `.ipynb` file made in JupyterLab
- **THEN** it appears in their list and opening it shows the same cells in the same order with their saved outputs

#### Scenario: Create and edit
- **WHEN** an author creates a blank notebook, adds a text cell and a code cell, changes the title and description and saves
- **THEN** the list and the notebook show the new title, description and cells in the same order

#### Scenario: Saved outputs
- **WHEN** an author reopens an imported notebook
- **THEN** it shows the outputs saved in the file without running anything

#### Scenario: Replace content
- **WHEN** an author imports a newer version of the file onto an existing notebook
- **THEN** the notebook shows the new cells and the public page is unchanged until it is published again

#### Scenario: Invalid file
- **WHEN** an author imports a file that is not a valid notebook or exceeds a limit
- **THEN** nothing is stored and the message names the problem or the limit

#### Scenario: Delete
- **WHEN** an author deletes their notebook
- **THEN** it no longer appears in their list or publicly

#### Scenario: Another author's notebook
- **WHEN** a notebook creator who is not admin requests another author's notebook
- **THEN** the response is not found and no content is returned

#### Scenario: Edit an imported notebook
- **WHEN** an author changes one cell of an imported notebook and saves
- **THEN** that cell shows the new text and every other cell and its outputs are unchanged

#### Scenario: Cell management
- **WHEN** an author adds, moves and deletes cells and saves
- **THEN** reopening the notebook shows the cells in the saved order

#### Scenario: Clear outputs
- **WHEN** an author clears the outputs of a code cell and saves
- **THEN** that cell has no outputs and the published page is unchanged until it is published again

#### Scenario: Created notebook exports
- **WHEN** an author exports a notebook created on the site
- **THEN** the file is a notebook that opens in JupyterLab

#### Scenario: Save too large
- **WHEN** an edit makes the notebook exceed a limit
- **THEN** it is not saved and the message names the limit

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

### Requirement: Editing without execution
The site SHALL NOT run code. Code cells SHALL be edited as text, with no run, interrupt or restart controls. Editing a cell's text SHALL NOT change another cell or silently alter any saved output.

#### Scenario: No run controls
- **WHEN** an author opens a notebook for editing
- **THEN** no control to run code is shown and no request to run code can be made

### Requirement: Execution-agnostic notebook module
The cell model, the editor and the stored format SHALL NOT depend on any execution capability. A future local execution module SHALL be addable, offering run controls and writing outputs into cells, without changing the stored format, the cell model or published pages. This requirement SHALL NOT add the ability to run code.

#### Scenario: Works with no execution module
- **WHEN** no execution module is present
- **THEN** creating, editing, saving, publishing and exporting work fully

#### Scenario: Outputs from elsewhere
- **WHEN** a notebook holds outputs produced by JupyterLab or by a future module
- **THEN** they are stored, rendered and published the same way as any other saved output
