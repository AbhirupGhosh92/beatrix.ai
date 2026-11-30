# Evidence for #152 (attach a resume to a job application)

No screenshots: sign-in is Google-only, so no session was available to open `/job-tracker` or `/resume-builder`, and no UI was run in a browser (see the PR's "Screenshots / recordings" section).

Commands run on `feature/152-attach-resume-to-application` (Tester and PO):

- `npm run check` (typegen, `tsc --noEmit`, `eslint .`): passed, no errors.
- `npm run build`: passed (Tester).
- `npm run functions:build`: passed (Tester and Architect).
- `scripts/check-functions.sh`: passed, 23 exported functions match `function_names` (Tester).
- `openspec validate attach-resume-to-application --strict`: valid (before archive); `openspec validate --all` after archive: `Totals: 20 passed, 0 failed (20 items)`.

Scenario check by diff review (Tester verdict: PASS on checks and code, every runtime scenario NOT VERIFIABLE live): attach, change/remove, one resume on many applications, one resume per application (single `resumeId` field), another user's resume 404 (`resumeFile(email, id).exists()` on the caller's prefix), copy via `createResumeFor` with the cap transaction, `includeApplications` only when the `job-tracker` item is enabled, `?open=` deep link, tailor JSON never read or deleted, `applicationCreateResume` answers 410.
