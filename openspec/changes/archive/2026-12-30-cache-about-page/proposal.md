# Cache the About page in the CDN

Fixes #163

## Why
The first request to the dev site took 9.1 s to first byte, later ones about 0.4 s. `/about` is public, but it is sent `private, no-store` and passes through the proxy, so App Hosting's CDN cannot cache it.

## What Changes
- `/about` is sent with `Cache-Control: public, max-age=0, s-maxage=300, stale-while-revalidate=60`.
- The proxy no longer runs for the exact path `/about`.

## Capabilities
### New Capabilities
- `page-caching`: which pages shared caches may store, and for how long.

### Modified Capabilities
None.

## Impact
`next.config.ts`, `src/proxy.ts`. No new cloud resource or cost. Other paths are unchanged.
