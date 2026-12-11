const assert = require("node:assert/strict");
const test = require("node:test");
const { z } = require("zod");
const { registerTools } = require("../build/tools.js");
const { lemonApi } = require("../build/apiClient.js");
const tools = new Map();
registerTools({ registerTool(name, options, handler) { tools.set(name, { options, handler }); } });
const navigationID = "6e8c4bc5-81a9-4d60-871e-f69cfc13bc2c";

test("browser status tool requires a navigation ID and open observation is an explicit boolean", () => {
  const status = z.object(tools.get("get_web_page_status").options.inputSchema);
  assert.deepEqual(status.parse({ navigation_id: navigationID }), { navigation_id: navigationID });
  assert.throws(() => status.parse({ navigation_id: "javascript:alert(1)" }));
  const open = z.object(tools.get("open_web_page").options.inputSchema);
  assert.deepEqual(open.parse({ url: "https://fixture.test/", observe_readiness: true }),
    { url: "https://fixture.test/", observe_readiness: true });
  assert.throws(() => open.parse({ url: "https://fixture.test/", observe_readiness: "true" }));
});

test("browser status reads only the correlated endpoint and preserves missing-capability failures", async t => {
  const original = lemonApi.get;
  const originalPost = lemonApi.post;
  t.after(() => { lemonApi.get = original; lemonApi.post = originalPost; });
  const calls = [];
  lemonApi.get = async (path, params) => {
    calls.push({ path, params });
    return { success: true, navigation_id: navigationID, state: "finished", ready: true };
  };
  const result = await tools.get("get_web_page_status").handler({ navigation_id: navigationID });
  assert.equal(result.isError, undefined);
  assert.deepEqual(calls, [{ path: "/api/webview/status", params: { navigation_id: navigationID } }]);
  lemonApi.get = async () => ({ success: false, code: "navigation_not_found" });
  assert.equal((await tools.get("get_web_page_status").handler({ navigation_id: navigationID })).isError, true);
  lemonApi.post = async () => ({ success: false, code: "feature_unavailable" });
  assert.equal((await tools.get("open_web_page").handler({ url: "https://fixture.test/" })).isError, true);
});
