# page-caching Specification

## Purpose

Which pages shared caches such as the hosting CDN may store, and for how long, without weakening the access gate.

## Requirements

### Requirement: The About page is cacheable by shared caches
`/about` SHALL be served with `Cache-Control: public, max-age=60, s-maxage=300, stale-while-revalidate=60` and without `Set-Cookie`, the same for anonymous and signed-in requests.

#### Scenario: Anonymous request
- **WHEN** an anonymous visitor requests `/about`
- **THEN** the response carries that `Cache-Control` header and no `Set-Cookie`

#### Scenario: Signed-in request
- **WHEN** a signed-in user requests `/about`
- **THEN** the response carries the same header and no `Set-Cookie`

### Requirement: Other paths keep their caching and access checks
The change SHALL apply only to the exact path `/about`. Every other path SHALL keep its previous `Cache-Control` header and access checks.

#### Scenario: Landing page
- **WHEN** a visitor requests `/`
- **THEN** the response is not cacheable by shared caches

#### Scenario: Gated path
- **WHEN** an anonymous visitor requests a gated page or API
- **THEN** it is redirected to `/` or answered 401, as before

#### Scenario: Similar path
- **WHEN** an anonymous visitor requests a path that only starts with `about`, such as `/about-x`
- **THEN** the access gate applies to it
