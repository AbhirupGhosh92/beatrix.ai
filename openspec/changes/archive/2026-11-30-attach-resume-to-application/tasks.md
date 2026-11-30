## Order

Groups 1 and 2 run in parallel (disjoint files; the API shapes are fixed in design.md D1, D3, D5, D9). Groups 3 and 4 start after group 2 is merged (they use its hooks and types) and run in parallel. Group 5 is last. Every group ends with `npm run check`; groups 1 also `npm run functions:build`.

## 1. Cloud Functions (owner: builder-1)

File set: `functions/src/applications.ts`, `functions/src/applicationValidation.ts`, `functions/src/resumes.ts`, `functions/src/applicationLinks.ts` (new). Nothing else (no `index.ts`, no Terraform).

- [x] 1.1 `applicationCreate` / `applicationUpdate` accept `resumeId` (`string | null`, absent = unchanged): malformed, other user's or missing resume is `404 "Resume not found."` via `resumeFile(email, id).exists()`, nothing written (D1, D2). Scenarios: attach, change/remove, one resume many applications, at most one, another user's resume. Verify: `npm run functions:build`; read-through that no code path writes two ids and the check uses the caller's prefix.
- [x] 1.2 Drop tailor from the API: stop reading/writing `tailor` in create/update, strip `tailor`/`hasTailor` from `summary`/`applicationGet`/list, remove `checkTailor`, `TailorContext` and the `maxTailorBytes` requirement in `readLimits`; make `StoredApplication.tailor` optional and never touched by updates (D6). Replace the body of `applicationCreateResume` with `ApiError(410)` and remove its claim logic and unused imports (D7). Verify: `npm run functions:build`; `functions/src/index.ts` still exports `applicationCreateResume` and `scripts/check-functions.sh` passes.
- [x] 1.3 New `applicationLinks.ts`: `applicationsByResume(email)` selecting `company`, `role`, `resumeId` with `.limit(500)`, grouped in memory, sorted by company then role (D3). `resumeList` accepts `includeApplications === true` and adds `applications` to every resume only then. Scenarios: attached applications, not attached, detached or deleted application. Verify: build; read-through that the path is `application_owners/{email}` from the verified session email.
- [x] 1.4 Copy: `resumeCreate` handles `copyFrom` (owner-scoped `readResume`, title `Copy of <title>` cut to 80, data, view, structure only when `canCustomize`); `createResumeFor` accepts an optional validated `view` and stores it (D5). Scenarios: copy a resume, copy is detached, base user at the cap (409 from the shared transaction), advanced user, another user's resume (404). Verify: build; read-through that only `createResumeFor` reserves the slot.

## 2. Site server, store and types (owner: builder-2)

File set: `src/middleware/applicationService.ts`, `src/middleware/resumeService.ts`, `src/app/api/applications/route.ts`, `src/app/api/applications/[id]/route.ts`, `src/app/api/applications/[id]/resume/route.ts` (delete), `src/app/api/resumes/route.ts`, `src/lib/applicationTypes.ts`, `src/lib/resumeTypes.ts`, `src/store/api.ts`, `src/store/notifications.ts`.

- [x] 2.1 Application routes forward `resumeId` and no longer `tailor`; delete the `[id]/resume` route and `createApplicationResume` (D6). Types: `ApplicationInput.resumeId`, drop `tailor`, `hasTailor`, `CreatedResume`, `maxTailorBytes` from the site's `TrackerLimits` and `ApplicationDetail`/`getApplication` if unused after group 3 (keep until group 3 lands if still referenced; list them in the report).
- [x] 2.2 `GET /api/resumes` passes `includeApplications` only when `featureOff('job-tracker')` returns `null`; `POST /api/resumes` forwards `copyFrom` (and still never an owner or id from the client) (D4, D5). `ResumeSummary.applications?: { id; company; role }[]`.
- [x] 2.3 `store/api.ts`: add `copyResume` (`POST /api/resumes {copyFrom}`, invalidates `Resumes`) and its hook, remove `createTailoredResume`, make create/update/delete application also invalidate `Resumes` (D9); `notifications.ts`: add `copyResume: () => 'Resume copied.'`, remove `createTailoredResume`. Verify: `npm run check` (groups 3 and 4 then compile against these); `rg tailor src/store src/middleware src/app/api/applications` has no hits except the AI `tailorResume` action.

## 3. Job tracker UI (owner: builder-3, after 2)

File set: `src/components/jobs/ApplicationForm.tsx`, `src/components/jobs/ApplicationTable.tsx`, `src/components/jobs/JobTracker.tsx`.

- [x] 3.1 `ApplicationForm`: remove the JSON editor, `useGetApplicationQuery`, tailor draft and "Create tailored resume"; add the resume `<select>` (None plus own resumes, from `useListResumesQuery`), the title link to `/resume-builder?open=<id>`, the "no resumes yet" message with link to `/resume-builder`, and "Resumes are unavailable." on error; `resumeId` joins the draft and `dirty` and is sent on save (`null` to remove) (D9, D10). Scenarios: attach, change or remove, no resumes yet, open the attached resume. Verify in the browser (`preview_start`): attach, switch, remove, two applications with one resume, none-yet state.
- [x] 3.2 `ApplicationTable`: keep the Resume link (title), adjust to the new types. `JobTracker`: open `?open=<id>` once the list is loaded, only for an id in the list (D8). Scenarios: open by link, unknown id, attached resume deleted (list shows none), application deleted (resume kept). Verify in the browser: `/job-tracker?open=<id>` opens the form; an unknown id shows the list.

## 4. Resume builder UI (owner: builder-4, after 2)

File set: `src/components/resume/ResumeList.tsx`, `src/components/resume/ResumeBuilder.tsx`, `src/components/resume/ResumeEditor.tsx`, `src/components/resume/AttachedApplications.tsx` (new). Not `WorkspaceHeader.tsx` (the header gets no change).

- [x] 4.1 `AttachedApplications` (new): renders "Attached to" links `Company - Role` to `/job-tracker?open=<id>`; renders nothing when `applications` is absent or empty (D4, D10). Used in each `ResumeList` row and in `ResumeEditor` under the header from the cached `useListResumesQuery` entry for the open id. Scenarios: attached applications, not attached, tracker unavailable.
- [x] 4.2 Copy: Copy button per `ResumeList` row (disabled when `busy` or at the cap, same hint text), `ResumeBuilder` calls `useCopyResumeMutation` and keeps the list view; the success snackbar comes from notifications. Scenarios: copy a resume, copy is detached, base user at the cap (the error snackbar shows the server message). Verify in the browser: copy, copy at the cap, links to the tracker, deleting the application updates the list.

## 5. Docs and cleanup (owner: architect)

File set: `CLAUDE.md`, `docs/DEPLOYMENT.md`, `README.md` (only if the generated structure changes), `openspec/changes/attach-resume-to-application/tasks.md`.

- [x] 5.1 Update `CLAUDE.md` (job tracker: attach instead of tailor, `?open=`, 410 stub, `includeApplications`; resume builder: copy and attached applications) and `docs/DEPLOYMENT.md` (the 410 stub and the owner-approved follow-up to delete `applicationCreateResume` with `allow_destructive`); run `scripts/update-readme.mjs` if the structure section changes.
- [x] 5.2 Merge groups, tick tasks, run `npm run check`, `npm run functions:build`, `npm run build`, `scripts/check-functions.sh` and `openspec validate attach-resume-to-application --strict`; report ready for testing to the PO.
