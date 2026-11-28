## Order

Groups 1 and 2 run in parallel (disjoint files). Groups 3 and 4 run in parallel after both are merged. Group 5 is the Architect's. Every Builder runs `pnpm install --frozen-lockfile` in its worktree, runs `npm run check` (typecheck AND lint) itself, and treats the `npm run build` exit 1 from the Next security-upgrade nudge as a pre-existing environment gate (report whether compile and typecheck passed; do NOT run the suggested upgrade). No Builder may weaken a check, touch `src/lib/access.ts` or any gate, add a CSP or header, or add a server-side fetch; if the work seems to need any of that, or a new dependency, cloud resource or config key beyond the three in design D3, stop and tell the Architect.

## 1. Schema, providers and function (owner: builder-1)

Files: `src/lib/blogDoc.ts`, `functions/src/blogDoc.ts` (byte-identical copy), `functions/src/blogValidation.ts`, `functions/src/blog.ts`, `scripts/check-blog-contract.mjs`.
Depends on: nothing. Group 2 defines the config keys; use the names in design D3 (`embedHosts`, `maxEmbedsPerPost`, `maxEmbedUrlLength`).

- [x] 1.1 `blogDoc.ts` per design D1, D2 and D4: node `embed` (attr `src` only, allowed where `BLOCKS` are), `EMBED_PROVIDERS` with strict `parseEmbed`/`fromLink` per provider, `parseEmbedLink`, `embedProvider`, the generic-host rule, `DocLimits` `embedHosts`/`maxEmbeds`/`maxEmbedUrlLength`, host and count checks only when `embedHosts` is passed, messages naming the host or the limit. `src` is rebuilt from parsed parts and re-stored; no credentials, port, fragment, whitespace or control characters. Copy to `functions/src/blogDoc.ts`. Verify: `diff` of the two files is empty, `npm run typecheck`.
- [x] 1.2 `functions/src/blogValidation.ts` `readBlogConfig` (same sanitizing rules as design D3, defaults identical to group 2's example) and `functions/src/blog.ts`: the save path passes `embedHosts`, `maxEmbeds`, `maxEmbedUrlLength` to `validateDoc`; every read path (`publicGet`, post reads) calls it without `embedHosts`. Verify: `npm run functions:build`.
- [x] 1.3 Extend `scripts/check-blog-contract.mjs` (real compiled function against the in-memory fakes): every provider's accepted link converts to the expected canonical `src` and saves and reads back unchanged; refused with a clear message: bad scheme (`http:`, `javascript:`, `data:`), credentials, a port, whitespace, off-list host, a look-alike host (`youtube.com.evil.test`, `evil-youtube.com`), right host with a wrong path, a tampered stored `src` (extra segments, wrong id length), over `maxEmbedUrlLength`, more than `maxEmbedsPerPost`, `embedHosts` missing from config (uses the default), and a host removed from `embedHosts` after saving (the read still succeeds and `src` is returned, the next save is refused). Verify: `npm run check:blog` passes.

## 2. Config keys (owner: builder-2)

Files: `src/data/blogConfig.ts`, `src/data/blog-config.example.json`, `src/lib/blogConfigSanitize.ts`, `src/middleware/blogService.ts` (the `limits(config)` forwarding only), `src/app/api/blog/config/route.ts`, and the files that build and provide the public config to the browser (`BlogConfigProvider` and whatever the root layout uses to assemble `PublicBlogConfig`; find them with `grep -rn "PublicBlogConfig" src` and list them in your report). Nothing in `src/components/editor/`, `BlogContent.tsx`, `blogDoc.ts` or `functions/`.
Depends on: nothing.

- [x] 2.1 Add `embedHosts`, `maxEmbedsPerPost`, `maxEmbedUrlLength` to `BlogConfig` with `BLOG_LIMITS` ranges (design D3: 0 to 20 default 5; 20 to 8000 default 2000), the default host list in the example JSON, and sanitizer rules (each host a lowercase hostname without scheme, path, port or wildcard, at most 50, no duplicates; an invalid list is replaced wholesale by the default; an empty valid list is kept). Verify: `npm run typecheck`; a quick headless check of the sanitizer with good and bad values (report it).
- [x] 2.2 Forward the three keys in `blogService.ts` `limits(config)`; add them to `BlogEditorConfig` and `GET /api/blog/config`; add `embedHosts` to `PublicBlogConfig` and its provider, so the author's view and the editor can read them. None of them is secret. Verify: `npm run check`; the config route returns the new fields.

## 3. Rendering for readers (owner: builder-3)

Files: `src/components/blog/BlogContent.tsx`, `src/styles/components/blog-content.css`, `src/app/posts/[id]/page.tsx`, `src/components/blog/BlogView.tsx`, and any other `BlogContent` call site found with `grep -rn "BlogContent" src` (list them).
Depends on: groups 1 and 2 merged.

- [x] 3.1 `BlogContent.tsx` per design D5: new optional prop `embedHosts`; re-parse `src` with `parseEmbed`/`embedProvider`; sandboxed iframe with the fixed attribute set (built-in providers with `allow-same-origin`, generic hosts without), fixed title lookup, size class from a `Map`, fallback to the plain link or nothing; no stored text in any attribute except the validated `src`. The public page passes `getBlogConfig().embedHosts`; `BlogView` passes `useBlogConfig().embedHosts`. Verify: `npm run check`; a headless render (react-dom/server) of a doc with each provider, a removed host, a tampered `src` and no `embedHosts`, with the HTML shown in the report.
- [x] 3.2 `blog-content.css`: `.blog-embed` and the size classes (16:9 video, fixed-height audio, tall, map), `max-width: 100%`, no horizontal scroll at 375px, a border and radius from theme tokens, the plain-link style, readable in the light, dark and paper reader themes. Verify: `npm run build` (see the gate note above) and a 375px and 1280px look.
- [ ] 3.3 Real-network check of YouTube with `referrerPolicy="no-referrer"` (design Risks): embed a public video and report whether it plays or shows "error 153"; do the same for Vimeo, Spotify, SoundCloud, Loom, CodePen and a Maps embed if the network allows. If any provider fails, report which and the exact symptom; if YouTube fails **stop and tell the Architect** instead of changing the policy. (blocked: YouTube fails with no-referrer, awaiting spec amendment)

## 4. Editor (owner: builder-4)

Files: new `src/components/editor/blogEmbedExtension.ts`, `src/components/editor/EditorToolbar.tsx`, `src/components/editor/RichEditor.tsx`, `src/components/editor/types.ts`, `src/components/blog/BlogEditor.tsx`, `src/styles/components/rich-editor.css`. Nothing in `blogDoc.ts`, `BlogContent.tsx` or the config files.
Depends on: groups 1 and 2 merged (imports `parseEmbedLink`, `embedProvider`, the config fields).

- [ ] 4.1 `blogEmbedExtension.ts` per design D6: atom block `embed` with attribute `src`; `parseHTML` only from our own marker and re-validated; `renderHTML` a placeholder card (provider label, host, "Embedded in the post"), with a warning style for an unlisted host; selectable and deletable. Register it in `RichEditor.tsx` only when the host supplies `embeds`. Verify: a saved embed passes `validateDoc` (headless script as in earlier groups).
- [ ] 4.2 `types.ts`: optional `embeds?: { hosts: string[]; maxPerPost: number; maxUrlLength: number }` on `RichEditorHost`; `EditorToolbar.tsx`: an Embed button in the Insert group opening the existing panel row (link input, Insert, Close, inline message naming the host or the limit, Escape closes, accessible name and title), shown only when `embeds` is supplied; the editor refuses an extra embed over the limit. `BlogEditor.tsx` fills `embeds` from the editor config and passes `embedHosts`, `maxEmbeds`, `maxEmbedUrlLength` to its `validateDoc` call so the problem list shows the same messages as the server. Verify: scenarios "Embed a video", "Embed an audio link", "Link from a host that is not allowed", "Not a link", "Embed limit"; works in full screen and in the fixed toolbar at 375px (the toolbar height may grow by one button; report it).
- [ ] 4.3 `npm run check` (typecheck AND lint), `npm run check:blog`, `npm run build` (gate note above). Browser: `/blog` needs a sign-in, and if you cannot reach it say so plainly and do NOT modify any gate; a throwaway harness page you restore afterwards is acceptable.

## 5. Documentation and integration (owner: architect)

Files: `CLAUDE.md`, `README.md` (generated section), `docs/` only if it mentions the editor, this `tasks.md`.

- [ ] 5.1 Merge groups in order (1 and 2, then 3 and 4), review each diff against its file set, tick tasks.
- [ ] 5.2 `CLAUDE.md` "Personal blog": the `embed` node, the provider table and the generic-host rule, the three config keys and the primary-host rule, save-time versus read-time validation, the iframe attribute set and the `allow-same-origin` rule, the editor placeholder and Embed control, the `RichEditorHost.embeds` field, and the no-CSP note (a CSP `frame-src` would have to follow the admin-editable list). Run `node scripts/update-readme.mjs`.
- [ ] 5.3 Final `npm run check`, `npm run check:blog`, `npm run build`, `openspec validate blog-editor-embeds --strict`; tell the PO the change is ready for testing, with the real-network results of 3.3 and a note that a security review of the diff (the `security-review` skill) is advisable because the stored format and third-party content changed.
