import { rewritePolicyID } from "./rewriteIdentifiers";
import { apiErrorMessage } from "./rewriteScripts";

type MutationOperation = "upsert" | "delete" | "disable";
type MutationObject = Record<string, unknown>;
const reloadEndpoint = "/api/rewrite/reload";

function object(value: unknown): MutationObject | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as MutationObject : undefined;
}

function exactIdentity(...values: unknown[]): string | null {
  for (const value of values) {
    try { return String(rewritePolicyID(value)); } catch { /* Try only lossless identifiers. */ }
  }
  return null;
}

function boolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function mutationResult(
  value: unknown,
  operation: MutationOperation,
  requestedID?: unknown,
  failure?: { message: string; mutationRequested: boolean },
) {
  const response = object(value) ?? {};
  const persisted = boolean(response.persisted)
    ?? (response.success === true ? true : failure?.mutationRequested === false ? false : null);
  const runtimeApplied = boolean(response.runtime_applied);
  const deferred = boolean(response.apply_deferred);
  const runtimeFailed = persisted === true && runtimeApplied === false && deferred === false;
  const failed = failure !== undefined || response.success !== true || runtimeFailed;
  const idText = exactIdentity(response.id_text, response.id, persisted === true ? requestedID : undefined);
  // The legacy JSON number can already be rounded. Always derive the usable ID
  // from id_text, and use a decimal string for integers outside JS's safe range.
  const id = idText === null ? null : BigInt(idText) <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(idText) : idText;
  const errMsg = typeof response.err_msg === "string" ? response.err_msg : failure?.message;
  const errorDetails = object(response.error_details);
  const details = errorDetails ? Object.fromEntries(Object.entries(errorDetails).filter(([, item]) => typeof item === "string")) : undefined;
  let message: string;
  if (persisted === true) {
    const saved = operation === "delete" ? "The rule was deleted from local storage."
      : operation === "disable" ? "Only the stored policy was disabled. No other edits were saved because HTTP byte support could not be verified."
      : "The rule was saved to local storage.";
    if (runtimeFailed || failed) {
      message = saved + (operation === "delete" ? " Do not repeat the deletion." : " Do not create the rule again; update the existing id_text if changes are needed.")
        + " Retry runtime application with reload_rewrite_runtime (POST /api/rewrite/reload).";
    } else if (deferred === true) {
      message = saved + " Runtime application is deferred until the VPN is running.";
    } else if (runtimeApplied === true) {
      message = saved + " The runtime update was applied.";
    } else {
      message = saved + " This device did not report runtime application status.";
    }
    if (operation === "upsert" && idText === null) message += " The device did not return a usable ID; use list_rewrite_rules before another create or update.";
  } else if (persisted === false) {
    message = operation === "delete" ? "The rule was not deleted." : "The rule was not saved.";
  } else {
    message = "The device did not confirm whether the mutation was persisted. Check list_rewrite_rules before retrying to avoid duplicate creation or repeated deletion.";
  }
  const projection = {
    success: !failed,
    ...(operation === "disable" ? { enabled_only: true } : {}),
    id,
    id_text: idText,
    persisted,
    runtime_applied: runtimeApplied,
    apply_deferred: deferred,
    ...(errMsg ? { err_msg: errMsg } : {}),
    ...(typeof response.error_code === "string" ? { error_code: response.error_code } : {}),
    ...(details && Object.keys(details).length > 0 ? { error_details: details } : {}),
    ...(response.retry_endpoint === reloadEndpoint || runtimeFailed ? { retry_endpoint: reloadEndpoint } : {}),
    message,
  };
  return {
    content: [{ type: "text" as const, text: JSON.stringify(projection, null, 2) }],
    ...(failed ? { isError: true } : {}),
  };
}

export function rewriteMutationResult(value: unknown, operation: MutationOperation, requestedID?: unknown) {
  return mutationResult(value, operation, requestedID);
}

export function rewriteMutationFailure(error: unknown, operation: MutationOperation, requestedID?: unknown, mutationRequested = true) {
  // Read only the API's public mutation contract. Never serialize Axios request
  // configuration, authentication headers, submitted source, or remote tokens.
  const response = object(object(error)?.response);
  return mutationResult(response?.data, operation, requestedID, {
    message: apiErrorMessage(error), mutationRequested,
  });
}
