import { describeUpstreamError } from "./upstreamError.js";

export type CapturedBodyState = "missing" | "empty" | "text" | "binary_ref" | "binary_inline" | "structured" | "unavailable" | "unverified";

export interface BodyCaptureDiagnostic {
  version: 1;
  storage_kind?: string;
  representation?: string;
  observed_bytes?: number;
  captured_source_bytes?: number;
  stored_bytes?: number;
  first_missing_offset?: number | null;
  limit_bytes?: number;
  stop_reason?: string | null;
  stop_stage?: string;
  writer_queue_wait_ms?: number;
  writer_io_ms?: number;
  decode_work_ms?: number;
  persist_status?: string;
  store_error?: string | null;
  budget_failure?: { kind?: string; used_bytes?: number; limit_bytes?: number } | null;
}
export interface CapturedBodyMetadata {
  state: CapturedBodyState;
  path: string | null;
  byteLength: number | null;
  storage?: "inline" | "file" | "missing" | "unavailable";
  decoded?: boolean;
  contentEncoding?: string | null;
  capturedByteLength?: number;
  observedByteLength?: number | null;
  decodeStatus?: string;
  captureDiagnostic?: BodyCaptureDiagnostic | null;
  readTool?: "read_captured_body";
}

interface StorageMetadata {
  storage: "inline" | "file" | "missing" | "unavailable";
  byteLength: number | null;
  decoded: boolean;
  contentEncoding: string | null;
  capturedByteLength: number;
  observedByteLength: number | null;
  decodeStatus: string;
  captureDiagnostic?: BodyCaptureDiagnostic | null;
}

function nonEmptyPath(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function byteCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function captureDiagnostic(value: unknown): BodyCaptureDiagnostic | null | undefined {
  if (value == null) return value as null | undefined;
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid body capture diagnostic");
  const item = value as Record<string, unknown>;
  // Future versions remain available in transportMetadata; do not misinterpret them.
  if (item.version !== 1) return undefined;
  const result: Record<string, unknown> = { version: 1 };
  for (const key of ["observed_bytes", "captured_source_bytes", "stored_bytes", "first_missing_offset", "limit_bytes", "writer_queue_wait_ms", "writer_io_ms", "decode_work_ms"]) {
    if (item[key] != null && !byteCount(item[key])) throw new Error("Invalid body capture byte count or duration");
    if (item[key] !== undefined) result[key] = item[key];
  }
  for (const key of ["storage_kind", "representation", "stop_reason", "stop_stage", "persist_status", "store_error"]) {
    if (item[key] != null && (typeof item[key] !== "string" || (item[key] as string).length > 128)) throw new Error("Invalid body capture diagnostic label");
    if (item[key] !== undefined) result[key] = item[key];
  }
  if (item.budget_failure !== undefined) {
    const failure = item.budget_failure;
    if (failure === null) result.budget_failure = null;
    else {
      if (typeof failure !== "object" || Array.isArray(failure)) throw new Error("Invalid body capture budget failure");
      const budget = failure as Record<string, unknown>;
      if ((budget.kind !== undefined && (typeof budget.kind !== "string" || budget.kind.length > 128))
          || (budget.used_bytes !== undefined && !byteCount(budget.used_bytes))
          || (budget.limit_bytes !== undefined && !byteCount(budget.limit_bytes))) throw new Error("Invalid body capture budget failure");
      result.budget_failure = { ...(budget.kind !== undefined ? { kind: budget.kind } : {}), ...(budget.used_bytes !== undefined ? { used_bytes: budget.used_bytes } : {}), ...(budget.limit_bytes !== undefined ? { limit_bytes: budget.limit_bytes } : {}) };
    }
  }
  return result as unknown as BodyCaptureDiagnostic;
}

function storageMetadata(value: unknown): StorageMetadata | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid captured body storage metadata");
  const item = value as Record<string, unknown>;
  if (!["inline", "file", "missing", "unavailable"].includes(item.storage as string)
      || (item.byteLength != null && !byteCount(item.byteLength))
      || typeof item.decoded !== "boolean"
      || (item.contentEncoding != null && typeof item.contentEncoding !== "string")
      || !byteCount(item.capturedByteLength)
      || (item.observedByteLength != null && !byteCount(item.observedByteLength))
      || typeof item.decodeStatus !== "string"
      || (["inline", "file"].includes(item.storage as string) && !byteCount(item.byteLength))) {
    throw new Error("Invalid captured body storage metadata");
  }
  return {
    storage: item.storage as StorageMetadata["storage"], byteLength: item.byteLength as number ?? null,
    decoded: item.decoded, contentEncoding: item.contentEncoding as string ?? null,
    capturedByteLength: item.capturedByteLength, observedByteLength: item.observedByteLength as number ?? null,
    decodeStatus: item.decodeStatus,
    ...(item.captureDiagnostic !== undefined ? { captureDiagnostic: captureDiagnostic(item.captureDiagnostic) } : {}),
  };
}

function bodyByteLength(body: unknown): number | null {
  return typeof body === "string" ? Buffer.byteLength(body, "utf8") : null;
}

export function describeCapturedBody(body: unknown, path: unknown, storage?: unknown, legacyCapturedSize?: unknown): CapturedBodyMetadata {
  const bodyPath = nonEmptyPath(path);
  const retained = storageMetadata(storage);
  if (retained) {
    const state: CapturedBodyState = retained.storage === "missing" ? "missing"
      : retained.storage === "unavailable" ? "unavailable"
      : retained.byteLength === 0 ? "empty"
      : retained.storage === "file" ? "binary_ref"
      : typeof body === "string" && body.length > 0 ? "text" : "binary_inline";
    return {
      state, path: retained.storage === "file" ? bodyPath : null,
      ...retained, ...(["inline", "file"].includes(retained.storage) ? { readTool: "read_captured_body" as const } : {}),
    };
  }
  if (bodyPath) return { state: "binary_ref", path: bodyPath, byteLength: bodyByteLength(body) };
  if (body === null || body === undefined || (body === "" && byteCount(legacyCapturedSize) && legacyCapturedSize > 0)) {
    // Older servers expose a text projection, not the underlying BLOB. A positive
    // wire capture count is evidence to investigate, not proof of availability.
    return { state: byteCount(legacyCapturedSize) && legacyCapturedSize > 0 ? "unverified" : "missing", path: null, byteLength: null };
  }
  if (typeof body === "string") return { state: body.length === 0 ? "empty" : "text", path: null, byteLength: bodyByteLength(body) };
  return { state: "structured", path: null, byteLength: null };
}

export function normalizeCapturedRequest(response: unknown): Record<string, unknown> {
  if (!response || typeof response !== "object") throw new Error("Captured request response is not an object");
  const payload = response as { item?: unknown };
  if (!payload.item || typeof payload.item !== "object" || Array.isArray(payload.item)) {
    throw new Error("Captured request response does not contain an item");
  }
  const item = payload.item as Record<string, unknown>;
  return {
    ...item,
    upstreamError: describeUpstreamError(item.transportMetadata) ?? null,
    requestBodyMeta: describeCapturedBody(item.requestBody, item.requestBodyPath, item.requestBodyStorage, item.requestCapturedSize),
    responseBodyMeta: describeCapturedBody(item.responseBody, item.responseBodyPath, item.responseBodyStorage, item.responseCapturedSize),
  };
}

export const maximumCapturedBodyChunkBytes = 256 * 1024;
const maximumStoredBodyBytes = 64 * 1024 * 1024;
interface CapturedBodyApi {
  get<T>(url: string, params?: unknown, policy?: { maxRedirects: 0; maxContentLength: number; proxy?: false }): Promise<T>;
}

export async function readCapturedBody(api: CapturedBodyApi, input: {
  transaction_id: string; direction: "request" | "response"; offset?: number; limit?: number;
}): Promise<Record<string, unknown>> {
  const offset = input.offset ?? 0;
  const limit = input.limit ?? 64 * 1024;
  if (typeof input.transaction_id !== "string" || !input.transaction_id.trim()
      || Buffer.byteLength(input.transaction_id, "utf8") > 256 || /[\u0000-\u001f\u007f]/.test(input.transaction_id)
      || !["request", "response"].includes(input.direction)
      || !byteCount(offset) || offset > maximumStoredBodyBytes
      || !byteCount(limit) || limit < 1 || limit > maximumCapturedBodyChunkBytes) {
    throw new Error("Use a transaction_id, request/response direction, nonnegative byte offset and limit of 1..262144 bytes.");
  }
  const result = await api.get<unknown>("/api/requests/body", { ...input, offset, limit }, {
    maxRedirects: 0, maxContentLength: 512 * 1024, proxy: false,
  });
  if (!result || typeof result !== "object" || (result as Record<string, unknown>).success !== true) {
    throw new Error("The iPhone could not read the retained body. Update Lemon if this endpoint is unavailable.");
  }
  const body = (result as Record<string, unknown>).body;
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid captured body chunk");
  const value = body as Record<string, unknown>;
  const metadata = storageMetadata(value.metadata);
  if (value.transactionID !== input.transaction_id || value.direction !== input.direction || value.offset !== offset
      || !byteCount(value.returnedByteLength) || value.returnedByteLength > limit
      || !byteCount(value.totalByteLength) || value.totalByteLength > maximumStoredBodyBytes
      || offset > value.totalByteLength || value.returnedByteLength > value.totalByteLength - offset
      || typeof value.base64 !== "string" || typeof value.eof !== "boolean" || !metadata
      || metadata.byteLength !== value.totalByteLength || !["inline", "file"].includes(metadata.storage)) {
    throw new Error("Invalid captured body chunk");
  }
  const bytes = Buffer.from(value.base64, "base64");
  const end = offset + value.returnedByteLength;
  if (bytes.length !== value.returnedByteLength || bytes.toString("base64") !== value.base64
      || value.returnedByteLength !== Math.min(limit, value.totalByteLength - offset)
      || value.eof !== (end === value.totalByteLength)
      || (end < value.totalByteLength ? value.nextOffset !== end : value.nextOffset != null)) {
    throw new Error("Invalid captured body chunk length or pagination");
  }
  return { ...value, representation: metadata.decoded ? "retained_decoded_bytes" : "retained_bytes" };
}
