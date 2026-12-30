// Which Cloud Function serves each server operation (OpenSpec capability deployment-pipeline,
// "Cloud Functions are grouped by job"). Must equal the groups in functions/src/groups.ts
// (scripts/check-function-groups.mjs). An operation not listed is its own function (`blog`).
export const FUNCTION_GROUPS = {
  core: ['sessionCreate', 'sessionVerify', 'getConfig'],
  resumes: [
    'resumeList', 'resumeGet', 'resumeCreate', 'resumeSave', 'resumeDelete',
    'applicationList', 'applicationGet', 'applicationCreate', 'applicationUpdate', 'applicationDelete',
    'applicationCreateResume',
  ],
  admin: [
    'adminListFiles', 'adminGetFile', 'adminSaveFile', 'adminListUsers', 'adminSetUser',
    'adminListResumeOwners', 'adminPurgeResumeOwner',
  ],
} as const

// A Map, so a name such as `toString` finds nothing.
const GROUP_OF = new Map<string, string>(
  Object.entries(FUNCTION_GROUPS).flatMap(([group, operations]) => operations.map((op) => [op, group] as const)),
)

export function functionGroup(operation: string): string | undefined {
  return GROUP_OF.get(operation)
}
