import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { MCP_VERSION } from "./packageVersion";

export { MCP_VERSION } from "./packageVersion";
export const UPDATE_MANIFEST_URL = "https://raw.githubusercontent.com/lemonXGroup/lemon-mcp/main/version.json";
const MAX_MANIFEST_BYTES = 16 * 1024;
const SUCCESS_TTL_MS = 24 * 60 * 60 * 1000;
const FAILURE_TTL_MS = 5 * 60 * 1000;

type VersionManifest = { version: string; message?: string };
type VersionStatus = "not_checked" | "up_to_date" | "update_available" | "ahead" | "unavailable";
export interface UpdateResult {
  current_version: string;
  status: VersionStatus;
  manifest_url: string;
  cached: boolean;
  checked_at?: string;
  latest_version?: string;
  message?: string;
  error?: string;
  update_command: string;
  restart_required: boolean;
}

function semverParts(version: string): { core: string[]; prerelease: string[] } {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/.exec(version);
  if (!match) throw new Error("invalid_version");
  const prerelease = match[4]?.split(".") ?? [];
  if (prerelease.some((part) => /^\d+$/.test(part) && part.length > 1 && part.startsWith("0"))) throw new Error("invalid_version");
  return { core: match.slice(1, 4), prerelease };
}

function compareNumeric(left: string, right: string): number {
  return left.length === right.length ? (left === right ? 0 : left > right ? 1 : -1) : left.length > right.length ? 1 : -1;
}

/** SemVer precedence, including prereleases; build metadata has no precedence. */
export function compareVersions(left: string, right: string): number {
  const a = semverParts(left);
  const b = semverParts(right);
  for (let index = 0; index < 3; index++) {
    const comparison = compareNumeric(a.core[index], b.core[index]);
    if (comparison) return comparison;
  }
  if (!a.prerelease.length || !b.prerelease.length) return a.prerelease.length === b.prerelease.length ? 0 : a.prerelease.length ? -1 : 1;
  for (let index = 0; index < Math.max(a.prerelease.length, b.prerelease.length); index++) {
    const x = a.prerelease[index];
    const y = b.prerelease[index];
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    if (x === y) continue;
    const xNumeric = /^\d+$/.test(x);
    const yNumeric = /^\d+$/.test(y);
    if (xNumeric && yNumeric) return compareNumeric(x, y);
    if (xNumeric !== yNumeric) return xNumeric ? -1 : 1;
    return x > y ? 1 : -1;
  }
  return 0;
}

function parseManifest(value: unknown): VersionManifest {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_manifest");
  const item = value as Record<string, unknown>;
  if (typeof item.version !== "string" || item.version.length > 200) throw new Error("invalid_manifest");
  semverParts(item.version);
  // main/version.json advertises a stable release, never a development build.
  if (semverParts(item.version).prerelease.length) throw new Error("unstable_manifest_version");
  if (item.message !== undefined && (typeof item.message !== "string" || item.message.length > 4000)) throw new Error("invalid_manifest");
  return { version: item.version, ...(typeof item.message === "string" ? { message: item.message } : {}) };
}

export interface UpdateCheckerOptions {
  version?: string;
  fetch?: typeof fetch;
  now?: () => number;
  cacheFile?: string;
  timeoutMs?: number;
}

export class UpdateChecker {
  private readonly version: string;
  private readonly fetchManifest: typeof fetch;
  private readonly now: () => number;
  private readonly cacheFile?: string;
  private readonly timeoutMs: number;
  private lastResult?: UpdateResult;
  private lastCheckedAt = 0;
  private inFlight?: Promise<UpdateResult>;

  constructor(options: UpdateCheckerOptions = {}) {
    this.version = options.version ?? MCP_VERSION;
    semverParts(this.version);
    this.fetchManifest = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.cacheFile = options.cacheFile;
    this.timeoutMs = options.timeoutMs ?? 3000;
  }

  getInfo(): UpdateResult {
    return this.lastResult ? { ...this.lastResult } : this.result("not_checked", false);
  }

  async check(options: { force?: boolean } = {}): Promise<UpdateResult> {
    if (this.inFlight) {
      const result = await this.inFlight;
      // A forced call joining a disk-cache lookup must still reach the server.
      if (options.force && result.cached) return this.check({ force: true });
      return result;
    }
    const ttl = this.lastResult?.status === "unavailable" ? FAILURE_TTL_MS : SUCCESS_TTL_MS;
    if (!options.force && this.lastResult && this.isFresh(this.lastCheckedAt, ttl)) return { ...this.lastResult, cached: true };
    this.inFlight = this.performCheck(options.force ?? false);
    try { return await this.inFlight; } finally { this.inFlight = undefined; }
  }

  private isFresh(timestamp: number, ttl: number): boolean {
    const age = this.now() - timestamp;
    return Number.isFinite(timestamp) && timestamp > 0 && age >= 0 && age < ttl;
  }

  private result(status: VersionStatus, cached: boolean): UpdateResult {
    return {
      current_version: this.version, status, manifest_url: UPDATE_MANIFEST_URL, cached,
      update_command: "npm run update", restart_required: status === "update_available",
    };
  }

  private fromManifest(manifest: VersionManifest, checkedAt: number, cached: boolean): UpdateResult {
    const comparison = compareVersions(this.version, manifest.version);
    return {
      ...this.result(comparison < 0 ? "update_available" : comparison > 0 ? "ahead" : "up_to_date", cached),
      checked_at: new Date(checkedAt).toISOString(), latest_version: manifest.version,
      ...(manifest.message ? { message: manifest.message } : {}),
    };
  }

  private async readCache(): Promise<UpdateResult | undefined> {
    if (!this.cacheFile) return;
    try {
      if ((await stat(this.cacheFile)).size > MAX_MANIFEST_BYTES) return;
      const cache = JSON.parse(await readFile(this.cacheFile, "utf8"));
      if (cache.schema_version !== 1 || cache.manifest_url !== UPDATE_MANIFEST_URL
          || typeof cache.checked_at !== "number" || !this.isFresh(cache.checked_at, SUCCESS_TTL_MS)) return;
      const manifest = parseManifest(cache.manifest);
      this.lastCheckedAt = cache.checked_at;
      return this.fromManifest(manifest, cache.checked_at, true);
    } catch { return; }
  }

  private async writeCache(manifest: VersionManifest, checkedAt: number): Promise<void> {
    if (!this.cacheFile) return;
    const temporary = `${this.cacheFile}.${randomUUID()}.tmp`;
    try {
      await mkdir(path.dirname(this.cacheFile), { recursive: true });
      await writeFile(temporary, JSON.stringify({ schema_version: 1, manifest_url: UPDATE_MANIFEST_URL, checked_at: checkedAt, manifest }), { mode: 0o600 });
      await rename(temporary, this.cacheFile);
    } catch {
      // A read-only home directory cannot prevent normal MCP operation.
    } finally { await unlink(temporary).catch(() => {}); }
  }

  private async performCheck(force: boolean): Promise<UpdateResult> {
    if (!force) {
      const cached = await this.readCache();
      if (cached) { this.lastResult = cached; return { ...cached }; }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response: Response | undefined;
    try {
      // This request is independent of the iPhone API client: no device address,
      // WebControl token, activity ping or other credentials are sent upstream.
      response = await this.fetchManifest(UPDATE_MANIFEST_URL, {
        signal: controller.signal, redirect: "error",
        headers: { Accept: "application/json", "Cache-Control": "no-cache" },
      });
      if (!response.ok) throw new Error(`http_${response.status}`);
      if (Number(response.headers.get("content-length")) > MAX_MANIFEST_BYTES) throw new Error("manifest_too_large");
      if (!response.body) throw new Error("empty_manifest");
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          length += value.byteLength;
          if (length > MAX_MANIFEST_BYTES) throw new Error("manifest_too_large");
          chunks.push(value);
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      const manifest = parseManifest(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      this.lastCheckedAt = this.now();
      this.lastResult = this.fromManifest(manifest, this.lastCheckedAt, false);
      await this.writeCache(manifest, this.lastCheckedAt);
    } catch (error) {
      this.lastCheckedAt = this.now();
      const message = error instanceof Error ? error.message : "";
      const code = controller.signal.aborted ? "timeout" : /^(http_\d{3}|invalid_manifest|invalid_version|unstable_manifest_version|manifest_too_large|empty_manifest)$/.test(message) ? message : "network_or_json_error";
      this.lastResult = { ...this.result("unavailable", false), checked_at: new Date(this.lastCheckedAt).toISOString(), error: code };
    } finally {
      clearTimeout(timer);
      // Header-only rejection still leaves a response body/connection to close.
      // Abort first so cleanup also interrupts a stalled underlying download.
      controller.abort();
      if (response?.body && !response.body.locked) {
        await response.body.cancel().catch(() => {});
      }
    }
    return { ...this.lastResult };
  }
}

const updateChecker = new UpdateChecker({
  cacheFile: path.join(process.env.LEMON_MCP_UPDATE_CACHE_DIR || path.join(homedir(), ".cache", "lemon-mcp"), "update.json"),
});
export const getMcpInfo = () => ({ ...updateChecker.getInfo(), automatic_check_enabled: process.env.LEMON_MCP_UPDATE_CHECK !== "0" });
export const checkMcpUpdate = (options: { force?: boolean } = {}) => updateChecker.check(options);

export function registerVersionTools(server: McpServer) {
  const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true };
  server.registerTool("get_mcp_info", {
    description: "Reports the running LemonMCP version and most recent update-check result without contacting the iPhone or network. Updating files requires restarting this MCP service before its running version changes.",
    annotations,
  }, async () => ({ content: [{ type: "text", text: JSON.stringify(getMcpInfo(), null, 2) }] }));
  server.registerTool("check_mcp_update", {
    description: "Reads the official static version.json to check for a newer stable LemonMCP. Successful results are cached for 24 hours; force bypasses the cache. Network failures return unavailable and do not affect the iPhone connection. Reports a local update command and restart guidance; does not install or execute an update.",
    inputSchema: { force: z.boolean().default(false).describe("Ignore cached results and check the remote version file now.") },
    annotations,
  }, async ({ force }) => ({ content: [{ type: "text", text: JSON.stringify(await checkMcpUpdate({ force }), null, 2) }] }));
}
