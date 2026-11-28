# Evidence for #148 (blog editor full toolbox)

No screenshots: the editor (`/blog`) needs a signed-in author with `blog:write` and the private Cloud Functions, which do not exist in a local worktree (no `.env`, no backend). Sign-in was not bypassed. The editor scenarios below are NOT VERIFIABLE locally and must be checked on dev after merge.

## Commands run by the Tester on HEAD e1501ab (all pass)

- `npm run typecheck`, `npm run lint`: no errors
- `npm run check:blog`: `blog contract: OK` (tables with colspan/rowspan, 12 columns, 100 rows, task items, `#rrggbb` normalisation, invalid colors refused, unknown attributes refused)
- `openspec validate blog-editor-full-toolbox --strict`: valid (before archiving); `openspec validate --all` earlier: 21 passed, 0 failed
- `diff src/lib/blogDoc.ts functions/src/blogDoc.ts`: empty
- `npm run build`: compiles and prints the route table. One earlier run exited 1 only on Next's security-advisory upgrade notice (Next `^16.4.3` is unchanged versus `main`; the Tester's own run exited 0).

## Contrast (WCAG, computed from the CSS values, not from rendered pages)

Fix rounds 1 and 2 changed the per-theme shades of the nine text-color presets (the stored value stays the preset hex). Independent recomputation: 108 pairs (9 presets x 12 backgrounds: reader light, dark, paper, site light and dark, table header, editor code and pre). Pairs below 4.5:1: 0. Minimum 4.51:1 (light gray on the site-light inline-code background).

## Fixed toolbar (change `blog-editor-fixed-toolbar`, HEAD ee062e2)

Tester: typecheck, lint, `check:blog`, build, `openspec validate --all` (21 passed) and the unchanged `blogDoc.ts` pair all pass; floating toolbar, "+" menu and action bar are gone with no references left. Builder measurements in headless Chrome on a test page that mounts the real editor (not the real `/blog`): toolbar 205px tall at 375px (5 rows, about 25% of an 812px screen), 125px at 768px and 1280px (3 rows), no horizontal scroll; 39 toolbar actions each produced JSON that `validateDoc` accepts. Screenshots (light and dark, 375px and 1280px): `toolbar_375_light.png`, `toolbar_375_dark.png`, `toolbar_1280_light.png`, `toolbar_1280_dark.png` (the "Blog" header and "filler" lines belong to the test page; the orange "1 Insight" badge is the Next dev overlay). With a color panel open at 375px the sticky area is about 398px (half the screen).

## Full-screen toggle (change `blog-editor-fullscreen-toggle`, HEAD bf15474)

Tester: typecheck, lint, `check:blog`, build, `openspec validate --all` (21 passed) pass; the two `blogDoc.ts` files are identical and unchanged versus fc8e05e (no stored-format change); full-screen state is local to `RichEditor` and in no save path. Builder (throwaway page with the real editor inside the real blog layout ancestors, headless Chrome, 1280x800 and 375x667, light and dark; page deleted afterwards): the full-screen card measured exactly the viewport, entering and leaving by button and Escape, a long post, text and undo history surviving the toggle, Escape closing a color panel before leaving, Tab wrap, no horizontal scroll at 375px. Screenshots: `fullscreen_light_1280`, `fullscreen_dark_1280`, `fullscreen_light_375`, `fullscreen_dark_375` (the orange "1 Insight" badge is the Next dev overlay). Toolbar at 375px in full screen: 205px, 300px with the color panel open (45% cap).

Not verified: the real `/blog`, a real save, a real phone (iOS keyboard emulated only: viewport shrunk to 375x380 kept the card at that size), touch, and the image dialog position (it rendered at the top-left in full screen; not compared with the normal view).

## Embeds (change `blog-editor-embeds`, HEAD b4b29e3)

Tester (static review plus `check:blog`): no scenario failed. typecheck, lint, `check:blog` ("blog contract: OK", including: only YouTube differs in referrer policy; off-list hosts `evil.test`, `youtube.com.evil.test`, `evil-youtube.com` refused; tampered, `javascript:` and extra-path addresses rejected; embed limit; a 2520-character embed under a raised limit saves and reads back) and `openspec validate --all` pass; the two `blogDoc.ts` files are identical. `npm run build` aborted once after "Compiled successfully" on Next's security-advisory check for the installed Next 16.4.3 (not caused by this change; `package.json` Next version is unchanged versus `main`).

Security review (read-only, diff 32b7c51..d5355f2): no allowlist bypass, no XSS path, no unsafe sandbox. Found and fixed (b4b29e3): an embed saved under a raised `maxEmbedUrlLength` could be dropped for readers. Informational: `allow-popups-to-escape-sandbox` on admin-added generic hosts (user gesture only; admin chooses the hosts).

Real-network test (Builder, headless Chrome): YouTube fails with `no-referrer` ("Error 153") and plays with `strict-origin-when-cross-origin`, so YouTube embeds alone send the site origin (owner approved; recorded in the spec). Vimeo and Spotify load with no referrer. Unverified live: SoundCloud (waveform empty at capture), Loom (fake id), Google Maps (no real `pb`), CodePen (broken frame; server sent `x-frame-options: SAMEORIGIN` with a 403, possibly a bot challenge). CodePen stays in the default list and can be removed in `/admin/cms`. No screenshots of embeds: the editor and public posts need a signed-in author and the backend.

## Not verified (need a signed-in author on dev)

Table insert/merge/split, task list, color and highlight, sub/superscript, undo/redo, image drop, paste, multi-upload, progress, rejected file, size/alignment/alt/caption, crop/rotate/flip/reset, edit-failure and image-limit cases, the shared editor in light and dark at 375px and desktop, and the readers in light, dark and paper themes. Also not run in a browser: the pasted-HTML `style` color check (only read in code: the parse rule reads `data-color` only).
