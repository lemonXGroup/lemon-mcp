#!/usr/bin/env node

import { readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compareVersions, isOfficialOrigin, runCommand } from "./update.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestURL = "https://raw.githubusercontent.com/lemonXGroup/lemon-mcp/main/version.json";

export function parseArguments(args) {
  const options = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--publish") options.publish = true;
    else if (arg === "--version" || arg === "--message") {
      if (args[i + 1] === undefined || args[i + 1].startsWith("--")) throw new Error(`Missing value for ${arg}.`);
      options[arg.slice(2)] = args[++i];
    } else throw new Error(`Unknown option: ${arg}. Use --help for usage.`);
  }
  if (options.version !== undefined) compareVersions(options.version, options.version);
  if (options.message !== undefined && options.message.length > 2000) throw new Error("The update message must be at most 2000 characters.");
  return options;
}

async function verifyManifest(version, commit, fetcher = fetch) {
  const response = await fetcher(`${manifestURL}?commit=${commit}`, {
    headers: { "Cache-Control": "no-cache", Accept: "application/json" },
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`Version manifest returned HTTP ${response.status}.`);
  const manifest = await response.json();
  if (manifest.version !== version) throw new Error("The public version manifest has not caught up with the pushed commit.");
}

async function refreshDistributionMetadata(root, packageMetadata, checkedAt) {
  const readOptionalJSON = async (relativePath) => {
    try { return JSON.parse(await readFile(path.join(root, relativePath), "utf8")); }
    catch (error) { if (error.code === "ENOENT") return undefined; throw error; }
  };
  const [manifest, schema] = await Promise.all([
    readOptionalJSON("docs/manifest.json"),
    readOptionalJSON("docs/reference/tools.schema.json"),
  ]);
  if (manifest === undefined || schema === undefined) return;
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)
    || !schema || typeof schema !== "object" || Array.isArray(schema)
    || !Number.isInteger(schema.toolCount) || schema.toolCount < 0
    || !Number.isInteger(schema.resourceCount) || schema.resourceCount < 0) {
    throw new Error("The public distribution manifest or generated tool snapshot is invalid.");
  }
  const changed = manifest.package?.name !== packageMetadata.name
    || manifest.package?.version !== packageMetadata.version
    || manifest.toolCount !== schema.toolCount || manifest.resourceCount !== schema.resourceCount
    || manifest.canonicalSource !== ".";
  if (!changed) return;
  // Only current distribution fields change; historical evidence remains intact.
  manifest.package = { ...manifest.package, name: packageMetadata.name, version: packageMetadata.version };
  manifest.toolCount = schema.toolCount;
  manifest.resourceCount = schema.resourceCount;
  manifest.canonicalSource = ".";
  manifest.checkedAt = checkedAt;
  await writeFile(path.join(root, "docs/manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}

/** Prepare locally by default; publishing is explicit and confined to the public repo. */
export async function releaseLemonMCP({
  root = repositoryRoot,
  version,
  message,
  publish = false,
  run = runCommand,
  log = console.log,
  verify = verifyManifest,
} = {}) {
  if (Number(process.versions.node.split(".")[0]) < 20) throw new Error("Node.js 20 or newer is required.");
  root = await realpath(root);
  const publicRoot = root;
  const git = async (args) => {
    const result = await run("git", args, { cwd: publicRoot });
    if (result.code !== 0) throw new Error(`Public repository Git operation failed (${args[0]}). Inspect its status before retrying.`);
    return result.stdout.trim();
  };
  const top = await git(["rev-parse", "--show-toplevel"]);
  if (await realpath(top) !== await realpath(publicRoot)) {
    throw new Error("Run this publisher from the root of its standalone lemon-mcp Git checkout.");
  }
  const packagePath = path.join(publicRoot, "package.json");
  const publicPackage = JSON.parse(await readFile(packagePath, "utf8"));
  if (publicPackage.name !== "lemonmcp") throw new Error("The package is not LemonMCP.");
  const targetVersion = version ?? publicPackage.version;
  let previousManifest;
  try {
    previousManifest = JSON.parse(await readFile(path.join(publicRoot, "version.json"), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (compareVersions(targetVersion, publicPackage.version) < 0) throw new Error("Refusing to decrease the public package version.");
  if (message !== undefined && (typeof message !== "string" || message.length > 2000)) throw new Error("The update message must be at most 2000 characters.");

  let remoteHead;
  let remoteVersion;
  const initialHead = await git(["rev-parse", "HEAD"]);
  if (publish) {
    if (await git(["symbolic-ref", "--quiet", "--short", "HEAD"]) !== "main") throw new Error("Publish from the public repository's main branch.");
    if (!isOfficialOrigin(await git(["remote", "get-url", "origin"]))) throw new Error("Publishing requires the official lemonXGroup/lemon-mcp origin, without embedded credentials.");
    const pushURLs = (await git(["remote", "get-url", "--push", "--all", "origin"])).split("\n");
    if (pushURLs.length !== 1 || !isOfficialOrigin(pushURLs[0])) throw new Error("Publishing requires a single official origin push URL.");
    if (await git(["diff", "--cached", "--name-only"])) throw new Error("The public index already contains staged changes. Review and unstage them before publishing.");
    await git(["fetch", "--no-tags", "origin", "refs/heads/main"]);
    remoteHead = await git(["rev-parse", "--verify", "FETCH_HEAD^{commit}"]);
    const ancestor = await run("git", ["merge-base", "--is-ancestor", remoteHead, initialHead], { cwd: publicRoot });
    if (ancestor.code !== 0) throw new Error("Public main is behind or diverged from origin/main. Reconcile it before preparing a release; no files were changed.");
    remoteVersion = JSON.parse(await git(["show", `${remoteHead}:package.json`])).version;
    if (compareVersions(targetVersion, remoteVersion) < 0) throw new Error("Refusing to publish an older version than origin/main.");
  }

  const lockPath = path.join(publicRoot, "package-lock.json");
  const lock = JSON.parse(await readFile(lockPath, "utf8"));
  if (!lock.packages?.[""]) throw new Error("The public lockfile root package is missing.");
  lock.version = targetVersion;
  lock.packages[""].version = targetVersion;
  publicPackage.version = targetVersion;
  const manifest = { version: targetVersion };
  const releaseMessage = message ?? (previousManifest?.version === targetVersion ? previousManifest.message : undefined);
  if (releaseMessage) manifest.message = releaseMessage;
  await writeFile(packagePath, `${JSON.stringify(publicPackage, null, 2)}\n`);
  await writeFile(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
  await writeFile(path.join(publicRoot, "version.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const docsArgs = ["run", "docs:generate", ...(previousManifest?.version !== targetVersion ? ["--", "--date", date] : [])];
  for (const args of [["ci"], docsArgs, ["test"]]) {
    log(`Public LemonMCP: npm ${args.join(" ")}`);
    const result = await run("npm", args, { cwd: publicRoot, inherit: true });
    if (result.code !== 0) throw new Error(`npm ${args.join(" ")} failed. Candidate files remain available for inspection; nothing was pushed.`);
    if (args === docsArgs) await refreshDistributionMetadata(publicRoot, publicPackage, date);
  }
  await git(["diff", "--check"]);
  log(await git(["diff", "--stat"]));
  const dirty = await git(["status", "--porcelain", "--untracked-files=all"]);
  if (!publish) {
    log(`Prepared LemonMCP ${targetVersion}. Review this public repository, then rerun with --publish to commit and push it. No Git commit or push was performed.`);
    return { version: targetVersion, published: false };
  }
  if (dirty || initialHead !== remoteHead) {
    if (compareVersions(targetVersion, remoteVersion) <= 0) throw new Error("A changed publication requires a version greater than origin/main. Rerun with --version X.Y.Z; nothing was pushed.");
  }
  if (await git(["rev-parse", "HEAD"]) !== initialHead || await git(["symbolic-ref", "--quiet", "--short", "HEAD"]) !== "main") {
    throw new Error("The public checkout changed during validation. Review it before retrying publication.");
  }
  if (await git(["diff", "--cached", "--name-only"])) throw new Error("The public index changed during validation. Review it before retrying publication.");
  if (dirty) {
    await git(["add", "--all", "--", "."]);
    await git(["commit", "-m", `chore: publish LemonMCP ${targetVersion}`]);
  }
  const commit = await git(["rev-parse", "HEAD"]);
  if (commit !== remoteHead) await git(["push", "origin", "HEAD:refs/heads/main"]);
  const publishedHead = (await git(["ls-remote", "--exit-code", "origin", "refs/heads/main"])).split(/\s/)[0];
  if (publishedHead !== commit) throw new Error("The push finished, but remote main differs from the candidate. Inspect the remote before retrying; do not force-push.");
  try {
    await verify(targetVersion, commit);
  } catch (error) {
    throw new Error(`Remote main is at ${commit}, but static version.json verification failed: ${error.message} Recheck public visibility before publishing again.`);
  }
  log(`Published and verified LemonMCP ${targetVersion} (${commit.slice(0, 12)}). No GitHub Release is required.`);
  return { version: targetVersion, commit, published: true };
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log("Usage: npm run release -- [--version X.Y.Z] [--message TEXT] [--publish]\n\nDefault: prepare this public repository, generate version.json and tool docs, install dependencies and run tests. No internal project is read or copied. Leaves changes for review without committing or pushing.\n--version updates this public package and lock version.\n--message writes a short update note to the static version manifest.\n--publish commits all reviewed public-repository changes and pushes official main, then verifies remote HEAD and version.json. Requires a version greater than the remote for changed code. Never commits or pushes the monorepo.");
    return;
  }
  await releaseLemonMCP(options);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[LemonMCP release] ${error.message}`);
    process.exitCode = 1;
  });
}
