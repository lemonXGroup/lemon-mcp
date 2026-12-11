// Public, content-free summaries of the versioned origin error evidence.
export interface UpstreamErrorSummary {
  version: 1;
  stage: string;
  category: string;
  message: string;
  causeCode?: string;
  policySource?: string;
  targetKind?: "ip" | "domain";
  targetScheme?: "http" | "https";
  downstreamProtocol?: string;
  upstreamProtocol?: string;
}

const causeMessages: Readonly<Record<string, string>> = {
  "protected_target": "The destination is protected by system policy.",
  "traffic_reject": "The destination was blocked by a traffic rule.",
  "mitm_bypass": "The rewrite destination matches an MITM bypass rule.",
  "hosts_blocked": "The rewrite destination was blocked by a Hosts rule.",
  "hosts_empty": "The destination's Hosts rule has no usable address.",
  "egress_reject": "The destination was blocked by an outbound rule.",
  "egress_unavailable": "The selected outbound route is unavailable.",
  "fakeip_expired": "The destination's FakeDNS mapping has expired.",
  "scope_changed": "The network or DNS configuration changed during connection setup.",
  "address_admission_denied": "The resolved destination address was rejected by policy."
};
const categoryMessages: Readonly<Record<string, string>> = {
  "invalid_framing": "The destination sent an invalid HTTP message.",
  "message_too_large": "The HTTP message exceeded a protocol limit.",
  "incomplete_message": "The connection ended before the HTTP message was complete.",
  "connection_reset": "The transport connection was reset.",
  "connection_refused": "The transport connection was refused.",
  "connection_aborted": "The transport connection was aborted.",
  "connection_closed": "The transport connection was closed.",
  "timeout": "The operation timed out.",
  "cancelled": "The operation was cancelled.",
  "io_error": "A transport I/O error occurred.",
  "admission_denied": "The destination was rejected by origin policy.",
  "routing_failed": "An outbound route could not be selected.",
  "dns_failed": "The destination address could not be resolved.",
  "connection_failed": "The outbound transport connection could not be established.",
  "tls_failed": "TLS setup or handshake with the destination failed.",
  "alpn_failed": "The destination selected an unsupported application protocol."
};
const stageMessages: Readonly<Record<string, string>> = {
  "validation": "The rewritten destination is invalid.",
  "admission": "The destination was rejected by origin policy.",
  "routing": "An outbound route could not be selected.",
  "dns": "The destination address could not be resolved.",
  "tcp": "The outbound transport connection could not be established.",
  "tls": "TLS setup or handshake with the destination failed.",
  "alpn": "The destination selected an unsupported application protocol.",
  "connect": "The outbound transport connection could not be established.",
  "handshake": "HTTP protocol setup with the destination failed.",
  "ready": "The outbound HTTP connection was not ready.",
  "request_send": "The request could not be sent to the destination.",
  "response_headers": "The destination response headers could not be read.",
  "response_body": "The destination response body could not be read.",
  "driver": "The outbound HTTP connection failed.",
  "service": "The request could not complete at the destination.",
  "upgrade": "The destination protocol upgrade failed.",
  "session": "The outbound HTTP session failed."
};
const setupStages = new Set(["validation", "routing", "dns", "tls", "alpn"]);
const categories = new Set([...Object.keys(categoryMessages), "adapter_error"]);
const policySources = new Set(["system", "routing", "hosts", "egress", "dns"]);
const protocols = new Set(["HTTP/1.0", "HTTP/1.1", "HTTP/2.0", "HTTP/2", "HTTP/3", "HTTP/3.0"]);

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function allowed(value: unknown, values: ReadonlySet<string>): string | undefined {
  return typeof value === "string" && values.has(value) ? value : undefined;
}

export function describeUpstreamError(transportMetadata: unknown): UpstreamErrorSummary | undefined {
  let metadata = transportMetadata;
  if (typeof metadata === "string") {
    if (Buffer.byteLength(metadata, "utf8") > 256 * 1024) return undefined;
    try { metadata = JSON.parse(metadata); } catch { return undefined; }
  }
  if (!record(metadata) || !record(metadata.http_error)) return undefined;
  const evidence = metadata.http_error;
  // Unknown versions remain available in the original metadata without a guessed summary.
  if (evidence.version !== 1) return undefined;
  const stage = typeof evidence.stage === "string" && Object.hasOwn(stageMessages, evidence.stage) ? evidence.stage : undefined;
  const category = allowed(evidence.category, categories);
  if (!stage || !category) return undefined;
  const causeCode = typeof evidence.cause_code === "string" && Object.hasOwn(causeMessages, evidence.cause_code) ? evidence.cause_code : undefined;
  const policySource = allowed(evidence.policy_source, policySources);
  const targetKind = evidence.target_kind === "ip" || evidence.target_kind === "domain" ? evidence.target_kind : undefined;
  const targetScheme = evidence.target_scheme === "http" || evidence.target_scheme === "https" ? evidence.target_scheme : undefined;
  const downstreamProtocol = evidence.protocol_role === "downstream" ? allowed(evidence.protocol, protocols) : undefined;
  // Absence only means no application protocol was recorded. TCP/TLS may already exist.
  const upstreamProtocol = allowed(metadata.upstream_protocol, protocols);
  return {
    version: 1,
    stage,
    category,
    message: causeCode ? causeMessages[causeCode]!
      : setupStages.has(stage) ? stageMessages[stage]!
      : categoryMessages[category] ?? stageMessages[stage]!,
    ...(causeCode ? { causeCode } : {}),
    ...(policySource ? { policySource } : {}),
    ...(targetKind ? { targetKind } : {}),
    ...(targetScheme ? { targetScheme } : {}),
    ...(downstreamProtocol ? { downstreamProtocol } : {}),
    ...(upstreamProtocol ? { upstreamProtocol } : {}),
  };
}
