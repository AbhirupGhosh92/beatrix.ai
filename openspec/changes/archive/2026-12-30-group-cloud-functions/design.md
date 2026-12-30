# Design

## Groups
| Function | Operations |
|---|---|
| `core` | sessionCreate, sessionVerify, getConfig |
| `resumes` | resumeList/Get/Create/Save/Delete, applicationList/Get/Create/Update/Delete/CreateResume |
| `admin` | adminListFiles, adminGetFile, adminSaveFile, adminListUsers, adminSetUser, adminListResumeOwners, adminPurgeResumeOwner |
| `blog` | unchanged |

## Decisions
- Request body is `{ op, ...same fields }`. `op`, not `action`, because `adminSetUser` already sends `action`.
- Each operation keeps its handler, so its own token, cookie and permission checks are unchanged. An unknown `op`, or one from another group, is 400.
- Callers keep their names; only `callCloudFunction` maps a name to its group.
- `blog` keeps its name: renaming would force one more create and delete.
- `status` has no caller in `src/` and is removed in phase 2 without a replacement.
- Same memory, timeout, concurrency and invoker binding as today.

## Order
1. Phase 1 adds three functions and keeps the old ones, so an old site keeps working. Dev applies functions before the app; prod's app is rolled out by hand later.
2. Never roll the new site out to prod before a prod release has applied phase 1 there: it would call functions that do not exist and sign-in would fail.
3. Phase 2 starts only after prod's site runs phase 1. It needs `allow_destructive`, set only on the owner's request.

## Risks
- A group shares its instance limit (5 instances of 80 requests), lower in total than today.
- A faulty deploy of a group affects all of its operations.
- Startup time per function has not been measured, so the speed gain is not known.
