## ADDED Requirements

### Requirement: Sites write permission
The system SHALL define the static permission `sites:write`, held by `admin` and `notebook-creator` and by no other role. The server SHALL check it on the authoring page and on every authoring API route for static sites; hiding controls in the UI SHALL NOT be the only check. Only the published site pages and files, the public list and the public list data SHALL be reachable without a session.

#### Scenario: Holders
- **WHEN** a user has the role `admin` or `notebook-creator`
- **THEN** they hold `sites:write` and can open the sites authoring page

#### Scenario: Other roles
- **WHEN** a reader, user-base or user-advanced user requests a sites authoring route
- **THEN** the response is a denial and no site data is returned

#### Scenario: Anonymous
- **WHEN** an anonymous visitor requests a sites authoring route
- **THEN** it is denied; only published sites, their files and the public list are public

#### Scenario: Notebook authoring alone is not enough elsewhere
- **WHEN** a role is later given `notebook:write` without `sites:write`
- **THEN** it cannot host sites

## MODIFIED Requirements

### Requirement: Role hierarchy
The system SHALL define the roles `reader`, `user-base`, `user-advanced` and `admin`, plus the unauthenticated state `anonymous`. Each role SHALL include every permission of the roles below it: `anonymous` < `reader` < `user-base` < `user-advanced` < `admin`. The role `notebook-creator` SHALL sit outside this chain: it holds the permissions of `reader`, `notebook:write` and `sites:write` and nothing from `user-base` or above.

#### Scenario: Higher role inherits
- **WHEN** a user has the role `user-advanced`
- **THEN** they hold every permission of `user-base` and `reader`

#### Scenario: Reader is view-only
- **WHEN** a user has the role `reader`
- **THEN** they can view the site but hold no feature permission and no write permission, and cannot access the admin panel

#### Scenario: Notebook creator is outside the chain
- **WHEN** a user has the role `notebook-creator`
- **THEN** they hold `site:view`, `notebook:write` and `sites:write`, but not `features:basic`, `features:advanced` or `cms:write`
