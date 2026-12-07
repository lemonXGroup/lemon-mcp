const assert = require("node:assert/strict");
const test = require("node:test");
const { lemonApi } = require("../build/apiClient.js");
const { registerTools } = require("../build/tools.js");

const exactID = "8448911919725463553";
const input = { rule_json: JSON.stringify({ name: "Mutation status", enabled: true, priority: 0 }), groups_json: "[]" };
function fixture(t) {
  const original = { get: lemonApi.get, post: lemonApi.post, put: lemonApi.put, delete: lemonApi.delete };
  t.after(() => Object.assign(lemonApi, original));
  const tools = new Map();
  registerTools({ registerTool: (name, options, handler) => tools.set(name, handler) });
  return tools;
}
function payload(result) { return JSON.parse(result.content[0].text); }
function partial(overrides = {}) {
  return { success: false, persisted: true, runtime_applied: false, apply_deferred: false,
    id: Number(exactID), id_text: exactID, err_msg: "REWRITE_RELOAD_FAILED",
    error_code: "REWRITE_RELOAD_FAILED", error_details: { reason: "JS_PACKAGE_MEMORY_LIMIT", retryable: "false" },
    retry_endpoint: "/api/rewrite/reload", ...overrides };
}

test("upsert returns the exact saved identity and applied status", async t => {
  const tools = fixture(t);
  lemonApi.post = async () => ({ success: true, id: Number(exactID), id_text: exactID,
    persisted: true, runtime_applied: true, apply_deferred: false });
  const result = await tools.get("upsert_rewrite_rule")(input);
  assert.notEqual(result.isError, true);
  assert.deepEqual({ ...payload(result), message: undefined }, { success: true, id: exactID, id_text: exactID,
    persisted: true, runtime_applied: true, apply_deferred: false, message: undefined });
});

test("runtime failure preserves the saved ID and explicitly prevents duplicate creation", async t => {
  const tools = fixture(t);
  let writes = 0;
  lemonApi.post = async () => { writes += 1; return partial(); };
  const result = await tools.get("upsert_rewrite_rule")(input);
  const data = payload(result);
  assert.equal(result.isError, true);
  assert.equal(data.persisted, true);
  assert.equal(data.id, exactID);
  assert.equal(data.id_text, exactID);
  assert.equal(data.runtime_applied, false);
  assert.equal(data.error_code, "REWRITE_RELOAD_FAILED");
  assert.deepEqual(data.error_details, { reason: "JS_PACKAGE_MEMORY_LIMIT", retryable: "false" });
  assert.equal(data.retry_endpoint, "/api/rewrite/reload");
  assert.match(data.message, /saved to local storage/);
  assert.match(data.message, /Do not create the rule again/);
  assert.match(data.message, /reload_rewrite_runtime/);
  assert.equal(writes, 1, "must not automatically retry POST after persistence");
});

test("HTTP error envelopes keep persisted state and allowlisted diagnostics without request secrets", async t => {
  const tools = fixture(t);
  lemonApi.post = async () => { throw { message: "HTTP 500", response: { data: partial() },
    config: { headers: { "X-Lemon-WebControl-Token": "private-test-token" }, data: "private-script-source" } }; };
  const result = await tools.get("upsert_rewrite_rule")(input);
  const data = payload(result);
  assert.equal(data.id_text, exactID);
  assert.equal(data.persisted, true);
  assert.equal(data.err_msg, "REWRITE_RELOAD_FAILED");
  assert.equal(data.error_details.reason, "JS_PACKAGE_MEMORY_LIMIT");
  assert.doesNotMatch(result.content[0].text, /private-test-token|private-script-source|X-Lemon-WebControl-Token/);
});

test("VPN-off deferred application remains a successful persisted mutation", async t => {
  const tools = fixture(t);
  lemonApi.post = async () => ({ success: true, id: 17, id_text: "17", persisted: true,
    runtime_applied: false, apply_deferred: true });
  const result = await tools.get("upsert_rewrite_rule")(input);
  const data = payload(result);
  assert.notEqual(result.isError, true);
  assert.equal(data.success, true);
  assert.equal(data.id, 17);
  assert.equal(data.apply_deferred, true);
  assert.match(data.message, /deferred/);
});

test("failed PUT can recover an exact requested ID omitted by an older device", async t => {
  const tools = fixture(t);
  lemonApi.put = async () => partial({ id: undefined, id_text: undefined });
  const result = await tools.get("upsert_rewrite_rule")({ ...input,
    rule_json: JSON.stringify({ id: exactID, name: "Update", enabled: false, priority: 0 }) });
  assert.equal(payload(result).id_text, exactID);
  assert.equal(payload(result).persisted, true);
});

test("legacy rejection does not falsely claim the mutation was rolled back", async t => {
  const tools = fixture(t);
  lemonApi.post = async () => ({ success: false, err_msg: "REWRITE_RELOAD_FAILED" });
  const result = await tools.get("upsert_rewrite_rule")(input);
  assert.equal(result.isError, true);
  assert.equal(payload(result).persisted, null);
  assert.match(payload(result).message, /did not confirm/);
  assert.match(payload(result).message, /before retrying/);
});

test("transport loss leaves persistence unknown instead of reporting a definite failed save", async t => {
  const tools = fixture(t);
  lemonApi.post = async () => { throw new Error("connection closed after sending mutation"); };
  const result = await tools.get("upsert_rewrite_rule")(input);
  assert.equal(result.isError, true);
  assert.equal(payload(result).persisted, null);
  assert.equal(payload(result).id_text, null);
  assert.match(payload(result).err_msg, /connection closed/);
});

test("local validation failures report not persisted and make no device mutation", async t => {
  const tools = fixture(t);
  let writes = 0;
  lemonApi.post = async () => { writes += 1; throw new Error("unexpected write"); };
  const result = await tools.get("upsert_rewrite_rule")({ ...input, rule_json: "{" });
  assert.equal(result.isError, true);
  assert.equal(payload(result).persisted, false);
  assert.match(payload(result).message, /not saved/);
  assert.equal(writes, 0);
});

test("rounded legacy response IDs are not promoted into usable identifiers", async t => {
  const tools = fixture(t);
  lemonApi.post = async () => ({ success: true, id: Number(exactID) });
  const result = await tools.get("upsert_rewrite_rule")(input);
  assert.equal(payload(result).id_text, null);
  assert.equal(payload(result).id, null);
  assert.match(payload(result).message, /list_rewrite_rules/);
});

test("device save rejection retains an explicit not-persisted status", async t => {
  const tools = fixture(t);
  lemonApi.post = async () => ({ success: false, persisted: false, runtime_applied: false,
    apply_deferred: false, err_msg: "invalid action", error_code: "INVALID_RULE" });
  const result = await tools.get("upsert_rewrite_rule")(input);
  assert.equal(payload(result).persisted, false);
  assert.equal(payload(result).error_code, "INVALID_RULE");
  assert.match(payload(result).message, /not saved/);
  assert.equal(payload(result).retry_endpoint, undefined);
});

test("delete distinguishes removed storage from failed runtime application", async t => {
  const tools = fixture(t);
  lemonApi.delete = async () => partial({ id: undefined, id_text: undefined });
  const result = await tools.get("delete_rewrite_rule")({ id: exactID });
  const data = payload(result);
  assert.equal(result.isError, true);
  assert.equal(data.id_text, exactID);
  assert.equal(data.persisted, true);
  assert.match(data.message, /deleted from local storage/);
  assert.match(data.message, /Do not repeat the deletion/);
  assert.equal(data.retry_endpoint, "/api/rewrite/reload");
});
