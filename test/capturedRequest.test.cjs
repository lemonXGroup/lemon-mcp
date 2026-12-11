const assert = require("node:assert/strict");
const test = require("node:test");

const {
  describeCapturedBody,
  normalizeCapturedRequest,
  readCapturedBody,
} = require("../build/capturedRequest.js");

test("captured body metadata distinguishes missing, empty, text, binary, and structured values", () => {
  assert.deepEqual(describeCapturedBody(null, null), {
    state: "missing",
    path: null,
    byteLength: null,
  });
  assert.deepEqual(describeCapturedBody("", null), {
    state: "empty",
    path: null,
    byteLength: 0,
  });
  assert.deepEqual(describeCapturedBody("中文", null), {
    state: "text",
    path: null,
    byteLength: Buffer.byteLength("中文", "utf8"),
  });
  assert.deepEqual(describeCapturedBody(null, "Bodies/response.bin"), {
    state: "binary_ref",
    path: "Bodies/response.bin",
    byteLength: null,
  });
  assert.deepEqual(describeCapturedBody({ value: true }, null), {
    state: "structured",
    path: null,
    byteLength: null,
  });
});

test("normalizeCapturedRequest preserves the raw item while adding both body metadata fields", () => {
  const item = {
    trace_id: "trace-1",
    requestBody: "payload",
    responseBody: null,
    responseBodyPath: "Bodies/response.bin",
  };
  const result = normalizeCapturedRequest({ item });

  assert.equal(result.trace_id, "trace-1");
  assert.equal(result.requestBody, "payload");
  assert.deepEqual(result.requestBodyMeta, {
    state: "text",
    path: null,
    byteLength: Buffer.byteLength("payload", "utf8"),
  });
  assert.deepEqual(result.responseBodyMeta, {
    state: "binary_ref",
    path: "Bodies/response.bin",
    byteLength: null,
  });
});

test("normalizeCapturedRequest rejects malformed observation responses", () => {
  assert.throws(() => normalizeCapturedRequest(null), /not an object/);
  assert.throws(() => normalizeCapturedRequest({}), /does not contain an item/);
  assert.throws(() => normalizeCapturedRequest({ item: [] }), /does not contain an item/);
});

function storage(overrides = {}) {
  return { storage: "inline", byteLength: 170, decoded: false, contentEncoding: "zstd-d",
    capturedByteLength: 170, observedByteLength: 170, decodeStatus: "dictionary_required", ...overrides };
}

test("binary inline storage is available without a text preview or disk path", () => {
  const result = normalizeCapturedRequest({ item: { transaction_id: "amdc", responseBody: null,
    responseBodyPath: null, responseCapturedSize: 170, responseBodyStorage: storage() } });
  assert.equal(result.responseBodyMeta.state, "binary_inline");
  assert.equal(result.responseBodyMeta.byteLength, 170);
  assert.equal(result.responseBodyMeta.decoded, false);
  assert.equal(result.responseBodyMeta.contentEncoding, "zstd-d");
  assert.equal(result.responseBodyMeta.readTool, "read_captured_body");
});

test("retained decoded lengths differ from captured wire bytes without changing representation", () => {
  const result = describeCapturedBody("preview", null, storage({ byteLength: 4000, decoded: true,
    contentEncoding: "zstd", capturedByteLength: 170, decodeStatus: "decoded" }));
  assert.equal(result.state, "text");
  assert.equal(result.byteLength, 4000);
  assert.equal(result.capturedByteLength, 170);
  assert.equal(result.decoded, true);
});

test("missing, empty, unavailable and unknown legacy storage remain distinct", () => {
  assert.equal(describeCapturedBody(null, null, storage({ storage: "missing", byteLength: null })).state, "missing");
  assert.equal(describeCapturedBody(null, null, storage({ storage: "inline", byteLength: 0 })).state, "empty");
  assert.equal(describeCapturedBody(null, "missing.bin", storage({ storage: "unavailable", byteLength: null })).state, "unavailable");
  assert.deepEqual(describeCapturedBody(null, null, undefined, 170), { state: "unverified", path: null, byteLength: null });
  assert.equal(describeCapturedBody("", null, undefined, 170).state, "unverified");
  assert.throws(() => describeCapturedBody(null, null, storage({ byteLength: -1 })), /Invalid.*metadata/);
});

test("bounded body reads preserve exact bytes and pagination for inline and decoded files", async () => {
  const payload = Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0xff, 0x00, 0x80]);
  const calls = [];
  const api = { async get(path, params, policy) {
    calls.push({ path, params, policy });
    const bytes = payload.subarray(params.offset, params.offset + params.limit);
    const end = params.offset + bytes.length;
    return { success: true, body: { transactionID: "record", direction: "response", offset: params.offset,
      returnedByteLength: bytes.length, totalByteLength: payload.length,
      nextOffset: end < payload.length ? end : null, eof: end === payload.length, base64: bytes.toString("base64"),
      metadata: storage({ byteLength: payload.length }) } };
  } };
  const chunks = [];
  for (let offset = 0; offset !== null;) {
    const result = await readCapturedBody(api, { transaction_id: "record", direction: "response", offset, limit: 3 });
    chunks.push(Buffer.from(result.base64, "base64"));
    assert.equal(result.representation, "retained_bytes");
    offset = result.nextOffset;
  }
  assert.deepEqual(Buffer.concat(chunks), payload);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].path, "/api/requests/body");
  assert.equal(calls[0].policy.maxRedirects, 0);
  assert.equal(calls[0].policy.proxy, false);
});

test("invalid ranges, oversized or malformed responses cannot be reported as complete reads", async () => {
  const noCall = { async get() { throw new Error("must not request"); } };
  for (const input of [{ offset: -1 }, { limit: 0 }, { limit: 262145 }, { offset: 67108865 }, { transaction_id: "" }]) {
    await assert.rejects(() => readCapturedBody(noCall, { transaction_id: "record", direction: "response", ...input }), /Use a transaction_id/);
  }
  const valid = { transactionID: "record", direction: "response", offset: 0, returnedByteLength: 1,
    totalByteLength: 1, nextOffset: null, eof: true, base64: "AA==", metadata: storage({ byteLength: 1 }) };
  for (const patch of [{ returnedByteLength: 2 }, { base64: "_w==" }, { base64: "AQ" },
    { eof: false }, { nextOffset: 1 }, { transactionID: "other" }, { totalByteLength: 2 },
    { metadata: storage({ storage: "unavailable", byteLength: null }) }]) {
    await assert.rejects(() => readCapturedBody({ async get() { return { success: true, body: { ...valid, ...patch } }; } },
      { transaction_id: "record", direction: "response" }), /Invalid captured body/);
  }
  const decoded = await readCapturedBody({ async get() { return { success: true,
    body: { ...valid, metadata: storage({ storage: "file", byteLength: 1, decoded: true }) } }; } },
    { transaction_id: "record", direction: "response" });
  assert.equal(decoded.representation, "retained_decoded_bytes");
  await assert.rejects(() => readCapturedBody({ async get() { return { success: false }; } },
    { transaction_id: "record", direction: "response" }), /could not read/);
});


test("new capture diagnostics preserve source and decoded storage counts and reject malformed counts", () => {
  const storage = { storage: "file", byteLength: 4096, decoded: true, contentEncoding: "gzip", capturedByteLength: 99, observedByteLength: 99, decodeStatus: "decoded" };
  const diagnostic = { version: 1, observed_bytes: 99, captured_source_bytes: 99, stored_bytes: 4096, representation: "decoded", stop_reason: null, persist_status: "persisted", store_error: null, budget_failure: { kind: "copy_queue", used_bytes: 512, limit_bytes: 512 } };
  const result = describeCapturedBody(null, "raw-file.bin", { ...storage, captureDiagnostic: diagnostic });
  assert.deepEqual(result.captureDiagnostic, diagnostic);
  assert.equal(result.byteLength, 4096);
  assert.equal(result.capturedByteLength, 99);
  assert.throws(() => describeCapturedBody(null, null, { ...storage, captureDiagnostic: { ...diagnostic, captured_source_bytes: -1 } }), /Invalid body capture/);
  assert.throws(() => describeCapturedBody(null, null, { ...storage, captureDiagnostic: { ...diagnostic, budget_failure: { used_bytes: -1 } } }), /Invalid body capture/);
  assert.equal(describeCapturedBody(null, "raw.bin", { ...storage, captureDiagnostic: { version: 2 } }).captureDiagnostic, undefined);
});
