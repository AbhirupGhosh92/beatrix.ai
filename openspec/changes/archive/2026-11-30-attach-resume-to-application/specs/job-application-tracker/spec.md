## ADDED Requirements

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

## REMOVED Requirements

### Requirement: Tailor JSON
**Reason**: Applications attach an existing resume instead of holding a JSON copy of resume data.
**Migration**: A tailor JSON already stored on an application is kept in storage unchanged but is no longer shown, edited or used; no data is deleted.

### Requirement: Create a tailored resume
**Reason**: Replaced by attaching an existing resume and copying resumes in the resume builder.
**Migration**: An application that already has a linked resume keeps that link; the resume is an ordinary resume.

### Requirement: Tailored resumes use the resume cap
**Reason**: The action that created resumes from an application is removed; the resume cap is enforced by the resume builder's create and copy actions.
**Migration**: None.

### Requirement: Tailor JSON uses the shared JSON editor
**Reason**: The application form no longer edits a tailor JSON.
**Migration**: None.
