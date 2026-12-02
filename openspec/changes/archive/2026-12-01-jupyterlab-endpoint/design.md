# Design

## Context

See `proposal.md` and `specs/notebooks/spec.md`. Starting point (merged): the local hand-off of change `jupyterlab-local-sync`. The site server (`src/middleware/jupyterLocal/client.ts`, `guard.ts`, routes under `src/app/api/notebooks/jupyter` and `.../[id]/jupyter/*`) reads the launcher's `0600` connection file (`~/.beatrix-notebooks/jupyter.json`: `url`, `token`, `pid`, `root`, `startedAt`) and calls JupyterLab's contents API over loopback with `Authorization: token <token>`, `redirect: 'error'`, a 5 s timeout and a fixed path vocabulary (`/api/status`, `/api/contents/<safe single-segment name>`). Every route first checks `localHandoffAvailable` (NODE_ENV development, no Cloud Run marker), then session, `notebook:write`, loopback Host, JSON and same-origin for POST, and ownership. `useJupyterSync` and `JupyterPanel` drive it from the notebook page.

The owner already runs their own JupyterLab on another port of the same machine and wants to type its exact URL, token included (for example `http://localhost:9000/lab?token=...`), instead of using the launcher.

## Goals / Non-Goals

**Goals:** an owner-entered JupyterLab address (same machine only) used for open, push, status and pull; strict parsing of the pasted URL; the token kept only where the owner's own browser already keeps local data and sent only to that local JupyterLab; the entered address wins over the launcher's file; everything else (guards, sync, rejection handling, no execution, no process) unchanged.

**Non-Goals:** remote or LAN hosts, JupyterHub, HTTPS certificate handling beyond what `fetch` does, any server-side or cloud persistence of the address or token, password-protected (token-less) servers, a connection manager for several JupyterLabs.

## Decisions

### D1. Where the address and token live: browser `localStorage`, sent per request
The page keeps `{ base, token }` in the browser's `localStorage` under one key (`jupyter-endpoint`, in a small client module `src/lib/jupyterEndpointStore.ts` with an in-memory fallback when storage is blocked, and a `useSyncExternalStore` hook). Each hand-off request carries it in two request headers (`x-jupyter-base`, `x-jupyter-token`); the server uses them for that request only and keeps nothing: no module-level variable, no cache, no file, no log. The only persistence anywhere is the owner's own browser storage, which the owner's constraints allow; **nothing needs escalation**.
- The headers are added by the RTK Query `baseQuery` (`prepareHeaders`) only for the hand-off URLs, **not** as endpoint arguments, so the token never enters the Redux state, query cache keys or devtools.
- A header, not a URL or body, so it also works for the polled GETs without putting the token in a URL (access logs, history) and without turning polling into POSTs.
- The UI never shows the token after it is accepted (the field is cleared; the panel shows only the base address and a "Forget" button).
*Rejected:* a server-side holder (in-memory map keyed by session, or a file) — server-side persistence of the token, tier 2 by the owner's rule, and it would need expiry and per-user separation; cookies (sent to every route and persisted by the browser jar, readable by other localhost apps on the same host name); a Redux slice or RTK query args (token in devtools and cache keys); an environment variable or config file the owner edits (the owner asked to type it in the page).

### D2. Strict parsing of the pasted address (`parseJupyterAddress`, one pure module used by browser and server)
`src/lib/jupyterAddress.ts`: input is trimmed (at most 2000 chars) and parsed with `new URL`. Accepted only if **all** hold, otherwise a specific message (never echoing the input or any token) and nothing stored or requested:
- protocol `http:` or `https:`;
- hostname exactly `localhost`, `127.0.0.1` or `[::1]` (after URL normalisation; `localhost.evil.com`, `127.0.0.1.evil.com`, decimal/hex/octal IPs, `0.0.0.0`, other loopback addresses and any other host are refused); any port (an explicit port is required for http/https only if not the scheme default);
- no userinfo (`username` and `password` empty);
- a token in the `token` query parameter, matching `^[A-Za-z0-9._~-]{8,256}$` (a pasted URL without a token is refused with "add ?token=..."; token-less servers are out of scope);
- the path is reduced to the Jupyter **base**: the longest prefix before the first of the JupyterLab page segments `lab`, `tree`, `notebooks`, `edit`, `doc`, `workspaces`, `retro`, `voila` (so `/lab?token=...`, `/lab/tree/x.ipynb`, `/jupyter/lab` all work); the remaining base must be `/` or match `^(/[A-Za-z0-9._~-]+)+$` with no `.` or `..` segment and no encoded slash or backslash; a trailing slash is dropped; everything else (query other than `token`, fragment) is discarded.
The result is `{ base: 'http://localhost:9000' (+ base path), token }`. Other query parameters are never forwarded. A second guard on the server: the port must differ from the site's own port (the request `Host` port), so the endpoint cannot point at the site itself.
*Rejected:* accepting any URL and checking only the host (path tricks, userinfo `http://localhost@evil.com`); resolving DNS to verify loopback (`localhost` is the owner's own name; an exact-name list is stricter and testable).

### D3. Using the entered address on the server
`jupyterRoute` (guard) resolves the endpoint after the availability, session, host, content-type and origin checks: **entered headers present** → `parseJupyterAddress` again on `base` + token reconstructed (authoritative server-side re-validation; failure → 400 "The JupyterLab address is not valid" with the specific reason but never the value); **absent** → the launcher's connection file as before. The entered address takes precedence; if it is present but JupyterLab does not answer or rejects the token, the route answers 503 "Cannot reach the JupyterLab at <base>" (base only, no token) and does **not** silently fall back to the launcher's file. The hand-off client receives a `JupyterConnection { url, token }` either way, so push, status and pull are unchanged. All existing protections stay: loopback only, `redirect: 'error'`, 5 s timeout, fixed path vocabulary and safe single-segment file name, token only in the `Authorization` header to the parsed base, never in any returned value, error message or log (the existing "token never appears" assertions are extended to the new inputs, including thrown fetch errors and the check route). On a deployed environment the availability check is first, so a request carrying these headers is refused with 403 before any header is parsed.
- **Check route** `POST /api/notebooks/jupyter/check` `{ address }`: parses the pasted text, probes `GET <base>/api/status` with the token, returns `{ ok: true, base }` or an error message (`invalid`, `unreachable`, `rejected token`); it is how the form verifies an address before the page stores it; it stores nothing and returns no token. It carries the same guards as the other hand-off routes.
- `GET /api/notebooks/jupyter` adds `source: 'entered' | 'launcher' | null` and `url` (base) to its answer so the panel can say which JupyterLab it is using.
- **Open link:** `openUrl` stays `<base>/lab/tree/<file>` **without** the token; the owner's browser already has JupyterLab's auth cookie from opening that URL themselves, and if JupyterLab asks to log in the panel says so. (Adding the token to the link would place it in tab URLs and history; rejected.)

### D4. UI
`JupyterPanel` (local runs only, as before) gets a **JupyterLab address** form: a password-type input ("Paste your JupyterLab URL with its token"), *Connect* (calls the check route, then stores `{ base, token }` and clears the field), a state line `Using <base> (address you entered)` or `Using the launcher's JupyterLab`, and *Forget* (clears the stored value; the launcher's file applies again). Messages come from the check route; the token is never rendered. On deployed environments nothing renders (unchanged: the panel returns nothing when `available` is false). The launcher and `npm run jupyterlab` stay as the default when nothing is entered.

### D5. Docs and verification
`docs/JUPYTERLAB.md` (how to use your own JupyterLab: copy the URL from the browser tab or the terminal line, paste, what is stored where, Forget, precedence, troubleshooting), `CLAUDE.md` (Notebooks section), `docs/DEPLOYMENT.md` (one line: deployed environments ignore and refuse entered addresses). Contract scripts: `scripts/check-jupyter-address.mjs` (the parser matrix: accepted forms `http://localhost:9000/lab?token=T`, `http://127.0.0.1:8888/lab/tree/a.ipynb?token=T`, `http://[::1]:9000/jupyter/lab?token=T`, base path variants, trailing slash and fragment; refused: other hosts, `localhost.evil.com`, `127.0.0.1.evil.com`, `localhost@evil.com`, userinfo, `ftp:`, `javascript:`, decimal/hex IPs, `0.0.0.0`, no token, short or bad-charset token, `..` and encoded-slash paths, overlong input; the token and the input never appear in any error message), and an extension of `scripts/check-notebook-jupyter.mjs` (stub Jupyter on a second port and base path with a different token: entered headers used and take precedence over a launcher file pointing at another stub, no silent fallback when the entered one is down (503 without token), invalid headers 400, deployed environment refuses with zero file reads, zero requests and zero header parsing, the site's own port refused, the token absent from every returned body and thrown message including the check route, `redirect: 'error'` still honoured). Real-JupyterLab checks (a real token URL accepted, `/lab/tree/` opening without a token in the link) stay owner/Tester steps; signed-in browser flows go to the Tester.

## Risks / Trade-offs

- **Token in `localStorage`** is readable by any script on the site's origin; acceptable because it is the owner's own local dev site and the owner's constraint explicitly allows browser local storage; "Forget" removes it. It is not sent anywhere except in a header to the site's own loopback server for that request.
- **Token in a request header to the site's server over plain HTTP on loopback** is a single-request hop on the same machine (the allowed "single request"); the Next dev server does not log request headers, and nothing in our code logs them.
- **Any loopback port** lets the owner point the server at any local service; mitigated by the fixed path vocabulary, GET/PUT of contents-API shapes only, the site's own port refused, `redirect: 'error'`, and the fact the owner themselves types the address.
- **No silent fallback** to the launcher when the entered address fails: intentional (the owner asked for that JupyterLab); the message says so and *Forget* restores the default.

## Migration Plan

None (no stored data, no cloud change). After merge: no owner step beyond using the new field; the dev function does not change.

## Open Questions (deferrable)

- Whether to also accept `http://localhost:PORT/?token=` (no `/lab`) pasted from the terminal: already accepted (base is `/`).
