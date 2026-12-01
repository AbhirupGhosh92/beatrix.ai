## Why

The owner can write blog posts and now also wants to write Python notebooks (code and text cells with their outputs), run them, and publish the result the way a post is published. Running code is the most sensitive capability the site would have, so it needs a role of its own, and for now it must run only on the owner's own machine, with a path to running on a server later.

Fixes #156.

## What Changes

- New role `notebook-creator`, separate from the reader / user-base / user-advanced / admin hierarchy, carrying a new permission `notebook:write`; the admin also holds it. The admin Access panel can assign it.
- A notebook workspace for holders of `notebook:write`: list, create, edit, delete and run notebooks made of Python code cells and text cells, with saved outputs.
- Local execution: a code cell runs in a Python kernel on the machine that runs the site. Execution is refused on every deployed environment and for every other role; the run controls are absent when it is unavailable.
- Publishing: a notebook can be published as a public, read-only static page (cells and the outputs saved at publish time), listed and read like a published post, and unpublished or deleted.
- A roles document describing every role and permission, linked from `CLAUDE.md`.

## Capabilities

### New Capabilities
- `notebooks`: writing, locally running and publishing Python notebooks as static pages.

### Modified Capabilities
- `access-control`: adds the `notebook-creator` role, the `notebook:write` permission and the roles document.

## Impact

- Access policy (`src/lib/access.ts`, mirrored in `functions/src/policy.ts`), proxy and route gating, the admin Access panel role list.
- A new notebook UI, API routes and storage (design to follow the blog's pattern unless the Architect shows why not; any new cloud resource, function or secret needs the owner's approval).
- Docs: new roles document, `CLAUDE.md`.
- No change to blog behavior.

## Out of scope

- Running notebooks on a server (the design only must not block it).
- Sharing or collaboration, non-Python kernels, interactive widgets on published pages, importing or exporting `.ipynb` beyond what the design needs.
