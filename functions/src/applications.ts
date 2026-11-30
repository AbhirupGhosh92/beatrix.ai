import { randomUUID } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { requireSession } from "./auth";
import {
  checkNew,
  checkPatch,
  readLimits,
  type ApplicationFields,
  type TrackerLimits,
} from "./applicationValidation";
import { db, resumesBucket } from "./firebase";
import { ApiError, privateEndpoint } from "./http";
import type { Role } from "./policy";
import { canCustomize, prefixOf, resumeFile } from "./resumes";

// Job applications. Like the resumes, every handler verifies the caller's session cookie here and
// works only under that owner's path (`application_owners/{email}/applications/{id}`), so another
// user's id simply does not exist for the caller (404). The Next.js server forwards the tracker
// limits and the resume config; only the site can call these functions (IAM).

export const APPLICATION_OWNERS = "application_owners";
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Most writes one Firestore batch may hold. */
const BATCH_LIMIT = 500;

interface StoredApplication extends ApplicationFields {
  id: string;
  /** Legacy tailor JSON: no longer read, written or returned, and never deleted. */
  tailor?: unknown;
  /** The linked resume's id, or null. */
  resumeId: string | null;
  /** Legacy marker of the removed tailored-resume flow; never written. */
  resumeClaimAt?: number | null;
  createdAt: string;
  updatedAt: string;
}

export const ownerDoc = (email: string) => db().doc(`${APPLICATION_OWNERS}/${email}`);
const items = (email: string) => ownerDoc(email).collection("applications");

function itemRef(email: string, id: unknown) {
  if (typeof id !== "string" || !ID.test(id)) throw new ApiError(404, "Application not found.");
  return items(email).doc(id);
}

async function readItem(email: string, id: unknown) {
  const ref = itemRef(email, id);
  const snap = await ref.get();
  if (!snap.exists) throw new ApiError(404, "Application not found.");
  return { ref, application: snap.data() as StoredApplication };
}

function tracker(body: Record<string, unknown>): { limits: TrackerLimits } {
  return { limits: readLimits((body.config as { tracker?: unknown } | undefined)?.tracker) };
}

/** The resume to attach: it must exist under the caller's own prefix, otherwise 404 and nothing is written. */
async function checkResumeId(email: string, value: unknown): Promise<string | null> {
  if (value === null) return null;
  const [exists] = await resumeFile(email, value).exists(); // a malformed id is a 404 as well
  if (!exists) throw new ApiError(404, "Resume not found.");
  return value as string;
}

/** What leaves the function: the legacy claim marker and the legacy tailor JSON are stripped. */
function summary(a: StoredApplication, resumeId: string | null, resumeTitle: string | null = null) {
  const rest: Omit<StoredApplication, "tailor" | "resumeClaimAt"> & { tailor?: unknown; resumeClaimAt?: number | null } = { ...a };
  delete rest.tailor;
  delete rest.resumeClaimAt;
  return { ...rest, resumeId, resumeTitle: resumeId ? resumeTitle : null };
}

/** The owner's resumes that still exist, id to title (one prefix listing; the title is in the object metadata). */
async function liveResumes(email: string): Promise<Map<string, string>> {
  const [files] = await resumesBucket().getFiles({ prefix: prefixOf(email) });
  return new Map(
    files
      .filter((f) => f.name.endsWith(".json"))
      .map((f): [string, string] => [
        f.name.slice(f.name.lastIndexOf("/") + 1, -".json".length),
        String(f.metadata?.metadata?.title ?? "Untitled"),
      ]),
  );
}

/** What a role may hold: the base cap, or only the safety limit for roles that may customize. */
const capFor = (role: Role, limits: TrackerLimits) =>
  canCustomize(role) ? limits.maxApplications : Math.min(limits.baseMaxApplications, limits.maxApplications);

/** The caller's applications. A link to a resume that was deleted is reported (and cleared) as none. */
export const applicationList = privateEndpoint(async (body) => {
  const { email, role } = await requireSession(body.cookie, "features:basic");
  const { limits } = tracker(body);
  const snap = await items(email).limit(limits.maxApplications + 1).get();
  const all = snap.docs.map((d) => d.data() as StoredApplication);

  let live: Map<string, string> | undefined;
  if (all.some((a) => a.resumeId)) live = await liveResumes(email);
  const stale = all.filter((a) => a.resumeId && !live?.has(a.resumeId));
  // A Firestore batch holds at most 500 writes, so clear the links in chunks.
  for (let i = 0; i < stale.length; i += BATCH_LIMIT) {
    const batch = db().batch();
    for (const a of stale.slice(i, i + BATCH_LIMIT)) batch.update(items(email).doc(a.id), { resumeId: null });
    await batch.commit();
  }
  const applications = all
    .map((a) => summary(a, a.resumeId && live?.has(a.resumeId) ? a.resumeId : null, a.resumeId ? live?.get(a.resumeId) ?? null : null))
    .sort((a, b) => b.appliedAt.localeCompare(a.appliedAt) || b.createdAt.localeCompare(a.createdAt));
  return {
    applications,
    statuses: limits.statuses,
    limits: { ...limits, statuses: undefined },
    // The cap shown to the user: a number for base users, null when only the safety limit applies.
    cap: canCustomize(role) ? null : capFor(role, limits),
  };
});

/** One application. */
export const applicationGet = privateEndpoint(async (body) => {
  const { email } = await requireSession(body.cookie, "features:basic");
  const { application } = await readItem(email, body.id);
  return { application: summary(application, application.resumeId) };
});

/** Creates an application. The cap is checked in a transaction so parallel creates cannot pass it. */
export const applicationCreate = privateEndpoint(async (body) => {
  const { email, role } = await requireSession(body.cookie, "features:basic");
  const { limits } = tracker(body);
  const fields = checkNew(body, limits);
  const resumeId = body.resumeId === undefined ? null : await checkResumeId(email, body.resumeId);

  const id = randomUUID();
  const now = new Date().toISOString();
  const stored: StoredApplication = { id, ...fields, resumeId, createdAt: now, updatedAt: now };

  await db().runTransaction(async (tx) => {
    const owner = ownerDoc(email);
    const count = Number((await tx.get(owner)).data()?.count ?? 0);
    const cap = capFor(role, limits);
    if (count >= cap) {
      throw new ApiError(409, `You can keep at most ${cap} applications. Delete one to add another.`);
    }
    tx.set(owner, { email, count: count + 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    tx.set(items(email).doc(id), stored);
  });
  return { application: summary(stored, resumeId) };
});

/** Changes only the fields that are present. `resumeId: null` detaches the resume; a string attaches it (replacing any other). */
export const applicationUpdate = privateEndpoint(async (body) => {
  const { email } = await requireSession(body.cookie, "features:basic");
  const { limits } = tracker(body);
  const { ref, application } = await readItem(email, body.id);

  const patch: Record<string, unknown> = checkPatch(body, limits);
  if (body.resumeId !== undefined) patch.resumeId = await checkResumeId(email, body.resumeId);
  patch.updatedAt = new Date().toISOString();
  await ref.update(patch);
  const next = { ...application, ...patch } as StoredApplication;
  return { application: summary(next, next.resumeId) };
});

/** Deletes an application; an attached resume is kept. */
export const applicationDelete = privateEndpoint(async (body) => {
  const { email } = await requireSession(body.cookie, "features:basic");
  const ref = itemRef(email, body.id);
  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new ApiError(404, "Application not found.");
    const owner = ownerDoc(email);
    const count = Number((await tx.get(owner)).data()?.count ?? 0);
    tx.delete(ref);
    tx.set(owner, { email, count: Math.max(0, count - 1), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  });
  return { success: true };
});

/** Removed: resumes are attached with `applicationUpdate` now. Kept deployed (deleting it needs allow_destructive). */
export const applicationCreateResume = privateEndpoint(async () => {
  throw new ApiError(410, "This action was removed.");
});
