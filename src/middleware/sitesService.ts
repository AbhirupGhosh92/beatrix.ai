// Static sites (OpenSpec change static-sites, issue #161). Every call goes to the single private `blog`
// Cloud Function's `site*` actions (design D9). The browser's session cookie is forwarded for the
// authoring actions (the function verifies it and derives the author itself); this layer adds the
// config limits. Public reads send no cookie and answer null/[] while the feature is off or on failure.
// Hosted files (published and preview) are returned only through `hostedFileResponse`, which builds
// EVERY response, including 404 and 5xx, with `hostedHeaders()` and never reads or sets a cookie.
import 'server-only'
import { NextRequest, NextResponse } from 'next/server'
import type { SitesConfig } from '../data/sitesConfig.ts'
import { can, type Role } from '../lib/access.ts'
import { RESERVED_NAMES } from '../lib/siteFiles.ts'
import { hostedHeaders } from '../lib/siteHeaders.ts'
import {
  unwrapPreviewToken,
  unwrapPublicSite,
  unwrapSiteDetail,
  unwrapSiteHeaders,
  unwrapSiteList,
} from '../lib/siteTypes.ts'
import type { PublicSite, SiteDetail, SiteHeader } from '../lib/siteTypes.ts'
import { CloudFunctionError, callCloudFunction } from './cloudFunctions.ts'
import { NO_STORE, sessionCookie, unauthorized } from './routeHelpers.ts'
import { verifySession } from './sessionService.ts'
import { getSitesConfig } from './sitesConfigService.ts'

function limits(config: SitesConfig) {
  const { enabled, ...rest } = config
  void enabled
  return rest
}

async function call<Response>(action: string, cookie: string | null, fields: object = {}) {
  const config = await getSitesConfig()
  return callCloudFunction<Response>('blog', {
    action,
    ...(cookie ? { cookie } : {}),
    config: limits(config),
    ...fields,
  })
}

const NAME_SHAPE = /^[a-z0-9-]{3,63}$/
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/
const SEGMENT_SHAPE = /^[A-Za-z0-9._-]{1,200}$/
const MAX_SEGMENTS = 8
const notFound = () => new CloudFunctionError(404, 'Site not found.')

function isHostableName(name: string): boolean {
  return NAME_SHAPE.test(name) && !RESERVED_NAMES.includes(name)
}

function requireName(name: string): string {
  if (!NAME_SHAPE.test(name)) throw notFound()
  return name
}

const unreadable = (what: string) => new CloudFunctionError(502, `The ${what} could not be read.`)

/**
 * The checks every authoring route starts with: cookie, session, sites feature on, and the role
 * holds `sites:write`. Returns the cookie and role, or the response to send.
 */
export async function sitesGuard(request: NextRequest): Promise<{ cookie: string; role: Role } | NextResponse> {
  const cookie = sessionCookie(request)
  if (!cookie) return unauthorized('Sign-in required.')
  const session = await verifySession(cookie)
  if (!session) return unauthorized('Sign-in required.')
  if (!(await getSitesConfig()).enabled) {
    return NextResponse.json({ error: 'Not found.' }, { status: 404, headers: NO_STORE })
  }
  if (!can(session.role, 'sites:write')) {
    return NextResponse.json({ error: 'Not allowed.' }, { status: 403, headers: NO_STORE })
  }
  return { cookie, role: session.role }
}

export async function listSites(cookie: string, scope: unknown) {
  return unwrapSiteList(await call<unknown>('siteList', cookie, { scope: scope === 'all' ? 'all' : undefined }))
}

function detail(raw: unknown): { site: SiteDetail } {
  const site = unwrapSiteDetail(raw)
  if (!site) throw unreadable('site')
  return { site }
}

export async function getSite(cookie: string, name: string) {
  return detail(await call<unknown>('siteGet', cookie, { name: requireName(name) }))
}

/** Create (no version) or replace the draft (version required by the function) of a site. */
export async function uploadSite(
  cookie: string,
  input: { name: unknown; title?: unknown; upload: unknown; version?: unknown },
) {
  // Every name rule is applied by the function; nothing here trusts the browser.
  return detail(
    await call<unknown>('siteUpload', cookie, {
      name: input.name,
      title: input.title,
      upload: input.upload,
      version: input.version,
    }),
  )
}

export async function saveSite(cookie: string, name: string, input: { version: unknown; title: unknown }) {
  return detail(await call<unknown>('siteSave', cookie, { name: requireName(name), version: input.version, title: input.title }))
}

export async function publishSite(cookie: string, name: string, version: unknown) {
  return detail(await call<unknown>('sitePublish', cookie, { name: requireName(name), version }))
}

export async function unpublishSite(cookie: string, name: string, version: unknown) {
  return detail(await call<unknown>('siteUnpublish', cookie, { name: requireName(name), version }))
}

export async function deleteSite(cookie: string, name: string) {
  return call<{ success: boolean }>('siteDelete', cookie, { name: requireName(name) })
}

export async function mintPreviewToken(cookie: string, name: string) {
  const token = unwrapPreviewToken(await call<unknown>('sitePreviewToken', cookie, { name: requireName(name) }))
  if (!token) throw unreadable('preview link')
  return token
}

/** Room for the JSON envelope (name, title, version, kind) around base64 of exactly maxUploadBytes. */
const UPLOAD_SLACK = 64 * 1024
const SMALL_BODY = 16 * 1024

export function uploadTooLarge(maxBytes: number) {
  const mb = (maxBytes / 1_000_000).toFixed(maxBytes % 1_000_000 === 0 ? 0 : 1)
  return new CloudFunctionError(
    413,
    `The upload is over the limit of ${mb} MB (maxUploadBytes). Remove files or upload a smaller archive.`,
  )
}

async function readJson(request: NextRequest, maxText: number, tooLarge: () => CloudFunctionError) {
  const declared = Number(request.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxText) throw tooLarge()
  const text = await request.text()
  if (Buffer.byteLength(text) > maxText) throw tooLarge()
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new CloudFunctionError(400, 'The request is not valid JSON.')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new CloudFunctionError(400, 'The request is not valid.')
  }
  return parsed as Record<string, unknown>
}

/**
 * Reads the upload body ({ name, title?, version?, upload }). The declared Content-Length is checked
 * before the body is read, against maxUploadBytes * 4/3 (base64) plus slack, and answers 413 naming the limit.
 */
export async function readUploadBody(request: NextRequest): Promise<Record<string, unknown>> {
  const max = (await getSitesConfig()).maxUploadBytes
  return readJson(request, Math.ceil((max * 4) / 3) + UPLOAD_SLACK, () => uploadTooLarge(max))
}

/** Small JSON bodies (save, publish, unpublish). An empty body reads as `{}`. */
export async function readSmallBody(request: NextRequest): Promise<Record<string, unknown>> {
  if (request.headers.get('content-length') === '0') return {}
  return readJson(request, SMALL_BODY, () => new CloudFunctionError(413, 'The request is too large.'))
}

// Public pool of published headers and wrapper metadata, kept 30 s in memory (an unpublished site can
// still show for up to that long, like posts). Only the public fields are ever stored.
const TTL_MS = 30_000
let pool: { at: number; headers: SiteHeader[] } | undefined
let poolInFlight: Promise<SiteHeader[]> | undefined

/** Headers of published sites, newest first; an empty list when off or on failure. */
export async function getSiteHeaders(): Promise<SiteHeader[]> {
  try {
    if (!(await getSitesConfig()).enabled) return []
    if (pool && Date.now() - pool.at < TTL_MS) return pool.headers
    poolInFlight ??= call<unknown>('siteHeaders', null)
      .then((response) => {
        const headers = unwrapSiteHeaders(response)
        pool = { at: Date.now(), headers }
        return headers
      })
      .finally(() => {
        poolInFlight = undefined
      })
    return await poolInFlight
  } catch (err) {
    console.error('site headers failed:', err)
    return []
  }
}

const SITE_CACHE_MAX = 20
const siteCache = new Map<string, { at: number; site: PublicSite }>()

/** The published site `name`, or null for a draft, unknown, reserved or malformed name, when off or on failure. */
export async function getPublicSite(name: string): Promise<PublicSite | null> {
  try {
    if (!isHostableName(name)) return null
    if (!(await getSitesConfig()).enabled) return null
    const hit = siteCache.get(name)
    if (hit && Date.now() - hit.at < TTL_MS) return hit.site
    siteCache.delete(name)
    const site = unwrapPublicSite(await call<unknown>('sitePublicGet', null, { name }))
    if (!site) return null
    for (const [key, entry] of siteCache) {
      if (Date.now() - entry.at >= TTL_MS) siteCache.delete(key)
    }
    while (siteCache.size >= SITE_CACHE_MAX) siteCache.delete(siteCache.keys().next().value as string)
    siteCache.set(name, { at: Date.now(), site })
    return site
  } catch (err) {
    if (!(err instanceof CloudFunctionError && err.status === 404)) console.error('public site failed:', err)
    return null
  }
}

// ---- hosted files ---------------------------------------------------------------------------------

interface HostedFile {
  contentType: string
  body: Buffer
}

// Bounded cache of published files (design D7): at most 64 entries and 32 MB, 30 s each, never an
// error. The function contract returns no set id, so the key is name + path and the TTL bounds staleness.
const FILE_CACHE_ENTRIES = 64
const FILE_CACHE_BYTES = 32 * 1024 * 1024
const FILE_CACHE_ITEM_MAX = 8 * 1024 * 1024
const fileCache = new Map<string, { at: number; file: HostedFile }>()
let fileCacheBytes = 0

function cacheGet(key: string): HostedFile | null {
  const hit = fileCache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at < TTL_MS) return hit.file
  fileCache.delete(key)
  fileCacheBytes -= hit.file.body.length
  return null
}

function cachePut(key: string, file: HostedFile) {
  if (file.body.length > FILE_CACHE_ITEM_MAX) return
  const old = fileCache.get(key)
  if (old) {
    fileCache.delete(key)
    fileCacheBytes -= old.file.body.length
  }
  while (fileCache.size >= FILE_CACHE_ENTRIES || fileCacheBytes + file.body.length > FILE_CACHE_BYTES) {
    const oldest = fileCache.keys().next().value as string | undefined
    if (oldest === undefined) break
    fileCacheBytes -= fileCache.get(oldest)!.file.body.length
    fileCache.delete(oldest)
  }
  fileCache.set(key, { at: Date.now(), file })
  fileCacheBytes += file.body.length
}

function toFile(raw: unknown): HostedFile {
  const r = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  if (typeof r.contentType !== 'string' || !r.contentType || typeof r.dataBase64 !== 'string') {
    throw new CloudFunctionError(502, 'The file could not be read.')
  }
  return { contentType: r.contentType, body: Buffer.from(r.dataBase64, 'base64') }
}

/** The normalized path of a hosted request, or null when any segment is not an allowed file name. */
function hostedPath(segments: string[] | undefined): string | null {
  if (!segments || segments.length === 0) return 'index.html'
  if (segments.length > MAX_SEGMENTS) return null
  for (const segment of segments) {
    if (!SEGMENT_SHAPE.test(segment) || segment === '.' || segment === '..') return null
  }
  return segments.join('/')
}

function hostedError(status: 404 | 500): Response {
  const body = status === 404 ? 'Not found.' : 'Something went wrong.'
  return new Response(body, {
    status,
    headers: hostedHeaders({ contentType: 'text/plain; charset=utf-8', cache: 'none' }),
  })
}

export type HostedRequest =
  | { kind: 'published'; name: string; path: string[] | undefined }
  | { kind: 'preview'; token: string; path: string[] | undefined }

/**
 * Serves one hosted file. Never throws: anything not served is a 404 and any failure a 500, both with
 * the hosted header set. Reads no cookie and sets none, so the same URL answers the same for everyone.
 */
export async function hostedFileResponse(input: HostedRequest): Promise<Response> {
  try {
    if (!(await getSitesConfig()).enabled) return hostedError(404)
    const path = hostedPath(input.path)
    if (path === null) return hostedError(404)
    let file: HostedFile
    if (input.kind === 'published') {
      if (!isHostableName(input.name)) return hostedError(404)
      const key = `${input.name}\0${path}`
      const hit = cacheGet(key)
      if (hit) {
        file = hit
      } else {
        file = toFile(await call<unknown>('sitePublicFile', null, { name: input.name, path }))
        cachePut(key, file)
      }
    } else {
      if (!TOKEN_SHAPE.test(input.token)) return hostedError(404)
      file = toFile(await call<unknown>('sitePreviewFile', null, { token: input.token, path }))
    }
    return new Response(new Uint8Array(file.body), {
      status: 200,
      headers: hostedHeaders({
        contentType: file.contentType,
        cache: input.kind === 'published' ? 'public' : 'none',
        extra: { 'Content-Length': String(file.body.length) },
      }),
    })
  } catch (err) {
    if (err instanceof CloudFunctionError && err.status === 404) return hostedError(404)
    console.error('hosted file failed:', err instanceof Error ? err.message : err)
    return hostedError(500)
  }
}
