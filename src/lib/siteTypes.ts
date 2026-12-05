// Static sites (OpenSpec change static-sites, issue #161, decision D9): the shapes the private `blog`
// function returns for the site actions, and helpers that rebuild them from explicit field lists. The
// public helpers copy only listed fields, so an extra private field (email, siteUid, previewHash) in a
// response can never reach a page.

export interface SiteFileInfo {
  path: string
  size: number
  type: string
}

export interface SiteSummary {
  name: string
  title: string
  status: 'draft' | 'published'
  version: number
  createdAt: string
  updatedAt: string
  publishedAt: string | null
  fileCount: number
  fileBytes: number
  hasUnpublishedChanges: boolean
  /** Admin only. */
  authorEmail?: string
}

export interface SiteDetail extends SiteSummary {
  files: SiteFileInfo[]
  publishedFileCount: number
}

export interface PublicSite {
  name: string
  title: string
  publishedAt: string
  authorName: string
}

export type SiteHeader = PublicSite

export type UploadPayload =
  | { kind: 'html'; name: string; dataBase64: string }
  | { kind: 'zip'; dataBase64: string }
  | { kind: 'files'; files: Array<{ path: string; dataBase64: string }> }

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** `{site: {...}}` as returned by `sitePublicGet`; only the four public fields are copied. */
export function unwrapPublicSite(raw: unknown): PublicSite | null {
  const site = isRec(raw) && isRec(raw.site) ? raw.site : null
  if (!site) return null
  const name = str(site.name)
  const title = str(site.title)
  const publishedAt = str(site.publishedAt)
  const authorName = str(site.authorName)
  if (name === null || title === null || publishedAt === null || authorName === null) return null
  return { name, title, publishedAt, authorName }
}

/** `{headers: [...]}` as returned by `siteHeaders`. */
export function unwrapSiteHeaders(raw: unknown): SiteHeader[] {
  const list = isRec(raw) && Array.isArray(raw.headers) ? raw.headers : []
  const out: SiteHeader[] = []
  for (const item of list) {
    const site = unwrapPublicSite({ site: item })
    if (site) out.push(site)
  }
  return out
}

export function unwrapSiteSummary(raw: unknown): SiteSummary | null {
  if (!isRec(raw)) return null
  const name = str(raw.name)
  const title = str(raw.title)
  const createdAt = str(raw.createdAt)
  const updatedAt = str(raw.updatedAt)
  const version = num(raw.version)
  const fileCount = num(raw.fileCount)
  const fileBytes = num(raw.fileBytes)
  if (
    name === null ||
    title === null ||
    createdAt === null ||
    updatedAt === null ||
    version === null ||
    fileCount === null ||
    fileBytes === null ||
    (raw.status !== 'draft' && raw.status !== 'published')
  ) {
    return null
  }
  const summary: SiteSummary = {
    name,
    title,
    status: raw.status,
    version,
    createdAt,
    updatedAt,
    publishedAt: str(raw.publishedAt),
    fileCount,
    fileBytes,
    hasUnpublishedChanges: raw.hasUnpublishedChanges === true,
  }
  const email = str(raw.authorEmail)
  if (email !== null) summary.authorEmail = email
  return summary
}

/** `{sites: [...], canSeeAll}` as returned by `siteList`. */
export function unwrapSiteList(raw: unknown): { sites: SiteSummary[]; canSeeAll: boolean } {
  const list = isRec(raw) && Array.isArray(raw.sites) ? raw.sites : []
  const sites: SiteSummary[] = []
  for (const item of list) {
    const site = unwrapSiteSummary(item)
    if (site) sites.push(site)
  }
  return { sites, canSeeAll: isRec(raw) && raw.canSeeAll === true }
}

/** `{site: {...}}` as returned by `siteGet` and the write actions. */
export function unwrapSiteDetail(raw: unknown): SiteDetail | null {
  const site = isRec(raw) && isRec(raw.site) ? raw.site : null
  const summary = unwrapSiteSummary(site)
  if (!site || !summary) return null
  const files: SiteFileInfo[] = []
  for (const item of Array.isArray(site.files) ? site.files : []) {
    if (!isRec(item)) continue
    const path = str(item.path)
    const size = num(item.size)
    const type = str(item.type)
    if (path !== null && size !== null && type !== null) files.push({ path, size, type })
  }
  return { ...summary, files, publishedFileCount: num(site.publishedFileCount) ?? 0 }
}

export function unwrapPreviewToken(raw: unknown): { token: string; expiresAt: string } | null {
  if (!isRec(raw)) return null
  const token = str(raw.token)
  const expiresAt = str(raw.expiresAt)
  return token !== null && expiresAt !== null ? { token, expiresAt } : null
}
