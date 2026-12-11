const assert = require("node:assert/strict");
const test = require("node:test");
const { registerTools } = require("../build/tools.js");
const { lemonApi } = require("../build/apiClient.js");
const tools = new Map();
registerTools({ registerTool(name, options, handler) { tools.set(name, { options, handler }); } });

test("tunnel memory diagnostics reads only the tunnel projection and retains sampling semantics", async (t) => {
  const original = lemonApi.get;
  t.after(() => { lemonApi.get = original; });
  const calls = [];
  const snapshot = {
    available: true, session_id: "123", runtime_state: "running",
    footprint_sample_age_ms: 150,
    memory: {
      footprint_bytes: 13000000,
      body: { used_bytes: 0, peak_bytes: 4700000, limit_bytes: 12582912, rejections: 0 },
      sqlite_recorder: { available: false, cache_used_bytes: null },
    },
  };
  lemonApi.get = async (path) => {
    calls.push(path);
    return { appMemoryBytes: 99000000, device: "private device", tunnelMemoryDiagnostics: snapshot };
  };
  const tool = tools.get("get_tunnel_memory_diagnostics");
  assert.equal(tool.options.annotations.readOnlyHint, true);
  const result = await tool.handler({});
  assert.equal(result.isError, undefined);
  assert.deepEqual(calls, ["/api/env"]);
  assert.deepEqual(JSON.parse(result.content[0].text), snapshot);
  assert.ok(!result.content[0].text.includes("private device"));
  assert.ok(!result.content[0].text.includes("99000000"));
});

test("stopped tunnel remains unavailable rather than falling back to host RSS", async (t) => {
  const original = lemonApi.get;
  t.after(() => { lemonApi.get = original; });
  const snapshot = { available: false, reason: "tunnel_stopped", memory: null };
  lemonApi.get = async () => ({ appMemoryBytes: 123000000, tunnelMemoryDiagnostics: snapshot });
  const result = await tools.get("get_tunnel_memory_diagnostics").handler({});
  assert.deepEqual(JSON.parse(result.content[0].text), snapshot);
});

test("older iOS versions and transport failures produce explicit diagnostic errors", async (t) => {
  const original = lemonApi.get;
  t.after(() => { lemonApi.get = original; });
  for (const response of [{ appMemoryBytes: 123000000 }, { tunnelMemoryDiagnostics: [] }, null]) {
    lemonApi.get = async () => response;
    const result = await tools.get("get_tunnel_memory_diagnostics").handler({});
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /tunnel_memory_diagnostics_unsupported/);
  }
  lemonApi.get = async () => { throw new Error("device_unreachable"); };
  const failed = await tools.get("get_tunnel_memory_diagnostics").handler({});
  assert.equal(failed.isError, true);
  assert.match(failed.content[0].text, /device_unreachable/);
});
