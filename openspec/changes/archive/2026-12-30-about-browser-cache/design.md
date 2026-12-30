# Design

## Decisions
- `max-age=60`, as the owner asked. Short enough to limit how long an old page can be shown.

## Risks
- A browser may show a page about a minute older than the CDN's, and the server cannot clear it.
- Right after a rollout, a browser copy may briefly refer to files of the previous build.
