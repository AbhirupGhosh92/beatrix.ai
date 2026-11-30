## ADDED Requirements

### Requirement: Copy a resume
A user SHALL be able to make a copy of an existing resume in the resume builder. The copy SHALL be a new saved resume with the same content, structure and view as the original, titled "Copy of <original title>" (shortened to the title limit), and SHALL NOT be attached to any application. The copy SHALL count under the resume cap, which SHALL hold when requests arrive in parallel.

#### Scenario: Copy a resume
- **WHEN** a user copies a resume
- **THEN** a new resume with the same content and the title "Copy of <title>" appears in their list and the original is unchanged

#### Scenario: Copy is detached
- **WHEN** a resume attached to applications is copied
- **THEN** the copy is attached to none of them

#### Scenario: Base user at the cap
- **WHEN** a base user with 3 resumes copies one
- **THEN** it is refused with a message to delete a resume first and nothing is created

#### Scenario: Advanced user
- **WHEN** a user with `features:advanced` copies a resume
- **THEN** the copy is created without a cap

#### Scenario: Another user's resume
- **WHEN** a request copies a resume id that belongs to someone else
- **THEN** it answers 404 and nothing is created

### Requirement: Resumes show their applications
Each resume SHALL show the applications it is attached to, by company and role, each a link that opens that application in the job tracker, in the resume list and in the open resume. A resume attached to no application SHALL show none. Only the owner's applications SHALL be shown, and the list SHALL be absent while the job tracker feature is disabled or not available to the user's role.

#### Scenario: Attached applications
- **WHEN** a resume is attached to two applications
- **THEN** the resume shows both, and selecting one opens it in the job tracker

#### Scenario: Not attached
- **WHEN** a resume is attached to no application
- **THEN** it shows no applications

#### Scenario: Tracker unavailable
- **WHEN** the `job-tracker` menu item is disabled or the user's role lacks `features:basic`
- **THEN** no applications and no links to the tracker are shown

#### Scenario: Detached or deleted application
- **WHEN** an application is deleted or its resume is changed
- **THEN** it no longer appears on the former resume
