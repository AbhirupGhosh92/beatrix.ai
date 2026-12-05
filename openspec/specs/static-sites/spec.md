# static-sites Specification

## Purpose

Let authors (admin and notebook creators) upload a static web page as an HTML file, zip or folder and publish it as a public page that runs its own scripts inside a sandbox isolated from this site, with safe uploads, limits and a feature switch.

## Requirements

### Requirement: Upload a site
An author SHALL be able to create a site by uploading a single HTML file, a zip archive or a folder, giving it a name. A site SHALL be served from its entry page `index.html` (a single uploaded HTML file becomes `index.html`). The author SHALL be able to replace a site's files by uploading again. Authors are the admin and the holders of the notebook authoring role.

#### Scenario: Single HTML file
- **WHEN** an author uploads one HTML file as a new site
- **THEN** a draft site exists whose entry page is that file

#### Scenario: Zip archive
- **WHEN** an author uploads a zip containing `index.html`, stylesheets, scripts and images
- **THEN** the draft shows those files with their relative links working

#### Scenario: Folder
- **WHEN** an author uploads a folder through the browser
- **THEN** the draft contains the same files and structure as the folder

#### Scenario: No entry page
- **WHEN** an upload has no `index.html` (and is not a single HTML file)
- **THEN** it is refused with a message saying the entry page is missing

#### Scenario: Not an author
- **WHEN** a user without the authoring permission, or a visitor, requests the authoring page or its API
- **THEN** the response is a redirect or 403 and nothing is created

### Requirement: Draft, publish and unpublish
A site SHALL start as a draft visible only to its author and the admin, who can preview it. Publishing SHALL make the current files public without signing in at `/sites/<name>`; later uploads SHALL NOT change the public site until published again. Unpublishing or deleting SHALL make the public address answer not found.

#### Scenario: Publish
- **WHEN** an author publishes a draft
- **THEN** a visitor who is not signed in can open `/sites/<name>` and sees the page with its styles, scripts and images

#### Scenario: Later upload
- **WHEN** an author uploads new files and does not publish
- **THEN** the public site keeps showing the previously published files

#### Scenario: Unpublish and delete
- **WHEN** an author unpublishes or deletes a published site
- **THEN** its public address and every file under it answer not found

#### Scenario: Draft stays private
- **WHEN** a visitor requests the address of a site that was never published
- **THEN** the response is not found

### Requirement: Public listing
Published sites SHALL be listed publicly with title, author name and date, never exposing the author's email or any private field, and SHALL be hidden when the feature is off.

#### Scenario: List
- **WHEN** a visitor opens the list of sites
- **THEN** each published site shows title, author name and date and opens its page

### Requirement: Hosted pages are isolated from the site
A hosted page SHALL be allowed to run its own scripts but SHALL NOT be able to read or use this site's session, cookies, local storage, authenticated API or any other user's data, whether the visitor is signed in or not. Hosted content SHALL NOT be served in a way that lets it act as a page of this site.

#### Scenario: Hostile page
- **WHEN** a hosted page tries to read the site's cookies, call an authenticated API as the visitor or access the site's browser storage
- **THEN** every attempt fails or returns nothing

#### Scenario: Signed-in visitor
- **WHEN** a signed-in admin opens a hosted page
- **THEN** the page has no more access than an anonymous visitor

### Requirement: Safe uploads
Uploads SHALL be accepted only within the configured limits (total size, file count, single file size, sites per author, name length) and SHALL be refused, with a message naming the limit, when they exceed them. Zip archives SHALL be refused or unpacked safely when they contain paths leaving the site, absolute paths, links, an excessive expanded size or an excessive file count. Files SHALL be served with the content type of their extension and never be executed on the server.

#### Scenario: Path traversal
- **WHEN** a zip contains an entry such as `../x.html`
- **THEN** the upload is refused and nothing is stored

#### Scenario: Zip bomb
- **WHEN** a zip expands beyond the configured size or file count
- **THEN** the upload is refused with a message naming the limit

#### Scenario: Over a limit
- **WHEN** an upload exceeds the size, file count or sites-per-author limit
- **THEN** it is refused with a message naming that limit and no partial site remains

### Requirement: Site names and ownership
A site name SHALL be a lowercase address segment that is unique, not reserved and not equal to a route of this site. An author SHALL manage only their own sites; the admin SHALL manage all.

#### Scenario: Name taken or reserved
- **WHEN** an author picks a name already used or reserved
- **THEN** the request is refused with a message and nothing is created

#### Scenario: Another author's site
- **WHEN** an author requests another author's site in the authoring API
- **THEN** the response is not found

### Requirement: Sites feature switch and limits
A `sites-config.json`, always listed in the CMS and falling back to an example for missing or invalid values, SHALL hold `enabled` and the limits. When `enabled` is false every sites route, authoring and public, SHALL answer not found for every role and the site SHALL be hidden from navigation.

#### Scenario: Turned off
- **WHEN** `enabled` is false
- **THEN** `/sites`, `/sites/<name>` and their APIs answer 404 for every role including the admin
