## ADDED Requirements

### Requirement: JupyterLab address entered by the owner
On a local run of the site, a user holding `notebook:write` SHALL be able to enter the exact address of their own running JupyterLab, including its token, and the site SHALL use it for opening notebooks in JupyterLab and syncing them back. An entered address SHALL take precedence over a JupyterLab started by the launcher. The address SHALL point to this machine only (`localhost`, `127.0.0.1` or `[::1]`, any port); any other host SHALL be refused.

#### Scenario: Connect to my JupyterLab
- **WHEN** an author enters the address and token of their JupyterLab running on another local port
- **THEN** opening a notebook in JupyterLab and saving it there syncs with the site notebook the same way as with the launcher

#### Scenario: Other host refused
- **WHEN** an author enters an address whose host is not this machine
- **THEN** it is refused with a message and nothing is stored or requested

#### Scenario: Deployed environment
- **WHEN** an author uses the notebook pages on dev or prod
- **THEN** no address field is shown and no request using an address is accepted

### Requirement: The JupyterLab token stays local
The token in an entered address SHALL NOT be stored in the cloud, SHALL be sent only to that local JupyterLab, and SHALL NOT appear in any log, error message or response.

#### Scenario: Wrong token or JupyterLab not running
- **WHEN** the entered address does not answer or rejects the token
- **THEN** the site says it cannot reach that JupyterLab, keeps the notebook unchanged and never shows the token
