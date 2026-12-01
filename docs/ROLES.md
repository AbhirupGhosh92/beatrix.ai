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
| `notebook-creator` | A reader plus writing notebooks and running code (`site:view`, `notebook:write`). Nothing from `features:*` or `cms:write`. | Set by an admin in `/admin/access`. | Outside the hierarchy: it inherits nothing from `user-base` or `user-advanced`, and no other role inherits it (only `admin` also holds `notebook:write`). |

**Warning:** `notebook-creator` (and `admin`) can run code on the machine that hosts a local run of the site. Running is refused on every deployed environment, but on a developer machine the code runs with that machine's privileges. Grant the role only to people you would trust with a shell on that machine.

## Permissions

| Permission | Held by |
| --- | --- |
| `site:view` | Every role. |
| `features:basic` | `user-base`, `user-advanced`, `admin`. |
| `features:advanced` | `user-advanced`, `admin`. |
| `cms:write` | `admin`. |
| `blog:write` | Config-driven: `admin` always, plus the roles listed in `blog-config.json` `writeRoles` (default admin only). Not in the static grants. |
| `notebook:write` | `notebook-creator` and `admin`. Static, not configurable. |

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
| every other path | `site:view` |

## First admin

A new environment has no admin. Add one with `scripts/add-admin.sh <env> <email>` (`scripts/deploy/check-data.sh` warns after a deploy when none exists). Further roles are managed by admins at `/admin/access`, which refuses self-revoke, self-demote and removing the last active admin.
