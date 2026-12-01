import { randomUUID } from "node:crypto";
import { FieldValue, type DocumentReference } from "firebase-admin/firestore";
import { requireSession } from "./auth";
import { blogBucket, db } from "./firebase";
import { ApiError } from "./http";
import { charCount, docExcerpt, parseStoredNotebook, utf8Length, validateNotebook, type Notebook } from "./notebookDoc";
import { readNotebookConfig, type NotebookConfig } from "./notebookValidation";
import type { Role } from "./policy";

/*
 * Notebook actions of the private `blog` function (merged into its ACTIONS table, like the
 * engagement actions). Notebooks are Firestore documents `notebooks/{id}` plus two objects in the
 * `<project id>-blog` bucket: `notebooks/<id>/draft.json` (the editable notebook) and
 * `notebooks/<id>/published.json` (the snapshot written by nbPublish). The owner is always the
 * verified session email, never a request field. Every request carries { action, cookie?, config? };
 * config is the notebook-config.json limits forwarded by the Next.js server and re-validated here.
 * Errors: 400 invalid input or over a limit, 401/403 session or role, 404 a missing, malformed or
 * other author's notebook (an admin may read and delete any, the author stays), 409 conflict.
 *
 * Summary = { id, title, description, status: "draft"|"published", cellCount, version, createdAt,
 *             updatedAt, publishedAt: string|null, authorEmail? (admin only) }
 * Stored  = Summary & { notebook: Notebook }
 *
 * nbList      { scope?: "own"|"all" }                -> { notebooks: Summary[], canSeeAll }
 * nbGet       { id }                                  -> { notebook: Stored }
 * nbSave      { id?, title, description?, notebook, version? }
 *             no id = create (maxNotebooksPerAuthor -> 409), with id = update (author only),
 *             `version` REQUIRED, mismatch -> 409. Returns { notebook: Stored }.
 * nbDelete    { id }                                  -> { success: true } (both objects and the doc)
 * nbPublish   { id, description? }                    -> { notebook: Stored } copies the SAVED draft
 *             to published.json; the public title and description are frozen at that moment.
 * nbUnpublish { id }                                  -> { notebook: Stored }
 * nbHeaders   {} (no cookie)                          -> { headers: [{ id, title, description,
 *             publishedAt, authorName }] } published only, newest first, at most 500.
 * nbPublicGet { id } (no cookie)                      -> { notebook: { id, title, description,
 *             publishedAt, authorName, notebook } } published only; anything else is 404.
 */

const COLLECTION = "notebooks";
const MAX_PUBLIC_LIST = 500;
export const NOTEBOOK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface StoredNotebookDoc {
  authorEmail: string;
  title: string;
  description: string;
  status: "draft" | "published";
  version: number;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  /** Frozen at publish: the public list and page never follow later draft edits. */
  publishedTitle?: string;
  publishedDescription?: string;
  cellCount: number;
  bytes: number;
}

type Body = Record<string, unknown>;

interface Deps {
  authorNames: (emails: string[]) => Promise<Map<string, string>>;
  authorFallback: string;
}

const ref = (id: string) => db().doc(`${COLLECTION}/${id}`);
const draftFile = (id: string) => blogBucket().file(`notebooks/${id}/draft.json`);
const publishedFile = (id: string) => blogBucket().file(`notebooks/${id}/published.json`);

/** A malformed id can never match a notebook, so it is a 404 like a missing one. */
export function notebookId(value: unknown): string {
  if (typeof value !== "string" || !NOTEBOOK_ID.test(value)) throw new ApiError(404, "Notebook not found.");
  return value;
}

export function checkNotebookTitle(value: unknown, config: NotebookConfig): string {
  if (typeof value !== "string" || value.trim() === "" || charCount(value.trim()) > config.maxTitleLength) {
    throw new ApiError(400, `Title must be 1-${config.maxTitleLength} characters.`);
  }
  return value.trim();
}

export function checkNotebookDescription(value: unknown, config: NotebookConfig): string {
  if (typeof value !== "string") throw new ApiError(400, "The description must be text.");
  const text = value.trim();
  if (charCount(text) > config.maxDescriptionLength) {
    throw new ApiError(400, `The description is over the limit of ${config.maxDescriptionLength} characters.`);
  }
  return text;
}

export function checkNotebook(value: unknown, config: NotebookConfig): Notebook {
  try {
    return validateNotebook(value, config);
  } catch (err) {
    throw new ApiError(400, err instanceof Error ? err.message : "The notebook is not valid.");
  }
}

/** The author's own view of a notebook row; the email only when `withAuthor` (admin). */
export function summaryOf(id: string, d: StoredNotebookDoc, withAuthor: boolean) {
  const out: Record<string, unknown> = {
    id,
    title: d.title,
    description: d.description ?? "",
    status: d.status,
    cellCount: d.cellCount ?? 0,
    version: d.version,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    publishedAt: d.publishedAt ?? null,
  };
  if (withAuthor) out.authorEmail = d.authorEmail;
  return out;
}

/** Public header: explicit whitelist, never an email or private field. */
export function headerOf(id: string, d: StoredNotebookDoc, authorName: string) {
  return {
    id,
    title: d.publishedTitle ?? d.title,
    description: d.publishedDescription ?? d.description ?? "",
    publishedAt: d.publishedAt as string,
    authorName,
  };
}

export function createNotebookActions(deps: Deps): Record<string, (body: Body) => Promise<unknown>> {
  async function authorize(body: Body): Promise<{ email: string; role: Role; config: NotebookConfig }> {
    const config = readNotebookConfig(body.config);
    const { email, role } = await requireSession(body.cookie, "notebook:write");
    return { email, role, config };
  }

  function visible(data: StoredNotebookDoc | undefined, email: string, role: Role, adminOk = true): StoredNotebookDoc {
    if (!data || (data.authorEmail !== email && !(adminOk && role === "admin"))) {
      throw new ApiError(404, "Notebook not found.");
    }
    return data;
  }

  async function load(id: string, email: string, role: Role, adminOk = true) {
    const snap = await ref(id).get();
    return visible(snap.exists ? (snap.data() as StoredNotebookDoc) : undefined, email, role, adminOk);
  }

  async function readDraft(id: string): Promise<Notebook> {
    try {
      const [bytes] = await draftFile(id).download();
      return parseStoredNotebook(JSON.parse(bytes.toString("utf-8")));
    } catch (err) {
      console.error("notebook draft unreadable", id, err);
      throw new ApiError(500, "The notebook could not be read.");
    }
  }

  const stored = (id: string, d: StoredNotebookDoc, notebook: Notebook, role: Role) => ({
    notebook: { ...summaryOf(id, d, role === "admin"), notebook },
  });

  async function nbList(body: Body) {
    const { email, role } = await authorize(body);
    const all = role === "admin" && body.scope === "all";
    const snap = await (all
      ? db().collection(COLLECTION).get()
      : db().collection(COLLECTION).where("authorEmail", "==", email).get());
    const notebooks = snap.docs
      .map((d) => ({ id: d.id, data: d.data() as StoredNotebookDoc }))
      .sort((a, b) => String(b.data.updatedAt).localeCompare(String(a.data.updatedAt)))
      .map((n) => summaryOf(n.id, n.data, all));
    return { notebooks, canSeeAll: role === "admin" };
  }

  async function nbGet(body: Body) {
    const { email, role } = await authorize(body);
    const id = notebookId(body.id);
    const data = await load(id, email, role);
    return stored(id, data, await readDraft(id), role);
  }

  async function writeDraft(id: string, notebook: Notebook) {
    await draftFile(id).save(JSON.stringify(notebook), { contentType: "application/json", resumable: false });
  }

  async function nbSave(body: Body) {
    const { email, role, config } = await authorize(body);
    const title = checkNotebookTitle(body.title, config);
    const notebook = checkNotebook(body.notebook, config);
    const description =
      body.description === undefined || body.description === null ? undefined : checkNotebookDescription(body.description, config);
    const bytes = utf8Length(JSON.stringify(notebook));
    const now = new Date().toISOString();

    if (body.id === undefined || body.id === null) {
      const count = (await db().collection(COLLECTION).where("authorEmail", "==", email).count().get()).data().count;
      if (count >= config.maxNotebooksPerAuthor) {
        throw new ApiError(
          409,
          `You can keep at most ${config.maxNotebooksPerAuthor} notebooks. Delete one to create another.`,
        );
      }
      const id = randomUUID();
      const doc: StoredNotebookDoc = {
        authorEmail: email,
        title,
        description: description ?? "",
        status: "draft",
        version: 1,
        createdAt: now,
        updatedAt: now,
        publishedAt: null,
        cellCount: notebook.cells.length,
        bytes,
      };
      await writeDraft(id, notebook);
      try {
        await ref(id).create(doc);
      } catch (err) {
        await draftFile(id).delete({ ignoreNotFound: true });
        throw err;
      }
      return stored(id, doc, notebook, role);
    }

    const id = notebookId(body.id);
    if (typeof body.version !== "number" || !Number.isInteger(body.version)) {
      throw new ApiError(400, "The notebook version is required.");
    }
    const expected = body.version;
    let previous: StoredNotebookDoc | undefined;
    const next = await db().runTransaction(async (tx) => {
      const r: DocumentReference = ref(id);
      const snap = await tx.get(r);
      // Only the author edits a draft: the admin may read and delete any notebook, not rewrite it.
      const current = visible(snap.exists ? (snap.data() as StoredNotebookDoc) : undefined, email, role, false);
      if (current.version !== expected) throw new ApiError(409, "This notebook changed elsewhere. Reload to continue.");
      previous = current;
      const updated: StoredNotebookDoc = {
        ...current, // authorEmail, status and the published snapshot fields stay as they are
        title,
        description: description ?? current.description ?? "",
        version: current.version + 1,
        updatedAt: now,
        cellCount: notebook.cells.length,
        bytes,
      };
      tx.set(r, updated);
      return updated;
    });
    try {
      await writeDraft(id, notebook);
    } catch (err) {
      // The version moved but the object did not: put the document back so the author can retry.
      if (previous) await ref(id).set(previous).catch(() => undefined);
      throw err;
    }
    return stored(id, next, notebook, role);
  }

  async function nbDelete(body: Body) {
    const { email, role } = await authorize(body);
    const id = notebookId(body.id);
    await load(id, email, role);
    await ref(id).delete();
    // The bucket keeps noncurrent versions for 30 days, so an operator can still restore the objects.
    await blogBucket().deleteFiles({ prefix: `notebooks/${id}/`, force: true });
    return { success: true };
  }

  async function nbPublish(body: Body) {
    const { email, role, config } = await authorize(body);
    const id = notebookId(body.id);
    // The admin may read and delete any notebook, but publishing is the author's own act.
    const current = await load(id, email, role, false);
    const title = checkNotebookTitle(current.title, config);
    const notebook = checkNotebook(await readDraft(id), config);
    const description =
      body.description === undefined || body.description === null
        ? (current.description ?? "")
        : checkNotebookDescription(body.description, config);
    const publicDescription = description !== "" ? description : docExcerpt(notebook, config.maxDescriptionLength);
    const now = new Date().toISOString();
    await publishedFile(id).save(JSON.stringify(notebook), { contentType: "application/json", resumable: false });
    const updated: StoredNotebookDoc = {
      ...current,
      description,
      status: "published",
      publishedAt: now,
      publishedTitle: title,
      publishedDescription: publicDescription,
      updatedAt: now,
    };
    await ref(id).set(updated);
    return stored(id, updated, notebook, role);
  }

  async function nbUnpublish(body: Body) {
    const { email, role } = await authorize(body);
    const id = notebookId(body.id);
    const current = await load(id, email, role, false);
    const updatedAt = new Date().toISOString();
    await ref(id).update({
      status: "draft",
      publishedAt: null,
      publishedTitle: FieldValue.delete(),
      publishedDescription: FieldValue.delete(),
      updatedAt,
    });
    await publishedFile(id).delete({ ignoreNotFound: true });
    const rest: StoredNotebookDoc = { ...current, status: "draft", publishedAt: null, updatedAt };
    delete rest.publishedTitle;
    delete rest.publishedDescription;
    return stored(id, rest, await readDraft(id), role);
  }

  async function nbHeaders() {
    const snap = await db()
      .collection(COLLECTION)
      .where("publishedAt", ">", "")
      .orderBy("publishedAt", "desc")
      .limit(MAX_PUBLIC_LIST)
      .get();
    const published = snap.docs.filter((d) => d.get("status") === "published");
    const names = await deps.authorNames(published.map((d) => String(d.get("authorEmail") ?? "")).filter(Boolean));
    return {
      headers: published.map((d) =>
        headerOf(d.id, d.data() as StoredNotebookDoc, names.get(String(d.get("authorEmail") ?? "")) ?? deps.authorFallback),
      ),
    };
  }

  async function nbPublicGet(body: Body) {
    const id = notebookId(body.id);
    const snap = await ref(id).get();
    const data = snap.exists ? (snap.data() as StoredNotebookDoc) : undefined;
    if (!data || data.status !== "published" || !data.publishedAt) throw new ApiError(404, "Notebook not found.");
    let notebook: Notebook;
    try {
      const [bytes] = await publishedFile(id).download();
      notebook = parseStoredNotebook(JSON.parse(bytes.toString("utf-8"))); // structure only, no limits
    } catch (err) {
      console.error("published notebook unreadable", id, err);
      throw new ApiError(404, "Notebook not found.");
    }
    const name = (await deps.authorNames([data.authorEmail])).get(data.authorEmail) ?? deps.authorFallback;
    return { notebook: { ...headerOf(id, data, name), notebook } };
  }

  return { nbList, nbGet, nbSave, nbDelete, nbPublish, nbUnpublish, nbHeaders: () => nbHeaders(), nbPublicGet };
}
