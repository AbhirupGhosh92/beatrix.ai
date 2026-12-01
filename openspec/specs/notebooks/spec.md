# notebooks Specification

## Purpose
Let holders of `notebook:write` write Python notebooks, run them in a local-only kernel and publish them as public, read-only static pages, with limits and safe rendering of outputs.

## Requirements

### Requirement: Notebook authoring
A user holding `notebook:write` SHALL be able to list, create, open, edit, save and delete their own notebooks at a notebook workspace. A notebook SHALL consist of ordered cells, each either a text cell or a Python code cell, with a title and a draft or published state. Code cells SHALL keep the outputs of their last run (text, tables, images) and reopening a notebook SHALL show the same cells and outputs.

#### Scenario: Create and edit
- **WHEN** a notebook creator creates a notebook, adds a text cell and a code cell, and saves
- **THEN** it appears in their list and reopening it shows the same cells in the same order

#### Scenario: Delete
- **WHEN** an author deletes their notebook
- **THEN** it no longer appears in their list or publicly

#### Scenario: Another author's notebook
- **WHEN** a notebook creator who is not admin requests another author's notebook
- **THEN** the response is not found and no content is returned

#### Scenario: Saved outputs
- **WHEN** an author runs a code cell that prints text and saves the notebook
- **THEN** reopening the notebook shows that output under the cell without running it again

### Requirement: Local execution only
Running code cells SHALL be available only to holders of `notebook:write`, and only when the site is running on the author's own machine in local development. On every deployed environment, the site SHALL refuse every run request and SHALL NOT show run controls. A run SHALL execute Python in a kernel on the machine that runs the site, keep state between cells of the same notebook session, and return the output (text, errors, tables, images) to the cell.

#### Scenario: Run a cell locally
- **WHEN** a notebook creator runs a code cell with `print(1 + 1)` on a local run of the site
- **THEN** the cell shows `2` as its output

#### Scenario: State between cells
- **WHEN** a notebook creator runs a cell that sets `x = 3` and then a later cell that prints `x`
- **THEN** the later cell shows `3`

#### Scenario: Error in a cell
- **WHEN** a cell raises an exception
- **THEN** the cell shows the error message and the notebook stays usable

#### Scenario: Deployed environment
- **WHEN** a run request reaches the site on dev or prod
- **THEN** it is refused, nothing executes, and the page shows no run controls

#### Scenario: Other roles
- **WHEN** a user without `notebook:write` sends a run request, even locally
- **THEN** it is refused and nothing executes

#### Scenario: Stop a run
- **WHEN** an author interrupts a running cell
- **THEN** the cell stops and the notebook stays usable

### Requirement: Static publishing
An author SHALL be able to publish a notebook as a public, read-only page that shows its text cells, code cells and the outputs saved at publish time, and to unpublish it. The published page SHALL be served without signing in, SHALL never execute Python, and SHALL be unchanged by later edits until the author publishes again. Drafts SHALL be visible only to their author (and the admin).

#### Scenario: Publish
- **WHEN** an author publishes a notebook
- **THEN** a visitor who is not signed in can open its page and sees its cells and outputs

#### Scenario: Later edits
- **WHEN** an author edits a published notebook without publishing again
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
Outputs and text cells SHALL be rendered so that nothing the author typed or any code produced can run script, load active content or alter the surrounding page in a reader's or author's browser. Images SHALL be accepted only as raster image data from the run.

#### Scenario: Script in output
- **WHEN** a cell outputs HTML containing a script tag or an event handler
- **THEN** the page shows no active script and nothing in it executes

### Requirement: Notebook limits
The number of notebooks, cells per notebook, size of a notebook and size of a single output SHALL be limited, with a message naming the limit when exceeded, and the limits SHALL be configurable by the admin the way other site limits are.

#### Scenario: Too large an output
- **WHEN** a cell produces output larger than the limit
- **THEN** the output is cut with a visible notice and the notebook still saves

### Requirement: Server-ready design
Where a notebook is stored, how it is published and how a run is requested SHALL NOT depend on the kernel running on the same machine, so that a server-side runner can be added later without changing notebooks, published pages or the editor.

#### Scenario: Same notebook, different runner
- **WHEN** a notebook saved with the local runner is later opened with a different runner
- **THEN** its cells and outputs are read unchanged
