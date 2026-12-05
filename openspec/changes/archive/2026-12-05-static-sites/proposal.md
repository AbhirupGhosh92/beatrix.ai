## Why

The owner wants to host small static web pages (demos, write-ups, tools built elsewhere) on this site without a separate hosting service. Notebooks already prove the pattern (authoring role, draft and publish, public pages, private storage); this change gives uploaded HTML, zip archives and folders the same treatment, with the isolation that hosting untrusted pages requires.

Fixes #161.

## What Changes

- New section "Sites": authors upload a single HTML file, a zip archive or a folder, name the site, preview it as a draft, publish it, unpublish it, replace its files and delete it.
- Published sites are public (no sign-in) at `/sites/<name>`, with a public list showing title, author name and date.
- Pages run their own scripts inside a sandbox that cannot reach this site's session, cookies, API or storage.
- Same authors as notebooks (admin and `notebook-creator`), decided by the owner. Whether this is the existing permission or a sibling one is a technical choice for `design.md`, with the same role membership.
- A `sites-config.json` (always listed in `/admin/cms`) with `enabled` and the limits; `enabled: false` makes every sites route answer 404 for every role.
- New private storage bucket for site files (owner approved this one cloud resource); no other new GCP service, function, secret or IAM beyond what the bucket needs.

## Capabilities

### New Capabilities
- `static-sites`: authoring, publishing, public serving, isolation and limits for uploaded static web pages.

### Modified Capabilities
- None as spec deltas now. If `design.md` adds a permission, the Architect tells the PO and a delta for `access-control` is added before approval.

## Impact

- Routes: `/sites` (authoring), `/api/sites/*`, public `/sites/<name>` and a public list.
- Backend: new actions in the single private `blog` function; Firestore documents for site metadata.
- Terraform: one new bucket (versioned, 30-day noncurrent retention) and its protections in `plan_guard.py`.
- Docs: `CLAUDE.md`, `docs/ROLES.md`, `docs/DEPLOYMENT.md`, README, drawer entry in the example profile.

## Out of scope

Server-side code, databases or forms in hosted pages; custom domains; signed-in-only or password-protected sites; in-browser file editing; per-site analytics; rollback beyond bucket versioning; changes to notebooks or the blog.
