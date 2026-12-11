const assert = require("node:assert/strict");
const test = require("node:test");
const { describeUpstreamError } = require("../build/upstreamError.js");
const { normalizeCapturedRequest } = require("../build/capturedRequest.js");

function metadata(patch = {}, root = {}) {
  return {
    http_error: { version: 1, stage: "admission", category: "admission_denied",
      protocol: "HTTP/2.0", protocol_role: "downstream", ...patch },
    ...root,
  };
}

test("a typed Hosts denial is actionable while preserving the original metadata", () => {
  const raw = JSON.stringify(metadata({ cause_code: "hosts_blocked", policy_source: "hosts",
    target_kind: "ip", target_scheme: "http", detail: "https://private.test/?token=SECRET" }));
  const result = normalizeCapturedRequest({ item: { transportMetadata: raw,
    failureReason: "h2_upstream_response_failed", requestBody: null, responseBody: null } });
  assert.equal(result.transportMetadata, raw);
  assert.deepEqual(result.upstreamError, { version: 1, stage: "admission", category: "admission_denied",
    message: "The rewrite destination was blocked by a Hosts rule.", causeCode: "hosts_blocked",
    policySource: "hosts", targetKind: "ip", targetScheme: "http", downstreamProtocol: "HTTP/2.0" });
  assert.doesNotMatch(JSON.stringify(result.upstreamError), /SECRET|private[.]test|detail/);
});

test("downstream H2 is never inferred as the upstream protocol", () => {
  const result = describeUpstreamError(metadata({}, { upstream_protocol: "HTTP/1.1" }));
  assert.equal(result.downstreamProtocol, "HTTP/2.0");
  assert.equal(result.upstreamProtocol, "HTTP/1.1");
  assert.equal(describeUpstreamError(metadata()).upstreamProtocol, undefined);
  assert.equal(normalizeCapturedRequest({ item: { failureReason: "h2_upstream_response_failed" } }).upstreamError, null);
});

test("TLS and HTTP setup/read failures do not claim that no TCP connection existed", () => {
  for (const [stage, category, expected] of [
    ["tls", "tls_failed", "TLS setup or handshake with the destination failed."],
    ["tls", "incomplete_message", "TLS setup or handshake with the destination failed."],
    ["handshake", "adapter_error", "HTTP protocol setup with the destination failed."],
    ["response_headers", "adapter_error", "The destination response headers could not be read."],
  ]) {
    const result = describeUpstreamError(metadata({ stage, category }));
    assert.equal(result.message, expected);
    assert.equal(result.upstreamProtocol, undefined);
    assert.equal(result.tcpConnected, undefined);
    assert.equal(result.connectionAttempted, undefined);
    assert.doesNotMatch(result.message, /before.*connect|not.*attempt|never.*connect/i);
  }
});

test("unknown cause and unsafe optional fields use only a fixed stage/category fallback", () => {
  const result = describeUpstreamError(metadata({ cause_code: "https://secret.test/?key=SECRET",
    policy_source: "SECRET", target_kind: "SECRET", target_scheme: "file", detail: "SECRET",
    protocol: "SECRET", protocol_role: "upstream" }, { upstream_protocol: "SECRET" }));
  assert.deepEqual(result, { version: 1, stage: "admission", category: "admission_denied",
    message: "The destination was rejected by origin policy." });
  assert.doesNotMatch(JSON.stringify(result), /SECRET|secret[.]test/);
});

test("all supported typed causes remain distinguishable without peer text", () => {
  for (const causeCode of ["protected_target", "traffic_reject", "mitm_bypass", "hosts_blocked",
    "hosts_empty", "egress_reject", "egress_unavailable", "fakeip_expired", "scope_changed", "address_admission_denied"]) {
    const result = describeUpstreamError(metadata({ cause_code: causeCode, detail: "UNTRUSTED" }));
    assert.equal(result.causeCode, causeCode);
    assert.ok(result.message.length > 0);
    assert.doesNotMatch(result.message, /UNTRUSTED/);
  }
});

test("unknown versions, malformed evidence and oversized strings remain uninterpreted", () => {
  for (const raw of [null, [], "{", metadata({ version: 2 }), metadata({ version: true }),
    metadata({ version: "1" }), metadata({ version: 1.5 }), metadata({ stage: "future" }),
    metadata({ category: "future" }), { http_error: [] }, " ".repeat(262145)]) {
    assert.equal(describeUpstreamError(raw), undefined);
    const result = normalizeCapturedRequest({ item: { transportMetadata: raw, upstreamError: { message: "UNTRUSTED" } } });
    assert.equal(result.transportMetadata, raw);
    assert.equal(result.upstreamError, null);
  }
});
