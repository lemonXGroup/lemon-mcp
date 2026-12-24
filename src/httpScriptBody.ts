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

function validScriptID(value: unknown): boolean {
  if (typeof value === "number") return Number.isSafeInteger(value) && value > 0;
  return typeof value === "string" && /^[1-9][0-9]{0,18}$/.test(value)
    && BigInt(value) <= 9223372036854775807n;
}

/** Inspect every binding, including disabled ones, without rewriting the config string. */
export function usesHttpScriptBytes(groups: unknown): boolean {
  if (!Array.isArray(groups)) throw Error("groups_json must contain an array of MatchGroups.");
  let required = false;
  for (const group of groups) {
    for (const action of group?.actions ?? []) {
      if (Object.hasOwn(action, "body_mode")) {
        throw Error("body_mode belongs inside a js action's config JSON string.");
      }
      if (typeof action.config !== "string") {
        throw Error("Each action.config must be a JSON string.");
      }
      const config = JSON.parse(action.config);
      if (!config || typeof config !== "object" || Array.isArray(config)) {
        throw Error("Each action.config must encode a JSON object.");
      }
      if (!Object.hasOwn(config, "body_mode")) continue;
      if (action.action !== "js" || !["request", "response"].includes(action.scope)
        || config.phase !== "body" || config.body_mode !== "bytes") {
        throw Error('Only HTTP request/response js actions with explicit phase="body" support body_mode="bytes". Omit body_mode for the legacy contract.');
      }
      if (!validScriptID(config.script_id)) {
        throw Error("HTTP byte actions require a positive script_id (safe integer or exact Int64 decimal string).");
      }
      required = true;
    }
  }
  return required;
}
