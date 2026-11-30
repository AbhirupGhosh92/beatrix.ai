# Proposal

Fixes #152 (branch `feature/152-attach-resume-to-application`).

## Why

Attaching a resume to a job today means pasting a "Tailor JSON" and creating a new resume from it. Raw JSON is awkward, and users already have resumes in the resume builder. They want to pick one of those for the job, copy a resume to tailor a version per job, and see at a glance which resumes went to which applications.

## What Changes

- The application form no longer edits a Tailor JSON. Instead the user **selects one of their own resumes** and attaches it, can switch it to another, or remove it. The attached resume is shown as a link that opens it in the resume builder.
- The resume builder gets a **Copy** action: a new, saved resume with the same content and a title such as "Copy of <title>". It is an ordinary resume and counts against the resume cap (base users 3, `features:advanced` no cap).
- Each resume shows the **applications it is attached to** (company and role), each a link that opens that application in the job tracker. This appears in the resume list and in the open resume.
- Cardinality: one resume can be attached to many applications; an application has **at most one** resume. The server enforces it, and only the owner's own resumes can be attached (another user's resume id is refused).
- Deleting a resume leaves its applications with no resume (as today); deleting an application leaves the resume.
- The "Create tailored resume" action and the tailor JSON editor are removed from the tracker. **Decision for the owner:** a tailor JSON already stored on existing applications is **kept in storage untouched and not shown or editable** (no data is deleted); an application that already has a linked resume keeps that link.
- The tracker deep link `/job-tracker?open=<applicationId>` opens that application (mirrors `/resume-builder?open=<id>`).

Out of scope: several resumes per application, sharing resumes between users, changes to the resume or application caps, AI tailoring, the resume builder's own "Tailor for Job" AI action, new cloud resources, deleting stored tailor JSON.

## Capabilities

### New Capabilities
None.

### Modified Capabilities
- `job-application-tracker`: replaces the Tailor JSON, "Create a tailored resume", "Tailored resumes use the resume cap" and "Tailor JSON uses the shared JSON editor" requirements with attaching an existing resume, a link to it, and the one-resume-per-application rule; adds the `?open=` deep link.
- `resume-builder`: adds copying a resume and showing, with links, the applications a resume is attached to.

## Impact

- **Code**: `src/components/jobs/` (`ApplicationForm`, `ApplicationTable`, `JobTracker`), `src/components/resume/` (`ResumeList`, `WorkspaceHeader`/editor), `src/store/api.ts` (attach, copy and applications-by-resume endpoints), `src/app/api/applications*` and `src/app/api/resumes*` routes, `src/middleware/applicationService.ts` and `resumeService.ts`.
- **Backend**: `functions/src/applications.ts` and `resumes.ts` (attach/detach, copy through the shared `createResumeFor`, list applications by resume); no new function is expected beyond what the Architect decides, and any new function is a tier-2 decision.
- **Infrastructure**: none expected. A Firestore query by `resumeId` within the owner's collection needs no cross-collection index (the Architect confirms).
- **Docs**: `CLAUDE.md` (job tracker and resume builder sections), `docs/DEPLOYMENT.md` if a function is added, README structure section.
