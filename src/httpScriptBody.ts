type BinaryBodyCapabilities = {
  http_script_binary_body?: {
    supported?: boolean;
    version?: number;
    modes?: unknown;
    scopes?: unknown;
    input?: string;
    outputs?: unknown;
    portable_schema_version?: number;
  };
  http_script_scoped_mime?: {
    supported?: boolean;
    version?: number;
    modes?: unknown;
    scopes?: unknown;
    field?: string;
    max_types?: number;
    max_type_bytes?: number;
    portable_schema_version?: number;
  };
};

function includesAll(values: unknown, required: string[]): boolean {
  return Array.isArray(values) && required.every(name => values.includes(name));
}

export function supportsHttpScriptBytes(capabilities: unknown): boolean {
  const feature = (capabilities as BinaryBodyCapabilities | null)?.http_script_binary_body;
  return feature?.supported === true && feature.version === 1
    && feature.portable_schema_version === 7 && feature.input === "bodyBytes"
    && includesAll(feature.modes, ["bytes"])
    && includesAll(feature.scopes, ["request", "response"])
    && includesAll(feature.outputs, ["bytes", "base64", "text"]);
}

export function supportsHttpScriptScopedMime(capabilities: unknown): boolean {
  const feature = (capabilities as BinaryBodyCapabilities | null)?.http_script_scoped_mime;
  return supportsHttpScriptBytes(capabilities) && feature?.supported === true && feature.version === 1
    && feature.portable_schema_version === 8 && feature.field === "body_mime_types"
    && feature.max_types === 64 && feature.max_type_bytes === 128
    && includesAll(feature.modes, ["bytes_scoped"])
    && includesAll(feature.scopes, ["request", "response"]);
}

const concreteType = /^[a-zA-Z0-9][a-zA-Z0-9!#$&^_.+-]*\/[a-zA-Z0-9][a-zA-Z0-9!#$&^_.+-]*$/;
const streamingTypes = new Set(["text/event-stream", "application/x-ndjson", "application/ndjson", "application/json-seq"]);

function normalizeBodyMimeTypes(values: unknown): string[] {
  if (!Array.isArray(values) || !values.length || values.length > 64) {
    throw Error("bytes_scoped requires 1 to 64 body_mime_types before deduplication.");
  }
  const types = new Set<string>();
  for (const entry of values) {
    const trimmed = typeof entry === "string" ? entry.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "") : "";
    const type = trimmed.toLowerCase();
    if (trimmed.length > 128 || !concreteType.test(trimmed) || streamingTypes.has(type)
      || type.startsWith("multipart/") || /^application\/grpc(?:[+-]|$)/.test(type)) {
      throw Error("Use exact MIME types up to 128 bytes. Parameters, wildcards, streaming, multipart and gRPC are unsupported.");
    }
    types.add(type);
  }
  return [...types].sort();
}

function validScriptID(value: unknown): boolean {
  if (typeof value === "number") return Number.isSafeInteger(value) && value > 0;
  return typeof value === "string" && /^[1-9][0-9]{0,18}$/.test(value)
    && BigInt(value) <= 9223372036854775807n;
}

export function rejectMisplacedBodyFields(value: unknown): void {
  if (value && typeof value === "object" && (Object.hasOwn(value, "body_mode") || Object.hasOwn(value, "body_mime_types"))) {
    throw Error("body_mode and body_mime_types belong inside a js action's config JSON string.");
  }
}

/** Inspect all bindings, including disabled ones, and canonicalize only custom lists. */
export function normalizeHttpScriptBindings(groups: unknown): { binary: boolean; scoped: boolean } {
  if (!Array.isArray(groups)) throw Error("groups_json must contain an array of MatchGroups.");
  let binary = false;
  let scoped = false;
  for (const group of groups) {
    rejectMisplacedBodyFields(group);
    for (const condition of group?.conditions ?? []) rejectMisplacedBodyFields(condition);
    for (const action of group?.actions ?? []) {
      rejectMisplacedBodyFields(action);
      if (typeof action.config !== "string") {
        throw Error("Each action.config must be a JSON string.");
      }
      const config = JSON.parse(action.config);
      if (!config || typeof config !== "object" || Array.isArray(config)) {
        throw Error("Each action.config must encode a JSON object.");
      }
      if (!Object.hasOwn(config, "body_mode") && !Object.hasOwn(config, "body_mime_types")) continue;
      if (action.action !== "js" || !["request", "response"].includes(action.scope)
        || config.phase !== "body" || !["bytes", "bytes_scoped"].includes(config.body_mode)) {
        throw Error('Only HTTP request/response js actions with explicit phase="body" support body_mode="bytes" or "bytes_scoped".');
      }
      if (!validScriptID(config.script_id)) {
        throw Error("HTTP byte actions require a positive script_id (safe integer or exact Int64 decimal string).");
      }
      binary = true;
      if (config.body_mode === "bytes_scoped") {
        config.body_mime_types = normalizeBodyMimeTypes(config.body_mime_types);
        action.config = JSON.stringify(config);
        scoped = true;
      } else if (Object.hasOwn(config, "body_mime_types")) {
        throw Error("Only bytes_scoped accepts body_mime_types. Omit the list to inherit device binary types.");
      }
    }
  }
  return { binary, scoped };
}
