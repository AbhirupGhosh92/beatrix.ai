## Why

The owner already runs their own JupyterLab, on another port of the same machine, and does not want to start one with `npm run jupyterlab`. They want the site to connect to that JupyterLab by the exact URL (with its token) that they enter.

Fixes #156.

## What Changes

- **The owner enters the JupyterLab address.** On a local run of the site, the notebook pages offer a field where the owner pastes the exact JupyterLab URL, including its token (for example `http://localhost:9000/lab?token=...`). The site uses it for push, status and pull, and for the "Open in JupyterLab" link.
- **Same machine only.** The address must point to this machine (`localhost`, `127.0.0.1` or `[::1]`, any port). Other hosts are refused, so the site's server cannot be made to call arbitrary addresses.
- **The token stays local.** It is never stored in the cloud, never sent to any host except that local JupyterLab, and never shown in logs or messages. Where it is kept locally is the Architect's design (see Constraints).
- **The launcher becomes optional.** `npm run jupyterlab` and its connection file still work as the default when no address is entered; an entered address takes precedence.
- All other behavior is unchanged: guards (local run only, `notebook:write`, loopback host, same-origin), no code execution by the site, sync, rejected-save handling.

## Constraints for the design

- Owner decisions: JupyterLab runs on this machine on another port; the owner types the exact URL with token; no remote or LAN hosts.
- Escalate to the PO, do not decide: storing the token anywhere beyond the browser's own local storage or the single request, any server-side persistence of the token, any non-loopback host, any new cloud resource, function or secret.
- Reject or sanitise addresses with credentials in the userinfo, paths that are not a JupyterLab path, and redirects (the first version already refuses redirects).

## Capabilities

### New Capabilities
- none

### Modified Capabilities
- `notebooks`: the hand-off can use a JupyterLab address entered by the owner.

## Impact

- Hand-off routes and client, `JupyterPanel`, `docs/JUPYTERLAB.md`, `CLAUDE.md`, contract scripts. No cloud change, no new function, no stored data.

## Out of scope

- Remote or LAN JupyterLab, JupyterHub, multi-user setups, storing the token server-side, running JupyterLab from the site.
