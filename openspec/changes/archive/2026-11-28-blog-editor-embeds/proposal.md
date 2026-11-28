## Why

Owner request on #148 (Fixes #148): "add a feature to embed iframes as well, like YouTube videos, web pages, Spotify links etc." Earlier changes put embeds out of scope because an iframe widens the stored format and loads third-party content for every public reader. The owner chose an allowlist of provider hosts that an admin can edit in `blog-config.json`, over allowing any web page.

## What Changes

- Editor: an "Embed" toolbar control. The author pastes a link; a link from an allowed provider (YouTube, Vimeo, Spotify, SoundCloud, Loom, CodePen, Google Maps by default) is converted to that provider's embed address and inserted as an embed block that is shown in the editor, the author's view and the public post page. A link from any other host is refused with a message naming the host.
- Config: `blog-config.json` gains the allowed embed hosts and a per-post embed limit, edited in `/admin/cms` like the other blog settings, with a safe default list. Removing a host turns that host's existing embeds into a plain link on read; nothing stored is deleted.
- Safety: the stored value is only a validated https address (never HTML); the rendered iframe is sandboxed, sends no referrer (YouTube embeds send only the site's origin, because YouTube errors without one; the owner approved this), loads lazily, has a title and gets a fixed set of permissions. The post is validated on save by the function as well as in the browser.
- No change to existing posts, images or the readers' other content.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `blog`: embed block, allowed hosts configuration and limits.

## Impact

`src/lib/blogDoc.ts` and its mirror `functions/src/blogDoc.ts`, `blog-config.json` (`src/data/blog-config.example.json`, `blogConfigSanitize.ts`, the function's config reader), `src/components/editor/` (toolbar, an embed node), `src/components/blog/BlogContent.tsx`, `blog-content.css`, `CLAUDE.md`. No new cloud resource, function or secret; one new config key set.

## Out of scope

Arbitrary web pages from hosts that are not on the list, raw HTML or script embeds, oEmbed lookups or any server-side fetch of the linked page, autoplay, tracking-consent banners, and embeds in other pages. Third-party providers see the readers' requests (their own cookies and tracking); the admin controls which hosts are allowed.

## Assumptions to confirm

- A host removed from the list makes existing embeds from it render as a plain link, not an iframe.
- Embeds are shown to anonymous readers on the public post page like images.
