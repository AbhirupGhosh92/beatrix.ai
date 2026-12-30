# Design

## Decisions
- Set the header in `next.config.ts` `headers()`, as Firebase's caching guide describes. A local production build confirmed it replaces the default header on `/about`.
- Use the matcher `/((?!about$).*)`: only the exact path is skipped. `requiredPermission('/about')` already returns nothing, so no access check is removed.
- `s-maxage=300` with `stale-while-revalidate=60`. A longer stale window was rejected: a cached page could point at files a new rollout removed.
- `max-age=0` so browsers always ask the CDN.

## Risks
- Profile edits can take about 6 minutes longer to show on `/about`.
- If the profile cannot be read, the page renders from the example profile, and the CDN may keep that placeholder page for the same time. Accepted; revisit if seen.
- Whether the CDN actually serves hits can only be checked after a dev deploy.
