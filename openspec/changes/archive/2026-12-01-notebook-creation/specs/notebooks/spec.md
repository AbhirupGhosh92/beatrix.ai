## MODIFIED Requirements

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

## ADDED Requirements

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
