## ADDED Requirements

### Requirement: Cloud Functions are grouped by job
The site's server operations SHALL be served by the functions `core` (session and config), `resumes` (resumes and applications), `admin` (administration) and `blog` (content). Each operation SHALL keep the same authentication, permission checks and responses it had as its own function, and each function SHALL stay private to the App Hosting service account.

#### Scenario: Operation in its group
- **WHEN** the server calls an operation through its group function
- **THEN** the checks and the response are the same as before

#### Scenario: Unknown operation
- **WHEN** a group function receives an operation it does not serve
- **THEN** it answers 400 and runs nothing

#### Scenario: Old site during rollout
- **WHEN** a site built before the grouping calls an old function after phase 1 is deployed
- **THEN** the call still works
