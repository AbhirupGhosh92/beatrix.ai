## ADDED Requirements

### Requirement: Embed block
The editor SHALL offer an Embed control with which an author pastes a link and inserts an embedded item (such as a video, audio player or map) into the post. A link from an allowed provider SHALL be converted to that provider's embed address. The embed SHALL be shown in the editor, the author's read-only view and the public post page.

#### Scenario: Embed a video
- **WHEN** an author pastes a YouTube watch link in the Embed control
- **THEN** a video embed is inserted at the cursor, and after saving it plays in the author's view and on the public page

#### Scenario: Embed an audio link
- **WHEN** an author pastes a Spotify track link
- **THEN** a Spotify player embed is inserted and shown the same way

#### Scenario: Link from a host that is not allowed
- **WHEN** an author pastes a link whose host is not on the allowed list
- **THEN** nothing is inserted and a message names the host and says it is not allowed

#### Scenario: Not a link
- **WHEN** an author enters text that is not a valid https address
- **THEN** nothing is inserted and a message explains what is accepted

### Requirement: Allowed embed hosts
The allowed embed hosts and the maximum number of embeds per post SHALL come from `blog-config.json`, edited by an admin in the CMS, with a default list that includes YouTube, Vimeo, Spotify, SoundCloud, Loom, CodePen and Google Maps. An invalid or missing value SHALL fall back to the default. A save with an embed whose host is not on the list, or more embeds than the limit, SHALL be refused by the server.

#### Scenario: Admin adds a host
- **WHEN** an admin adds a provider host to the list and an author pastes a link from it
- **THEN** the embed is accepted

#### Scenario: Embed limit
- **WHEN** a post would hold more embeds than the configured limit
- **THEN** the editor refuses the extra embed and the server refuses a save that exceeds it

#### Scenario: Host removed later
- **WHEN** an admin removes a host and a published post still contains an embed from it
- **THEN** the post page shows that embed as a plain link instead of an iframe and nothing stored is deleted

### Requirement: Safe embed rendering
An embed SHALL be stored only as a validated https address, never as HTML. The page SHALL render it as a sandboxed iframe that sends no referrer (except YouTube embeds, which send only the site's origin, never a path, because YouTube refuses to play embeds without one), loads lazily, has an accessible title and requests only a fixed set of browser permissions. Stored text SHALL NOT reach any other attribute of the iframe, and an address that fails validation on read SHALL render as nothing or a plain link, not an iframe.

#### Scenario: Rendered iframe is locked down
- **WHEN** a post with an embed is rendered
- **THEN** the iframe has a sandbox, lazy loading and a title, sends no referrer (a YouTube embed sends only the site's origin), and no stored text appears in any attribute other than the validated address

#### Scenario: YouTube plays
- **WHEN** a post with a YouTube embed is opened on the public page
- **THEN** the video player loads and shows its play button instead of a player configuration error

#### Scenario: Tampered address
- **WHEN** a stored embed address is not an allowed https address
- **THEN** it is not rendered as an iframe

#### Scenario: Earlier posts
- **WHEN** a post written before this change is opened
- **THEN** it opens, renders and saves exactly as before
