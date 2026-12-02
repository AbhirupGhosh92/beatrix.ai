import { randomUUID } from "node:crypto";
import { FieldValue, type DocumentReference } from "firebase-admin/firestore";
import { requireSession } from "./auth";
import { blogBucket, db } from "./firebase";
import { ApiError } from "./http";
import { fileNameKey, parseJupyterFileName } from "./jupyterFileName";
import { blankNotebook, charCount, parseStoredNotebook, sanitizeNotebook, utf8Length, type ImportReport, type NbNotebook } from "./nbformat";
import { readNotebookConfig, type NotebookConfig } from "./notebookValidation";
import type { Role } from "./policy";

/*
 * Notebook actions of the private `blog` function (merged into its ACTIONS table, like the
 * engagement actions). A notebook is a Firestore document `notebooks/{id}` plus two objects in the
 * `<project id>-blog` bucket: `notebooks/<id>/draft.json` (the imported, sanitised nbformat 4 notebook)
 * and `notebooks/<id>/published.json` (the snapshot written by nbPublish). The owner is always the
 * verified session email, never a request field. Every request carries { action, cookie?, config? };
 * config is the notebook-config.json limits forwarded by the Next.js server and re-validated here.
 * Errors: 400 invalid input or over a limit, 401/403 session or role, 404 a missing, malformed or
 * other author's notebook (an admin may read and delete any, the author stays), 409 conflict,
 * 413 a file over maxImportBytes.
 *
 * Old-format data (design D8a): a document without `storedFormat: "nbformat4"` is legacy. Lists never
 * read objects, nbGet of a legacy notebook returns its summary with `legacy: true` and no notebook,
 * nbPublish refuses it (409), the public paths need `publishedFormat: "nbformat4"`, replace-import
 * converts it, and nothing else rewrites or deletes old data (nbDelete removes document and objects
 * without reading them).
 *
 * Summary = { id, title, description, status: "draft"|"published", cellCount, version, createdAt,
 *             updatedAt, publishedAt: string|null, legacy?: true, fileName? (the chosen JupyterLab file
 *             name; author and admin views only, never public), authorEmail? (admin only) }
 * Stored  = Summary & { notebook?: NbNotebook (absent when legacy or unreadable), unreadable?: true }
 *
 * nbList      { scope?: "own"|"all" }                -> { notebooks: Summary[], canSeeAll }
 * nbGet       { id }                                  -> { notebook: Stored }
 * nbImport    { id?, title?, notebook, version? }     -> { notebook: Stored, report: ImportReport }
 *             no id = create (maxNotebooksPerAuthor -> 409; title from the request, else the first
 *             Markdown heading, else "Untitled notebook"); with id = replace the draft content of the
 *             caller's own notebook (`version` REQUIRED, mismatch -> 409, title and description kept,
 *             published.json untouched). The notebook is sanitised here (sanitizeNotebook).
 * nbCreate    { title? }                              -> { notebook: Stored } a blank notebook (one empty code
 *             cell; title or "Untitled notebook"; same per-author cap as nbImport).
 * nbSave      { id, version, title?, description?, fileName? } -> { notebook: Stored, report }
 *             metadata-only save (title, description and the JupyterLab file name; any notebook, also legacy
 *             or unreadable, except that setting a file name needs a readable nbformat notebook: 409 "Import
 *             a .ipynb file first."). `fileName` absent = unchanged, null or "" = back to the automatic name,
 *             a string is validated and normalised by parseJupyterFileName (400 with its fixed reason) and
 *             must be unique among the author's notebooks, case-insensitively (409 naming the other title;
 *             checked inside the transaction with the author's own `authorEmail ==` query, no new index). Author
 *             only (the admin cannot rewrite), `version` REQUIRED (400), mismatch -> 409. A `cells` field is
 *             refused (400): notebook content changes only through nbImport (JupyterLab sync or upload).
 * nbDelete    { id }                                  -> { success: true } (both objects and the doc)
 * nbPublish   { id, description? }                    -> { notebook: Stored } copies the SAVED draft
 *             to published.json; the public title and description are frozen at that moment.
 * nbUnpublish { id }                                  -> { notebook: Stored }
 * nbHeaders   {} (no cookie)                          -> { headers: [{ id, title, description,
 *             publishedAt, authorName }] } published (nbformat4) only, newest first, at most 500.
 * nbPublicGet { id } (no cookie)                      -> { notebook: { id, title, description,
 *             publishedAt, authorName, notebook } } published only; anything else is 404.
 */

const COLLECTION = "notebooks";
const MAX_PUBLIC_LIST = 500;
const FORMAT = "nbformat4";
const UNTITLED = "Untitled notebook";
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
  /** "nbformat4" once the draft was written by nbImport; absent = legacy (first version's format). */
  storedFormat?: string;
  /** "nbformat4" when published.json was written by nbPublish; absent = not public. */
  publishedFormat?: string;
  /** The author's chosen file name in a local JupyterLab (normalised, with .ipynb); absent = automatic. Never public. */
  fileName?: string;
}

type Body = Record<string, unknown>;

/** Storage and session seams; the real ones are the default, a contract script injects fakes. */
export interface NotebookIo {
  db: () => ReturnType<typeof db>;
  readObject: (path: string) => Promise<Buffer>;
  writeObject: (path: string, data: string) => Promise<void>;
  deleteObject: (path: string) => Promise<void>;
  deletePrefix: (prefix: string) => Promise<void>;
  requireSession: (cookie: unknown, permission: "notebook:write") => Promise<{ email: string; role: Role }>;
}

const realIo: NotebookIo = {
  db,
  readObject: async (path) => (await blogBucket().file(path).download())[0],
  writeObject: async (path, data) => {
    await blogBucket().file(path).save(data, { contentType: "application/json", resumable: false });
  },
  deleteObject: async (path) => {
    await blogBucket().file(path).delete({ ignoreNotFound: true });
  },
  deletePrefix: async (prefix) => {
    await blogBucket().deleteFiles({ prefix, force: true });
  },
  requireSession,
};

interface Deps {
  authorNames: (emails: string[]) => Promise<Map<string, string>>;
  authorFallback: string;
  io?: NotebookIo;
}

const draftPath = (id: string) => `notebooks/${id}/draft.json`;
const publishedPath = (id: string) => `notebooks/${id}/published.json`;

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

/** First Markdown heading of the notebook as a title, or "" when there is none. */
export function firstHeading(notebook: NbNotebook): string {
  for (const cell of notebook.cells) {
    if (cell.cell_type !== "markdown") continue;
    for (const line of cell.source.split("\n")) {
      const m = /^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
      if (m && m[1].trim() !== "") return m[1].trim();
    }
  }
  return "";
}

function cutChars(text: string, n: number): string {
  return Array.from(text).slice(0, n).join("");
}

/** A short public description from the first prose of the notebook when the author wrote none. */
function excerptOf(notebook: NbNotebook, n: number): string {
  for (const cell of notebook.cells) {
    if (cell.cell_type !== "markdown") continue;
    const text = cell.source
      .split("\n")
      .filter((l) => !/^\s*#/.test(l))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (text) return cutChars(text, n);
  }
  return "";
}

const isLegacy = (d: StoredNotebookDoc) => d.storedFormat !== FORMAT;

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
  if (isLegacy(d)) out.legacy = true;
  if (d.fileName) out.fileName = d.fileName;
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
  const io = deps.io ?? realIo;
  const ref = (id: string) => io.db().doc(`${COLLECTION}/${id}`);

  async function authorize(body: Body): Promise<{ email: string; role: Role; config: NotebookConfig }> {
    const config = readNotebookConfig(body.config);
    const { email, role } = await io.requireSession(body.cookie, "notebook:write");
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

  /** Reads and re-checks an object; null when it is missing, malformed or not valid JSON. */
  async function readNotebook(path: string): Promise<NbNotebook | null> {
    try {
      return parseStoredNotebook(JSON.parse((await io.readObject(path)).toString("utf-8")));
    } catch (err) {
      console.error("notebook object unreadable", path, err);
      return null;
    }
  }

  const stored = (id: string, d: StoredNotebookDoc, notebook: NbNotebook | null | undefined, role: Role) => {
    const out: Record<string, unknown> = { ...summaryOf(id, d, role === "admin") };
    if (notebook) out.notebook = notebook;
    else if (notebook === null) out.unreadable = true;
    return { notebook: out };
  };

  async function nbList(body: Body) {
    const { email, role } = await authorize(body);
    const all = role === "admin" && body.scope === "all";
    // Documents only: an old or corrupt object can never make the list fail.
    const snap = await (all
      ? io.db().collection(COLLECTION).get()
      : io.db().collection(COLLECTION).where("authorEmail", "==", email).get());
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
    if (isLegacy(data)) return stored(id, data, undefined, role);
    return stored(id, data, await readNotebook(draftPath(id)), role);
  }

  /** Sanitises the request's notebook with the configured limits; every refusal names its reason. */
  function sanitize(raw: unknown, config: NotebookConfig): { notebook: NbNotebook; report: ImportReport; bytes: number } {
    if (typeof raw !== "object" || raw === null) throw new ApiError(400, "The file is not a Jupyter notebook.");
    let inputBytes: number;
    try {
      inputBytes = utf8Length(JSON.stringify(raw));
    } catch {
      throw new ApiError(400, "The file is not a Jupyter notebook.");
    }
    if (inputBytes > config.maxImportBytes) {
      throw new ApiError(413, `The file is over the limit of ${config.maxImportBytes} bytes.`);
    }
    let result: { notebook: NbNotebook; report: ImportReport };
    try {
      result = sanitizeNotebook(raw, config);
    } catch (err) {
      throw new ApiError(400, err instanceof Error ? err.message : "The notebook is not valid.");
    }
    const bytes = utf8Length(JSON.stringify(result.notebook));
    if (bytes > config.maxNotebookBytes) {
      throw new ApiError(400, `The notebook is over the limit of ${config.maxNotebookBytes} bytes after cleaning.`);
    }
    return { ...result, bytes };
  }

  async function checkCap(email: string, config: NotebookConfig, verb: "import" | "create") {
    const count = (await io.db().collection(COLLECTION).where("authorEmail", "==", email).count().get()).data().count;
    if (count >= config.maxNotebooksPerAuthor) {
      throw new ApiError(
        409,
        `You can keep at most ${config.maxNotebooksPerAuthor} notebooks. Delete one to ${verb} another.`,
      );
    }
  }

  async function nbCreate(body: Body) {
    const { email, role, config } = await authorize(body);
    const title = checkNotebookTitle(
      body.title === undefined || body.title === null || body.title === "" ? UNTITLED : body.title,
      config,
    );
    await checkCap(email, config, "create");
    const notebook = blankNotebook();
    const bytes = utf8Length(JSON.stringify(notebook));
    const now = new Date().toISOString();
    const id = randomUUID();
    const doc: StoredNotebookDoc = {
      authorEmail: email,
      title,
      description: "",
      status: "draft",
      version: 1,
      createdAt: now,
      updatedAt: now,
      publishedAt: null,
      cellCount: notebook.cells.length,
      bytes,
      storedFormat: FORMAT,
    };
    await io.writeObject(draftPath(id), JSON.stringify(notebook));
    try {
      await ref(id).create(doc);
    } catch (err) {
      await io.deleteObject(draftPath(id));
      throw err;
    }
    return stored(id, doc, notebook, role);
  }

  async function nbImport(body: Body) {
    const { email, role, config } = await authorize(body);
    const { notebook, report, bytes } = sanitize(body.notebook, config);
    const now = new Date().toISOString();

    if (body.id === undefined || body.id === null) {
      let title: string;
      if (body.title !== undefined && body.title !== null && body.title !== "") {
        title = checkNotebookTitle(body.title, config);
      } else {
        title = checkNotebookTitle(cutChars(firstHeading(notebook) || UNTITLED, config.maxTitleLength), config);
      }
      await checkCap(email, config, "import");
      const id = randomUUID();
      const doc: StoredNotebookDoc = {
        authorEmail: email,
        title,
        description: "",
        status: "draft",
        version: 1,
        createdAt: now,
        updatedAt: now,
        publishedAt: null,
        cellCount: notebook.cells.length,
        bytes,
        storedFormat: FORMAT,
      };
      await io.writeObject(draftPath(id), JSON.stringify(notebook));
      try {
        await ref(id).create(doc);
      } catch (err) {
        await io.deleteObject(draftPath(id));
        throw err;
      }
      return { ...stored(id, doc, notebook, role), report };
    }

    const id = notebookId(body.id);
    if (typeof body.version !== "number" || !Number.isInteger(body.version)) {
      throw new ApiError(400, "The notebook version is required.");
    }
    const expected = body.version;
    let previous: StoredNotebookDoc | undefined;
    const next = await io.db().runTransaction(async (tx) => {
      const r: DocumentReference = ref(id);
      const snap = await tx.get(r);
      // Only the author replaces a draft: the admin may read and delete any notebook, not rewrite it.
      const current = visible(snap.exists ? (snap.data() as StoredNotebookDoc) : undefined, email, role, false);
      if (current.version !== expected) throw new ApiError(409, "This notebook changed elsewhere. Reload to continue.");
      previous = current;
      const updated: StoredNotebookDoc = {
        ...current, // title, description, status and the published snapshot fields stay as they are
        version: current.version + 1,
        updatedAt: now,
        cellCount: notebook.cells.length,
        bytes,
        storedFormat: FORMAT,
      };
      tx.set(r, updated);
      return updated;
    });
    try {
      await io.writeObject(draftPath(id), JSON.stringify(notebook));
    } catch (err) {
      // The version moved but the object did not: put the document back so the author can retry.
      if (previous) await ref(id).set(previous).catch(() => undefined);
      throw err;
    }
    return { ...stored(id, next, notebook, role), report };
  }

  async function nbSave(body: Body) {
    const { email, role, config } = await authorize(body);
    const id = notebookId(body.id);
    const title = body.title !== undefined && body.title !== null ? checkNotebookTitle(body.title, config) : undefined;
    const description =
      body.description !== undefined && body.description !== null
        ? checkNotebookDescription(body.description, config)
        : undefined;
    if (typeof body.version !== "number" || !Number.isInteger(body.version)) {
      throw new ApiError(400, "The notebook version is required.");
    }
    const expected = body.version;
    if (body.cells !== undefined && body.cells !== null) {
      throw new ApiError(400, "Notebook content changes only by importing a .ipynb file.");
    }
    // undefined = leave unchanged, null = clear (automatic name), string = the normalised name.
    let fileName: string | null | undefined;
    if (body.fileName !== undefined) {
      const parsed = parseJupyterFileName(body.fileName === null ? "" : body.fileName);
      if (!parsed.ok) throw new ApiError(400, parsed.reason);
      fileName = parsed.name;
    }
    const next = await io.db().runTransaction(async (tx) => {
      const r: DocumentReference = ref(id);
      const snap = await tx.get(r);
      // Only the author writes: the admin may read and delete any notebook, not rewrite it.
      const current = visible(snap.exists ? (snap.data() as StoredNotebookDoc) : undefined, email, role, false);
      if (current.version !== expected) throw new ApiError(409, "This notebook changed elsewhere. Reload to continue.");
      if (typeof fileName === "string") {
        // A notebook that cannot be opened in JupyterLab (legacy or unreadable) cannot get a file name.
        if (isLegacy(current) || (await readNotebook(draftPath(id))) === null) {
          throw new ApiError(409, "Import a .ipynb file first.");
        }
        // Unique among the author's own notebooks; the transaction reads them, so a concurrent clash retries.
        const mine = await tx.get(io.db().collection(COLLECTION).where("authorEmail", "==", email));
        const key = fileNameKey(fileName);
        const clash = mine.docs.find((d) => {
          const other = d.data() as StoredNotebookDoc;
          return d.id !== id && typeof other.fileName === "string" && fileNameKey(other.fileName) === key;
        });
        if (clash) {
          throw new ApiError(409, `That file name is already used by the notebook "${(clash.data() as StoredNotebookDoc).title}".`);
        }
      }
      const updated: StoredNotebookDoc = {
        ...current, // status and the published snapshot fields stay as they are
        version: current.version + 1,
        updatedAt: new Date().toISOString(),
      };
      if (title !== undefined) updated.title = title;
      if (description !== undefined) updated.description = description;
      if (typeof fileName === "string") updated.fileName = fileName;
      else if (fileName === null) delete updated.fileName;
      tx.set(r, updated);
      return updated;
    });
    const notebook = isLegacy(next) ? undefined : await readNotebook(draftPath(id));
    return {
      ...stored(id, next, notebook, role),
      report: { cells: next.cellCount ?? 0, outputsKept: 0, outputsRemoved: 0, outputsCut: 0, imagesRemoved: 0, removedTypes: [] },
    };
  }

  async function nbDelete(body: Body) {
    const { email, role } = await authorize(body);
    const id = notebookId(body.id);
    await load(id, email, role);
    await ref(id).delete();
    // The bucket keeps noncurrent versions for 30 days, so an operator can still restore the objects.
    // Nothing is read first, so an old or corrupt object cannot block the delete.
    await io.deletePrefix(`notebooks/${id}/`);
    return { success: true };
  }

  async function nbPublish(body: Body) {
    const { email, role, config } = await authorize(body);
    const id = notebookId(body.id);
    // The admin may read and delete any notebook, but publishing is the author's own act.
    const current = await load(id, email, role, false);
    if (isLegacy(current)) throw new ApiError(409, "Import a .ipynb file first.");
    const title = checkNotebookTitle(current.title, config);
    const notebook = await readNotebook(draftPath(id));
    if (!notebook) throw new ApiError(409, "The notebook could not be read. Import the file again.");
    const description =
      body.description === undefined || body.description === null
        ? (current.description ?? "")
        : checkNotebookDescription(body.description, config);
    const publicDescription = description !== "" ? description : excerptOf(notebook, config.maxDescriptionLength);
    const now = new Date().toISOString();
    await io.writeObject(publishedPath(id), JSON.stringify(notebook));
    const updated: StoredNotebookDoc = {
      ...current,
      description,
      status: "published",
      publishedAt: now,
      publishedTitle: title,
      publishedDescription: publicDescription,
      publishedFormat: FORMAT,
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
      publishedFormat: FieldValue.delete(),
      updatedAt,
    });
    // An old-format published object is left in place (never deleted by the rework).
    if (current.publishedFormat === FORMAT) await io.deleteObject(publishedPath(id));
    const rest: StoredNotebookDoc = { ...current, status: "draft", publishedAt: null, updatedAt };
    delete rest.publishedTitle;
    delete rest.publishedDescription;
    delete rest.publishedFormat;
    return stored(id, rest, isLegacy(rest) ? undefined : await readNotebook(draftPath(id)), role);
  }

  async function nbHeaders() {
    const snap = await io
      .db()
      .collection(COLLECTION)
      .where("publishedAt", ">", "")
      .orderBy("publishedAt", "desc")
      .limit(MAX_PUBLIC_LIST)
      .get();
    // Documents only; an old-format published notebook has no publishedFormat and is skipped.
    const published = snap.docs.filter((d) => d.get("status") === "published" && d.get("publishedFormat") === FORMAT);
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
    if (!data || data.status !== "published" || !data.publishedAt || data.publishedFormat !== FORMAT) {
      throw new ApiError(404, "Notebook not found.");
    }
    const notebook = await readNotebook(publishedPath(id)); // structure only, no limits
    if (!notebook) throw new ApiError(404, "Notebook not found.");
    const name = (await deps.authorNames([data.authorEmail])).get(data.authorEmail) ?? deps.authorFallback;
    return { notebook: { ...headerOf(id, data, name), notebook } };
  }

  return { nbList, nbGet, nbImport, nbCreate, nbSave, nbDelete, nbPublish, nbUnpublish, nbHeaders: () => nbHeaders(), nbPublicGet };
}
