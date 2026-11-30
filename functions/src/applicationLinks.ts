import { db } from "./firebase";

// Which of an owner's applications hold which resume. Firestore only: it must not import
// `applications.ts`, which imports `resumes.ts`.

export interface AttachedApplication {
  id: string;
  company: string;
  role: string;
}

/** Most applications read in one call (the tracker's default safety limit). */
const LIMIT = 500;

/**
 * The owner's applications grouped by the resume they hold. The path is built from the verified
 * session email, so only that owner's applications can appear. One read, no `where`, no index.
 */
export async function applicationsByResume(email: string): Promise<Map<string, AttachedApplication[]>> {
  const snap = await db()
    .collection(`application_owners/${email}/applications`)
    .select("company", "role", "resumeId")
    .limit(LIMIT)
    .get();
  const groups = new Map<string, AttachedApplication[]>();
  for (const doc of snap.docs) {
    const d = doc.data() as { company?: string; role?: string; resumeId?: string | null };
    if (!d.resumeId) continue;
    const list = groups.get(d.resumeId) ?? [];
    list.push({ id: doc.id, company: d.company ?? "", role: d.role ?? "" });
    groups.set(d.resumeId, list);
  }
  for (const list of groups.values()) {
    list.sort((a, b) => a.company.localeCompare(b.company) || a.role.localeCompare(b.role));
  }
  return groups;
}
