# JavaScript API 参考

[English](script-api.md) · [AI 使用指南](../AI_GUIDE.md) · [重写规则](rewrite-rules.md) · [兼容性](compatibility.md)

源码核对日期：**2026-11-07**。本文覆盖 Lemon App 的 QuickJS ESM 实现，并区分公开 MCP 项目当前暴露的接口。已在 App 实现的能力，可能仍需升级 MCP 或在 Lemon 中手动配置；执行前应检查已连接服务实际提供的工具。

**2026-12-24 本地更新** 覆盖 HTTP 字节脚本。使用前请检查[设备能力与绑定条件](rewrite-rules.md#http-script-bytes)。

## 1. 运行环境与脚本包

JavaScript 在 iPhone 上的受限 QuickJS 运行时执行。重写脚本由抓包运行时执行；定时脚本经运行时中的调度器执行。安装电脑端 MCP 服务后，这些脚本仍不属于电脑上的 Node.js 程序。

入口必须使用具名 ESM 导出，并提供与用途对应的处理函数；入口模块存在 `default` 导出会被拒绝。`export function onRequest(ctx) { ... }` 与 `export async function onRequest(ctx) { ... }` 均受支持：运行时会直接读取同步返回值，或等待返回的 Promise。`onResponse`、`onWebSocketMessage`、`onSchedule` 遵守同样约定。下文示例与 App 默认模板保持一致，优先使用 `export async function`。正确 JavaScript 语法是 `export async function`，不是 `async export function`；声明 async 不会自动等待函数内部的宿主调用。

支持 `JSON`、`Object`、`Array`、`Math`、`Date`、`Promise`、`Map`、`Set`、`RegExp`、`Uint8Array`、`ArrayBuffer` 等 JavaScript 标准对象。没有 Node.js 的 `process`/`require` 或浏览器 `fetch`。DOM、Node 文件系统、计时器和第三方客户端库不属于受支持宿主 API，请使用本文列出的模块。

导入只能指向包内相对模块或获准的 `lemon:*` 模块。全部源模块都必须出现在 manifest 白名单。支持预算内的相对静态、动态导入；拒绝绝对路径、远程 URL 导入、裸 npm 导入、import attributes，以及直接导入 `lemon:script/...`。诊断中的内部脚本 URL 是引擎标识，不是用户应导入的文件路径。

重写脚本工具接受的完整双文件包示例：

```json
{
  "manifest": {
    "packageVersion": 1,
    "format": "esm",
    "entry": "./main.js",
    "modules": ["./main.js", "./lib/headers.js"],
    "permissions": {
      "log": false,
      "store": false,
      "http": false,
      "notify": false,
      "utils": false
    }
  },
  "modules": [
    {
      "module_id": "main.js",
      "source": "import { patch } from './lib/headers.js'; export async function onRequest(ctx) { return ctx.request.host === 'api.example.test' ? patch() : {}; }"
    },
    {
      "module_id": "lib/headers.js",
      "source": "export function patch() { return { headers: { 'x-debug-client': 'lemon' } }; }"
    }
  ]
}
```

调用 `upsert_rewrite_script` 创建时提供 `name`，更新已有脚本时提供 `id`。工具接受完整 `manifest`/`modules` 或单文件 `content` 简写，两者不能混用。重写 `content` 简写生成 `main.js`，默认 `log=true`、`utils=true`，其他权限关闭；需要其他权限时使用完整包。源码保存在不可变脚本包 revision 中，不是任意 `RewriteScripts/*.js` 文件。

## 2. 处理函数与规则阶段

| 用途 | 规则动作 scope | JavaScript 动作 `config.phase` | 必需具名导出 | 输入成员 |
| --- | --- | --- | --- | --- |
| 请求头 | `request` | `header` | `onRequest(ctx)` | `ctx.request` |
| 请求正文 | `request` | `body` | `onRequest(ctx)` | `ctx.request` |
| 响应头 | `response` | `header` | `onResponse(ctx)` | `ctx.response` |
| 响应正文 | `response` | `body` | `onResponse(ctx)` | `ctx.response` |
| 客户端 WebSocket 消息 | `websocket_client` | 由 scope 决定消息阶段 | `onWebSocketMessage(ctx)` | `ctx.message` |
| 服务端 WebSocket 消息 | `websocket_server` | 由 scope 决定消息阶段 | `onWebSocketMessage(ctx)` | `ctx.message` |
| 定时任务 | 不属于重写动作 | 不适用 | `onSchedule(input)` | 调度字段直接放在 `input` 上 |

JavaScript 规则动作引用已创建脚本，例如 `{"scope":"response","action":"js","config":"{\"script_id\":7,\"phase\":\"body\"}"}`。规则工具中的 `config` 是 JSON 字符串，完整规则外壳见[重写规则](rewrite-rules.md)。应明确设置 `phase`；HTTP JavaScript 动作省略 phase 时，兼容逻辑默认进入正文阶段。

每次只提供当前方向的数据：`onRequest` 有 `ctx.request`，`onResponse` 有 `ctx.response`，WebSocket 有 `ctx.message`。不能假设其他成员同时存在。同一个 `onRequest`/`onResponse` 可以被请求头或正文规则调用；没有文档定义的 `ctx.phase` 字段，需要明确区分时应拆为不同脚本。

WebSocket 使用 `onWebSocketMessage` 和独立的消息补丁。远程脚本准备时可在 `required_handlers` 中指定该处理函数。

## 3. HTTP 输入上下文

`ctx.request` 或 `ctx.response` 是普通对象，字段如下：

| 字段 | 类型与含义 |
| --- | --- |
| `url` | 当前完整 URL 字符串 |
| `host` | URL 解析成功时的主机名 |
| `path` | URL 路径，不包含 query |
| `query` | 不含开头 `?` 的查询字符串，缺失时为空串 |
| `method` | 方法字符串；该调用没有方法时为 `""` |
| `status` | HTTP 状态码；缺失时为 `0`，请求阶段通常如此 |
| `headers` | 普通对象，键为 header 名称，值为字符串 |
| `bodyText` | 默认正文模式下有可用的合法 UTF-8 正文时提供字符串 |
| `bodyBytes` | 仅显式字节模式提供独立的 `Uint8Array`，包括合法的空正文 |

不能假设 header 名称统一大小写，应按不区分大小写的方式查找。同一对象键的重复 header 仅保留最后赋值，无法完整表示重复字段；精确保留或处理多个同名 header 时应选择合适的原生规则动作。这些对象不是浏览器的 `Headers`、`Request`、`Response`，没有 `.get()`、`.text()`、`.json()` 方法。

Header 阶段不提供正文。默认模式下用 `typeof bodyText === "string"` 区分空字符串与缺失字段。HTTP 字节模式只提供 `bodyBytes`，不同时提供文本或 Base64 输入。

## 4. HTTP 返回格式

### 默认文本模式

返回修改对象；`undefined`、`null`、`{}` 均表示不修改。异步处理函数可以返回解析为上述值的 Promise。仅修改输入对象不会提交修改。

```ts
type HttpPatch = {
  headers?: { [name: string]: string | null };
  body?: { text?: string };
  status?: number;
  url?: string; // Request headers only
  queryPolicy?: "auto" | "preserve" | "replace" | "merge" | "clear"; // Requires url
};
```

`headers` 按字段增改删除：字符串设置值，`null` 删除，未出现的名称保持原值。它不表示用新 header 对象覆盖全部旧字段。`body.text` 用 JavaScript 字符串的 UTF-8 字节替换整个正文；修改 JSON 时先解析、修改对象，再把 `JSON.stringify(value)` 放入 `body.text`。

正文阶段仅返回 `body.text`、不含 `status` 时产生正文替换。Header 阶段返回 `body.text` 会生成本地响应。返回 `status` 即使在正文阶段也会生成本地响应，不是保留上游正文并仅修改状态码。状态码必须为 100–599 的整数。本地响应默认使用 `text/plain; charset=utf-8`；需要完整指定本地响应参数时应使用对应原生动作。协议层接纳正文替换时会处理正文长度与分帧。

默认模式只接受 `body.text`。未知字段、顶层 `bodyBytes`、`redirect`、`cookies`、`stop`、`args` 和 WebSocket 操作均无效。不要直接返回 `ctx`、数组或未序列化的 JSON 对象。

下例应绑定到**响应正文** JavaScript 动作：

```javascript
export async function onResponse(ctx) {
  const response = ctx.response;
  if (response.status !== 200 || typeof response.bodyText !== "string") return {};
  let data;
  try { data = JSON.parse(response.bodyText); } catch (_) { return {}; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  data.debugMode = true;
  return {
    headers: { "x-lemon-debug": "1", "x-remove-debug": null },
    body: { text: JSON.stringify(data) }
  };
}
```

### 读写 HTTP 二进制正文

处理完整的二进制请求或响应时，先确认 `GET /api/rewrite/capabilities` 声明支持 `http_script_binary_body` 和 `http_script_scoped_mime` 第 1 版。使用 MCP 时可调用 `get_rewrite_schema`。把规则限定到获授权的主机与路径，选择 JavaScript 动作，阶段设为 **请求正文** 或 **响应正文**，再选择 **字节**。以下是脚本 ID 为 7 时的配置，写入 `action.config` 时要序列化为 JSON 字符串。

```json
{"script_id":7,"phase":"body","body_mode":"bytes_scoped","body_mime_types":["application/octet-stream","application/x-protobuf"]}
```

为动作选择**自定义**后，只处理清单中的精确类型。上例即使设备二进制名单为空也能处理 `application/octet-stream` 和 `application/x-protobuf`，即使设备放行 PDF 也会跳过 `application/pdf`。匹配使用原始 Content-Type。缺少该头、类型无效或头值冲突时跳过字节脚本。

每个动作可指定 1–64 项，每项去除首尾空白后最多 128 个 ASCII 字节。保存时会转成小写、排序并去重。不要填写参数、通配符、流式类型、multipart 或 gRPC。多个动作可以声明相同类型，所有匹配动作仍按原顺序执行。

如需继承设备的 `rewrite.js_binary_mime_types` 二进制名单，请使用 `{"script_id":7,"phase":"body","body_mode":"bytes"}`，只要求 `http_script_binary_body` 第 1 版。该名单默认留空。两种模式都要求设备文本白名单非空，处理文本类型时还要符合该白名单。分享时，作者为继承全局配置的字节动作补齐分享副本需要的类型。接收者按原流程导入即可，无需额外确认或修改设备配置。

每次调用只提供当前方向的 `bodyBytes`，它是一份独立可写的 `Uint8Array`。即使内容恰好是合法 UTF-8，也不提供 `bodyText` 或 `bodyBase64`。下例分别绑定两个方向，单独向每个处理函数输入 `4C 01 00 FF 80`。

```js
export function onRequest({ request }) {
  const b = request.bodyBytes
  if (!(b instanceof Uint8Array) || b.length < 3 || b[0] !== 0x4c || b[1] !== 1) return {}
  return { body: { bytes: b.subarray(2) } }
}

export function onResponse({ response }) {
  const b = response.bodyBytes
  if (response.status !== 200 || !(b instanceof Uint8Array) ||
      b.length < 2 || b[0] !== 0x4c || b[1] !== 1) return {}
  b[1] = 2
  return { body: { bytes: b } }
}
```

请求去掉两字节前缀，上游应收到 `00 FF 80`。响应将版本改为 2，客户端应收到 `4C 02 00 FF 80`。只改数组不会提交。返回正文时只选一种表示，支持 `body.bytes`（Uint8Array 视图）、`body.base64`（标准 Base64，按需补齐填充）或 `body.text`（UTF-8）。例如 `return { body: { base64: "AP+A" } }` 会写入 `00 FF 80`。空数组或空字符串清空正文，省略 `body` 保持原文。

补丁可附带普通头字段，格式改变时可设置 `Content-Type`。字节模式禁止修改状态码、URL、内容编码和传输分帧字段。非法输出会丢弃该脚本的整个补丁。直接读写数组无需宿主模块权限。

输入为 HTTP 内容解码后的字节。带 HTTP gzip 编码的响应不应再次解压。没有 Content-Encoding 的 gzip 文件仍保留文件字节。流式、分段及 multipart 消息跳过字节处理。正文超限、解码失败或内存不足时保留原始载荷。排查时先看重写调试事件，再核对接收端实收字节。旧文本脚本继续省略 `body_mode`，Header 和 WebSocket 阶段保持原契约。

#### 校验与提交

```ts
type HttpBytePatch = {
  headers?: Record<string, string | null>
  body?:
    | { bytes: Uint8Array, base64?: never, text?: never }
    | { base64: string, bytes?: never, text?: never }
    | { text: string, bytes?: never, base64?: never }
}
```

- 返回 `undefined`、`null`、`{}` 或只修改普通头字段会保留原正文。显式返回 `body` 时必须是带一个自有数据字段的普通对象。拒绝 `body: null`、空对象、未知键、访问器以及多键组合，即使其中一项为 `undefined`。
- 仅接受有效的 `Uint8Array` 视图。子数组按视图范围写回。裸 ArrayBuffer、数字数组、其他类型的视图、已分离或越界的视图均无效。Base64 使用 RFC 4648 标准字母表和规范填充，拒绝空白、URL-safe 变体及非规范尾位。把 Base64 放入 `body.text` 会发送字符本身。
- 禁用 `status`、`url`、`queryPolicy`、顶层 `bodyBytes`、WebSocket 操作与伪首部。禁止设置或删除 `Content-Length`、`Transfer-Encoding`、`Content-Encoding`、`Trailer` 和 `Content-Range`。用 `bodyBytes.byteLength` 判断视图长度。
- 仅处理能完整缓冲的正文，跳过 HEAD 响应、无正文状态、范围响应、Upgrade、隧道和流式数据。无变化时保留原压缩实体。正文改变时以未编码字节写回，由协议层调整长度、分帧和失效的完整性字段。业务 gzip 文件可按需使用 `lemon:utils` 的异步 `ungzip` 和 `gzip`，需要 `utils` 权限并受独立的 2 MiB 限制。
- HTTP 重写长度默认 2 MiB，最高 8 MiB。输入、解码结果与输出分别受限。iOS 的 QuickJS 进程共享上限为 8 MiB，原生缓冲另行计费。设置较高的正文上限不保证分配成功。脚本优先复用本次调用的数组，避免保留在模块变量中。

## 5. WebSocket 输入与返回值

`onWebSocketMessage` 处理完整解码的数据消息，不处理单个控制帧。`ctx.message` 包含前述 URL 派生字段、method/status/headers，并增加：

| 字段 | 含义 |
| --- | --- |
| `direction` | `"client_to_server"` 或 `"server_to_client"` |
| `bodyBase64` | 提供消息字节时的 Base64 表示 |
| `bodyText` | 消息字节是有效 UTF-8 时提供 |

不能只根据 UTF-8 是否有效推断消息的 text/binary opcode；当前处理函数输入没有文档定义的 opcode 字段，二进制载荷也可能恰好是有效 UTF-8。

```ts
type WebSocketPatch = {
  body?: { text?: string; base64?: string }; // 最多选择一种表示。
  drop?: boolean;
  injectBefore?: string;
  injectAfter?: string;
};
```

`body.text` 用 UTF-8 文本替换消息字节，`body.base64` 指定替换字节。转发替换消息时保留原消息的 text/binary opcode，因此应确保替换载荷适用于原 opcode。`drop=true` 丢弃原消息。`injectBefore`、`injectAfter` 分别在前后插入文本消息，每项只接受一个字符串。WebSocket 输出禁止 `headers`、`status`。不支持直接用 JSON 对象作为正文、注入消息数组或自创 `body.bytes` 格式。

服务端消息规则示例；应限制 URL 匹配范围，并确认应用预期的是文本消息：

```javascript
export async function onWebSocketMessage(ctx) {
  if (ctx.message.direction !== "server_to_client") return {};
  if (typeof ctx.message.bodyText !== "string") return {};
  if (ctx.message.bodyText === "debug-noise") return { drop: true };
  return { body: { text: ctx.message.bodyText.replace("staging", "debug") } };
}
```

WebSocket scope 接受消息正文动作与 JavaScript，不接受 HTTP header、跳转或本地响应动作。Ping、Pong、Close 经控制帧路径处理。实现包含完整消息重组与受支持的 `permessage-deflate` 压缩处理。握手无效、协商不支持、解码失败、内存或大小超限时，可能降级抓取或重写。若工具提供 capture-state/gap 诊断应一并读取；未保存消息不代表消息未转发。

## 6. 定时脚本

定时脚本的入口模块必须导出 `onSchedule(input)`，`script_type="single"` 也遵守该约定。周期触发的输入为：

```ts
type ScheduleInput = {
  task_id: number;
  scheduled_at_ms: number;
  triggered_at_ms: number;
  schedule_type: "cron" | "interval";
  trigger?: "manual";
  parameters?: unknown;
};
```

时间戳是 Unix 毫秒。App 的手动执行路径才会增加 `trigger`、`parameters`；普通周期触发没有这两个字段。这不代表当前公开 MCP 已提供手动执行工具。

返回值是任务结果，可使用能被 JSON 序列化的对象、数组、字符串、数字、布尔值或 `null`；`undefined` 转为 `null`。它不是 HTTP/WebSocket 修改对象，不会修改已抓取流量。避免循环引用、函数和未转换的 `BigInt`。

```javascript
export async function onSchedule(input) {
  return { taskId: input.task_id, observedAtMs: input.triggered_at_ms, ok: true };
}
```

`create_scheduled_task`/`update_scheduled_task` 使用 `script_type="single"` 配合 `script`，或使用 `script_type="package"` 配合 `script_package: { manifest, modules }`。定时单文件脚本默认没有任何可选宿主模块权限。使用 log/store/http/notify/utils 时必须改用完整 ESM 包并显式开启权限；这一点与重写 `content` 简写不同。

固定间隔为 250–86,400,000 毫秒。Cron 表达式和启用操作由 Lemon 校验。定时执行需要抓包运行时中的调度器和相应功能授权；保存任务不代表正在执行。通过 `get_scheduled_task_runtime_status` 及实际工具返回值核对是否已进入运行状态。

## 7. 公共宿主模块：16 个导出或属性

公共脚本 profile 包含以下 6 个模块。导入需要权限的模块前，必须在 `manifest.permissions` 打开对应权限。

| 模块 | 权限 | 导出与签名 |
| --- | --- | --- |
| `lemon:context` | 隐式可用 | `runtime: "lemon-esm"` |
| `lemon:context` | 隐式可用 | `version: number`，当前为 `1` |
| `lemon:context` | 隐式可用 | `get(): object` |
| `lemon:log` | `log` | `debug(message: string, details?: unknown): void` |
| `lemon:log` | `log` | `info(message: string, details?: unknown): void` |
| `lemon:log` | `log` | `warn(message: string, details?: unknown): void` |
| `lemon:log` | `log` | `error(message: string, details?: unknown): void` |
| `lemon:store` | `store` | `get(key: string): Promise<string \| null>` |
| `lemon:store` | `store` | `set(key: string, value: string, ttlSeconds?: number): Promise<void>` |
| `lemon:store` | `store` | `remove(key: string): Promise<void>` |
| `lemon:http` | `http` | `request(options: HttpOptions): Promise<HttpResult>` |
| `lemon:notify` | `notify` | `post(title: string, subtitle?: string, body?: string): Promise<void>` |
| `lemon:utils` | `utils` | `base64Encode(value: string \| Uint8Array \| ArrayBuffer): string` |
| `lemon:utils` | `utils` | `base64Decode(value: string): Uint8Array` |
| `lemon:utils` | `utils` | `gzip(value: string \| Uint8Array \| ArrayBuffer): Promise<Uint8Array>` |
| `lemon:utils` | `utils` | `ungzip(value: string \| Uint8Array \| ArrayBuffer): Promise<Uint8Array>` |

`lemon:context.get()` 返回运行时元信息：`runtime`、`version`、`moduleId`、`locale`、`isModule`。请求、响应、消息数据应通过处理函数参数读取，`get()` 不会提供已抓取事务或通用 App 控制对象。

`lemon:log` 产生有界结构化诊断。当前日志处理会对敏感字段脱敏，并输出长度、哈希信息；不要假定每个原始 message/details 都会完整出现在系统日志中。不要在脚本日志中写入口令或载荷秘密。

`lemon:store` 是按脚本隔离的持久化字符串键值库；不同脚本使用同名 key 不互通。存对象前使用 `JSON.stringify`，读后解析。Key 为 1–256 个 UTF-8 字节，value 最大 1 MiB，TTL 最长 7 天；省略或设为 0 使用不过期形式。缺失或过期时 `get` 返回 `null`。

`lemon:notify.post` 经 iOS 宿主提交通知；是否展示取决于系统通知权限与宿主可用性。title、subtitle、body 各有 512 字节上限。

`lemon:utils` 的字符串输入使用 UTF-8，二进制结果使用字节。gzip/ungzip 异步执行，输入输出受 2 MiB 上限约束。`Uint8Array` 不是文本解码 API；不要使用 `String.fromCharCode(...bytes)` 解码任意 UTF-8 文本。

App 内部还可能存在 `lemon:data`、`lemon:config`、`lemon:i18n`，它们使用 UI Module 专属数据、locale 合约，不属于普通重写/定时脚本的额外权限，本文公共脚本 profile 不包含它们。

## 8. `lemon:http.request`

```ts
type HttpOptions = {
  url: string;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: { [name: string]: string };
  body?: string | Uint8Array | ArrayBuffer;
  timeoutMs?: number;
  followRedirects?: boolean;
};
type HttpResult = {
  status: number;
  headers: { [name: string]: string };
  bodyBytes: Uint8Array;
  bodyText?: string;
};
```

默认方法 `GET`，方法名使用大写。只接受 HTTPS。异步解析 DNS 后会检查目标地址，拒绝私网、回环、链路本地、多播地址。MCP 通过局域网连接 Lemon，不代表脚本 HTTP API 也能请求用户局域网内的服务。

默认不跟随跳转。开启后限制为原主机上的 HTTPS、较小跳数，并检查取消与授权状态。HTTP timeout 默认 10,000 毫秒，限制为 1–30,000 毫秒；外层处理函数截止时间仍然生效，HTTP 设置 10 秒不会让重写处理函数获得 10 秒执行时间。

请求、响应正文各受 2 MiB 限制，header 受 64 个字段与 16 KiB 限制。只有响应字节为有效 UTF-8 时提供 `bodyText`。结果不是浏览器 Response，应读取 `bodyText`/`bodyBytes`，不能调用 `.json()`/`.text()`。

下面是需要 `http=true`、`store=true` 的定时**脚本包**入口，保存用户授权的少量公网 HTTPS 文本。使用前应将 URL 改为预期公网端点：

```javascript
import { request } from "lemon:http";
import { set } from "lemon:store";

export async function onSchedule(input) {
  const response = await request({ url: "https://example.com/", timeoutMs: 3000 });
  if (response.status !== 200 || typeof response.bodyText !== "string") {
    return { ok: false, status: response.status };
  }
  await set("last-public-text", response.bodyText, 3600);
  return { ok: true, taskId: input.task_id, bytes: response.bodyBytes.length };
}
```

## 9. 异步调用、资源限制与失败行为

对需要结果或确认完成的 store、HTTP、通知、gzip、ungzip 操作使用 `await`，通过 `async` 函数或返回 Promise 让宿主等待。模块初始化时的顶层宿主调用不能替代处理函数内调用。避免即发即弃的调用和无限制 `Promise.all`，最多允许 8 个待完成宿主操作。

下表为当前源码默认值与上限，不表示连接设备全部已启用这些功能，也不保证每次调用都能获得最大预算：

| 资源 | 当前源码值 |
| --- | --- |
| QuickJS heap / stack | iOS 进程共享 8 MiB，其他平台 32 MiB / 栈 256 KiB |
| App 配置的重写执行 / 响应 timeout 默认值 | 均为 30,000 毫秒；设备实际持久化配置可能不同 |
| 核心独立 `JsRuntimeConfig` 执行 / 响应默认值 | 250 毫秒 / 500 毫秒；App/FFI 配置会覆盖这两个值 |
| 定时执行 / 响应 timeout 默认值 | 10 秒；任务配置上限 60 秒 |
| 运行时 ready timeout | 2 秒 |
| Manifest / 单源模块 / 整包源码 | 64 KiB / 512 KiB / 2 MiB |
| 模块数 / 导入图深度 / 动态导入预算 | 128 / 32 / 16 |
| HTTP 重写正文 | 默认 2 MiB；可配置上限 8 MiB |
| 重写队列 | 同时限制数量与字节；进程字节上限 8 MiB + 256 KiB |
| WebSocket 完整消息 | 传输层上限 1 MiB |
| 待完成宿主操作 | 8 |
| HTTP 宿主 API 请求/响应正文 | 各 2 MiB，独立于重写正文配置 |
| 输出 header | 64 个 / 名称和值合计 16 KiB |
| 结构化脚本日志 | 编码后 16 KiB 上限 |

提高 HTTP 重写正文限制不会提高 HTTP 宿主 API 的 2 MiB、WebSocket 的 1 MiB、整包源码的大小限制。取消或授权变化可能中断执行。编译错误、异常、超时、队列饱和、无效输出、资源不足会产生错误或跳过诊断；HTTP 正文替换无法接纳时通常保留原流量。WebSocket 行为还受传输状态影响：引擎报错时保留原消息，但替换消息超过传输层消息上限可能终止会话。应核对替换是否真正采用；已保存 revision 或校验成功不代表网络请求已被修改。

## 10. 协议与发布边界

HTTP/1、HTTP/2 使用相同 header/body 动作模型。当前 App 源码也将接纳的 HTTP/3 stream 接入公共重写流水线；实际 HTTP/3 拦截依赖设备协议开关与拦截前提。当前 HTTP/3 实现拒绝 `CONNECT`，因此普通 HTTP/3 支持不等于支持 WebSocket-over-HTTP/3。

请求或响应只有在完整缓冲且内容编码成功解码后，才会进入对应的正文处理。无效编码、解码失败或内存不足时保留原载荷。SSE 等流式数据跳过。multipart 请求使用独立的原生处理器。另见[规则参考](rewrite-rules.md)。

公开 MCP 项目当前提供脚本校验、创建或发布 revision、读取、删除、回滚。保存脚本不会自动绑定规则、启用规则、开启全局 JavaScript 重写或启动抓包。正确流程是校验包、发布、用精确匹配范围绑定 scope/phase、核对开关和运行时，再观察新的匹配请求验证。承诺完整操作前，先阅读[兼容性](compatibility.md)中的公开工具缺口。

当前 upsert_rewrite_script 不接受 enabled 参数，也没有独立的重写脚本启停工具；定时任务启停和规则启停是其他接口，不能混用。

## 源码依据

已核对 App 源码标识 `contracts/script_editor_api_catalog.v1.json`、`lemonCore/core/src/rewrite/js_engine.rs`、`lemonCore/core/src/rewrite/json_engine.rs`、`lemonCore/core/src/rewrite/mod.rs`、`lemonCore/ffi/src/settings.rs`、`lemonCore/ffi/src/lifecycle/rewrite.rs`、`lemonCore/ffi/src/lifecycle/scheduler.rs`、`lemonCore/middlewares/src/response_body.rs`、`lemonCore/middlewares/src/http_codec/response_body.rs`、`lemonCore/middlewares/src/http3/semantics.rs`、`lemonCore/middlewares/src/ws_codec/session.rs`、`lemon_ios/InternalModules/Shared/Config/LemonCoreRuntimeConfig.swift`；公开工具合约在 `src/tools.ts`、`src/rewriteScripts.ts`。这些路径仅记录核对来源，公开项目文档可独立阅读，不要求访问 App 源码树。

## Request URL output (2026-11-13)

Request-header output accepts {url:"/v2/items",queryPolicy:"auto"} for internal upstream rewriting, preserving method/body. Other phases reject these fields. Mutating ctx.request.url alone has no routing effect. See [URL/Query/HTTP redirect contract](request-target.md) for query policies, capabilities and limits. Use native redirect for an actual client 3xx response.
