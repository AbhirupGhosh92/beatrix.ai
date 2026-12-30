## MODIFIED Requirements

### Requirement: The About page is cacheable by shared caches
`/about` SHALL be served with `Cache-Control: public, max-age=60, s-maxage=300, stale-while-revalidate=60` and without `Set-Cookie`, the same for anonymous and signed-in requests.

#### Scenario: Anonymous request
- **WHEN** an anonymous visitor requests `/about`
- **THEN** the response carries that `Cache-Control` header and no `Set-Cookie`

#### Scenario: Signed-in request
- **WHEN** a signed-in user requests `/about`
- **THEN** the response carries the same header and no `Set-Cookie`
