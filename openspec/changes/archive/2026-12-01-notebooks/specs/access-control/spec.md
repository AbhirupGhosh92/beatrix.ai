## MODIFIED Requirements

### Requirement: Role hierarchy
The system SHALL define the roles `reader`, `user-base`, `user-advanced` and `admin`, plus the unauthenticated state `anonymous`. Each role SHALL include every permission of the roles below it: `anonymous` < `reader` < `user-base` < `user-advanced` < `admin`. The role `notebook-creator` SHALL sit outside this chain: it holds the permissions of `reader` and `notebook:write` and nothing from `user-base` or above.

#### Scenario: Higher role inherits
- **WHEN** a user has the role `user-advanced`
- **THEN** they hold every permission of `user-base` and `reader`

#### Scenario: Reader is view-only
- **WHEN** a user has the role `reader`
- **THEN** they can view the site but hold no feature permission and no write permission, and cannot access the admin panel

#### Scenario: Notebook creator is outside the chain
- **WHEN** a user has the role `notebook-creator`
- **THEN** they hold `site:view` and `notebook:write`, but not `features:basic`, `features:advanced` or `cms:write`

## ADDED Requirements

### Requirement: Notebook creator role
The site SHALL have a role `notebook-creator` that grants the permission `notebook:write`; the admin SHALL always hold `notebook:write`. The admin SHALL be able to assign and remove the role in the Access panel, with the same safeguards as other roles (no self-demotion, never removing the last admin).

#### Scenario: Assign the role
- **WHEN** the admin sets a user's role to notebook creator
- **THEN** that user holds `notebook:write` on their next request and can open the notebook workspace

### Requirement: Notebook permission enforced by the server
The server SHALL check `notebook:write` on every notebook management route; hiding controls in the UI SHALL NOT be the only check. Only the published notebook pages and list SHALL be public.

#### Scenario: Other roles
- **WHEN** a reader, user-base or user-advanced user requests a notebook management route
- **THEN** the response is a denial and no notebook data is returned

#### Scenario: Anonymous
- **WHEN** an anonymous visitor requests a notebook management route
- **THEN** it is denied; only the published notebook pages and list are public

### Requirement: Roles documented
A document in the repository SHALL describe every role (name, what it can do, how it is assigned, how it relates to the others) and every permission, SHALL be linked from `CLAUDE.md`, and SHALL be updated in the same change that adds or alters a role or permission.

#### Scenario: Reading the document
- **WHEN** a maintainer opens the roles document
- **THEN** it lists reader, user-base, user-advanced, admin and notebook-creator with their permissions and the config-driven `blog:write`
