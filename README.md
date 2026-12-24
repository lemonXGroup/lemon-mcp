# LemonMCP

[中文文档](./README.zh-CN.md)

LemonMCP is a local [Model Context Protocol](https://modelcontextprotocol.io/)
server for [Lemon for iOS](https://github.com/lemonXGroup/lemonAllinOne). It
lets an AI client such as Cursor, Claude Desktop, Codex, or another MCP
consumer inspect and control a Lemon-enabled iPhone through the local
WebControl API.

LemonMCP runs on the developer's Mac and communicates over stdio with the AI
client. It does not open a public HTTP server on the Mac. It discovers the
Lemon device over Bonjour/mDNS and sends authenticated HTTP requests to the
device's WebControl service.

## Fast installation with an AI assistant

If your AI client has permission to use the local terminal, copy the prompt
below. It asks the AI to check the environment, clone or update LemonMCP, build
it, and create the MCP configuration for the client it detects.

```text
Install and configure LemonMCP on this computer.

Repository: https://github.com/lemonXGroup/lemon-mcp.git
Default install directory: ~/lemon-mcp

Follow these requirements exactly:
1. Check git and Node.js first. Node.js must be version 20 or newer. If it is
   not, tell me which version is needed; do not use sudo or modify the system
   Node.js installation.
2. Clone the repository if ~/lemon-mcp does not exist. For an existing install,
   use node scripts/update.mjs when that file is available. For older installs
   without the script, check for uncommitted changes and use git pull --ff-only
   only on a clean worktree. Never overwrite, reset, or force-update local work.
3. For a fresh clone or the older-install fallback, run npm ci and npm test in
   the project directory; npm test also builds the server. The dedicated update
   script already installs dependencies and runs these checks. Report the result.
4. Identify the MCP client I use and its configuration file. Only edit the
   clearly matching MCP configuration, make a local backup first, and preserve
   every other configured server.
5. Add a stdio server named LemonMCP. Use command node and the absolute entry
   point <absolute-project-path>/build/index.js.
6. Do not ask me to send a WebControl token in chat. Never print, upload, or
   commit it. If a token is required, put a placeholder in the local config and
   tell me to replace it locally:
   LEMON_WEB_CONTROL_TOKEN=fill-this-in-locally
7. If Bonjour is unavailable, show optional local settings for
   LEMON_TARGET_HOST and LEMON_TARGET_PORT. Do not guess or change the device
   address by default.
8. Do not start a long-running LemonMCP process. Do not invoke traffic/log
   clearing, DNS writes, Replay, Rewrite, Module, or any other consequential
   MCP operation. Tell me which client must be restarted or reloaded.
9. Report the install directory, build result, test result, edited config file,
   backup location, and any token or restart steps I must complete locally.
```

An AI assistant cannot grant itself local permissions. If it cannot edit client
files, let it run the install and build commands, then copy the generated JSON
snippet into the client configuration manually. This flow does not require
GitHub Actions, Docker, or a global npm installation.

## Version checks and local updates

The running server reads its version from `package.json` at startup. Use
`get_mcp_info` to inspect that process version and `check_mcp_update` to compare
it with the official static [version.json](https://raw.githubusercontent.com/lemonXGroup/lemon-mcp/main/version.json).
These tools do not require a connected iPhone. The version file is published
alongside the source; no GitHub Release or npm publication is required.

After MCP initialization, the server checks for updates in the background with
a short timeout and caches successful checks for about 24 hours. A failed check
does not prevent device operations and does not mean the installation is current.
Use `check_mcp_update({force:true})` to request a fresh check. Set
`LEMON_MCP_UPDATE_CHECK=0` in the MCP process environment to disable automatic
checks; manual checks remain available.

In a standalone clone of the official repository, run:

```bash
npm run update:check
npm run update
```

The first command checks the official Git remote without installing an update.
The second requires a clean `main` worktree, fetches the official branch,
accepts only a fast-forward, installs locked dependencies, and runs `npm test`
(including the build and tool-reference check). It does not change MCP client
configuration or restart a running server. After success, reload the MCP server
in your client and use `get_mcp_info` to confirm the new process version. A
process that was already running keeps its original version until restarted.
If dependency installation or tests fail, the checkout may already be updated;
resolve the reported error and rerun the updater successfully before restarting.
The script preserves local changes by refusing dirty or diverged installations.

Older installations do not yet contain the updater. Bootstrap it once from a
clean official clone, then use the dedicated script for later updates:

```bash
git pull --ff-only
npm ci
npm test
```

A newer MCP version is an update notice, not proof of iPhone compatibility.
Continue checking the device capability endpoints for the operation being used.

## User manual and AI usage

Start with the [complete bilingual manual collection](docs/README.md), then the
[AI first-use guide](docs/AI_GUIDE.md) and [compatibility reference](docs/reference/compatibility.md).
The collection contains 16 chapters in both languages, complete tool schemas,
Rewrite CRUD/action details, and a source-checked script API.

For online AI reading, provide
[llms.txt](https://raw.githubusercontent.com/lemonXGroup/lemon-mcp/main/llms.txt).
The current server does not automatically load these documents into a client.
Check the compatibility reference for device requirements and the scope of each tool.

## Use a Skill without installing MCP

The repository also includes a [Lemon Skill](skills/lemon/SKILL.md) for AI clients
that cannot install MCP. It covers capture, HTTP/WebSocket queries, Rewrite
rules and JavaScript, scheduled tasks, Replay/Workspace, DNS Hosts, modules,
files, logs and database diagnostics, and routes other App settings to the
complete manual.

Install the **entire skills/lemon folder** in the skill directory supported by
your AI client, keeping SKILL.md, references/, scripts/ and agents/ together.
No npm build is required for the Skill. Its optional direct HTTP helper needs
Python 3.10+ with only the standard library. No global installation is performed
by cloning this repository.

For a client without Skill installation, ask it to read the
[public SKILL.md](https://raw.githubusercontent.com/lemonXGroup/lemon-mcp/main/skills/lemon/SKILL.md)
and follow its linked references. Clients with only online reading can explain
and generate steps; direct control needs a local execution environment that can
reach the iPhone's LAN.

Suggested first prompt after installation:

~~~text
Use the lemon Skill to help me with Lemon. First guide me to put the computer
and iPhone on a reachable LAN, enable Lemon's Remote Controller and wait for
Listening. Use the actual address shown on my phone. Let me provide the current
token through local secure input, not chat. Check authenticated device status,
then carry out my specific task using the documented API and verify the result.
~~~

The [connection reference](skills/lemon/references/connection.md) explains protected
environment injection, an existing private token file, and --prompt-token for
hidden input in a user-operated terminal. A client must actually support secure
input to show a password dialog; the Skill does not add a universal GUI dialog.
See the [direct HTTP contract](skills/lemon/references/http-api.md) for exact
payloads: MCP tool arguments and raw HTTP JSON are not interchangeable.
New public Skill URLs work after these files are pushed to main.

## What it provides

The [generated tool inventory](docs/reference/tools.md) lists the current tools
and resources. Tool schemas exposed to the MCP client are the runtime source
of truth; the following list is a capability map for humans and AI agents.

### Device and embedded web page

- `toggle_vpn`: request VPN/PacketTunnel start or stop.
- `open_web_page`: open an HTTP or HTTPS URL in Lemon's embedded WKWebView. Optional `observe_readiness` observes the fixed `window.__LEMON_E2E_READY__` boolean and bounded error counts.
- `get_web_page_status`: read the result for the returned `navigation_id`, including navigation state, readiness, resource/script error counts and build identity; no page content or arbitrary JavaScript is exposed.
- `close_web_page`, `refresh_web_page`, `go_back_web_page`,
  `go_forward_web_page`: control the current embedded page.

### Scheduled JavaScript tasks

- `list_scheduled_tasks`, `get_scheduled_task`:
  inspect locally stored tasks.
- `get_scheduled_task_runtime_status`: inspect PacketTunnel scheduler state.
- `create_scheduled_task`, `update_scheduled_task`:
  create or update Cron or fixed-interval tasks.
- `set_scheduled_task_enabled`, `delete_scheduled_task`:
  change task state or remove a task.

Tasks support a single ESM file or a validated ESM package. Scheduled packages
must export `onSchedule(input)` from their manifest entry. Fixed intervals are
limited to `250..86400000` milliseconds by the MCP schema.

### Traffic, logs, files, and database

- `clear_captured_traffic`: remove captured HTTP records and body files.
- `fetch_system_logs`, `clear_system_logs`: read or clear the Lemon core log.
- `search_traffic_previews`: find request summaries by keyword or host.
- `get_captured_request`: read a complete request/response and body metadata.
- `fetch_binary_payload`: fetch a referenced request or response body.
- `list_device_files`: enumerate an existing directory on the operated iPhone.
- `select_mock_file`: validate and select/import a phone App Group file for a Mock action.
- `create_mock_file`: create a new phone Mock text file, including an empty file.
- `fetch_device_file`: read a non-database App Group file.

See [phone files and Mock workflows](docs/reference/device-files.md) for the 2 MiB limit, capability gate, safe editing, and rule-reference steps.
- `execute_raw_sql`: run a diagnostic query against Lemon's SQLite database.

Use `search_traffic_previews` for discovery and `get_captured_request` for
authoritative request details. Binary or unsafe text bodies are returned in a
lossless, bounded representation instead of being decoded as arbitrary text.

### Device target and DNS Hosts

- `set_lemon_target_ip`, `get_lemon_target_ip`: inspect or override the active
  WebControl host and port.
- `list_host_mappings`: list native DNS Host mappings.
- `upsert_host_mapping`: create or update a mapping or block rule.
- `delete_host_mapping`: remove a mapping by UUID.

### HTTP Replay

- `list_replay_items`, `get_replay_item`: inspect saved requests.
- `create_replay_item`, `update_replay_item`: save or edit a request.
- `delete_replay_item`: remove a saved request.
- `execute_replay_item`: execute a saved request.
- `execute_replay_request`: execute a one-shot request without saving it.

Replay execution sends a real request. Verify the target, credentials, headers,
body, and expected side effects before using it.

### Rewrite script packages

- `list_rewrite_scripts`, `get_rewrite_script_package`:
  inspect active or historical packages.
- `list_rewrite_script_revisions`: inspect immutable revisions.
- `validate_rewrite_script_package`: validate without persisting.
- `upsert_rewrite_script`: create a package or publish a new revision.
- `rollback_rewrite_script`: switch the active revision.
- `get_rewrite_runtime_status`: inspect JavaScript runtime state and limits.
- `get_rewrite_debug_events`, `clear_rewrite_debug_events`:
  read or clear structured debug events.
- `reload_rewrite_runtime`: request a runtime reload.
- `delete_rewrite_script`: remove a package and its revisions.

The complete package form contains a manifest and allowlisted ESM modules.
`upsert_rewrite_script` also accepts a one-file `content` shorthand, which is
converted to a restricted `main.js` package. Use
`validate_rewrite_script_package` before publishing and verify both persistence
and runtime status afterwards.

### Remote Rewrite sources

- `prepare_remote_rewrite_script`, `create_remote_rewrite_script`: preflight and install.
- `get_remote_rewrite_script`, `configure_remote_rewrite_script`: inspect and edit source configuration.
- `refresh_remote_rewrite_script`, `copy_remote_rewrite_script`: update or create an independent local snapshot.

Read the [remote script lifecycle](docs/reference/remote-scripts.md) before using these tools.

### Rewrite rules

- `list_rewrite_rules`: list policies, MatchGroups, and actions.
- `upsert_rewrite_rule`: create or update a rule using `rule_json` and
  `groups_json`.
- `delete_rewrite_rule`: remove a rule by its exact `id_text` string or safe positive integer.

For updates, copy `id_text` into `rule.id` and omit read-only fields. Unsafe JavaScript numeric ids are rejected; see [exact policy identifiers](docs/reference/rewrite-rules.md#exact-policy-identifiers).
- `get_rewrite_schema`: return the current rule, action, and package schema.

Before binding HTTP script bytes, check `get_rewrite_schema`. For an action that travels with its rule, require `http_script_binary_body` and `http_script_scoped_mime` v1. Set `phase="body"`, `body_mode="bytes_scoped"` and `body_mime_types=["application/octet-stream"]` inside the action’s JSON config. Each request or response action uses its own exact list. Importing it leaves device settings unchanged. To inherit `rewrite.js_binary_mime_types`, use `body_mode="bytes"` without a list. Omit both fields for text. Read `bodyBytes` and return `{ body: { bytes } }` to replace the decoded body. If support cannot be verified, only disabling an existing byte rule is available.

Conditions inside one MatchGroup use AND. Matching groups use OR. The exact
accepted fields and action values are returned by `get_rewrite_schema` and
should be read before generating a rule.

Default conditions support `host`, `path`, `query`, and `method`. Query matches
the raw query string without `?`, preserving encoding, case, and parameter order.
The four non-regex Host operators accept `*` and `?`; `eq *.example.com`
includes the root domain and every subdomain. Prefix/suffix/contains retain
their string-position semantics. The tool checks device Host wildcard support
before saving; disabling an existing policy remains available on older devices.
Without request-target actions, wildcard shares use portable schema 5 and backups use version 6. See the
[matching reference](docs/reference/rewrite-rules.md#matching) for examples,
capability requirements, and compatibility details.

Request target actions use distinct identifiers: `redirect` returns an actual HTTP
3xx response (default 307), `url_rewrite` changes the upstream URL internally,
and `query_mod` edits query entries in order. Existing `redirect` data uses the
new HTTP redirect behavior directly; omitted status/query policy defaults to
307/auto. Target actions take precedence in format selection: portable/DRM
schema 6 and backup/recovery 7. Read the [request-target contract](docs/reference/request-target.md)
and check device `request_target_rewrite` version 1 before use.

### UI Modules

- `list_modules`, `get_module_package`: inspect installed modules and package
  revisions.
- `list_module_revisions`: inspect immutable revisions.
- `validate_module_package`: validate a package without installing it.
- `upsert_module`: install a module or publish a new revision.
- `rollback_module`: activate a historical revision.
- `toggle_module`: enable or disable a module.
- `delete_module`: remove a module and all revisions.
- `get_module_runtime_status`: inspect active workers and runtime limits.
- `reload_module_runtime`: release one worker or reload all workers.

The following compatibility aliases are retained for early clients:
`inspect_module`, `install_module`, and `set_module_enabled`. New integrations
should use the canonical module tools above.

### MCP resources

- `lemonmcp://env/hardware_status`: a point-in-time device, memory, VPN,
  MITM, and CA certificate status snapshot.
- `lemonmcp://database/schema`: the current Lemon SQLite table and column
  descriptions for accurate diagnostic SQL.

Resources are read-only context. They do not replace a later status check or
the detailed response from a tool call.

## Requirements

- macOS with Node.js 20 or newer.
- Lemon for iOS running on a real iPhone with WebControl enabled.
- The Mac and iPhone on a reachable local network, or a connection that
  supports the advertised Bonjour service.
- The current WebControl access token for authenticated device operations.

Lemon advertises `_lemon._tcp` through Bonjour. The default fallback target is
`stack.local:9999`. Set `LEMON_TARGET_HOST` and `LEMON_TARGET_PORT` when a
different fallback address is needed. Bonjour discovery still takes priority.

## Install and build

```sh
npm ci
npm run build
```

Run the server directly with:

```sh
export LEMON_WEB_CONTROL_TOKEN='TOKEN_FROM_LEMON_REMOTE_CONTROLLER'
npm start
```

The token is read from the environment and sent only as the
`X-Lemon-WebControl-Token` request header. Do not commit it, put it in an MCP
configuration shared with others, or include it in issue reports.

## Configure an MCP client

Use the absolute path to the built entry point. The exact configuration file
depends on the MCP client:

```json
{
  "mcpServers": {
    "LemonMCP": {
      "command": "node",
      "args": [
        "/absolute/path/to/lemonMCP/build/index.js"
      ],
      "env": {
        "LEMON_WEB_CONTROL_TOKEN": "TOKEN_FROM_LEMON_REMOTE_CONTROLLER"
      }
    }
  }
}
```

For a non-Bonjour fallback target, add `LEMON_TARGET_HOST` and
`LEMON_TARGET_PORT` to the same `env` object. The MCP process starts its device
discovery only after the stdio handshake completes. Successful WebControl
calls send a session-scoped activity ping, and transport shutdown attempts to
clear that session on the iOS side.

## Safety model

LemonMCP can change device state and can send real network requests. Treat the
following as explicitly consequential operations: VPN start/stop, traffic or
log clearing, raw SQL, DNS writes, Replay execution, Rewrite publication or
deletion, and Module installation or deletion.

An AI client should explain the target and expected effect before performing a
destructive or external operation, then verify three separate outcomes where
applicable:

1. WebControl accepted the request.
2. The new state is persisted and can be read back.
3. The iOS runtime loaded the state or a real request demonstrated the change.

Keep WebControl on a trusted network. Do not expose its port to the public
Internet, and do not put credentials, cookies, authorization headers, private
data, or production secrets in scripts, Rewrite rules, Replay items, logs, or
Markdown examples.

## Development

```sh
npm ci
npm test
```

The public project includes deterministic unit tests for the API client,
Bonjour target selection, byte handling, captured requests, file formatting,
traffic search, and Rewrite package validation. Real-device E2E fixtures are
kept in the main Lemon repository because they require a controlled iOS
device, a private test backend, and repository-specific cleanup tooling.

## Maintainer publishing

Prepare a candidate from this repository's root:

```bash
node scripts/release.mjs --version 1.1.0 --message "Describe the user-visible changes"
```

The script updates this checkout's `package.json`, lockfile and static
`version.json`, regenerates tool documentation, installs dependencies and runs
tests. Review the resulting public changes, then publish the candidate:

```bash
node scripts/release.mjs --publish
```

Publishing commits and pushes this repository's reviewed changes to its official
`origin/main`, then verifies the remote commit and static version file. A changed
publication requires a version greater than the remote version. The default
command prepares and validates without committing or pushing. All release files
and commands live in this standalone repository; a parent Lemon checkout is not
required. In the Lemon workspace, `update_pub_lemon_mcp.sh` is a convenience
launcher for this same script.

## Relationship to the Lemon repository

This is the independent [lemonXGroup/lemon-mcp](https://github.com/lemonXGroup/lemon-mcp) repository. It has its own Git history and origin, including when checked out inside the Lemon workspace at public_projects/lemonMCP. Commit and push changes from this repository's root.

This repository is the source of the LemonMCP program, package version, update scripts, tests, and user documentation. Maintain those files here. Publishing uses this checkout directly and does not copy source from another directory.

The iOS WebControl contract remains owned by the Lemon app. When that contract changes, update MCP tool schemas and documentation here, run this project's unit tests, and perform the relevant real-device compatibility checks in the main Lemon repository.


