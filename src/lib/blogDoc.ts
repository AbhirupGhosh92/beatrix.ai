// The blog's rich-text document: a closed ProseMirror/Tiptap-shaped JSON schema, validated on the
// server and again by the renderer. No HTML is ever stored. This file is copied byte-for-byte to
// functions/src/blogDoc.ts (functions/ is its own package); keep the two identical
// (scripts/check-blog-contract.mjs fails when they differ). It has no imports on purpose.

export type BlogMark =
  | { type: 'bold' | 'italic' | 'underline' | 'strike' | 'code' }
  | { type: 'link'; attrs: { href: string } }
  | { type: 'highlight' | 'textColor'; attrs: { color: string } }
  | { type: 'subscript' | 'superscript' }

export interface BlogNode {
  type: string
  attrs?: Record<string, unknown>
  content?: BlogNode[]
  marks?: BlogMark[]
  text?: string
}

export interface BlogDoc {
  type: 'doc'
  content: BlogNode[]
}

export const MAX_DOC_DEPTH = 12
export const MAX_DOC_NODES = 20_000

const BLOCKS = [
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'blockquote',
  'codeBlock',
  'horizontalRule',
  'image',
  'table',
  'taskList',
  'embed',
]
const INLINE = ['text', 'hardBreak']
const SIMPLE_MARKS = ['bold', 'italic', 'underline', 'strike', 'code']
export const ALIGN_VALUES = ['left', 'center', 'right', 'justify'] as const
export const BULLET_STYLES = ['disc', 'circle', 'square'] as const
export const ORDERED_STYLES = ['decimal', 'lower-alpha', 'upper-alpha', 'lower-roman', 'upper-roman'] as const
export const IMAGE_SIZES = ['small', 'medium', 'full'] as const
export const IMAGE_ALIGNS = ['left', 'center', 'right'] as const
export const MAX_TABLE_ROWS = 100
export const MAX_TABLE_COLS = 12
export const MAX_CAPTION_LENGTH = 500
/** A stored color is exactly #rrggbb (rebuilt lowercase on save). */
export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/
export const DEFAULT_MAX_IMAGE_URL_LENGTH = 2000

export const DEFAULT_MAX_EMBED_URL_LENGTH = 2000
/** Upper bound of the configurable embed address length (blog-config.json range); reads use it, only a save applies the configured limit. */
export const MAX_EMBED_URL_HARD_CAP = 8000
export const DEFAULT_MAX_EMBEDS = 5
/** The primary host of every built-in embed provider; a provider is enabled when its primary host is listed. */
export const DEFAULT_EMBED_HOSTS: readonly string[] = [
  'youtube.com',
  'vimeo.com',
  'open.spotify.com',
  'soundcloud.com',
  'loom.com',
  'codepen.io',
  'google.com',
]

export interface DocLimits {
  maxImageUrlLength?: number
  /** Save path only: when given, every embed's host must be listed and the count is limited. Read paths omit it. */
  embedHosts?: readonly string[]
  maxEmbeds?: number
  maxEmbedUrlLength?: number
}

// ---- embeds -------------------------------------------------------------------------------------
// An embed is stored as one validated https address (never HTML). Built-in providers accept only
// their own embed form with a fixed path shape and charset; the stored address is rebuilt from the
// parsed parts. Any other host an admin lists is a generic https address used as typed.

export type EmbedSize = 'video' | 'audio' | 'tall' | 'map'

export interface EmbedInfo {
  /** Provider id; 'generic' for a host an admin added. */
  id: string
  label: string
  /** Fixed iframe title (no stored text is ever used). */
  title: string
  /** The host that must be in embedHosts for this embed to be allowed. */
  primaryHost: string
  size: EmbedSize
  /** False for a host an admin added (generic https address). */
  builtIn: boolean
}

interface UrlParts {
  host: string
  path: string
  /** Raw query without the leading "?". */
  query: string
}

interface EmbedProvider extends Omit<EmbedInfo, 'builtIn'> {
  /** Every host this provider owns (primary, link aliases and embed hosts). */
  hosts: string[]
  /** Pasted link or embed form -> canonical embed address (query and unknown parts dropped), or null. */
  fromLink(p: UrlParts): string | null
  /** Strict parse of the canonical embed form only; returns the canonical address or null. */
  parseEmbed(p: UrlParts): string | null
  /** Shown when a link on this provider's host cannot be converted. */
  hint: string
}

/** Splits an absolute https address; null for anything with whitespace, controls, credentials, a port or a # part. */
function splitHttps(input: string): UrlParts | null {
  if (!/^[\x21-\x7e]+$/.test(input) || input.includes('\\') || input.includes('#')) return null
  const m = /^https:\/\/([A-Za-z0-9.-]+)([^?]*)(?:\?(.*))?$/.exec(input)
  if (!m) return null
  const path = m[2]
  if (path !== '' && !path.startsWith('/')) return null
  return { host: m[1].toLowerCase(), path, query: m[3] ?? '' }
}

function queryMap(query: string): Map<string, string> {
  const out = new Map<string, string>()
  try {
    new URLSearchParams(query).forEach((v, k) => {
      if (!out.has(k)) out.set(k, v)
    })
  } catch {
    // malformed escapes: no parameters
  }
  return out
}

/** True when the query holds only the given keys, each once. */
function onlyKeys(query: string, allowed: string[]): boolean {
  if (query === '') return true
  const seen = new Set<string>()
  for (const pair of query.split('&')) {
    const key = pair.split('=')[0]
    if (!allowed.includes(key) || seen.has(key)) return false
    seen.add(key)
  }
  return true
}

const ID11 = /^[A-Za-z0-9_-]{11}$/
const YT_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com']

function ytStart(raw: string | undefined): string {
  if (raw === undefined) return ''
  const m = /^([0-9]{1,6})s?$/.exec(raw)
  const n = m ? Number(m[1]) : 0
  return n > 0 ? String(n) : ''
}

const ytBuild = (id: string, start: string) => `https://www.youtube-nocookie.com/embed/${id}${start ? `?start=${start}` : ''}`

const SPOTIFY_TYPES = 'track|album|playlist|episode|show|artist'
const SC_HOSTS = ['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com']
const SC_SEG = '[A-Za-z0-9_-]{1,100}'

/** The inner soundcloud.com address of a player, re-validated by the same pattern as a pasted link. */
function scInner(path: string): string | null {
  const ok =
    new RegExp(`^/${SC_SEG}/${SC_SEG}(?:/sets/${SC_SEG})?$`).test(path) || new RegExp(`^/${SC_SEG}/sets/${SC_SEG}$`).test(path)
  return ok ? `https://soundcloud.com${path}` : null
}

const scBuild = (inner: string) => `https://w.soundcloud.com/player/?url=${encodeURIComponent(inner)}`

function scFromPlayer(query: string): string | null {
  const url = queryMap(query).get('url')
  const inner = url === undefined ? null : splitHttps(url)
  if (!inner || !SC_HOSTS.includes(inner.host) || inner.query !== '') return null
  const addr = scInner(inner.path)
  return addr ? scBuild(addr) : null
}

const PEN_SEG = '[A-Za-z0-9_-]{1,40}'
const MAPS_PB = /^pb=((?:[A-Za-z0-9!._:,-]|%[0-9A-Fa-f]{2})+)$/

const VIMEO_HASH = /^[A-Za-z0-9]{6,20}$/
const vimeoBuild = (id: string, hash: string | undefined) => `https://player.vimeo.com/video/${id}${hash ? `?h=${hash}` : ''}`

export const EMBED_PROVIDERS: readonly EmbedProvider[] = [
  {
    id: 'youtube',
    label: 'YouTube',
    title: 'YouTube video',
    primaryHost: 'youtube.com',
    size: 'video',
    hosts: [...YT_HOSTS, 'youtu.be'],
    hint: 'Paste a YouTube watch, youtu.be, shorts or embed link with a video id.',
    fromLink(p) {
      const q = queryMap(p.query)
      const start = ytStart(q.get('start') ?? q.get('t'))
      let id: string | undefined
      if (p.host === 'youtu.be') id = /^\/([A-Za-z0-9_-]{11})$/.exec(p.path)?.[1]
      else if (YT_HOSTS.includes(p.host)) {
        id = p.path === '/watch' ? q.get('v') : /^\/(?:shorts|embed)\/([A-Za-z0-9_-]{11})$/.exec(p.path)?.[1]
      }
      return id !== undefined && ID11.test(id) ? ytBuild(id, start) : null
    },
    parseEmbed(p) {
      const id = /^\/embed\/([A-Za-z0-9_-]{11})$/.exec(p.path)?.[1]
      if (p.host !== 'www.youtube-nocookie.com' || !id || !onlyKeys(p.query, ['start'])) return null
      return ytBuild(id, ytStart(queryMap(p.query).get('start')))
    },
  },
  {
    id: 'vimeo',
    label: 'Vimeo',
    title: 'Vimeo video',
    primaryHost: 'vimeo.com',
    size: 'video',
    hosts: ['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'],
    hint: 'Paste a Vimeo video link such as https://vimeo.com/123456789.',
    fromLink(p) {
      const q = queryMap(p.query)
      let id: string | undefined
      let hash: string | undefined = q.get('h')
      if (p.host === 'player.vimeo.com') id = /^\/video\/([0-9]{1,12})$/.exec(p.path)?.[1]
      else if (p.host === 'vimeo.com' || p.host === 'www.vimeo.com') {
        const m = /^\/([0-9]{1,12})(?:\/([A-Za-z0-9]{6,20}))?$/.exec(p.path)
        if (m) {
          id = m[1]
          hash = m[2] ?? hash
        }
      }
      if (id === undefined || (hash !== undefined && !VIMEO_HASH.test(hash))) return null
      return vimeoBuild(id, hash)
    },
    parseEmbed(p) {
      const id = /^\/video\/([0-9]{1,12})$/.exec(p.path)?.[1]
      const hash = queryMap(p.query).get('h')
      if (p.host !== 'player.vimeo.com' || !id || !onlyKeys(p.query, ['h'])) return null
      if (p.query !== '' && (hash === undefined || !VIMEO_HASH.test(hash))) return null
      return vimeoBuild(id, hash)
    },
  },
  {
    id: 'spotify',
    label: 'Spotify',
    title: 'Spotify player',
    primaryHost: 'open.spotify.com',
    size: 'audio',
    hosts: ['open.spotify.com'],
    hint: 'Paste a Spotify track, album, playlist, episode, show or artist link.',
    fromLink(p) {
      const m = new RegExp(`^(?:/intl-[a-z]{2,5})?(?:/embed)?/(${SPOTIFY_TYPES})/([A-Za-z0-9]{22})$`).exec(p.path)
      return p.host === 'open.spotify.com' && m ? `https://open.spotify.com/embed/${m[1]}/${m[2]}` : null
    },
    parseEmbed(p) {
      const m = new RegExp(`^/embed/(${SPOTIFY_TYPES})/([A-Za-z0-9]{22})$`).exec(p.path)
      return p.host === 'open.spotify.com' && p.query === '' && m ? `https://open.spotify.com/embed/${m[1]}/${m[2]}` : null
    },
  },
  {
    id: 'soundcloud',
    label: 'SoundCloud',
    title: 'SoundCloud player',
    primaryHost: 'soundcloud.com',
    size: 'audio',
    hosts: [...SC_HOSTS, 'w.soundcloud.com'],
    hint: 'Paste a SoundCloud track or set link such as https://soundcloud.com/artist/track.',
    fromLink(p) {
      if (p.host === 'w.soundcloud.com') return p.path === '/player' || p.path === '/player/' ? scFromPlayer(p.query) : null
      if (!SC_HOSTS.includes(p.host)) return null
      const inner = scInner(p.path)
      return inner ? scBuild(inner) : null
    },
    parseEmbed(p) {
      if (p.host !== 'w.soundcloud.com' || p.path !== '/player/' || !onlyKeys(p.query, ['url'])) return null
      return scFromPlayer(p.query)
    },
  },
  {
    id: 'loom',
    label: 'Loom',
    title: 'Loom video',
    primaryHost: 'loom.com',
    size: 'video',
    hosts: ['loom.com', 'www.loom.com'],
    hint: 'Paste a Loom share link such as https://www.loom.com/share/<id>.',
    fromLink(p) {
      const id = /^\/(?:share|embed)\/([0-9a-fA-F]{32})$/.exec(p.path)?.[1]
      return (p.host === 'loom.com' || p.host === 'www.loom.com') && id ? `https://www.loom.com/embed/${id.toLowerCase()}` : null
    },
    parseEmbed(p) {
      const id = /^\/embed\/([0-9a-f]{32})$/.exec(p.path)?.[1]
      return p.host === 'www.loom.com' && p.query === '' && id ? `https://www.loom.com/embed/${id}` : null
    },
  },
  {
    id: 'codepen',
    label: 'CodePen',
    title: 'CodePen demo',
    primaryHost: 'codepen.io',
    size: 'tall',
    hosts: ['codepen.io', 'www.codepen.io'],
    hint: 'Paste a CodePen pen link such as https://codepen.io/user/pen/<slug>.',
    fromLink(p) {
      const m = new RegExp(`^/(${PEN_SEG})/(?:pen|embed)/(${PEN_SEG})$`).exec(p.path)
      return (p.host === 'codepen.io' || p.host === 'www.codepen.io') && m
        ? `https://codepen.io/${m[1]}/embed/${m[2]}?default-tab=result`
        : null
    },
    parseEmbed(p) {
      const m = new RegExp(`^/(${PEN_SEG})/embed/(${PEN_SEG})$`).exec(p.path)
      return p.host === 'codepen.io' && p.query === 'default-tab=result' && m
        ? `https://codepen.io/${m[1]}/embed/${m[2]}?default-tab=result`
        : null
    },
  },
  {
    id: 'maps',
    label: 'Google Maps',
    title: 'Google Map',
    primaryHost: 'google.com',
    size: 'map',
    hosts: ['google.com', 'www.google.com'],
    hint: 'A plain Google Maps link cannot be embedded. In Google Maps use Share > Embed a map and paste the address (src) from the code.',
    fromLink(p) {
      const m = MAPS_PB.exec(p.query)
      return (p.host === 'google.com' || p.host === 'www.google.com') && p.path === '/maps/embed' && m
        ? `https://www.google.com/maps/embed?pb=${m[1]}`
        : null
    },
    parseEmbed(p) {
      const m = MAPS_PB.exec(p.query)
      return p.host === 'www.google.com' && p.path === '/maps/embed' && m ? `https://www.google.com/maps/embed?pb=${m[1]}` : null
    },
  },
]

export const EMBED_GENERIC_TITLE = 'Embedded content'

const builtInFor = (host: string) => EMBED_PROVIDERS.find((pr) => pr.hosts.includes(host))

const infoOf = (pr: EmbedProvider): EmbedInfo => ({
  id: pr.id,
  label: pr.label,
  title: pr.title,
  primaryHost: pr.primaryHost,
  size: pr.size,
  builtIn: true,
})

const genericInfo = (host: string): EmbedInfo => ({
  id: 'generic',
  label: host,
  title: EMBED_GENERIC_TITLE,
  primaryHost: host,
  size: 'video',
  builtIn: false,
})

/** A hostname an admin may list: lowercase, dotted, letters/digits/hyphens, no scheme, path, port or wildcard. */
export function isValidEmbedHost(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 253 &&
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(value)
  )
}

export type EmbedLinkResult = { ok: true; src: string; provider: EmbedInfo } | { ok: false; message: string }

/**
 * Converts a pasted link (or an embed address) into the address to store, checking the host against
 * `allowedHosts` (a built-in provider needs its primary host listed; any other host must be listed and
 * is used as typed). Used by the editor and by the save path.
 */
export function parseEmbedLink(input: string, allowedHosts: readonly string[], maxUrlLength: number): EmbedLinkResult {
  const text = typeof input === 'string' ? input.trim() : ''
  if (text === '') return { ok: false, message: 'Enter a link that starts with https://.' }
  if (charCount(text) > maxUrlLength) {
    return { ok: false, message: `The embed address is too long (limit ${maxUrlLength} characters).` }
  }
  const parts = splitHttps(text)
  if (!parts) {
    return { ok: false, message: 'Embed addresses must start with https:// and have no spaces, username, port or # part.' }
  }
  const pr = builtInFor(parts.host)
  if (pr) {
    if (!allowedHosts.includes(pr.primaryHost)) return { ok: false, message: `Embeds from ${parts.host} are not allowed.` }
    const src = pr.fromLink(parts)
    return src === null ? { ok: false, message: pr.hint } : { ok: true, src, provider: infoOf(pr) }
  }
  if (!allowedHosts.includes(parts.host)) return { ok: false, message: `Embeds from ${parts.host} are not allowed.` }
  return { ok: true, src: text, provider: genericInfo(parts.host) }
}

/**
 * What a stored address is, or null when it is not a valid embed address (structure and pattern only,
 * no host list): a built-in provider's canonical embed form, or a generic https address.
 */
export function embedProvider(src: string): EmbedInfo | null {
  if (typeof src !== 'string') return null
  const parts = splitHttps(src)
  if (!parts) return null
  const pr = builtInFor(parts.host)
  if (pr) return pr.parseEmbed(parts) === src ? infoOf(pr) : null
  return genericInfo(parts.host)
}

const IMAGE_ID = /^[A-Za-z0-9_-]{1,100}$/
const LANGUAGE = /^[A-Za-z0-9_+#.-]{0,30}$/

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Characters are Unicode code points, so an emoji is 1 everywhere (browser and function agree). */
export function charCount(text: string): number {
  return Array.from(text).length
}

/**
 * True for an absolute https URL with a host and no credentials; no whitespace or control characters.
 * http, javascript:, data:, blob:, relative and protocol-relative values are refused.
 */
export function isHttpsImageUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value === '' || /[\s\u0000-\u001f\u007f-\u009f]/.test(value)) return false
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  return url.protocol === 'https:' && url.hostname !== '' && url.username === '' && url.password === ''
}

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR.test(value)
}

/** A value for an error message: control characters removed, at most 20 characters. */
function shown(value: unknown): string {
  const text = typeof value === 'string' ? value : typeof value === 'object' && value !== null ? '[object]' : String(value)
  return Array.from(text.replace(/[\u0000-\u001f\u007f-\u009f]/g, '')).slice(0, 20).join('')
}

/** Returns the value when it is one of `allowed`; null/undefined mean "not set" (undefined). */
function checkChoice(attrs: Record<string, unknown>, name: string, allowed: readonly string[]): string | undefined {
  const v = attrs[name]
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'string' || !allowed.includes(v)) {
    throw new Error(`The post content is not valid (${name} "${shown(v)}" is not allowed).`)
  }
  return v
}

function checkAttrs(node: Record<string, unknown>, allowed: string[], type: string): Record<string, unknown> {
  const attrs = node.attrs
  if (attrs === undefined || attrs === null) return {}
  if (!isObject(attrs)) throw new Error(`The post content is not valid (${type} attributes).`)
  for (const key of Object.keys(attrs)) {
    if (!allowed.includes(key)) throw new Error(`The post content is not valid (unknown attribute "${key}" on ${type}).`)
  }
  return attrs
}

function checkHref(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2000) {
    throw new Error('The post content is not valid (link address).')
  }
  let protocol: string
  try {
    protocol = new URL(value).protocol
  } catch {
    throw new Error('The post content is not valid (link address).')
  }
  if (protocol !== 'http:' && protocol !== 'https:' && protocol !== 'mailto:') {
    throw new Error('Links must start with http, https or mailto.')
  }
  return value
}

function checkMarks(value: unknown): BlogMark[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) throw new Error('The post content is not valid (marks).')
  const seen = new Set<string>()
  const out: BlogMark[] = []
  for (const m of value) {
    if (!isObject(m) || typeof m.type !== 'string') throw new Error('The post content is not valid (mark).')
    if (seen.has(m.type)) throw new Error('The post content is not valid (repeated mark).')
    seen.add(m.type)
    if (m.type === 'link') {
      const attrs = checkAttrs(m, ['href'], 'link')
      out.push({ type: 'link', attrs: { href: checkHref(attrs.href) } })
    } else if (m.type === 'highlight' || m.type === 'textColor') {
      const attrs = checkAttrs(m, ['color'], m.type)
      if (!isHexColor(attrs.color)) {
        throw new Error(`The post content is not valid (color "${shown(attrs.color)}" is not allowed).`)
      }
      out.push({ type: m.type, attrs: { color: attrs.color.toLowerCase() } })
    } else if (m.type === 'subscript' || m.type === 'superscript') {
      checkAttrs(m, [], m.type)
      out.push({ type: m.type })
    } else if (SIMPLE_MARKS.includes(m.type)) {
      checkAttrs(m, [], m.type)
      out.push({ type: m.type } as BlogMark)
    } else {
      throw new Error(`The post content is not valid (unknown mark "${m.type}").`)
    }
  }
  if (seen.has('subscript') && seen.has('superscript')) {
    throw new Error('The post content is not valid (subscript and superscript on the same text).')
  }
  return out.length ? out : undefined
}

/** An integer span within 1..max, or 1 when not set. */
function checkSpan(attrs: Record<string, unknown>, name: string, max: number): number {
  const v = attrs[name]
  if (v === undefined || v === null) return 1
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > max) {
    throw new Error(`The post content is not valid (${name} "${shown(v)}" is not allowed).`)
  }
  return v
}

/** The cells of every row must tile a rectangle exactly: no overlap, no gap, no overhang. */
function checkGrid(rows: BlogNode[]): void {
  const fail = () => new Error('The post content is not valid (table cells do not add up).')
  const span = (cell: BlogNode, name: string) => {
    const v = cell.attrs?.[name]
    return typeof v === 'number' ? v : 1
  }
  if (rows.length === 0 || rows.length > MAX_TABLE_ROWS) throw fail()
  const width = (rows[0].content ?? []).reduce((sum, c) => sum + span(c, 'colspan'), 0)
  if (width < 1 || width > MAX_TABLE_COLS) throw fail()
  const taken = rows.map(() => new Array<boolean>(width).fill(false))
  rows.forEach((row, r) => {
    let col = 0
    for (const cell of row.content ?? []) {
      while (col < width && taken[r][col]) col++
      const cs = span(cell, 'colspan')
      const rs = span(cell, 'rowspan')
      if (col + cs > width || r + rs > rows.length) throw fail()
      for (let y = r; y < r + rs; y++) {
        for (let x = col; x < col + cs; x++) {
          if (taken[y][x]) throw fail()
          taken[y][x] = true
        }
      }
      col += cs
    }
    if (taken[r].some((t) => !t)) throw fail()
  })
}

/**
 * Validates an untrusted document against the closed schema and returns a rebuilt copy holding only
 * known fields. Throws an Error with a message for anything else (unknown node, mark or attribute,
 * wrong nesting, depth over 12, more than 20 000 nodes, a link scheme other than http/https/mailto).
 */
export function validateDoc(value: unknown, limits?: DocLimits): BlogDoc {
  let count = 0
  let embeds = 0
  const maxUrl = limits?.maxImageUrlLength ?? DEFAULT_MAX_IMAGE_URL_LENGTH
  const embedHosts = limits?.embedHosts
  const maxEmbeds = limits?.maxEmbeds ?? DEFAULT_MAX_EMBEDS
  const maxEmbedUrl = limits?.maxEmbedUrlLength ?? DEFAULT_MAX_EMBED_URL_LENGTH

  // Returns null for an embed that no longer parses on a read path (it is dropped, never fatal).
  const walk = (raw: unknown, depth: number, allowed: string[]): BlogNode | null => {
    if (depth > MAX_DOC_DEPTH) throw new Error('The post content is nested too deeply.')
    if (++count > MAX_DOC_NODES) throw new Error('The post content has too many elements.')
    if (!isObject(raw) || typeof raw.type !== 'string') throw new Error('The post content is not valid (node).')
    const type = raw.type
    if (!allowed.includes(type)) throw new Error(`The post content is not valid (unexpected "${type}").`)
    const node: BlogNode = { type }
    const content = raw.content
    if (content !== undefined && !Array.isArray(content)) throw new Error('The post content is not valid (content).')
    const children = (list: string[]) =>
      (content ?? []).map((c) => walk(c, depth + 1, list)).filter((n): n is BlogNode => n !== null)

    switch (type) {
      case 'text': {
        checkAttrs(raw, [], type)
        if (typeof raw.text !== 'string' || raw.text === '') throw new Error('The post content is not valid (text).')
        if (content !== undefined) throw new Error('The post content is not valid (text).')
        node.text = raw.text
        const marks = checkMarks(raw.marks)
        if (marks) node.marks = marks
        return node
      }
      case 'hardBreak':
      case 'horizontalRule':
        checkAttrs(raw, [], type)
        if (content !== undefined && content.length) throw new Error('The post content is not valid (content).')
        return node
      case 'image': {
        const attrs = checkAttrs(raw, ['imageId', 'src', 'alt', 'size', 'align', 'caption'], type)
        const hasId = attrs.imageId !== undefined && attrs.imageId !== null
        const hasSrc = attrs.src !== undefined && attrs.src !== null
        if (hasId === hasSrc) {
          throw new Error('The post content is not valid (an image needs either an uploaded image or an address, not both).')
        }
        const alt = attrs.alt
        if (alt !== undefined && alt !== null && (typeof alt !== 'string' || charCount(alt) > 500)) {
          throw new Error('The post content is not valid (image description).')
        }
        const altText = typeof alt === 'string' ? alt : null
        if (hasId) {
          if (typeof attrs.imageId !== 'string' || !IMAGE_ID.test(attrs.imageId)) {
            throw new Error('The post content is not valid (image).')
          }
          node.attrs = { imageId: attrs.imageId, alt: altText }
        } else {
          const src = attrs.src
          if (typeof src !== 'string' || charCount(src) > maxUrl) {
            throw new Error(`The image address is too long (limit ${maxUrl} characters).`)
          }
          if (!isHttpsImageUrl(src)) throw new Error('Image addresses must start with https:// and have no spaces.')
          node.attrs = { src, alt: altText }
        }
        const size = checkChoice(attrs, 'size', IMAGE_SIZES)
        const align = checkChoice(attrs, 'align', IMAGE_ALIGNS)
        const caption = attrs.caption
        if (caption !== undefined && caption !== null && (typeof caption !== 'string' || charCount(caption) > MAX_CAPTION_LENGTH)) {
          throw new Error('The post content is not valid (image caption).')
        }
        const out = node.attrs as Record<string, unknown>
        if (size) out.size = size
        if (align) out.align = align
        if (typeof caption === 'string') out.caption = caption
        if (content !== undefined && content.length) throw new Error('The post content is not valid (content).')
        return node
      }
      case 'embed': {
        const src = checkAttrs(raw, ['src'], type).src
        if (content !== undefined && content.length) throw new Error('The post content is not valid (content).')
        if (embedHosts) {
          // Save path: host list and count are enforced and the address is rebuilt from its parsed parts.
          if (++embeds > maxEmbeds) {
            throw new Error(`A post can hold at most ${maxEmbeds} embed${maxEmbeds === 1 ? '' : 's'}.`)
          }
          const parsed = parseEmbedLink(typeof src === 'string' ? src : '', embedHosts, maxEmbedUrl)
          if (!parsed.ok) throw new Error(parsed.message)
          node.attrs = { src: parsed.src }
        } else {
          // Read path: structure and pattern only, so a host removed later never hides the post.
          if (typeof src !== 'string' || charCount(src) > MAX_EMBED_URL_HARD_CAP || !embedProvider(src)) return null
          node.attrs = { src }
        }
        return node
      }
      case 'heading': {
        const attrs = checkAttrs(raw, ['level', 'textAlign'], type)
        if (attrs.level !== 1 && attrs.level !== 2 && attrs.level !== 3) {
          throw new Error('Headings must be level 1, 2 or 3.')
        }
        const align = checkChoice(attrs, 'textAlign', ALIGN_VALUES)
        node.attrs = align ? { level: attrs.level, textAlign: align } : { level: attrs.level }
        if (content) node.content = children(INLINE)
        break
      }
      case 'paragraph': {
        const align = checkChoice(checkAttrs(raw, ['textAlign'], type), 'textAlign', ALIGN_VALUES)
        if (align) node.attrs = { textAlign: align }
        if (content) node.content = children(INLINE)
        break
      }
      case 'codeBlock': {
        const attrs = checkAttrs(raw, ['language'], type)
        const lang = attrs.language
        if (lang !== undefined && lang !== null && (typeof lang !== 'string' || !LANGUAGE.test(lang))) {
          throw new Error('The post content is not valid (code language).')
        }
        node.attrs = { language: typeof lang === 'string' && lang ? lang : null }
        if (content) {
          node.content = children(['text'])
          if (node.content.some((c) => c.marks)) throw new Error('The post content is not valid (code block).')
        }
        break
      }
      case 'bulletList': {
        const style = checkChoice(checkAttrs(raw, ['listStyle'], type), 'listStyle', BULLET_STYLES)
        if (style) node.attrs = { listStyle: style }
        if (content) node.content = children(['listItem'])
        break
      }
      case 'orderedList': {
        const attrs = checkAttrs(raw, ['start', 'type', 'listStyle'], type)
        const start = attrs.start
        if (start !== undefined && start !== null && (!Number.isInteger(start) || (start as number) < 1 || (start as number) > 1_000_000)) {
          throw new Error('The post content is not valid (list start).')
        }
        if (attrs.type !== undefined && attrs.type !== null) throw new Error('The post content is not valid (list type).')
        const style = checkChoice(attrs, 'listStyle', ORDERED_STYLES)
        node.attrs = { start: typeof start === 'number' ? start : 1, ...(style ? { listStyle: style } : {}) }
        if (content) node.content = children(['listItem'])
        break
      }
      case 'listItem':
        checkAttrs(raw, [], type)
        if (content) node.content = children(BLOCKS)
        break
      case 'blockquote':
        checkAttrs(raw, [], type)
        if (content) node.content = children(BLOCKS)
        break
      case 'taskList':
        checkAttrs(raw, [], type)
        if (content) node.content = children(['taskItem'])
        break
      case 'taskItem': {
        const checked = checkAttrs(raw, ['checked'], type).checked
        if (checked !== undefined && checked !== null && typeof checked !== 'boolean') {
          throw new Error(`The post content is not valid (checked "${shown(checked)}" is not allowed).`)
        }
        node.attrs = { checked: checked === true }
        if (content) {
          node.content = children(['paragraph'])
          if (node.content.length !== 1) throw new Error('The post content is not valid (task item).')
        }
        break
      }
      case 'table':
        checkAttrs(raw, [], type)
        node.content = children(['tableRow'])
        checkGrid(node.content)
        break
      case 'tableRow':
        checkAttrs(raw, [], type)
        if (content) node.content = children(['tableHeader', 'tableCell'])
        break
      case 'tableHeader':
      case 'tableCell': {
        const attrs = checkAttrs(raw, ['colspan', 'rowspan', 'colwidth'], type)
        if (attrs.colwidth !== undefined && attrs.colwidth !== null) {
          throw new Error(`The post content is not valid (colwidth "${shown(attrs.colwidth)}" is not allowed).`)
        }
        const colspan = checkSpan(attrs, 'colspan', MAX_TABLE_COLS)
        const rowspan = checkSpan(attrs, 'rowspan', MAX_TABLE_ROWS)
        if (colspan > 1 || rowspan > 1) {
          node.attrs = { ...(colspan > 1 ? { colspan } : {}), ...(rowspan > 1 ? { rowspan } : {}) }
        }
        node.content = children(['paragraph'])
        if (node.content.length !== 1) throw new Error('The post content is not valid (table cell).')
        break
      }
      case 'doc':
        checkAttrs(raw, [], type)
        if (content) node.content = children(BLOCKS)
        break
    }
    return node
  }

  const root = walk(value, 0, ['doc']) as BlogNode
  return { type: 'doc', content: root.content ?? [] }
}

function inlineText(nodes: BlogNode[] | undefined): string {
  return (nodes ?? []).map((n) => (n.type === 'hardBreak' ? '\n' : (n.text ?? ''))).join('')
}

function lines(node: BlogNode): string[] {
  switch (node.type) {
    case 'paragraph':
    case 'heading':
    case 'codeBlock':
      return [inlineText(node.content)]
    case 'image':
      return typeof node.attrs?.caption === 'string' ? [node.attrs.caption] : []
    case 'horizontalRule':
      return []
    default:
      return (node.content ?? []).flatMap(lines)
  }
}

/** Visible text of a document, one line per block (empty blocks, images and rules add nothing). */
export function docText(doc: BlogDoc): string {
  return doc.content
    .flatMap(lines)
    .filter((l) => l !== '')
    .join('\n')
}

/** Plain-text excerpt: whitespace collapsed, cut at a word where possible, `n` code points at most. */
export function docExcerpt(doc: BlogDoc, n: number): string {
  const chars = Array.from(docText(doc).replace(/\s+/g, ' ').trim())
  if (chars.length <= n) return chars.join('')
  const cut = chars.slice(0, n)
  const space = cut.lastIndexOf(' ')
  return `${(space > n * 0.6 ? cut.slice(0, space) : cut).join('').trimEnd()}…`
}
