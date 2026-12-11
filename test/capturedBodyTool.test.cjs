const assert = require("node:assert/strict");
const test = require("node:test");
const { z } = require("zod");
const { registerTools } = require("../build/tools.js");
const { lemonApi } = require("../build/apiClient.js");
const tools = new Map();
registerTools({ registerTool(name, options, handler) { tools.set(name, { options, handler }); } });

test("public captured body tool exposes bounded byte ranges and requires stable identifiers", () => {
  const schema = z.object(tools.get("read_captured_body").options.inputSchema);
  assert.deepEqual(schema.parse({ transaction_id: "record", direction: "response" }),
    { transaction_id: "record", direction: "response" });
  for (const patch of [{ limit: 262145 }, { limit: 0 }, { offset: -1 }, { direction: "file" }, { transaction_id: "" }]) {
    assert.throws(() => schema.parse({ transaction_id: "record", direction: "response", ...patch }));
  }
});

test("public body tool forwards a bounded exact read and preserves API failures", async (t) => {
  const original = lemonApi.get;
  t.after(() => { lemonApi.get = original; });
  const calls = [];
  lemonApi.get = async (path, params, policy) => {
    calls.push({ path, params, policy });
    return { success: true, body: { transactionID: "record", direction: "response", offset: 0,
      returnedByteLength: 1, totalByteLength: 1, eof: true, base64: "AA==",
      metadata: { storage: "inline", byteLength: 1, decoded: false, contentEncoding: "zstd-d",
        capturedByteLength: 1, observedByteLength: 1, decodeStatus: "dictionary_required" } } };
  };
  const result = await tools.get("read_captured_body").handler({ transaction_id: "record", direction: "response", limit: 1 });
  assert.equal(result.isError, undefined);
  assert.equal(JSON.parse(result.content[0].text).base64, "AA==");
  assert.equal(calls[0].path, "/api/requests/body");
  assert.deepEqual(calls[0].params, { transaction_id: "record", direction: "response", offset: 0, limit: 1 });
  lemonApi.get = async () => ({ success: false, code: "body_unavailable" });
  const failed = await tools.get("read_captured_body").handler({ transaction_id: "record", direction: "response" });
  assert.equal(failed.isError, true);
});
