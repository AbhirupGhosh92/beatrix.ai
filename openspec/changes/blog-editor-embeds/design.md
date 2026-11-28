## Context

A post is the closed JSON document of `src/lib/blogDoc.ts` (mirrored byte-for-byte in `functions/src/blogDoc.ts`, no imports on purpose, `npm run check:blog`). `validateDoc(value, limits)` runs in the browser (BlogEditor, `BlogContent`) and in the private `blog` function; the function gets its limits from `blog-config.json`, which the Next server forwards in every request (`src/middleware/blogService.ts` `limits(config)` -> `readBlogConfig` in `functions/src/blogValidation.ts`, which re-validates and falls back to defaults). Public pages are server-rendered (`/posts/[id]`, `getPublicBlogPost`) and the author's view is client side (`BlogView`), both through `BlogContent`. Today the site sets no `Content-Security-Policy`.

Owner-approved direction: provider allowlist edited in `blog-config.json`; no arbitrary web pages. Nothing here needs a new cloud resource, secret, function, IAM, server-side fetch or header/CSP change; the new surface is one stored node type and three config keys. Flagged items for the PO are in "Open questions".

## Goals / Non-Goals

**Goals:** everything in the spec; third-party content only from allow-listed hosts; the stored value is a validated https address, never HTML; the host check happens on save in the function **and** again on render; removing a host degrades to a plain link.
**Non-goals:** the proposal's out-of-scope list (oEmbed or any server fetch, autoplay, raw HTML, a CSP).

## Decisions

### D1. Stored node and where the provider logic lives
New block node `embed`, an atom with exactly one attribute `src` (the https address the iframe will load). No title or other text is stored; the iframe title comes from a fixed lookup by provider ("YouTube video", "Spotify player", ..., "Embedded content" for a generic host), so no stored text reaches any attribute except the validated address. `embed` is allowed wherever `BLOCKS` are allowed; `docText` ignores it.
The provider table and the conversion functions live **inside `blogDoc.ts`** (so the mirrored file stays import-free and `check:blog`'s byte-identity test still covers them): `EMBED_PROVIDERS` (id, label, primary host, link hosts, `fromLink(url)` and `parseEmbed(src)`, size class), `parseEmbedLink(input, allowedHosts, maxUrlLength)` returning `{ ok: true, src, provider } | { ok: false, message }` (used by the editor to convert a pasted link and by the validator), and `embedProvider(src)` (used by the renderer to choose the title and size class). Rejected: a second mirrored file imported by `blogDoc.ts` (the two packages resolve imports differently, so the byte-identical file could not import it).

### D2. Providers and canonical embed addresses (default list)
Stored `src` is always rebuilt from parsed parts, never kept as typed, so extra query parameters and fragments are dropped. Each provider's `parseEmbed` only accepts its own embed host, fixed path shape and charset; a tampered address (right host, wrong path; a look-alike host; credentials; a port; `http:`) is refused.
- **YouTube** (primary `youtube.com`; also `www.`, `m.`, `youtu.be`, `youtube-nocookie.com`): watch, `youtu.be`, shorts and embed links with an 11-character id `[A-Za-z0-9_-]{11}` -> `https://www.youtube-nocookie.com/embed/<id>` (optional `start=<seconds>` digits only).
- **Vimeo** (`vimeo.com`): `vimeo.com/<digits>` (optional unlisted hash) -> `https://player.vimeo.com/video/<id>` (+ `?h=<hash>`).
- **Spotify** (`open.spotify.com`): track, album, playlist, episode, show, artist with a 22-character base62 id -> `https://open.spotify.com/embed/<type>/<id>`.
- **SoundCloud** (`soundcloud.com`): `soundcloud.com/<user>/<track>[/sets/<name>]` (segments `[A-Za-z0-9_-]`) -> `https://w.soundcloud.com/player/?url=<percent-encoded soundcloud address>`, the inner address re-validated by the same pattern.
- **Loom** (`loom.com`): `loom.com/share/<32 hex>` -> `https://www.loom.com/embed/<id>`.
- **CodePen** (`codepen.io`): `codepen.io/<user>/pen/<slug>` -> `https://codepen.io/<user>/embed/<slug>?default-tab=result`.
- **Google Maps** (`google.com`, only the map paths): the share address `https://www.google.com/maps/embed?pb=<charset-limited string>` (what Maps' "Embed a map" gives), kept as typed after validation of host, path and the `pb` charset and length; a plain maps link is not converted (that needs an API key or an unofficial URL), and the message tells the author to use Share > Embed a map. Rejected: the unofficial `maps.google.com/maps?output=embed` form.
- **Any other host the admin adds** (generic): an https address on that exact hostname, used as typed (no query/path rewriting) up to `maxEmbedUrlLength`; no credentials, no port, no whitespace or control characters. If a host belongs to a built-in provider (the entries above) only that provider's strict patterns apply, never the generic rule.

### D3. Config: `embedHosts`, `maxEmbedsPerPost`, `maxEmbedUrlLength`
`blog-config.json` gains `embedHosts` (hostnames, lowercase, exact match, up to 50; default `youtube.com, vimeo.com, open.spotify.com, soundcloud.com, loom.com, codepen.io, google.com`), `maxEmbedsPerPost` (0 to 20, default 5, 0 turns embeds off) and `maxEmbedUrlLength` (20 to 8000, default 2000). A built-in provider is enabled when its **primary host** is in `embedHosts` (its aliases and embed hosts come with it), so removing `youtube.com` disables YouTube entirely. `blogConfigSanitize.ts` (and the function's `readBlogConfig`, the same rules) validate every entry (hostname characters only, no scheme, path, port or wildcard) and replace an invalid `embedHosts` list wholesale with the default, like `writeRoles`; an empty valid list is kept (embeds off). `/admin/cms` already lists the file, so editing needs no new UI. The browser gets `embedHosts`, `maxEmbedsPerPost` and `maxEmbedUrlLength` in the editor config (`GET /api/blog/config`) and `embedHosts` in the public config (`BlogConfigProvider`) so the author's view can render; none is secret.

### D4. Validation: on save (function and browser) and on render
`DocLimits` gains `embedHosts?`, `maxEmbeds?`, `maxEmbedUrlLength?`. The **save** path (function `blog` save, and the editor's own `checked` call in `BlogEditor`) passes all three: every `embed` must parse (D2), its provider's primary host (or the generic host) must be in `embedHosts`, the count must not exceed `maxEmbeds`, and a failure is refused with a message naming the problem ("Embeds from <host> are not allowed." / "A post can hold at most N embeds."). Every **read** path (`publicGet`, `BlogContent`'s `validateDoc`) calls it without `embedHosts`, so it checks only structure and the D2 patterns: a stored embed that no longer parses is dropped to nothing or a plain link, and a host removed later never makes the whole post unreadable. A re-save of a post that still holds an embed from a removed host is refused until the author removes it (the editor shows that embed as a warning card).

### D5. Rendering (reader, author view, public page)
`BlogContent` takes `embedHosts?: string[]`. For an `embed` it re-parses `src` (D2), checks the provider is enabled by the list, and renders:
`<div class="blog-embed blog-embed-<size>"><iframe src={src} title={fixed lookup} sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox" (a generic admin-added host: the same without allow-same-origin) referrerPolicy="no-referrer" loading="lazy" allow="fullscreen; picture-in-picture; encrypted-media" allowFullScreen /></div>`.
No `allow-top-navigation`, `allow-forms`, `allow-modals`, camera, microphone, geolocation or autoplay. `allow-scripts` with `allow-same-origin` is acceptable only for the built-in providers (see Risks); `allow-popups-to-escape-sandbox` lets "watch on" links open normally. The size class comes from a `Map` by provider (`video` 16:9, `audio` fixed height, `tall`, `map`), never from stored text. If `embedHosts` is undefined (config unreadable), the host is no longer listed or `src` fails to parse, it renders `<p class="blog-embed-link"><a href={src} target="_blank" rel="noopener noreferrer nofollow ugc">...</a></p>` when `src` is a valid https address, else nothing. Wide iframes never cause horizontal scroll (`max-width: 100%`).

### D6. Editor
New `blogEmbedExtension.ts` (Tiptap atom block `embed`, attribute `src`, `parseHTML` only from our own marker `div[data-embed-src]` re-validated, `renderHTML` a **placeholder card** with the provider label and host, a link icon and "Embedded in the post"). The editor does not load the third-party iframe: no network to providers while editing, no focus or drag problems inside the contenteditable, nothing to sandbox in the editor, and it works in full screen. A card for a host that is not on the list shows a warning ("not allowed, remove it to save"). `EditorToolbar` gets an Embed button in the Insert group that opens the existing panel row (a link input, Insert, Close; inline error message naming the host); it is shown only when the host contract supplies `embeds`. `RichEditorHost` gains an optional field `embeds?: { hosts: string[]; maxPerPost: number; maxUrlLength: number }` (the blog host fills it from the editor config; another host omits it and gets no Embed control), so the editor stays host-independent. The editor counts existing embeds to enforce the limit, the same count the function enforces. No auto-embedding of pasted URLs (out of scope).

### D7. Headers and CSP
No change. Iframes are allowed by default because the site sets no CSP and no `X-Frame-Options` affects pages we embed. If a CSP is ever added, `frame-src` would have to follow the admin-editable `embedHosts` (and `img-src https:` already needs to stay open for URL images), which a static header cannot do; that is recorded in `CLAUDE.md` and is a decision for a future change. Embeds do not change `Permissions-Policy`, cookies or any server header, and the Next server never fetches a provider.

## Risks / Trade-offs

- **YouTube and `no-referrer`.** YouTube's player has returned "Video player configuration error 153" for embeds that send no Referer. The spec says the iframe sends no referrer. The Builder tests YouTube with `referrerPolicy="no-referrer"` on a real network; if it fails, **stop and tell the Architect** (the fallback is `strict-origin-when-cross-origin` for YouTube only, which discloses the site's origin to YouTube and contradicts the proposal wording, so the PO and owner decide).
- **Provider markup changes** (a provider changes its embed path) break that provider's embeds into links (fail safe); the table is one place to fix.
- **Privacy:** providers see readers' requests (their cookies and tracking); YouTube goes through the `nocookie` host. Stated in the proposal; the admin controls the list.
- **`allow-scripts` + `allow-same-origin`** is used only for the built-in providers (fixed, known third-party origins: cross-origin to the site, so no access to the site's DOM or cookies, and the players need their own storage). An admin-added generic host gets the sandbox **without** `allow-same-origin`, so even a host that turned out to be the site's own origin could not reach the site.
- **Re-save after host removal** is refused until the embed is removed (D4), deliberate.

## Migration

None. Old posts have no `embed` nodes; a post saved with embeds is not readable by an older deployed reader (which drops unknown nodes), accepted because the site and function deploy together. The three new config keys have defaults, so an existing `blog-config.json` needs no edit.

## Open questions (for the PO)

1. The YouTube referrer risk above: acceptable to decide after the Builder's real-network test?
2. The default `embedHosts` entry `google.com` enables only the Maps embed path (the Maps provider), not other Google pages; confirm that naming is acceptable for the admin.
