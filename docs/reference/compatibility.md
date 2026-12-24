# Capability and compatibility boundaries

Distribution source reviewed on 2026-12-12: version 1.1.0 is maintained and released directly from this independent public repository. No source synchronization from a sibling project is part of publishing. The App/device contracts retain their dated 2026-11 reviews below; this distribution review does not establish new physical-device acceptance. [Manual](../README.md) · [AI guide](../AI_GUIDE.md)

## App support and the public MCP surface

| Capability | Current App / WebControl | This public MCP snapshot |
| --- | --- | --- |
| VPN start/stop, traffic summaries and exact detail, bodies, logs | Implemented | Tools available |
| DNS Hosts, one-request Replay, scheduled task CRUD | Implemented | Tools available |
| HTTP byte scripts with device inheritance | Requires `http_script_binary_body` v1, portable schema 7, recovery schema 8 | `get_rewrite_schema` checks support and `upsert_rewrite_rule` validates the [binding](rewrite-rules.md#http-script-bytes). Device MIME settings remain local. |
| HTTP byte scripts with custom types | Requires the byte capability and `http_script_scoped_mime` v1, portable schema 8, recovery schema 9 | Use `bytes_scoped` with `body_mime_types`. A shared copy carries its own list per action. |
| Local ESM revisions and remote script lifecycle | Implemented | Tools available |
| UI Module package and lifecycle management | Implemented | Tools available; this does not expose every Module host capability as a standalone MCP tool |
| Query conditions | Raw query field with five existing operators; AND with host/path/method | Forwarded unchanged; documented by get_rewrite_schema; no portable version bump, older clients reject query |
| Host wildcards | Four non-regex operators, leading *. includes root and all subdomains; portable 5 / backup 6 | get_rewrite_schema documents the semantics; upsert checks the complete host_wildcards capability before saving, except disabling an existing policy |
| URL expression matching | Implemented; inactive host/path/query/method conditions are retained | groups_json forwards the fields and get_rewrite_schema documents them |
| JSON Path body edits | Implemented | groups_json can forward them; consult the rule reference |
| multipart request fields | Implemented; advertises multipart_request_body | Payload can be forwarded; upsert checks the device capability before writing multipart actions |
| WebSocket message/frame query | GET /api/websocket/records and /detail | list_websocket_records and get_websocket_record are registered; inspect capture state and gaps |
| WebSocket rewrite scope and onWebSocketMessage | Implemented | Generic rule/package payloads and local schema guidance support WS phases; remote required_handlers accepts onWebSocketMessage |
| Replay Workspace suites and run history/results | Implemented | No dedicated suite/run tools |
| Scheduled task execution history | GET /api/scripts/scheduled/runs | No dedicated MCP tool |
| Phone directory listing | GET /api/files: one App Group directory | list_device_files: metadata only; offset/limit slice MCP output after device enumeration |
| Select/create Mock files | POST /api/rewrite/mock-files/import and /api/rewrite/mock-files; mock_files capability version 1 | select_mock_file selects a phone App Group path; create_mock_file creates a new phone text file; UTF-8 maximum 2 MiB; no computer-file upload or system picker |
| Exact policy identifiers | GET /api/rewrite adds id_text; updated parser accepts strict positive Int64 string rule.id; legacy numeric id remains | list documents id_text; upsert/delete accept exact decimal strings or safe positive integers, reject unsafe numbers; safe numeric updates retain numeric wire type for older phones |
| Rewrite capability discovery | GET /api/rewrite/capabilities | No standalone MCP tool; get_rewrite_schema checks request-target, HTTP script byte and per-action MIME support. Upsert also checks host wildcards and multipart support when needed. |
| Global Rewrite, JS, MITM, or capture policy settings | App-managed | No general MCP settings write API |
| First-use connection wizard and token dialog | Not part of current MCP implementation | Not implemented; environment token only |
| Documentation resources, MCP prompts, server instructions | Not registered in current server | These files are available locally and through GitHub; clients must be directed to read them |

The current public source registers **77 tools and 2 resources**, including version diagnostics, bounded body reads, tunnel memory diagnostics and WebSocket reads. See the [generated inventory](tools.md) and inspect the installed runtime rather than inferring its surface from a README version string.

Host wildcard support requires host_wildcards.supported=true, version>=1, root_domain=true and all four operators from GET /api/rewrite/capabilities. A missing flag, partial declaration or failed capability read blocks the public MCP write; an existing policy can still be disabled with its actual id and enabled=false. A successful JSON parse on an old device does not establish wildcard semantics.

## Protocol-specific boundaries

Current source includes HTTP/1, HTTP/2, and an HTTP/3 path sharing Rewrite processing. This is not a promise that every request or body is eligible for modification. TLS trust, capture routing, MIME policy, buffering, size limits, and available runtime budgets still apply.

WebSocket rewriting applies to completed messages after HTTP/1 Upgrade, with scopes websocket_client and websocket_server. The capability endpoint explicitly advertises h1_upgrade=true, extended_connect_h2=false, and extended_connect_h3=false. HTTP/3 support does not imply WebSocket over HTTP/3 support. Respect capture_state, capture_reason, and recorded gaps; saved content may be incomplete.

For multipart, discover the device capability before use. A 404, missing field, or supported=false means this feature needs a device upgrade. Supported operations are set/replace/delete/append for ordinary request fields, with file parts preserved; compressed requests, multipart responses, nested multipart, file mutation, and large streaming edits are outside this feature.

Default HTTP body scripts return `body.text`. HTTP byte actions may return exactly one of `body.bytes`, `body.base64` and `body.text`. WebSocket retains `body.text` and `body.base64`. Only WebSocket may return `drop`, `injectBefore` or `injectAfter`.

## Authentication

The access token is a six-digit caller credential, including possible leading zeroes. It is distinct from the device's product license. Authenticated endpoints require a valid token, and entitlement-gated operations additionally need the relevant device capability. A successful public status probe is not an authenticated preflight.

A secure dialog is a proposed enhancement, not current behavior. MCP form elicitation must not request access tokens; a future implementation must use an appropriate local secure input flow or URL mode, with capability checks and local configuration fallback. See the [official elicitation specification](https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation).

## Evidence limits

The 2026-12-24 per-action MIME changes are local source updates. Registered-tool tests use simulated API responses. They establish client-side validation and payload preservation only. Check installed tool and device capabilities before use.

The 2026-12-12 distribution note updates current public repository ownership and tool metadata. Historical test counts, source hashes and Stack observations below remain scoped to their original dates; this note does not rerun or broaden that device evidence.

The 2026-11-12 phone-file/identifier sync passes 53 public MCP tests (12 phone-file and 7 identifier tests) and regenerates the 70-tool reference. Stack also passes 47 signed tests and focused fresh-MCP phone API/persistence checks for empty/2 MiB files, path selection, exact id_text updates/deletion, cleanup and unchanged existing data. These phone checks do not exercise UI selection or actual rewritten network traffic, and do not publish the repository. New Mock file writes fail closed when the phone does not advertise mock_files version 1 and the requested operation.

The 2026-11-10 matching sync built and ran 34 deterministic tests (including five subtests) in a clean standalone copy on Node.js 24.1.0; the Skill's 13 loopback HTTP tests and format validation also passed. These checks did not perform a new physical-device run, prove the Node.js 20 minimum in a runtime matrix, publish GitHub content, or deploy an App/backend change. Other capability rows retain their earlier source review. See the [evidence record](../verification.md) for the two App commits and exact scope.

## Optional Skill without MCP

The [Lemon Skill](../../skills/lemon/SKILL.md) provides source-checked direct HTTP routes and a Python standard-library helper. It can use direct App HTTP routes beyond the current MCP tool surface, including scheduled run history and Replay Workspace. It does not change the registered MCP tools. The local terminal helper supports hidden token input; the MCP server still uses its environment token and has no token dialog. A Skill cannot make a cloud-only client reach a private phone LAN.

## Request-target actions (2026-11-13)

Updated sources expose native url_rewrite, query_mod and redirect, with request_target_rewrite version 1 device gating. This is a source capability and does not establish online publication or installed device support. Portable/DRM schema6 and backup7 are required. redirect now means an actual local HTTP 3xx response. Existing target-only redirect data uses status 307 and Query auto without migration; internal changes use url_rewrite. Request-header JS url/queryPolicy selects an internal target. See [request-target contract](request-target.md).
