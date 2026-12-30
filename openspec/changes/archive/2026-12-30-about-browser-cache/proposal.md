# Let browsers keep the About page for 60 seconds

Fixes #165

## Why
With `max-age=0` a browser asks the CDN again on every visit to `/about`.

## What Changes
- `/about` is sent with `max-age=60`; the shared cache times are unchanged.

## Capabilities
### New Capabilities
None.

### Modified Capabilities
- `page-caching`: browsers may reuse the About page for 60 seconds.

## Impact
`next.config.ts`. No new resource or cost.
