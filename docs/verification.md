# 文档来源与验证范围 / Documentation evidence

核对日期 / Checked: **2026-12-24（HTTP 字节脚本增量）**、**2026-11-12（手机模拟文件增量）**、**2026-11-10（Rewrite 匹配增量）**；其余内容沿用 **2026-11-07** 核对范围。 [手册合集 / Manual collection](README.md) · [机器可读来源清单 / Manifest](manifest.json)

本合集以当前实现为准，但各部分的验证深度不同。不能把收录了全部用户手册理解为每个页面、按钮、平台和运行路径都已逐项验收。下表明确区分源码核对、迁移整理和运行证据。

This collection follows the implementation, with explicitly different evidence levels. A complete collection of chapters does not mean every UI step, platform, or runtime path has been exercised.

| 内容 / Content | 来源与核对方式 / Evidence | 本次未覆盖 / Limits |
| --- | --- | --- |
| tools.md / tools.schema.json | 历史核对时从 src/tools.ts 实际注册项生成，70 tools，最新工具数见 HTTP 字节脚本增量；逐项 JSON schema 与构建产物注册结果完全一致 | 不是所有工具的设备 E2E；schema 的存在不证明底层设备能力可用 |
| AI_GUIDE 中英文 | 核对 index.ts、discovery.ts、apiClient.ts、resources.ts 与 App 认证路由；明确局域网、Listening、口令、重启及失败判定 | 当前没有连接向导、安全弹窗、文档 resources/prompts；指南不会自动加载 |
| reference/script-api 中英文 | 按 App 默认模板、公共 API catalog、QuickJS 引擎、FFI、scheduler 与协议处理源码重写，区分同步/异步、HTTP/WS/定时契约 | HTTP 字节脚本的真机验证范围见下方 1.3.0 和 1.2.0 记录，其他示例仅做语法和结构检查 |
| reference/rewrite-rules.md | 核对 App WebControl 输入约束、核心加载/动作模型、Query、Host 通配、表达式、JSON Path、multipart 与 WS 能力 | 仅下方逐项记录的场景已验证保存、运行时接纳或实际流量改写 |
| reference/remote-scripts.md | 核对公开工具和 App 普通远程脚本 prepare/create/configure/refresh/copy 链路 | 未进行本次远程下载、设备写入或自动更新验收 |
| reference/compatibility.md | 对比公开与内部 MCP 源码、App 路由，列出已实现与尚未接入的能力 | 不是设备版本协商的替代品 |
| skills/lemon（入口、参考与 HTTP 助手） | 核对 App 当前 WebControl 路由、认证 Gate、Replay/定时任务/模块/上传模型；通过 13 项 loopback HTTP 测试及 Skill 格式验证 | 未连接手机；未验证全部 App 操作、系统权限或真机脚本效果；隐藏输入仅供可交互的本地终端 |
| manual/scripts 中英文 | 按当前模板和脚本 API 重新撰写 | 与上述脚本 API 相同的运行验证限制 |
| 其他 manual 章节 | 整理自已有双语用户手册，修正已发现的认证、旧脚本示例、重写动作、协议边界和独立链接问题 | 未逐页逐项审计所有 App UI、Module renderer、CLI 跨平台行为及全部文字；不能标为全量实现验收 |

The machine-readable manifest records adapted chapter origins, source hashes, and review scope. Source paths identify private App implementation provenance; readers do not need those files to use this public manual.

## 2026-12-24 动作 MIME · LemonMCP 1.3.0 / Per-action MIME

`get_rewrite_schema` 独立报告 `http_script_scoped_mime` v1。请求和响应动作可分别配置精确类型。接收者随规则导入，无需再确认 MIME。使用 `bytes` 继承设备名单时省略类型字段。示例见[脚本 API](reference/script-api.zh-CN.md#读写-http-二进制正文)。

The registered tools check both byte and action-specific MIME support. The [binding reference](reference/rewrite-rules.md#http-script-bytes) shows the config string, exact client version field and legacy disable-only path.

| 核对项 / Check | 证据 / Evidence |
| --- | --- |
| 本地候选 / Candidate | `npm test` passed 154 tests on Node.js 24.1.0. The generated reference matched 77 tools and 2 resources. |
| 接口 / WebControl | Mocked device responses covered per-binding normalization, exact IDs, 64/65 entries, 128/129 byte types, disabled groups, old devices, mixed local actions, and toggle-only disable. |
| 双语示例 / Examples | Both manuals and both API guides ran as Node ESM. With input `4C 01 00 FF 80`, request output was `00 FF 80` and response output was `4C 02 00 FF 80`. The capability and action JSON examples parsed successfully. |

**真机验证**。本地构建的 1.3.0 通过 `get_rewrite_schema` 检查能力，用 `upsert_rewrite_script` 和 `upsert_rewrite_rule` 写入临时脚本和规则。设备全局 `js_binary_mime_types` 始终为空。请求和响应的 `bytes_scoped` 清单分别规范化、去重后都只包含 `application/octet-stream` 和 `application/x-protobuf`。WebControl 拒绝了未声明版本的旧式 PUT，回读确认两个动作均保留原模式。

手机侧 HTTP/1.1 和 HTTP/2 各 10 次，均转发至本地 HTTP/1.1 原站。每组 9 次双向改写、1 次未列入的 `application/msgpack` 原样透传。覆盖含参数的 Content-Type、`body.bytes`、`body.base64` 以及 5 B、1 KiB、64 KiB、256 KiB 正文。原站收到的 20 个请求和 WKWebView 读到的 20 个响应均逐字节符合预期。临时脚本和规则已删除，VPN 恢复原状态。本轮未验证线上分享码或真机 HTTP/3。

**Physical iPhone check.** The local 1.3.0 tools created temporary bindings with an empty device MIME list. Both directions retained the two normalized types after WebControl rejected a legacy PUT without a capability version. Each client protocol (HTTP/1.1 and HTTP/2) exercised nine rewrites and one unchanged MsgPack exchange against a local HTTP/1.1 origin. Cases covered a parameterized Content-Type, byte and Base64 output, and payloads of 5 B, 1 KiB, 64 KiB and 256 KiB. All 20 requests at the origin and all 20 WKWebView responses matched byte for byte. Cleanup removed the test script and rule and restored the VPN state. Online share codes and on-device HTTP/3 were outside this check.

## 2026-12-24 HTTP 字节脚本 · LemonMCP 1.2.0 / HTTP byte actions

本次增加 HTTP 请求或响应正文的显式字节绑定。使用 `get_rewrite_schema` 检查 `http_script_binary_body` 第 1 版。`upsert_rewrite_rule` 验证每个动作，保留 `phase`、`body_mode` 和 `script_id`。旧设备或能力未知时，只允许停用已有规则，并在回执中标出 `enabled_only`。新端仍可完整编辑已停用规则。设备的精确 MIME 名单单独管理。详见[脚本 API](reference/script-api.zh-CN.md#读写-http-二进制正文)和[动作格式](reference/rewrite-rules.md#http-script-bytes)。

LemonMCP 1.2.0 checks the device capability for HTTP byte actions and preserves the mode on save. Devices without verified support can disable an existing byte policy without changing its stored bindings. The updated MCP tools were also exercised against a signed iPhone build.

| 核对项 / Check | 证据 / Evidence |
| --- | --- |
| 构建与工具参考 | `npm test` 通过 141 项测试，`npm run docs:check` 确认 77 个工具、2 个资源的参考与本地注册一致。 |
| 客户端接口 | 使用已注册工具和模拟设备 API 核对双向新建、更新、旧端拒绝、能力缺失、启停、禁用分组、非法模式和远程脚本绑定。 |
| 文档与样例 | 独立仓双语使用手册及脚本 API 的 ESM 示例均在 Node.js 24.1.0 执行。对输入 `4C 01 00 FF 80`，请求输出 `00 FF 80`，响应输出 `4C 02 00 FF 80`。核对设备能力与动作配置示例 JSON。 |
| 真机收发 | 使用本地新构建中注册的 MCP 工具访问已签名 iPhone 版本。查询设备能力，保存临时双向脚本动作并回读。手机 HTTP/1.1 和 HTTP/2 各 63 项符合预期，包括 1、64、256 KiB 每档 20 次，以及 5 字节的视图、Base64 与未许可透传对照。 |
| 范围 | 保持手机二进制许可名单为空。允许的 `text/plain` 携带非 UTF-8 字节，未许可的 `application/octet-stream` 原样透传。临时规则、脚本与 Hosts 已清理，VPN 恢复原状态。未验证手机 H3 或全部 UI。 |

For each client protocol, the local origin checked every byte of 62 rewritten requests and one unchanged request. The embedded browser checked the corresponding responses using ArrayBuffer. HTTP/1.1 and HTTP/2 describe the phone-side requests. The controlled upstream used HTTP/1.1. The positive tests carried non-UTF-8 data under an allowed `text/plain` type. The device's empty binary allowlist kept `application/octet-stream` unchanged. These checks do not establish an on-device size guarantee or HTTP/3 acceptance.

## 2026-11-12 手机模拟文件 / Phone Mock file tools

公开与内部 MCP 同步新增 list_device_files、select_mock_file、create_mock_file，分别映射手机目录枚举、按手机 App Group 路径选择/复制导入及新建文本文件。公开当前 **70 tools / 2 resources**，内部 **72 tools / 2 resources**；没有新增电脑文件读取、局域网上传或系统 Files/iCloud picker 能力。完整工作流、2 MiB UTF-8 上限、config 字符串、编辑副本及未引用文件回收边界见[手机文件参考](reference/device-files.md)。

两套当前工作区在 Node.js **24.1.0** 上 TypeScript 构建通过：公开 **53/53** 项测试（含原有 5 项子测试），内部 **42/42** 项测试，内部 Rewrite E2E **32 cases** 合同静态校验通过。文件操作测试 **12/12** 覆盖目录返回、手机路径与元信息约束、选择/新建到 upsert 的真实注册工具组合、空新建和精确 2 MiB UTF-8 边界、异常 DTO、capability 拒绝写入、GET/POST 认证及重定向拒绝。追加 **7/7** 项 ID 测试验证 Int64 十进制字符串原样更新/删除、安全数字保留原 wire 类型、拒绝不安全数字/空值/布尔/小数/溢出/尾换行、只读 id_text 防误新建、字符串 ID 的已有规则禁用例外与应用层删除失败。

工具参考从实际 **70** 项公开注册与 Zod schema 生成并通过新鲜度检查。更新的 **13** 份 Markdown/txt 文档中，**139** 个相对链接和 **30** 个 JSON 示例静态校验通过（覆盖反引号及波浪线两类围栏）。

Stack 签名测试 **47 passed / 0 failures**：Mock WebService 14、Mock Store 9、Asset Reference 19、Web Payload 5；App codesign 验证通过。fresh public MCP **70 tools / 2 resources** 与 Stack 的手机 API / 持久化验收完成：空文件创建与禁用模拟规则保存、完整 **2 MiB** JSON 新建和手机路径选用、下载字节 SHA-256 一致、动作 config 只保留 **103 bytes** 文件引用、字符串 id_text 无损更新/删除、非法路径/超限文本/不安全 ID 拒绝，以及旧文件引用回收。验收前后保留 **14 policies / 15 groups / 25 actions**，既有规则 73–76 的动作类型与配置字节数未变；本轮临时资源已清理。

范围限定为手机文件准备、规则持久化、引用回收和精确 ID 合同；临时规则保持禁用，**没有执行 UI 点选或实际网络响应改写验收**，没有发布 GitHub 内容、上传 TestFlight、部署后端或执行 BOS 写入。原 2026-11-10 standalone-copy / Skill 结果保留为历史证据，没有在本轮重跑。

App-side provenance (private monorepo paths; public readers do not need these files): docs/2.0/build-test/2026-11-12-mcp-phone-mock-files.md; docs/pending/evidence/rewrite_mcp_device_files_2026-11-12/stack-mcp-smoke.json and stack-tests-final.json. The manifest records their source hashes. Focused phone API/persistence acceptance does not establish physical-device execution of every public MCP tool.

## 2026-11-10 匹配同步 / Matching synchronization

本次按 App 提交 `9ce70bd739139042a21fb8e9b64ffc31fa7b0126`（参数条件）和 `5438ebdfed3b6ff30c6e6d726e1f1375c07b114c`（Host 通配）同步公开项目：

- 默认字段补齐 `query`，说明原始参数串、编码与顺序、完整值边界正则、空参数及表达式模式下的非活动条件。
- 现有四种非正则 Host 操作符扩展 `*`、`?`；明确 `eq *.example.com` 包含根域和各级子域，以及前缀、后缀、包含的字符串位置语义。分享使用 portable 5，备份使用 6，非活动条件也参与版本判断。
- `upsert_rewrite_rule` 保存通配条件前读取设备 `host_wildcards` 声明；不完整、缺失或请求失败时拒绝写入，仍允许保留完整分组并停用已有规则。Query 与普通规则原样转发，不附加分享文档的版本外壳。
- 中英文 README、AI 指南、重写手册、规则参考、兼容性、Skill HTTP 参考与工作流同步。工具参考从实际注册项生成，`npm test` 同时检查其新鲜度；`npm run docs:generate` 和 `npm run docs:check` 可单独执行生成与核对。

公开 MCP 在无主仓库依赖的独立副本中构建通过，**34/34** 项确定性测试通过（含 5 项子测试，较原 23 项新增 11 项）；Skill 的 **13/13** 项 loopback HTTP 测试与 `skill-creator` 格式检查通过。新增测试验证参数原样传递、四种 Host 模式的能力检查、旧设备拒绝写入、非活动条件及停用例外。文档例子的静态校验不执行真实重写引擎。

This is a public MCP implementation/documentation sync with local mocked API evidence. It does not repeat the App commits' Stack acceptance, contact an iPhone, publish GitHub changes, or deploy a service. The public surface remains 67 tools / 2 resources; the documented WebSocket and multipart tool gaps remain separate work.

## 早期核对及增量修订 / Earlier review with updates

- App 模板实际是 **export async function**；同步 export function 也合法，宿主操作需要按其 Promise 契约 await。不是 async export function。
- WebSocket 消息重写针对 HTTP/1 Upgrade 后的消息。当前 MCP 提供两个 WebSocket 读取工具，远程脚本也可声明 `onWebSocketMessage`。
- 受支持的 HTTP 内容编码先经过有界解码。字节脚本收到解码后的正文。流式数据不进入完整正文处理。
- 默认 HTTP 正文使用 `body.text`，请求头阶段另支持 `url/queryPolicy`。显式 HTTP 字节模式接受 `body.bytes`、`body.base64` 或 `body.text`。消息丢弃与注入只用于 WebSocket。
- lemon:context.get() 返回执行环境元信息；当前流量位于处理函数参数 ctx.request / ctx.response / ctx.message。
- App/FFI 当前重写超时默认 30,000 ms；核心独立的 250/500 ms 不是 App 默认值。定时任务默认 10 秒，上限 60 秒。
- 受保护设备接口要求有效口令；环境变量缺失仍可启动进程不等于认证可选。产品权限与口令认证分别判断。
- body_replace 包括文本、正则、精确 JSON Path 和 multipart 字段语义，不能统一描述为替换整个正文。

## 2026-11-10 历史检查结果 / Historical checks

- 2026-11-10 在脱离主仓库依赖的独立副本中，Node.js **24.1.0** 的 TypeScript 构建和 **34/34** 确定性单元测试通过；未证明 Node.js 20 的最低运行版本矩阵。
- 工具文档 JSON schema 与实际注册结果一致；所有文档相对文件链接、JSON 示例及 JavaScript 示例另作静态检查。
- 在 **2026-11-10 历史轮次**中，没有启动设备抓包、修改设备规则、运行远程脚本、执行 Replay 或进行真机 UI 验收；这不描述上文 2026-11-12 的临时禁用规则 API / 持久化验收。
- GitHub/raw 地址对应公开仓库 lemonXGroup/lemon-mcp 的 main 路径；在线内容以远端已推送的版本为准。本地构建、测试和格式检查不证明已发布；需要固定证据时使用发布 commit SHA。

## Skill 无 MCP 路径 / MCP-free Skill

新增 skills/lemon/ 是可独立安装的技能目录，附带 Python 标准库 HTTP 助手。13 项本地 mock HTTP 测试覆盖认证头和 URL 编码、代理绕过、JSON 请求、拒绝重定向、HTTP/应用错误、无损下载和文件权限、拒绝覆盖、multipart 上传、响应上限、连接中断后不重试，以及凭据输入约束。Skill frontmatter/UI 元数据通过 skill-creator 校验；测试与校验不会操作 iPhone。校验器所需 PyYAML 仅安装在临时验证目录，不是 Skill 运行依赖。

命令：python3 -m unittest discover -s skills/lemon/tests -v。HTTP 助手只需 Python 3.10+ 标准库；验证环境为 Python 3.13。直接 HTTP 仍需手机局域网可达、远程控制 Listening 和当前有效口令。--prompt-token 是用户终端的隐藏输入，MCP 服务仍没有安全口令弹窗或会话内凭据注入工具。Skill 的公开文件随仓库版本发布，在线可用性以远端分支和实际 raw 地址为准。

## 后续同步原则 / Maintenance

修改工具 schema 时重新导出工具参考；修改脚本模块或返回值时同步 API 文档与示例；修改 UI 时更新对应手册。每次更新保留来源、日期和验证范围，不能仅复制历史说明。不要把计划中的 API 写为当前可用，也不要用源码审阅替代设备运行证据。

When authoring code, read the exact reference and installed tool schema first. If a guide and the current validator disagree, stop relying on the example and inspect the concrete error and version. MCP documentation resources, prompts, connection tools, and a token dialog remain implementation follow-ups. The optional Skill HTTP helper already provides user-operated terminal hidden input; this does not add a dialog or credentials to an existing MCP session.

## 2026-11-14 请求目标动作 / Request target actions

动作合同统一为 redirect（HTTP Redirect，真实 3xx）、url_rewrite（Modify URL，内部更换上游并保留 method/body）、query_mod（Modify Query，有序 set/append/remove/clear）。已有 redirect 直接使用新语义，缺失 status/query_policy 时默认 307/auto；不增加“旧规则”动作或动作标识迁移。auto 使用目标明确给出的 Query，否则同源保留、跨源清空。portable/DRM 导出为 schema 6，cloud/local recovery 为 schema 7，旧格式 redirect 按默认值读取。完整合同见[请求目标参考](reference/request-target.md)和[Skill 参考](../skills/lemon/references/request-target.md)。

内部和公开 MCP 的静态 schema、能力 preflight、配置校验、测试已同步；设备要求 request_target_rewrite supported=true / version=1。公开 TypeScript 构建与 **55/55** 项测试通过，内部 **44/44** 项测试和 H1/H2 各 **35 cases** 合同静态校验通过；生成参考仍与 **70 tools / 2 resources** 一致。Skill 格式有效、HTTP helper **13/13** 项测试通过。本轮更新的 **16** 份文档中，**151** 个相对链接、**110** 个 raw 路径（按本地文件解析）和 **27** 个 JSON 示例静态校验通过。

App 侧 core 全量 **277 passed / 2 ignored**，middlewares 全量 **156 passed / 2 ignored**（含 13 项真实 origin 测试），Stack 定向 XCTest **111 passed / 0 failures**。最新设备核心静态库 SHA-256 为 bf014c7d6671006ddd6609920e1f16bc25982b4e9848af4e7131e8e99ed8502d，aarch64-apple-ios / 52 ABI symbols / XCFramework、App 构建安装、iOS 15 元数据检查通过。

Stack 本轮执行了 **5 次** synthetic POST one-shot replay，得到 **5 条受控原站观察和 6 条请求记录**（307 与客户端跟随分开记录）：H1 Query 修改、H3 HTTPS → H1 HTTP 的 URL/Query 修改、H1 HTTP → H2 HTTPS、target-only 默认 307 保留 Query 和 POST/body，以及新入口 H2 HTTPS → H1 HTTP。记录主字段保留原 host/scheme/path，adopted_url 与 upstream_protocol 单独保存，6 条 public_rewrite_applied 均为 1。普通和混合 DRM 目标来源仍隔离，未把加密规则目标贡献写成普通诊断。

本轮临时规则/Hosts/fixture 与测试私钥已清理，VPN 恢复关闭，SQLite 恢复 **17 policies / 6 enabled**，用户历史未清。真实协议、Web/MIS/后端的定向范围详见私有 App provenance；没有宣称全部 35 E2E cases 或所有客户端/设备矩阵均已运行。

App-side provenance (public readers do not need the private monorepo): docs/pending/rewrite_url_query_redirect_execution_plan_2026-11-13.md; docs/2.0/build-test/2026-11-14-request-target-rewrite-acceptance.md; docs/2.0/build-test/evidence/request-target-2026-11-14/{stack-traffic,cleanup,validation-summary}.json. The manifest records reviewed source hashes.

This run updates local source/builds and verifies focused Stack traffic. The already connected older MCP process retains its startup-time static schema until restarted/reconnected to the updated build; device verification used its generic passthrough interface and independent origin/SQLite evidence. No credentials were copied into a new service, no global Skill installation or public repository/service release was performed. Initial origin TCP/TLS/ALPN negotiation may still precede rule execution; a local redirect sends no origin business request but does not remove that handshake dependency.
