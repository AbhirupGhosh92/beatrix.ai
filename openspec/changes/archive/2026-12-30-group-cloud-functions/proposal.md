# Group the Cloud Functions by job

Fixes #169

## Why
The 23 functions ship the same source and share one invoker, but each scales to zero on its own, so rarely used ones are often cold.

## What Changes
- New functions `core`, `resumes` and `admin` serve the existing operations; `blog` is unchanged.
- The site calls them through one mapping in `src/middleware/cloudFunctions.ts`.
- Phase 2, separately: the 20 old functions are removed.

## Capabilities
### New Capabilities
None.

### Modified Capabilities
- `deployment-pipeline`: functions are grouped by job.

## Impact
`functions/src`, `terraform/functions/functions.tf`, `src/middleware/cloudFunctions.ts`, `CLAUDE.md`, `docs/DEPLOYMENT.md`. Three new Cloud Functions (no minimum instances).
