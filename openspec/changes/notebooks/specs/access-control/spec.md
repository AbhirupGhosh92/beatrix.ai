## ADDED Requirements

### Requirement: Notebook creator role
The site SHALL have a role `notebook-creator`, separate from the reader, user-base, user-advanced and admin hierarchy, that grants the permission `notebook:write`; the admin SHALL always hold `notebook:write`. A notebook creator SHALL be able to sign in and use the parts of the site a reader can. The admin SHALL be able to assign and remove the role in the Access panel, and the same safeguards (no self-demotion, never removing the last admin) SHALL apply. The server SHALL enforce `notebook:write` on every notebook route; hiding controls in the UI SHALL NOT be the only check.

#### Scenario: Assign the role
- **WHEN** the admin sets a user's role to notebook creator
- **THEN** that user holds `notebook:write` on their next request and can open the notebook workspace

#### Scenario: Other roles
- **WHEN** a reader, user-base or user-advanced user requests a notebook route
- **THEN** the response is a denial and no notebook data is returned

#### Scenario: Anonymous
- **WHEN** an anonymous visitor requests a notebook management route
- **THEN** it is denied; only the published notebook pages and list are public

### Requirement: Roles documented
A document in the repository SHALL describe every role (name, what it can do, how it is assigned, how it relates to the others) and every permission, SHALL be linked from `CLAUDE.md`, and SHALL be updated in the same change that adds or alters a role or permission.

#### Scenario: Reading the document
- **WHEN** a maintainer opens the roles document
- **THEN** it lists reader, user-base, user-advanced, admin and notebook-creator with their permissions and the config-driven `blog:write`
