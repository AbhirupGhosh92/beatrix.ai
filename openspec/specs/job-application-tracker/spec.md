# job-application-tracker Specification

## Purpose
Lets signed-in users keep a private list of the jobs they applied to with each one's status and date, and attach one of their resumes from the resume builder to each application.

## Requirements

### Requirement: Feature is gated by role and by a menu flag
The job tracker page and its API SHALL be available only to users holding `features:basic` (`user-base` and above) and only while the `job-tracker` menu item is enabled in the main config. The drawer menu SHALL show the item only when both hold.

#### Scenario: Enabled item for a base user
- **WHEN** a `user-base` user opens the drawer while the item is enabled
- **THEN** the Job tracker entry is shown and opens the tracker

#### Scenario: Reader
- **WHEN** a `reader` requests the tracker page or its API
- **THEN** the page redirects to `/` and the API answers 403, and the entry is not shown

#### Scenario: Item disabled
- **WHEN** the item's `enabled` flag is false and any user requests the page or API
- **THEN** the response is 404 and the entry is not shown, even for an admin

### Requirement: Quick navigation between the tracker and the resume builder
The job tracker's top bar SHALL have a button that opens the resume builder, and the resume builder's top bar SHALL have a button that opens the job tracker. Each button SHALL be shown only while the other feature's menu item is enabled in the main config, and both SHALL stay usable on phone widths.

#### Scenario: Both features enabled
- **WHEN** a user with feature access opens the job tracker while the `resume-builder` item is enabled
- **THEN** the top bar shows a Resume builder button that opens `/resume-builder`, and the builder's top bar shows a Job tracker button back

#### Scenario: Other feature disabled
- **WHEN** the `resume-builder` item is disabled
- **THEN** the job tracker's top bar shows no Resume builder button

#### Scenario: Phone width
- **WHEN** the page is 320px wide
- **THEN** the button is still reachable, showing at least its icon with an accessible name, and the top bar does not scroll horizontally

### Requirement: Application records
A user SHALL be able to add, view, edit and delete applications. An application SHALL have a company, a role, a status and an applied date, and MAY have a link to the direct job posting, notes, labels and an attached resume. Company and role SHALL be required and text lengths SHALL be limited.

#### Scenario: Add an application
- **WHEN** a user saves a company, a role, a status and a date
- **THEN** the application appears in their list with those values

#### Scenario: Missing required field
- **WHEN** a user saves an application without a company or a role
- **THEN** the save is rejected with the reason and nothing is stored

#### Scenario: Job posting link
- **WHEN** a user enters a job posting link that is not an http or https URL
- **THEN** the save is rejected with the reason

#### Scenario: Open the job posting
- **WHEN** a user selects the job posting link of an application
- **THEN** the posting opens in a new browser tab without giving the posted site access to the tracker page

#### Scenario: Delete an application
- **WHEN** a user deletes an application
- **THEN** it disappears from their list and its resume attachment is removed with it, while the resume is kept

### Requirement: Status from a configured set
An application's status SHALL be one of the statuses in the resume config, which defaults to Saved, Applied, Interview, Offer, Rejected and Withdrawn. A status outside the set SHALL be rejected. An invalid status list in the config SHALL fall back to the default list.

#### Scenario: Change status
- **WHEN** a user moves an application from Applied to Interview
- **THEN** the list shows Interview

#### Scenario: Unknown status
- **WHEN** a request sets a status that is not in the configured set
- **THEN** it is rejected with a 400 and the stored status is unchanged

#### Scenario: Broken config
- **WHEN** the configured status list is empty or malformed
- **THEN** the default statuses are used and the page still works

### Requirement: Labels
A user SHALL be able to give an application several labels for quick lookup. A label SHALL be free text of limited length, compared without regard to case or surrounding spaces, and an application SHALL hold a limited number of distinct labels. The label entry SHALL suggest the user's existing labels.

#### Scenario: Add labels
- **WHEN** a user adds the labels "remote" and "android" to an application
- **THEN** both are shown on the application and saved with it

#### Scenario: Duplicate label
- **WHEN** a user adds "Remote" to an application that already has "remote"
- **THEN** the application still has one such label

#### Scenario: Too many or too long
- **WHEN** a request has more labels than the limit or a label over the length limit
- **THEN** it is rejected with the reason and the stored labels are unchanged

#### Scenario: Reuse an existing label
- **WHEN** a user starts typing a label they used on another application
- **THEN** that label is offered as a suggestion

### Requirement: Table with notes, search, sort and filter
The list SHALL be a table whose columns include company, role, status, applied date, labels, notes and the linked resume, with the newest applied date first by default. The user SHALL be able to search, sort and filter the list, and the page SHALL show how many applications match.

#### Scenario: Notes column
- **WHEN** an application has notes
- **THEN** the notes are shown in their own column, shortened when long, and in full when the application is opened

#### Scenario: Search
- **WHEN** a user types "android" in the search box
- **THEN** only applications whose company, role, notes or labels contain "android" are listed, ignoring case

#### Scenario: Sort
- **WHEN** a user selects the company, role, status or applied date column heading
- **THEN** the list is ordered by that column, and selecting it again reverses the order

#### Scenario: Filter by labels
- **WHEN** a user selects the labels "remote" and "android"
- **THEN** only applications that have both labels are listed

#### Scenario: Combined
- **WHEN** a user filters by status Interview, a label and a search text together
- **THEN** only applications that meet all three are listed, and clearing them restores the full list

#### Scenario: Filter by status
- **WHEN** a user filters by Interview
- **THEN** only applications with that status are listed

#### Scenario: Linked resume shown
- **WHEN** an application is linked to a resume that still exists
- **THEN** its row shows that resume's title as a link that opens the resume in the builder

#### Scenario: No linked resume
- **WHEN** an application has no linked resume, or the linked resume was deleted
- **THEN** its resume cell is blank

### Requirement: Private per user
Applications SHALL be readable and changeable only by the user who owns them, where the owner is the verified session's email and never a request field. An id that belongs to another user SHALL answer 404.

#### Scenario: Another user's id
- **WHEN** a user requests an application id owned by someone else
- **THEN** the response is 404 and nothing of it is revealed

#### Scenario: Admin
- **WHEN** an admin lists applications
- **THEN** they see only their own

### Requirement: Application cap by role
A base user SHALL hold at most the number of applications set in the resume config (3). A role with `features:advanced` SHALL have no cap, only a generous safety limit set in the same config. The cap and the safety limit SHALL hold when requests arrive in parallel, and the page SHALL show how many applications are used of the cap.

#### Scenario: Fourth application for a base user
- **WHEN** a base user with 3 applications adds another
- **THEN** the request is rejected with a clear message to delete one first, and no application is added

#### Scenario: Add button at the cap
- **WHEN** a base user holds 3 applications
- **THEN** the page shows "3 of 3 used", the Add application button is disabled and says to delete one to add another

#### Scenario: Deleting frees a slot
- **WHEN** that user deletes an application
- **THEN** they can add another

#### Scenario: Parallel adds
- **WHEN** a base user with 2 applications sends two add requests at the same time
- **THEN** exactly one succeeds

#### Scenario: Advanced user
- **WHEN** an advanced user with more than 3 applications adds another
- **THEN** it is accepted

#### Scenario: Safety limit
- **WHEN** an advanced user at the safety limit adds another application
- **THEN** it is rejected with a clear message and nothing is added

#### Scenario: Downgrade
- **WHEN** an advanced user with more than 3 applications becomes a base user
- **THEN** they can still open, edit and delete their applications but cannot add new ones until they hold fewer than 3

### Requirement: Attach a resume to an application
A user SHALL be able to attach one of their own resumes from the resume builder to an application by choosing it from a list of their resumes in the application form, change it to another, or remove it. An application SHALL have at most one attached resume, and one resume MAY be attached to any number of applications. Only the user's own resumes SHALL be attachable; another user's resume id SHALL be refused.

#### Scenario: Attach a resume
- **WHEN** a user opens an application and chooses a resume from the list and saves
- **THEN** the application shows that resume as attached

#### Scenario: Change or remove
- **WHEN** a user chooses a different resume, or removes the attachment, and saves
- **THEN** the application shows the new resume, or none, and the resumes themselves are unchanged

#### Scenario: One resume, many applications
- **WHEN** a user attaches the same resume to two applications
- **THEN** both applications show it and the resume exists once

#### Scenario: At most one resume per application
- **WHEN** a request tries to attach a second resume to an application that already has one
- **THEN** the application holds only the latest chosen resume, never two

#### Scenario: Another user's resume
- **WHEN** a request attaches a resume id that belongs to another user or does not exist
- **THEN** it is rejected and the application is unchanged

#### Scenario: No resumes yet
- **WHEN** a user has no resumes
- **THEN** the form says so and offers a link to the resume builder

### Requirement: Link from an application to its resume
An application with an attached resume SHALL show it by its title as a link that opens that resume in the resume builder, both in the application list and in the application form.

#### Scenario: Open the attached resume
- **WHEN** a user selects the attached resume of an application
- **THEN** the resume builder opens that resume

#### Scenario: Attached resume deleted
- **WHEN** the user deletes the attached resume in the resume builder
- **THEN** the application shows no resume and one can be attached again

#### Scenario: Application deleted
- **WHEN** a user deletes an application that has an attached resume
- **THEN** the resume is kept

### Requirement: Open an application by link
The job tracker SHALL open a given application of the signed-in user from `/job-tracker?open=<applicationId>`. An id that is not one of the user's applications SHALL open the list without an error page.

#### Scenario: Open by link
- **WHEN** a user follows a link to `/job-tracker?open=<id>` for their application
- **THEN** the tracker opens with that application's form shown

#### Scenario: Unknown id
- **WHEN** the id is not one of the user's applications
- **THEN** the list is shown and no application is opened
