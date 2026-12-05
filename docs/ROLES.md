# Roles and permissions

The single policy is `src/lib/access.ts`; `functions/src/policy.ts` mirrors the roles and `can()` for the Cloud Functions (a separate package), so edit both together. Access is default-deny: a path that is not public needs a session and at least `site:view`. The UI hides controls with `can()`, but the server decides (the proxy `src/proxy.ts`, the API routes and the functions each check).

## Roles

The role is the `role` field of `allowed_emails/{email}` in Firestore. No entry or `allowed: false` means no access; no `role` is a `reader`; a legacy `admin: true` entry without a role is an `admin`; an unknown value is a `reader`.

| Role | What it can do | How assigned | Relation to other roles |
| --- | --- | --- | --- |
| `reader` | View the signed-in site (`site:view`). | Automatic on first sign-in of a verified email. | Lowest role of the hierarchy. |
| `user-base` | Reader plus the basic features: resume builder and job tracker with the base limits (`features:basic`). | Set by an admin in `/admin/access`. | Hierarchy: holds everything `reader` holds. |
| `user-advanced` | Base user plus customization and the advanced limits (`features:advanced`). | Set by an admin. | Hierarchy: holds everything `user-base` holds. |
| `admin` | Advanced user plus the CMS and user management (`cms:write`), blog authoring (always) and notebooks (`notebook:write`). | Set by an admin; the first admin with `scripts/add-admin.sh <env> <email>`. | Top of the hierarchy: holds everything below it. |
| `notebook-creator` | A reader plus creating, importing and publishing Jupyter notebooks (written in the owner's own JupyterLab) (`site:view`, `notebook:write`, `sites:write`). Nothing from `features:*` or `cms:write`. | Set by an admin in `/admin/access`. | Outside the hierarchy: it inherits nothing from `user-base` or `user-advanced`, and no other role inherits it (only `admin` also holds `notebook:write`). |

**Note on sites:** `notebook-creator` and `admin` can also host static sites (`sites:write`). A hosted page may run its own JavaScript in visitors' browsers under this domain, inside a sandbox with no access to the site's session, cookies, storage or API (see CLAUDE.md, Static sites). Treat the role as trusted: a page can still imitate a login screen, which the sandbox cannot prevent.

**Note:** `notebook-creator` (and `admin`) can publish public pages: whatever a notebook shows after import is visible to anyone. The site never runs code; notebooks are written and run in JupyterLab on the author's own machine and reach the site by import or the local sync (see `docs/JUPYTERLAB.md`).

## Permissions

| Permission | Held by |
| --- | --- |
| `site:view` | Every role. |
| `features:basic` | `user-base`, `user-advanced`, `admin`. |
| `features:advanced` | `user-advanced`, `admin`. |
| `cms:write` | `admin`. |
| `blog:write` | Config-driven: `admin` always, plus the roles listed in `blog-config.json` `writeRoles` (default admin only). Not in the static grants. |
| `notebook:write` | `notebook-creator` and `admin`. Static, not configurable. |
| `sites:write` | `notebook-creator` and `admin`. Static, not configurable. A sibling of `notebook:write` on purpose: hosting scripts is a stronger capability, so a future change to notebook authoring does not grant it. |

## Routes

| Route | Permission |
| --- | --- |
| `/`, `/about`, `/api/auth/session`, `/_next/*`, public files | none (public) |
| `/api/blog/headers`, `/posts/<id>`, `/api/posts/<id>/images/<imageId>`, `/api/posts/<id>/engagement` | none (public) |
| `/notebook`, `/notebook/<id>`, `/api/notebook/headers` | none (public; a published notebook or the list only) |
| `/admin`, `/api/admin/*` | `cms:write` |
| `/resume-builder`, `/api/resumes`, `/api/ai`, `/job-tracker`, `/api/applications` | `features:basic` (and the menu item enabled) |
| `/blog`, `/api/blog/*` | `blog:write` |
| `/notebooks`, `/api/notebooks/*` | `notebook:write` |
| `/sites/all`, `/api/site/headers`, `/sites/<name>`, `/sites/<name>/f/<path>`, `/site-preview/<token>/<path>` | none (public; a published site, its files, the list, or a draft through an unguessable 30-minute preview token) |
| `/sites`, `/api/sites/*` | `sites:write` |
| every other path | `site:view` |

## First admin

A new environment has no admin. Add one with `scripts/add-admin.sh <env> <email>` (`scripts/deploy/check-data.sh` warns after a deploy when none exists). Further roles are managed by admins at `/admin/access`, which refuses self-revoke, self-demote and removing the last active admin.
