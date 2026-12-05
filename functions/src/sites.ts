import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { DocumentReference } from "firebase-admin/firestore";
import { requireSession } from "./auth";
import { db, sitesBucket } from "./firebase";
import { ApiError } from "./http";
import type { Role } from "./policy";
import { checkSiteFiles, ENTRY_PAGE, MIN_NAME_LENGTH, parseSiteName, SITE_NAME } from "./siteFiles";
import { readZip } from "./siteZip";
import { readSitesConfig, type SitesConfig } from "./siteValidation";

/*
 * Static-site actions of the private `blog` function (merged into its ACTIONS table, like the
 * notebook actions; OpenSpec change static-sites, issue #161, design D3, D4, D5, D9). A site is a
 * Firestore document `sites/{name}` (the document id IS the name, so uniqueness is one `create()`)
 * plus objects `<siteUid>/<setId>/<path>` in the private `<project id>-sites` bucket. The owner is
 * always the verified session email, never a request field. Every session request carries
 * { action, cookie?, config? }; config is sites-config.json forwarded by the Next.js server and
 * re-validated here (readSitesConfig).
 *
 * Errors: 400 invalid input or over a limit (the message names the limit or file), 401/403 session or
 * role (`sites:write`), 404 a missing, malformed or other author's site (the admin may preview,
 * publish, unpublish, replace, save and delete any site, the author stays), 409 name taken, site limit
 * or version mismatch, 413 an upload over maxUploadBytes.
 *
 * Storage sets: an upload writes a NEW set (random setId) and only then, in one transaction with the
 * `version` check, swaps `draftSet`/`draftFiles`; a failure before the swap removes the new set, the
 * old set is removed afterwards. Publish copies the draft set to a NEW set and then swaps
 * `publishedSet`/`publishedFiles` in the transaction, so a visitor sees the old or the new complete
 * site, never a mix, and a later upload never changes what is public until the next publish.
 *
 * Summary = { name, title, status: "draft"|"published", version, createdAt, updatedAt,
 *             publishedAt: string|null, fileCount, fileBytes, hasUnpublishedChanges,
 *             authorEmail? (admin only) }
 * Detail  = Summary & { files: [{ path, size, type }], publishedFileCount }
 *
 * siteList         { scope?: "own"|"all" }                    -> { sites: Summary[], canSeeAll }
 * siteGet          { name }                                    -> { site: Detail }
 * siteUpload       { name, title?, upload, version? }          -> { site: Detail }
 *                  no version = create (taken -> 409, maxSitesPerAuthor -> 409, title defaults to the
 *                  name); with version = replace the draft of that site (mismatch -> 409, title kept
 *                  unless given). upload = { kind: "html", name?, dataBase64 } | { kind: "zip",
 *                  dataBase64 } | { kind: "files", files: [{ path, dataBase64 }] }.
 * siteSave         { name, version, title }                    -> { site: Detail } (metadata only)
 * sitePublish      { name, version }                           -> { site: Detail }
 * siteUnpublish    { name, version }                           -> { site: Detail }
 * siteDelete       { name }                                    -> { success: true }
 * sitePreviewToken { name }                                    -> { token, expiresAt } (only the
 *                  token's SHA-256 is stored; a new token replaces the old one; the draft is served
 *                  by sitePreviewFile until previewExpiresAt)
 * Public (no cookie), anything unpublished, expired, unknown, malformed or not in the manifest is the
 * same 404, and output is built from explicit field lists (no email, siteUid, hash or storage path):
 * siteHeaders      {}                -> { headers: [{ name, title, publishedAt, authorName }] }
 * sitePublicGet    { name }          -> { site: { name, title, publishedAt, authorName } }
 * sitePublicFile   { name, path }    -> { contentType, size, dataBase64 }
 * sitePreviewFile  { token, path }   -> { contentType, size, dataBase64 }
 */

const COLLECTION = "sites";
const MAX_PUBLIC_LIST = 500;
const COPY_CONCURRENCY = 16;
const MAX_NAME_FIELD = 63;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export interface SiteFile {
  path: string;
  size: number;
  type: string;
}

export interface StoredSiteDoc {
  authorEmail: string;
  title: string;
  status: "draft" | "published";
  version: number;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  /** Frozen at publish: the public list and wrapper never follow later title edits. */
  publishedTitle?: string;
  /** Random storage namespace; a recreated name gets a new one, so it never touches old objects. */
  siteUid: string;
  draftSet: string;
  draftFiles: SiteFile[];
  publishedSet?: string;
  publishedFiles?: SiteFile[];
  /** The draft set that was copied at publish, to tell whether the draft moved on since. */
  publishedFromSet?: string;
  previewHash?: string;
  previewExpiresAt?: string;
  fileBytes: number;
}

type Body = Record<string, unknown>;

/** Storage, session and clock seams; the real ones are the default, a contract script injects fakes. */
export interface SitesIo {
  db: () => ReturnType<typeof db>;
  readObject: (path: string) => Promise<Buffer>;
  writeObject: (path: string, data: Buffer, contentType: string) => Promise<void>;
  copyObject: (from: string, to: string) => Promise<void>;
  deletePrefix: (prefix: string) => Promise<void>;
  requireSession: (cookie: unknown, permission: "sites:write") => Promise<{ email: string; role: Role }>;
  now: () => Date;
}

const realIo: SitesIo = {
  db,
  readObject: async (path) => (await sitesBucket().file(path).download())[0],
  writeObject: async (path, data, contentType) => {
    await sitesBucket().file(path).save(data, { contentType, resumable: false });
  },
  copyObject: async (from, to) => {
    await sitesBucket().file(from).copy(sitesBucket().file(to));
  },
  deletePrefix: async (prefix) => {
    await sitesBucket().deleteFiles({ prefix, force: true });
  },
  requireSession,
  now: () => new Date(),
};

interface Deps {
  authorNames: (emails: string[]) => Promise<Map<string, string>>;
  authorFallback: string;
  io?: SitesIo;
}

const objectPath = (uid: string, set: string, path: string) => `${uid}/${set}/${path}`;
const setPrefix = (uid: string, set: string) => `${uid}/${set}/`;

/** A name that cannot match a site is a 404, never a validation message (public paths included). */
function siteName(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length < MIN_NAME_LENGTH ||
    value.length > MAX_NAME_FIELD ||
    !SITE_NAME.test(value)
  ) {
    throw new ApiError(404, "Site not found.");
  }
  return value;
}

function checkTitle(value: unknown, config: SitesConfig): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "" || Array.from(text).length > config.maxTitleLength) {
    throw new ApiError(400, `Title must be 1-${config.maxTitleLength} characters.`);
  }
  return text;
}

function versionOf(body: Body): number {
  if (typeof body.version !== "number" || !Number.isInteger(body.version)) {
    throw new ApiError(400, "The site version is required.");
  }
  return body.version;
}

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

const isAlreadyExists = (err: unknown) =>
  typeof err === "object" && err !== null && ((err as { code?: unknown }).code === 6 || /ALREADY_EXISTS/.test(String((err as { message?: unknown }).message)));
const isNotFound = (err: unknown) =>
  typeof err === "object" && err !== null && (err as { code?: unknown }).code === 5;

/** Runs `fn` over `items` with at most `limit` in flight; the first failure rejects after the rest settle. */
async function pool<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failure: unknown;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const item = items[next++];
      try {
        await fn(item);
      } catch (err) {
        if (!failed) {
          failed = true;
          failure = err;
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failed) throw failure;
}

function filesOf(d: StoredSiteDoc): SiteFile[] {
  return d.draftFiles.map((f) => ({ path: f.path, size: f.size, type: f.type }));
}

export function hasUnpublishedChanges(d: StoredSiteDoc): boolean {
  return d.status === "published" && (d.publishedFromSet !== d.draftSet || d.publishedTitle !== d.title);
}

/** The author's own view of a site row; the email only when `withAuthor` (admin). */
export function summaryOf(name: string, d: StoredSiteDoc, withAuthor: boolean) {
  const out: Record<string, unknown> = {
    name,
    title: d.title,
    status: d.status,
    version: d.version,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    publishedAt: d.publishedAt ?? null,
    fileCount: d.draftFiles.length,
    fileBytes: d.fileBytes,
    hasUnpublishedChanges: hasUnpublishedChanges(d),
  };
  if (withAuthor) out.authorEmail = d.authorEmail;
  return out;
}

export function detailOf(name: string, d: StoredSiteDoc, withAuthor: boolean) {
  return {
    ...summaryOf(name, d, withAuthor),
    files: filesOf(d),
    publishedFileCount: d.publishedFiles?.length ?? 0,
  };
}

/** Public header: explicit whitelist, never an email or private field. */
export function headerOf(name: string, d: StoredSiteDoc, authorName: string) {
  return { name, title: d.publishedTitle ?? d.title, publishedAt: d.publishedAt as string, authorName };
}

interface Incoming {
  path: string;
  size: number;
  data: Buffer;
}

function decodeBase64(value: unknown, what: string, config: SitesConfig): Buffer {
  if (typeof value !== "string") throw new ApiError(400, `${what} is missing.`);
  if (value.length > Math.ceil((config.maxUploadBytes * 4) / 3) + 4) {
    throw new ApiError(413, `The upload is over the limit of ${config.maxUploadBytes} bytes (maxUploadBytes).`);
  }
  if (!BASE64.test(value)) throw new ApiError(400, `${what} is not valid base64.`);
  return Buffer.from(value, "base64");
}

/** Turns the request's `upload` into checked files; every refusal is a 400/413 naming the limit or file. */
function unpack(upload: unknown, config: SitesConfig): Array<Incoming & { type: string }> {
  if (typeof upload !== "object" || upload === null) throw new ApiError(400, "The upload is missing.");
  const u = upload as Record<string, unknown>;
  let incoming: Incoming[];
  if (u.kind === "html") {
    if (u.name !== undefined && (typeof u.name !== "string" || !/\.html?$/i.test(u.name))) {
      throw new ApiError(400, "The file must be an .html or .htm file.");
    }
    const data = decodeBase64(u.dataBase64, "The file", config);
    if (data.length > config.maxUploadBytes) {
      throw new ApiError(413, `The upload is over the limit of ${config.maxUploadBytes} bytes (maxUploadBytes).`);
    }
    incoming = [{ path: ENTRY_PAGE, size: data.length, data }];
  } else if (u.kind === "zip") {
    const data = decodeBase64(u.dataBase64, "The archive", config);
    if (data.length > config.maxUploadBytes) {
      throw new ApiError(413, `The upload is over the limit of ${config.maxUploadBytes} bytes (maxUploadBytes).`);
    }
    const zip = readZip(data, config);
    if ("error" in zip) throw new ApiError(400, zip.error);
    incoming = zip.entries.map((e) => ({ path: e.path, size: e.size, data: e.data }));
  } else if (u.kind === "files") {
    if (!Array.isArray(u.files) || u.files.length === 0) throw new ApiError(400, "The upload has no files.");
    if (u.files.length > 2 * config.maxFiles) {
      throw new ApiError(400, `The upload has ${u.files.length} files; the limit is ${config.maxFiles} (maxFiles).`);
    }
    incoming = [];
    let total = 0;
    for (const f of u.files) {
      if (typeof f !== "object" || f === null || typeof (f as Record<string, unknown>).path !== "string") {
        throw new ApiError(400, "A file has no path.");
      }
      const data = decodeBase64((f as Record<string, unknown>).dataBase64, "A file", config);
      total += data.length;
      if (total > config.maxUploadBytes) {
        throw new ApiError(413, `The upload is over the limit of ${config.maxUploadBytes} bytes (maxUploadBytes).`);
      }
      incoming.push({ path: (f as Record<string, unknown>).path as string, size: data.length, data });
    }
  } else {
    throw new ApiError(400, "The upload must be an HTML file, a zip archive or a folder.");
  }
  const checked = checkSiteFiles(incoming, config);
  if ("error" in checked) throw new ApiError(400, checked.error);
  return checked.files;
}

export function createSiteActions(deps: Deps): Record<string, (body: Body) => Promise<unknown>> {
  const io = deps.io ?? realIo;
  const ref = (name: string) => io.db().doc(`${COLLECTION}/${name}`);
  const nowIso = () => io.now().toISOString();

  async function authorize(body: Body): Promise<{ email: string; role: Role; config: SitesConfig }> {
    const config = readSitesConfig(body.config);
    const { email, role } = await io.requireSession(body.cookie, "sites:write");
    return { email, role, config };
  }

  /** The caller's site; another author's is a 404 except for the admin. */
  function visible(data: StoredSiteDoc | undefined, email: string, role: Role): StoredSiteDoc {
    if (!data || (data.authorEmail !== email && role !== "admin")) throw new ApiError(404, "Site not found.");
    return data;
  }

  async function load(name: string, email: string, role: Role) {
    const snap = await ref(name).get();
    return visible(snap.exists ? (snap.data() as StoredSiteDoc) : undefined, email, role);
  }

  /** Best-effort removal of a set nobody references; a leftover is only unreferenced storage. */
  async function dropSet(uid: string, set: string | undefined) {
    if (!set) return;
    try {
      await io.deletePrefix(setPrefix(uid, set));
    } catch (err) {
      console.error("site set cleanup failed", uid, set, err);
    }
  }

  async function writeSet(uid: string, set: string, files: Array<Incoming & { type: string }>) {
    await pool(files, COPY_CONCURRENCY, (f) => io.writeObject(objectPath(uid, set, f.path), f.data, f.type));
  }

  const manifestOf = (files: Array<{ path: string; size: number; type: string }>): SiteFile[] =>
    files.map((f) => ({ path: f.path, size: f.size, type: f.type }));

  async function siteList(body: Body) {
    const { email, role } = await authorize(body);
    const all = role === "admin" && body.scope === "all";
    const snap = await (all
      ? io.db().collection(COLLECTION).get()
      : io.db().collection(COLLECTION).where("authorEmail", "==", email).get());
    const sites = snap.docs
      .map((d) => ({ name: d.id, data: d.data() as StoredSiteDoc }))
      .sort((a, b) => String(b.data.updatedAt).localeCompare(String(a.data.updatedAt)))
      .map((s) => summaryOf(s.name, s.data, all));
    return { sites, canSeeAll: role === "admin" };
  }

  async function siteGet(body: Body) {
    const { email, role } = await authorize(body);
    const name = siteName(body.name);
    return { site: detailOf(name, await load(name, email, role), role === "admin") };
  }

  async function createSite(body: Body, email: string, role: Role, config: SitesConfig) {
    const parsed = parseSiteName(body.name, config);
    if ("error" in parsed) throw new ApiError(400, parsed.error);
    const name = parsed.name;
    const title = checkTitle(
      body.title === undefined || body.title === null || body.title === ""
        ? Array.from(name).slice(0, config.maxTitleLength).join("")
        : body.title,
      config,
    );
    const files = unpack(body.upload, config);
    if ((await ref(name).get()).exists) throw new ApiError(409, "That site name is already taken.");
    const count = (await io.db().collection(COLLECTION).where("authorEmail", "==", email).count().get()).data().count;
    if (count >= config.maxSitesPerAuthor) {
      throw new ApiError(409, `You can keep at most ${config.maxSitesPerAuthor} sites. Delete one to create another.`);
    }
    const uid = randomUUID();
    const set = randomUUID();
    const now = nowIso();
    const manifest = manifestOf(files);
    const doc: StoredSiteDoc = {
      authorEmail: email,
      title,
      status: "draft",
      version: 1,
      createdAt: now,
      updatedAt: now,
      publishedAt: null,
      siteUid: uid,
      draftSet: set,
      draftFiles: manifest,
      fileBytes: manifest.reduce((n, f) => n + f.size, 0),
    };
    try {
      await writeSet(uid, set, files);
      try {
        await ref(name).create(doc);
      } catch (err) {
        if (isAlreadyExists(err)) throw new ApiError(409, "That site name is already taken.");
        throw err;
      }
    } catch (err) {
      await dropSet(uid, set);
      throw err;
    }
    return { site: detailOf(name, doc, role === "admin") };
  }

  async function siteUpload(body: Body) {
    const { email, role, config } = await authorize(body);
    if (body.version === undefined || body.version === null) return createSite(body, email, role, config);

    const name = siteName(body.name);
    const expected = versionOf(body);
    const title = body.title === undefined || body.title === null ? undefined : checkTitle(body.title, config);
    const current = await load(name, email, role);
    const files = unpack(body.upload, config);
    if (current.version !== expected) throw new ApiError(409, "This site changed elsewhere. Reload to continue.");
    const uid = current.siteUid;
    const set = randomUUID();
    const manifest = manifestOf(files);
    let previous: StoredSiteDoc | undefined;
    let next: StoredSiteDoc;
    try {
      await writeSet(uid, set, files);
      next = await io.db().runTransaction(async (tx) => {
        const r: DocumentReference = ref(name);
        const snap = await tx.get(r);
        const stored = visible(snap.exists ? (snap.data() as StoredSiteDoc) : undefined, email, role);
        if (stored.version !== expected || stored.siteUid !== uid) {
          throw new ApiError(409, "This site changed elsewhere. Reload to continue.");
        }
        previous = stored;
        const updated: StoredSiteDoc = {
          ...stored, // author, status and the published snapshot stay as they are
          version: stored.version + 1,
          updatedAt: nowIso(),
          draftSet: set,
          draftFiles: manifest,
          fileBytes: manifest.reduce((n, f) => n + f.size, 0),
        };
        if (title !== undefined) updated.title = title;
        tx.set(r, updated);
        return updated;
      });
    } catch (err) {
      await dropSet(uid, set);
      throw err;
    }
    await dropSet(uid, previous?.draftSet);
    return { site: detailOf(name, next, role === "admin") };
  }

  async function siteSave(body: Body) {
    const { email, role, config } = await authorize(body);
    const name = siteName(body.name);
    const expected = versionOf(body);
    const title = checkTitle(body.title, config);
    const next = await io.db().runTransaction(async (tx) => {
      const r: DocumentReference = ref(name);
      const snap = await tx.get(r);
      const stored = visible(snap.exists ? (snap.data() as StoredSiteDoc) : undefined, email, role);
      if (stored.version !== expected) throw new ApiError(409, "This site changed elsewhere. Reload to continue.");
      const updated: StoredSiteDoc = { ...stored, title, version: stored.version + 1, updatedAt: nowIso() };
      tx.set(r, updated);
      return updated;
    });
    return { site: detailOf(name, next, role === "admin") };
  }

  async function sitePublish(body: Body) {
    const { email, role } = await authorize(body);
    const name = siteName(body.name);
    const expected = versionOf(body);
    const current = await load(name, email, role);
    if (current.version !== expected) throw new ApiError(409, "This site changed elsewhere. Reload to continue.");
    const uid = current.siteUid;
    const from = current.draftSet;
    const fresh = randomUUID();
    let previous: StoredSiteDoc | undefined;
    let next: StoredSiteDoc;
    try {
      await pool(current.draftFiles, COPY_CONCURRENCY, (f) =>
        io.copyObject(objectPath(uid, from, f.path), objectPath(uid, fresh, f.path)),
      );
      next = await io.db().runTransaction(async (tx) => {
        const r: DocumentReference = ref(name);
        const snap = await tx.get(r);
        const stored = visible(snap.exists ? (snap.data() as StoredSiteDoc) : undefined, email, role);
        if (stored.version !== expected || stored.draftSet !== from || stored.siteUid !== uid) {
          throw new ApiError(409, "This site changed elsewhere. Reload to continue.");
        }
        previous = stored;
        const now = nowIso();
        const updated: StoredSiteDoc = {
          ...stored,
          status: "published",
          version: stored.version + 1,
          updatedAt: now,
          publishedAt: now,
          publishedTitle: stored.title,
          publishedSet: fresh,
          publishedFiles: stored.draftFiles.map((f) => ({ ...f })),
          publishedFromSet: stored.draftSet,
        };
        tx.set(r, updated);
        return updated;
      });
    } catch (err) {
      // The old published set was never touched, so the site keeps serving what it served.
      await dropSet(uid, fresh);
      throw err;
    }
    await dropSet(uid, previous?.publishedSet);
    return { site: detailOf(name, next, role === "admin") };
  }

  async function siteUnpublish(body: Body) {
    const { email, role } = await authorize(body);
    const name = siteName(body.name);
    const expected = versionOf(body);
    let previous: StoredSiteDoc | undefined;
    const next = await io.db().runTransaction(async (tx) => {
      const r: DocumentReference = ref(name);
      const snap = await tx.get(r);
      const stored = visible(snap.exists ? (snap.data() as StoredSiteDoc) : undefined, email, role);
      if (stored.version !== expected) throw new ApiError(409, "This site changed elsewhere. Reload to continue.");
      previous = stored;
      const updated: StoredSiteDoc = { ...stored, status: "draft", publishedAt: null, version: stored.version + 1, updatedAt: nowIso() };
      delete updated.publishedTitle;
      delete updated.publishedSet;
      delete updated.publishedFiles;
      delete updated.publishedFromSet;
      tx.set(r, updated);
      return updated;
    });
    await dropSet(next.siteUid, previous?.publishedSet);
    return { site: detailOf(name, next, role === "admin") };
  }

  async function siteDelete(body: Body) {
    const { email, role } = await authorize(body);
    const name = siteName(body.name);
    const current = await load(name, email, role);
    await ref(name).delete();
    // The bucket keeps noncurrent versions for 30 days. Both sets go by the site's own prefix.
    await io.deletePrefix(`${current.siteUid}/`);
    return { success: true };
  }

  async function sitePreviewToken(body: Body) {
    const { email, role, config } = await authorize(body);
    const name = siteName(body.name);
    await load(name, email, role);
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(io.now().getTime() + config.previewMinutes * 60_000).toISOString();
    try {
      // No version bump: a preview must not make the author's open form stale.
      await ref(name).update({ previewHash: hashOf(token), previewExpiresAt: expiresAt });
    } catch (err) {
      if (isNotFound(err)) throw new ApiError(404, "Site not found.");
      throw err;
    }
    return { token, expiresAt };
  }

  async function siteHeaders() {
    const snap = await io
      .db()
      .collection(COLLECTION)
      .where("publishedAt", ">", "")
      .orderBy("publishedAt", "desc")
      .limit(MAX_PUBLIC_LIST)
      .get();
    const published = snap.docs.filter((d) => d.get("status") === "published" && typeof d.get("publishedSet") === "string");
    const names = await deps.authorNames(published.map((d) => String(d.get("authorEmail") ?? "")).filter(Boolean));
    return {
      headers: published.map((d) =>
        headerOf(d.id, d.data() as StoredSiteDoc, names.get(String(d.get("authorEmail") ?? "")) ?? deps.authorFallback),
      ),
    };
  }

  /** A published site or a 404 (draft, unpublished, deleted or unknown are indistinguishable). */
  async function publishedSite(value: unknown): Promise<{ name: string; data: StoredSiteDoc }> {
    const name = siteName(value);
    const snap = await ref(name).get();
    const data = snap.exists ? (snap.data() as StoredSiteDoc) : undefined;
    if (!data || data.status !== "published" || !data.publishedAt || !data.publishedSet || !data.publishedFiles) {
      throw new ApiError(404, "Site not found.");
    }
    return { name, data };
  }

  async function sitePublicGet(body: Body) {
    const { name, data } = await publishedSite(body.name);
    const authorName = (await deps.authorNames([data.authorEmail])).get(data.authorEmail) ?? deps.authorFallback;
    return { site: headerOf(name, data, authorName) };
  }

  /** The manifest entry a request path resolves to: exact, else the directory's index.html. */
  function resolve(files: SiteFile[], path: unknown): SiteFile {
    if (typeof path !== "string") throw new ApiError(404, "File not found.");
    const find = (p: string) => files.find((f) => f.path === p);
    let hit: SiteFile | undefined;
    if (path === "") hit = find(ENTRY_PAGE);
    else if (path.endsWith("/")) hit = find(`${path}${ENTRY_PAGE}`);
    else hit = find(path) ?? find(`${path}/${ENTRY_PAGE}`);
    if (!hit) throw new ApiError(404, "File not found.");
    return hit;
  }

  async function readFile(uid: string, set: string, file: SiteFile) {
    let bytes: Buffer;
    try {
      bytes = await io.readObject(objectPath(uid, set, file.path));
    } catch (err) {
      console.error("site object unreadable", uid, set, file.path, err);
      throw new ApiError(404, "File not found.");
    }
    return { contentType: file.type, size: bytes.length, dataBase64: bytes.toString("base64") };
  }

  async function sitePublicFile(body: Body) {
    const { data } = await publishedSite(body.name);
    const file = resolve(data.publishedFiles as SiteFile[], body.path);
    return readFile(data.siteUid, data.publishedSet as string, file);
  }

  async function sitePreviewFile(body: Body) {
    const token = body.token;
    if (typeof token !== "string" || !TOKEN.test(token)) throw new ApiError(404, "Site not found.");
    const snap = await io.db().collection(COLLECTION).where("previewHash", "==", hashOf(token)).limit(1).get();
    const doc = snap.docs[0];
    const data = doc ? (doc.data() as StoredSiteDoc) : undefined;
    // Re-check the hash on the document itself: the query result is only a pointer.
    if (!data || data.previewHash !== hashOf(token) || typeof data.previewExpiresAt !== "string" || data.previewExpiresAt <= nowIso()) {
      throw new ApiError(404, "Site not found.");
    }
    const file = resolve(data.draftFiles, body.path);
    return readFile(data.siteUid, data.draftSet, file);
  }

  return {
    siteList,
    siteGet,
    siteUpload,
    siteSave,
    sitePublish,
    siteUnpublish,
    siteDelete,
    sitePreviewToken,
    siteHeaders: () => siteHeaders(),
    sitePublicGet,
    sitePublicFile,
    sitePreviewFile,
  };
}
