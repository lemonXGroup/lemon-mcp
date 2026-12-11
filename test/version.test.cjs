const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { once } = require("node:events");
const test = require("node:test");
const { MCP_VERSION, UPDATE_MANIFEST_URL, compareVersions, UpdateChecker, registerVersionTools } = require("../build/version.js");

const manifestResponse = (version, message) => new Response(JSON.stringify({ version, ...(message ? { message } : {}) }));

test("SemVer uses numeric precedence and ignores build metadata", () => {
  assert.equal(compareVersions("1.0.10", "1.0.9"), 1);
  assert.equal(compareVersions("10.0.0", "2.99.99"), 1);
  assert.equal(compareVersions("1.0.0+one", "1.0.0+two"), 0);
  assert.equal(compareVersions("99999999999999999999999.0.0", "9999999999999999999999.0.0"), 1);
  const versions = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0"];
  for (let index = 1; index < versions.length; index++) {
    assert.equal(compareVersions(versions[index - 1], versions[index]), -1);
    assert.equal(compareVersions(versions[index], versions[index - 1]), 1);
  }
  for (const invalid of ["1.0", "v1.0.0", "01.0.0", "1.0.0-01", "1.0.0-", "1.0.0+"]) {
    assert.throws(() => compareVersions(invalid, "1.0.0"), /invalid_version/);
  }
});

test("checks newer, equal, older and prerelease local versions", async () => {
  for (const [local, remote, status] of [
    ["1.0.0", "1.0.1", "update_available"], ["1.0.0", "1.0.0", "up_to_date"],
    ["1.1.0", "1.0.0", "ahead"], ["1.1.0-rc.1", "1.1.0", "update_available"],
  ]) {
    const checker = new UpdateChecker({ version: local, fetch: async (url, options) => {
      assert.equal(url, UPDATE_MANIFEST_URL);
      assert.deepEqual(Object.keys(options.headers).sort(), ["Accept", "Cache-Control"]);
      assert.equal(options.redirect, "error");
      return manifestResponse(remote, "Release details");
    } });
    assert.equal(checker.getInfo().status, "not_checked");
    const result = await checker.check();
    assert.equal(result.status, status);
    assert.equal(result.current_version, local);
    assert.equal(result.latest_version, remote);
    assert.equal(result.message, "Release details");
    assert.equal(result.restart_required, status === "update_available");
    assert.equal(result.update_command, "npm run update");
  }
});

test("memory cache, force and expiry control requests", async () => {
  let requests = 0;
  let now = Date.UTC(2026, 11, 11);
  const checker = new UpdateChecker({ version: "1.0.0", now: () => now, fetch: async () => {
    requests++;
    return manifestResponse(requests > 1 ? "1.0.2" : "1.0.1");
  } });
  assert.equal((await checker.check()).cached, false);
  assert.equal((await checker.check()).cached, true);
  assert.equal(requests, 1);
  assert.equal((await checker.check({ force: true })).latest_version, "1.0.2");
  assert.equal(requests, 2);
  now += 24 * 60 * 60 * 1000;
  assert.equal((await checker.check()).cached, false);
  assert.equal(requests, 3);
});

test("successful checks are cached across processes; force bypasses disk cache", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "lemon-mcp-version-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const cacheFile = path.join(directory, "cache", "update.json");
  const first = new UpdateChecker({ version: "1.0.0", cacheFile, fetch: async () => manifestResponse("1.0.1") });
  await first.check();
  let requests = 0;
  const second = new UpdateChecker({ version: "1.0.1", cacheFile, fetch: async () => {
    requests++;
    return manifestResponse("1.0.2");
  } });
  const cached = await second.check();
  assert.equal(cached.cached, true);
  assert.equal(cached.status, "up_to_date");
  assert.equal(requests, 0);
  assert.equal((await second.check({ force: true })).latest_version, "1.0.2");
  assert.equal(requests, 1);
});

test("malformed, stale or future cache is ignored and read-only cache paths do not block checks", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "lemon-mcp-version-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const cacheFile = path.join(directory, "update.json");
  const now = Date.UTC(2026, 11, 11);
  for (const value of ["garbage", JSON.stringify({ schema_version: 1, manifest_url: UPDATE_MANIFEST_URL, checked_at: now - 86400000, manifest: { version: "1.0.9" } }), JSON.stringify({ schema_version: 1, manifest_url: UPDATE_MANIFEST_URL, checked_at: now + 10000, manifest: { version: "1.0.9" } })]) {
    await fs.writeFile(cacheFile, value);
    const checker = new UpdateChecker({ version: "1.0.0", cacheFile, now: () => now, fetch: async () => manifestResponse("1.0.1") });
    assert.equal((await checker.check()).latest_version, "1.0.1");
  }
  const checker = new UpdateChecker({ version: "1.0.0", cacheFile: directory, fetch: async () => manifestResponse("1.0.1") });
  assert.equal((await checker.check()).status, "update_available");
});

test("concurrent checks share one remote request", async () => {
  let requests = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const checker = new UpdateChecker({ version: "1.0.0", fetch: async () => { requests++; await gate; return manifestResponse("1.0.1"); } });
  const a = checker.check();
  const b = checker.check({ force: true });
  release();
  assert.equal((await a).latest_version, "1.0.1");
  assert.equal((await b).latest_version, "1.0.1");
  assert.equal(requests, 1);
});

test("a forced check joining a persistent-cache lookup still reads the remote file", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "lemon-mcp-version-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const cacheFile = path.join(directory, "update.json");
  await new UpdateChecker({ version: "1.0.0", cacheFile, fetch: async () => manifestResponse("1.0.1") }).check();
  let requests = 0;
  const checker = new UpdateChecker({ version: "1.0.0", cacheFile, fetch: async () => { requests++; return manifestResponse("1.0.2"); } });
  const normal = checker.check();
  const forced = checker.check({ force: true });
  assert.equal((await normal).latest_version, "1.0.1");
  assert.equal((await forced).latest_version, "1.0.2");
  assert.equal(requests, 1);
});

test("unavailable checks never claim latest and retry after failure backoff", async () => {
  let now = Date.UTC(2026, 11, 11);
  let requests = 0;
  const checker = new UpdateChecker({ version: "1.0.0", now: () => now, fetch: async () => { requests++; throw new Error("network address and secret detail"); } });
  const result = await checker.check();
  assert.equal(result.status, "unavailable");
  assert.equal(result.latest_version, undefined);
  assert.equal(result.error, "network_or_json_error");
  assert.equal((await checker.check()).cached, true);
  assert.equal(requests, 1);
  now += 5 * 60 * 1000;
  await checker.check();
  assert.equal(requests, 2);
});

test("HTTP failures, invalid manifests, prereleases and oversized bodies are unavailable", async () => {
  const responses = [
    new Response("missing", { status: 404 }), new Response("not JSON"),
    new Response("[]"), new Response('{"version":"1.0.0-rc.1"}'),
    new Response('{"version":"01.0.0"}'), new Response('{"version":"1.0.1","message":42}'),
    new Response("x", { headers: { "content-length": "20000" } }),
    new Response("x".repeat(20000)),
  ];
  for (const response of responses) {
    const checker = new UpdateChecker({ version: "1.0.0", fetch: async () => response });
    const result = await checker.check();
    assert.equal(result.status, "unavailable");
    assert.equal(result.latest_version, undefined);
  }
});

test("HTTP and Content-Length rejections cancel unread response bodies", async () => {
  for (const options of [{ status: 404 }, { headers: { "content-length": "20000" } }]) {
    let cancelled = false;
    let signal;
    const response = new Response(new ReadableStream({ cancel() { cancelled = true; } }), options);
    const checker = new UpdateChecker({ version: "1.0.0", fetch: async (_url, request) => {
      signal = request.signal;
      return response;
    } });
    const result = await checker.check();
    assert.equal(result.status, "unavailable");
    assert.equal(cancelled, true);
    assert.equal(signal.aborted, true);
  }
});

test("timeout bounds a remote request", async () => {
  const checker = new UpdateChecker({ version: "1.0.0", timeoutMs: 20, fetch: async (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  }) });
  const result = await checker.check();
  assert.equal(result.status, "unavailable");
  assert.equal(result.error, "timeout");
});

test("version tools are read-only and local info requires no iPhone or network", async () => {
  const tools = new Map();
  registerVersionTools({ registerTool(name, options, handler) { tools.set(name, { ...options, handler }); } });
  assert.deepEqual([...tools.keys()], ["get_mcp_info", "check_mcp_update"]);
  for (const tool of tools.values()) assert.deepEqual(tool.annotations, { readOnlyHint: true, destructiveHint: false, idempotentHint: true });
  const result = JSON.parse((await tools.get("get_mcp_info").handler()).content[0].text);
  assert.equal(result.current_version, MCP_VERSION);
  assert.equal(result.status, "not_checked");
});

test("--version reports package version and exits without stdio server startup", () => {
  const result = spawnSync(process.execPath, [path.join(__dirname, "../build/index.js"), "--version"], { encoding: "utf8", timeout: 30000 });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), require("../package.json").version);
  assert.equal(result.stderr, "");
});

test("--version loads package metadata without the SDK, tools or npm dependencies", () => {
  const script = `
    process.argv.push('--version');
    require(process.argv[1]);
    const heavy = Object.keys(require.cache).filter(name =>
      name.includes('node_modules') || /[/\\\\](?:tools|version|discovery|apiClient|server)\\.js$/.test(name));
    if (heavy.length) { process.stderr.write(heavy.join('\\n')); process.exitCode = 1; }
  `;
  const result = spawnSync(process.execPath, ["-e", script, path.join(__dirname, "../build/index.js")], { encoding: "utf8", timeout: 30000 });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), MCP_VERSION);
  assert.equal(result.stderr, "");
});

test("MCP initialize reports the same package version without update text on stdout", async (t) => {
  // Do not send initialized: discovery and update checks must wait until the
  // client has attached, so this protocol smoke test never contacts a device.
  const child = spawn(process.execPath, [path.join(__dirname, "../build/index.js")], { stdio: ["pipe", "pipe", "pipe"] });
  t.after(() => child.kill());
  let output = "";
  const response = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.stdout.on("data", (chunk) => {
      output += chunk;
      if (output.includes("\n")) {
        try { resolve(JSON.parse(output.split("\n")[0])); } catch (error) { reject(error); }
      }
    });
    child.on("exit", () => reject(new Error("MCP exited before initialize response")));
  });
  const timer = setTimeout(() => child.kill(), 30000);
  t.after(() => clearTimeout(timer));
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {
    protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "version-smoke", version: "1.0.0" },
  } }) + "\n");
  const message = await response;
  assert.equal(message.id, 1);
  assert.equal(message.result.serverInfo.version, MCP_VERSION);
  assert.equal(message.result.serverInfo.name, "LemonMCP");
  const exited = once(child, "exit");
  child.stdin.end();
  await exited;
  assert.equal(output.trim().split("\n").length, 1);
});
